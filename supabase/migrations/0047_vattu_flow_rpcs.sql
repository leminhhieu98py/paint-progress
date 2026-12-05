-- 0047: Vật tư -- flow functions (spec 2026-12-05-vattu §1, §9-§12, §21;
-- contract §3.2).
--
-- What the admin and the Thủ kho (storekeeper) write day to day: Đề xuất mua
-- (upload or re-upload a purchase request, header and line edits, line
-- status, close / reopen, YCXK, cancel a line), Nhận hàng (deliveries; the
-- admin edits or cancels one), Nhập kho (put-away into a warehouse, split by
-- batch, or as assets with their Mã quản lý), Nhập khác, Chuyển kho/vị trí
-- (a quantity stock row or an asset), Cấp phát (create; the admin edits or
-- cancels), Hoàn trả, Sửa xong, Thanh lý, and the asset register (register,
-- edit; the admin undoes a registration). The history imports are 0048.
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0049 -> app.
-- 0047 needs the tables and helpers of 0045, the helpers of 0046 (vt_json_*,
-- vt_check_qty, vt_resolve_batch; its functions also set up the probe) and
-- piping_is_iso_date (0038).
--
-- ---------------------------------------------------------------------------
-- Common to every function the client calls here
-- ---------------------------------------------------------------------------
--   * Who (§1 matrix): the caller check comes first. Writer functions (admin
--     or Thủ kho) raise 42501 'Chỉ admin hoặc Thủ kho được thực hiện thao tác
--     này'; the admin-only ones (edit / cancel a delivery, edit / cancel an
--     issue, cancel a return, undo a registration; B17-B21) raise 42501 'Chỉ
--     admin được thực hiện thao tác này'.
--   * security definer, search_path = public, pg_temp, one overload;
--     revoked from public and anon, executable by authenticated. Argument
--     and jsonb field names are the ones src/lib/vattuApi sends.
--   * A rule violation raises P0001 with a Vietnamese message shown as is.
--     Each call is one transaction: a refusal writes nothing.
--   * jsonb dates are 'YYYY-MM-DD' strings, numbers JSON numbers, ids uuid
--     strings; texts are trimmed and NFC-normalised. Quantities: at most 2
--     decimals; arrays of more than 20 000 rows are refused.
--   * Locks (B22): a function that changes stock (movements, or assets in
--     stock) takes vt_lock_materials of every material it touches FIRST; one
--     that writes movements, deliveries or issues then takes vt_settings FOR
--     SHARE (vt_save_settings moves the opening date under its row lock)
--     before reading the opening date; then rows: assets FOR UPDATE in id
--     order, then lines / deliveries. After its writes it asserts that no
--     stock row went negative (vt_assert_no_negative).
--   * Asset moves are an update of vt_assets plus a vt_asset_events row, never
--     a movement (B7).
--
-- What changes for a deployed app: nothing until the 3.0.0 app calls these.
-- Purely additive: new functions only; no table, policy or existing function
-- changes.

-- ---------------------------------------------------------------------------
-- 1. Internal helpers
-- ---------------------------------------------------------------------------
-- Security invoker with a pinned search_path, revoked from every client role
-- (section 8): they run as the owner inside the definer functions.

-- A warehouse (required) and an optional location of it that something is
-- put into: both must exist and be in use (B27).
create or replace function vt_check_place(p_warehouse uuid, p_location uuid)
returns void
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_active boolean;
begin
  if p_warehouse is null then
    raise exception 'Cần chọn kho';
  end if;
  select w.active into v_active from vt_warehouses w where w.id = p_warehouse;
  if not found then
    raise exception 'Không tìm thấy kho';
  end if;
  if not v_active then
    raise exception 'Kho đã ngưng sử dụng';
  end if;
  if p_location is not null then
    select l.active into v_active from vt_locations l where l.id = p_location and l.warehouse_id = p_warehouse;
    if not found then
      raise exception 'Vị trí không thuộc kho';
    end if;
    if not v_active then
      raise exception 'Vị trí đã ngưng sử dụng';
    end if;
  end if;
end;
$$;

-- What a delivery has been put away as (as vt_pending_putaway): its live
-- putaway movements plus one per active asset registered from it.
create or replace function vt_delivery_put_away(p_delivery uuid)
returns numeric
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce((select sum(v.qty) from vt_movements v
                   where v.delivery_id = p_delivery and v.kind = 'putaway' and not v.cancelled), 0)
         + (select count(*) from vt_assets a where a.delivery_id = p_delivery and a.active);
$$;

-- The distinct well-formed uuids under p_key of the objects of a jsonb array
-- (what a payload's lines name, to lock before reading them). Anything else
-- is skipped here and refused by the validation that follows.
create or replace function vt_json_ids(p_rows jsonb, p_key text)
returns uuid[]
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct s.id), '{}'::uuid[])
  from (
    select case when btrim(x.j ->> p_key) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then btrim(x.j ->> p_key)::uuid end as id
    from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) as x(j)
    where jsonb_typeof(x.j) = 'object'
  ) s
  where s.id is not null;
$$;

