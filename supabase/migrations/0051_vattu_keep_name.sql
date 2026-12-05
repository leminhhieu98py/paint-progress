-- 0051: Vật tư -- a stored name-only person survives an admin edit of an
-- issue (ruling R-KEEPNAME; spec 2026-12-05-vattu §11 ISS-4, §21 B2/B3).
--
-- An issue's person may be stored as a name with no id: an employee since
-- deleted (every vt_ foreign key onto employees is ON DELETE SET NULL,
-- R-EMPFK), or a name-only history row. The edit form sends such a person
-- back as it is -- {"employee_id": null, "profile_id": null} -- and 0047's
-- vt_keep_person resolved that as "nobody", so the name was lost, and on a
-- live issue vt_write_issue then refused the edit ('Cần chọn người cấp' /
-- 'Cần chọn người nhận').
--
-- Changes (both internal helpers of 0047, same signatures, still security
-- invoker with a pinned search_path and revoked from every client role):
--   * vt_keep_person: a payload object with both ids null, against a stored
--     triple with no id and a name, keeps that name. Anything else is as in
--     0047 (a stored id kept, R-EDITPERSON; any other person resolved as new
--     and active; a JSON null clears the person).
--   * vt_write_issue: Người cấp / Người nhận count as chosen when a kept name
--     is there. On a create there is no stored row, so nothing is kept and
--     both stay required as before. The rest of the body is 0047's verbatim.
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0050 -> 0051 -> app.
-- What changes for a deployed app: an admin edit of an issue whose person is
-- name-only now keeps that person instead of dropping or refusing it. No
-- table, policy or client function changes.

-- A person of an admin edit (ruling R-EDITPERSON): the id stored on the row
-- (p_emp / p_prof, with its name snapshot p_name) is kept as it is even when
-- that employee or account has since been deactivated; any other person is
-- resolved as new and must be active (vt_resolve_person).
-- 0051 (ruling R-KEEPNAME): a stored person with a name and no id -- an
-- employee since deleted (R-EMPFK sets the id null), or a name-only history
-- row -- sent back as it is (an object with both ids null) keeps that name.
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
    if emp is null and prof is null and p_emp is null and p_prof is null and p_name is not null then
      o_name := p_name;
      return;
    end if;
  end if;
  select x.employee_id, x.profile_id, x.name into o_employee_id, o_profile_id, o_name
  from vt_resolve_person(p, p_label) as x;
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
    -- A name kept by R-KEEPNAME is a person: only an edit can carry one.
    if num_nonnulls(iss_emp, iss_prof) = 0 and iss_name is null then
      raise exception 'Cần chọn người cấp';
    end if;
    if num_nonnulls(rcv_emp, rcv_prof) = 0 and rcv_name is null then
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

