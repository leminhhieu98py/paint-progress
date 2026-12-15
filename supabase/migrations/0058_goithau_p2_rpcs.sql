-- 0058: Gói thầu -- phase 2 functions (spec 2026-12-14-goithau §16.2 /
-- §16.4 [P2] GT-PLAN-1..3, GT-MP-1/2/4, GT-PKG-3, §17 R3-SETTINGS / R3-PZ;
-- contract-p23 §1.2, §1.5, §2.0-§2.6, rulings CR3-4, CR3-5, CR3-14, CR3-19,
-- CR3-20, controller amendments AM3-2, AM3-3, AM3-4).
--
-- What the admin and a contractor write in phase 2 of the contractor-package
-- module: the package settings (hours per shift, warning band, thinner
-- norm), the plan of a step and its planned area (Kế hoạch), the plan zones
-- over the zones of a zones leaf, the roles of a package and the manpower
-- sheet of a day and shift (Nhân lực). gt_copy_config now also copies the
-- roles and the settings; gt_delete_item refuses an item with manpower;
-- gt_items_assert_parent keeps a leaf with plans or manpower a leaf.
--
-- Apply order for the 4.1.0 release:
--   0057 -> 0058 -> 0059 -> 0060 -> app 4.1.0.
-- All additive: a 4.0.0 client keeps working (gt_save_package keeps its
-- signature; gt_packages_v only appends columns; gt_copy_config and
-- gt_delete_item keep their signatures).
-- 0058 needs the tables and triggers of 0057 and the predicates and helpers
-- of 0054 (gt_is_progress_writer, gt_today, gt_lock, gt_day, gt_json_uuid).
--
-- ---------------------------------------------------------------------------
-- Common to every function here (contract-p23 §2.0)
-- ---------------------------------------------------------------------------
--   * Caller check first, 42501. Configuration (settings, plans, plan
--     zones, roles, copy, item delete): the admin only, 'Chỉ admin được cấu
--     hình gói thầu'. Manpower: the admin or an active contractor
--     (is_contractor()), then, once the package is known,
--     gt_is_progress_writer(package); both 'Bạn không có quyền nhập nhân
--     lực gói thầu này'.
--   * A `done` package is read-only for contractors (CR-12); the admin
--     still writes.
--   * Entry date (CR3-19, gt_assert_entry_date): required; never after
--     today (Asia/Ho_Chi_Minh); never before the package start; for a
--     contractor not before today - edit_window_days (a 0-day window: today
--     only). Neutral wording: 0056's gt_assert_work_date says «thi công»
--     and stays for progress.
--   * security definer, search_path = public, pg_temp, volatile, one
--     overload; revoked from public and anon, executable by authenticated.
--     Argument names are the ones src/lib/goithauApi sends.
--   * A rule violation raises P0001 with the Vietnamese message of the
--     contract, shown as is. Text inputs are trimmed and NFC-normalised;
--     blank is null.
--   * Locks, in the order 0055 / 0056 take them: the package row (FOR
--     UPDATE for configuration deletes, reorders and the copy and for role
--     saves, which number roles; FOR SHARE otherwise), then gt_lock('item',
--     id) ascending, then gt_lock('zone', id) ascending; a manpower sheet's
--     advisory lock after the package row. What was read before the locks
--     is read again under them.
--   * Nothing here writes gt_audit_log itself: the gt_audit triggers of
--     0054 / 0057 log every configuration row (CR-13). Manpower sheets are
--     stamped, not audited (CR3-5); a re-save stamps the sheet explicitly
--     (AM3-2: gt_stamp re-stamps only when a non-stamp column changes).
--   * Entry rows reference roles and items ON DELETE CASCADE (0057, CR3-4):
--     gt_delete_role and gt_delete_item refuse first.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * gt_copy_config (same signature, same result) also copies the roles
--     and the three settings of the source: the target's roles without
--     headcounts are replaced. A 4.0.0 client's copy therefore brings the
--     source's roles too.
--   * gt_delete_item (same signature) refuses an item whose subtree has
--     manpower or overtime: 'Hạng mục đã có nhân lực, không xoá được'.
--   * gt_items_assert_parent also refuses a first child under a leaf with
--     plans, plan zones, manpower or overtime, and now fires on UPDATE OF
--     mode as well, refusing a mode change of a leaf with plan zones. A
--     4.0.0 client cannot have written any of those rows. Replacing the
--     trigger (CREATE OR REPLACE TRIGGER) holds SHARE ROW EXCLUSIVE on
--     gt_items until commit: reads are not blocked, item writes wait.
-- Otherwise purely additive: new functions only; no table or policy
-- changes.

-- ---------------------------------------------------------------------------
-- 1. Internal helper
-- ---------------------------------------------------------------------------
-- The entry-date rules of manpower (and of the 0060 receipts and issues),
-- in order (contract-p23 §2.0).
create or replace function gt_assert_entry_date(p_package gt_packages, p_day date)
returns void
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if p_day is null then
    raise exception 'Chọn ngày';
  end if;
  if p_day > gt_today() then
    raise exception 'Ngày không được sau hôm nay';
  end if;
  if p_day < p_package.start_date then
    raise exception 'Ngày không được trước ngày bắt đầu gói (%)', gt_day(p_package.start_date);
  end if;
  if not is_admin() and p_day < gt_today() - p_package.edit_window_days then
    if p_package.edit_window_days = 0 then
      raise exception 'Chỉ được nhập số liệu ngày hôm nay';
    end if;
    raise exception 'Chỉ được nhập trong % ngày gần nhất', p_package.edit_window_days;
  end if;
end;
$$;