-- Nhập kho / Nhập khác (STK-1, STK-2) into one place that the caller has
-- checked, under the material's lock: a quantity material takes parts
-- [{qty, batch}] (one movement of p_kind each, batches resolved as B16); a
-- CCDC/MMTB material takes assets [{mgmt_code}] (one asset in stock each, with
-- a 'register' event). p_limit (put-away: what the delivery still waits for)
-- bounds the total. Returns {movement_ids, asset_ids}.
create or replace function vt_write_stock_in(
  p_kind      text,
  p_material  uuid,
  p_warehouse uuid,
  p_location  uuid,
  p_day       date,
  p_parts     jsonb,
  p_assets    jsonb,
  p_project   uuid,
  p_delivery  uuid,
  p_reason    text,
  p_limit     numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  mat     vt_materials%rowtype;
  parts   jsonb := case when p_parts is null or jsonb_typeof(p_parts) = 'null' then '[]'::jsonb else p_parts end;
  assets  jsonb := case when p_assets is null or jsonb_typeof(p_assets) = 'null' then '[]'::jsonb else p_assets end;
  it      record;
  v_qty   numeric;
  v_total numeric := 0;
  v_batch uuid;
  v_code  text;
  v_codes text[] := '{}';
  v_id    uuid;
  mv_ids  uuid[] := '{}';
  as_ids  uuid[] := '{}';
begin
  select * into mat from vt_materials m where m.id = p_material;
  if jsonb_typeof(parts) <> 'array' or jsonb_typeof(assets) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if jsonb_array_length(parts) > 20000 or jsonb_array_length(assets) > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;

  if vt_is_asset_group(mat.grp) then
    if jsonb_array_length(parts) > 0 then
      raise exception 'CCDC/MMTB nhập theo mã quản lý';
    end if;
    if jsonb_array_length(assets) = 0 then
      raise exception 'Cần nhập mã quản lý';
    end if;
    if p_limit is not null and jsonb_array_length(assets) > p_limit then
      raise exception 'Số lượng vượt số chờ nhập kho (%)', vt_fmt_qty(p_limit);
    end if;
    for it in
      select x.j from jsonb_array_elements(assets) with ordinality as x(j, ord) order by x.ord
    loop
      if jsonb_typeof(it.j) <> 'object' then
        raise exception 'Dữ liệu không hợp lệ';
      end if;
      v_code := vt_json_text(it.j, 'mgmt_code');
      if v_code is null then
        raise exception 'Thiếu mã quản lý';
      end if;
      if lower(v_code) = any (v_codes)
         or exists (select 1 from vt_assets a where lower(a.mgmt_code) = lower(v_code)) then
        raise exception 'Mã quản lý đã tồn tại: %', v_code;
      end if;
      v_codes := v_codes || lower(v_code);
      -- Codes are unique across materials, so two callers holding different
      -- material locks may race on one code: the index decides.
      begin
        insert into vt_assets (mgmt_code, material_id, name, unit, status, warehouse_id, location_id, delivery_id)
        values (v_code, mat.id, mat.name, mat.unit, 'in_stock', p_warehouse, p_location, p_delivery)
        returning id into v_id;
      exception when unique_violation then
        raise exception 'Mã quản lý đã tồn tại: %', v_code;
      end;
      insert into vt_asset_events (asset_id, kind, event_on, project_id, warehouse_id, location_id, note)
      values (v_id, 'register', p_day, p_project, p_warehouse, p_location, p_reason);
      as_ids := as_ids || v_id;
    end loop;
  else
    if jsonb_array_length(assets) > 0 then
      raise exception 'Vật tư này không nhập theo mã quản lý';
    end if;
    if jsonb_array_length(parts) = 0 then
      raise exception 'Thiếu số lượng';
    end if;
    for it in
      select x.j from jsonb_array_elements(parts) with ordinality as x(j, ord) order by x.ord
    loop
      if jsonb_typeof(it.j) <> 'object' then
        raise exception 'Dữ liệu không hợp lệ';
      end if;
      v_qty := vt_json_num(it.j, 'qty', null);
      perform vt_check_qty(v_qty, null, false);
      v_batch := vt_resolve_batch(mat.id, it.j -> 'batch', null);
      v_total := v_total + v_qty;
      if p_limit is not null and v_total > p_limit then
        raise exception 'Số lượng vượt số chờ nhập kho (%)', vt_fmt_qty(p_limit);
      end if;
      insert into vt_movements (kind, material_id, warehouse_id, location_id, batch_id, qty, occurred_on,
                                project_id, delivery_id, reason)
      values (p_kind, mat.id, p_warehouse, p_location, v_batch, v_qty, p_day, p_project, p_delivery, p_reason)
      returning id into v_id;
      mv_ids := mv_ids || v_id;
    end loop;
  end if;
  return jsonb_build_object('movement_ids', to_jsonb(mv_ids), 'asset_ids', to_jsonb(as_ids));
end;
$$;

-- A person of an admin edit (ruling R-EDITPERSON): the id stored on the row
-- (p_emp / p_prof, with its name snapshot p_name) is kept as it is even when
-- that employee or account has since been deactivated; any other person is
-- resolved as new and must be active (vt_resolve_person).
create or replace function vt_keep_person(
  p      jsonb,
  p_label text,
  p_emp  uuid,
  p_prof uuid,
  p_name text,
  out o_employee_id uuid,
  out o_profile_id  uuid,
  out o_name        text
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  emp  text;
  prof text;
begin
  if p is not null and jsonb_typeof(p) = 'object' then
    emp := lower(nullif(btrim(coalesce(p ->> 'employee_id', '')), ''));
    prof := lower(nullif(btrim(coalesce(p ->> 'profile_id', '')), ''));
    if (p_emp is not null and emp = p_emp::text and prof is null)
       or (p_prof is not null and prof = p_prof::text and emp is null) then
      o_employee_id := p_emp;
      o_profile_id := p_prof;
      o_name := p_name;
      return;
    end if;
  end if;
  select x.employee_id, x.profile_id, x.name into o_employee_id, o_profile_id, o_name
  from vt_resolve_person(p, p_label) as x;
end;
$$;

-- Releases the live lines of an issue (ISS-4, B19, B20), under the caller's
-- locks: each line and its movements are cancelled; a live (non-historical)
-- asset line puts its asset back in stock where it was issued from, with an
-- 'issue_cancel' event -- refused once the asset has been returned under that
-- line or is no longer issued, or when that place has been stopped since
-- (B27). Returns the released line ids.
create or replace function vt_release_issue_lines(p_issue uuid, p_historical boolean)
returns uuid[]
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  ln    vt_issue_lines%rowtype;
  v_prj uuid;
  v_ids uuid[] := '{}';
begin
  select i.project_id into v_prj from vt_issues i where i.id = p_issue;
  for ln in
    select * from vt_issue_lines t where t.issue_id = p_issue and not t.cancelled order by t.seq, t.id for update
  loop
    if ln.asset_id is not null and not p_historical then
      if exists (select 1 from vt_returns r where r.issue_line_id = ln.id and not r.cancelled)
         or not exists (select 1 from vt_assets a where a.id = ln.asset_id and a.status = 'issued') then
        raise exception 'Tài sản đã hoàn trả, huỷ phiếu trả trước';
      end if;
      perform vt_check_place(ln.warehouse_id, ln.location_id);
      update vt_assets a
      set status = 'in_stock', warehouse_id = ln.warehouse_id, location_id = ln.location_id,
          holder_employee_id = null, holder_profile_id = null, holder_name = null,
          project_id = null, return_due_on = null
      where a.id = ln.asset_id;
      insert into vt_asset_events (asset_id, kind, event_on, project_id, warehouse_id, location_id, ref_issue_line_id)
      values (ln.asset_id, 'issue_cancel', vt_today(), v_prj, ln.warehouse_id, ln.location_id, ln.id);
    end if;
    update vt_movements v set cancelled = true, cancelled_at = now()
    where v.issue_line_id = ln.id and not v.cancelled;
    update vt_issue_lines t set cancelled = true, cancelled_at = now() where t.id = ln.id;
    v_ids := v_ids || ln.id;
  end loop;
  return v_ids;
end;
$$;

-- Writes an IssuePayload (contract §3.2) under the caller's locks: the header
-- (p_issue null inserts it, on an active project only; otherwise updates it
-- and stamps the edit), then the lines in order (B24), each one seeing the
-- writes of the lines before it. A live issue checks every line against the
-- stock row it picks (ISS-2, B23), the batch expiry (BAT-3), and writes the
-- movement or moves the asset; a historical one (edit of an imported issue)
-- writes the lines only (B10). Returns {issue_id, lines:[{line_id, seq,
-- stock_before, stock_after, outside_budget}]}.
create or replace function vt_write_issue(p_issue uuid, p jsonb, p_historical boolean)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_issue    uuid := p_issue;
  v_prj      uuid;
  v_active   boolean;
  v_day      date;
  v_due      date;
  v_lines    jsonb := p -> 'lines';
  req_emp    uuid;
  req_prof   uuid;
  req_name   text;
  iss_emp    uuid;
  iss_prof   uuid;
  iss_name   text;
  rcv_emp    uuid;
  rcv_prof   uuid;
  rcv_name   text;
  v_ul       uuid;
  v_ul_name  text;
  v_note     text;
  it         record;
  prefix     text;
  ast        vt_assets%rowtype;
  mat        vt_materials%rowtype;
  v_asset    uuid;
  v_mat      uuid;
  v_qty      numeric;
  v_wh       uuid;
  v_loc      uuid;
  v_batch    uuid;
  v_exp      date;
  v_confirm  boolean;
  v_avail    numeric;
  v_before   numeric;
  v_after    numeric;
  v_outside  boolean;
  v_line_due date;
  v_line     uuid;
  v_out      jsonb := '[]'::jsonb;
  old_iss    vt_issues%rowtype;
begin
  if p_issue is not null then
    select * into old_iss from vt_issues i where i.id = p_issue;
  end if;
  v_prj := vt_json_uuid(p, 'project_id', null);
  if v_prj is null then
    raise exception 'Cần chọn dự án';
  end if;
  select pr.active into v_active from projects pr where pr.id = v_prj;
  if not found then
    raise exception 'Không tìm thấy dự án';
  end if;
  -- New issues only (B19): an edit keeps a project that has since stopped.
  if p_issue is null and not v_active then
    raise exception 'Dự án đang Ngưng';
  end if;
  v_day := vt_json_day(p, 'issued_on', null);
  perform vt_check_day(v_day, null, not p_historical);
  -- R-EDITPERSON: on an edit, a person left as stored stays even when no
  -- longer active (on create old_iss is all nulls, so everyone is new).
  select o.o_employee_id, o.o_profile_id, o.o_name into req_emp, req_prof, req_name
  from vt_keep_person(p -> 'requester', 'Người đề nghị', old_iss.requester_employee_id,
                      old_iss.requester_profile_id, old_iss.requester_name) as o;
  select o.o_employee_id, o.o_profile_id, o.o_name into iss_emp, iss_prof, iss_name
  from vt_keep_person(p -> 'issuer', 'Người cấp', old_iss.issuer_employee_id,
                      old_iss.issuer_profile_id, old_iss.issuer_name) as o;
  select o.o_employee_id, o.o_profile_id, o.o_name into rcv_emp, rcv_prof, rcv_name
  from vt_keep_person(p -> 'receiver', 'Người nhận', old_iss.receiver_employee_id,
                      old_iss.receiver_profile_id, old_iss.receiver_name) as o;
  if not p_historical then
    if num_nonnulls(iss_emp, iss_prof) = 0 then
      raise exception 'Cần chọn người cấp';
    end if;
    if num_nonnulls(rcv_emp, rcv_prof) = 0 then
      raise exception 'Cần chọn người nhận';
    end if;
  end if;
  v_ul := vt_json_uuid(p, 'usage_location_id', null);
  if v_ul is not null then
    select u.name into v_ul_name from vt_usage_locations u where u.id = v_ul;
    if not found then
      raise exception 'Không tìm thấy vị trí sử dụng';
    end if;
  end if;
  v_note := vt_json_text(p, 'note');
  -- R-MMTBDUE: an optional Hạn trả for the issued assets (header default,
  -- a line may carry its own).
  v_due := vt_json_day(p, 'return_due_on', null);
  if v_lines is null or jsonb_typeof(v_lines) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if jsonb_array_length(v_lines) = 0 then
    raise exception 'Phiếu cần ít nhất một dòng';
  end if;
  if jsonb_array_length(v_lines) > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;

  if v_issue is null then
    insert into vt_issues (project_id, issued_on,
                           requester_employee_id, requester_profile_id, requester_name,
                           issuer_employee_id, issuer_profile_id, issuer_name,
                           receiver_employee_id, receiver_profile_id, receiver_name,
                           usage_location_id, usage_location_name, note)
    values (v_prj, v_day, req_emp, req_prof, req_name, iss_emp, iss_prof, iss_name,
            rcv_emp, rcv_prof, rcv_name, v_ul, v_ul_name, v_note)
    returning id into v_issue;
  else
    update vt_issues i
    set project_id = v_prj, issued_on = v_day,
        requester_employee_id = req_emp, requester_profile_id = req_prof, requester_name = req_name,
        issuer_employee_id = iss_emp, issuer_profile_id = iss_prof, issuer_name = iss_name,
        receiver_employee_id = rcv_emp, receiver_profile_id = rcv_prof, receiver_name = rcv_name,
        usage_location_id = v_ul, usage_location_name = v_ul_name, note = v_note,
        edited_at = now(), edited_by = auth.uid(),
        edited_by_name = (select pr.full_name from profiles pr where pr.id = auth.uid())
    where i.id = v_issue;
  end if;

  for it in
    select x.j, x.ord from jsonb_array_elements(v_lines) with ordinality as x(j, ord) order by x.ord
  loop
    prefix := 'Dòng ' || it.ord || ': ';
    if jsonb_typeof(it.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    v_asset := vt_json_uuid(it.j, 'asset_id', prefix);
    v_qty := vt_json_num(it.j, 'qty', prefix);
    v_confirm := coalesce(vt_json_bool(it.j, 'expired_confirmed', prefix), false);
    v_batch := null;
    v_exp := null;
    v_before := null;
    v_after := null;
    v_line_due := null;

    if v_asset is not null then
      -- An asset line: the asset decides the material and the place; the
      -- payload's material_id / warehouse_id are ignored.
      select * into ast from vt_assets a where a.id = v_asset;
      if not found then
        raise exception '%Không tìm thấy tài sản', prefix;
      end if;
      if not p_historical and (not ast.active or ast.status <> 'in_stock') then
        raise exception 'Tài sản % không còn trong kho', ast.mgmt_code;
      end if;
      if v_qty is not null and v_qty <> 1 then
        raise exception '%Tài sản cấp số lượng 1', prefix;
      end if;
      v_qty := 1;
      v_mat := ast.material_id;
      if p_historical then
        v_wh := null;
        v_loc := null;
      else
        v_wh := ast.warehouse_id;
        v_loc := ast.location_id;
        -- An asset without a material counts itself: 1 -> 0 (B8).
        v_before := case when v_mat is null then 1 else vt_material_stock(v_mat) end;
        v_after := v_before - 1;
      end if;
      v_line_due := coalesce(vt_json_day(it.j, 'return_due_on', prefix), v_due);
      if v_line_due < v_day then
        raise exception '%Hạn trả trước ngày cấp phát', prefix;
      end if;
    else
      v_mat := vt_json_uuid(it.j, 'material_id', prefix);
      if v_mat is null then
        raise exception '%Thiếu vật tư', prefix;
      end if;
      select * into mat from vt_materials m where m.id = v_mat;
      if not found then
        raise exception '%Không tìm thấy vật tư', prefix;
      end if;
      -- History lines of CCDC/MMTB are quantity lines (ISS-5); live ones go by
      -- Mã quản lý.
      if vt_is_asset_group(mat.grp) and not p_historical then
        raise exception '%CCDC/MMTB cấp theo mã quản lý', prefix;
      end if;
      perform vt_check_qty(v_qty, prefix, false);
      v_wh := vt_json_uuid(it.j, 'warehouse_id', prefix);
      if v_wh is null and not p_historical then
        raise exception '%Cần chọn kho xuất', prefix;
      end if;
      if v_wh is not null then
        perform 1 from vt_warehouses w where w.id = v_wh;
        if not found then
          raise exception '%Không tìm thấy kho', prefix;
        end if;
      end if;
      v_loc := vt_json_uuid(it.j, 'location_id', prefix);
      if v_loc is not null then
        perform 1 from vt_locations l where l.id = v_loc and l.warehouse_id = v_wh;
        if not found then
          raise exception '%Vị trí không thuộc kho', prefix;
        end if;
      end if;
      v_batch := vt_json_uuid(it.j, 'batch_id', prefix);
      if v_batch is null and mat.batch_tracked and not p_historical then
        raise exception '%Cần chọn lô', prefix;
      end if;
      if v_batch is not null then
        if not mat.batch_tracked then
          raise exception '%Vật tư không quản lý theo batch', prefix;
        end if;
        select b.expiry_date into v_exp from vt_batches b where b.id = v_batch and b.material_id = v_mat;
        if not found then
          raise exception '%Batch không thuộc vật tư', prefix;
        end if;
      end if;
      if not p_historical then
        -- ISS-2: available good stock at the picked row; an inactive material
        -- stays issuable while that row has stock (B26).
        v_avail := vt_stock_at(v_mat, v_wh, v_loc, v_batch);
        if v_qty > v_avail then
          raise exception '%Không đủ tồn: còn %', prefix, vt_fmt_qty(v_avail);
        end if;
        -- BAT-3 / Q40: an expired batch only after the confirmation.
        if v_exp < vt_today() and not v_confirm then
          raise exception '%Lô đã hết hạn, cần xác nhận', prefix;
        end if;
        v_before := vt_material_stock(v_mat);
        v_after := v_before - v_qty;
      end if;
    end if;

    -- B5/B6: no live budget line, or one of 0.
    v_outside := v_mat is not null and not exists (
      select 1 from vt_budget_lines b
      where b.project_id = v_prj and b.material_id = v_mat and b.removed_at is null and b.qty > 0);

    insert into vt_issue_lines (issue_id, seq, material_id, qty, warehouse_id, location_id, batch_id, asset_id,
                                stock_before, stock_after, expired_confirmed, outside_budget, historical)
    values (v_issue, it.ord, v_mat, v_qty, v_wh, v_loc, v_batch, v_asset, v_before, v_after,
            coalesce(v_exp < vt_today(), false) and v_confirm, v_outside, p_historical)
    returning id into v_line;

    if not p_historical then
      if v_asset is null then
        insert into vt_movements (kind, material_id, warehouse_id, location_id, batch_id, qty, occurred_on,
                                  project_id, issue_line_id)
        values ('issue', v_mat, v_wh, v_loc, v_batch, -v_qty, v_day, v_prj, v_line);
      else
        update vt_assets a
        set status = 'issued', warehouse_id = null, location_id = null,
            holder_employee_id = rcv_emp, holder_profile_id = rcv_prof, holder_name = rcv_name,
            project_id = v_prj, return_due_on = v_line_due
        where a.id = v_asset;
        insert into vt_asset_events (asset_id, kind, event_on, project_id, person_name, ref_issue_line_id)
        values (v_asset, 'issue', v_day, v_prj, rcv_name, v_line);
      end if;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line_id', v_line, 'seq', it.ord, 'stock_before', v_before, 'stock_after', v_after,
      'outside_budget', v_outside));
  end loop;
  return jsonb_build_object('issue_id', v_issue, 'lines', v_out);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Đề xuất mua (§9 PDX-1..4, B14, B15, B26, B32, B33, CR-6)
-- ---------------------------------------------------------------------------

-- vt_save_request(p jsonb) returns jsonb
--   p = {number, project_id, request_date, approver_name, note, source_file,
--   lines:[{seq, material_id, unit, qty, qty_on_hand, need_by}]}. Matched by
--   number_key (B15). A new number needs an active project (contract
--   choice); a missing need_by is request date + default lead days. An
--   existing number must be the same project; its approver / note / source
--   file are overwritten only by non-null values; its lines are diffed by
--   material (PDX-3, B32): added (a cancelled line of that material is
--   reopened), changed (qty never below what was delivered; a closed line
--   whose qty grows reopens; a missing need_by keeps the stored one),
--   absent (cancelled when nothing was delivered, else refused). New lines
--   are not historical. One vt_import_log row (kind 'request_doc').
--   Returns {request_id, log_id, added, changed, cancelled, unchanged}.
create or replace function vt_save_request(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_number    text;
  v_key       text;
  v_prj       uuid;
  v_active    boolean;
  v_date      date;
  v_lead      int;
  v_lines     jsonb;
  n_lines     int;
  rq          vt_requests%rowtype;
  v_new       boolean;
  it          record;
  ol          vt_request_lines%rowtype;
  mat         vt_materials%rowtype;
  prefix      text;
  v_seq       numeric;
  v_mat       uuid;
  v_unit      text;
  v_qty       numeric;
  v_onhand    numeric;
  v_need      date;
  v_mats      uuid[] := '{}';
  v_delivered numeric;
  n_added     int := 0;
  n_changed   int := 0;
  n_cancelled int := 0;
  n_unchanged int := 0;
  v_log       uuid;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_number := vt_json_text(p, 'number');
  if v_number is null then
    raise exception 'Thiếu số phiếu';
  end if;
  v_key := lower(regexp_replace(v_number, '\s+', ' ', 'g'));
  v_prj := vt_json_uuid(p, 'project_id', null);
  if v_prj is null then
    raise exception 'Cần chọn dự án';
  end if;
  select pr.active into v_active from projects pr where pr.id = v_prj;
  if not found then
    raise exception 'Không tìm thấy dự án';
  end if;
  v_date := vt_json_day(p, 'request_date', null);
  if v_date is null then
    raise exception 'Thiếu ngày đề xuất';
  end if;
  v_lines := p -> 'lines';
  if v_lines is null or jsonb_typeof(v_lines) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  n_lines := jsonb_array_length(v_lines);
  if n_lines = 0 then
    raise exception 'Phiếu cần ít nhất một dòng';
  end if;
  if n_lines > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  select s.default_lead_days into v_lead from vt_settings s where s.id = 1;

  select * into rq from vt_requests t where t.number_key = v_key for update;
  v_new := not found;
  if v_new then
    if not v_active then
      raise exception 'Dự án đang Ngưng, không tạo phiếu mới được';
    end if;
    begin
      insert into vt_requests (number, project_id, request_date, approver_name, note, source_file)
      values (v_number, v_prj, v_date, vt_json_text(p, 'approver_name'), vt_json_text(p, 'note'),
              vt_json_text(p, 'source_file'))
      returning * into rq;
    exception when unique_violation then
      raise exception 'Phiếu % vừa được tạo, hãy tải lại file', v_number;
    end;
  else
    if rq.project_id <> v_prj then
      raise exception 'Phiếu % đã thuộc dự án khác (%)', rq.number,
        (select pr.code from projects pr where pr.id = rq.project_id);
    end if;
    update vt_requests t
    set approver_name = coalesce(vt_json_text(p, 'approver_name'), t.approver_name),
        note = coalesce(vt_json_text(p, 'note'), t.note),
        source_file = coalesce(vt_json_text(p, 'source_file'), t.source_file)
    where t.id = rq.id;
    -- Deliveries lock their line, so what was delivered stays put below.
    perform 1 from vt_request_lines l where l.request_id = rq.id order by l.id for update;
  end if;

  for it in
    select x.j, x.ord from jsonb_array_elements(v_lines) with ordinality as x(j, ord) order by x.ord
  loop
    if jsonb_typeof(it.j) <> 'object' then
      raise exception 'Dòng %: Dữ liệu không hợp lệ', it.ord;
    end if;
    v_seq := coalesce(vt_json_num(it.j, 'seq', 'Dòng ' || it.ord || ': '), it.ord);
    if v_seq < 1 or v_seq <> trunc(v_seq) or v_seq > 100000 then
      raise exception 'Dòng %: Dữ liệu không hợp lệ (seq)', it.ord;
    end if;
    prefix := 'Dòng ' || v_seq::int || ': ';
    v_mat := vt_json_uuid(it.j, 'material_id', prefix);
    if v_mat is null then
      raise exception '%Thiếu vật tư', prefix;
    end if;
    -- B26: an inactive material is still accepted (the client warns).
    select * into mat from vt_materials m where m.id = v_mat;
    if not found then
      raise exception '%Không tìm thấy vật tư', prefix;
    end if;
    if v_mat = any (v_mats) then
      raise exception 'Mã % lặp trong phiếu', mat.code;
    end if;
    v_mats := v_mats || v_mat;
    v_unit := vt_json_text(it.j, 'unit');
    if v_unit is null or lower(v_unit) <> lower(mat.unit) then
      raise exception '%đơn vị % khác danh mục (%)', prefix, coalesce(v_unit, ''), mat.unit;
    end if;
    v_qty := vt_json_num(it.j, 'qty', prefix);
    perform vt_check_qty(v_qty, prefix, false);
    v_onhand := vt_json_num(it.j, 'qty_on_hand', prefix);
    if v_onhand is not null then
      perform vt_check_qty(v_onhand, prefix, true);
    end if;
    v_need := vt_json_day(it.j, 'need_by', prefix);

    select * into ol from vt_request_lines l where l.request_id = rq.id and l.material_id = v_mat;
    if not found then
      insert into vt_request_lines (request_id, material_id, seq, qty, qty_on_hand, need_by)
      values (rq.id, v_mat, v_seq, v_qty, v_onhand, coalesce(v_need, rq.request_date + v_lead));
      n_added := n_added + 1;
    elsif ol.cancelled then
      -- B32: back in the file, the cancelled line of that material reopens.
      update vt_request_lines l
      set cancelled = false, closed = false, closed_at = null, seq = v_seq, qty = v_qty,
          qty_on_hand = v_onhand, need_by = coalesce(v_need, ol.need_by, rq.request_date + v_lead)
      where l.id = ol.id;
      n_added := n_added + 1;
    else
      v_need := coalesce(v_need, ol.need_by);
      if (ol.seq, ol.qty, ol.qty_on_hand, ol.need_by) is distinct from (v_seq, v_qty, v_onhand, v_need) then
        select coalesce(sum(d.qty), 0) into v_delivered
        from vt_deliveries d where d.line_id = ol.id and not d.cancelled;
        if v_qty < v_delivered then
          raise exception '%số lượng không được nhỏ hơn số đã giao (%)', prefix, vt_fmt_qty(v_delivered);
        end if;
        update vt_request_lines l
        set seq = v_seq, qty = v_qty, qty_on_hand = v_onhand, need_by = v_need,
            closed = case when l.closed and v_qty > l.qty then false else l.closed end,
            closed_at = case when l.closed and v_qty > l.qty then null else l.closed_at end
        where l.id = ol.id;
        n_changed := n_changed + 1;
      else
        n_unchanged := n_unchanged + 1;
      end if;
    end if;
  end loop;

  if not v_new then
    for ol in
      select * from vt_request_lines l
      where l.request_id = rq.id and not l.cancelled and l.material_id <> all (v_mats)
      order by l.seq, l.id
    loop
      if exists (select 1 from vt_deliveries d where d.line_id = ol.id and not d.cancelled) then
        raise exception 'Dòng % đã giao hàng, không bỏ được',
          (select m.code from vt_materials m where m.id = ol.material_id);
      end if;
      update vt_request_lines l set cancelled = true where l.id = ol.id;
      n_cancelled := n_cancelled + 1;
    end loop;
  end if;

  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('request_doc', coalesce(vt_json_text(p, 'source_file'), ''), n_lines,
          jsonb_build_object('request_id', rq.id, 'number', rq.number, 'new', v_new, 'added', n_added,
                             'changed', n_changed, 'cancelled', n_cancelled, 'unchanged', n_unchanged))
  returning id into v_log;
  return jsonb_build_object('request_id', rq.id, 'log_id', v_log, 'added', n_added, 'changed', n_changed,
                            'cancelled', n_cancelled, 'unchanged', n_unchanged);
end;
$$;

-- vt_update_request(p_request uuid, p jsonb) returns void
--   p = {approver_name, note}: each key present is written (null clears it).
create or replace function vt_update_request(p_request uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  update vt_requests t
  set approver_name = case when p ? 'approver_name' then vt_json_text(p, 'approver_name') else t.approver_name end,
      note = case when p ? 'note' then vt_json_text(p, 'note') else t.note end
  where t.id = p_request;
  if not found then
    raise exception 'Không tìm thấy phiếu đề xuất';
  end if;
end;
$$;

-- vt_update_request_lines(p_line_ids uuid[], p jsonb) returns int
--   PDX-4 bulk edit: the keys present among purchase_status, ycxk_no,
--   need_by, note, closed are written to every line; closed true stamps
--   closed_at (kept when already closed), false reopens (B33). A cancelled
--   line refuses the whole call. Returns the lines that actually changed.
create or replace function vt_update_request_lines(p_line_ids uuid[], p jsonb)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  has_status boolean;
  has_ycxk   boolean;
  has_need   boolean;
  has_note   boolean;
  has_closed boolean;
  v_status   text;
  v_ycxk     text;
  v_need     date;
  v_note     text;
  v_closed   boolean;
  n          int;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' or p_line_ids is null then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if cardinality(p_line_ids) > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  has_status := p ? 'purchase_status';
  has_ycxk := p ? 'ycxk_no';
  has_need := p ? 'need_by';
  has_note := p ? 'note';
  has_closed := p ? 'closed';
  if has_status then
    v_status := vt_json_text(p, 'purchase_status');
    if v_status is null or v_status not in ('requested', 'buying', 'shipping') then
      raise exception 'Trạng thái không hợp lệ';
    end if;
  end if;
  if has_ycxk then
    v_ycxk := vt_json_text(p, 'ycxk_no');
  end if;
  if has_need then
    v_need := vt_json_day(p, 'need_by', null);
    if v_need is null then
      raise exception 'Thiếu ngày cần hàng';
    end if;
  end if;
  if has_note then
    v_note := vt_json_text(p, 'note');
  end if;
  if has_closed then
    v_closed := vt_json_bool(p, 'closed', null);
    if v_closed is null then
      raise exception 'Dữ liệu không hợp lệ (closed)';
    end if;
  end if;

  perform 1 from vt_request_lines l where l.id = any (p_line_ids) order by l.id for update;
  if (select count(*) from vt_request_lines l where l.id = any (p_line_ids))
     <> (select count(distinct x.id) from unnest(p_line_ids) as x(id)) then
    raise exception 'Không tìm thấy dòng đề xuất';
  end if;
  if exists (select 1 from vt_request_lines l where l.id = any (p_line_ids) and l.cancelled) then
    raise exception 'Dòng đã huỷ';
  end if;

  update vt_request_lines l
  set purchase_status = case when has_status then v_status else l.purchase_status end,
      ycxk_no = case when has_ycxk then v_ycxk else l.ycxk_no end,
      need_by = case when has_need then v_need else l.need_by end,
      note = case when has_note then v_note else l.note end,
      closed = case when has_closed then v_closed else l.closed end,
      closed_at = case when not has_closed then l.closed_at
                       when v_closed then coalesce(l.closed_at, now())
                       else null end
  where l.id = any (p_line_ids)
    and (case when has_status then v_status else l.purchase_status end,
         case when has_ycxk then v_ycxk else l.ycxk_no end,
         case when has_need then v_need else l.need_by end,
         case when has_note then v_note else l.note end,
         case when has_closed then v_closed else l.closed end)
        is distinct from (l.purchase_status, l.ycxk_no, l.need_by, l.note, l.closed);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- vt_cancel_request_line(p_line uuid) returns void
--   A line nothing was delivered on.
create or replace function vt_cancel_request_line(p_line uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ln vt_request_lines%rowtype;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  select * into ln from vt_request_lines l where l.id = p_line for update;
  if not found then
    raise exception 'Không tìm thấy dòng đề xuất';
  end if;
  if ln.cancelled then
    raise exception 'Dòng đã huỷ';
  end if;
  if exists (select 1 from vt_deliveries d where d.line_id = ln.id and not d.cancelled) then
    raise exception 'Dòng đã giao hàng, không huỷ được';
  end if;
  update vt_request_lines l set cancelled = true where l.id = ln.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Nhận hàng (§9 RCV-1, C4, B17, B34, CR-12)
-- ---------------------------------------------------------------------------

-- vt_add_delivery(p jsonb) returns uuid
--   p = {line_id, delivered_on, qty, warehouse_id, note}: a live line, a day
--   up to today, 0 < qty <= what is still undelivered (an integer for
--   CCDC/MMTB), Kho nhận required and in use.
create or replace function vt_add_delivery(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_line      uuid;
  v_mat       uuid;
  ln          vt_request_lines%rowtype;
  v_grp       text;
  v_day       date;
  v_qty       numeric;
  v_wh        uuid;
  v_delivered numeric;
  v_left      numeric;
  v_id        uuid;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_line := vt_json_uuid(p, 'line_id', null);
  select l.material_id into v_mat from vt_request_lines l where l.id = v_line;
  if not found then
    raise exception 'Không tìm thấy dòng đề xuất';
  end if;
  -- The lock order of the delivery edits (material, settings, line).
  perform vt_lock_materials(array[v_mat]);
  perform 1 from vt_settings s where s.id = 1 for share;
  select * into ln from vt_request_lines l where l.id = v_line for update;
  if ln.cancelled then
    raise exception 'Dòng đã huỷ';
  end if;
  if ln.closed then
    raise exception 'Dòng đã đóng';
  end if;
  v_day := vt_json_day(p, 'delivered_on', null);
  perform vt_check_day(v_day, null, false);
  v_qty := vt_json_num(p, 'qty', null);
  perform vt_check_qty(v_qty, null, false);
  select m.grp into v_grp from vt_materials m where m.id = ln.material_id;
  if vt_is_asset_group(v_grp) and v_qty <> trunc(v_qty) then
    raise exception 'Vật tư CCDC/MMTB phải nhận số nguyên';
  end if;
  select coalesce(sum(d.qty), 0) into v_delivered from vt_deliveries d where d.line_id = ln.id and not d.cancelled;
  v_left := greatest(ln.qty - v_delivered, 0);
  if v_qty > v_left then
    raise exception 'Số lượng vượt số còn lại (%)', vt_fmt_qty(v_left);
  end if;
  v_wh := vt_json_uuid(p, 'warehouse_id', null);
  if v_wh is null then
    raise exception 'Cần chọn kho nhận';
  end if;
  perform vt_check_place(v_wh, null);
  insert into vt_deliveries (line_id, delivered_on, qty, warehouse_id, note)
  values (ln.id, v_day, v_qty, v_wh, vt_json_text(p, 'note'))
  returning id into v_id;
  return v_id;
end;
$$;

-- vt_edit_delivery(p_delivery uuid, p jsonb) returns uuid
--   Admin (B17, CR-12): p = {delivered_on, qty, warehouse_id, note}. The row
--   is cancelled and replaced by a new one (replaced_by), and what was put
--   away from it (movements and assets) is re-pointed to the new row. The new
--   qty fits the line and is never below what was put away. A historical row
--   stays historical (its warehouse may stay empty). Returns the new id.
create or replace function vt_edit_delivery(p_delivery uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat       uuid;
  dl          vt_deliveries%rowtype;
  ln          vt_request_lines%rowtype;
  v_grp       text;
  v_day       date;
  v_qty       numeric;
  v_wh        uuid;
  v_delivered numeric;
  v_left      numeric;
  v_put       numeric;
  v_id        uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  select l.material_id into v_mat
  from vt_deliveries d join vt_request_lines l on l.id = d.line_id
  where d.id = p_delivery;
  if not found then
    raise exception 'Không tìm thấy phiếu giao';
  end if;
  perform vt_lock_materials(array[v_mat]);
  perform 1 from vt_settings s where s.id = 1 for share;
  select * into dl from vt_deliveries d where d.id = p_delivery for update;
  if dl.cancelled then
    raise exception 'Phiếu giao đã huỷ';
  end if;
  select * into ln from vt_request_lines l where l.id = dl.line_id for update;

  v_day := vt_json_day(p, 'delivered_on', null);
  perform vt_check_day(v_day, null, false);
  v_qty := vt_json_num(p, 'qty', null);
  perform vt_check_qty(v_qty, null, false);
  select m.grp into v_grp from vt_materials m where m.id = ln.material_id;
  if vt_is_asset_group(v_grp) and v_qty <> trunc(v_qty) then
    raise exception 'Vật tư CCDC/MMTB phải nhận số nguyên';
  end if;
  select coalesce(sum(d.qty), 0) into v_delivered
  from vt_deliveries d where d.line_id = ln.id and not d.cancelled and d.id <> dl.id;
  v_left := greatest(ln.qty - v_delivered, 0);
  if v_qty > v_left then
    raise exception 'Số lượng vượt số còn lại (%)', vt_fmt_qty(v_left);
  end if;
  v_put := vt_delivery_put_away(dl.id);
  if v_qty < v_put then
    raise exception 'Số lượng mới nhỏ hơn số đã nhập kho (%)', vt_fmt_qty(v_put);
  end if;
  v_wh := vt_json_uuid(p, 'warehouse_id', null);
  if v_wh is null and not dl.historical then
    raise exception 'Cần chọn kho nhận';
  end if;
  -- A warehouse stopped since keeps the rows already in it.
  if v_wh is distinct from dl.warehouse_id and v_wh is not null then
    perform vt_check_place(v_wh, null);
  end if;

  insert into vt_deliveries (line_id, delivered_on, qty, warehouse_id, note, historical)
  values (dl.line_id, v_day, v_qty, v_wh, vt_json_text(p, 'note'), dl.historical)
  returning id into v_id;
  update vt_deliveries d set cancelled = true, cancelled_at = now(), replaced_by = v_id where d.id = dl.id;
  update vt_movements v set delivery_id = v_id where v.delivery_id = dl.id;
  update vt_assets a set delivery_id = v_id where a.delivery_id = dl.id;
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
  return v_id;
end;
$$;

-- vt_cancel_delivery(p_delivery uuid) returns void
--   Admin (B17): only while nothing was put away from it.
create or replace function vt_cancel_delivery(p_delivery uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat uuid;
  dl    vt_deliveries%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  select l.material_id into v_mat
  from vt_deliveries d join vt_request_lines l on l.id = d.line_id
  where d.id = p_delivery;
  if not found then
    raise exception 'Không tìm thấy phiếu giao';
  end if;
  perform vt_lock_materials(array[v_mat]);
  perform 1 from vt_settings s where s.id = 1 for share;
  select * into dl from vt_deliveries d where d.id = p_delivery for update;
  if dl.cancelled then
    raise exception 'Phiếu giao đã huỷ';
  end if;
  if vt_delivery_put_away(dl.id) > 0 then
    raise exception 'Đã nhập kho một phần, huỷ phiếu nhập kho trước';
  end if;
  update vt_deliveries d set cancelled = true, cancelled_at = now() where d.id = dl.id;
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Nhập kho, Nhập khác, Chuyển (§10 STK-1/2/5, BAT-1, B7, B16, B27, B30,
--    CR-11)
-- ---------------------------------------------------------------------------

-- vt_put_away(p jsonb) returns jsonb
--   p = {delivery_id, warehouse_id, location_id, occurred_on, parts:[{qty,
--   batch}], assets:[{mgmt_code}]} (vt_write_stock_in). A live delivery only
--   (B30); the total stays within what it still waits for. Movements carry
--   the request's project and the delivery; assets the delivery (CR-11).
--   Returns {movement_ids, asset_ids}.
create or replace function vt_put_away(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_del uuid;
  v_mat uuid;
  v_prj uuid;
  dl    vt_deliveries%rowtype;
  v_day date;
  v_wh  uuid;
  v_loc uuid;
  res   jsonb;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_del := vt_json_uuid(p, 'delivery_id', null);
  select l.material_id, r.project_id into v_mat, v_prj
  from vt_deliveries d
  join vt_request_lines l on l.id = d.line_id
  join vt_requests r on r.id = l.request_id
  where d.id = v_del;
  if not found then
    raise exception 'Không tìm thấy phiếu giao';
  end if;
  perform vt_lock_materials(array[v_mat]);
  perform 1 from vt_settings s where s.id = 1 for share;
  select * into dl from vt_deliveries d where d.id = v_del for update;
  if dl.historical or dl.cancelled then
    raise exception 'Phiếu giao không nhập kho được';
  end if;
  v_day := vt_json_day(p, 'occurred_on', null);
  perform vt_check_day(v_day, null, true);
  v_wh := vt_json_uuid(p, 'warehouse_id', null);
  v_loc := vt_json_uuid(p, 'location_id', null);
  perform vt_check_place(v_wh, v_loc);
  res := vt_write_stock_in('putaway', v_mat, v_wh, v_loc, v_day, p -> 'parts', p -> 'assets', v_prj, dl.id,
                           null, greatest(dl.qty - vt_delivery_put_away(dl.id), 0));
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
  return res;
end;
$$;

-- vt_other_in(p jsonb) returns jsonb
--   Nhập khác (STK-2): p = {material_id, warehouse_id, location_id,
--   occurred_on, reason, parts, assets}; the reason is required, the material
--   in use (B26). Returns {movement_ids, asset_ids}.
create or replace function vt_other_in(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason text;
  v_mat    uuid;
  v_active boolean;
  v_day    date;
  v_wh     uuid;
  v_loc    uuid;
  res      jsonb;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_reason := vt_json_text(p, 'reason');
  if v_reason is null then
    raise exception 'Cần nhập lý do';
  end if;
  v_mat := vt_json_uuid(p, 'material_id', null);
  if v_mat is null then
    raise exception 'Thiếu vật tư';
  end if;
  perform vt_lock_materials(array[v_mat]);
  perform 1 from vt_settings s where s.id = 1 for share;
  select m.active into v_active from vt_materials m where m.id = v_mat;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  if not v_active then
    raise exception 'Vật tư đã ngừng sử dụng';
  end if;
  v_day := vt_json_day(p, 'occurred_on', null);
  perform vt_check_day(v_day, null, true);
  v_wh := vt_json_uuid(p, 'warehouse_id', null);
  v_loc := vt_json_uuid(p, 'location_id', null);
  perform vt_check_place(v_wh, v_loc);
  res := vt_write_stock_in('other_in', v_mat, v_wh, v_loc, v_day, p -> 'parts', p -> 'assets', null, null,
                           v_reason, null);
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
  return res;
end;
$$;

-- vt_transfer(p jsonb) returns uuid
--   STK-5: p = {material_id, from_warehouse_id, from_location_id, batch_id,
--   to_warehouse_id, to_location_id, qty, occurred_on}: a transfer_out /
--   transfer_in pair, qty within the source row's stock. Returns the pair
--   id. (contract choice) CCDC/MMTB move by asset (vt_transfer_asset).
create or replace function vt_transfer(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat      uuid;
  mat        vt_materials%rowtype;
  v_from_wh  uuid;
  v_from_loc uuid;
  v_batch    uuid;
  v_to_wh    uuid;
  v_to_loc   uuid;
  v_qty      numeric;
  v_day      date;
  v_avail    numeric;
  v_pair     uuid := gen_random_uuid();
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_mat := vt_json_uuid(p, 'material_id', null);
  if v_mat is null then
    raise exception 'Thiếu vật tư';
  end if;
  perform vt_lock_materials(array[v_mat]);
  perform 1 from vt_settings s where s.id = 1 for share;
  select * into mat from vt_materials m where m.id = v_mat;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  if vt_is_asset_group(mat.grp) then
    raise exception 'CCDC/MMTB chuyển theo mã quản lý';
  end if;
  v_from_wh := vt_json_uuid(p, 'from_warehouse_id', null);
  if v_from_wh is null then
    raise exception 'Cần chọn kho nguồn';
  end if;
  perform 1 from vt_warehouses w where w.id = v_from_wh;
  if not found then
    raise exception 'Không tìm thấy kho';
  end if;
  v_from_loc := vt_json_uuid(p, 'from_location_id', null);
  if v_from_loc is not null then
    perform 1 from vt_locations l where l.id = v_from_loc and l.warehouse_id = v_from_wh;
    if not found then
      raise exception 'Vị trí không thuộc kho';
    end if;
  end if;
  v_batch := vt_json_uuid(p, 'batch_id', null);
  if v_batch is null and mat.batch_tracked then
    raise exception 'Cần chọn lô';
  end if;
  if v_batch is not null then
    if not mat.batch_tracked then
      raise exception 'Vật tư không quản lý theo batch';
    end if;
    perform 1 from vt_batches b where b.id = v_batch and b.material_id = v_mat;
    if not found then
      raise exception 'Batch không thuộc vật tư';
    end if;
  end if;
  v_to_wh := vt_json_uuid(p, 'to_warehouse_id', null);
  v_to_loc := vt_json_uuid(p, 'to_location_id', null);
  perform vt_check_place(v_to_wh, v_to_loc);
  if v_to_wh = v_from_wh and v_to_loc is not distinct from v_from_loc then
    raise exception 'Vị trí đích trùng vị trí nguồn';
  end if;
  v_qty := vt_json_num(p, 'qty', null);
  perform vt_check_qty(v_qty, null, false);
  v_day := vt_json_day(p, 'occurred_on', null);
  perform vt_check_day(v_day, null, true);
  v_avail := vt_stock_at(v_mat, v_from_wh, v_from_loc, v_batch);
  if v_qty > v_avail then
    raise exception 'Không đủ tồn: còn %', vt_fmt_qty(v_avail);
  end if;
  insert into vt_movements (kind, material_id, warehouse_id, location_id, batch_id, qty, occurred_on, pair_id)
  values ('transfer_out', v_mat, v_from_wh, v_from_loc, v_batch, -v_qty, v_day, v_pair),
         ('transfer_in', v_mat, v_to_wh, v_to_loc, v_batch, v_qty, v_day, v_pair);
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
  return v_pair;
end;
$$;

-- vt_transfer_asset(p_asset uuid, p_warehouse uuid, p_location uuid, p_on
--                   date) returns void
--   An asset in stock or waiting for repair moves to another place in use;
--   event 'transfer' (B7).
create or replace function vt_transfer_asset(p_asset uuid, p_warehouse uuid, p_location uuid, p_on date)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat uuid;
  ast   vt_assets%rowtype;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  select a.material_id into v_mat from vt_assets a where a.id = p_asset;
  if not found then
    raise exception 'Không tìm thấy tài sản';
  end if;
  perform vt_lock_materials(array[v_mat]);
  select * into ast from vt_assets a where a.id = p_asset for update;
  if not ast.active or ast.status not in ('in_stock', 'repair') then
    raise exception 'Tài sản % không ở trong kho', ast.mgmt_code;
  end if;
  perform vt_check_day(p_on, null, false);
  perform vt_check_place(p_warehouse, p_location);
  if p_warehouse = ast.warehouse_id and p_location is not distinct from ast.location_id then
    raise exception 'Vị trí đích trùng vị trí nguồn';
  end if;
  update vt_assets a set warehouse_id = p_warehouse, location_id = p_location where a.id = ast.id;
  insert into vt_asset_events (asset_id, kind, event_on, warehouse_id, location_id)
  values (ast.id, 'transfer', p_on, p_warehouse, p_location);
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Cấp phát (§11 ISS-1..4, BAT-2/3, B5, B6, B19, B20, B23, B24, C12)
-- ---------------------------------------------------------------------------

-- vt_create_issue(p jsonb) returns jsonb
--   IssuePayload (contract §3.2) = {project_id, issued_on, requester,
--   issuer, receiver, usage_location_id, note, lines:[{material_id, qty,
--   warehouse_id, location_id, batch_id, asset_id, expired_confirmed}]}
--   (+ optional return_due_on, header or line, R-MMTBDUE). Locks every
--   material of the lines and of their assets, then the assets. Returns
--   {issue_id, lines:[{line_id, seq, stock_before, stock_after,
--   outside_budget}]}.
create or replace function vt_create_issue(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_assets uuid[];
  v_mats   uuid[];
  res      jsonb;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_assets := vt_json_ids(p -> 'lines', 'asset_id');
  v_mats := vt_json_ids(p -> 'lines', 'material_id')
            || coalesce((select array_agg(a.material_id) from vt_assets a
                         where a.id = any (v_assets) and a.material_id is not null), '{}'::uuid[]);
  perform vt_lock_materials(v_mats);
  perform 1 from vt_settings s where s.id = 1 for share;
  perform 1 from vt_assets a where a.id = any (v_assets) order by a.id for update;
  res := vt_write_issue(null, p, false);
  perform vt_assert_no_negative(v_mats, 'Không đủ tồn');
  return res;
end;
$$;

-- vt_edit_issue(p_issue uuid, p jsonb) returns jsonb
--   Admin, any time (ISS-4, Q33): the same payload. The live lines are
--   released first (B19: their quantities count as available again; B20:
--   refused once an asset of the issue was returned), then the header and
--   the new lines are written as on create, without the active-project rule.
--   Each old line points at the first new line of its material (of its asset
--   when it has none), null when dropped (C12). A person left as stored is
--   kept even if no longer active (R-EDITPERSON); assets are released only
--   into a place still in use. A historical issue gets its
--   header and lines replaced without movements (B10). Returns as create.
create or replace function vt_edit_issue(p_issue uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  iss      vt_issues%rowtype;
  v_assets uuid[];
  v_mats   uuid[];
  v_old    uuid[];
  res      jsonb;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  perform 1 from vt_issues i where i.id = p_issue;
  if not found then
    raise exception 'Không tìm thấy phiếu cấp phát';
  end if;
  v_assets := vt_json_ids(p -> 'lines', 'asset_id')
              || coalesce((select array_agg(l.asset_id) from vt_issue_lines l
                           where l.issue_id = p_issue and not l.cancelled and l.asset_id is not null), '{}'::uuid[]);
  v_mats := vt_json_ids(p -> 'lines', 'material_id')
            || coalesce((select array_agg(l.material_id) from vt_issue_lines l
                         where l.issue_id = p_issue and not l.cancelled and l.material_id is not null), '{}'::uuid[])
            || coalesce((select array_agg(a.material_id) from vt_assets a
                         where a.id = any (v_assets) and a.material_id is not null), '{}'::uuid[]);
  perform vt_lock_materials(v_mats);
  perform 1 from vt_settings s where s.id = 1 for share;
  select * into iss from vt_issues i where i.id = p_issue for update;
  if iss.cancelled then
    raise exception 'Phiếu cấp phát đã huỷ';
  end if;
  -- The lines were read before the locks; another edit in between would
  -- have left lines whose materials are not locked.
  if exists (
    select 1 from vt_issue_lines l
    where l.issue_id = p_issue and not l.cancelled
      and ((l.material_id is not null and l.material_id <> all (v_mats))
           or (l.asset_id is not null and l.asset_id <> all (v_assets)))
  ) then
    raise exception 'Phiếu cấp phát vừa thay đổi, hãy tải lại';
  end if;
  perform 1 from vt_assets a where a.id = any (v_assets) order by a.id for update;

  v_old := vt_release_issue_lines(p_issue, iss.historical);
  res := vt_write_issue(p_issue, p, iss.historical);
  update vt_issue_lines o
  set replaced_by = (
    select n.id from vt_issue_lines n
    where n.issue_id = p_issue and not n.cancelled
      and (n.material_id = o.material_id or (o.material_id is null and n.asset_id = o.asset_id))
    order by n.seq, n.id
    limit 1)
  where o.id = any (v_old);
  perform vt_assert_no_negative(v_mats, 'Không đủ tồn');
  return res;
end;
$$;

-- vt_cancel_issue(p_issue uuid, p_reason text) returns void
--   Admin, any time (ISS-4): with a reason. Lines and their movements are
--   cancelled, assets go back in stock (refused once returned, B20).
create or replace function vt_cancel_issue(p_issue uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  iss      vt_issues%rowtype;
  v_reason text := nullif(btrim(normalize(p_reason, NFC)), '');
  v_assets uuid[];
  v_mats   uuid[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if v_reason is null then
    raise exception 'Cần nhập lý do huỷ';
  end if;
  perform 1 from vt_issues i where i.id = p_issue;
  if not found then
    raise exception 'Không tìm thấy phiếu cấp phát';
  end if;
  v_assets := coalesce((select array_agg(l.asset_id) from vt_issue_lines l
                        where l.issue_id = p_issue and not l.cancelled and l.asset_id is not null), '{}'::uuid[]);
  v_mats := coalesce((select array_agg(l.material_id) from vt_issue_lines l
                      where l.issue_id = p_issue and not l.cancelled and l.material_id is not null), '{}'::uuid[]);
  perform vt_lock_materials(v_mats);
  perform 1 from vt_settings s where s.id = 1 for share;
  select * into iss from vt_issues i where i.id = p_issue for update;
  if iss.cancelled then
    raise exception 'Phiếu cấp phát đã huỷ';
  end if;
  if exists (
    select 1 from vt_issue_lines l
    where l.issue_id = p_issue and not l.cancelled
      and ((l.material_id is not null and l.material_id <> all (v_mats))
           or (l.asset_id is not null and l.asset_id <> all (v_assets)))
  ) then
    raise exception 'Phiếu cấp phát vừa thay đổi, hãy tải lại';
  end if;
  perform 1 from vt_assets a where a.id = any (v_assets) order by a.id for update;

  perform vt_release_issue_lines(p_issue, iss.historical);
  update vt_issues i set cancelled = true, cancel_reason = v_reason, cancelled_at = now() where i.id = iss.id;
  perform vt_assert_no_negative(v_mats, 'Không đủ tồn');
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Hoàn trả, Sửa xong, Thanh lý (§12 RET-1/2, Q37, B21, B28)
-- ---------------------------------------------------------------------------

-- vt_create_return(p jsonb) returns uuid[]
--   p = {asset_ids, returned_on, project_id, returner, receiver, condition,
--   warehouse_id, location_id, damage_note, repair_slip_no}. Each asset must
--   be issued, and the day no earlier than its issue. One return row per
--   asset, tied to its open issue line (the live line not returned yet) and
--   to project_id or else the asset's
--   project. new/used/good -> in stock at the place; damaged (note and slip
--   required) -> repair at the place; disposed -> disposed, no place. Holder
--   and project cleared; event 'return' (+ 'dispose'). Returns the return
--   ids in input order.
create or replace function vt_create_return(p jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ids    uuid[];
  v_cond   text;
  v_status text;
  v_day    date;
  v_prj    uuid;
  ret_emp  uuid;
  ret_prof uuid;
  ret_name text;
  rcv_emp  uuid;
  rcv_prof uuid;
  rcv_name text;
  v_note   text;
  v_slip   text;
  v_wh     uuid;
  v_loc    uuid;
  v_mats   uuid[];
  v_aid    uuid;
  ast      vt_assets%rowtype;
  v_line   uuid;
  v_rprj   uuid;
  v_id     uuid;
  v_out    uuid[] := '{}';
  v_issued date;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if coalesce(jsonb_typeof(p -> 'asset_ids'), '') <> 'array' then
    raise exception 'Cần chọn tài sản';
  end if;
  if jsonb_array_length(p -> 'asset_ids') = 0 then
    raise exception 'Cần chọn tài sản';
  end if;
  if jsonb_array_length(p -> 'asset_ids') > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  select array_agg(case when jsonb_typeof(x.j) = 'string'
                         and btrim(x.j #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        then btrim(x.j #>> '{}')::uuid end
                   order by x.ord)
  into v_ids
  from jsonb_array_elements(p -> 'asset_ids') with ordinality as x(j, ord);
  if array_position(v_ids, null) is not null then
    raise exception 'Dữ liệu không hợp lệ (asset_ids)';
  end if;
  v_cond := vt_json_text(p, 'condition');
  if v_cond is null or v_cond not in ('new', 'used', 'good', 'damaged', 'disposed') then
    raise exception 'Tình trạng không hợp lệ';
  end if;
  v_day := vt_json_day(p, 'returned_on', null);
  perform vt_check_day(v_day, null, false);
  v_prj := vt_json_uuid(p, 'project_id', null);
  if v_prj is not null then
    perform 1 from projects pr where pr.id = v_prj;
    if not found then
      raise exception 'Không tìm thấy dự án';
    end if;
  end if;
  select x.employee_id, x.profile_id, x.name into ret_emp, ret_prof, ret_name
  from vt_resolve_person(p -> 'returner', 'Người trả') as x;
  select x.employee_id, x.profile_id, x.name into rcv_emp, rcv_prof, rcv_name
  from vt_resolve_person(p -> 'receiver', 'Người tiếp nhận') as x;
  v_note := vt_json_text(p, 'damage_note');
  v_slip := vt_json_text(p, 'repair_slip_no');
  if v_cond = 'damaged' and (v_note is null or v_slip is null) then
    raise exception 'Hư hỏng: cần ghi chú hư hỏng và số phiếu sửa chữa';
  end if;
  if v_cond <> 'disposed' then
    v_wh := vt_json_uuid(p, 'warehouse_id', null);
    if v_wh is null then
      raise exception 'Cần chọn kho nhận';
    end if;
    v_loc := vt_json_uuid(p, 'location_id', null);
    perform vt_check_place(v_wh, v_loc);
  end if;
  -- Q37: Mới / Đã sử dụng / Tốt back in stock; Hư hỏng waits for repair.
  v_status := case v_cond when 'damaged' then 'repair' when 'disposed' then 'disposed' else 'in_stock' end;

  select coalesce(array_agg(distinct a.material_id), '{}'::uuid[]) into v_mats
  from vt_assets a where a.id = any (v_ids) and a.material_id is not null;
  perform vt_lock_materials(v_mats);
  perform 1 from vt_assets a where a.id = any (v_ids) order by a.id for update;

  foreach v_aid in array v_ids loop
    select * into ast from vt_assets a where a.id = v_aid;
    if not found or not ast.active then
      raise exception 'Không tìm thấy tài sản';
    end if;
    if ast.status <> 'issued' then
      raise exception 'Tài sản % không ở trạng thái Đang cấp', ast.mgmt_code;
    end if;
    select l.id, i.issued_on into v_line, v_issued
    from vt_issue_lines l join vt_issues i on i.id = l.issue_id
    where l.asset_id = ast.id and not l.cancelled and not i.cancelled
      and not exists (select 1 from vt_returns r where r.issue_line_id = l.id and not r.cancelled)
    order by i.issued_on desc, l.created_at desc, l.id desc
    limit 1;
    if v_day < v_issued then
      raise exception 'Ngày trả trước ngày cấp phát';
    end if;
    v_rprj := coalesce(v_prj, ast.project_id);
    insert into vt_returns (asset_id, issue_line_id, project_id, returned_on,
                            returner_employee_id, returner_profile_id, returner_name,
                            receiver_employee_id, receiver_profile_id, receiver_name,
                            condition, warehouse_id, location_id, damage_note, repair_slip_no)
    values (ast.id, v_line, v_rprj, v_day, ret_emp, ret_prof, ret_name, rcv_emp, rcv_prof, rcv_name,
            v_cond, v_wh, v_loc, v_note, v_slip)
    returning id into v_id;
    update vt_assets a
    set status = v_status, warehouse_id = v_wh, location_id = v_loc,
        holder_employee_id = null, holder_profile_id = null, holder_name = null,
        project_id = null, return_due_on = null
    where a.id = ast.id;
    insert into vt_asset_events (asset_id, kind, event_on, project_id, person_name, warehouse_id, location_id,
                                 ref_issue_line_id, ref_return_id, note)
    values (ast.id, 'return', v_day, v_rprj, ret_name, v_wh, v_loc, v_line, v_id, v_note);
    if v_cond = 'disposed' then
      insert into vt_asset_events (asset_id, kind, event_on, project_id, person_name, ref_issue_line_id,
                                   ref_return_id)
      values (ast.id, 'dispose', v_day, v_rprj, ret_name, v_line, v_id);
    end if;
    v_out := v_out || v_id;
  end loop;
  perform vt_assert_no_negative(v_mats, 'Không đủ tồn');
  return v_out;
end;
$$;

-- vt_set_return_file(p_return uuid, p_path text) returns void
--   The repair slip uploaded to the bucket: 'repairs/<returnId>.<ext>'.
create or replace function vt_set_return_file(p_return uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prefix text := 'repairs/' || p_return::text || '.';
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  perform 1 from vt_returns r where r.id = p_return;
  if not found then
    raise exception 'Không tìm thấy phiếu trả';
  end if;
  if p_path is null or left(p_path, length(v_prefix)) <> v_prefix or length(p_path) = length(v_prefix)
     or strpos(substr(p_path, length(v_prefix) + 1), '/') > 0 then
    raise exception 'Đường dẫn file không hợp lệ';
  end if;
  update vt_returns r set repair_file_path = p_path where r.id = p_return;
end;
$$;

-- vt_repair_done(p_asset uuid, p_warehouse uuid, p_location uuid, p_on date)
--   returns void. Sửa xong (RET-2): a repair asset back in stock at a place
--   in use; event 'repair_done'.
create or replace function vt_repair_done(p_asset uuid, p_warehouse uuid, p_location uuid, p_on date)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat uuid;
  ast   vt_assets%rowtype;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  select a.material_id into v_mat from vt_assets a where a.id = p_asset;
  if not found then
    raise exception 'Không tìm thấy tài sản';
  end if;
  perform vt_lock_materials(array[v_mat]);
  select * into ast from vt_assets a where a.id = p_asset for update;
  if not ast.active or ast.status <> 'repair' then
    raise exception 'Tài sản không ở trạng thái Chờ sửa';
  end if;
  perform vt_check_day(p_on, null, false);
  perform vt_check_place(p_warehouse, p_location);
  update vt_assets a set status = 'in_stock', warehouse_id = p_warehouse, location_id = p_location
  where a.id = ast.id;
  insert into vt_asset_events (asset_id, kind, event_on, warehouse_id, location_id)
  values (ast.id, 'repair_done', p_on, p_warehouse, p_location);
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
end;
$$;

-- vt_dispose_asset(p_asset uuid, p_on date, p_note text) returns void
--   Thanh lý (RET-2; a lost asset too, B28): from stock or repair;
--   event 'dispose'.
create or replace function vt_dispose_asset(p_asset uuid, p_on date, p_note text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat uuid;
  ast   vt_assets%rowtype;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  select a.material_id into v_mat from vt_assets a where a.id = p_asset;
  if not found then
    raise exception 'Không tìm thấy tài sản';
  end if;
  perform vt_lock_materials(array[v_mat]);
  select * into ast from vt_assets a where a.id = p_asset for update;
  if not ast.active or ast.status not in ('in_stock', 'repair') then
    raise exception 'Chỉ thanh lý tài sản trong kho hoặc chờ sửa';
  end if;
  perform vt_check_day(p_on, null, false);
  update vt_assets a
  set status = 'disposed', warehouse_id = null, location_id = null,
      holder_employee_id = null, holder_profile_id = null, holder_name = null, project_id = null,
      return_due_on = null
  where a.id = ast.id;
  insert into vt_asset_events (asset_id, kind, event_on, note)
  values (ast.id, 'dispose', p_on, nullif(btrim(normalize(p_note, NFC)), ''));
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
end;
$$;

-- vt_cancel_return(p_return uuid) returns void
--   Admin (B21): refused when the asset moved since the return -- it is no
--   longer as the return left it (status, place), or an event of it was
--   recorded after the return's own. Events of one transaction share their
--   created_at, so the state check is what catches a move in the same
--   transaction. The asset goes back to issued with the issue line's
--   receiver and project and the Hạn trả it had; event 'return_cancel'.
create or replace function vt_cancel_return(p_return uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat      uuid;
  ret        vt_returns%rowtype;
  ast        vt_assets%rowtype;
  v_expected text;
  v_at       timestamptz;
  v_prj      uuid;
  h_emp      uuid;
  h_prof     uuid;
  h_name     text;
  v_due      date;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  select a.material_id into v_mat
  from vt_returns r join vt_assets a on a.id = r.asset_id
  where r.id = p_return;
  if not found then
    raise exception 'Không tìm thấy phiếu trả';
  end if;
  perform vt_lock_materials(array[v_mat]);
  select * into ret from vt_returns r where r.id = p_return for update;
  if ret.cancelled then
    raise exception 'Phiếu trả đã huỷ';
  end if;
  select * into ast from vt_assets a where a.id = ret.asset_id for update;
  v_expected := case ret.condition when 'damaged' then 'repair' when 'disposed' then 'disposed' else 'in_stock' end;
  select max(e.created_at) into v_at from vt_asset_events e where e.ref_return_id = ret.id and e.kind = 'return';
  if not ast.active or ast.status <> v_expected
     or ast.warehouse_id is distinct from ret.warehouse_id or ast.location_id is distinct from ret.location_id
     or exists (select 1 from vt_asset_events e
                where e.asset_id = ast.id and e.created_at > coalesce(v_at, ret.created_at)) then
    raise exception 'Tài sản đã thay đổi sau lần trả này, không huỷ được';
  end if;

  v_prj := ret.project_id;
  if ret.issue_line_id is not null then
    select i.project_id, i.receiver_employee_id, i.receiver_profile_id, i.receiver_name
    into v_prj, h_emp, h_prof, h_name
    from vt_issue_lines l join vt_issues i on i.id = l.issue_id
    where l.id = ret.issue_line_id;
  end if;
  -- The Hạn trả the return cleared (R-MMTBDUE): the audit image of the
  -- asset row before the return's own update, written in the return's
  -- transaction (so at = the return's created_at).
  select (g.old_row ->> 'return_due_on')::date into v_due
  from vt_audit_log g
  where g.table_name = 'vt_assets' and g.row_id = ast.id::text and g.op = 'UPDATE'
    and g.at = ret.created_at and g.old_row ->> 'status' = 'issued'
    and g.new_row ->> 'status' = v_expected
  order by g.id
  limit 1;
  update vt_assets a
  set status = 'issued', warehouse_id = null, location_id = null,
      holder_employee_id = h_emp, holder_profile_id = h_prof, holder_name = h_name, project_id = v_prj,
      return_due_on = v_due
  where a.id = ast.id;
  update vt_returns r set cancelled = true, cancelled_at = now() where r.id = ret.id;
  insert into vt_asset_events (asset_id, kind, event_on, project_id, person_name, ref_issue_line_id, ref_return_id)
  values (ast.id, 'return_cancel', vt_today(), v_prj, h_name, ret.issue_line_id, ret.id);
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Tài sản (§12 AST-1, B8, CR-11)
-- ---------------------------------------------------------------------------

-- vt_save_asset(p jsonb) returns uuid
--   p = {id?, mgmt_code, material_id, name, full_name, model, maker, unit,
--   team, dept, remark, warehouse_id, location_id}. Mã VTTB optional (B8),
--   else a CCDC/MMTB material. No id registers the asset in stock at a place
--   in use (event 'register'); a missing name / unit takes the material's.
--   An id edits the descriptive fields only -- never status or place (use
--   vt_transfer_asset) -- with an 'edit' event when something changed.
--   Mã quản lý unique case-insensitively.
create or replace function vt_save_asset(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id    uuid;
  v_code  text;
  v_mat   uuid;
  v_old   uuid;
  v_grp   text;
  v_mname text;
  v_munit text;
  v_name  text;
  v_unit  text;
  v_wh    uuid;
  v_loc   uuid;
  ast     vt_assets%rowtype;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_id := vt_json_uuid(p, 'id', null);
  v_code := vt_json_text(p, 'mgmt_code');
  if v_code is null then
    raise exception 'Thiếu mã quản lý';
  end if;
  v_mat := vt_json_uuid(p, 'material_id', null);
  if v_mat is not null then
    select m.grp, m.name, m.unit into v_grp, v_mname, v_munit from vt_materials m where m.id = v_mat;
    if not found then
      raise exception 'Không tìm thấy vật tư';
    end if;
    if not vt_is_asset_group(v_grp) then
      raise exception 'Mã VTTB không phải CCDC/MMTB';
    end if;
  end if;
  v_name := coalesce(vt_json_text(p, 'name'), v_mname);
  if v_name is null then
    raise exception 'Thiếu tên tài sản';
  end if;
  v_unit := vt_json_text(p, 'unit');

  if v_id is null then
    perform vt_lock_materials(array[v_mat]);
    v_wh := vt_json_uuid(p, 'warehouse_id', null);
    v_loc := vt_json_uuid(p, 'location_id', null);
    perform vt_check_place(v_wh, v_loc);
    if exists (select 1 from vt_assets a where lower(a.mgmt_code) = lower(v_code)) then
      raise exception 'Mã quản lý đã tồn tại: %', v_code;
    end if;
    begin
      insert into vt_assets (mgmt_code, material_id, name, full_name, model, maker, unit, team, dept, remark,
                             status, warehouse_id, location_id)
      values (v_code, v_mat, v_name, vt_json_text(p, 'full_name'), vt_json_text(p, 'model'),
              vt_json_text(p, 'maker'), coalesce(v_unit, v_munit), vt_json_text(p, 'team'),
              vt_json_text(p, 'dept'), vt_json_text(p, 'remark'), 'in_stock', v_wh, v_loc)
      returning id into v_id;
    exception when unique_violation then
      raise exception 'Mã quản lý đã tồn tại: %', v_code;
    end;
    insert into vt_asset_events (asset_id, kind, event_on, warehouse_id, location_id)
    values (v_id, 'register', vt_today(), v_wh, v_loc);
    perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
    return v_id;
  end if;

  select a.material_id into v_old from vt_assets a where a.id = v_id;
  if not found then
    raise exception 'Không tìm thấy tài sản';
  end if;
  perform vt_lock_materials(array[v_old, v_mat]);
  select * into ast from vt_assets a where a.id = v_id for update;
  -- Mã VTTB is fixed once the asset was received, issued or returned (its
  -- lines and project figures carry that material).
  if v_mat is distinct from ast.material_id
     and (ast.delivery_id is not null
          or exists (select 1 from vt_issue_lines l where l.asset_id = ast.id)
          or exists (select 1 from vt_returns r where r.asset_id = ast.id)) then
    raise exception 'Tài sản đã có phát sinh, không đổi được Mã VTTB';
  end if;
  if exists (select 1 from vt_assets a where lower(a.mgmt_code) = lower(v_code) and a.id <> v_id) then
    raise exception 'Mã quản lý đã tồn tại: %', v_code;
  end if;
  begin
    update vt_assets a
    set mgmt_code = v_code, material_id = v_mat, name = v_name, full_name = vt_json_text(p, 'full_name'),
        model = vt_json_text(p, 'model'), maker = vt_json_text(p, 'maker'), unit = v_unit,
        team = vt_json_text(p, 'team'), dept = vt_json_text(p, 'dept'), remark = vt_json_text(p, 'remark')
    where a.id = v_id
      and (a.mgmt_code, a.material_id, a.name, a.full_name, a.model, a.maker, a.unit, a.team, a.dept, a.remark)
          is distinct from
          (v_code, v_mat, v_name, vt_json_text(p, 'full_name'), vt_json_text(p, 'model'),
           vt_json_text(p, 'maker'), v_unit, vt_json_text(p, 'team'), vt_json_text(p, 'dept'),
           vt_json_text(p, 'remark'));
  exception when unique_violation then
    raise exception 'Mã quản lý đã tồn tại: %', v_code;
  end;
  if found then
    insert into vt_asset_events (asset_id, kind, event_on, project_id, warehouse_id, location_id)
    values (v_id, 'edit', vt_today(), ast.project_id, ast.warehouse_id, ast.location_id);
  end if;
  perform vt_assert_no_negative(array[v_old, v_mat], 'Không đủ tồn');
  return v_id;
end;
$$;

-- vt_deactivate_asset(p_asset uuid) returns void
--   Admin (CR-11): undoes a mistaken registration -- an asset in stock that
--   only ever was registered, edited or moved between places -- by
--   active = false (never deleted); event 'deactivate'.
create or replace function vt_deactivate_asset(p_asset uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat uuid;
  ast   vt_assets%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  select a.material_id into v_mat from vt_assets a where a.id = p_asset;
  if not found then
    raise exception 'Không tìm thấy tài sản';
  end if;
  perform vt_lock_materials(array[v_mat]);
  select * into ast from vt_assets a where a.id = p_asset for update;
  if not ast.active then
    raise exception 'Tài sản đã huỷ đăng ký';
  end if;
  if ast.status <> 'in_stock'
     or exists (select 1 from vt_asset_events e
                where e.asset_id = ast.id and e.kind not in ('register', 'edit', 'transfer'))
     or exists (select 1 from vt_issue_lines l where l.asset_id = ast.id)
     or exists (select 1 from vt_returns r where r.asset_id = ast.id) then
    raise exception 'Tài sản đã có phát sinh, không huỷ đăng ký được';
  end if;
  update vt_assets a set active = false where a.id = ast.id;
  insert into vt_asset_events (asset_id, kind, event_on, warehouse_id, location_id)
  values (ast.id, 'deactivate', vt_today(), ast.warehouse_id, ast.location_id);
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------
-- Functions are executable by PUBLIC unless told otherwise (0022, 0028).
revoke all on function vt_check_place(uuid, uuid) from public, anon, authenticated;
revoke all on function vt_delivery_put_away(uuid) from public, anon, authenticated;
revoke all on function vt_json_ids(jsonb, text) from public, anon, authenticated;
revoke all on function vt_write_stock_in(text, uuid, uuid, uuid, date, jsonb, jsonb, uuid, uuid, text, numeric)
  from public, anon, authenticated;
revoke all on function vt_keep_person(jsonb, text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function vt_release_issue_lines(uuid, boolean) from public, anon, authenticated;
revoke all on function vt_write_issue(uuid, jsonb, boolean) from public, anon, authenticated;

revoke all on function vt_save_request(jsonb) from public, anon;
grant execute on function vt_save_request(jsonb) to authenticated;
revoke all on function vt_update_request(uuid, jsonb) from public, anon;
grant execute on function vt_update_request(uuid, jsonb) to authenticated;
revoke all on function vt_update_request_lines(uuid[], jsonb) from public, anon;
grant execute on function vt_update_request_lines(uuid[], jsonb) to authenticated;
revoke all on function vt_cancel_request_line(uuid) from public, anon;
grant execute on function vt_cancel_request_line(uuid) to authenticated;
revoke all on function vt_add_delivery(jsonb) from public, anon;
grant execute on function vt_add_delivery(jsonb) to authenticated;
revoke all on function vt_edit_delivery(uuid, jsonb) from public, anon;
grant execute on function vt_edit_delivery(uuid, jsonb) to authenticated;
revoke all on function vt_cancel_delivery(uuid) from public, anon;
grant execute on function vt_cancel_delivery(uuid) to authenticated;
revoke all on function vt_put_away(jsonb) from public, anon;
grant execute on function vt_put_away(jsonb) to authenticated;
revoke all on function vt_other_in(jsonb) from public, anon;
grant execute on function vt_other_in(jsonb) to authenticated;
revoke all on function vt_transfer(jsonb) from public, anon;
grant execute on function vt_transfer(jsonb) to authenticated;
revoke all on function vt_transfer_asset(uuid, uuid, uuid, date) from public, anon;
grant execute on function vt_transfer_asset(uuid, uuid, uuid, date) to authenticated;
revoke all on function vt_create_issue(jsonb) from public, anon;
grant execute on function vt_create_issue(jsonb) to authenticated;
revoke all on function vt_edit_issue(uuid, jsonb) from public, anon;
grant execute on function vt_edit_issue(uuid, jsonb) to authenticated;
revoke all on function vt_cancel_issue(uuid, text) from public, anon;
grant execute on function vt_cancel_issue(uuid, text) to authenticated;
revoke all on function vt_create_return(jsonb) from public, anon;
grant execute on function vt_create_return(jsonb) to authenticated;
revoke all on function vt_set_return_file(uuid, text) from public, anon;
grant execute on function vt_set_return_file(uuid, text) to authenticated;
revoke all on function vt_repair_done(uuid, uuid, uuid, date) from public, anon;
grant execute on function vt_repair_done(uuid, uuid, uuid, date) to authenticated;
revoke all on function vt_dispose_asset(uuid, date, text) from public, anon;
grant execute on function vt_dispose_asset(uuid, date, text) to authenticated;
revoke all on function vt_cancel_return(uuid) from public, anon;
grant execute on function vt_cancel_return(uuid) to authenticated;
revoke all on function vt_save_asset(jsonb) from public, anon;
grant execute on function vt_save_asset(jsonb) to authenticated;
revoke all on function vt_deactivate_asset(uuid) from public, anon;
grant execute on function vt_deactivate_asset(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n        int;
  f        text;
  rpcs     text[] := array[
    'vt_save_request', 'vt_update_request', 'vt_update_request_lines', 'vt_cancel_request_line',
    'vt_add_delivery', 'vt_edit_delivery', 'vt_cancel_delivery', 'vt_put_away', 'vt_other_in', 'vt_transfer',
    'vt_transfer_asset', 'vt_create_issue', 'vt_edit_issue', 'vt_cancel_issue', 'vt_create_return',
    'vt_set_return_file', 'vt_repair_done', 'vt_dispose_asset', 'vt_cancel_return', 'vt_save_asset',
    'vt_deactivate_asset'];
  rpc_sigs text[] := array[
    'public.vt_save_request(jsonb)', 'public.vt_update_request(uuid, jsonb)',
    'public.vt_update_request_lines(uuid[], jsonb)', 'public.vt_cancel_request_line(uuid)',
    'public.vt_add_delivery(jsonb)', 'public.vt_edit_delivery(uuid, jsonb)', 'public.vt_cancel_delivery(uuid)',
    'public.vt_put_away(jsonb)', 'public.vt_other_in(jsonb)', 'public.vt_transfer(jsonb)',
    'public.vt_transfer_asset(uuid, uuid, uuid, date)', 'public.vt_create_issue(jsonb)',
    'public.vt_edit_issue(uuid, jsonb)', 'public.vt_cancel_issue(uuid, text)', 'public.vt_create_return(jsonb)',
    'public.vt_set_return_file(uuid, text)', 'public.vt_repair_done(uuid, uuid, uuid, date)',
    'public.vt_dispose_asset(uuid, date, text)', 'public.vt_cancel_return(uuid)', 'public.vt_save_asset(jsonb)',
    'public.vt_deactivate_asset(uuid)'];
  admin_rpcs text[] := array[
    'vt_edit_delivery', 'vt_cancel_delivery', 'vt_edit_issue', 'vt_cancel_issue', 'vt_cancel_return',
    'vt_deactivate_asset'];
  stock_rpcs text[] := array[
    'vt_edit_delivery', 'vt_cancel_delivery', 'vt_put_away', 'vt_other_in', 'vt_transfer', 'vt_transfer_asset',
    'vt_create_issue', 'vt_edit_issue', 'vt_cancel_issue', 'vt_create_return', 'vt_repair_done',
    'vt_dispose_asset', 'vt_cancel_return', 'vt_save_asset', 'vt_deactivate_asset'];
  share_rpcs text[] := array[
    'vt_add_delivery', 'vt_edit_delivery', 'vt_cancel_delivery', 'vt_put_away', 'vt_other_in', 'vt_transfer',
    'vt_create_issue', 'vt_edit_issue', 'vt_cancel_issue'];
  helpers  text[] := array[
    'vt_check_place', 'vt_delivery_put_away', 'vt_json_ids', 'vt_write_stock_in', 'vt_release_issue_lines',
    'vt_write_issue', 'vt_keep_person'];
  helper_sigs text[] := array[
    'public.vt_check_place(uuid, uuid)', 'public.vt_delivery_put_away(uuid)', 'public.vt_json_ids(jsonb, text)',
    'public.vt_write_stock_in(text, uuid, uuid, uuid, date, jsonb, jsonb, uuid, uuid, text, numeric)',
    'public.vt_release_issue_lines(uuid, boolean)', 'public.vt_write_issue(uuid, jsonb, boolean)',
    'public.vt_keep_person(jsonb, text, uuid, uuid, text)'];
  admin_id uuid;
  sk_id    uuid;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today    date := vt_today();
  today_s  text := to_char(vt_today(), 'YYYY-MM-DD');
  v_lead   int;
  msg      text;
  res      jsonb;
  ids      uuid[];
  base     jsonb;
  wh       uuid;
  wh2      uuid;
  whx      uuid;
  loc      uuid;
  loc2     uuid;
  uloc     uuid;
  mq       uuid;
  mq2      uuid;
  mb       uuid;
  ma       uuid;
  prj      uuid;
  prj_off  uuid;
  req      uuid;
  lq       uuid;
  lq2      uuid;
  lb       uuid;
  la       uuid;
  d1       uuid;
  d1b      uuid;
  db       uuid;
  da       uuid;
  d3       uuid;
  bl2      uuid;
  blx      uuid;
  mv       uuid;
  a1       uuid;
  a2       uuid;
  a3       uuid;
  iss      uuid;
  iss2     uuid;
  ret1     uuid;
  ret2     uuid;
  loc3     uuid;
  px       uuid;
  a4       uuid;
  a5       uuid;
  issq     uuid;
  issa     uuid;
begin
  -- The twenty-one client functions: one overload each, security definer,
  -- pinned, not executable by anon, executable by authenticated.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs)
    and prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 21 then
    raise exception '0047: % of the 21 functions are a pinned security definer', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs);
  if n <> 21 then
    raise exception '0047: expected exactly 21 function overloads, found %', n;
  end if;
  foreach f in array rpc_sigs loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception '0047: anon can execute %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0047: authenticated cannot execute %', f;
    end if;
  end loop;

  -- The seven helpers: invoker, pinned, one overload, nobody else's.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (helpers)
    and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 7 then
    raise exception '0047: % of the 7 helpers are a pinned security invoker', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (helpers);
  if n <> 7 then
    raise exception '0047: expected exactly 7 helper overloads, found %', n;
  end if;
  foreach f in array helper_sigs loop
    if has_function_privilege('anon', f, 'execute')
       or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0047: anon or authenticated can execute internal %', f;
    end if;
  end loop;

  -- Caller checks (§1 matrix), 42501: six admin-only, fifteen writer.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (admin_rpcs)
    and prosrc like '%if not is_admin() then%'
    and prosrc like '%Chỉ admin được thực hiện thao tác này%'
    and prosrc like '%errcode = ''42501''%';
  if n <> 6 then
    raise exception '0047: % of the 6 admin functions check is_admin() with 42501', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs) and not (proname = any (admin_rpcs))
    and prosrc like '%if not vt_is_writer() then%'
    and prosrc like '%Chỉ admin hoặc Thủ kho được thực hiện thao tác này%'
    and prosrc like '%errcode = ''42501''%';
  if n <> 15 then
    raise exception '0047: % of the 15 writer functions check vt_is_writer() with 42501', n;
  end if;

  -- Locks (B22): stock changes go through vt_lock_materials, never a raw
  -- advisory lock, and end with the negative-stock assertion; writers of
  -- movements, deliveries or issues share-lock the settings after it.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs || helpers)
    and prosrc like '%pg_advisory%';
  if n <> 0 then
    raise exception '0047: % functions take an advisory lock directly', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (stock_rpcs)
    and prosrc like '%vt_lock_materials(%' and prosrc like '%vt_assert_no_negative(%';
  if n <> 15 then
    raise exception '0047: % of the 15 stock functions lock and assert', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (share_rpcs)
    and strpos(prosrc, 'vt_lock_materials(') > 0
    and strpos(prosrc, 'from vt_settings s where s.id = 1 for share') > strpos(prosrc, 'vt_lock_materials(');
  if n <> 9 then
    raise exception '0047: % of the 9 movement / delivery / issue writers share-lock the settings', n;
  end if;

  -- And really refuse: a migration session has no caller.
  begin
    perform vt_save_request('{}'::jsonb);
    raise exception '0047: vt_save_request ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_update_request(gen_random_uuid(), '{}'::jsonb);
    raise exception '0047: vt_update_request ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_update_request_lines(array[gen_random_uuid()], '{}'::jsonb);
    raise exception '0047: vt_update_request_lines ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_cancel_request_line(gen_random_uuid());
    raise exception '0047: vt_cancel_request_line ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_add_delivery('{}'::jsonb);
    raise exception '0047: vt_add_delivery ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_edit_delivery(gen_random_uuid(), '{}'::jsonb);
    raise exception '0047: vt_edit_delivery ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_cancel_delivery(gen_random_uuid());
    raise exception '0047: vt_cancel_delivery ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_put_away('{}'::jsonb);
    raise exception '0047: vt_put_away ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_other_in('{}'::jsonb);
    raise exception '0047: vt_other_in ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_transfer('{}'::jsonb);
    raise exception '0047: vt_transfer ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_transfer_asset(gen_random_uuid(), gen_random_uuid(), null, current_date);
    raise exception '0047: vt_transfer_asset ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_create_issue('{}'::jsonb);
    raise exception '0047: vt_create_issue ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_edit_issue(gen_random_uuid(), '{}'::jsonb);
    raise exception '0047: vt_edit_issue ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_cancel_issue(gen_random_uuid(), 'x');
    raise exception '0047: vt_cancel_issue ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_create_return('{}'::jsonb);
    raise exception '0047: vt_create_return ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_set_return_file(gen_random_uuid(), 'x');
    raise exception '0047: vt_set_return_file ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_repair_done(gen_random_uuid(), gen_random_uuid(), null, current_date);
    raise exception '0047: vt_repair_done ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_dispose_asset(gen_random_uuid(), current_date, null);
    raise exception '0047: vt_dispose_asset ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_cancel_return(gen_random_uuid());
    raise exception '0047: vt_cancel_return ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_save_asset('{}'::jsonb);
    raise exception '0047: vt_save_asset ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_deactivate_asset(gen_random_uuid());
    raise exception '0047: vt_deactivate_asset ran with no caller';
  exception when insufficient_privilege then null;
  end;

  -- Behaviour on probe rows that are rolled back (VTPRB below), acting as an
  -- admin and as a Thủ kho. The callers are the oldest active admin and
  -- storekeeper profiles, or -- on a database without one -- a probe auth
  -- user and profile created and rolled back here. request.jwt.claims is set
  -- transaction-locally inside the probe's subtransaction, so the rollback
  -- unsets it too.
  begin
    select pr.id into admin_id from profiles pr
    where pr.role = 'admin' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if admin_id is null then
      admin_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0047_probe_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (admin_id, '__0047_probe_' || suffix, '0047 probe ' || suffix, 'admin', true);
    end if;
    select pr.id into sk_id from profiles pr
    where pr.role = 'storekeeper' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if sk_id is null then
      sk_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (sk_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0047_probe_kho_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (sk_id, '__0047_probe_kho_' || suffix, '0047 probe thủ kho ' || suffix, 'storekeeper', true);
    end if;

    -- As the admin: the master rows the flows need (0046).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0047: the probe cannot act as an admin';
    end if;
    -- A go-live date still ahead would refuse today's movements (B29).
    update vt_settings s set opening_date = today where s.id = 1 and s.opening_date > today;
    select s.default_lead_days into v_lead from vt_settings s where s.id = 1;
    wh := vt_save_warehouse(null, 'Probe kho 0047 ' || suffix, true);
    wh2 := vt_save_warehouse(null, 'Probe kho 0047b ' || suffix, true);
    whx := vt_save_warehouse(null, 'Probe kho 0047x ' || suffix, true);
    perform vt_save_warehouse(whx, 'Probe kho 0047x ' || suffix, false);
    loc := vt_save_location(null, wh, 'A1', true);
    loc2 := vt_save_location(null, wh, 'A2', true);
    uloc := vt_save_usage_location(null, 'Probe nơi dùng 0047 ' || suffix, true);
    loc3 := vt_save_location(null, wh, 'A3', true);
    insert into employees (full_name) values ('0047 probe NV ' || suffix) returning id into px;
    mq := vt_save_material(jsonb_build_object(
      'code', 'P47Q-' || suffix, 'name', 'Probe vật tư', 'grp', 'VTTH', 'unit', 'Cái', 'active', true));
    mq2 := vt_save_material(jsonb_build_object(
      'code', 'P47R-' || suffix, 'name', 'Probe vật tư 2', 'grp', 'VTTH', 'unit', 'Cái', 'active', true));
    mb := vt_save_material(jsonb_build_object(
      'code', 'P47B-' || suffix, 'name', 'Probe sơn', 'grp', 'VTTH_SON', 'unit', 'kg', 'active', true));
    ma := vt_save_material(jsonb_build_object(
      'code', 'P47A-' || suffix, 'name', 'Probe CCDC', 'grp', 'CCDC', 'unit', 'Cái', 'active', true));
    prj := vt_create_project(jsonb_build_object(
      'name', 'Probe dự án 0047 ' || suffix, 'code', 'P47-' || suffix, 'manager', null,
      'start_date', to_char(today - 30, 'YYYY-MM-DD'), 'end_date', to_char(today + 30, 'YYYY-MM-DD')));
    prj_off := vt_create_project(jsonb_build_object(
      'name', 'Probe dự án ngưng 0047 ' || suffix, 'code', 'P47X-' || suffix));
    perform vt_update_project(prj_off, jsonb_build_object(
      'manager', null, 'start_date', null, 'end_date', null, 'active', false));
    perform vt_update_budget_line(prj, mq, 100, null);

    -- As the Thủ kho from here on, until the admin-only part.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', sk_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', sk_id::text, true);
    if is_admin() or not vt_is_writer() then
      raise exception '0047: the probe cannot act as a storekeeper';
    end if;

    -- Đề xuất mua: create (PDX-1/2).
    res := vt_save_request(jsonb_build_object(
      'number', '  P47  -  ' || suffix || ' YCDX ', 'project_id', prj, 'request_date', today_s,
      'approver_name', 'Probe duyệt', 'note', null, 'source_file', 'p47.docx',
      'lines', jsonb_build_array(
        jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'cái', 'qty', 10, 'qty_on_hand', 0,
                           'need_by', null),
        jsonb_build_object('seq', 2, 'material_id', mb, 'unit', 'KG', 'qty', 5.5, 'qty_on_hand', null,
                           'need_by', to_char(today + 5, 'YYYY-MM-DD')),
        jsonb_build_object('seq', 3, 'material_id', ma, 'unit', 'Cái', 'qty', 3, 'qty_on_hand', null,
                           'need_by', null),
        jsonb_build_object('seq', 4, 'material_id', mq2, 'unit', 'Cái', 'qty', 2, 'qty_on_hand', null,
                           'need_by', null))));
    req := (res ->> 'request_id')::uuid;
    select l.id into lq from vt_request_lines l where l.request_id = req and l.material_id = mq;
    select l.id into lq2 from vt_request_lines l where l.request_id = req and l.material_id = mq2;
    select l.id into lb from vt_request_lines l where l.request_id = req and l.material_id = mb;
    select l.id into la from vt_request_lines l where l.request_id = req and l.material_id = ma;
    if (res ->> 'added')::int <> 4 or (res ->> 'changed')::int <> 0
       or not exists (
         select 1 from vt_requests r
         where r.id = req and r.number = ('P47  -  ' || suffix || ' YCDX') and r.project_id = prj
           and r.approver_name = 'Probe duyệt' and r.created_by = sk_id and not r.historical)
       or not exists (
         select 1 from vt_request_lines l
         where l.id = lq and l.need_by = today + v_lead and l.qty = 10 and l.qty_on_hand = 0 and not l.historical
           and l.purchase_status = 'requested')
       or not exists (
         select 1 from vt_request_lines l where l.id = lb and l.need_by = today + 5 and l.qty = 5.5)
       or not exists (
         select 1 from vt_import_log g
         where g.id = (res ->> 'log_id')::uuid and g.kind = 'request_doc' and g.row_count = 4
           and g.file_name = 'p47.docx') then
      raise exception '0047: vt_save_request did not create the request (%)', res;
    end if;
    msg := null;
    begin
      perform vt_save_request(jsonb_build_object(
        'number', 'P47-OFF-' || suffix, 'project_id', prj_off, 'request_date', today_s,
        'lines', jsonb_build_array(jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'Cái', 'qty', 1))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dự án đang Ngưng, không tạo phiếu mới được' then
      raise exception '0047: vt_save_request created a request on a stopped project (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_request(jsonb_build_object(
        'number', 'P47-U-' || suffix, 'project_id', prj, 'request_date', today_s,
        'lines', jsonb_build_array(jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'bộ', 'qty', 1))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 1: đơn vị bộ khác danh mục (Cái)' then
      raise exception '0047: vt_save_request accepted a unit other than the catalogue''s (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_request(jsonb_build_object(
        'number', 'P47-D-' || suffix, 'project_id', prj, 'request_date', today_s,
        'lines', jsonb_build_array(
          jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'Cái', 'qty', 1),
          jsonb_build_object('seq', 2, 'material_id', mq, 'unit', 'Cái', 'qty', 2))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Mã P47Q-' || suffix || ' lặp trong phiếu' then
      raise exception '0047: vt_save_request accepted a material twice (%)', msg;
    end if;

    -- Nhận hàng (RCV-1, C4, B34).
    d1 := vt_add_delivery(jsonb_build_object(
      'line_id', lq, 'delivered_on', today_s, 'qty', 6, 'warehouse_id', wh, 'note', null));
    db := vt_add_delivery(jsonb_build_object(
      'line_id', lb, 'delivered_on', today_s, 'qty', 5.5, 'warehouse_id', wh, 'note', null));
    da := vt_add_delivery(jsonb_build_object(
      'line_id', la, 'delivered_on', today_s, 'qty', 2, 'warehouse_id', wh, 'note', null));
    if not exists (
      select 1 from vt_deliveries d
      where d.id = d1 and d.qty = 6 and d.warehouse_id = wh and not d.historical and d.created_by = sk_id
    ) then
      raise exception '0047: vt_add_delivery did not record the delivery';
    end if;
    msg := null;
    begin
      perform vt_add_delivery(jsonb_build_object(
        'line_id', lq, 'delivered_on', today_s, 'qty', 5, 'warehouse_id', wh, 'note', null));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Số lượng vượt số còn lại (4)' then
      raise exception '0047: vt_add_delivery accepted more than the line (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_add_delivery(jsonb_build_object(
        'line_id', la, 'delivered_on', today_s, 'qty', 0.5, 'warehouse_id', wh, 'note', null));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vật tư CCDC/MMTB phải nhận số nguyên' then
      raise exception '0047: vt_add_delivery accepted a fraction of a CCDC (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_add_delivery(jsonb_build_object(
        'line_id', lq, 'delivered_on', today_s, 'qty', 1, 'warehouse_id', whx, 'note', null));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Kho đã ngưng sử dụng' then
      raise exception '0047: vt_add_delivery accepted a stopped warehouse (%)', msg;
    end if;

    -- Line status, close / reopen (B33), YCXK, header, cancel.
    n := vt_update_request_lines(array[lq, lb], jsonb_build_object(
      'purchase_status', 'buying', 'ycxk_no', ' YCXK-1 ', 'closed', true));
    if n <> 2 or not exists (
      select 1 from vt_request_lines l
      where l.id = lq and l.closed and l.closed_at is not null and l.ycxk_no = 'YCXK-1'
        and l.purchase_status = 'buying'
    ) then
      raise exception '0047: vt_update_request_lines did not update the lines (%)', n;
    end if;
    msg := null;
    begin
      perform vt_add_delivery(jsonb_build_object(
        'line_id', lq, 'delivered_on', today_s, 'qty', 1, 'warehouse_id', wh, 'note', null));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng đã đóng' then
      raise exception '0047: vt_add_delivery received on a closed line (%)', msg;
    end if;
    n := vt_update_request_lines(array[lq, lb], jsonb_build_object('closed', false));
    if n <> 2 or exists (select 1 from vt_request_lines l where l.id = lq and (l.closed or l.closed_at is not null))
       or vt_update_request_lines(array[lq], jsonb_build_object('closed', false)) <> 0 then
      raise exception '0047: vt_update_request_lines did not reopen the lines (%)', n;
    end if;
    perform vt_update_request(req, jsonb_build_object('approver_name', 'Probe duyệt 2', 'note', ' ghi chú '));
    if not exists (
      select 1 from vt_requests r where r.id = req and r.approver_name = 'Probe duyệt 2' and r.note = 'ghi chú'
    ) then
      raise exception '0047: vt_update_request did not write the header';
    end if;
    msg := null;
    begin
      perform vt_cancel_request_line(lq);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng đã giao hàng, không huỷ được' then
      raise exception '0047: vt_cancel_request_line cancelled a delivered line (%)', msg;
    end if;

    -- Re-upload (PDX-3, B15, B32): matched on the normalised number.
    msg := null;
    begin
      perform vt_save_request(jsonb_build_object(
        'number', 'p47 - ' || suffix || ' ycdx', 'project_id', prj, 'request_date', today_s,
        'lines', jsonb_build_array(
          jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'Cái', 'qty', 5, 'qty_on_hand', 0),
          jsonb_build_object('seq', 2, 'material_id', mb, 'unit', 'kg', 'qty', 5.5,
                             'need_by', to_char(today + 5, 'YYYY-MM-DD')),
          jsonb_build_object('seq', 3, 'material_id', ma, 'unit', 'Cái', 'qty', 3))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 1: số lượng không được nhỏ hơn số đã giao (6)' then
      raise exception '0047: a re-upload took a quantity below the delivered one (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_request(jsonb_build_object(
        'number', 'p47 - ' || suffix || ' ycdx', 'project_id', prj, 'request_date', today_s,
        'lines', jsonb_build_array(
          jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'Cái', 'qty', 12, 'qty_on_hand', 0),
          jsonb_build_object('seq', 3, 'material_id', ma, 'unit', 'Cái', 'qty', 3))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng P47B-' || suffix || ' đã giao hàng, không bỏ được' then
      raise exception '0047: a re-upload dropped a delivered line (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_request(jsonb_build_object(
        'number', 'p47 - ' || suffix || ' ycdx', 'project_id', prj_off, 'request_date', today_s,
        'lines', jsonb_build_array(jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'Cái', 'qty', 12))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Phiếu P47  -  ' || suffix || ' YCDX đã thuộc dự án khác (P47-' || suffix || ')' then
      raise exception '0047: a re-upload moved the request to another project (%)', msg;
    end if;
    res := vt_save_request(jsonb_build_object(
      'number', 'p47 - ' || suffix || ' ycdx', 'project_id', prj, 'request_date', today_s,
      'approver_name', null, 'note', null, 'source_file', 'p47-v2.docx',
      'lines', jsonb_build_array(
        jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'Cái', 'qty', 12, 'qty_on_hand', 0,
                           'need_by', null),
        jsonb_build_object('seq', 2, 'material_id', mb, 'unit', 'kg', 'qty', 5.5, 'qty_on_hand', null,
                           'need_by', to_char(today + 5, 'YYYY-MM-DD')),
        jsonb_build_object('seq', 3, 'material_id', ma, 'unit', 'Cái', 'qty', 3, 'qty_on_hand', null,
                           'need_by', null))));
    if (res ->> 'request_id')::uuid <> req or (res ->> 'added')::int <> 0 or (res ->> 'changed')::int <> 1
       or (res ->> 'cancelled')::int <> 1 or (res ->> 'unchanged')::int <> 2
       or not exists (select 1 from vt_request_lines l where l.id = lq and l.qty = 12 and l.need_by = today + v_lead)
       or not exists (select 1 from vt_request_lines l where l.id = lq2 and l.cancelled)
       or not exists (
         select 1 from vt_requests r
         where r.id = req and r.approver_name = 'Probe duyệt 2' and r.source_file = 'p47-v2.docx') then
      raise exception '0047: the re-upload did not apply the diff (%)', res;
    end if;
    res := vt_save_request(jsonb_build_object(
      'number', 'P47 - ' || suffix || ' YCDX', 'project_id', prj, 'request_date', today_s,
      'lines', jsonb_build_array(
        jsonb_build_object('seq', 1, 'material_id', mq, 'unit', 'Cái', 'qty', 12, 'qty_on_hand', 0),
        jsonb_build_object('seq', 2, 'material_id', mb, 'unit', 'kg', 'qty', 5.5,
                           'need_by', to_char(today + 5, 'YYYY-MM-DD')),
        jsonb_build_object('seq', 3, 'material_id', ma, 'unit', 'Cái', 'qty', 3),
        jsonb_build_object('seq', 4, 'material_id', mq2, 'unit', 'Cái', 'qty', 2))));
    if (res ->> 'added')::int <> 1 or (res ->> 'unchanged')::int <> 3
       or not exists (select 1 from vt_request_lines l where l.id = lq2 and not l.cancelled and l.qty = 2) then
      raise exception '0047: a re-upload did not reopen the cancelled line (%)', res;
    end if;

    -- Nhập kho (STK-1): quantity, batches split (BAT-1, B16), asset codes.
    res := vt_put_away(jsonb_build_object(
      'delivery_id', d1, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
      'parts', jsonb_build_array(jsonb_build_object('qty', 6, 'batch', null)), 'assets', '[]'::jsonb));
    mv := (res -> 'movement_ids' ->> 0)::uuid;
    if jsonb_array_length(res -> 'movement_ids') <> 1 or jsonb_array_length(res -> 'asset_ids') <> 0
       or vt_stock_at(mq, wh, loc, null) <> 6
       or not exists (
         select 1 from vt_movements v
         where v.id = mv and v.kind = 'putaway' and v.project_id = prj and v.delivery_id = d1 and v.qty = 6) then
      raise exception '0047: vt_put_away did not put the quantity away (%)', res;
    end if;
    msg := null;
    begin
      perform vt_put_away(jsonb_build_object(
        'delivery_id', d1, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
        'parts', jsonb_build_array(jsonb_build_object('qty', 1, 'batch', null)), 'assets', '[]'::jsonb));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Số lượng vượt số chờ nhập kho (0)' then
      raise exception '0047: vt_put_away put away more than was delivered (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_put_away(jsonb_build_object(
        'delivery_id', db, 'warehouse_id', whx, 'location_id', null, 'occurred_on', today_s,
        'parts', jsonb_build_array(jsonb_build_object(
          'qty', 1, 'batch', jsonb_build_object('batch_no', 'L1', 'mfg_date', null,
                                                'expiry_date', to_char(today + 200, 'YYYY-MM-DD')))),
        'assets', '[]'::jsonb));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Kho đã ngưng sử dụng' then
      raise exception '0047: vt_put_away accepted a stopped warehouse (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_put_away(jsonb_build_object(
        'delivery_id', db, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
        'parts', jsonb_build_array(jsonb_build_object('qty', 1, 'batch', null)), 'assets', '[]'::jsonb));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vật tư quản lý theo batch: cần Batch No và HSD' then
      raise exception '0047: vt_put_away accepted a batch-tracked part without a batch (%)', msg;
    end if;
    perform vt_put_away(jsonb_build_object(
      'delivery_id', db, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
      'parts', jsonb_build_array(
        jsonb_build_object('qty', 3, 'batch', jsonb_build_object(
          'batch_no', 'L1', 'mfg_date', null, 'expiry_date', to_char(today + 200, 'YYYY-MM-DD'))),
        jsonb_build_object('qty', 2.5, 'batch', jsonb_build_object(
          'batch_no', 'L2', 'mfg_date', to_char(today - 10, 'YYYY-MM-DD'),
          'expiry_date', to_char(today + 100, 'YYYY-MM-DD')))),
      'assets', '[]'::jsonb));
    select b.id into bl2 from vt_batches b where b.material_id = mb and b.batch_no = 'L2';
    if bl2 is null or vt_stock_at(mb, wh, loc, bl2) <> 2.5
       or vt_stock_at(mb, wh, loc, (select b.id from vt_batches b where b.material_id = mb and b.batch_no = 'L1')) <> 3
    then
      raise exception '0047: vt_put_away did not split the delivery by batch';
    end if;
    res := vt_put_away(jsonb_build_object(
      'delivery_id', da, 'warehouse_id', wh, 'location_id', loc2, 'occurred_on', today_s,
      'parts', '[]'::jsonb,
      'assets', jsonb_build_array(jsonb_build_object('mgmt_code', ' P47-A1-' || suffix || ' '),
                                  jsonb_build_object('mgmt_code', 'P47-A2-' || suffix))));
    a1 := (res -> 'asset_ids' ->> 0)::uuid;
    a2 := (res -> 'asset_ids' ->> 1)::uuid;
    if jsonb_array_length(res -> 'asset_ids') <> 2
       or (select count(*) from vt_assets a
           where a.id in (a1, a2) and a.status = 'in_stock' and a.warehouse_id = wh and a.location_id = loc2
             and a.delivery_id = da and a.material_id = ma and a.name = 'Probe CCDC' and a.unit = 'Cái'
             and a.active) <> 2
       or not exists (select 1 from vt_assets a where a.id = a1 and a.mgmt_code = 'P47-A1-' || suffix)
       or (select count(*) from vt_asset_events e
           where e.asset_id in (a1, a2) and e.kind = 'register' and e.project_id = prj) <> 2
       or exists (select 1 from vt_pending_putaway p where p.delivery_id in (d1, db, da)) then
      raise exception '0047: vt_put_away did not register the assets (%)', res;
    end if;

    -- Nhập khác (STK-2): reason, duplicate Mã quản lý, B16, an expired batch.
    msg := null;
    begin
      perform vt_other_in(jsonb_build_object(
        'material_id', ma, 'warehouse_id', wh, 'location_id', null, 'occurred_on', today_s,
        'reason', 'Probe', 'parts', '[]'::jsonb,
        'assets', jsonb_build_array(jsonb_build_object('mgmt_code', 'p47-a1-' || suffix))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Mã quản lý đã tồn tại: p47-a1-' || suffix then
      raise exception '0047: vt_other_in registered a Mã quản lý twice (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_other_in(jsonb_build_object(
        'material_id', mq, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
        'reason', '  ', 'parts', jsonb_build_array(jsonb_build_object('qty', 1, 'batch', null)),
        'assets', '[]'::jsonb));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Cần nhập lý do' then
      raise exception '0047: vt_other_in went without a reason (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_other_in(jsonb_build_object(
        'material_id', mb, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
        'reason', 'Probe', 'assets', '[]'::jsonb,
        'parts', jsonb_build_array(jsonb_build_object('qty', 1, 'batch', jsonb_build_object(
          'batch_no', 'l1', 'mfg_date', null, 'expiry_date', to_char(today + 201, 'YYYY-MM-DD'))))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Batch L1 đã có NSX/HSD khác (HSD ' || to_char(today + 200, 'DD/MM/YYYY') || ')' then
      raise exception '0047: vt_other_in accepted other dates for an existing batch (%)', msg;
    end if;
    res := vt_other_in(jsonb_build_object(
      'material_id', mb, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
      'reason', ' Probe nhập khác ', 'assets', '[]'::jsonb,
      'parts', jsonb_build_array(jsonb_build_object('qty', 1, 'batch', jsonb_build_object(
        'batch_no', 'LX', 'mfg_date', null, 'expiry_date', to_char(today - 1, 'YYYY-MM-DD'))))));
    select b.id into blx from vt_batches b where b.material_id = mb and b.batch_no = 'LX';
    if blx is null or vt_stock_at(mb, wh, loc, blx) <> 1
       or not exists (
         select 1 from vt_movements v
         where v.id = (res -> 'movement_ids' ->> 0)::uuid and v.kind = 'other_in'
           and v.reason = 'Probe nhập khác' and v.project_id is null) then
      raise exception '0047: vt_other_in did not write the movement (%)', res;
    end if;

    -- Chuyển (STK-5, B7).
    perform vt_transfer(jsonb_build_object(
      'material_id', mq, 'from_warehouse_id', wh, 'from_location_id', loc, 'batch_id', null,
      'to_warehouse_id', wh, 'to_location_id', loc2, 'qty', 2, 'occurred_on', today_s));
    if vt_stock_at(mq, wh, loc, null) <> 4 or vt_stock_at(mq, wh, loc2, null) <> 2
       or (select count(distinct v.pair_id) from vt_movements v
           where v.material_id = mq and v.kind in ('transfer_out', 'transfer_in')) <> 1 then
      raise exception '0047: vt_transfer did not move the quantity as one pair';
    end if;
    msg := null;
    begin
      perform vt_transfer(jsonb_build_object(
        'material_id', mq, 'from_warehouse_id', wh, 'from_location_id', loc2, 'batch_id', null,
        'to_warehouse_id', wh2, 'to_location_id', null, 'qty', 5, 'occurred_on', today_s));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Không đủ tồn: còn 2' then
      raise exception '0047: vt_transfer moved more than the row holds (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_transfer(jsonb_build_object(
        'material_id', mq, 'from_warehouse_id', wh, 'from_location_id', loc2, 'batch_id', null,
        'to_warehouse_id', wh, 'to_location_id', loc2, 'qty', 1, 'occurred_on', today_s));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vị trí đích trùng vị trí nguồn' then
      raise exception '0047: vt_transfer moved a row onto itself (%)', msg;
    end if;
    perform vt_transfer_asset(a2, wh2, null, today);
    if not exists (
      select 1 from vt_assets a where a.id = a2 and a.warehouse_id = wh2 and a.location_id is null
    ) or not exists (
      select 1 from vt_asset_events e where e.asset_id = a2 and e.kind = 'transfer' and e.warehouse_id = wh2
    ) then
      raise exception '0047: vt_transfer_asset did not move the asset';
    end if;

    -- Cấp phát (ISS-1/2, B23, B24, B5/B6): lines in order, each seeing the
    -- one before; stock before / after = workshop good stock of the material.
    base := jsonb_build_object(
      'project_id', prj, 'issued_on', today_s, 'requester', null,
      'issuer', jsonb_build_object('employee_id', null, 'profile_id', sk_id),
      'receiver', jsonb_build_object('employee_id', null, 'profile_id', admin_id),
      'usage_location_id', uloc, 'note', 'probe');
    res := vt_create_issue(base || jsonb_build_object('lines', jsonb_build_array(
      jsonb_build_object('material_id', mq, 'qty', 3, 'warehouse_id', wh, 'location_id', loc, 'batch_id', null,
                         'asset_id', null, 'expired_confirmed', false),
      jsonb_build_object('material_id', mb, 'qty', 2, 'warehouse_id', wh, 'location_id', loc, 'batch_id', bl2,
                         'asset_id', null, 'expired_confirmed', false),
      jsonb_build_object('material_id', null, 'qty', 1, 'warehouse_id', null, 'location_id', null,
                         'batch_id', null, 'asset_id', a1, 'expired_confirmed', false,
                         'return_due_on', to_char(today + 10, 'YYYY-MM-DD')),
      jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc, 'batch_id', null,
                         'asset_id', null, 'expired_confirmed', false))));
    iss := (res ->> 'issue_id')::uuid;
    if (select a.return_due_on from vt_assets a where a.id = a1) is distinct from today + 10 then
      raise exception '0047: vt_create_issue did not set the Hạn trả of the asset';
    end if;
    if jsonb_array_length(res -> 'lines') <> 4
       or (res -> 'lines' -> 0 ->> 'stock_before')::numeric <> 6
       or (res -> 'lines' -> 0 ->> 'stock_after')::numeric <> 3
       or (res -> 'lines' -> 0 ->> 'outside_budget')::boolean
       or (res -> 'lines' -> 1 ->> 'stock_before')::numeric <> 6.5
       or (res -> 'lines' -> 1 ->> 'stock_after')::numeric <> 4.5
       or not (res -> 'lines' -> 1 ->> 'outside_budget')::boolean
       or (res -> 'lines' -> 2 ->> 'stock_before')::numeric <> 2
       or (res -> 'lines' -> 2 ->> 'stock_after')::numeric <> 1
       or (res -> 'lines' -> 3 ->> 'stock_before')::numeric <> 3
       or (res -> 'lines' -> 3 ->> 'stock_after')::numeric <> 2
       or (res -> 'lines' -> 3 ->> 'seq')::int <> 4
       or vt_stock_at(mq, wh, loc, null) <> 0 or vt_stock_at(mb, wh, loc, bl2) <> 0.5
       or not exists (
         select 1 from vt_issues i
         where i.id = iss and i.issuer_profile_id = sk_id and i.receiver_profile_id = admin_id
           and i.receiver_name is not null and i.requester_name is null and i.created_by = sk_id
           and i.usage_location_name = ('Probe nơi dùng 0047 ' || suffix))
       or not exists (
         select 1 from vt_issue_lines l join vt_movements v on v.issue_line_id = l.id
         where l.issue_id = iss and l.seq = 1 and v.kind = 'issue' and v.qty = -3 and v.project_id = prj
           and not v.cancelled)
       or not exists (
         select 1 from vt_issue_lines l
         where l.issue_id = iss and l.seq = 3 and l.asset_id = a1 and l.material_id = ma
           and l.warehouse_id = wh and l.location_id = loc2 and l.qty = 1)
       or not exists (
         select 1 from vt_assets a
         where a.id = a1 and a.status = 'issued' and a.holder_profile_id = admin_id and a.project_id = prj
           and a.warehouse_id is null)
       or not exists (select 1 from vt_asset_events e where e.asset_id = a1 and e.kind = 'issue'
                      and e.project_id = prj) then
      raise exception '0047: vt_create_issue did not write the lines in order (%)', res;
    end if;
    msg := null;
    begin
      perform vt_create_issue(base || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 1: Không đủ tồn: còn 0' then
      raise exception '0047: vt_create_issue issued above the stock (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_create_issue(base || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('material_id', mb, 'qty', 1, 'warehouse_id', wh, 'location_id', loc,
                           'batch_id', blx, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 1: Lô đã hết hạn, cần xác nhận' then
      raise exception '0047: vt_create_issue issued an expired batch unconfirmed (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_create_issue(base || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('material_id', null, 'qty', 1, 'warehouse_id', null, 'location_id', null,
                           'batch_id', null, 'asset_id', a1, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài sản P47-A1-' || suffix || ' không còn trong kho' then
      raise exception '0047: vt_create_issue issued an asset twice (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_create_issue(base || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('material_id', ma, 'qty', 1, 'warehouse_id', wh, 'location_id', loc2,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 1: CCDC/MMTB cấp theo mã quản lý' then
      raise exception '0047: vt_create_issue issued a CCDC by quantity (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_create_issue(base || jsonb_build_object('project_id', prj_off, 'lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc2,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dự án đang Ngưng' then
      raise exception '0047: vt_create_issue issued to a stopped project (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_create_issue(base || jsonb_build_object('issuer', null, 'lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc2,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Cần chọn người cấp' then
      raise exception '0047: vt_create_issue went without an issuer (%)', msg;
    end if;
    -- BAT-3 / Q40: the Thủ kho confirms an expired batch.
    res := vt_create_issue(base || jsonb_build_object('lines', jsonb_build_array(
      jsonb_build_object('material_id', mb, 'qty', 1, 'warehouse_id', wh, 'location_id', loc,
                         'batch_id', blx, 'asset_id', null, 'expired_confirmed', true),
      jsonb_build_object('material_id', null, 'qty', 1, 'warehouse_id', null, 'location_id', null,
                         'batch_id', null, 'asset_id', a2, 'expired_confirmed', false))));
    iss2 := (res ->> 'issue_id')::uuid;
    if vt_stock_at(mb, wh, loc, blx) <> 0
       or not exists (
         select 1 from vt_issue_lines l
         where l.issue_id = iss2 and l.seq = 1 and l.batch_id = blx and l.expired_confirmed)
       or not exists (select 1 from vt_assets a where a.id = a2 and a.status = 'issued') then
      raise exception '0047: vt_create_issue did not take the confirmed expired batch (%)', res;
    end if;

    -- A Thủ kho never edits or cancels (§1 matrix).
    begin
      perform vt_cancel_issue(iss, 'Probe');
      raise exception '0047: a storekeeper cancelled an issue';
    exception when insufficient_privilege then null;
    end;
    begin
      perform vt_edit_delivery(d1, jsonb_build_object('delivered_on', today_s, 'qty', 6, 'warehouse_id', wh));
      raise exception '0047: a storekeeper edited a delivery';
    exception when insufficient_privilege then null;
    end;

    -- Hoàn trả (RET-1, Q37), the repair slip, Sửa xong (RET-2).
    msg := null;
    begin
      perform vt_create_return(jsonb_build_object(
        'asset_ids', jsonb_build_array(a1), 'returned_on', to_char(today - 1, 'YYYY-MM-DD'),
        'condition', 'good', 'warehouse_id', wh, 'location_id', loc));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Ngày trả trước ngày cấp phát' then
      raise exception '0047: vt_create_return took a return dated before the issue (%)', msg;
    end if;
    ids := vt_create_return(jsonb_build_object(
      'asset_ids', jsonb_build_array(a1), 'returned_on', today_s, 'project_id', null,
      'returner', jsonb_build_object('employee_id', null, 'profile_id', admin_id),
      'receiver', jsonb_build_object('employee_id', null, 'profile_id', sk_id),
      'condition', 'good', 'warehouse_id', wh, 'location_id', loc, 'damage_note', null, 'repair_slip_no', null));
    ret1 := ids[1];
    if (select a.return_due_on from vt_assets a where a.id = a1) is not null then
      raise exception '0047: vt_create_return kept the Hạn trả of a returned asset';
    end if;
    if cardinality(ids) <> 1
       or not exists (
         select 1 from vt_assets a
         where a.id = a1 and a.status = 'in_stock' and a.warehouse_id = wh and a.location_id = loc
           and a.holder_profile_id is null and a.holder_name is null and a.project_id is null)
       or not exists (
         select 1 from vt_returns r join vt_issue_lines l on l.id = r.issue_line_id
         where r.id = ret1 and r.project_id = prj and r.condition = 'good' and l.issue_id = iss and l.asset_id = a1
           and r.returner_profile_id = admin_id and r.receiver_profile_id = sk_id)
       or not exists (select 1 from vt_asset_events e where e.ref_return_id = ret1 and e.kind = 'return') then
      raise exception '0047: vt_create_return did not take the asset back in stock (%)', ids;
    end if;
    msg := null;
    begin
      perform vt_create_return(jsonb_build_object(
        'asset_ids', jsonb_build_array(a2), 'returned_on', today_s, 'condition', 'damaged',
        'warehouse_id', wh, 'location_id', null, 'damage_note', 'Gãy', 'repair_slip_no', null));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Hư hỏng: cần ghi chú hư hỏng và số phiếu sửa chữa' then
      raise exception '0047: vt_create_return took a damaged asset without its slip (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_create_return(jsonb_build_object(
        'asset_ids', jsonb_build_array(a1), 'returned_on', today_s, 'condition', 'good',
        'warehouse_id', wh, 'location_id', null));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài sản P47-A1-' || suffix || ' không ở trạng thái Đang cấp' then
      raise exception '0047: vt_create_return took back an asset in stock (%)', msg;
    end if;
    ids := vt_create_return(jsonb_build_object(
      'asset_ids', jsonb_build_array(a2), 'returned_on', today_s, 'project_id', null,
      'returner', null, 'receiver', null, 'condition', 'damaged', 'warehouse_id', wh, 'location_id', null,
      'damage_note', 'Gãy', 'repair_slip_no', 'SC-1'));
    ret2 := ids[1];
    if not exists (
      select 1 from vt_assets a where a.id = a2 and a.status = 'repair' and a.warehouse_id = wh
    ) then
      raise exception '0047: vt_create_return did not send the damaged asset to repair';
    end if;
    perform vt_set_return_file(ret2, 'repairs/' || ret2::text || '.pdf');
    if not exists (
      select 1 from vt_returns r where r.id = ret2 and r.repair_file_path = 'repairs/' || ret2::text || '.pdf'
    ) then
      raise exception '0047: vt_set_return_file did not record the path';
    end if;
    msg := null;
    begin
      perform vt_set_return_file(ret2, 'repairs/x.pdf');
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Đường dẫn file không hợp lệ' then
      raise exception '0047: vt_set_return_file accepted another path (%)', msg;
    end if;
    perform vt_repair_done(a2, wh, loc2, today);
    if not exists (
      select 1 from vt_assets a where a.id = a2 and a.status = 'in_stock' and a.location_id = loc2
    ) or not exists (select 1 from vt_asset_events e where e.asset_id = a2 and e.kind = 'repair_done') then
      raise exception '0047: vt_repair_done did not put the asset back in stock';
    end if;
    msg := null;
    begin
      perform vt_repair_done(a2, wh, loc2, today);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài sản không ở trạng thái Chờ sửa' then
      raise exception '0047: vt_repair_done repaired an asset in stock (%)', msg;
    end if;

    -- As the admin: cancel a return (B21), edit and cancel an issue (B19,
    -- B20, C12), stock that would go negative (B18), deliveries (B17, CR-12).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    msg := null;
    begin
      perform vt_cancel_return(ret2);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài sản đã thay đổi sau lần trả này, không huỷ được' then
      raise exception '0047: vt_cancel_return undid a return the asset moved after (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_edit_issue(iss, base || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc2,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài sản đã hoàn trả, huỷ phiếu trả trước' then
      raise exception '0047: vt_edit_issue released an asset already returned (%)', msg;
    end if;
    perform vt_cancel_return(ret1);
    if not exists (
      select 1 from vt_assets a
      where a.id = a1 and a.status = 'issued' and a.holder_profile_id = admin_id and a.project_id = prj
        and a.warehouse_id is null)
       or not exists (select 1 from vt_returns r where r.id = ret1 and r.cancelled)
       or not exists (select 1 from vt_asset_events e where e.ref_return_id = ret1 and e.kind = 'return_cancel') then
      raise exception '0047: vt_cancel_return did not give the asset back to its holder';
    end if;
    if (select a.return_due_on from vt_assets a where a.id = a1) is distinct from today + 10 then
      raise exception '0047: vt_cancel_return did not restore the Hạn trả';
    end if;
    msg := null;
    begin
      perform vt_edit_issue(iss, base || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 5, 'warehouse_id', wh, 'location_id', loc,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 1: Không đủ tồn: còn 4' then
      raise exception '0047: vt_edit_issue did not count the released quantity once (%)', msg;
    end if;
    res := vt_edit_issue(iss, base || jsonb_build_object('note', 'probe sửa', 'lines', jsonb_build_array(
      jsonb_build_object('material_id', mq, 'qty', 4, 'warehouse_id', wh, 'location_id', loc,
                         'batch_id', null, 'asset_id', null, 'expired_confirmed', false),
      jsonb_build_object('material_id', null, 'qty', 1, 'warehouse_id', null, 'location_id', null,
                         'batch_id', null, 'asset_id', a1, 'expired_confirmed', false))));
    if (res ->> 'issue_id')::uuid <> iss
       or (res -> 'lines' -> 0 ->> 'stock_before')::numeric <> 6
       or (res -> 'lines' -> 0 ->> 'stock_after')::numeric <> 2
       or (res -> 'lines' -> 1 ->> 'stock_before')::numeric <> 2
       or (select count(*) from vt_issue_lines l where l.issue_id = iss and l.cancelled) <> 4
       or (select count(*) from vt_issue_lines l where l.issue_id = iss and not l.cancelled) <> 2
       or vt_stock_at(mq, wh, loc, null) <> 0 or vt_stock_at(mb, wh, loc, bl2) <> 2.5
       or exists (
         select 1 from vt_issue_lines o
         where o.issue_id = iss and o.cancelled and o.material_id = mq
           and o.replaced_by is distinct from (
             select nl.id from vt_issue_lines nl where nl.issue_id = iss and not nl.cancelled and nl.seq = 1))
       or exists (
         select 1 from vt_issue_lines o
         where o.issue_id = iss and o.cancelled and o.material_id = mb and o.replaced_by is not null)
       or not exists (
         select 1 from vt_issue_lines o join vt_issue_lines nl on nl.id = o.replaced_by
         where o.issue_id = iss and o.cancelled and o.asset_id = a1 and nl.asset_id = a1 and not nl.cancelled)
       or exists (
         select 1 from vt_movements v join vt_issue_lines o on o.id = v.issue_line_id
         where o.issue_id = iss and o.cancelled and not v.cancelled)
       or not exists (
         select 1 from vt_issues i
         where i.id = iss and i.note = 'probe sửa' and i.edited_by = admin_id and i.edited_at is not null)
       or not exists (select 1 from vt_asset_events e where e.asset_id = a1 and e.kind = 'issue_cancel')
       or not exists (select 1 from vt_assets a where a.id = a1 and a.status = 'issued') then
      raise exception '0047: vt_edit_issue did not replace the lines (%)', res;
    end if;
    msg := null;
    begin
      perform vt_cancel_movement(mv);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Không đủ tồn để huỷ' then
      raise exception '0047: a put-away issued since was cancelled into negative stock (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_cancel_delivery(d1);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Đã nhập kho một phần, huỷ phiếu nhập kho trước' then
      raise exception '0047: vt_cancel_delivery cancelled a delivery put away (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_edit_delivery(d1, jsonb_build_object(
        'delivered_on', today_s, 'qty', 5, 'warehouse_id', wh, 'note', null));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Số lượng mới nhỏ hơn số đã nhập kho (6)' then
      raise exception '0047: vt_edit_delivery went below what was put away (%)', msg;
    end if;
    d1b := vt_edit_delivery(d1, jsonb_build_object(
      'delivered_on', today_s, 'qty', 7, 'warehouse_id', wh, 'note', 'sửa'));
    if not exists (select 1 from vt_deliveries d where d.id = d1 and d.cancelled and d.replaced_by = d1b)
       or not exists (select 1 from vt_deliveries d where d.id = d1b and not d.cancelled and d.qty = 7
                      and d.line_id = lq and d.note = 'sửa')
       or not exists (select 1 from vt_movements v where v.id = mv and v.delivery_id = d1b) then
      raise exception '0047: vt_edit_delivery did not replace the delivery and re-point its put-away';
    end if;
    d3 := vt_add_delivery(jsonb_build_object(
      'line_id', lq, 'delivered_on', today_s, 'qty', 1, 'warehouse_id', wh, 'note', null));
    perform vt_cancel_delivery(d3);
    msg := null;
    begin
      perform vt_cancel_delivery(d3);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Phiếu giao đã huỷ' then
      raise exception '0047: vt_cancel_delivery cancelled twice (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_cancel_issue(iss, '  ');
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Cần nhập lý do huỷ' then
      raise exception '0047: vt_cancel_issue went without a reason (%)', msg;
    end if;
    perform vt_cancel_issue(iss, ' Probe huỷ ');
    if not exists (
      select 1 from vt_issues i where i.id = iss and i.cancelled and i.cancel_reason = 'Probe huỷ'
        and i.cancelled_at is not null)
       or exists (select 1 from vt_issue_lines l where l.issue_id = iss and not l.cancelled)
       or vt_stock_at(mq, wh, loc, null) <> 4
       or not exists (
         select 1 from vt_assets a
         where a.id = a1 and a.status = 'in_stock' and a.warehouse_id = wh and a.location_id = loc2
           and a.holder_profile_id is null) then
      raise exception '0047: vt_cancel_issue did not give the stock and the asset back';
    end if;
    msg := null;
    begin
      perform vt_edit_issue(iss, base || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Phiếu cấp phát đã huỷ' then
      raise exception '0047: vt_edit_issue edited a cancelled issue (%)', msg;
    end if;

    -- A quantity-only issue edited and cancelled; on the edit, a person kept
    -- as stored though deactivated since, a new one refused (R-EDITPERSON).
    res := vt_create_issue(base || jsonb_build_object(
      'receiver', jsonb_build_object('employee_id', px, 'profile_id', null),
      'lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    issq := (res ->> 'issue_id')::uuid;
    update employees e set active = false where e.id = px;
    res := vt_edit_issue(issq, base || jsonb_build_object(
      'receiver', jsonb_build_object('employee_id', px, 'profile_id', null),
      'lines', jsonb_build_array(
        jsonb_build_object('material_id', mq, 'qty', 2, 'warehouse_id', wh, 'location_id', loc,
                           'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    if vt_stock_at(mq, wh, loc, null) <> 2
       or not exists (
         select 1 from vt_issues i
         where i.id = issq and i.receiver_employee_id = px and i.receiver_name = ('0047 probe NV ' || suffix)
           and i.edited_at is not null) then
      raise exception '0047: vt_edit_issue did not edit a quantity-only issue keeping its receiver (%)', res;
    end if;
    msg := null;
    begin
      perform vt_edit_issue(issq, base || jsonb_build_object(
        'requester', jsonb_build_object('employee_id', px, 'profile_id', null),
        'receiver', jsonb_build_object('employee_id', px, 'profile_id', null),
        'lines', jsonb_build_array(
          jsonb_build_object('material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', loc,
                             'batch_id', null, 'asset_id', null, 'expired_confirmed', false))));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Người đề nghị không còn hoạt động' then
      raise exception '0047: vt_edit_issue took a new person who is no longer active (%)', msg;
    end if;
    perform vt_cancel_issue(issq, 'Probe huỷ');
    if vt_stock_at(mq, wh, loc, null) <> 4
       or not exists (select 1 from vt_issues i where i.id = issq and i.cancelled) then
      raise exception '0047: vt_cancel_issue did not cancel a quantity-only issue';
    end if;

    -- An issue of one asset without a material (B8): edited, then released
    -- only into a place still in use (B27).
    a5 := vt_save_asset(jsonb_build_object(
      'mgmt_code', 'P47-A5-' || suffix, 'material_id', null, 'name', 'Probe máy không mã',
      'warehouse_id', wh, 'location_id', loc3));
    res := vt_create_issue(base || jsonb_build_object('lines', jsonb_build_array(
      jsonb_build_object('material_id', null, 'qty', 1, 'warehouse_id', null, 'location_id', null,
                         'batch_id', null, 'asset_id', a5, 'expired_confirmed', false))));
    issa := (res ->> 'issue_id')::uuid;
    if (res -> 'lines' -> 0 ->> 'stock_before')::numeric <> 1
       or (res -> 'lines' -> 0 ->> 'stock_after')::numeric <> 0
       or (res -> 'lines' -> 0 ->> 'outside_budget')::boolean then
      raise exception '0047: vt_create_issue did not count an asset without a material (%)', res;
    end if;
    perform vt_edit_issue(issa, base || jsonb_build_object('note', 'probe a5', 'lines', jsonb_build_array(
      jsonb_build_object('material_id', null, 'qty', 1, 'warehouse_id', null, 'location_id', null,
                         'batch_id', null, 'asset_id', a5, 'expired_confirmed', false))));
    if (select count(*) from vt_issue_lines l where l.issue_id = issa and l.cancelled) <> 1
       or not exists (
         select 1 from vt_issue_lines l
         where l.issue_id = issa and not l.cancelled and l.asset_id = a5 and l.location_id = loc3)
       or not exists (select 1 from vt_assets a where a.id = a5 and a.status = 'issued') then
      raise exception '0047: vt_edit_issue did not edit an issue of an asset without a material';
    end if;
    perform vt_save_location(loc3, wh, 'A3', false);
    msg := null;
    begin
      perform vt_cancel_issue(issa, 'Probe huỷ');
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vị trí đã ngưng sử dụng' then
      raise exception '0047: vt_cancel_issue put an asset back into a stopped location (%)', msg;
    end if;
    perform vt_save_location(loc3, wh, 'A3', true);
    perform vt_cancel_issue(issa, 'Probe huỷ');
    if not exists (
      select 1 from vt_assets a where a.id = a5 and a.status = 'in_stock' and a.location_id = loc3
    ) then
      raise exception '0047: vt_cancel_issue did not put the asset without a material back';
    end if;

    -- Mã VTTB: set on a clean asset, fixed once the asset was received.
    a4 := vt_save_asset(jsonb_build_object(
      'mgmt_code', 'P47-A6-' || suffix, 'material_id', null, 'name', 'Probe máy 6', 'warehouse_id', wh));
    perform vt_save_asset(jsonb_build_object(
      'id', a4, 'mgmt_code', 'P47-A6-' || suffix, 'material_id', ma, 'name', 'Probe máy 6',
      'warehouse_id', wh));
    if not exists (select 1 from vt_assets a where a.id = a4 and a.material_id = ma) then
      raise exception '0047: vt_save_asset did not set the Mã VTTB of a clean asset';
    end if;
    msg := null;
    begin
      perform vt_save_asset(jsonb_build_object(
        'id', a2, 'mgmt_code', 'P47-A2-' || suffix, 'material_id', null, 'name', 'Probe CCDC'));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài sản đã có phát sinh, không đổi được Mã VTTB' then
      raise exception '0047: vt_save_asset changed the Mã VTTB of a received asset (%)', msg;
    end if;

    -- As the Thủ kho: Thanh lý (B28), the asset register (AST-1, B8).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', sk_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', sk_id::text, true);
    perform vt_dispose_asset(a1, today, ' Mất ');
    if not exists (
      select 1 from vt_assets a where a.id = a1 and a.status = 'disposed' and a.warehouse_id is null
    ) or not exists (
      select 1 from vt_asset_events e where e.asset_id = a1 and e.kind = 'dispose' and e.note = 'Mất'
    ) then
      raise exception '0047: vt_dispose_asset did not dispose of the asset';
    end if;
    msg := null;
    begin
      perform vt_dispose_asset(a1, today, null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Chỉ thanh lý tài sản trong kho hoặc chờ sửa' then
      raise exception '0047: vt_dispose_asset disposed of an asset twice (%)', msg;
    end if;
    a3 := vt_save_asset(jsonb_build_object(
      'mgmt_code', 'P47-A3-' || suffix, 'material_id', ma, 'name', null, 'full_name', null, 'model', 'M1',
      'maker', null, 'unit', null, 'team', null, 'dept', null, 'remark', null, 'warehouse_id', wh,
      'location_id', null));
    if not exists (
      select 1 from vt_assets a
      where a.id = a3 and a.status = 'in_stock' and a.warehouse_id = wh and a.name = 'Probe CCDC'
        and a.unit = 'Cái' and a.model = 'M1' and a.delivery_id is null)
       or not exists (select 1 from vt_asset_events e where e.asset_id = a3 and e.kind = 'register') then
      raise exception '0047: vt_save_asset did not register the asset';
    end if;
    perform vt_save_asset(jsonb_build_object(
      'id', a3, 'mgmt_code', 'P47-A3-' || suffix, 'material_id', ma, 'name', 'Probe máy 3', 'full_name', null,
      'model', 'M1', 'maker', null, 'unit', 'Cái', 'team', null, 'dept', null, 'remark', null,
      'warehouse_id', wh2, 'location_id', null));
    if not exists (
      select 1 from vt_assets a where a.id = a3 and a.name = 'Probe máy 3' and a.warehouse_id = wh
    ) or not exists (select 1 from vt_asset_events e where e.asset_id = a3 and e.kind = 'edit') then
      raise exception '0047: vt_save_asset did not edit (only) the descriptive fields';
    end if;
    msg := null;
    begin
      perform vt_save_asset(jsonb_build_object(
        'mgmt_code', 'p47-a2-' || suffix, 'material_id', ma, 'name', 'x', 'warehouse_id', wh));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Mã quản lý đã tồn tại: p47-a2-' || suffix then
      raise exception '0047: vt_save_asset registered a Mã quản lý twice (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_asset(jsonb_build_object(
        'mgmt_code', 'P47-A4-' || suffix, 'material_id', mq, 'name', 'x', 'warehouse_id', wh));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Mã VTTB không phải CCDC/MMTB' then
      raise exception '0047: vt_save_asset registered an asset of a VTTH material (%)', msg;
    end if;

    -- As the admin: undo a registration (CR-11).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    msg := null;
    begin
      perform vt_deactivate_asset(a2);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài sản đã có phát sinh, không huỷ đăng ký được' then
      raise exception '0047: vt_deactivate_asset undid an asset that was issued (%)', msg;
    end if;
    perform vt_deactivate_asset(a3);
    if not exists (select 1 from vt_assets a where a.id = a3 and not a.active)
       or not exists (select 1 from vt_asset_events e where e.asset_id = a3 and e.kind = 'deactivate') then
      raise exception '0047: vt_deactivate_asset did not deactivate the asset';
    end if;

    raise exception using errcode = 'VTPRB', message = '0047 probe rolled back';
  exception when sqlstate 'VTPRB' then
    null;
  end;
  if auth.uid() is not null then
    raise exception '0047: the probe caller outlived its rollback';
  end if;
end $$;
