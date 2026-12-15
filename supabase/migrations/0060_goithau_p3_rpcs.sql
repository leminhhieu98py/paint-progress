-- 0060: Gói thầu -- phase 3 functions (spec 2026-12-14-goithau §16.2 /
-- §16.4 [P3] GT-MAT-1, GT-MAT-5, GT-PS-1, GT-STK-1..5, GT-PKG-3, §17
-- R3-VERIFY; contract-p23 §1.4, §1.5, §2.0, §2.6-§2.9, rulings CR3-4,
-- CR3-5, CR3-12, CR3-15, CR3-20, CR3-23, controller amendments AM3-4,
-- AM3-6, AM3-10, AM3-12).
--
-- What the admin and a contractor write in phase 3 of the contractor-package
-- module: the materials list of a package and its Excel import, the paint
-- systems of the leaf steps (Cấu hình), and the receipts and issues of
-- materials (Vật tư). An issue of a system paint is booked on the step the
-- paint systems resolve (GT-STK-3); no write may take a material's stock
-- below 0 (GT-STK-5). gt_copy_config now also copies the materials and the
-- paint systems; gt_delete_item refuses an item with issues;
-- gt_items_assert_parent keeps a leaf with paint systems or issues a leaf.
--
-- Apply order for the 4.1.0 release:
--   0057 -> 0058 -> 0059 -> 0060 -> app 4.1.0.
-- All additive: a 4.0.0 client keeps working (gt_save_package keeps its
-- signature; gt_packages_v only appends columns; gt_copy_config and
-- gt_delete_item keep their signatures).
-- 0060 needs the tables and triggers of 0059, the entry-date helper and the
-- 0058 bodies of gt_copy_config / gt_delete_item / gt_items_assert_parent it
-- replaces, and the predicates and helpers of 0054 (gt_is_progress_writer,
-- gt_can_read, gt_today, gt_lock, gt_json_text).
--
-- ---------------------------------------------------------------------------
-- Common to every function here (contract-p23 §2.0)
-- ---------------------------------------------------------------------------
--   * Caller check first, 42501. Configuration (materials, import, paint
--     systems, copy, item delete): the admin only, 'Chỉ admin được cấu hình
--     gói thầu'. Receipts and issues: the admin or an active contractor
--     (is_contractor()), then, once the package is known,
--     gt_is_progress_writer(package); both 'Bạn không có quyền nhập vật tư
--     gói thầu này'. A receipt or issue of a package the caller does not
--     read is not there for it (AM-12 style: «Không tìm thấy ...»).
--   * A `done` package is read-only for contractors (CR-12); the admin
--     still writes.
--   * Entry date (CR3-19, gt_assert_entry_date of 0058): required; never
--     after today; never before the package start; for a contractor not
--     before today - edit_window_days. Editing or deleting a stored receipt
--     or issue is bounded by its STORED date's window as well (CR3-23).
--   * Stock of a material = Σ receipts - Σ issues of every date (R3-STOCK),
--     read under the material's lock. A new or larger issue may not exceed
--     it; a smaller, moved or deleted receipt may not take it below 0
--     (GT-STK-5).
--   * security definer, search_path = public, pg_temp, volatile, one
--     overload; revoked from public and anon, executable by authenticated.
--     Argument names are the ones src/lib/goithauApi sends.
--   * A rule violation raises P0001 with the Vietnamese message of the
--     contract, shown as is. Text inputs are trimmed and NFC-normalised;
--     blank is null.
--   * Locks, in the order 0055 / 0056 / 0058 take them: the package row (FOR
--     UPDATE for material saves, deletes, reorders and imports, which number
--     materials and must not race an entry, and for the copy and paint
--     system deletes; FOR SHARE otherwise), then gt_lock('item', id), then
--     gt_lock('material', id) (ascending when several). An issue save takes
--     its stored row FOR UPDATE after its item and material locks (AM3-12);
--     a receipt save or delete, which takes no item lock, takes its stored
--     row after the package row. What was read before the locks is read
--     again under them.
--   * Nothing here writes gt_audit_log itself: the gt_audit triggers of
--     0059 log every material, paint system, receipt and issue (CR-13,
--     CR3-5).
--   * Paint systems and entries reference items, steps and materials ON
--     DELETE CASCADE (0059, CR3-4): gt_delete_material, gt_delete_item and
--     the paint-system functions refuse first.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * gt_copy_config (same signature, same result) also copies the
--     materials of the source (without their planned quantities) and its
--     paint systems. A 4.0.0 client's copy therefore brings them too.
--   * gt_delete_item (same signature) refuses an item whose subtree has
--     issues: 'Hạng mục đã có phiếu xuất vật tư, không xoá được'.
--   * gt_items_assert_parent also refuses a first child under a leaf with
--     paint systems or issues. A 4.0.0 client cannot have written any of
--     those rows. Replacing the trigger (CREATE OR REPLACE TRIGGER) holds
--     SHARE ROW EXCLUSIVE on gt_items until commit: reads are not blocked,
--     item writes wait.
-- Otherwise purely additive: new functions only; no table or policy
-- changes.

-- ---------------------------------------------------------------------------
-- 1. Internal helper
-- ---------------------------------------------------------------------------
-- A quantity in a message, Vietnamese style: '.' thousands, ',' decimals,
-- trailing zeros dropped (1540 -> 1.540, 12.5 -> 12,5, 0 -> 0). The body of
-- vt_fmt_qty (0045), renamed; the client's formatGtQty prints the same.
create or replace function gt_fmt_qty(p numeric)
returns text
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select case when p is null then null else
    case when p < 0 then '-' else '' end
    || replace(to_char(trunc(abs(p)), 'FM999,999,999,999,999,990'), ',', '.')
    || coalesce(',' || nullif(split_part(trim_scale(abs(p) - trunc(abs(p)))::text, '.', 2), ''), '')
  end;
$$;