revoke all on function gt_assert_entry_date(gt_packages, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Package settings (contract-p23 §2.1, R3-SETTINGS)
-- ---------------------------------------------------------------------------

-- gt_save_package_settings(p_package, p_hours_per_shift, p_warn_pct,
--   p_thinner_norm_pct) returns void. The three settings of the package
--   card; percentages are 0..100 numbers. gt_save_package (0055) is
--   untouched.
create or replace function gt_save_package_settings(p_package uuid, p_hours_per_shift numeric, p_warn_pct numeric,
                                                    p_thinner_norm_pct numeric)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hours numeric;
  v_warn  numeric;
  v_norm  numeric;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  v_hours := round(p_hours_per_shift, 2);
  if v_hours is null or v_hours <= 0 or v_hours > 24 then
    raise exception 'Số giờ mỗi ca phải lớn hơn 0 và không quá 24';
  end if;
  v_warn := round(p_warn_pct, 2);
  if v_warn is null or v_warn < 0 or v_warn > 100 then
    raise exception 'Ngưỡng cảnh báo phải từ 0 đến 100';
  end if;
  v_norm := round(p_thinner_norm_pct, 2);
  if v_norm is null or v_norm < 0 or v_norm > 100 then
    raise exception 'Định mức thinner phải từ 0 đến 100';
  end if;
  update gt_packages pk
  set hours_per_shift = v_hours, warn_pct = v_warn, thinner_norm_pct = v_norm
  where pk.id = p_package;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Plans (contract-p23 §2.2, GT-PLAN-1/2, CR3-14)
-- ---------------------------------------------------------------------------

-- gt_save_plan(p_step uuid, p_start date, p_end date, p_planned_area_m2
--   numeric) returns uuid. Creates or overwrites the plan of a step (one
--   per step, R3-5). A null area is "the remaining area" (CR3-6), never 0.
--   An end after the package end is allowed (the client warns). There is no
--   plan delete (CR3-14): deleting the step or item cascades its plan.
create or replace function gt_save_plan(p_step uuid, p_start date, p_end date, p_planned_area_m2 numeric)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_step gt_steps%rowtype;
  v_pkg  gt_packages%rowtype;
  v_area numeric;
  v_id   uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_step from gt_steps s where s.id = p_step;
  if not found then
    raise exception 'Không tìm thấy bước';
  end if;
  -- The package against a concurrent save / delete, the item against
  -- gt_save_item editing its steps; the step again under them.
  select * into v_pkg from gt_packages pk where pk.id = v_step.package_id for share;
  perform gt_lock('item', v_step.item_id);
  select * into v_step from gt_steps s where s.id = p_step;
  if not found then
    raise exception 'Không tìm thấy bước';
  end if;
  if p_start is null or p_end is null then
    raise exception 'Chọn ngày bắt đầu và ngày kết thúc';
  end if;
  if p_end < p_start then
    raise exception 'Ngày kết thúc không được trước ngày bắt đầu';
  end if;
  if p_start < v_pkg.start_date then
    raise exception 'Ngày bắt đầu kế hoạch không được trước ngày bắt đầu gói (%)', gt_day(v_pkg.start_date);
  end if;
  v_area := round(p_planned_area_m2, 2);
  if v_area is not null and (v_area < 0 or v_area > 9999999999.99) then
    raise exception 'Diện tích kế hoạch không hợp lệ';
  end if;
  insert into gt_plans (package_id, item_id, step_id, start_date, end_date, planned_area_m2)
  values (v_step.package_id, v_step.item_id, p_step, p_start, p_end, v_area)
  on conflict (item_id, step_id) do update
    set start_date = excluded.start_date, end_date = excluded.end_date,
        planned_area_m2 = excluded.planned_area_m2
  returning id into v_id;
  return v_id;
end;
$$;

-- gt_clear_plan_area(p_step uuid) returns void. Back to "the remaining
-- area" (planned_area_m2 null) for the plan of a step.
create or replace function gt_clear_plan_area(p_step uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan gt_plans%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_plan from gt_plans pl where pl.step_id = p_step;
  if not found then
    raise exception 'Bước chưa có kế hoạch';
  end if;
  perform 1 from gt_packages pk where pk.id = v_plan.package_id for share;
  perform gt_lock('item', v_plan.item_id);
  update gt_plans pl set planned_area_m2 = null where pl.step_id = p_step;
  if not found then
    raise exception 'Bước chưa có kế hoạch';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Plan zones (contract-p23 §2.3, GT-PLAN-3, R3-PZ, CR3-13)
-- ---------------------------------------------------------------------------

-- gt_save_plan_zone(p_id, p_drawing, p_step, p_name, p_start, p_end,
--   p_color, p_zones) returns uuid. Creates (p_id null) or replaces a plan
--   zone: a named group of zones of one zones leaf (the step's item) on one
--   drawing, planned for that step. p_zones is the complete new member
--   list; a zone sits in at most one plan zone per step. The colour is
--   stored lower-case (0057 accepts '#rrggbb' lower-case only); null = the
--   palette by position. "Cập nhật cả zone kế hoạch lên lớp này" is the
--   client's gt_set_zone_steps call (0056), not a function here.
create or replace function gt_save_plan_zone(p_id uuid, p_drawing uuid, p_step uuid, p_name text, p_start date,
                                             p_end date, p_color text, p_zones uuid[])
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id    uuid := p_id;
  v_pz    gt_plan_zones%rowtype;
  v_dr    gt_drawings%rowtype;
  v_step  gt_steps%rowtype;
  v_item  gt_items%rowtype;
  v_name  text;
  v_color text;
  v_ids   uuid[];
  v_lock  uuid;
  v_code  text;
  v_other text;
begin
  -- 1. The caller.
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;

  -- 2. The plan zone (update) and the drawing; a plan zone keeps its drawing.
  if p_id is not null then
    select * into v_pz from gt_plan_zones pz where pz.id = p_id;
    if not found then
      raise exception 'Không tìm thấy zone kế hoạch';
    end if;
  end if;
  select * into v_dr from gt_drawings dr where dr.id = p_drawing;
  if not found then
    raise exception 'Không tìm thấy bản vẽ';
  end if;
  if p_id is not null and v_pz.drawing_id <> p_drawing then
    raise exception 'Không đổi được bản vẽ của zone kế hoạch';
  end if;

  -- 3. The step, of the drawing's package; its item a zones leaf.
  select * into v_step from gt_steps s where s.id = p_step and s.package_id = v_dr.package_id;
  if not found then
    raise exception 'Không tìm thấy bước';
  end if;
  select * into v_item from gt_items i where i.id = v_step.item_id;
  if v_item.mode is distinct from 'zones' then
    raise exception 'Zone kế hoạch chỉ dùng cho hạng mục theo zone';
  end if;

  -- 4. Locks: the package, the item (and the plan zone's former item when
  -- the step moves it), the zones -- unless there are too many, which step 8
  -- refuses. Then what was read above, again under them.
  v_ids := array(
    select distinct x.id from unnest(coalesce(p_zones, '{}'::uuid[])) as x(id) where x.id is not null order by x.id);
  perform 1 from gt_packages pk where pk.id = v_dr.package_id for share;
  foreach v_lock in array array(
    select distinct x.id from unnest(array[v_item.id, v_pz.item_id]) as x(id) where x.id is not null order by x.id)
  loop
    perform gt_lock('item', v_lock);
  end loop;
  if cardinality(v_ids) <= 2000 then
    foreach v_lock in array v_ids loop
      perform gt_lock('zone', v_lock);
    end loop;
  end if;
  if p_id is not null then
    select * into v_pz from gt_plan_zones pz where pz.id = p_id;
    if not found then
      raise exception 'Không tìm thấy zone kế hoạch';
    end if;
  end if;
  select * into v_step from gt_steps s where s.id = p_step and s.package_id = v_dr.package_id;
  if not found then
    raise exception 'Không tìm thấy bước';
  end if;
  select * into v_item from gt_items i where i.id = v_step.item_id;
  if v_item.mode is distinct from 'zones' then
    raise exception 'Zone kế hoạch chỉ dùng cho hạng mục theo zone';
  end if;

  -- 5. Name, unique per drawing and step.
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  if v_name is null then
    raise exception 'Nhập tên zone kế hoạch';
  end if;
  if length(v_name) > 100 then
    raise exception 'Tên zone kế hoạch tối đa 100 ký tự';
  end if;
  if exists (
    select 1 from gt_plan_zones pz
    where pz.drawing_id = p_drawing and pz.step_id = p_step and lower(pz.name) = lower(v_name)
      and pz.id is distinct from p_id
  ) then
    raise exception 'Zone kế hoạch «%» đã có ở bước này', v_name;
  end if;

  -- 6. Dates (no package-start rule: the plan of the step carries it).
  if p_start is null or p_end is null then
    raise exception 'Chọn ngày bắt đầu và ngày kết thúc';
  end if;
  if p_end < p_start then
    raise exception 'Ngày kết thúc không được trước ngày bắt đầu';
  end if;

  -- 7. Colour: lower-case hex, never a step colour of the item (the
  -- outline would read as progress).
  v_color := lower(nullif(btrim(normalize(p_color, NFC)), ''));
  if v_color is not null and v_color !~ '^#[0-9a-f]{6}$' then
    raise exception 'Màu zone kế hoạch không hợp lệ';
  end if;
  if v_color is not null then
    select s.name into v_other
    from gt_steps s
    where s.item_id = v_item.id and lower(s.color) = v_color
    order by s.seq
    limit 1;
    if found then
      raise exception 'Màu zone kế hoạch trùng màu bước «%»', v_other;
    end if;
  end if;

  -- 8. The zones: zones of the item on the drawing, none in another plan
  -- zone of the step.
  if cardinality(v_ids) = 0 then
    raise exception 'Chọn ít nhất một zone';
  end if;
  if cardinality(v_ids) > 2000 then
    raise exception 'Tối đa 2000 zone một lần';
  end if;
  if (select count(*) from gt_zones z where z.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Không tìm thấy zone';
  end if;
  select z.code into v_code
  from gt_zones z
  where z.id = any (v_ids) and (z.drawing_id <> p_drawing or z.item_id is distinct from v_item.id)
  order by z.code
  limit 1;
  if found then
    raise exception 'Zone % không thuộc hạng mục này', v_code;
  end if;
  select z.code, pz.name into v_code, v_other
  from gt_plan_zone_members m
  join gt_plan_zones pz on pz.id = m.plan_zone_id
  join gt_zones z on z.id = m.zone_id
  where m.zone_id = any (v_ids) and m.step_id = p_step and m.plan_zone_id is distinct from p_id
  order by z.code
  limit 1;
  if found then
    raise exception 'Zone % đã thuộc zone kế hoạch «%» của bước này', v_code, v_other;
  end if;

  -- 9. Write: the members go, the row is written, the members come back.
  if p_id is not null then
    delete from gt_plan_zone_members m where m.plan_zone_id = p_id;
    update gt_plan_zones pz
    set item_id = v_item.id, step_id = p_step, name = v_name, start_date = p_start, end_date = p_end,
        color = v_color
    where pz.id = p_id;
  else
    insert into gt_plan_zones (package_id, drawing_id, item_id, step_id, name, start_date, end_date, color)
    values (v_dr.package_id, p_drawing, v_item.id, p_step, v_name, p_start, p_end, v_color)
    returning id into v_id;
  end if;
  insert into gt_plan_zone_members (package_id, plan_zone_id, step_id, zone_id)
  select v_dr.package_id, v_id, p_step, x.id
  from unnest(v_ids) as x(id)
  order by x.id;
  return v_id;
end;
$$;

-- gt_delete_plan_zone(p_id uuid) returns void. Its members cascade.
create or replace function gt_delete_plan_zone(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_package uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select pz.package_id into v_package from gt_plan_zones pz where pz.id = p_id;
  if not found then
    raise exception 'Không tìm thấy zone kế hoạch';
  end if;
  perform 1 from gt_packages pk where pk.id = v_package for update;
  delete from gt_plan_zones pz where pz.id = p_id;
  if not found then
    raise exception 'Không tìm thấy zone kế hoạch';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Roles (contract-p23 §2.4, GT-MP-1, AM3-3)
-- ---------------------------------------------------------------------------
-- The package row FOR UPDATE in each: it orders the roles (seq) and keeps a
-- manpower save (FOR SHARE) from adding headcounts to a role being deleted
-- or changing kind.

-- gt_save_role(p_id, p_package, p_name, p_kind, p_active) returns uuid.
-- Create (p_id null, appended last) or update a role; p_active null means
-- active. A role with headcounts keeps its kind; an inactive role stays
-- valid on a sheet (CR3-20).
create or replace function gt_save_role(p_id uuid, p_package uuid, p_name text, p_kind text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id   uuid := p_id;
  v_role gt_roles%rowtype;
  v_name text;
  v_kind text;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  v_kind := nullif(btrim(normalize(p_kind, NFC)), '');
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if p_id is not null then
    select * into v_role from gt_roles r where r.id = p_id for update;
    if not found or v_role.package_id is distinct from p_package then
      raise exception 'Không tìm thấy vai trò';
    end if;
  end if;
  if v_name is null then
    raise exception 'Nhập tên vai trò';
  end if;
  if length(v_name) > 100 then
    raise exception 'Tên vai trò tối đa 100 ký tự';
  end if;
  if exists (
    select 1 from gt_roles r
    where r.package_id = p_package and lower(r.name) = lower(v_name) and r.id is distinct from p_id
  ) then
    raise exception 'Vai trò «%» đã có', v_name;
  end if;
  if v_kind is null or v_kind not in ('direct', 'indirect') then
    raise exception 'Loại vai trò không hợp lệ';
  end if;
  if p_id is not null and v_role.kind <> v_kind
     and exists (select 1 from gt_manpower m where m.package_id = p_package and m.role_id = p_id) then
    raise exception 'Vai trò đã có số người, không đổi loại được';
  end if;
  if p_id is null then
    insert into gt_roles (package_id, name, kind, seq, active)
    values (p_package, v_name, v_kind,
            (select coalesce(max(r.seq), 0) + 1 from gt_roles r where r.package_id = p_package),
            coalesce(p_active, true))
    returning id into v_id;
  else
    update gt_roles r
    set name = v_name, kind = v_kind, active = coalesce(p_active, true)
    where r.id = p_id;
  end if;
  return v_id;
end;
$$;

-- gt_reorder_roles(p_package uuid, p_ids uuid[]) returns void. The new
-- order of the package's roles; p_ids must be exactly that set.
create or replace function gt_reorder_roles(p_package uuid, p_ids uuid[])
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
  v_have := array(select r.id from gt_roles r where r.package_id = p_package order by r.id);
  v_want := array(select distinct x.id from unnest(coalesce(p_ids, '{}'::uuid[])) as x(id) order by x.id);
  if v_have <> v_want or cardinality(v_want) <> cardinality(coalesce(p_ids, '{}'::uuid[])) then
    raise exception 'Danh sách vai trò đã thay đổi, tải lại rồi thử lại';
  end if;
  update gt_roles r set seq = x.ord
  from unnest(p_ids) with ordinality as x(id, ord)
  where r.id = x.id and r.seq <> x.ord;
end;
$$;

-- gt_delete_role(p_id uuid) returns void. Only a role without headcounts
-- (otherwise it is set "Ngưng dùng"), never the last one of the package
-- (AM3-3); the remaining roles are renumbered 1..n.
create or replace function gt_delete_role(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role gt_roles%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_role from gt_roles r where r.id = p_id;
  if not found then
    raise exception 'Không tìm thấy vai trò';
  end if;
  perform 1 from gt_packages pk where pk.id = v_role.package_id for update;
  select * into v_role from gt_roles r where r.id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy vai trò';
  end if;
  if exists (select 1 from gt_manpower m where m.package_id = v_role.package_id and m.role_id = p_id) then
    raise exception 'Vai trò đã có số người, không xoá được; chuyển sang Ngưng dùng';
  end if;
  if (select count(*) from gt_roles r where r.package_id = v_role.package_id) <= 1 then
    raise exception 'Gói phải còn ít nhất một vai trò';
  end if;
  delete from gt_roles r where r.id = p_id;
  update gt_roles r set seq = o.rn
  from (
    select r2.id, row_number() over (order by r2.seq, r2.id) as rn
    from gt_roles r2
    where r2.package_id = v_role.package_id
  ) o
  where r.id = o.id and r.seq <> o.rn;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Manpower (contract-p23 §2.5, GT-MP-2/4, R3-6, CR3-19, AM3-2)
-- ---------------------------------------------------------------------------

-- gt_save_manpower(p_package, p_work_date, p_shift, p_rows, p_overtime,
--   p_note) returns void. p_rows = [{role_id, item_id|null, headcount}],
--   p_overtime = [{item_id, hours}]: the sheet's COMPLETE new content (one
--   sheet per date x shift; a night shift belongs to the day it starts).
--   Zeros are dropped (only non-zero rows are stored, R3-LOAD); nothing left
--   and a blank note deletes the sheet (CR3-19). Inactive roles are
--   accepted (CR3-20).
create or replace function gt_save_manpower(p_package uuid, p_work_date date, p_shift text, p_rows jsonb,
                                            p_overtime jsonb, p_note text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pkg    gt_packages%rowtype;
  v_shift  text;
  v_note   text;
  v_e      jsonb;
  v_j      jsonb;
  v_rid    uuid;
  v_iid    uuid;
  v_num    numeric;
  v_rname  text;
  v_rkind  text;
  v_key    text;
  v_uid    uuid;
  v_uname  text;
  r_keys   text[] := '{}';
  r_roles  uuid[] := '{}';
  r_items  uuid[] := '{}';
  r_counts int[] := '{}';
  o_items  uuid[] := '{}';
  o_hours  numeric[] := '{}';
begin
  -- 1. The caller: the admin or an active contractor.
  if not is_admin() and not is_contractor() then
    raise exception 'Bạn không có quyền nhập nhân lực gói thầu này' using errcode = '42501';
  end if;

  -- 2. The package, written by this caller; 3. locked against a concurrent
  -- save / delete, read-only for contractors once done.
  perform 1 from gt_packages pk where pk.id = p_package;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if not gt_is_progress_writer(p_package) then
    raise exception 'Bạn không có quyền nhập nhân lực gói thầu này' using errcode = '42501';
  end if;
  select * into v_pkg from gt_packages pk where pk.id = p_package for share;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được nhập số liệu';
  end if;

  -- 4. Shift; 5. date; 6. note.
  v_shift := nullif(btrim(normalize(p_shift, NFC)), '');
  if v_shift is null or v_shift not in ('day', 'night') then
    raise exception 'Ca không hợp lệ';
  end if;
  perform gt_assert_entry_date(v_pkg, p_work_date);
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if length(v_note) > 1000 then
    raise exception 'Ghi chú tối đa 1000 ký tự';
  end if;

  -- 7. Headcounts: a role of the package; a whole number 0..1000; an
  -- indirect role names no item, a direct role a leaf of the package; one
  -- row per (role, item).
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (rows)';
  end if;
  for v_e in
    select x.value from jsonb_array_elements(p_rows) with ordinality as x(value, ord) order by x.ord
  loop
    if jsonb_typeof(v_e) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (rows)';
    end if;
    v_rid := gt_json_uuid(v_e, 'role_id', null);
    if v_rid is null then
      raise exception 'Dữ liệu không hợp lệ (role_id)';
    end if;
    select r.name, r.kind into v_rname, v_rkind from gt_roles r where r.id = v_rid and r.package_id = p_package;
    if not found then
      raise exception 'Không tìm thấy vai trò';
    end if;
    v_j := v_e -> 'headcount';
    if v_j is null or jsonb_typeof(v_j) <> 'number' then
      raise exception 'Số người của «%» phải là số nguyên từ 0 đến 1000', v_rname;
    end if;
    v_num := (v_j #>> '{}')::numeric;
    if v_num < 0 or v_num > 1000 or v_num <> trunc(v_num) then
      raise exception 'Số người của «%» phải là số nguyên từ 0 đến 1000', v_rname;
    end if;
    v_iid := gt_json_uuid(v_e, 'item_id', null);
    if v_rkind = 'indirect' and v_iid is not null then
      raise exception 'Vai trò «%» là gián tiếp, không gắn hạng mục', v_rname;
    end if;
    if v_rkind = 'direct' and v_iid is null then
      raise exception 'Vai trò «%» là trực tiếp, chọn hạng mục', v_rname;
    end if;
    if v_iid is not null and not exists (
      select 1 from gt_items i where i.id = v_iid and i.package_id = p_package and i.mode is not null
    ) then
      raise exception 'Chọn hạng mục lá của gói';
    end if;
    v_key := v_rid::text || ':' || coalesce(v_iid::text, '');
    if v_key = any (r_keys) then
      raise exception 'Vai trò «%» bị trùng', v_rname;
    end if;
    r_keys := array_append(r_keys, v_key);
    r_roles := array_append(r_roles, v_rid);
    r_items := array_append(r_items, v_iid);
    r_counts := array_append(r_counts, v_num::int);
  end loop;

  -- 8. Overtime: a leaf of the package, 0..9999.99 hours with at most 2
  -- decimals, once per leaf.
  if p_overtime is null or jsonb_typeof(p_overtime) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (overtime)';
  end if;
  for v_e in
    select x.value from jsonb_array_elements(p_overtime) with ordinality as x(value, ord) order by x.ord
  loop
    if jsonb_typeof(v_e) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (overtime)';
    end if;
    v_iid := gt_json_uuid(v_e, 'item_id', null);
    if v_iid is null or not exists (
      select 1 from gt_items i where i.id = v_iid and i.package_id = p_package and i.mode is not null
    ) then
      raise exception 'Chọn hạng mục lá của gói';
    end if;
    v_j := v_e -> 'hours';
    if v_j is null or jsonb_typeof(v_j) <> 'number' then
      raise exception 'Giờ tăng ca phải từ 0 đến 9999,99';
    end if;
    v_num := (v_j #>> '{}')::numeric;
    if v_num < 0 or v_num > 9999.99 or v_num <> round(v_num, 2) then
      raise exception 'Giờ tăng ca phải từ 0 đến 9999,99';
    end if;
    if v_iid = any (o_items) then
      raise exception 'Hạng mục bị trùng ở giờ tăng ca';
    end if;
    o_items := array_append(o_items, v_iid);
    o_hours := array_append(o_hours, v_num);
  end loop;

  -- 9. One writer per sheet at a time.
  perform pg_advisory_xact_lock(
    hashtextextended('manpower:' || p_package::text || ':' || p_work_date::text || ':' || v_shift, 0));

  -- 10. Zeros dropped; an empty sheet with a blank note is deleted (its
  -- rows cascade), otherwise the sheet is upserted and its rows replaced.
  if not exists (select 1 from unnest(r_counts) as x(n) where x.n > 0)
     and not exists (select 1 from unnest(o_hours) as x(h) where x.h > 0)
     and v_note is null then
    delete from gt_manpower_sheets s
    where s.package_id = p_package and s.work_date = p_work_date and s.shift = v_shift;
    return;
  end if;
  -- AM3-2: the saver is stamped even when only the rows change.
  select p.id, p.full_name into v_uid, v_uname from profiles p where p.id = auth.uid();
  insert into gt_manpower_sheets (package_id, work_date, shift, note)
  values (p_package, p_work_date, v_shift, coalesce(v_note, ''))
  on conflict (package_id, work_date, shift) do update
    set note = excluded.note, updated_at = now(), updated_by = v_uid, updated_by_name = v_uname;
  delete from gt_manpower m where m.package_id = p_package and m.work_date = p_work_date and m.shift = v_shift;
  delete from gt_overtime o where o.package_id = p_package and o.work_date = p_work_date and o.shift = v_shift;
  insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount)
  select p_package, p_work_date, v_shift, x.role_id, x.item_id, x.headcount
  from unnest(r_roles, r_items, r_counts) with ordinality as x(role_id, item_id, headcount, ord)
  where x.headcount > 0
  order by x.ord;
  insert into gt_overtime (package_id, work_date, shift, item_id, hours)
  select p_package, p_work_date, v_shift, x.item_id, x.hours
  from unnest(o_items, o_hours) with ordinality as x(item_id, hours, ord)
  where x.hours > 0
  order by x.ord;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Copy configuration and item delete (contract-p23 §2.6; replaced again
--    in 0060)
-- ---------------------------------------------------------------------------

-- gt_copy_config(p_target uuid, p_source uuid) returns int (items copied).
-- GT-PKG-3 (extended): the item tree (names, order, weights, modes, the
-- area of a percent item) and the steps, into a package without items, as
-- 0055; then the three settings (R3-SETTINGS) and the roles of the source.
-- The target's roles without headcounts are replaced by the source's
-- (name, kind, active) in source order; a target role with headcounts is
-- kept, after them, and a source role of the same name is not added
-- (gt_roles_name_key). Steps are copied through an id map (0060 maps the
-- paint systems onto it). Drawings, zones, plans, plan zones, manpower and
-- figures are never copied. Both package rows are locked in id order.
create or replace function gt_copy_config(p_target uuid, p_source uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_map   jsonb;
  v_steps jsonb;
  v_kept  uuid[];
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
  select count(*) into v_n from gt_items i where i.package_id = p_target;
  return v_n;
end;
$$;

-- gt_delete_item(p_id uuid) returns void. Deletes the item with its
-- subtree and steps (their plans and plan zones cascade); its zones become
-- unassigned. Refused when any item of the subtree has progress, or (0058)
-- manpower or overtime (CR3-4: those rows would cascade). The siblings are
-- renumbered 1..n; a parent left without children stays a group (mode
-- null, AM-7). The package row FOR UPDATE keeps a manpower save (FOR
-- SHARE) out.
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
-- 8. gt_items_assert_parent, replaced (AM3-4; replaced again in 0060)
-- ---------------------------------------------------------------------------
-- 0054's rule (no child under an item with zones, steps or progress), plus:
-- no child under a leaf with plans, plan zones, manpower or overtime (it
-- would become a group), and no mode change of a leaf with plan zones (a
-- plan zone needs a zones leaf). The trigger now also fires on UPDATE OF
-- mode, without its WHEN (an INSERT-or-UPDATE trigger's WHEN cannot read
-- OLD): a top-level insert returns at once.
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
     or exists (select 1 from gt_overtime o where o.package_id = new.package_id and o.item_id = new.parent_id) then
    raise exception 'Hạng mục đã có kế hoạch / nhân lực, không thể thêm hạng mục con hoặc đổi loại';
  end if;
  return new;
end;
$$;

revoke all on function gt_items_assert_parent() from public, anon, authenticated;

-- Same name, so the BEFORE triggers of gt_items keep their order
-- (assert_leaf_fields, assert_parent, set_level, stamp). CREATE OR REPLACE
-- (Postgres >= 14) rather than drop + create: SHARE ROW EXCLUSIVE on
-- gt_items, not ACCESS EXCLUSIVE, so reads go on during the deploy.
create or replace trigger gt_items_assert_parent
  before insert or update of mode on gt_items
  for each row execute function gt_items_assert_parent();

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------
revoke all on function gt_save_package_settings(uuid, numeric, numeric, numeric) from public, anon;
revoke all on function gt_save_plan(uuid, date, date, numeric) from public, anon;
revoke all on function gt_clear_plan_area(uuid) from public, anon;
revoke all on function gt_save_plan_zone(uuid, uuid, uuid, text, date, date, text, uuid[]) from public, anon;
revoke all on function gt_delete_plan_zone(uuid) from public, anon;
revoke all on function gt_save_role(uuid, uuid, text, text, boolean) from public, anon;
revoke all on function gt_reorder_roles(uuid, uuid[]) from public, anon;
revoke all on function gt_delete_role(uuid) from public, anon;
revoke all on function gt_save_manpower(uuid, date, text, jsonb, jsonb, text) from public, anon;
revoke all on function gt_copy_config(uuid, uuid) from public, anon;
revoke all on function gt_delete_item(uuid) from public, anon;
grant execute on function gt_save_package_settings(uuid, numeric, numeric, numeric) to authenticated;
grant execute on function gt_save_plan(uuid, date, date, numeric) to authenticated;
grant execute on function gt_clear_plan_area(uuid) to authenticated;
grant execute on function gt_save_plan_zone(uuid, uuid, uuid, text, date, date, text, uuid[]) to authenticated;
grant execute on function gt_delete_plan_zone(uuid) to authenticated;
grant execute on function gt_save_role(uuid, uuid, text, text, boolean) to authenticated;
grant execute on function gt_reorder_roles(uuid, uuid[]) to authenticated;
grant execute on function gt_delete_role(uuid) to authenticated;
grant execute on function gt_save_manpower(uuid, date, text, jsonb, jsonb, text) to authenticated;
grant execute on function gt_copy_config(uuid, uuid) to authenticated;
grant execute on function gt_delete_item(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Prove it
-- ---------------------------------------------------------------------------
-- Shape, then behaviour on probe rows rolled back (GTPRB). Probe accounts:
-- admin / gs (member of the probe project) / viewer / storekeeper /
-- contractor U1 (C1, given K and the done package KD) / U2 (C1, given only
-- K2, whose window is 0 days). The fixture is inserted as the migration
-- role with the admin's claims (stamps name it); every function call runs
-- as `authenticated` (SET ROLE inside the probe), as the app calls it, and
-- the checks read under RLS as the admin. K starts 20 days ago with the
-- default 3-day window. KT and KT2 are copy targets without items.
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
  no_mp      text := 'Bạn không có quyền nhập nhân lực gói thầu này';
  am34       text := 'Hạng mục đã có kế hoạch / nhân lực, không thể thêm hạng mục con hoặc đổi loại';
  rpcs       text[] := array[
    'public.gt_save_package_settings(uuid, numeric, numeric, numeric)',
    'public.gt_save_plan(uuid, date, date, numeric)', 'public.gt_clear_plan_area(uuid)',
    'public.gt_save_plan_zone(uuid, uuid, uuid, text, date, date, text, uuid[])', 'public.gt_delete_plan_zone(uuid)',
    'public.gt_save_role(uuid, uuid, text, text, boolean)', 'public.gt_reorder_roles(uuid, uuid[])',
    'public.gt_delete_role(uuid)', 'public.gt_save_manpower(uuid, date, text, jsonb, jsonb, text)',
    'public.gt_copy_config(uuid, uuid)', 'public.gt_delete_item(uuid)'];
  entry_fn   text := 'public.gt_assert_entry_date(public.gt_packages, date)';
  -- Probes: 1 admin, 2 gs (member), 3 viewer, 4 storekeeper, 5 U1, 6 U2.
  roles      text[] := array['admin', 'gs', 'viewer', 'storekeeper', 'contractor', 'contractor'];
  ids        uuid[] := '{}';
  uid        uuid;
  admin_id   uuid;
  admin_name text;
  u1         uuid;
  u2         uuid;
  prj        uuid;
  c1         uuid;
  pk         uuid;
  pkd        uuid;
  pk2        uuid;
  pkt        uuid;
  pkt2       uuid;
  d          uuid;
  d2         uuid;
  g          uuid;
  l1         uuid;
  l2         uuid;
  lp         uuid;
  lx         uuid;
  ly         uuid;
  ikd        uuid;
  s1         uuid;
  s2         uuid;
  t1         uuid;
  p1         uuid;
  q1         uuid;
  z1         uuid;
  z2         uuid;
  z3         uuid;
  z4         uuid;
  foreman    uuid;
  lineqc     uuid;
  supervisor uuid;
  blaster    uuid;
  painter    uuid;
  helper     uuid;
  rigger     uuid;
  f2         uuid;
  fd         uuid;
  fkt2       uuid;
  old_role   uuid;
  plan1      uuid;
  pza        uuid;
  pzb        uuid;
  pzc        uuid;
  res        uuid;
  mp1        jsonb;
  ot1        jsonb;
  mp2        jsonb;
  ot2        jsonb;
  -- One row of p_rows / p_overtime, for the refusals: format(rw, role,
  -- item, headcount), format(ow, item, hours); %s are JSON values.
  rw         text := '[{"role_id": %s, "item_id": %s, "headcount": %s}]';
  ow         text := '[{"item_id": %s, "hours": %s}]';
begin
  -- Shape: nine new client functions and the two replaced ones, pinned
  -- volatile security definer, anon no, authenticated yes; the entry-date
  -- helper internal.
  foreach f in array rpcs loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(f) and prosecdef and provolatile = 'v'
      and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0058: % is not a pinned volatile security definer function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0058: % has the wrong grants', f;
    end if;
  end loop;
  select count(*) into n from pg_proc
  where oid = to_regprocedure(entry_fn) and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 1 then
    raise exception '0058: gt_assert_entry_date is missing, unpinned or security definer';
  end if;
  if has_function_privilege('anon', entry_fn, 'execute') or has_function_privilege('authenticated', entry_fn, 'execute') then
    raise exception '0058: anon or authenticated can execute gt_assert_entry_date';
  end if;
  -- Every gt_ function pinned and one overload each (gt_copy_config and
  -- gt_delete_item keep their 0055 signatures); the definer set is the
  -- twenty-six of 0054-0056 and these nine.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0058: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) o;
  if n <> 0 then
    raise exception '0058: % gt_ function name(s) have more than one overload', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%' and prosecdef;
  if n <> 35 then
    raise exception '0058: % gt_ security definer functions, expected 35', n;
  end if;
  -- AM3-4: gt_items_assert_parent a pinned invoker no client role executes,
  -- its trigger enabled, BEFORE ROW INSERT OR UPDATE OF mode, without WHEN.
  if not exists (
    select 1 from pg_proc
    where oid = to_regprocedure('public.gt_items_assert_parent()') and not prosecdef
      and proconfig @> array['search_path=public, pg_temp']
  ) or has_function_privilege('anon', 'public.gt_items_assert_parent()', 'execute')
     or has_function_privilege('authenticated', 'public.gt_items_assert_parent()', 'execute') then
    raise exception '0058: gt_items_assert_parent is not a pinned invoker revoked from the client roles';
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
    raise exception '0058: trigger gt_items_assert_parent is not BEFORE ROW INSERT OR UPDATE OF mode';
  end if;

  begin
    -- Probe accounts.
    for i in 1 .. 6 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0058_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0058_probe_' || i || '_' || suffix, '0058 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    admin_name := '0058 probe 1 ' || suffix;
    u1 := ids[5];
    u2 := ids[6];

    -- The fixture, written as the admin. K: group G with zones leaves L1
    -- (S1, S2; zones Z1, Z2) and L2 (T1; zone Z3) on drawing D, percent
    -- leaf LP (P1), an unassigned zone Z4 on drawing D2. KD (done): percent
    -- leaf IKD (Q1). K2: a 0-day window. KT, KT2: no items; KT2 also has a
    -- role «Old» and a sheet with Foreman 1 and Old 2.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    insert into projects (name, code) values ('0058 probe', '__0058_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, ids[2]);
    insert into gt_contractors (name) values ('0058 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1), (u2, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0058_K_' || suffix, '0058 probe K', today - 20, today + 30)
    returning id into pk;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date, status)
    values (prj, c1, '__0058_KD_' || suffix, '0058 probe KD', today - 20, today, 'done')
    returning id into pkd;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date, edit_window_days)
    values (prj, c1, '__0058_K2_' || suffix, '0058 probe K2', today - 20, today + 30, 0)
    returning id into pk2;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0058_KT_' || suffix, '0058 probe KT', today, today + 30)
    returning id into pkt;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0058_KT2_' || suffix, '0058 probe KT2', today - 5, today + 30)
    returning id into pkt2;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1), (pkd, u1), (pk2, u2);
    insert into gt_drawings (package_id, seq, name) values (pk, 1, 'D') returning id into d;
    insert into gt_drawings (package_id, seq, name) values (pk, 2, 'D2') returning id into d2;
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, null, 1, 'G', 0.5)
      returning id into g;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
      values (pk, g, 1, 'L1', 0.5, 'zones', d) returning id into l1;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
      values (pk, g, 2, 'L2', 0.5, 'zones', d) returning id into l2;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 2, 'LP', 0.5, 'percent', 100) returning id into lp;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pkd, null, 1, 'IKD', 1, 'percent', 10) returning id into ikd;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l1, 1, 'S1', 0.5, '#1F77B4') returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l1, 2, 'S2', 0.5, '#FF7F0E') returning id into s2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, l2, 1, 'T1', 1, '#1F77B4') returning id into t1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pk, lp, 1, 'P1', 1, '#1F77B4') returning id into p1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
      values (pkd, ikd, 1, 'Q1', 1, '#1F77B4') returning id into q1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, l1, 'Z1', 0, 0, 0.25, 0.25, 10) returning id into z1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, l1, 'Z2', 0.25, 0, 0.25, 0.25, 10) returning id into z2;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, l2, 'Z3', 0.5, 0, 0.25, 0.25, 10) returning id into z3;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d2, null, 'Z4', 0, 0, 0.25, 0.25, 10) returning id into z4;
    select r.id into foreman from gt_roles r where r.package_id = pk and r.name = 'Foreman';
    select r.id into lineqc from gt_roles r where r.package_id = pk and r.name = 'Line QC';
    select r.id into supervisor from gt_roles r where r.package_id = pk and r.name = 'Supervisor';
    select r.id into blaster from gt_roles r where r.package_id = pk and r.name = 'Blaster';
    select r.id into painter from gt_roles r where r.package_id = pk and r.name = 'Painter';
    select r.id into helper from gt_roles r where r.package_id = pk and r.name = 'Helper';
    select r.id into f2 from gt_roles r where r.package_id = pk2 and r.name = 'Foreman';
    select r.id into fd from gt_roles r where r.package_id = pkd and r.name = 'Foreman';
    select r.id into fkt2 from gt_roles r where r.package_id = pkt2 and r.name = 'Foreman';
    insert into gt_roles (package_id, name, kind, seq) values (pkt2, 'Old', 'indirect', 7) returning id into old_role;
    insert into gt_manpower_sheets (package_id, work_date, shift) values (pkt2, today, 'day');
    insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount)
      values (pkt2, today, 'day', fkt2, null, 1), (pkt2, today, 'day', old_role, null, 2);
    perform set_config('role', 'authenticated', true);

    -- Settings (R3-SETTINGS).
    perform gt_save_package_settings(pk, 10, 7.5, 12);
    if not exists (
      select 1 from gt_packages
      where id = pk and hours_per_shift = 10 and warn_pct = 7.5 and thinner_norm_pct = 12 and updated_by = admin_id
    ) then
      raise exception '0058: gt_save_package_settings did not write 10 / 7.5 / 12';
    end if;

    -- Plans (GT-PLAN-1/2): one per step, overwritten; a null area is never
    -- a 0; an end after the package end is accepted.
    plan1 := gt_save_plan(s1, today - 5, today + 5, 100.004);
    if not exists (
      select 1 from gt_plans
      where id = plan1 and package_id = pk and item_id = l1 and step_id = s1 and start_date = today - 5
        and end_date = today + 5 and planned_area_m2 = 100 and created_by = admin_id
    ) then
      raise exception '0058: gt_save_plan did not create the plan of S1';
    end if;
    res := gt_save_plan(s1, today - 6, today + 100, null);
    if res is distinct from plan1
       or not exists (select 1 from gt_plans
                      where id = plan1 and start_date = today - 6 and end_date = today + 100
                        and planned_area_m2 is null)
       or (select count(*) from gt_plans where step_id = s1) <> 1 then
      raise exception '0058: gt_save_plan did not overwrite the plan of S1';
    end if;
    perform gt_save_plan(s2, today - 20, today, 0);
    if not exists (select 1 from gt_plans where step_id = s2 and planned_area_m2 = 0) then
      raise exception '0058: a planned area of 0 was not stored as 0';
    end if;
    perform gt_clear_plan_area(s2);
    if not exists (select 1 from gt_plans where step_id = s2 and planned_area_m2 is null and start_date = today - 20) then
      raise exception '0058: gt_clear_plan_area did not set the area back to null';
    end if;
    perform gt_save_plan(p1, today, today + 10, null);

    -- Plan zones (GT-PLAN-3): A on S1 (Z1, Z2; colour lower-cased, zones
    -- deduplicated), B on S2 (Z1: another step), A replaced by A2 (Z2 only),
    -- which frees Z1 for C on S1.
    pza := gt_save_plan_zone(null, d, s1, ' A ', today, today + 5, '#AABBCC', array[z2, z1, z1, null]);
    if not exists (
      select 1 from gt_plan_zones
      where id = pza and package_id = pk and drawing_id = d and item_id = l1 and step_id = s1 and name = 'A'
        and color = '#aabbcc' and start_date = today and end_date = today + 5
    ) or (select string_agg(z.code, ',' order by z.code)
          from gt_plan_zone_members m join gt_zones z on z.id = m.zone_id
          where m.plan_zone_id = pza and m.step_id = s1 and m.package_id = pk) is distinct from 'Z1,Z2' then
      raise exception '0058: gt_save_plan_zone did not create plan zone A with Z1, Z2';
    end if;
    pzb := gt_save_plan_zone(null, d, s2, 'B', today, today + 5, null, array[z1]);
    res := gt_save_plan_zone(pza, d, s1, 'A2', today + 1, today + 6, null, array[z2]);
    if res is distinct from pza
       or not exists (select 1 from gt_plan_zones
                      where id = pza and name = 'A2' and color is null and start_date = today + 1
                        and end_date = today + 6)
       or (select string_agg(z.code, ',' order by z.code)
           from gt_plan_zone_members m join gt_zones z on z.id = m.zone_id
           where m.plan_zone_id = pza) is distinct from 'Z2' then
      raise exception '0058: gt_save_plan_zone did not replace plan zone A';
    end if;
    pzc := gt_save_plan_zone(null, d, s1, 'C', today, today, '#00FF00', array[z1]);
    if (select count(*) from gt_plan_zone_members where zone_id = z1) <> 2
       or not exists (select 1 from gt_plan_zones where id = pzc and color = '#00ff00') then
      raise exception '0058: Z1 could not join plan zone C of S1 after A let it go';
    end if;

    -- Roles (GT-MP-1): Rigger appended (seq 7), then renamed, made
    -- indirect (no headcount yet) and inactive.
    rigger := gt_save_role(null, pk, ' Rigger ', 'direct', null);
    if not exists (
      select 1 from gt_roles
      where id = rigger and package_id = pk and name = 'Rigger' and kind = 'direct' and seq = 7 and active
    ) then
      raise exception '0058: gt_save_role did not append Rigger';
    end if;
    res := gt_save_role(rigger, pk, 'Rigger 2', 'indirect', false);
    if res is distinct from rigger
       or not exists (select 1 from gt_roles
                      where id = rigger and name = 'Rigger 2' and kind = 'indirect' and seq = 7 and not active) then
      raise exception '0058: gt_save_role did not update Rigger';
    end if;

    -- Manpower (GT-MP-2): U1 saves today's day sheet (zeros dropped, an
    -- inactive role accepted), then replaces it; the admin re-saves the same
    -- content and is stamped (AM3-2).
    mp1 := jsonb_build_array(
      jsonb_build_object('role_id', painter, 'item_id', l1, 'headcount', 3),
      jsonb_build_object('role_id', foreman, 'item_id', null, 'headcount', 2),
      jsonb_build_object('role_id', helper, 'item_id', l2, 'headcount', 0),
      jsonb_build_object('role_id', rigger, 'item_id', null, 'headcount', 1));
    ot1 := jsonb_build_array(jsonb_build_object('item_id', l1, 'hours', 2), jsonb_build_object('item_id', l2, 'hours', 0));
    mp2 := jsonb_build_array(
      jsonb_build_object('role_id', blaster, 'item_id', l2, 'headcount', 4),
      jsonb_build_object('role_id', foreman, 'item_id', null, 'headcount', 2));
    ot2 := jsonb_build_array(jsonb_build_object('item_id', l1, 'hours', 1.5));
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    perform gt_save_manpower(pk, today, 'day', mp1, ot1, ' ca ngày ');
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if (select string_agg(r.name || ':' || coalesce(it.name, '-') || ':' || m.headcount, ',' order by r.name)
        from gt_manpower m join gt_roles r on r.id = m.role_id left join gt_items it on it.id = m.item_id
        where m.package_id = pk and m.work_date = today and m.shift = 'day')
       is distinct from 'Foreman:-:2,Painter:L1:3,Rigger 2:-:1'
       or (select string_agg(it.name || ':' || o.hours, ',')
           from gt_overtime o join gt_items it on it.id = o.item_id
           where o.package_id = pk and o.work_date = today and o.shift = 'day') is distinct from 'L1:2.00'
       or not exists (select 1 from gt_manpower_sheets
                      where package_id = pk and work_date = today and shift = 'day' and note = 'ca ngày'
                        and created_by = u1 and updated_by = u1) then
      raise exception '0058: U1''s first save of today''s day sheet is wrong';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    perform gt_save_manpower(pk, today, 'day', mp2, ot2, '');
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if (select string_agg(r.name || ':' || coalesce(it.name, '-') || ':' || m.headcount, ',' order by r.name)
        from gt_manpower m join gt_roles r on r.id = m.role_id left join gt_items it on it.id = m.item_id
        where m.package_id = pk and m.work_date = today and m.shift = 'day')
       is distinct from 'Blaster:L2:4,Foreman:-:2'
       or (select string_agg(it.name || ':' || o.hours, ',')
           from gt_overtime o join gt_items it on it.id = o.item_id
           where o.package_id = pk and o.work_date = today and o.shift = 'day') is distinct from 'L1:1.50'
       or not exists (select 1 from gt_manpower_sheets
                      where package_id = pk and work_date = today and shift = 'day' and note = ''
                        and updated_by = u1) then
      raise exception '0058: a re-save did not replace the sheet''s rows';
    end if;
    perform gt_save_manpower(pk, today, 'day', mp2, ot2, null);
    if not exists (
      select 1 from gt_manpower_sheets
      where package_id = pk and work_date = today and shift = 'day' and created_by = u1 and updated_by = admin_id
        and updated_by_name = admin_name
    ) or (select count(*) from gt_manpower where package_id = pk and work_date = today and shift = 'day') <> 2 then
      raise exception '0058: re-saving the same content did not stamp the admin (AM3-2)';
    end if;
    -- U1: a night sheet, then all zeros and a blank note (deleted); a
    -- note-only sheet, then an empty save (deleted); the window's first day;
    -- an empty save where there is no sheet (nothing happens).
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    perform gt_save_manpower(pk, today - 1, 'night',
                             jsonb_build_array(jsonb_build_object('role_id', painter, 'item_id', l1, 'headcount', 2)),
                             '[]', null);
    if (select count(*) from gt_manpower where package_id = pk and work_date = today - 1 and shift = 'night') <> 1 then
      raise exception '0058: U1 could not save yesterday''s night sheet';
    end if;
    perform gt_save_manpower(pk, today - 1, 'night',
                             jsonb_build_array(jsonb_build_object('role_id', painter, 'item_id', l1, 'headcount', 0)),
                             jsonb_build_array(jsonb_build_object('item_id', l1, 'hours', 0)), '  ');
    if exists (select 1 from gt_manpower_sheets where package_id = pk and work_date = today - 1 and shift = 'night')
       or exists (select 1 from gt_manpower where package_id = pk and work_date = today - 1) then
      raise exception '0058: an all-zero save with a blank note did not delete the sheet';
    end if;
    perform gt_save_manpower(pk, today - 2, 'day', '[]', '[]', 'chỉ ghi chú');
    if not exists (select 1 from gt_manpower_sheets
                   where package_id = pk and work_date = today - 2 and shift = 'day' and note = 'chỉ ghi chú') then
      raise exception '0058: a note-only sheet was not saved';
    end if;
    perform gt_save_manpower(pk, today - 2, 'day', '[]', '[]', null);
    if exists (select 1 from gt_manpower_sheets where package_id = pk and work_date = today - 2) then
      raise exception '0058: an empty save did not delete the note-only sheet';
    end if;
    perform gt_save_manpower(pk, today - 3, 'day',
                             jsonb_build_array(jsonb_build_object('role_id', foreman, 'item_id', null, 'headcount', 1)),
                             '[]', null);
    if not exists (select 1 from gt_manpower_sheets where package_id = pk and work_date = today - 3) then
      raise exception '0058: U1 could not save on the first day of the window';
    end if;
    perform gt_save_manpower(pk, today - 3, 'day', '[]', '[]', null);
    perform gt_save_manpower(pk, today - 1, 'day', '[]', '[]', null);
    -- The admin: outside the window (then deleted) and on the done package.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    perform gt_save_manpower(pk, today - 10, 'day',
                             jsonb_build_array(jsonb_build_object('role_id', painter, 'item_id', lp, 'headcount', 1)),
                             '[]', null);
    if not exists (select 1 from gt_manpower where package_id = pk and work_date = today - 10 and item_id = lp) then
      raise exception '0058: the admin could not save outside the contractor window';
    end if;
    perform gt_save_manpower(pk, today - 10, 'day', '[]', '[]', null);
    perform gt_save_manpower(pkd, today, 'night',
                             jsonb_build_array(jsonb_build_object('role_id', fd, 'item_id', null, 'headcount', 1)),
                             '[]', null);
    if not exists (select 1 from gt_manpower where package_id = pkd and work_date = today and shift = 'night')
       or (select string_agg(work_date::text || shift, ',') from gt_manpower_sheets where package_id = pk)
          is distinct from today::text || 'day' then
      raise exception '0058: the admin''s saves left the wrong sheets';
    end if;

    -- Refusals: {caller, call, sqlstate, message}. K (start today - 20, 3-day
    -- window) has today's day sheet with Blaster L2 4, Foreman 2 and OT L1
    -- 1.5; plan zone A2 (S1, Z2), B (S2, Z1), C (S1, Z1).
    checks := array[
      -- Settings.
      ['1', format('select gt_save_package_settings(%L, 8, 5, 10)', gen_random_uuid()), 'P0001',
       'Không tìm thấy gói thầu'],
      ['1', format('select gt_save_package_settings(%L, null, 5, 10)', pk), 'P0001',
       'Số giờ mỗi ca phải lớn hơn 0 và không quá 24'],
      ['1', format('select gt_save_package_settings(%L, 0.004, 5, 10)', pk), 'P0001',
       'Số giờ mỗi ca phải lớn hơn 0 và không quá 24'],
      ['1', format('select gt_save_package_settings(%L, 24.01, 5, 10)', pk), 'P0001',
       'Số giờ mỗi ca phải lớn hơn 0 và không quá 24'],
      ['1', format('select gt_save_package_settings(%L, 8, null, 10)', pk), 'P0001', 'Ngưỡng cảnh báo phải từ 0 đến 100'],
      ['1', format('select gt_save_package_settings(%L, 8, -0.01, 10)', pk), 'P0001', 'Ngưỡng cảnh báo phải từ 0 đến 100'],
      ['1', format('select gt_save_package_settings(%L, 8, 100.01, 10)', pk), 'P0001', 'Ngưỡng cảnh báo phải từ 0 đến 100'],
      ['1', format('select gt_save_package_settings(%L, 8, 5, null)', pk), 'P0001', 'Định mức thinner phải từ 0 đến 100'],
      ['1', format('select gt_save_package_settings(%L, 8, 5, 100.5)', pk), 'P0001', 'Định mức thinner phải từ 0 đến 100'],
      -- Plans.
      ['1', format('select gt_save_plan(%L, %L, %L, null)', gen_random_uuid(), today, today), 'P0001',
       'Không tìm thấy bước'],
      ['1', format('select gt_save_plan(%L, null, %L, null)', s2, today), 'P0001', 'Chọn ngày bắt đầu và ngày kết thúc'],
      ['1', format('select gt_save_plan(%L, %L, null, null)', s2, today), 'P0001', 'Chọn ngày bắt đầu và ngày kết thúc'],
      ['1', format('select gt_save_plan(%L, %L, %L, null)', s2, today, today - 1), 'P0001',
       'Ngày kết thúc không được trước ngày bắt đầu'],
      ['1', format('select gt_save_plan(%L, %L, %L, null)', s2, today - 21, today), 'P0001',
       'Ngày bắt đầu kế hoạch không được trước ngày bắt đầu gói (' || to_char(today - 20, 'DD/MM/YYYY') || ')'],
      ['1', format('select gt_save_plan(%L, %L, %L, -0.01)', s2, today, today), 'P0001', 'Diện tích kế hoạch không hợp lệ'],
      ['1', format('select gt_save_plan(%L, %L, %L, 10000000000)', s2, today, today), 'P0001',
       'Diện tích kế hoạch không hợp lệ'],
      ['1', format('select gt_clear_plan_area(%L)', t1), 'P0001', 'Bước chưa có kế hoạch'],
      -- Plan zones.
      ['1', format('select gt_save_plan_zone(%L, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   gen_random_uuid(), d, s1, 'X', today, today, array[z1]), 'P0001', 'Không tìm thấy zone kế hoạch'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   gen_random_uuid(), s1, 'X', today, today, array[z1]), 'P0001', 'Không tìm thấy bản vẽ'],
      ['1', format('select gt_save_plan_zone(%L, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   pza, d2, s1, 'A2', today, today, array[z2]), 'P0001', 'Không đổi được bản vẽ của zone kế hoạch'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, gen_random_uuid(), 'X', today, today, array[z1]), 'P0001', 'Không tìm thấy bước'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, q1, 'X', today, today, array[z1]), 'P0001', 'Không tìm thấy bước'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, p1, 'X', today, today, array[z1]), 'P0001', 'Zone kế hoạch chỉ dùng cho hạng mục theo zone'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, '  ', today, today, array[z1]), 'P0001', 'Nhập tên zone kế hoạch'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, repeat('x', 101), today, today, array[z1]), 'P0001', 'Tên zone kế hoạch tối đa 100 ký tự'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, ' c ', today, today, array[z1]), 'P0001', 'Zone kế hoạch «c» đã có ở bước này'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, null, %L, null, %L::uuid[])',
                   d, s1, 'X', today, array[z1]), 'P0001', 'Chọn ngày bắt đầu và ngày kết thúc'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, 'X', today, today - 1, array[z1]), 'P0001', 'Ngày kết thúc không được trước ngày bắt đầu'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, %L, %L::uuid[])',
                   d, s1, 'X', today, today, 'red', array[z1]), 'P0001', 'Màu zone kế hoạch không hợp lệ'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, %L, %L::uuid[])',
                   d, s1, 'X', today, today, '#1f77b4', array[z1]), 'P0001', 'Màu zone kế hoạch trùng màu bước «S1»'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, %L, %L::uuid[])',
                   d, s1, 'X', today, today, '#ff7f0e', array[z1]), 'P0001', 'Màu zone kế hoạch trùng màu bước «S2»'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, 'X', today, today, '{}'), 'P0001', 'Chọn ít nhất một zone'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, null)',
                   d, s1, 'X', today, today), 'P0001', 'Chọn ít nhất một zone'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, 'X', today, today, array(select gen_random_uuid() from generate_series(1, 2001))),
       'P0001', 'Tối đa 2000 zone một lần'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, 'X', today, today, array[z1, gen_random_uuid()]), 'P0001', 'Không tìm thấy zone'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s2, 'X', today, today, array[z3]), 'P0001', 'Zone Z3 không thuộc hạng mục này'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s2, 'X', today, today, array[z4]), 'P0001', 'Zone Z4 không thuộc hạng mục này'],
      ['1', format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   d, s1, 'X', today, today, array[z2]), 'P0001',
       'Zone Z2 đã thuộc zone kế hoạch «A2» của bước này'],
      ['1', format('select gt_save_plan_zone(%L, %L, %L, %L, %L, %L, null, %L::uuid[])',
                   pza, d, s1, 'A2', today, today, array[z1, z2]), 'P0001',
       'Zone Z1 đã thuộc zone kế hoạch «C» của bước này'],
      ['1', format('select gt_delete_plan_zone(%L)', gen_random_uuid()), 'P0001', 'Không tìm thấy zone kế hoạch'],
      -- Roles.
      ['1', format('select gt_save_role(null, %L, %L, %L, true)', gen_random_uuid(), 'X', 'direct'), 'P0001',
       'Không tìm thấy gói thầu'],
      ['1', format('select gt_save_role(%L, %L, %L, %L, true)', gen_random_uuid(), pk, 'X', 'direct'), 'P0001',
       'Không tìm thấy vai trò'],
      ['1', format('select gt_save_role(%L, %L, %L, %L, true)', fd, pk, 'X', 'indirect'), 'P0001',
       'Không tìm thấy vai trò'],
      ['1', format('select gt_save_role(null, %L, %L, %L, true)', pk, ' ', 'direct'), 'P0001', 'Nhập tên vai trò'],
      ['1', format('select gt_save_role(null, %L, %L, %L, true)', pk, repeat('x', 101), 'direct'), 'P0001',
       'Tên vai trò tối đa 100 ký tự'],
      ['1', format('select gt_save_role(null, %L, %L, %L, true)', pk, ' painter ', 'direct'), 'P0001',
       'Vai trò «painter» đã có'],
      ['1', format('select gt_save_role(null, %L, %L, %L, true)', pk, 'X', 'other'), 'P0001', 'Loại vai trò không hợp lệ'],
      ['1', format('select gt_save_role(null, %L, %L, null, true)', pk, 'X'), 'P0001', 'Loại vai trò không hợp lệ'],
      ['1', format('select gt_save_role(%L, %L, %L, %L, true)', blaster, pk, 'Blaster', 'indirect'), 'P0001',
       'Vai trò đã có số người, không đổi loại được'],
      ['1', format('select gt_reorder_roles(%L, %L::uuid[])', gen_random_uuid(), '{}'), 'P0001', 'Không tìm thấy gói thầu'],
      ['1', format('select gt_reorder_roles(%L, %L::uuid[])', pk, array[foreman]), 'P0001',
       'Danh sách vai trò đã thay đổi, tải lại rồi thử lại'],
      ['1', format('select gt_reorder_roles(%L, %L::uuid[])', pk,
                   array[foreman, foreman, supervisor, blaster, painter, helper, rigger]), 'P0001',
       'Danh sách vai trò đã thay đổi, tải lại rồi thử lại'],
      ['1', format('select gt_delete_role(%L)', gen_random_uuid()), 'P0001', 'Không tìm thấy vai trò'],
      ['1', format('select gt_delete_role(%L)', blaster), 'P0001',
       'Vai trò đã có số người, không xoá được; chuyển sang Ngưng dùng'],
      -- Item delete: L1 has overtime only, L2 headcounts, G both below it.
      ['1', format('select gt_delete_item(%L)', l1), 'P0001', 'Hạng mục đã có nhân lực, không xoá được'],
      ['1', format('select gt_delete_item(%L)', l2), 'P0001', 'Hạng mục đã có nhân lực, không xoá được'],
      ['1', format('select gt_delete_item(%L)', g), 'P0001', 'Hạng mục đã có nhân lực, không xoá được'],
      -- Manpower: package, shift, date, note.
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   gen_random_uuid(), today, 'day', '[]', '[]'), 'P0001', 'Không tìm thấy gói thầu'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pkd, today, 'day', '[]', '[]'), 'P0001', 'Gói đã hoàn thành, chỉ admin được nhập số liệu'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'evening', '[]', '[]'), 'P0001', 'Ca không hợp lệ'],
      ['5', format('select gt_save_manpower(%L, %L, null, %L::jsonb, %L::jsonb, null)',
                   pk, today, '[]', '[]'), 'P0001', 'Ca không hợp lệ'],
      ['5', format('select gt_save_manpower(%L, null, %L, %L::jsonb, %L::jsonb, null)',
                   pk, 'day', '[]', '[]'), 'P0001', 'Chọn ngày'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today + 1, 'day', '[]', '[]'), 'P0001', 'Ngày không được sau hôm nay'],
      ['1', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today + 1, 'day', '[]', '[]'), 'P0001', 'Ngày không được sau hôm nay'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today - 21, 'day', '[]', '[]'), 'P0001',
       'Ngày không được trước ngày bắt đầu gói (' || to_char(today - 20, 'DD/MM/YYYY') || ')'],
      ['1', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today - 21, 'day', '[]', '[]'), 'P0001',
       'Ngày không được trước ngày bắt đầu gói (' || to_char(today - 20, 'DD/MM/YYYY') || ')'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today - 4, 'day', '[]', '[]'), 'P0001', 'Chỉ được nhập trong 3 ngày gần nhất'],
      ['6', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, %L)',
                   pk2, today - 1, 'day', '[]', '[]', 'x'), 'P0001', 'Chỉ được nhập số liệu ngày hôm nay'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, %L)',
                   pk, today, 'day', '[]', '[]', repeat('x', 1001)), 'P0001', 'Ghi chú tối đa 1000 ký tự'],
      -- Manpower: headcount rows.
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '{}', '[]'), 'P0001', 'Dữ liệu không hợp lệ (rows)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, null, %L::jsonb, null)',
                   pk, today, 'day', '[]'), 'P0001', 'Dữ liệu không hợp lệ (rows)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[1]', '[]'), 'P0001', 'Dữ liệu không hợp lệ (rows)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, '"x"', 'null', 1), '[]'), 'P0001', 'Dữ liệu không hợp lệ (role_id)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, 'null', 'null', 1), '[]'), 'P0001', 'Dữ liệu không hợp lệ (role_id)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(f2), 'null', 1), '[]'), 'P0001', 'Không tìm thấy vai trò'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), to_jsonb(l1), -1), '[]'), 'P0001',
       'Số người của «Painter» phải là số nguyên từ 0 đến 1000'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), to_jsonb(l1), 1.5), '[]'), 'P0001',
       'Số người của «Painter» phải là số nguyên từ 0 đến 1000'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), to_jsonb(l1), 1001), '[]'), 'P0001',
       'Số người của «Painter» phải là số nguyên từ 0 đến 1000'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), to_jsonb(l1), '"3"'), '[]'), 'P0001',
       'Số người của «Painter» phải là số nguyên từ 0 đến 1000'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), 'null', 'null'), '[]'), 'P0001',
       'Số người của «Painter» phải là số nguyên từ 0 đến 1000'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), '"x"', 1), '[]'), 'P0001',
       'Dữ liệu không hợp lệ (item_id)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(foreman), to_jsonb(l1), 1), '[]'), 'P0001',
       'Vai trò «Foreman» là gián tiếp, không gắn hạng mục'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), 'null', 1), '[]'), 'P0001',
       'Vai trò «Painter» là trực tiếp, chọn hạng mục'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), to_jsonb(g), 1), '[]'), 'P0001',
       'Chọn hạng mục lá của gói'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', format(rw, to_jsonb(painter), to_jsonb(ikd), 1), '[]'), 'P0001',
       'Chọn hạng mục lá của gói'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day',
                   jsonb_build_array(jsonb_build_object('role_id', painter, 'item_id', l1, 'headcount', 1),
                                     jsonb_build_object('role_id', painter, 'item_id', l1, 'headcount', 0)),
                   '[]'), 'P0001', 'Vai trò «Painter» bị trùng'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day',
                   jsonb_build_array(jsonb_build_object('role_id', foreman, 'item_id', null, 'headcount', 1),
                                     jsonb_build_object('role_id', foreman, 'headcount', 2)),
                   '[]'), 'P0001', 'Vai trò «Foreman» bị trùng'],
      -- Manpower: overtime.
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]', '{}'), 'P0001', 'Dữ liệu không hợp lệ (overtime)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, null, null)',
                   pk, today, 'day', '[]'), 'P0001', 'Dữ liệu không hợp lệ (overtime)'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]', format(ow, to_jsonb(g), 1)), 'P0001', 'Chọn hạng mục lá của gói'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]', format(ow, 'null', 1)), 'P0001', 'Chọn hạng mục lá của gói'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]', format(ow, to_jsonb(l1), -1)), 'P0001', 'Giờ tăng ca phải từ 0 đến 9999,99'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]', format(ow, to_jsonb(l1), 10000)), 'P0001',
       'Giờ tăng ca phải từ 0 đến 9999,99'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]', format(ow, to_jsonb(l1), 1.234)), 'P0001',
       'Giờ tăng ca phải từ 0 đến 9999,99'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]', format(ow, to_jsonb(l1), '"2"')), 'P0001',
       'Giờ tăng ca phải từ 0 đến 9999,99'],
      ['5', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)',
                   pk, today, 'day', '[]',
                   jsonb_build_array(jsonb_build_object('item_id', l1, 'hours', 1),
                                     jsonb_build_object('item_id', l1, 'hours', 0))), 'P0001',
       'Hạng mục bị trùng ở giờ tăng ca']];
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
        raise exception '0058: % as % gave % % (expected % %)', chk[2], roles[who] || who, st, msg, chk[3], chk[4];
      end if;
    end loop;

    -- 42501: every configuration function refuses every caller but the
    -- admin (no caller, gs, viewer, storekeeper, U1, U2); gt_save_manpower
    -- refuses no caller, gs, viewer and storekeeper, U2 on K (a contractor
    -- of another package) and U1 once locked, though still given K.
    calls := array[
      format('select gt_save_package_settings(%L, 8, 5, 10)', pk),
      format('select gt_save_plan(%L, %L, %L, null)', s2, today, today),
      format('select gt_clear_plan_area(%L)', s1),
      format('select gt_save_plan_zone(null, %L, %L, %L, %L, %L, null, %L::uuid[])', d, s2, 'X', today, today, array[z2]),
      format('select gt_delete_plan_zone(%L)', pza),
      format('select gt_save_role(null, %L, %L, %L, true)', pk, 'X', 'direct'),
      format('select gt_reorder_roles(%L, %L::uuid[])', pk, '{}'),
      format('select gt_delete_role(%L)', rigger),
      format('select gt_copy_config(%L, %L)', pkt, pk),
      format('select gt_delete_item(%L)', lp)];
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
          raise exception '0058: % as % gave % %', v_call, coalesce(roles[who] || who, 'no caller'), st, msg;
        end if;
      end loop;
    end loop;
    v_call := format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, %L)', pk, today, 'night', '[]', '[]', 'x');
    perform set_config('role', me::text, true);
    update profiles set active = false where id = u1;
    perform set_config('role', 'authenticated', true);
    foreach who in array array[0, 2, 3, 4, 6, 5] loop
      if who = 0 then
        perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
      else
        perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', 'authenticated')::text, true),
                set_config('request.jwt.claim.sub', ids[who]::text, true);
      end if;
      st := null;
      msg := null;
      begin
        execute v_call;
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from '42501' or msg is distinct from no_mp then
        raise exception '0058: % as % gave % %', v_call,
          coalesce(roles[who] || who || case when who = 5 then ' (locked)' else '' end, 'no caller'), st, msg;
      end if;
    end loop;
    perform set_config('role', me::text, true);
    update profiles set active = true where id = u1;
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if (select string_agg(work_date::text || shift, ',') from gt_manpower_sheets where package_id = pk)
       is distinct from today::text || 'day'
       or (select count(*) from gt_manpower where package_id = pk) <> 2
       or (select count(*) from gt_plan_zones where package_id = pk) <> 3
       or (select count(*) from gt_roles where package_id = pk) <> 7
       or exists (select 1 from gt_items where package_id = pkt) then
      raise exception '0058: a refused call wrote something';
    end if;

    -- Roles: Rigger (no headcount any more) deleted; the rest reversed;
    -- Supervisor made inactive.
    perform gt_delete_role(rigger);
    perform gt_reorder_roles(pk, array[helper, painter, blaster, supervisor, lineqc, foreman]);
    perform gt_save_role(supervisor, pk, 'Supervisor', 'indirect', false);
    if (select string_agg(name || ':' || seq, ',' order by seq) from gt_roles where package_id = pk)
       is distinct from 'Helper:1,Painter:2,Blaster:3,Supervisor:4,Line QC:5,Foreman:6' then
      raise exception '0058: deleting Rigger and reversing the roles left the wrong order';
    end if;

    -- Copy configuration (GT-PKG-3 extended): into KT (six seeded roles, no
    -- headcount: all replaced) and into KT2 (Foreman and Old have
    -- headcounts: kept, after the copied ones; the source's Foreman is not
    -- added). Settings copied; plans, plan zones and manpower never.
    n := gt_copy_config(pkt, pk);
    if n <> 4
       or (select string_agg(it.name || '/' || st2.name || ':' || st2.seq || ':' || st2.color, ','
                             order by it.name, st2.seq)
           from gt_steps st2 join gt_items it on it.id = st2.item_id and it.package_id = pkt
           where st2.package_id = pkt)
          is distinct from 'L1/S1:1:#1F77B4,L1/S2:2:#FF7F0E,L2/T1:1:#1F77B4,LP/P1:1:#1F77B4'
       or (select string_agg(name || ':' || kind || ':' || seq || ':' || active, ',' order by seq)
           from gt_roles where package_id = pkt)
          is distinct from 'Helper:direct:1:true,Painter:direct:2:true,Blaster:direct:3:true,'
                           || 'Supervisor:indirect:4:false,Line QC:indirect:5:true,Foreman:indirect:6:true'
       or not exists (select 1 from gt_packages
                      where id = pkt and hours_per_shift = 10 and warn_pct = 7.5 and thinner_norm_pct = 12)
       or exists (select 1 from gt_plans where package_id = pkt)
       or exists (select 1 from gt_plan_zones where package_id = pkt)
       or exists (select 1 from gt_manpower_sheets where package_id = pkt) then
      raise exception '0058: gt_copy_config into KT copied % items, wrong roles, settings or figures', n;
    end if;
    n := gt_copy_config(pkt2, pk);
    if n <> 4
       or (select string_agg(name || ':' || kind || ':' || seq || ':' || active, ',' order by seq)
           from gt_roles where package_id = pkt2)
          is distinct from 'Helper:direct:1:true,Painter:direct:2:true,Blaster:direct:3:true,'
                           || 'Supervisor:indirect:4:false,Line QC:indirect:5:true,Foreman:indirect:6:true,'
                           || 'Old:indirect:7:true'
       or not exists (select 1 from gt_roles where id = fkt2 and seq = 6)
       or (select count(*) from gt_manpower where package_id = pkt2) <> 2 then
      raise exception '0058: gt_copy_config into KT2 did not keep the roles with headcounts after the copied ones';
    end if;

    -- Deletes: plan zone B (members cascade); LP and its plan (cascade).
    perform gt_delete_plan_zone(pzb);
    if exists (select 1 from gt_plan_zones where id = pzb)
       or exists (select 1 from gt_plan_zone_members where plan_zone_id = pzb) then
      raise exception '0058: gt_delete_plan_zone left the plan zone or its members';
    end if;
    perform gt_delete_item(lp);
    if exists (select 1 from gt_items where id = lp) or exists (select 1 from gt_plans where step_id = p1) then
      raise exception '0058: gt_delete_item of LP left the item or its plan';
    end if;
    -- K2 down to one role (each delete renumbers 1..n).
    v_ids := array(select id from gt_roles where package_id = pk2 order by seq limit 5);
    foreach res in array v_ids loop
      perform gt_delete_role(res);
    end loop;
    select id into res from gt_roles where package_id = pk2;
    if (select count(*) from gt_roles where package_id = pk2) <> 1
       or not exists (select 1 from gt_roles where id = res and seq = 1) then
      raise exception '0058: deleting five of six roles of K2 left the wrong roles';
    end if;

    -- AM3-3 and AM3-4, as the migration role (direct item writes): the last
    -- role; a mode change of a leaf with plan zones (L1); a child under a
    -- leaf with manpower only (LX) or overtime only (LY); 0054's rule still
    -- first (L2 has steps).
    perform set_config('role', me::text, true);
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 3, 'LX', 0.1, 'percent', 1) returning id into lx;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 4, 'LY', 0.1, 'percent', 1) returning id into ly;
    insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount)
      values (pk, today, 'day', painter, lx, 1);
    insert into gt_overtime (package_id, work_date, shift, item_id, hours) values (pk, today, 'day', ly, 1);
    checks := array[
      [format('select gt_delete_role(%L)', res), 'P0001', 'Gói phải còn ít nhất một vai trò'],
      [format('update gt_items set mode = %L where id = %L', 'percent', l1), 'P0001', am34],
      [format('insert into gt_items (package_id, parent_id, seq, name, weight) values (%L, %L, 1, %L, 1)', pk, lx, 'X'),
       'P0001', am34],
      [format('insert into gt_items (package_id, parent_id, seq, name, weight) values (%L, %L, 1, %L, 1)', pk, ly, 'Y'),
       'P0001', am34],
      [format('insert into gt_items (package_id, parent_id, seq, name, weight) values (%L, %L, 1, %L, 1)', pk, l2, 'Z'),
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
        raise exception '0058: % gave % % (expected % %)', chk[1], st, msg, chk[2], chk[3];
      end if;
    end loop;
    -- Still allowed: an update of L1 keeping its mode, a mode change of L2
    -- (no plan zone), a child under the group G.
    update gt_items set mode = 'zones', weight = 0.4 where id = l1;
    update gt_items set mode = 'percent' where id = l2;
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, g, 3, 'L3', 0.1);
    if not exists (select 1 from gt_items where id = l1 and mode = 'zones' and weight = 0.4)
       or not exists (select 1 from gt_items where id = l2 and mode = 'percent')
       or not exists (select 1 from gt_items where package_id = pk and parent_id = g and name = 'L3') then
      raise exception '0058: gt_items_assert_parent refused a write it must allow';
    end if;

    raise exception using errcode = 'GTPRB', message = '0058 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0058: the probe caller outlived its rollback';
  end if;
end $$;