revoke all on function vt_keep_person(jsonb, text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function vt_write_issue(uuid, jsonb, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Verify: the helpers' shape, then the behaviour on probe rows that are
-- rolled back (VTPRB), acting as the oldest active admin (or a probe admin
-- created and rolled back here).
-- ---------------------------------------------------------------------------
do $$
declare
  n        int;
  sig      text;
  admin_id uuid;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today_s  text := to_char(vt_today(), 'YYYY-MM-DD');
  wh       uuid;
  mq       uuid;
  prj      uuid;
  px       uuid;
  iss      uuid;
  msg      text;
  row_i    vt_issues%rowtype;
  payload  jsonb;
  nobody   jsonb := jsonb_build_object('employee_id', null, 'profile_id', null);
begin
  foreach sig in array array['public.vt_keep_person(jsonb, text, uuid, uuid, text)',
                             'public.vt_write_issue(uuid, jsonb, boolean)'] loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(sig) and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0051: % is not a pinned security invoker function', sig;
    end if;
    if has_function_privilege('anon', sig, 'execute') or has_function_privilege('authenticated', sig, 'execute') then
      raise exception '0051: % is executable by a client role', sig;
    end if;
  end loop;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname in ('vt_keep_person', 'vt_write_issue');
  if n <> 2 then
    raise exception '0051: expected one overload each of vt_keep_person and vt_write_issue, found %', n;
  end if;

  begin
    select pr.id into admin_id from profiles pr
    where pr.role = 'admin' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if admin_id is null then
      admin_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0051_probe_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (admin_id, '__0051_probe_' || suffix, '0051 probe ' || suffix, 'admin', true);
    end if;
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0051: the probe cannot act as an admin';
    end if;
    -- A go-live date still ahead would refuse today's movements (B29).
    update vt_settings s set opening_date = vt_today() where s.id = 1 and s.opening_date > vt_today();
    wh := vt_save_warehouse(null, 'Probe kho 0051 ' || suffix, true);
    mq := vt_save_material(jsonb_build_object(
      'code', 'P51Q-' || suffix, 'name', 'Probe vật tư 0051', 'grp', 'VTTH', 'unit', 'Cái', 'active', true));
    prj := vt_create_project(jsonb_build_object('name', 'Probe dự án 0051 ' || suffix, 'code', 'P51-' || suffix));
    insert into employees (full_name) values ('0051 probe NV ' || suffix) returning id into px;
    perform vt_other_in(jsonb_build_object(
      'material_id', mq, 'warehouse_id', wh, 'location_id', null, 'occurred_on', today_s, 'reason', 'Probe 0051',
      'assets', '[]'::jsonb, 'parts', jsonb_build_array(jsonb_build_object('qty', 5, 'batch', null))));

    payload := jsonb_build_object(
      'project_id', prj, 'issued_on', today_s, 'requester', null,
      'issuer', jsonb_build_object('employee_id', px, 'profile_id', null),
      'receiver', jsonb_build_object('employee_id', px, 'profile_id', null),
      'usage_location_id', null, 'note', null,
      'lines', jsonb_build_array(jsonb_build_object(
        'material_id', mq, 'qty', 1, 'warehouse_id', wh, 'location_id', null, 'batch_id', null, 'asset_id', null,
        'expired_confirmed', false)));
    iss := (vt_create_issue(payload) ->> 'issue_id')::uuid;
    -- What deleting that employee leaves (R-EMPFK): the names, no ids.
    update vt_issues i set issuer_employee_id = null, receiver_employee_id = null where i.id = iss;

    -- The edit sends the name-only people back as they are: kept, not refused.
    perform vt_edit_issue(iss, payload
      || jsonb_build_object('issuer', nobody, 'receiver', nobody)
      || jsonb_build_object('lines', jsonb_build_array(jsonb_build_object(
           'material_id', mq, 'qty', 2, 'warehouse_id', wh, 'location_id', null, 'batch_id', null, 'asset_id', null,
           'expired_confirmed', false))));
    select * into row_i from vt_issues i where i.id = iss;
    if row_i.issuer_name is distinct from '0051 probe NV ' || suffix
       or row_i.receiver_name is distinct from '0051 probe NV ' || suffix
       or num_nonnulls(row_i.issuer_employee_id, row_i.issuer_profile_id,
                       row_i.receiver_employee_id, row_i.receiver_profile_id) <> 0
       or row_i.edited_at is null then
      raise exception '0051: an edit did not keep the name-only people (%, %)', row_i.issuer_name, row_i.receiver_name;
    end if;
    if not exists (select 1 from vt_issue_lines l where l.issue_id = iss and not l.cancelled and l.qty = 2) then
      raise exception '0051: the edit did not write its line';
    end if;

    -- Clearing a name-only person (JSON null) still clears it, and a required one is refused.
    msg := null;
    begin
      perform vt_edit_issue(iss, payload || jsonb_build_object('issuer', null, 'receiver', nobody));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Cần chọn người cấp' then
      raise exception '0051: an edit without Người cấp was not refused (%)', msg;
    end if;

    -- A new issue keeps nothing: both ids null is still nobody.
    msg := null;
    begin
      perform vt_create_issue(payload || jsonb_build_object('receiver', nobody));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Cần chọn người nhận' then
      raise exception '0051: a new issue without Người nhận was not refused (%)', msg;
    end if;

    raise exception using errcode = 'VTPRB', message = '0051 probe rolled back';
  exception when sqlstate 'VTPRB' then
    null;
  end;
  if auth.uid() is not null then
    raise exception '0051: the probe caller outlived its rollback';
  end if;
end $$;