revoke all on function gt_fmt_qty(numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Materials (contract-p23 §2.7, GT-MAT-1, GT-MAT-5)
-- ---------------------------------------------------------------------------
-- The package row FOR UPDATE in each: it orders the materials (seq) and
-- keeps an entry (FOR SHARE) from landing on a material whose unit or
-- group is being changed or which is being deleted.

-- gt_save_material(p_id, p_package, p_code, p_name, p_unit, p_grp,
--   p_thinner, p_plan_qty, p_active) returns uuid. Create (p_id null,
--   appended last) or update a material; p_active null means active.
--   p_thinner: the default thinner of a paint (a thinner of the package).
--   p_plan_qty: the admin's figure (GT-MAT-5), at most 3 decimals.
create or replace function gt_save_material(p_id uuid, p_package uuid, p_code text, p_name text, p_unit text,
                                            p_grp text, p_thinner uuid, p_plan_qty numeric, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id   uuid := p_id;
  v_mat  gt_materials%rowtype;
  v_code text;
  v_name text;
  v_unit text;
  v_grp  text;
begin
  -- 1. The caller.
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  v_code := nullif(btrim(normalize(p_code, NFC)), '');
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  v_unit := nullif(btrim(normalize(p_unit, NFC)), '');
  v_grp := nullif(btrim(normalize(p_grp, NFC)), '');

  -- 2. The package and the material (update).
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if p_id is not null then
    select * into v_mat from gt_materials m where m.id = p_id for update;
    if not found or v_mat.package_id is distinct from p_package then
      raise exception 'Không tìm thấy vật tư';
    end if;
  end if;

  -- 3. Code (optional), unique per package.
  if length(v_code) > 50 then
    raise exception 'Mã vật tư tối đa 50 ký tự';
  end if;
  if v_code is not null and exists (
    select 1 from gt_materials m
    where m.package_id = p_package and lower(m.code) = lower(v_code) and m.id is distinct from p_id
  ) then
    raise exception 'Mã vật tư «%» đã có', v_code;
  end if;

  -- 4. Name, unique per package.
  if v_name is null then
    raise exception 'Nhập tên vật tư';
  end if;
  if length(v_name) > 200 then
    raise exception 'Tên vật tư tối đa 200 ký tự';
  end if;
  if exists (
    select 1 from gt_materials m
    where m.package_id = p_package and lower(m.name) = lower(v_name) and m.id is distinct from p_id
  ) then
    raise exception 'Vật tư «%» đã có', v_name;
  end if;

  -- 5. Unit: fixed once the material has receipts or issues (R3-10).
  if v_unit is null then
    raise exception 'Nhập đơn vị tính';
  end if;
  if length(v_unit) > 20 then
    raise exception 'Đơn vị tính tối đa 20 ký tự';
  end if;
  if p_id is not null and v_mat.unit is distinct from v_unit
     and (exists (select 1 from gt_receipts r where r.material_id = p_id)
          or exists (select 1 from gt_issues x where x.material_id = p_id)) then
    raise exception 'Vật tư đã có phiếu nhận / xuất, không đổi đơn vị tính được';
  end if;

  -- 6. Group: fixed while a paint system or another material relies on it.
  if v_grp is null or v_grp not in ('paint', 'thinner', 'solvent', 'other') then
    raise exception 'Nhóm vật tư không hợp lệ';
  end if;
  if p_id is not null and v_mat.grp <> v_grp then
    if exists (select 1 from gt_paint_systems ps where ps.paint_id = p_id or ps.thinner_id = p_id) then
      raise exception 'Vật tư đang dùng trong hệ sơn, không đổi nhóm được';
    end if;
    if v_mat.grp = 'thinner'
       and exists (select 1 from gt_materials m where m.package_id = p_package and m.thinner_id = p_id) then
      raise exception 'Vật tư đang là thinner của vật tư khác, không đổi nhóm được';
    end if;
  end if;

  -- 7. Default thinner: a paint's only, a thinner of the package.
  if p_thinner is not null and v_grp <> 'paint' then
    raise exception 'Chỉ sơn mới có thinner đi kèm';
  end if;
  if p_thinner is not null and (p_thinner = p_id or not exists (
    select 1 from gt_materials m where m.id = p_thinner and m.package_id = p_package and m.grp = 'thinner'
  )) then
    raise exception 'Thinner không hợp lệ';
  end if;

  -- 8. Plan: 0..99 999 999 999,999 with at most 3 decimals (numeric(14,3)).
  if p_plan_qty is not null
     and (p_plan_qty < 0 or p_plan_qty > 99999999999.999 or p_plan_qty <> round(p_plan_qty, 3)) then
    raise exception 'Kế hoạch không hợp lệ';
  end if;

  -- 9. Write.
  if p_id is null then
    insert into gt_materials (package_id, code, name, unit, grp, thinner_id, plan_qty, active, seq)
    values (p_package, v_code, v_name, v_unit, v_grp, p_thinner, p_plan_qty, coalesce(p_active, true),
            (select coalesce(max(m.seq), 0) + 1 from gt_materials m where m.package_id = p_package))
    returning id into v_id;
  else
    update gt_materials m
    set code = v_code, name = v_name, unit = v_unit, grp = v_grp, thinner_id = p_thinner, plan_qty = p_plan_qty,
        active = coalesce(p_active, true)
    where m.id = p_id;
  end if;
  return v_id;
end;
$$;

-- gt_reorder_materials(p_package uuid, p_ids uuid[]) returns void. The new
-- order of the package's materials; p_ids must be exactly that set.
create or replace function gt_reorder_materials(p_package uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_have uuid[];
  v_want uuid[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  v_have := array(select m.id from gt_materials m where m.package_id = p_package order by m.id);
  v_want := array(select distinct x.id from unnest(coalesce(p_ids, '{}'::uuid[])) as x(id) order by x.id);
  if v_have <> v_want or cardinality(v_want) <> cardinality(coalesce(p_ids, '{}'::uuid[])) then
    raise exception 'Danh sách vật tư đã thay đổi, tải lại rồi thử lại';
  end if;
  update gt_materials m set seq = x.ord
  from unnest(p_ids) with ordinality as x(id, ord)
  where m.id = x.id and m.seq <> x.ord;
end;
$$;

-- gt_delete_material(p_id uuid) returns void. Only a material without
-- receipts or issues (otherwise it is set "Ngưng dùng") and outside every
-- paint system; the paints naming it as their thinner lose it (foreign key
-- SET NULL); the remaining materials are renumbered 1..n.
create or replace function gt_delete_material(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat gt_materials%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_mat from gt_materials m where m.id = p_id;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  perform 1 from gt_packages pk where pk.id = v_mat.package_id for update;
  select * into v_mat from gt_materials m where m.id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  if exists (select 1 from gt_receipts r where r.material_id = p_id)
     or exists (select 1 from gt_issues x where x.material_id = p_id) then
    raise exception 'Vật tư đã có phiếu nhận / xuất, không xoá được; chuyển sang Ngưng dùng';
  end if;
  if exists (select 1 from gt_paint_systems ps where ps.paint_id = p_id or ps.thinner_id = p_id) then
    raise exception 'Vật tư đang dùng trong hệ sơn, không xoá được';
  end if;
  delete from gt_materials m where m.id = p_id;
  update gt_materials m set seq = o.rn
  from (
    select m2.id, row_number() over (order by m2.seq, m2.id) as rn
    from gt_materials m2
    where m2.package_id = v_mat.package_id
  ) o
  where m.id = o.id and m.seq <> o.rn;
end;
$$;

-- gt_import_materials(p_package uuid, p_rows jsonb) returns jsonb
--   {inserted int, updated int, rows: [{row int, id uuid, action
--   'inserted'|'updated'}]}. p_rows = [{row, code, name, unit, grp,
--   thinner, plan_qty}] (row = the sheet's row number; grp one of the four
--   codes; thinner a NAME of the list or of the file). An upsert by
--   normalised name (lower(btrim(normalize(name, NFC)))), all or nothing
--   (CR3-15): every row is checked first, in file order, and the first
--   error refuses the file with «Dòng <row>: <message>». Then, in file
--   order, a matched material is updated (the file's spelling of the name;
--   a blank code, thinner or plan keeps the stored value; active unchanged;
--   a material that is no longer a paint loses its thinner) and a new one
--   is inserted (active, appended last); then the thinners are set by name.
--   No import log: the audit rows record each change (CR3-15).
create or replace function gt_import_materials(p_package uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_e     jsonb;
  v_j     jsonb;
  v_num   numeric;
  v_pre   text;
  v_code  text;
  v_name  text;
  v_unit  text;
  v_grp   text;
  v_thin  text;
  v_plan  numeric;
  v_key   text;
  v_mat   gt_materials%rowtype;
  v_found boolean;
  v_fgrp  jsonb := '{}';   -- normalised name -> group of its first row in the file
  v_codes text[] := '{}';
  v_seq   int;
  v_id    uuid;
  v_act   text;
  v_ins   int := 0;
  v_upd   int := 0;
  v_out   jsonb := '[]';
  i       int;
  a_row   int[] := '{}';
  a_key   text[] := '{}';
  a_code  text[] := '{}';
  a_name  text[] := '{}';
  a_unit  text[] := '{}';
  a_grp   text[] := '{}';
  a_thin  text[] := '{}';
  a_plan  numeric[] := '{}';
  a_id    uuid[] := '{}';
begin
  -- 1. The caller; the package, locked against every other write to it.
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;

  -- 2. The payload.
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (rows)';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception 'Tối đa 2000 vật tư một lần';
  end if;
  -- The group each name takes in the file (its first row), for the thinner
  -- rule: a paint may name a thinner of a LATER row.
  for v_e in select x.value from jsonb_array_elements(p_rows) with ordinality as x(value, ord) order by x.ord loop
    if jsonb_typeof(v_e) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (rows)';
    end if;
    v_name := gt_json_text(v_e, 'name');
    if v_name is not null and not (v_fgrp ? lower(v_name)) then
      v_fgrp := v_fgrp || jsonb_build_object(lower(v_name), gt_json_text(v_e, 'grp'));
    end if;
  end loop;

  -- 3. Every row, in file order; the first error refuses the file.
  for v_e in select x.value from jsonb_array_elements(p_rows) with ordinality as x(value, ord) order by x.ord loop
    v_j := v_e -> 'row';
    if v_j is null or jsonb_typeof(v_j) <> 'number' then
      raise exception 'Dữ liệu không hợp lệ (row)';
    end if;
    v_num := (v_j #>> '{}')::numeric;
    if v_num <> trunc(v_num) or v_num < 1 or v_num > 1000000000 then
      raise exception 'Dữ liệu không hợp lệ (row)';
    end if;
    v_pre := 'Dòng ' || v_num::bigint || ': ';
    v_code := gt_json_text(v_e, 'code');
    v_name := gt_json_text(v_e, 'name');
    v_unit := gt_json_text(v_e, 'unit');
    v_grp := gt_json_text(v_e, 'grp');
    v_thin := gt_json_text(v_e, 'thinner');

    -- The row's own fields.
    if v_name is null then
      raise exception '%Thiếu tên vật tư', v_pre;
    end if;
    v_key := lower(v_name);
    if v_key = any (a_key) then
      raise exception '%Tên vật tư «%» bị trùng trong file', v_pre, v_name;
    end if;
    if v_unit is null then
      raise exception '%Thiếu đơn vị tính', v_pre;
    end if;
    if v_grp is null or v_grp not in ('paint', 'thinner', 'solvent', 'other') then
      raise exception '%Nhóm phải là Sơn, Thinner, Dung môi hoặc Khác', v_pre;
    end if;

    -- The save rules (§2.7) against the stored material of that name: a
    -- code taken by a material of ANOTHER name or by another row of the
    -- file; lengths; the unit and group locks; the plan.
    select * into v_mat from gt_materials m where m.package_id = p_package and lower(m.name) = v_key;
    v_found := found;
    if v_code is not null then
      if length(v_code) > 50 then
        raise exception '%Mã vật tư tối đa 50 ký tự', v_pre;
      end if;
      if lower(v_code) = any (v_codes) or exists (
        select 1 from gt_materials m
        where m.package_id = p_package and lower(m.code) = lower(v_code) and lower(m.name) <> v_key
      ) then
        raise exception '%Mã vật tư «%» đã có', v_pre, v_code;
      end if;
      v_codes := array_append(v_codes, lower(v_code));
    end if;
    if length(v_name) > 200 then
      raise exception '%Tên vật tư tối đa 200 ký tự', v_pre;
    end if;
    if length(v_unit) > 20 then
      raise exception '%Đơn vị tính tối đa 20 ký tự', v_pre;
    end if;
    if v_found then
      if v_mat.unit is distinct from v_unit
         and (exists (select 1 from gt_receipts r where r.material_id = v_mat.id)
              or exists (select 1 from gt_issues x where x.material_id = v_mat.id)) then
        raise exception '%Vật tư đã có phiếu nhận / xuất, không đổi đơn vị tính được', v_pre;
      end if;
      if v_mat.grp <> v_grp then
        if exists (select 1 from gt_paint_systems ps where ps.paint_id = v_mat.id or ps.thinner_id = v_mat.id) then
          raise exception '%Vật tư đang dùng trong hệ sơn, không đổi nhóm được', v_pre;
        end if;
        if v_mat.grp = 'thinner'
           and exists (select 1 from gt_materials m where m.package_id = p_package and m.thinner_id = v_mat.id) then
          raise exception '%Vật tư đang là thinner của vật tư khác, không đổi nhóm được', v_pre;
        end if;
      end if;
    end if;
    v_plan := null;
    v_j := v_e -> 'plan_qty';
    if v_j is not null and jsonb_typeof(v_j) <> 'null' then
      if jsonb_typeof(v_j) <> 'number' then
        raise exception '%Kế hoạch không hợp lệ', v_pre;
      end if;
      v_plan := (v_j #>> '{}')::numeric;
      if v_plan < 0 or v_plan > 99999999999.999 or v_plan <> round(v_plan, 3) then
        raise exception '%Kế hoạch không hợp lệ', v_pre;
      end if;
    end if;

    -- The thinner rules (AM3-6: after the save rules): a paint's only; a
    -- stored thinner the file does not turn into another group, or a
    -- thinner row of the file.
    if v_thin is not null then
      if v_grp <> 'paint' then
        raise exception '%Chỉ sơn mới có thinner đi kèm', v_pre;
      end if;
      if not ((v_fgrp ->> lower(v_thin)) is not distinct from 'thinner'
              or (not (v_fgrp ? lower(v_thin)) and exists (
                    select 1 from gt_materials m
                    where m.package_id = p_package and lower(m.name) = lower(v_thin) and m.grp = 'thinner'))) then
        raise exception '%Thinner «%» không có trong danh sách thinner', v_pre, v_thin;
      end if;
    end if;

    a_row := array_append(a_row, v_num::int);
    a_key := array_append(a_key, v_key);
    a_code := array_append(a_code, v_code);
    a_name := array_append(a_name, v_name);
    a_unit := array_append(a_unit, v_unit);
    a_grp := array_append(a_grp, v_grp);
    a_thin := array_append(a_thin, v_thin);
    a_plan := array_append(a_plan, v_plan);
    a_id := array_append(a_id, case when v_found then v_mat.id end);
  end loop;

  -- 4. Write, in file order; then the thinners by name.
  select coalesce(max(m.seq), 0) into v_seq from gt_materials m where m.package_id = p_package;
  for i in 1 .. cardinality(a_key) loop
    if a_id[i] is not null then
      update gt_materials m
      set name = a_name[i], code = coalesce(a_code[i], m.code), unit = a_unit[i], grp = a_grp[i],
          plan_qty = coalesce(a_plan[i], m.plan_qty),
          thinner_id = case when a_grp[i] = 'paint' then m.thinner_id end
      where m.id = a_id[i];
      v_id := a_id[i];
      v_act := 'updated';
      v_upd := v_upd + 1;
    else
      v_seq := v_seq + 1;
      insert into gt_materials (package_id, code, name, unit, grp, plan_qty, active, seq)
      values (p_package, a_code[i], a_name[i], a_unit[i], a_grp[i], a_plan[i], true, v_seq)
      returning id into v_id;
      a_id[i] := v_id;
      v_act := 'inserted';
      v_ins := v_ins + 1;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('row', a_row[i], 'id', v_id, 'action', v_act));
  end loop;
  for i in 1 .. cardinality(a_key) loop
    if a_thin[i] is not null then
      update gt_materials m
      set thinner_id = (select t.id from gt_materials t
                        where t.package_id = p_package and lower(t.name) = lower(a_thin[i]))
      where m.id = a_id[i];
    end if;
  end loop;
  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'rows', v_out);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Paint systems (contract-p23 §2.8, GT-PS-1)
-- ---------------------------------------------------------------------------

-- gt_save_paint_system(p_step, p_paint, p_thinner, p_ndft, p_vs, p_lf,
--   p_coef, p_thinner_norm) returns uuid. Creates or overwrites the paint
--   system of a leaf step (one per step). Percentages are 0..100 numbers;
--   every number is rounded to 2 decimals. p_thinner null = the paint's
--   default thinner; p_coef null = 100; p_thinner_norm null = the package
--   norm. The paint of a step with paint issues stays; a paint with
--   issues of no step does not enter a system (AM3-10).
create or replace function gt_save_paint_system(p_step uuid, p_paint uuid, p_thinner uuid, p_ndft numeric,
                                                p_vs numeric, p_lf numeric, p_coef numeric, p_thinner_norm numeric)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_step gt_steps%rowtype;
  v_old  gt_paint_systems%rowtype;
  v_ndft numeric;
  v_vs   numeric;
  v_lf   numeric;
  v_coef numeric;
  v_norm numeric;
  v_name text;
  v_id   uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_step from gt_steps s where s.id = p_step;
  if not found then
    raise exception 'Không tìm thấy bước';
  end if;
  -- The package against a material save (FOR UPDATE), the item against an
  -- issue of the step and gt_save_item editing its steps; the step again
  -- under them.
  perform 1 from gt_packages pk where pk.id = v_step.package_id for share;
  perform gt_lock('item', v_step.item_id);
  select * into v_step from gt_steps s where s.id = p_step;
  if not found then
    raise exception 'Không tìm thấy bước';
  end if;
  if p_paint is null then
    raise exception 'Chọn sơn';
  end if;
  if not exists (
    select 1 from gt_materials m where m.id = p_paint and m.package_id = v_step.package_id and m.grp = 'paint'
  ) then
    raise exception 'Sơn không hợp lệ';
  end if;
  if p_thinner is not null and not exists (
    select 1 from gt_materials m where m.id = p_thinner and m.package_id = v_step.package_id and m.grp = 'thinner'
  ) then
    raise exception 'Thinner không hợp lệ';
  end if;
  v_ndft := round(p_ndft, 2);
  if v_ndft is null or v_ndft <= 0 or v_ndft > 10000 then
    raise exception 'NDFT phải lớn hơn 0 và không quá 10000';
  end if;
  v_vs := round(p_vs, 2);
  if v_vs is null or v_vs <= 0 or v_vs > 100 then
    raise exception 'VS phải lớn hơn 0%% và không quá 100%%';
  end if;
  v_lf := round(p_lf, 2);
  if v_lf is null or v_lf < 0 or v_lf >= 100 then
    raise exception 'Hệ số hao hụt phải từ 0%% đến dưới 100%%';
  end if;
  v_coef := round(coalesce(p_coef, 100), 2);
  if v_coef <= 0 or v_coef > 1000 then
    raise exception 'Hệ số phải lớn hơn 0%% và không quá 1000%%';
  end if;
  v_norm := round(p_thinner_norm, 2);
  if v_norm is not null and (v_norm < 0 or v_norm > 100) then
    raise exception 'Định mức thinner phải từ 0 đến 100';
  end if;
  select * into v_old from gt_paint_systems ps where ps.step_id = p_step for update;
  if found and v_old.paint_id <> p_paint
     and exists (select 1 from gt_issues x where x.step_id = p_step and x.material_id = v_old.paint_id) then
    select m.name into v_name from gt_materials m where m.id = v_old.paint_id;
    raise exception 'Lớp này đã có phiếu xuất sơn «%», không đổi sơn được', v_name;
  end if;
  -- AM3-10: a paint entering a system (new system, or a system changed to
  -- it) must not already have issues without a step in the package: they
  -- would read as a system paint's issue of no step. Under the paint's
  -- material lock, which gt_save_issue takes before it writes.
  if v_old.paint_id is distinct from p_paint then
    perform gt_lock('material', p_paint);
    if exists (
      select 1 from gt_issues x
      where x.package_id = v_step.package_id and x.material_id = p_paint and x.step_id is null
    ) then
      raise exception 'Sơn này đã có phiếu xuất không theo lớp, sửa các phiếu đó trước khi đưa vào hệ sơn';
    end if;
  end if;
  insert into gt_paint_systems (package_id, item_id, step_id, paint_id, thinner_id, ndft_um, vs_pct, lf_pct,
                                coef_pct, thinner_norm_pct)
  values (v_step.package_id, v_step.item_id, p_step, p_paint, p_thinner, v_ndft, v_vs, v_lf, v_coef, v_norm)
  on conflict (step_id) do update
    set item_id = excluded.item_id, paint_id = excluded.paint_id, thinner_id = excluded.thinner_id,
        ndft_um = excluded.ndft_um, vs_pct = excluded.vs_pct, lf_pct = excluded.lf_pct,
        coef_pct = excluded.coef_pct, thinner_norm_pct = excluded.thinner_norm_pct
  returning id into v_id;
  return v_id;
end;
$$;

-- gt_delete_paint_system(p_step uuid) returns void. Only while the step
-- has no issue of its paint.
create or replace function gt_delete_paint_system(p_step uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ps gt_paint_systems%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_ps from gt_paint_systems ps where ps.step_id = p_step;
  if not found then
    raise exception 'Bước chưa có hệ sơn';
  end if;
  perform 1 from gt_packages pk where pk.id = v_ps.package_id for update;
  select * into v_ps from gt_paint_systems ps where ps.step_id = p_step for update;
  if not found then
    raise exception 'Bước chưa có hệ sơn';
  end if;
  if exists (select 1 from gt_issues x where x.step_id = p_step and x.material_id = v_ps.paint_id) then
    raise exception 'Lớp này đã có phiếu xuất sơn, không xoá hệ sơn được';
  end if;
  delete from gt_paint_systems ps where ps.id = v_ps.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Receipts and issues (contract-p23 §2.9, GT-STK-1..5, R3-STOCK, CR3-23)
-- ---------------------------------------------------------------------------

-- gt_save_receipt(p_id, p_package, p_work_date, p_material, p_qty,
--   p_slip_no, p_note) returns uuid. Creates (p_id null) or edits a
--   receipt. An inactive material takes no new receipt (CR3-20); an edit
--   that lowers, moves or re-dates a receipt may not take the stock of its
--   former material below 0.
create or replace function gt_save_receipt(p_id uuid, p_package uuid, p_work_date date, p_material uuid,
                                           p_qty numeric, p_slip_no text, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id   uuid := p_id;
  v_pkg  gt_packages%rowtype;
  v_old  gt_receipts%rowtype;
  v_mat  gt_materials%rowtype;
  v_slip text;
  v_note text;
  v_lock uuid;
begin
  -- 1. The caller: the admin or an active contractor.
  if not is_admin() and not is_contractor() then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;

  -- 2. The receipt (edit), readable and of the package; the package.
  if p_id is not null then
    select * into v_old from gt_receipts r where r.id = p_id;
    if not found or not gt_can_read(v_old.package_id) or v_old.package_id is distinct from p_package then
      raise exception 'Không tìm thấy phiếu nhận';
    end if;
  end if;
  perform 1 from gt_packages pk where pk.id = p_package;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;

  -- 3. Written by this caller; locked against a concurrent material save /
  -- package delete; read-only for contractors once done.
  if not gt_is_progress_writer(p_package) then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;
  select * into v_pkg from gt_packages pk where pk.id = p_package for share;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được nhập số liệu';
  end if;

  -- 4. The stored receipt, locked; a contractor edits it within the window
  -- of its STORED date (CR3-23).
  if p_id is not null then
    select * into v_old from gt_receipts r where r.id = p_id for update;
    if not found or v_old.package_id <> p_package then
      raise exception 'Không tìm thấy phiếu nhận';
    end if;
    if not is_admin() and v_old.work_date < gt_today() - v_pkg.edit_window_days then
      if v_pkg.edit_window_days = 0 then
        raise exception 'Chỉ sửa / xoá được phiếu ngày hôm nay';
      end if;
      raise exception 'Chỉ sửa / xoá được phiếu trong % ngày gần nhất', v_pkg.edit_window_days;
    end if;
  end if;

  -- 5. The date; 6. the material.
  perform gt_assert_entry_date(v_pkg, p_work_date);
  if p_material is null then
    raise exception 'Chọn vật tư';
  end if;
  select * into v_mat from gt_materials m where m.id = p_material and m.package_id = p_package;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  if not v_mat.active and (p_id is null or v_old.material_id <> p_material) then
    raise exception 'Vật tư «%» đã ngưng dùng', v_mat.name;
  end if;

  -- 7. Quantity; 8. slip number and note.
  if p_qty is null or p_qty <= 0 then
    raise exception 'Số lượng phải lớn hơn 0';
  end if;
  if p_qty <> round(p_qty, 3) then
    raise exception 'Số lượng tối đa 3 chữ số thập phân';
  end if;
  if p_qty > 99999999999.999 then
    raise exception 'Số lượng quá lớn';
  end if;
  v_slip := nullif(btrim(normalize(p_slip_no, NFC)), '');
  if length(v_slip) > 50 then
    raise exception 'Số phiếu tối đa 50 ký tự';
  end if;
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if length(v_note) > 1000 then
    raise exception 'Ghi chú tối đa 1000 ký tự';
  end if;

  -- 9. The former and the new material, ascending.
  foreach v_lock in array array(
    select distinct x.id from unnest(array[p_material, v_old.material_id]) as x(id) where x.id is not null order by x.id)
  loop
    perform gt_lock('material', v_lock);
  end loop;

  -- 10. Write; 11. an edit keeps the former material's stock >= 0.
  if p_id is null then
    insert into gt_receipts (package_id, work_date, material_id, qty, slip_no, note)
    values (p_package, p_work_date, p_material, p_qty, v_slip, coalesce(v_note, ''))
    returning id into v_id;
  else
    update gt_receipts r
    set work_date = p_work_date, material_id = p_material, qty = p_qty, slip_no = v_slip, note = coalesce(v_note, '')
    where r.id = p_id;
    if (select coalesce(sum(r.qty), 0) from gt_receipts r where r.material_id = v_old.material_id)
       - (select coalesce(sum(x.qty), 0) from gt_issues x where x.material_id = v_old.material_id) < 0 then
      raise exception 'Không thể giảm phiếu nhận: tồn sẽ âm';
    end if;
  end if;
  return v_id;
end;
$$;

-- gt_delete_receipt(p_id uuid) returns void. Hard delete (audited, CR3-5),
-- never taking the material's stock below 0.
create or replace function gt_delete_receipt(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old gt_receipts%rowtype;
  v_pkg gt_packages%rowtype;
begin
  if not is_admin() and not is_contractor() then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;
  select * into v_old from gt_receipts r where r.id = p_id;
  if not found or not gt_can_read(v_old.package_id) then
    raise exception 'Không tìm thấy phiếu nhận';
  end if;
  if not gt_is_progress_writer(v_old.package_id) then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;
  select * into v_pkg from gt_packages pk where pk.id = v_old.package_id for share;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được nhập số liệu';
  end if;
  select * into v_old from gt_receipts r where r.id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy phiếu nhận';
  end if;
  if not is_admin() and v_old.work_date < gt_today() - v_pkg.edit_window_days then
    if v_pkg.edit_window_days = 0 then
      raise exception 'Chỉ sửa / xoá được phiếu ngày hôm nay';
    end if;
    raise exception 'Chỉ sửa / xoá được phiếu trong % ngày gần nhất', v_pkg.edit_window_days;
  end if;
  perform gt_lock('material', v_old.material_id);
  delete from gt_receipts r where r.id = p_id;
  if (select coalesce(sum(r.qty), 0) from gt_receipts r where r.material_id = v_old.material_id)
     - (select coalesce(sum(x.qty), 0) from gt_issues x where x.material_id = v_old.material_id) < 0 then
    raise exception 'Không thể giảm phiếu nhận: tồn sẽ âm';
  end if;
end;
$$;

-- gt_save_issue(p_id, p_package, p_work_date, p_item, p_step, p_material,
--   p_qty, p_note) returns uuid. Creates (p_id null) or edits an issue to a
--   leaf, or to no item = «Chung cả gói». The step of a system paint (a
--   paint named by a paint system of the package, CR3-20) is resolved from
--   the leaf's paint systems (GT-STK-3): one step -> that one, several ->
--   p_step required among them, none -> refused; every other material has
--   no step. The quantity never exceeds the stock (GT-STK-5); an edit of
--   the same material counts its own stored quantity back.
create or replace function gt_save_issue(p_id uuid, p_package uuid, p_work_date date, p_item uuid, p_step uuid,
                                         p_material uuid, p_qty numeric, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id    uuid := p_id;
  v_pkg   gt_packages%rowtype;
  v_old   gt_issues%rowtype;
  v_mat   gt_materials%rowtype;
  v_steps uuid[];
  v_step  uuid;
  v_avail numeric;
  v_note  text;
begin
  -- 1. The caller: the admin or an active contractor.
  if not is_admin() and not is_contractor() then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;

  -- 2. The issue (edit), readable and of the package; the package.
  if p_id is not null then
    select * into v_old from gt_issues x where x.id = p_id;
    if not found or not gt_can_read(v_old.package_id) or v_old.package_id is distinct from p_package then
      raise exception 'Không tìm thấy phiếu xuất';
    end if;
  end if;
  perform 1 from gt_packages pk where pk.id = p_package;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;

  -- 3. Written by this caller; locked; read-only for contractors once done.
  if not gt_is_progress_writer(p_package) then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;
  select * into v_pkg from gt_packages pk where pk.id = p_package for share;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được nhập số liệu';
  end if;

  -- Locks (AM3-12), in 0056's order and never a stored row before the item
  -- lock: the new item (against a paint-system save of its steps), the new
  -- material (the stock, and gt_save_paint_system's AM3-10 check), then the
  -- stored row. The former item and material are not locked: moving an
  -- issue off them only frees stock. The step and the stock below are read
  -- under these locks.
  if p_item is not null then
    perform gt_lock('item', p_item);
  end if;
  if p_material is not null then
    perform gt_lock('material', p_material);
  end if;

  -- 4. The stored issue, locked; the window of its STORED date (CR3-23).
  if p_id is not null then
    select * into v_old from gt_issues x where x.id = p_id for update;
    if not found or v_old.package_id <> p_package then
      raise exception 'Không tìm thấy phiếu xuất';
    end if;
    if not is_admin() and v_old.work_date < gt_today() - v_pkg.edit_window_days then
      if v_pkg.edit_window_days = 0 then
        raise exception 'Chỉ sửa / xoá được phiếu ngày hôm nay';
      end if;
      raise exception 'Chỉ sửa / xoá được phiếu trong % ngày gần nhất', v_pkg.edit_window_days;
    end if;
  end if;

  -- 5. The date; 6. the material; 7. the target: a leaf or the package.
  perform gt_assert_entry_date(v_pkg, p_work_date);
  if p_material is null then
    raise exception 'Chọn vật tư';
  end if;
  select * into v_mat from gt_materials m where m.id = p_material and m.package_id = p_package;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  if not v_mat.active and (p_id is null or v_old.material_id <> p_material) then
    raise exception 'Vật tư «%» đã ngưng dùng', v_mat.name;
  end if;
  if p_item is not null and not exists (
    select 1 from gt_items i where i.id = p_item and i.package_id = p_package and i.mode is not null
  ) then
    raise exception 'Chọn hạng mục lá của gói';
  end if;

  -- 8. The step (GT-STK-3).
  if v_mat.grp = 'paint'
     and exists (select 1 from gt_paint_systems ps where ps.package_id = p_package and ps.paint_id = p_material) then
    if p_item is null then
      raise exception 'Sơn này thuộc hệ sơn, chọn hạng mục';
    end if;
    v_steps := array(
      select ps.step_id from gt_paint_systems ps
      where ps.package_id = p_package and ps.item_id = p_item and ps.paint_id = p_material
      order by ps.step_id);
    if cardinality(v_steps) = 0 then
      raise exception 'Sơn này không thuộc hệ sơn của hạng mục';
    end if;
    if cardinality(v_steps) = 1 then
      if p_step is not null and p_step <> v_steps[1] then
        raise exception 'Lớp không dùng sơn này';
      end if;
      v_step := v_steps[1];
    else
      if p_step is null then
        raise exception 'Chọn lớp sơn';
      end if;
      if not (p_step = any (v_steps)) then
        raise exception 'Lớp không dùng sơn này';
      end if;
      v_step := p_step;
    end if;
  else
    if p_step is not null then
      raise exception 'Chỉ sơn thuộc hệ sơn mới chọn lớp';
    end if;
    v_step := null;
  end if;

  -- 9. Quantity and note.
  if p_qty is null or p_qty <= 0 then
    raise exception 'Số lượng phải lớn hơn 0';
  end if;
  if p_qty <> round(p_qty, 3) then
    raise exception 'Số lượng tối đa 3 chữ số thập phân';
  end if;
  if p_qty > 99999999999.999 then
    raise exception 'Số lượng quá lớn';
  end if;
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if length(v_note) > 1000 then
    raise exception 'Ghi chú tối đa 1000 ký tự';
  end if;

  -- 11. The stock block (GT-STK-5): what the material holds, plus this
  -- issue's own stored quantity when it stays on the same material.
  v_avail := (select coalesce(sum(r.qty), 0) from gt_receipts r where r.material_id = p_material)
             - (select coalesce(sum(x.qty), 0) from gt_issues x where x.material_id = p_material)
             + case when p_id is not null and v_old.material_id = p_material then v_old.qty else 0 end;
  if p_qty > v_avail then
    raise exception 'Xuất vượt tồn: còn % %', gt_fmt_qty(v_avail), v_mat.unit;
  end if;

  -- 12. Write.
  if p_id is null then
    insert into gt_issues (package_id, work_date, item_id, step_id, material_id, qty, note)
    values (p_package, p_work_date, p_item, v_step, p_material, p_qty, coalesce(v_note, ''))
    returning id into v_id;
  else
    update gt_issues x
    set work_date = p_work_date, item_id = p_item, step_id = v_step, material_id = p_material, qty = p_qty,
        note = coalesce(v_note, '')
    where x.id = p_id;
  end if;
  return v_id;
end;
$$;

-- gt_delete_issue(p_id uuid) returns void. Hard delete (audited, CR3-5);
-- the stock only rises.
create or replace function gt_delete_issue(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old gt_issues%rowtype;
  v_pkg gt_packages%rowtype;
begin
  if not is_admin() and not is_contractor() then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;
  select * into v_old from gt_issues x where x.id = p_id;
  if not found or not gt_can_read(v_old.package_id) then
    raise exception 'Không tìm thấy phiếu xuất';
  end if;
  if not gt_is_progress_writer(v_old.package_id) then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;
  select * into v_pkg from gt_packages pk where pk.id = v_old.package_id for share;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được nhập số liệu';
  end if;
  select * into v_old from gt_issues x where x.id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy phiếu xuất';
  end if;
  if not is_admin() and v_old.work_date < gt_today() - v_pkg.edit_window_days then
    if v_pkg.edit_window_days = 0 then
      raise exception 'Chỉ sửa / xoá được phiếu ngày hôm nay';
    end if;
    raise exception 'Chỉ sửa / xoá được phiếu trong % ngày gần nhất', v_pkg.edit_window_days;
  end if;
  delete from gt_issues x where x.id = p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Copy configuration and item delete (contract-p23 §2.6, replaced again)
-- ---------------------------------------------------------------------------

-- gt_copy_config(p_target uuid, p_source uuid) returns int (items copied).
-- GT-PKG-3 (extended): the item tree and the steps, the three settings and
-- the roles, as 0058; then (0060) the materials and the paint systems. A
-- source material whose name the target already has is not copied (the
-- target's is kept as it is and stands in for it); the others come in
-- source order after the target's, without their planned quantity (figures
-- are never copied) and without a code the target already uses; a copied
-- paint takes the target thinner of its source thinner's name. Each source
-- paint system is copied onto the copied step, with the target materials
-- of its paint's and thinner's names (a name the target holds in another
-- group: the system is skipped for a paint, the thinner left to the
-- paint's default). Drawings, zones, plans, plan zones, manpower, receipts,
-- issues and figures are never copied. Both package rows are locked in id
-- order.
create or replace function gt_copy_config(p_target uuid, p_source uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_map   jsonb;
  v_steps jsonb;
  v_mats  jsonb;
  v_kept  uuid[];
  v_had   uuid[];
  v_seq   int;
  v_level int;
  v_n     int;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id in (p_target, p_source) order by pk.id for update;
  if not exists (select 1 from gt_packages pk where pk.id = p_target)
     or not exists (select 1 from gt_packages pk where pk.id = p_source) then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if p_target = p_source then
    raise exception 'Chọn gói nguồn khác gói đang cấu hình';
  end if;
  if exists (select 1 from gt_items i where i.package_id = p_target) then
    raise exception 'Gói đã có hạng mục, chỉ sao chép vào gói chưa có hạng mục';
  end if;
  if not exists (select 1 from gt_items i where i.package_id = p_source) then
    raise exception 'Gói nguồn chưa có hạng mục';
  end if;
  -- New ids up front, so a child names its copied parent.
  select jsonb_object_agg(i.id::text, gen_random_uuid()) into v_map
  from gt_items i where i.package_id = p_source;
  -- Level by level: gt_items_set_level reads the copied parent's level.
  for v_level in 1 .. 4 loop
    insert into gt_items (id, package_id, parent_id, seq, name, weight, mode, drawing_id, area_m2)
    select (v_map ->> i.id::text)::uuid, p_target, (v_map ->> i.parent_id::text)::uuid, i.seq, i.name,
           i.weight, i.mode, null, case when i.mode = 'percent' then i.area_m2 end
    from gt_items i
    where i.package_id = p_source and i.level = v_level
    order by i.parent_id nulls first, i.seq, i.id;
  end loop;
  -- The steps, through their own map.
  select jsonb_object_agg(s.id::text, gen_random_uuid()) into v_steps
  from gt_steps s where s.package_id = p_source;
  insert into gt_steps (id, package_id, item_id, seq, name, weight, color)
  select (v_steps ->> s.id::text)::uuid, p_target, (v_map ->> s.item_id::text)::uuid, s.seq, s.name, s.weight,
         s.color
  from gt_steps s
  where s.package_id = p_source
  order by s.item_id, s.seq;
  -- The settings.
  update gt_packages t
  set hours_per_shift = s.hours_per_shift, warn_pct = s.warn_pct, thinner_norm_pct = s.thinner_norm_pct
  from gt_packages s
  where t.id = p_target and s.id = p_source;
  -- The roles: the target's unused ones go, the source's come in source
  -- order (temporary seq), then the target's are numbered 1..n -- the
  -- copied ones first, the kept ones after in their own order.
  delete from gt_roles r
  where r.package_id = p_target
    and not exists (select 1 from gt_manpower m where m.package_id = p_target and m.role_id = r.id);
  v_kept := array(select r.id from gt_roles r where r.package_id = p_target);
  insert into gt_roles (package_id, name, kind, seq, active)
  select p_target, s.name, s.kind, row_number() over (order by s.seq, s.id), s.active
  from gt_roles s
  where s.package_id = p_source
    and not exists (select 1 from gt_roles t where t.package_id = p_target and lower(t.name) = lower(s.name))
  order by s.seq, s.id;
  update gt_roles r set seq = o.rn
  from (
    select r2.id, row_number() over (order by r2.id = any (v_kept), r2.seq, r2.id) as rn
    from gt_roles r2
    where r2.package_id = p_target
  ) o
  where r.id = o.id and r.seq <> o.rn;
  -- The materials (0060): the source's names the target lacks, after the
  -- target's, plan_qty null; then the default thinners of the copied paints
  -- by name.
  select coalesce(max(m.seq), 0) into v_seq from gt_materials m where m.package_id = p_target;
  v_had := array(select m.id from gt_materials m where m.package_id = p_target);
  insert into gt_materials (package_id, code, name, unit, grp, active, seq)
  select p_target,
         case when s.code is not null and not exists (
                select 1 from gt_materials t where t.package_id = p_target and lower(t.code) = lower(s.code))
              then s.code end,
         s.name, s.unit, s.grp, s.active, v_seq + row_number() over (order by s.seq, s.id)
  from gt_materials s
  where s.package_id = p_source
    and not exists (select 1 from gt_materials t where t.package_id = p_target and lower(t.name) = lower(s.name))
  order by s.seq, s.id;
  update gt_materials t
  set thinner_id = tt.id
  from gt_materials s
  join gt_materials st on st.id = s.thinner_id
  join gt_materials tt on tt.package_id = p_target and lower(tt.name) = lower(st.name) and tt.grp = 'thinner'
  where t.package_id = p_target and not (t.id = any (v_had)) and t.grp = 'paint'
    and s.package_id = p_source and lower(s.name) = lower(t.name);
  select jsonb_object_agg(s.id::text, t.id) into v_mats
  from gt_materials s
  join gt_materials t on t.package_id = p_target and lower(t.name) = lower(s.name)
  where s.package_id = p_source;
  -- The paint systems (0060), onto the copied steps and materials.
  insert into gt_paint_systems (package_id, item_id, step_id, paint_id, thinner_id, ndft_um, vs_pct, lf_pct,
                                coef_pct, thinner_norm_pct)
  select p_target, (v_map ->> ps.item_id::text)::uuid, (v_steps ->> ps.step_id::text)::uuid, tp.id, tt.id,
         ps.ndft_um, ps.vs_pct, ps.lf_pct, ps.coef_pct, ps.thinner_norm_pct
  from gt_paint_systems ps
  join gt_materials tp on tp.id = (v_mats ->> ps.paint_id::text)::uuid and tp.grp = 'paint'
  left join gt_materials tt on tt.id = (v_mats ->> ps.thinner_id::text)::uuid and tt.grp = 'thinner'
  where ps.package_id = p_source
  order by ps.item_id, ps.step_id;
  select count(*) into v_n from gt_items i where i.package_id = p_target;
  return v_n;
end;
$$;

-- gt_delete_item(p_id uuid) returns void. Deletes the item with its
-- subtree and steps (their plans, plan zones and paint systems cascade);
-- its zones become unassigned. Refused when any item of the subtree has
-- progress, manpower or overtime (0058) or (0060) issues (CR3-4: those rows
-- would cascade). The siblings are renumbered 1..n; a parent left without
-- children stays a group (mode null, AM-7). The package row FOR UPDATE
-- keeps a manpower save or an issue (FOR SHARE) out.
create or replace function gt_delete_item(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item gt_items%rowtype;
  v_sub  uuid[];
  v_lock uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_item from gt_items i where i.id = p_id;
  if not found then
    raise exception 'Không tìm thấy hạng mục';
  end if;
  perform 1 from gt_packages pk where pk.id = v_item.package_id for update;
  v_sub := array(
    with recursive t(id) as (
      select p_id
      union all
      select c.id from gt_items c join t on c.parent_id = t.id where c.package_id = v_item.package_id
    )
    select t.id from t);
  for v_lock in
    select x.id from unnest(array_append(v_sub, v_item.parent_id)) as x(id)
    where x.id is not null order by x.id
  loop
    perform gt_lock('item', v_lock);
  end loop;
  if exists (select 1 from unnest(v_sub) as x(id) where gt_item_has_progress(x.id)) then
    raise exception 'Hạng mục đã có tiến độ, không xoá được';
  end if;
  if exists (select 1 from gt_manpower m where m.package_id = v_item.package_id and m.item_id = any (v_sub))
     or exists (select 1 from gt_overtime o where o.package_id = v_item.package_id and o.item_id = any (v_sub)) then
    raise exception 'Hạng mục đã có nhân lực, không xoá được';
  end if;
  if exists (select 1 from gt_issues x where x.package_id = v_item.package_id and x.item_id = any (v_sub)) then
    raise exception 'Hạng mục đã có phiếu xuất vật tư, không xoá được';
  end if;
  delete from gt_items i where i.id = p_id;
  update gt_items i set seq = r.rn
  from (
    select c.id, row_number() over (order by c.seq, c.id) as rn
    from gt_items c
    where c.package_id = v_item.package_id and c.parent_id is not distinct from v_item.parent_id
  ) r
  where i.id = r.id and i.seq <> r.rn;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. gt_items_assert_parent, replaced again (AM3-4)
-- ---------------------------------------------------------------------------
-- 0058's body, plus: no child under a leaf with paint systems or issues (it
-- would become a group). The mode-change rule is 0058's (plan zones only: a
-- leaf keeps its paint systems and issues whatever its mode). Same trigger
-- shape as 0058: BEFORE INSERT OR UPDATE OF mode, no WHEN.
create or replace function gt_items_assert_parent()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if new.mode is distinct from old.mode
       and exists (select 1 from gt_plan_zones pz where pz.item_id = new.id) then
      raise exception 'Hạng mục đã có kế hoạch / nhân lực, không thể thêm hạng mục con hoặc đổi loại';
    end if;
    return new;
  end if;
  if new.parent_id is null then
    return new;
  end if;
  if exists (select 1 from gt_zones z where z.item_id = new.parent_id)
     or exists (select 1 from gt_steps s where s.item_id = new.parent_id)
     or gt_item_has_progress(new.parent_id) then
    raise exception 'Hạng mục đã có zone / bước / tiến độ, không thêm hạng mục con được';
  end if;
  if exists (select 1 from gt_plans pl where pl.item_id = new.parent_id)
     or exists (select 1 from gt_plan_zones pz where pz.item_id = new.parent_id)
     or exists (select 1 from gt_manpower m where m.package_id = new.package_id and m.item_id = new.parent_id)
     or exists (select 1 from gt_overtime o where o.package_id = new.package_id and o.item_id = new.parent_id)
     or exists (select 1 from gt_paint_systems ps where ps.item_id = new.parent_id)
     or exists (select 1 from gt_issues x where x.package_id = new.package_id and x.item_id = new.parent_id) then
    raise exception 'Hạng mục đã có kế hoạch / nhân lực, không thể thêm hạng mục con hoặc đổi loại';
  end if;
  return new;
end;
$$;

revoke all on function gt_items_assert_parent() from public, anon, authenticated;

-- Same name, so the BEFORE triggers of gt_items keep their order
-- (assert_leaf_fields, assert_parent, set_level, stamp). CREATE OR REPLACE
-- rather than drop + create: SHARE ROW EXCLUSIVE on gt_items, not ACCESS
-- EXCLUSIVE, so reads go on during the deploy.
create or replace trigger gt_items_assert_parent
  before insert or update of mode on gt_items
  for each row execute function gt_items_assert_parent();

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
revoke all on function gt_save_material(uuid, uuid, text, text, text, text, uuid, numeric, boolean) from public, anon;
revoke all on function gt_reorder_materials(uuid, uuid[]) from public, anon;
revoke all on function gt_delete_material(uuid) from public, anon;
revoke all on function gt_import_materials(uuid, jsonb) from public, anon;
revoke all on function gt_save_paint_system(uuid, uuid, uuid, numeric, numeric, numeric, numeric, numeric)
  from public, anon;
revoke all on function gt_delete_paint_system(uuid) from public, anon;
revoke all on function gt_save_receipt(uuid, uuid, date, uuid, numeric, text, text) from public, anon;
revoke all on function gt_delete_receipt(uuid) from public, anon;
revoke all on function gt_save_issue(uuid, uuid, date, uuid, uuid, uuid, numeric, text) from public, anon;
revoke all on function gt_delete_issue(uuid) from public, anon;
revoke all on function gt_copy_config(uuid, uuid) from public, anon;
revoke all on function gt_delete_item(uuid) from public, anon;
grant execute on function gt_save_material(uuid, uuid, text, text, text, text, uuid, numeric, boolean) to authenticated;
grant execute on function gt_reorder_materials(uuid, uuid[]) to authenticated;
grant execute on function gt_delete_material(uuid) to authenticated;
grant execute on function gt_import_materials(uuid, jsonb) to authenticated;
grant execute on function gt_save_paint_system(uuid, uuid, uuid, numeric, numeric, numeric, numeric, numeric)
  to authenticated;
grant execute on function gt_delete_paint_system(uuid) to authenticated;
grant execute on function gt_save_receipt(uuid, uuid, date, uuid, numeric, text, text) to authenticated;
grant execute on function gt_delete_receipt(uuid) to authenticated;
grant execute on function gt_save_issue(uuid, uuid, date, uuid, uuid, uuid, numeric, text) to authenticated;
grant execute on function gt_delete_issue(uuid) to authenticated;
grant execute on function gt_copy_config(uuid, uuid) to authenticated;
grant execute on function gt_delete_item(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Prove it
-- ---------------------------------------------------------------------------
-- Shape, then behaviour on probe rows rolled back (GTPRB). Probe accounts:
-- admin / gs (member of the probe project) / viewer / storekeeper /
-- contractor U1 (C1, given K and the done package KD) / U2 (C1, given only
-- K2, whose window is 0 days). The item fixture is inserted as the
-- migration role with the admin's claims; every function call runs as
-- `authenticated` (SET ROLE inside the probe), as the app calls it, and the
-- checks read under RLS as the admin. K starts 20 days ago with the default
-- 3-day window: group G with percent leaves L1 (steps S1, S2, S3) and L2
-- (T1, T2), and a top-level percent leaf LX without steps. KD (done): leaf
-- IKD. KT: a copy target without items.
do $$
declare
  n          int;
  f          text;
  msg        text;
  st         text;
  i          int;
  who        int;
  v_call     text;
  chk        text[];
  checks     text[];
  calls      text[];
  v_ids      uuid[];
  me         name := current_user;
  suffix     text := replace(gen_random_uuid()::text, '-', '');
  today      date := gt_today();
  no_cfg     text := 'Chỉ admin được cấu hình gói thầu';
  no_stk     text := 'Bạn không có quyền nhập vật tư gói thầu này';
  am34       text := 'Hạng mục đã có kế hoạch / nhân lực, không thể thêm hạng mục con hoặc đổi loại';
  neg        text := 'Không thể giảm phiếu nhận: tồn sẽ âm';
  rpcs       text[] := array[
    'public.gt_save_material(uuid, uuid, text, text, text, text, uuid, numeric, boolean)',
    'public.gt_reorder_materials(uuid, uuid[])', 'public.gt_delete_material(uuid)',
    'public.gt_import_materials(uuid, jsonb)',
    'public.gt_save_paint_system(uuid, uuid, uuid, numeric, numeric, numeric, numeric, numeric)',
    'public.gt_delete_paint_system(uuid)',
    'public.gt_save_receipt(uuid, uuid, date, uuid, numeric, text, text)', 'public.gt_delete_receipt(uuid)',
    'public.gt_save_issue(uuid, uuid, date, uuid, uuid, uuid, numeric, text)', 'public.gt_delete_issue(uuid)',
    'public.gt_copy_config(uuid, uuid)', 'public.gt_delete_item(uuid)'];
  fmt_fn     text := 'public.gt_fmt_qty(numeric)';
  -- Probes: 1 admin, 2 gs (member), 3 viewer, 4 storekeeper, 5 U1, 6 U2.
  roles      text[] := array['admin', 'gs', 'viewer', 'storekeeper', 'contractor', 'contractor'];
  ids        uuid[] := '{}';
  uid        uuid;
  admin_id   uuid;
  u1         uuid;
  u2         uuid;
  prj        uuid;
  c1         uuid;
  pk         uuid;
  pkd        uuid;
  pk2        uuid;
  pkt        uuid;
  g          uuid;
  l1         uuid;
  l2         uuid;
  lx         uuid;
  ikd        uuid;
  s1         uuid;
  s2         uuid;
  s3         uuid;
  t1         uuid;
  t2         uuid;
  th1        uuid;
  th2        uuid;
  pa         uuid;
  pb         uuid;
  pc         uuid;
  sv         uuid;
  ot         uuid;
  mo         uuid;
  md         uuid;
  m2         uuid;
  tm         uuid;
  tmp        uuid;
  ps1        uuid;
  r_pa       uuid;
  r_pb       uuid;
  r_pc       uuid;
  r_sv       uuid;
  r_ot       uuid;
  r_old      uuid;
  r_mo       uuid;
  r_k2       uuid;
  r_kd       uuid;
  i_s1       uuid;
  i_pb       uuid;
  i_pc       uuid;
  i_pcl      uuid;
  i_sv       uuid;
  i_ot       uuid;
  i_t1       uuid;
  i_s2       uuid;
  i_old      uuid;
  res        uuid;
  res_j      jsonb;
  -- One import row: format(ir, row, name, unit, grp) as a JSON array.
  ir         text := '[{"row": %s, "name": %s, "unit": %s, "grp": %s}]';
begin
  -- Shape: ten new client functions and the two replaced ones, pinned
  -- volatile security definer, anon no, authenticated yes; gt_fmt_qty
  -- internal and printing as vt_fmt_qty.
  foreach f in array rpcs loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(f) and prosecdef and provolatile = 'v'
      and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0060: % is not a pinned volatile security definer function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0060: % has the wrong grants', f;
    end if;
  end loop;
  select count(*) into n from pg_proc
  where oid = to_regprocedure(fmt_fn) and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 1 then
    raise exception '0060: gt_fmt_qty is missing, unpinned or security definer';
  end if;
  if has_function_privilege('anon', fmt_fn, 'execute') or has_function_privilege('authenticated', fmt_fn, 'execute') then
    raise exception '0060: anon or authenticated can execute gt_fmt_qty';
  end if;
  if gt_fmt_qty(1234.5) <> '1.234,5' or gt_fmt_qty(32) <> '32' or gt_fmt_qty(2.125) <> '2,125'
     or gt_fmt_qty(1540) <> '1.540' or gt_fmt_qty(0) <> '0' or gt_fmt_qty(10.000) <> '10'
     or gt_fmt_qty(-0.5) <> '-0,5' or gt_fmt_qty(null) is not null then
    raise exception '0060: gt_fmt_qty does not print as vt_fmt_qty';
  end if;
  -- Every gt_ function pinned and one overload each (gt_copy_config and
  -- gt_delete_item keep their 0055 signatures); the definer set is the
  -- thirty-five of 0054-0058 and these ten.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0060: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) o;
  if n <> 0 then
    raise exception '0060: % gt_ function name(s) have more than one overload', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%' and prosecdef;
  if n <> 45 then
    raise exception '0060: % gt_ security definer functions, expected 45', n;
  end if;
  -- AM3-4: gt_items_assert_parent a pinned invoker no client role executes,
  -- its trigger enabled, BEFORE ROW INSERT OR UPDATE OF mode, without WHEN.
  if not exists (
    select 1 from pg_proc
    where oid = to_regprocedure('public.gt_items_assert_parent()') and not prosecdef
      and proconfig @> array['search_path=public, pg_temp']
  ) or has_function_privilege('anon', 'public.gt_items_assert_parent()', 'execute')
     or has_function_privilege('authenticated', 'public.gt_items_assert_parent()', 'execute') then
    raise exception '0060: gt_items_assert_parent is not a pinned invoker revoked from the client roles';
  end if;
  if not exists (
    select 1 from pg_trigger t
    where t.tgrelid = 'public.gt_items'::regclass and t.tgname = 'gt_items_assert_parent' and not t.tgisinternal
      and t.tgenabled = 'O' and t.tgqual is null
      and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16
      and (t.tgtype & 8) = 0
      and t.tgattr::text = (select a.attnum::text from pg_attribute a
                            where a.attrelid = 'public.gt_items'::regclass and a.attname = 'mode')
  ) then
    raise exception '0060: trigger gt_items_assert_parent is not BEFORE ROW INSERT OR UPDATE OF mode';
  end if;

  begin
    -- Probe accounts.
    for i in 1 .. 6 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0060_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0060_probe_' || i || '_' || suffix, '0060 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    u1 := ids[5];
    u2 := ids[6];

    -- The item fixture, written as the admin.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    insert into projects (name, code) values ('0060 probe', '__0060_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, ids[2]);
    insert into gt_contractors (name) values ('0060 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1), (u2, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0060_K_' || suffix, '0060 probe K', today - 20, today + 30)
    returning id into pk;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date, status)
    values (prj, c1, '__0060_KD_' || suffix, '0060 probe KD', today - 20, today, 'done')
    returning id into pkd;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date, edit_window_days)
    values (prj, c1, '__0060_K2_' || suffix, '0060 probe K2', today - 20, today + 30, 0)
    returning id into pk2;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0060_KT_' || suffix, '0060 probe KT', today, today + 30)
    returning id into pkt;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1), (pkd, u1), (pk2, u2);
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, null, 1, 'G', 0.5)
      returning id into g;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, g, 1, 'L1', 0.5, 'percent', 100) returning id into l1;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, g, 2, 'L2', 0.5, 'percent', 50) returning id into l2;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 2, 'LX', 0.5, 'percent', 10) returning id into lx;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pkd, null, 1, 'IKD', 1, 'percent', 10) returning id into ikd;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l1, 1, 'S1', 0.4, '#1F77B4') returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l1, 2, 'S2', 0.3, '#FF7F0E') returning id into s2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l1, 3, 'S3', 0.3, '#2CA02C') returning id into s3;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l2, 1, 'T1', 0.5, '#1F77B4') returning id into t1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l2, 2, 'T2', 0.5, '#FF7F0E') returning id into t2;
    perform set_config('role', 'authenticated', true);

    -- Materials (GT-MAT-1): appended in order, trimmed; a paint with its
    -- default thinner; an update keeps the seq.
    th1 := gt_save_material(null, pk, null, ' Thinner A ', 'Lít', 'thinner', null, null, null);
    th2 := gt_save_material(null, pk, 'TB', 'Thinner B', 'Lít', 'thinner', null, 50, true);
    pa := gt_save_material(null, pk, 'SA', 'Sơn A', 'Lít', 'paint', th1, 120.5, true);
    pb := gt_save_material(null, pk, 'SB', 'Sơn B', 'Lít', 'paint', null, null, true);
    pc := gt_save_material(null, pk, 'SC', 'Sơn C', 'Lít', 'paint', null, null, true);
    sv := gt_save_material(null, pk, null, 'Dung môi', 'Lít', 'solvent', null, null, true);
    ot := gt_save_material(null, pk, null, 'Giẻ lau', 'Kg', 'other', null, 30, true);
    mo := gt_save_material(null, pk, null, 'Vật tư cũ', 'Cái', 'other', null, null, true);
    md := gt_save_material(null, pkd, null, 'Vật tư KD', 'Lít', 'other', null, null, true);
    m2 := gt_save_material(null, pk2, null, 'Vật tư K2', 'Lít', 'other', null, null, true);
    if (select string_agg(m.name || ':' || coalesce(m.code, '-') || ':' || m.unit || ':' || m.grp || ':'
                          || coalesce(t.name, '-') || ':' || coalesce(m.plan_qty::text, '-') || ':' || m.active
                          || ':' || m.seq, ',' order by m.seq)
        from gt_materials m left join gt_materials t on t.id = m.thinner_id
        where m.package_id = pk)
       is distinct from 'Thinner A:-:Lít:thinner:-:-:true:1,Thinner B:TB:Lít:thinner:-:50.000:true:2,'
                        || 'Sơn A:SA:Lít:paint:Thinner A:120.500:true:3,Sơn B:SB:Lít:paint:-:-:true:4,'
                        || 'Sơn C:SC:Lít:paint:-:-:true:5,Dung môi:-:Lít:solvent:-:-:true:6,'
                        || 'Giẻ lau:-:Kg:other:-:30.000:true:7,Vật tư cũ:-:Cái:other:-:-:true:8'
       or not exists (select 1 from gt_materials where id = pa and created_by = admin_id) then
      raise exception '0060: gt_save_material did not create the eight materials of K';
    end if;
    res := gt_save_material(sv, pk, ' DM ', 'Dung môi', 'Lít', 'solvent', null, 2.125, null);
    if res is distinct from sv
       or not exists (select 1 from gt_materials where id = sv and code = 'DM' and plan_qty = 2.125 and active
                        and seq = 6) then
      raise exception '0060: gt_save_material did not update Dung môi';
    end if;

    -- Paint systems (GT-PS-1): PA on S1, S2 (thinner B) and T1, PB on S3;
    -- S1 re-saved (same row); numbers rounded, coef default 100.
    ps1 := gt_save_paint_system(s1, pa, null, 75, 65, 30, null, null);
    perform gt_save_paint_system(s2, pa, th2, 80.004, 60, 25, 110, 12);
    perform gt_save_paint_system(s3, pb, null, 50, 50, 20, 100, null);
    perform gt_save_paint_system(t1, pa, null, 75, 65, 30, 100, null);
    res := gt_save_paint_system(s1, pa, null, 70, 65, 30, null, null);
    if res is distinct from ps1
       or (select string_agg(s.name || ':' || p.name || ':' || coalesce(t.name, '-') || ':' || ps.ndft_um || ':'
                             || ps.vs_pct || ':' || ps.lf_pct || ':' || ps.coef_pct || ':'
                             || coalesce(ps.thinner_norm_pct::text, '-') || ':' || it.name, ',' order by s.name)
           from gt_paint_systems ps
           join gt_steps s on s.id = ps.step_id
           join gt_items it on it.id = ps.item_id
           join gt_materials p on p.id = ps.paint_id
           left join gt_materials t on t.id = ps.thinner_id
           where ps.package_id = pk)
          is distinct from 'S1:Sơn A:-:70.00:65.00:30.00:100.00:-:L1,S2:Sơn A:Thinner B:80.00:60.00:25.00:110.00:12.00:L1,'
                           || 'S3:Sơn B:-:50.00:50.00:20.00:100.00:-:L1,T1:Sơn A:-:75.00:65.00:30.00:100.00:-:L2' then
      raise exception '0060: gt_save_paint_system did not write the four paint systems of K';
    end if;

    -- Receipts (GT-STK-1): U1 within the window, the admin outside it and on
    -- the done package; then Vật tư cũ is made inactive.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    r_pa := gt_save_receipt(null, pk, today, pa, 16, ' PN-01 ', ' nhận sơn ');
    r_pb := gt_save_receipt(null, pk, today - 1, pb, 20, null, null);
    r_pc := gt_save_receipt(null, pk, today - 3, pc, 5, null, '');
    r_sv := gt_save_receipt(null, pk, today, sv, 3, null, null);
    r_ot := gt_save_receipt(null, pk, today, ot, 2.75, null, null);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    r_old := gt_save_receipt(null, pk, today - 10, pc, 1, null, null);
    r_mo := gt_save_receipt(null, pk, today, mo, 1, null, null);
    r_k2 := gt_save_receipt(null, pk2, today - 1, m2, 5, null, null);
    r_kd := gt_save_receipt(null, pkd, today, md, 5, null, null);
    perform gt_save_material(mo, pk, null, 'Vật tư cũ', 'Cái', 'other', null, null, false);
    if not exists (select 1 from gt_receipts
                   where id = r_pa and package_id = pk and work_date = today and material_id = pa and qty = 16
                     and slip_no = 'PN-01' and note = 'nhận sơn' and created_by = u1)
       or not exists (select 1 from gt_receipts where id = r_pc and slip_no is null and note = '')
       or not exists (select 1 from gt_receipts where id = r_kd and package_id = pkd and created_by = admin_id)
       or not exists (select 1 from gt_materials where id = mo and not active) then
      raise exception '0060: the receipts of the fixture are wrong';
    end if;

    -- Issues (GT-STK-2/3): U1; the step of a system paint resolved (one
    -- step: S3 for PB on L1, T1 for PA on L2) or chosen (PA on L1); a
    -- non-system paint, a solvent and an «other» with no step, to a leaf or
    -- «Chung cả gói»; the admin outside the window.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    i_s1 := gt_save_issue(null, pk, today, l1, s1, pa, 4, null);
    i_pb := gt_save_issue(null, pk, today, l1, null, pb, 5, null);
    i_pc := gt_save_issue(null, pk, today, null, null, pc, 1, null);
    i_pcl := gt_save_issue(null, pk, today, l1, null, pc, 1, null);
    i_sv := gt_save_issue(null, pk, today, null, null, sv, 1, ' chung ');
    i_ot := gt_save_issue(null, pk, today, lx, null, ot, 0.25, null);
    i_t1 := gt_save_issue(null, pk, today - 1, l2, null, pa, 1, null);
    i_s2 := gt_save_issue(null, pk, today, l1, s2, pa, 1, null);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    i_old := gt_save_issue(null, pk, today - 10, null, null, ot, 0.25, null);
    if not exists (select 1 from gt_issues where id = i_s1 and item_id = l1 and step_id = s1 and created_by = u1)
       or not exists (select 1 from gt_issues where id = i_pb and item_id = l1 and step_id = s3 and qty = 5)
       or not exists (select 1 from gt_issues where id = i_pc and item_id is null and step_id is null)
       or not exists (select 1 from gt_issues where id = i_pcl and item_id = l1 and step_id is null)
       or not exists (select 1 from gt_issues where id = i_sv and item_id is null and note = 'chung')
       or not exists (select 1 from gt_issues where id = i_ot and item_id = lx and step_id is null and qty = 0.25)
       or not exists (select 1 from gt_issues where id = i_t1 and item_id = l2 and step_id = t1 and work_date = today - 1)
       or not exists (select 1 from gt_issues where id = i_s2 and step_id = s2)
       or not exists (select 1 from gt_issues where id = i_old and work_date = today - 10 and created_by = admin_id) then
      raise exception '0060: the issues of the fixture are wrong';
    end if;
    if (select string_agg(m.name || ':' || s.received || ':' || s.issued, ',' order by m.seq)
        from gt_stock s join gt_materials m on m.id = s.material_id where s.package_id = pk)
       is distinct from 'Thinner A:0.000:0.000,Thinner B:0.000:0.000,Sơn A:16.000:6.000,Sơn B:20.000:5.000,'
                        || 'Sơn C:6.000:2.000,Dung môi:3.000:1.000,Giẻ lau:2.750:0.500,Vật tư cũ:1.000:0.000' then
      raise exception '0060: gt_stock of K is wrong after the fixture';
    end if;

    -- Edits that stay within the rules: U1 takes PA's whole stock with an
    -- edit (10 + its own 4) and gives it back; lowers a receipt to what is
    -- left; edits the receipt of an inactive material keeping it. The admin
    -- edits a receipt outside the window; U2 writes K2 today.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    res := gt_save_issue(i_s1, pk, today, l1, s1, pa, 14, null);
    if res is distinct from i_s1 or (select issued from gt_stock where material_id = pa) <> 16 then
      raise exception '0060: U1 could not issue the whole stock of PA through an edit';
    end if;
    perform gt_save_issue(i_s1, pk, today, l1, s1, pa, 4, null);
    -- AM3-12: an edit moving an issue to another item and material, and
    -- back (the former item and material are not locked).
    perform gt_save_issue(i_pcl, pk, today, lx, null, ot, 1, null);
    if not exists (select 1 from gt_issues where id = i_pcl and item_id = lx and step_id is null and material_id = ot
                     and qty = 1) then
      raise exception '0060: U1 could not move an issue to another item and material';
    end if;
    perform gt_save_issue(i_pcl, pk, today, l1, null, pc, 1, null);
    perform gt_save_receipt(r_pc, pk, today - 3, pc, 4, null, null);
    perform gt_save_receipt(r_mo, pk, today, mo, 2, null, null);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    perform gt_save_receipt(r_old, pk, today - 11, pc, 2, null, null);
    perform set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u2::text, true);
    perform gt_save_receipt(null, pk2, today, m2, 1, null, null);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if not exists (select 1 from gt_receipts where id = r_pc and qty = 4 and updated_by = u1)
       or not exists (select 1 from gt_receipts where id = r_mo and qty = 2 and updated_by = u1)
       or not exists (select 1 from gt_receipts where id = r_old and qty = 2 and work_date = today - 11)
       or (select count(*) from gt_receipts where package_id = pk2) <> 2
       or (select string_agg(m.name || ':' || s.received || ':' || s.issued, ',' order by m.seq)
           from gt_stock s join gt_materials m on m.id = s.material_id where s.package_id = pk)
          is distinct from 'Thinner A:0.000:0.000,Thinner B:0.000:0.000,Sơn A:16.000:6.000,Sơn B:20.000:5.000,'
                           || 'Sơn C:6.000:2.000,Dung môi:3.000:1.000,Giẻ lau:2.750:0.500,Vật tư cũ:2.000:0.000' then
      raise exception '0060: the allowed edits left the wrong receipts or stock';
    end if;

    -- Refusals: {caller, call, sqlstate, message}. Stock of K now: PA 10,
    -- PB 15, PC 4, Dung môi 2, Giẻ lau 2,25 (Kg), Vật tư cũ 2 (inactive).
    checks := array[
      -- Materials.
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, null, true)',
                   gen_random_uuid(), 'X', 'Kg', 'other'), 'P0001', 'Không tìm thấy gói thầu'],
      ['1', format('select gt_save_material(%L, %L, null, %L, %L, %L, null, null, true)',
                   gen_random_uuid(), pk, 'X', 'Kg', 'other'), 'P0001', 'Không tìm thấy vật tư'],
      ['1', format('select gt_save_material(%L, %L, null, %L, %L, %L, null, null, true)',
                   m2, pk, 'X', 'Kg', 'other'), 'P0001', 'Không tìm thấy vật tư'],
      ['1', format('select gt_save_material(null, %L, %L, %L, %L, %L, null, null, true)',
                   pk, repeat('x', 51), 'X', 'Kg', 'other'), 'P0001', 'Mã vật tư tối đa 50 ký tự'],
      ['1', format('select gt_save_material(null, %L, %L, %L, %L, %L, null, null, true)',
                   pk, ' sa ', 'X', 'Kg', 'other'), 'P0001', 'Mã vật tư «sa» đã có'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, null, true)',
                   pk, '  ', 'Kg', 'other'), 'P0001', 'Nhập tên vật tư'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, null, true)',
                   pk, repeat('x', 201), 'Kg', 'other'), 'P0001', 'Tên vật tư tối đa 200 ký tự'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, null, true)',
                   pk, ' sơn a ', 'Kg', 'other'), 'P0001', 'Vật tư «sơn a» đã có'],
      ['1', format('select gt_save_material(null, %L, null, %L, null, %L, null, null, true)',
                   pk, 'X', 'other'), 'P0001', 'Nhập đơn vị tính'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, null, true)',
                   pk, 'X', repeat('x', 21), 'other'), 'P0001', 'Đơn vị tính tối đa 20 ký tự'],
      ['1', format('select gt_save_material(%L, %L, %L, %L, %L, %L, %L, null, true)',
                   pa, pk, 'SA', 'Sơn A', 'Kg', 'paint', th1), 'P0001',
       'Vật tư đã có phiếu nhận / xuất, không đổi đơn vị tính được'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, null, true)',
                   pk, 'X', 'Kg', 'rag'), 'P0001', 'Nhóm vật tư không hợp lệ'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, null, null, null, true)',
                   pk, 'X', 'Kg'), 'P0001', 'Nhóm vật tư không hợp lệ'],
      ['1', format('select gt_save_material(%L, %L, %L, %L, %L, %L, null, null, true)',
                   pb, pk, 'SB', 'Sơn B', 'Lít', 'other'), 'P0001', 'Vật tư đang dùng trong hệ sơn, không đổi nhóm được'],
      ['1', format('select gt_save_material(%L, %L, %L, %L, %L, %L, null, null, true)',
                   th2, pk, 'TB', 'Thinner B', 'Lít', 'other'), 'P0001',
       'Vật tư đang dùng trong hệ sơn, không đổi nhóm được'],
      ['1', format('select gt_save_material(%L, %L, null, %L, %L, %L, null, null, true)',
                   th1, pk, 'Thinner A', 'Lít', 'other'), 'P0001',
       'Vật tư đang là thinner của vật tư khác, không đổi nhóm được'],
      ['1', format('select gt_save_material(%L, %L, %L, %L, %L, %L, %L, null, true)',
                   sv, pk, 'DM', 'Dung môi', 'Lít', 'solvent', th1), 'P0001', 'Chỉ sơn mới có thinner đi kèm'],
      ['1', format('select gt_save_material(%L, %L, %L, %L, %L, %L, %L, null, true)',
                   pc, pk, 'SC', 'Sơn C', 'Lít', 'paint', pb), 'P0001', 'Thinner không hợp lệ'],
      ['1', format('select gt_save_material(%L, %L, %L, %L, %L, %L, %L, null, true)',
                   pc, pk, 'SC', 'Sơn C', 'Lít', 'paint', gen_random_uuid()), 'P0001', 'Thinner không hợp lệ'],
      ['1', format('select gt_save_material(%L, %L, %L, %L, %L, %L, %L, null, true)',
                   pc, pk, 'SC', 'Sơn C', 'Lít', 'paint', pc), 'P0001', 'Thinner không hợp lệ'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, -0.001, true)',
                   pk, 'X', 'Kg', 'other'), 'P0001', 'Kế hoạch không hợp lệ'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, 1.2345, true)',
                   pk, 'X', 'Kg', 'other'), 'P0001', 'Kế hoạch không hợp lệ'],
      ['1', format('select gt_save_material(null, %L, null, %L, %L, %L, null, 100000000000, true)',
                   pk, 'X', 'Kg', 'other'), 'P0001', 'Kế hoạch không hợp lệ'],
      ['1', format('select gt_reorder_materials(%L, %L::uuid[])', gen_random_uuid(), '{}'), 'P0001',
       'Không tìm thấy gói thầu'],
      ['1', format('select gt_reorder_materials(%L, %L::uuid[])', pk, array[pa]), 'P0001',
       'Danh sách vật tư đã thay đổi, tải lại rồi thử lại'],
      ['1', format('select gt_reorder_materials(%L, %L::uuid[])', pk, array[th1, th1, pa, pb, pc, sv, ot, mo]),
       'P0001', 'Danh sách vật tư đã thay đổi, tải lại rồi thử lại'],
      ['1', format('select gt_delete_material(%L)', gen_random_uuid()), 'P0001', 'Không tìm thấy vật tư'],
      ['1', format('select gt_delete_material(%L)', pa), 'P0001',
       'Vật tư đã có phiếu nhận / xuất, không xoá được; chuyển sang Ngưng dùng'],
      ['1', format('select gt_delete_material(%L)', th2), 'P0001', 'Vật tư đang dùng trong hệ sơn, không xoá được'],
      -- Paint systems.
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, null)', gen_random_uuid(), pa),
       'P0001', 'Không tìm thấy bước'],
      ['1', format('select gt_save_paint_system(%L, null, null, 75, 65, 30, null, null)', t2), 'P0001', 'Chọn sơn'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, null)', t2, th1), 'P0001',
       'Sơn không hợp lệ'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, null)', t2, md), 'P0001',
       'Sơn không hợp lệ'],
      ['1', format('select gt_save_paint_system(%L, %L, %L, 75, 65, 30, null, null)', t2, pa, pb), 'P0001',
       'Thinner không hợp lệ'],
      ['1', format('select gt_save_paint_system(%L, %L, null, null, 65, 30, null, null)', t2, pa), 'P0001',
       'NDFT phải lớn hơn 0 và không quá 10000'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 0.004, 65, 30, null, null)', t2, pa), 'P0001',
       'NDFT phải lớn hơn 0 và không quá 10000'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 10000.01, 65, 30, null, null)', t2, pa), 'P0001',
       'NDFT phải lớn hơn 0 và không quá 10000'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 0, 30, null, null)', t2, pa), 'P0001',
       'VS phải lớn hơn 0% và không quá 100%'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 100.01, 30, null, null)', t2, pa), 'P0001',
       'VS phải lớn hơn 0% và không quá 100%'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, -0.01, null, null)', t2, pa), 'P0001',
       'Hệ số hao hụt phải từ 0% đến dưới 100%'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 100, null, null)', t2, pa), 'P0001',
       'Hệ số hao hụt phải từ 0% đến dưới 100%'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, null, null, null)', t2, pa), 'P0001',
       'Hệ số hao hụt phải từ 0% đến dưới 100%'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, 0, null)', t2, pa), 'P0001',
       'Hệ số phải lớn hơn 0% và không quá 1000%'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, 1000.01, null)', t2, pa), 'P0001',
       'Hệ số phải lớn hơn 0% và không quá 1000%'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, 100.01)', t2, pa), 'P0001',
       'Định mức thinner phải từ 0 đến 100'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, -0.01)', t2, pa), 'P0001',
       'Định mức thinner phải từ 0 đến 100'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, null)', s1, pb), 'P0001',
       'Lớp này đã có phiếu xuất sơn «Sơn A», không đổi sơn được'],
      ['1', format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, null)', t2, pc), 'P0001',
       'Sơn này đã có phiếu xuất không theo lớp, sửa các phiếu đó trước khi đưa vào hệ sơn'],
      ['1', format('select gt_delete_paint_system(%L)', t2), 'P0001', 'Bước chưa có hệ sơn'],
      ['1', format('select gt_delete_paint_system(%L)', s1), 'P0001',
       'Lớp này đã có phiếu xuất sơn, không xoá hệ sơn được'],
      -- Import (CR3-15): payload, then «Dòng N: » per row in the §2.7
      -- order (AM3-6).
      ['1', format('select gt_import_materials(%L, %L::jsonb)', gen_random_uuid(), '[]'), 'P0001',
       'Không tìm thấy gói thầu'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, '{}'), 'P0001', 'Dữ liệu không hợp lệ (rows)'],
      ['1', format('select gt_import_materials(%L, null)', pk), 'P0001', 'Dữ liệu không hợp lệ (rows)'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, '[1]'), 'P0001', 'Dữ liệu không hợp lệ (rows)'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   (select jsonb_agg(jsonb_build_object('row', x, 'name', 'N' || x, 'unit', 'Kg', 'grp', 'other'))
                    from generate_series(1, 2001) as x)), 'P0001', 'Tối đa 2000 vật tư một lần'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, '[{"name": "Y", "unit": "Kg", "grp": "other"}]'),
       'P0001', 'Dữ liệu không hợp lệ (row)'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, format(ir, 2, '" "', '"Kg"', '"other"')), 'P0001',
       'Dòng 2: Thiếu tên vật tư'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'X', 'unit', 'Kg', 'grp', 'other'),
                                     jsonb_build_object('row', 3, 'name', 'X', 'unit', 'Kg', 'grp', 'other'))),
       'P0001', 'Dòng 3: Tên vật tư «X» bị trùng trong file'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, format(ir, 2, '"Y"', 'null', '"other"')), 'P0001',
       'Dòng 2: Thiếu đơn vị tính'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, format(ir, 2, '"Y"', '"Kg"', '"Sơn"')), 'P0001',
       'Dòng 2: Nhóm phải là Sơn, Thinner, Dung môi hoặc Khác'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'code', repeat('x', 51), 'name', 'Y', 'unit', 'Kg',
                                                        'grp', 'other'))),
       'P0001', 'Dòng 2: Mã vật tư tối đa 50 ký tự'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'code', 'sa', 'name', 'Y', 'unit', 'Kg',
                                                        'grp', 'other'))),
       'P0001', 'Dòng 2: Mã vật tư «sa» đã có'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'code', 'NEW', 'name', 'Y', 'unit', 'Kg', 'grp', 'other'),
                                     jsonb_build_object('row', 3, 'code', 'new', 'name', 'Z', 'unit', 'Kg', 'grp', 'other'))),
       'P0001', 'Dòng 3: Mã vật tư «new» đã có'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   format(ir, 2, to_jsonb(repeat('x', 201)), '"Kg"', '"other"')), 'P0001',
       'Dòng 2: Tên vật tư tối đa 200 ký tự'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   format(ir, 2, '"Y"', to_jsonb(repeat('x', 21)), '"other"')), 'P0001',
       'Dòng 2: Đơn vị tính tối đa 20 ký tự'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, format(ir, 2, '" sơn a "', '"Kg"', '"paint"')),
       'P0001', 'Dòng 2: Vật tư đã có phiếu nhận / xuất, không đổi đơn vị tính được'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, format(ir, 2, '"Sơn B"', '"Lít"', '"other"')),
       'P0001', 'Dòng 2: Vật tư đang dùng trong hệ sơn, không đổi nhóm được'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk, format(ir, 2, '"Thinner A"', '"Lít"', '"other"')),
       'P0001', 'Dòng 2: Vật tư đang là thinner của vật tư khác, không đổi nhóm được'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Y', 'unit', 'Kg', 'grp', 'other',
                                                        'plan_qty', -1))),
       'P0001', 'Dòng 2: Kế hoạch không hợp lệ'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Y', 'unit', 'Kg', 'grp', 'other',
                                                        'plan_qty', '12'))),
       'P0001', 'Dòng 2: Kế hoạch không hợp lệ'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Y', 'unit', 'Kg', 'grp', 'other',
                                                        'plan_qty', 1.2345))),
       'P0001', 'Dòng 2: Kế hoạch không hợp lệ'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Y', 'unit', 'Kg', 'grp', 'other',
                                                        'thinner', 'Thinner A'))),
       'P0001', 'Dòng 2: Chỉ sơn mới có thinner đi kèm'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Y', 'unit', 'Lít', 'grp', 'paint',
                                                        'thinner', 'Thinner Z'))),
       'P0001', 'Dòng 2: Thinner «Thinner Z» không có trong danh sách thinner'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Y', 'unit', 'Lít', 'grp', 'paint',
                                                        'thinner', 'Thinner B'),
                                     jsonb_build_object('row', 3, 'name', 'Thinner B', 'unit', 'Lít', 'grp', 'other'))),
       'P0001', 'Dòng 2: Thinner «Thinner B» không có trong danh sách thinner'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Y', 'unit', 'Lít', 'grp', 'paint',
                                                        'thinner', 'Sơn C'))),
       'P0001', 'Dòng 2: Thinner «Sơn C» không có trong danh sách thinner'],
      ['1', format('select gt_import_materials(%L, %L::jsonb)', pk,
                   jsonb_build_array(jsonb_build_object('row', 2, 'name', 'Mới 1', 'unit', 'Kg', 'grp', 'other'),
                                     jsonb_build_object('row', 3, 'unit', 'Kg', 'grp', 'other'))),
       'P0001', 'Dòng 3: Thiếu tên vật tư'],
      -- Receipts: lookup, package, done, dates and windows (CR3-23).
      ['5', format('select gt_save_receipt(%L, %L, %L, %L, 1, null, null)', gen_random_uuid(), pk, today, pa),
       'P0001', 'Không tìm thấy phiếu nhận'],
      ['1', format('select gt_save_receipt(%L, %L, %L, %L, 1, null, null)', r_pa, pk2, today, m2),
       'P0001', 'Không tìm thấy phiếu nhận'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', gen_random_uuid(), today, pa),
       'P0001', 'Không tìm thấy gói thầu'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pkd, today, md),
       'P0001', 'Gói đã hoàn thành, chỉ admin được nhập số liệu'],
      ['5', format('select gt_save_receipt(null, %L, null, %L, 1, null, null)', pk, pa), 'P0001', 'Chọn ngày'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk, today + 1, pa),
       'P0001', 'Ngày không được sau hôm nay'],
      ['1', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk, today - 21, pa),
       'P0001', 'Ngày không được trước ngày bắt đầu gói (' || to_char(today - 20, 'DD/MM/YYYY') || ')'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk, today - 4, pa),
       'P0001', 'Chỉ được nhập trong 3 ngày gần nhất'],
      ['5', format('select gt_save_receipt(%L, %L, %L, %L, 1, null, null)', r_old, pk, today, pc),
       'P0001', 'Chỉ sửa / xoá được phiếu trong 3 ngày gần nhất'],
      ['5', format('select gt_save_receipt(%L, %L, %L, %L, 4, null, null)', r_pc, pk, today - 4, pc),
       'P0001', 'Chỉ được nhập trong 3 ngày gần nhất'],
      ['6', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk2, today - 1, m2),
       'P0001', 'Chỉ được nhập số liệu ngày hôm nay'],
      ['6', format('select gt_save_receipt(%L, %L, %L, %L, 5, null, null)', r_k2, pk2, today, m2),
       'P0001', 'Chỉ sửa / xoá được phiếu ngày hôm nay'],
      -- Receipts: material, quantity, slip, note.
      ['5', format('select gt_save_receipt(null, %L, %L, null, 1, null, null)', pk, today), 'P0001', 'Chọn vật tư'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk, today, m2),
       'P0001', 'Không tìm thấy vật tư'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk, today, mo),
       'P0001', 'Vật tư «Vật tư cũ» đã ngưng dùng'],
      ['5', format('select gt_save_receipt(%L, %L, %L, %L, 1, null, null)', r_pc, pk, today, mo),
       'P0001', 'Vật tư «Vật tư cũ» đã ngưng dùng'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, null, null, null)', pk, today, pa),
       'P0001', 'Số lượng phải lớn hơn 0'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 0, null, null)', pk, today, pa),
       'P0001', 'Số lượng phải lớn hơn 0'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1.2345, null, null)', pk, today, pa),
       'P0001', 'Số lượng tối đa 3 chữ số thập phân'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 100000000000, null, null)', pk, today, pa),
       'P0001', 'Số lượng quá lớn'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, %L, null)', pk, today, pa, repeat('x', 51)),
       'P0001', 'Số phiếu tối đa 50 ký tự'],
      ['5', format('select gt_save_receipt(null, %L, %L, %L, 1, null, %L)', pk, today, pa, repeat('x', 1001)),
       'P0001', 'Ghi chú tối đa 1000 ký tự'],
      -- Receipts: the stock block (GT-STK-5) -- lowered, moved, deleted.
      ['5', format('select gt_save_receipt(%L, %L, %L, %L, 5.999, null, null)', r_pa, pk, today, pa), 'P0001', neg],
      ['5', format('select gt_save_receipt(%L, %L, %L, %L, 16, null, null)', r_pa, pk, today, pc), 'P0001', neg],
      ['5', format('select gt_delete_receipt(%L)', r_pb), 'P0001', neg],
      ['5', format('select gt_delete_receipt(%L)', gen_random_uuid()), 'P0001', 'Không tìm thấy phiếu nhận'],
      ['5', format('select gt_delete_receipt(%L)', r_old), 'P0001', 'Chỉ sửa / xoá được phiếu trong 3 ngày gần nhất'],
      ['5', format('select gt_delete_receipt(%L)', r_kd), 'P0001', 'Gói đã hoàn thành, chỉ admin được nhập số liệu'],
      ['6', format('select gt_delete_receipt(%L)', r_sv), 'P0001', 'Không tìm thấy phiếu nhận'],
      ['6', format('select gt_save_receipt(%L, %L, %L, %L, 3, null, null)', r_sv, pk, today, sv),
       'P0001', 'Không tìm thấy phiếu nhận'],
      -- Issues: lookup, done, window, target.
      ['5', format('select gt_save_issue(%L, %L, %L, %L, %L, %L, 1, null)', gen_random_uuid(), pk, today, l1, s1, pa),
       'P0001', 'Không tìm thấy phiếu xuất'],
      ['5', format('select gt_save_issue(null, %L, %L, null, null, %L, 1, null)', pkd, today, md),
       'P0001', 'Gói đã hoàn thành, chỉ admin được nhập số liệu'],
      ['5', format('select gt_save_issue(%L, %L, %L, null, null, %L, 0.25, null)', i_old, pk, today, ot),
       'P0001', 'Chỉ sửa / xoá được phiếu trong 3 ngày gần nhất'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, null, %L, 1, null)', pk, today, g, sv),
       'P0001', 'Chọn hạng mục lá của gói'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, null, %L, 1, null)', pk, today, ikd, sv),
       'P0001', 'Chọn hạng mục lá của gói'],
      ['5', format('select gt_save_issue(null, %L, %L, null, null, %L, 1, null)', pk, today, mo),
       'P0001', 'Vật tư «Vật tư cũ» đã ngưng dùng'],
      -- Issues: the step (GT-STK-3).
      ['5', format('select gt_save_issue(null, %L, %L, null, null, %L, 1, null)', pk, today, pa),
       'P0001', 'Sơn này thuộc hệ sơn, chọn hạng mục'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, null, %L, 1, null)', pk, today, l2, pb),
       'P0001', 'Sơn này không thuộc hệ sơn của hạng mục'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, null, %L, 1, null)', pk, today, lx, pa),
       'P0001', 'Sơn này không thuộc hệ sơn của hạng mục'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, null, %L, 1, null)', pk, today, l1, pa),
       'P0001', 'Chọn lớp sơn'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, %L, %L, 1, null)', pk, today, l1, s3, pa),
       'P0001', 'Lớp không dùng sơn này'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, %L, %L, 1, null)', pk, today, l1, t1, pa),
       'P0001', 'Lớp không dùng sơn này'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, %L, %L, 1, null)', pk, today, l1, s1, pb),
       'P0001', 'Lớp không dùng sơn này'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, %L, %L, 1, null)', pk, today, l1, s1, pc),
       'P0001', 'Chỉ sơn thuộc hệ sơn mới chọn lớp'],
      ['5', format('select gt_save_issue(null, %L, %L, null, %L, %L, 1, null)', pk, today, s1, sv),
       'P0001', 'Chỉ sơn thuộc hệ sơn mới chọn lớp'],
      -- Issues: quantity, note and the stock block (GT-STK-5) -- new,
      -- edited up, moved to another material, a decimal stock.
      ['5', format('select gt_save_issue(null, %L, %L, %L, %L, %L, 0, null)', pk, today, l1, s1, pa),
       'P0001', 'Số lượng phải lớn hơn 0'],
      ['5', format('select gt_save_issue(null, %L, %L, null, null, %L, 1, %L)', pk, today, sv, repeat('x', 1001)),
       'P0001', 'Ghi chú tối đa 1000 ký tự'],
      ['5', format('select gt_save_issue(null, %L, %L, %L, %L, %L, 11, null)', pk, today, l1, s1, pa),
       'P0001', 'Xuất vượt tồn: còn 10 Lít'],
      ['5', format('select gt_save_issue(%L, %L, %L, %L, %L, %L, 14.001, null)', i_s1, pk, today, l1, s1, pa),
       'P0001', 'Xuất vượt tồn: còn 14 Lít'],
      ['5', format('select gt_save_issue(%L, %L, %L, null, null, %L, 3, null)', i_pc, pk, today, sv),
       'P0001', 'Xuất vượt tồn: còn 2 Lít'],
      ['5', format('select gt_save_issue(%L, %L, %L, %L, null, %L, 1, null)', i_pcl, pk, today, l2, pb),
       'P0001', 'Sơn này không thuộc hệ sơn của hạng mục'],
      ['5', format('select gt_save_issue(%L, %L, %L, %L, null, %L, 1, null)', i_pcl, pk, today, l1, pa),
       'P0001', 'Chọn lớp sơn'],
      ['5', format('select gt_save_issue(null, %L, %L, null, null, %L, 3, null)', pk, today, ot),
       'P0001', 'Xuất vượt tồn: còn 2,25 Kg'],
      ['5', format('select gt_delete_issue(%L)', gen_random_uuid()), 'P0001', 'Không tìm thấy phiếu xuất'],
      ['5', format('select gt_delete_issue(%L)', i_old), 'P0001', 'Chỉ sửa / xoá được phiếu trong 3 ngày gần nhất'],
      ['6', format('select gt_delete_issue(%L)', i_sv), 'P0001', 'Không tìm thấy phiếu xuất'],
      ['6', format('select gt_save_issue(%L, %L, %L, null, null, %L, 1, null)', i_sv, pk, today, sv),
       'P0001', 'Không tìm thấy phiếu xuất'],
      -- Item delete: an issue anywhere in the subtree.
      ['1', format('select gt_delete_item(%L)', lx), 'P0001', 'Hạng mục đã có phiếu xuất vật tư, không xoá được'],
      ['1', format('select gt_delete_item(%L)', l2), 'P0001', 'Hạng mục đã có phiếu xuất vật tư, không xoá được'],
      ['1', format('select gt_delete_item(%L)', g), 'P0001', 'Hạng mục đã có phiếu xuất vật tư, không xoá được']];
    foreach chk slice 1 in array checks loop
      who := chk[1]::int;
      perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[who]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from chk[3] or msg is distinct from chk[4] then
        raise exception '0060: % as % gave % % (expected % %)', chk[2], roles[who] || who, st, msg, chk[3], chk[4];
      end if;
    end loop;

    -- 42501: every configuration function refuses every caller but the
    -- admin (no caller, gs, viewer, storekeeper, U1, U2); the entry
    -- functions refuse no caller, gs, viewer and storekeeper, U2 writing K
    -- (a contractor of another package), and U1 once locked.
    calls := array[
      format('select gt_save_material(null, %L, null, %L, %L, %L, null, null, true)', pk, 'X', 'Kg', 'other'),
      format('select gt_reorder_materials(%L, %L::uuid[])', pk, '{}'),
      format('select gt_delete_material(%L)', mo),
      format('select gt_import_materials(%L, %L::jsonb)', pk, '[]'),
      format('select gt_save_paint_system(%L, %L, null, 75, 65, 30, null, null)', t2, pa),
      format('select gt_delete_paint_system(%L)', t1),
      format('select gt_copy_config(%L, %L)', pkt, pk),
      format('select gt_delete_item(%L)', lx)];
    foreach who in array array[0, 2, 3, 4, 5, 6] loop
      if who = 0 then
        perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
      else
        perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', 'authenticated')::text, true),
                set_config('request.jwt.claim.sub', ids[who]::text, true);
      end if;
      foreach v_call in array calls loop
        st := null;
        msg := null;
        begin
          execute v_call;
        exception when others then
          st := sqlstate;
          msg := sqlerrm;
        end;
        if st is distinct from '42501' or msg is distinct from no_cfg then
          raise exception '0060: % as % gave % %', v_call, coalesce(roles[who] || who, 'no caller'), st, msg;
        end if;
      end loop;
    end loop;
    calls := array[
      format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk, today, sv),
      format('select gt_delete_receipt(%L)', r_sv),
      format('select gt_save_issue(null, %L, %L, null, null, %L, 1, null)', pk, today, sv),
      format('select gt_delete_issue(%L)', i_sv)];
    foreach who in array array[0, 2, 3, 4, 6] loop
      if who = 0 then
        perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
      else
        perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', 'authenticated')::text, true),
                set_config('request.jwt.claim.sub', ids[who]::text, true);
      end if;
      foreach v_call in array calls loop
        -- U2 cannot read K's rows: its deletes answer «Không tìm thấy» (above).
        continue when who = 6 and v_call like '%gt\_delete\_%';
        st := null;
        msg := null;
        begin
          execute v_call;
        exception when others then
          st := sqlstate;
          msg := sqlerrm;
        end;
        if st is distinct from '42501' or msg is distinct from no_stk then
          raise exception '0060: % as % gave % %', v_call, coalesce(roles[who] || who, 'no caller'), st, msg;
        end if;
      end loop;
    end loop;
    perform set_config('role', me::text, true);
    update profiles set active = false where id = u1;
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    foreach v_call in array calls loop
      st := null;
      msg := null;
      begin
        execute v_call;
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from '42501' or msg is distinct from no_stk then
        raise exception '0060: % as contractor5 (locked) gave % %', v_call, st, msg;
      end if;
    end loop;
    perform set_config('role', me::text, true);
    update profiles set active = true where id = u1;
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if (select count(*) from gt_receipts where package_id = pk) <> 7
       or (select count(*) from gt_issues where package_id = pk) <> 9
       or (select count(*) from gt_materials where package_id = pk) <> 8
       or (select count(*) from gt_paint_systems where package_id = pk) <> 4
       or exists (select 1 from gt_materials where package_id = pk and name in ('X', 'Y', 'Mới 1'))
       or exists (select 1 from gt_items where package_id = pkt)
       or (select string_agg(m.name || ':' || s.received || ':' || s.issued, ',' order by m.seq)
           from gt_stock s join gt_materials m on m.id = s.material_id where s.package_id = pk)
          is distinct from 'Thinner A:0.000:0.000,Thinner B:0.000:0.000,Sơn A:16.000:6.000,Sơn B:20.000:5.000,'
                           || 'Sơn C:6.000:2.000,Dung môi:3.000:1.000,Giẻ lau:2.750:0.500,Vật tư cũ:2.000:0.000' then
      raise exception '0060: a refused call wrote something';
    end if;

    -- Import (GT-MAT-1, CR3-15): a new paint naming a thinner of a later
    -- row, an existing name in another case and with spaces (updated: the
    -- file's spelling, the plan; the code kept), the new thinner.
    res_j := gt_import_materials(pk, jsonb_build_array(
      jsonb_build_object('row', 2, 'code', null, 'name', 'Sơn D', 'unit', 'Lít', 'grp', 'paint',
                         'thinner', ' thinner e ', 'plan_qty', null),
      jsonb_build_object('row', 3, 'name', '  sơn c ', 'unit', 'Lít', 'grp', 'paint', 'plan_qty', 12.5),
      jsonb_build_object('row', 4, 'code', 'TE', 'name', 'Thinner E', 'unit', 'Lít', 'grp', 'thinner')));
    if (res_j ->> 'inserted')::int <> 2 or (res_j ->> 'updated')::int <> 1
       or jsonb_array_length(res_j -> 'rows') <> 3
       or res_j -> 'rows' -> 0 is distinct from jsonb_build_object(
            'row', 2, 'id', (select id from gt_materials where package_id = pk and name = 'Sơn D'), 'action', 'inserted')
       or res_j -> 'rows' -> 1 is distinct from jsonb_build_object('row', 3, 'id', pc, 'action', 'updated')
       or res_j -> 'rows' -> 2 is distinct from jsonb_build_object(
            'row', 4, 'id', (select id from gt_materials where package_id = pk and name = 'Thinner E'),
            'action', 'inserted') then
      raise exception '0060: gt_import_materials returned %', res_j;
    end if;
    if (select string_agg(m.name || ':' || coalesce(m.code, '-') || ':' || m.unit || ':' || m.grp || ':'
                          || coalesce(t.name, '-') || ':' || coalesce(m.plan_qty::text, '-') || ':' || m.active
                          || ':' || m.seq, ',' order by m.seq)
        from gt_materials m left join gt_materials t on t.id = m.thinner_id
        where m.package_id = pk and m.seq >= 5)
       is distinct from 'sơn c:SC:Lít:paint:-:12.500:true:5,Dung môi:DM:Lít:solvent:-:2.125:true:6,'
                        || 'Giẻ lau:-:Kg:other:-:30.000:true:7,Vật tư cũ:-:Cái:other:-:-:false:8,'
                        || 'Sơn D:-:Lít:paint:Thinner E:-:true:9,Thinner E:TE:Lít:thinner:-:-:true:10' then
      raise exception '0060: the import left the wrong materials';
    end if;

    -- Copy configuration (GT-PKG-3 extended) into KT, which already has
    -- «thinner a» (code SA): kept as it is and standing in for Thinner A;
    -- the other materials after it without plan or a taken code; Sơn A's
    -- thinner mapped by name; the four paint systems on the copied steps;
    -- no receipt or issue.
    tm := gt_save_material(null, pkt, 'SA', 'thinner a', 'Lít', 'thinner', null, 7, true);
    n := gt_copy_config(pkt, pk);
    if n <> 4
       or (select string_agg(m.name || ':' || coalesce(m.code, '-') || ':' || m.seq || ':'
                             || coalesce(m.plan_qty::text, '-') || ':' || m.active || ':' || coalesce(t.name, '-'),
                             ',' order by m.seq)
           from gt_materials m left join gt_materials t on t.id = m.thinner_id
           where m.package_id = pkt)
          is distinct from 'thinner a:SA:1:7.000:true:-,Thinner B:TB:2:-:true:-,Sơn A:-:3:-:true:thinner a,'
                           || 'Sơn B:SB:4:-:true:-,sơn c:SC:5:-:true:-,Dung môi:DM:6:-:true:-,Giẻ lau:-:7:-:true:-,'
                           || 'Vật tư cũ:-:8:-:false:-,Sơn D:-:9:-:true:Thinner E,Thinner E:TE:10:-:true:-'
       or (select string_agg(it.name || '/' || s.name || ':' || p.name || ':' || coalesce(t.name, '-') || ':'
                             || ps.ndft_um || ':' || ps.coef_pct || ':' || coalesce(ps.thinner_norm_pct::text, '-'),
                             ',' order by it.name, s.name)
           from gt_paint_systems ps
           join gt_steps s on s.id = ps.step_id and s.package_id = pkt
           join gt_items it on it.id = ps.item_id and it.package_id = pkt
           join gt_materials p on p.id = ps.paint_id and p.package_id = pkt
           left join gt_materials t on t.id = ps.thinner_id and t.package_id = pkt
           where ps.package_id = pkt)
          is distinct from 'L1/S1:Sơn A:-:70.00:100.00:-,L1/S2:Sơn A:Thinner B:80.00:110.00:12.00,'
                           || 'L1/S3:Sơn B:-:50.00:100.00:-,L2/T1:Sơn A:-:75.00:100.00:-'
       or exists (select 1 from gt_receipts where package_id = pkt)
       or exists (select 1 from gt_issues where package_id = pkt) then
      raise exception '0060: gt_copy_config into KT copied % items, wrong materials, paint systems or figures', n;
    end if;

    -- Paint system on T2: created with Sơn B and re-saved (its issues all
    -- name a step), changed to Sơn A (same: AM3-10 lets it in), refused
    -- Sơn C (issues without a step, AM3-10), deleted.
    res := gt_save_paint_system(t2, pb, null, 60, 55, 25, null, 8);
    perform gt_save_paint_system(t2, pb, null, 61, 55, 25, null, 8);
    perform gt_save_paint_system(t2, pa, null, 61, 55, 25, null, 8);
    if not exists (select 1 from gt_paint_systems where id = res and step_id = t2 and item_id = l2 and paint_id = pa
                     and ndft_um = 61 and thinner_norm_pct = 8) then
      raise exception '0060: the paint of T2''s system could not be changed';
    end if;
    st := null;
    msg := null;
    begin
      perform gt_save_paint_system(t2, pc, null, 61, 55, 25, null, 8);
    exception when others then
      st := sqlstate;
      msg := sqlerrm;
    end;
    if st is distinct from 'P0001'
       or msg is distinct from 'Sơn này đã có phiếu xuất không theo lớp, sửa các phiếu đó trước khi đưa vào hệ sơn'
       or not exists (select 1 from gt_paint_systems where step_id = t2 and paint_id = pa) then
      raise exception '0060: changing T2''s system to Sơn C gave % % (AM3-10)', st, msg;
    end if;
    perform gt_delete_paint_system(t2);
    if exists (select 1 from gt_paint_systems where step_id = t2) then
      raise exception '0060: gt_delete_paint_system left T2''s system';
    end if;

    -- Reorder, then deletes: a scratch material, and Thinner A (Sơn A's
    -- default thinner: nulled); the rest renumbered 1..n.
    v_ids := array(select id from gt_materials where package_id = pk order by seq desc);
    perform gt_reorder_materials(pk, v_ids);
    if (select string_agg(name, ',' order by seq) from gt_materials where package_id = pk)
       is distinct from 'Thinner E,Sơn D,Vật tư cũ,Giẻ lau,Dung môi,sơn c,Sơn B,Sơn A,Thinner B,Thinner A' then
      raise exception '0060: gt_reorder_materials did not reverse the materials';
    end if;
    tmp := gt_save_material(null, pk, null, 'Tạm', 'Kg', 'other', null, null, true);
    perform gt_delete_material(tmp);
    perform gt_delete_material(th1);
    if exists (select 1 from gt_materials where id in (tmp, th1))
       or not exists (select 1 from gt_materials where id = pa and thinner_id is null)
       or (select string_agg(name || ':' || seq, ',' order by seq) from gt_materials where package_id = pk)
          is distinct from 'Thinner E:1,Sơn D:2,Vật tư cũ:3,Giẻ lau:4,Dung môi:5,sơn c:6,Sơn B:7,Sơn A:8,Thinner B:9' then
      raise exception '0060: gt_delete_material left the wrong materials';
    end if;

    -- Deletes of entries: U1 an issue then its receipt (stock 0), the admin
    -- an issue outside the window; each audited with its actor (CR3-5).
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    perform gt_delete_issue(i_sv);
    perform gt_delete_receipt(r_sv);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    perform gt_delete_issue(i_old);
    if exists (select 1 from gt_issues where id in (i_sv, i_old)) or exists (select 1 from gt_receipts where id = r_sv)
       or not exists (select 1 from gt_stock where material_id = sv and received = 0 and issued = 0)
       or not exists (select 1 from gt_stock where material_id = ot and received = 2.75 and issued = 0.25) then
      raise exception '0060: the entry deletes left the wrong rows or stock';
    end if;
    perform set_config('role', me::text, true);
    select count(*) into n from gt_audit_log a
    where a.package_id = pk and a.op = 'DELETE'
      and ((a.table_name = 'gt_issues' and a.row_id = i_sv::text and a.actor_id = u1)
        or (a.table_name = 'gt_receipts' and a.row_id = r_sv::text and a.actor_id = u1)
        or (a.table_name = 'gt_issues' and a.row_id = i_old::text and a.actor_id = admin_id));
    if n <> 3 then
      raise exception '0060: % of the 3 entry deletes were audited with their actor', n;
    end if;

    -- AM3-4, as the migration role (direct item writes): a child under a
    -- leaf with issues only (LX); 0054's rule still first (L1 has steps).
    -- Still allowed: a child under the group G.
    checks := array[
      [format('insert into gt_items (package_id, parent_id, seq, name, weight) values (%L, %L, 1, %L, 1)', pk, lx, 'X'),
       'P0001', am34],
      [format('insert into gt_items (package_id, parent_id, seq, name, weight) values (%L, %L, 1, %L, 1)', pk, l1, 'Y'),
       'P0001', 'Hạng mục đã có zone / bước / tiến độ, không thêm hạng mục con được']];
    foreach chk slice 1 in array checks loop
      st := null;
      msg := null;
      begin
        execute chk[1];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from chk[2] or msg is distinct from chk[3] then
        raise exception '0060: % gave % % (expected % %)', chk[1], st, msg, chk[2], chk[3];
      end if;
    end loop;
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, g, 3, 'L3', 0.1);
    if not exists (select 1 from gt_items where package_id = pk and parent_id = g and name = 'L3') then
      raise exception '0060: gt_items_assert_parent refused a write it must allow';
    end if;

    raise exception using errcode = 'GTPRB', message = '0060 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0060: the probe caller outlived its rollback';
  end if;
end $$;
