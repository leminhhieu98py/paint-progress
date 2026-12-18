-- 0062: Gói thầu -- Rv8 functions (spec 2026-12-17-rv8-goithau-san
-- R8-ROLE-2, R8-NAME, R8-RUL-5, R8-VT-4, R8-KPI; contract-rel5 §1.2, §1.3,
-- §1.6, §2.2, §3.1, §3.2, rulings CR5-1, CR5-8, CR5-9, CR5-10, CR5-13,
-- CR5-14, CR5-15).
--
-- What changes in what the admin, a contractor and now a GS write in the
-- contractor-package module: a GS of the package's project enters progress,
-- manpower and materials like a contractor (R8-ROLE-2); a progress update
-- carries waste hours and a reason, split over the zones of a multi-zone
-- save (R8-RUL-5) and kept on the first event of a percent save; the
-- admin's writes store no name (gt_actor_name, R8-NAME); a role has a
-- colour and a package its KPI colours; receipts and issues are saved as
-- multi-line slips (R8-VT-4); gt_copy_config copies the colours.
--
-- Apply order for the 5.0.0 release:
--   0061 -> 0062 -> 0063 -> 0064 -> app 5.0.0.
-- Window (migrations applied, app 4.1.0 still deployed): the 4.1.0 app
-- keeps reading correctly; contractors' Gói thầu entry and GS Sàn progress
-- entry keep working (every 4.1.0 RPC signature stays callable, new
-- parameters have defaults). Refused with a message until the deploy:
-- admin deck drawing / cell geometry / deck area editing, deck duplication's
-- drawing copy and the admin's KPI plan windows on Sàn. GS entry in Gói thầu
-- exists only in the 5.0.0 app.
-- 0063 rewrites every cells row once (layout_id): open GS screens receive one
-- realtime cells UPDATE per cell while it runs; apply it off-shift.
--
-- 0062 needs the columns, gt_actor_name() and gt_stamp() of 0061, and the
-- predicates and helpers of 0054-0060 (gt_can_read, gt_today, gt_lock,
-- gt_json_uuid, gt_json_num, gt_assert_work_date, gt_assert_entry_date,
-- gt_fmt_qty).
--
-- ---------------------------------------------------------------------------
-- Common to every function here (contract-rel5 §3.1; contract-p23 §2.0)
-- ---------------------------------------------------------------------------
--   * Caller check first, 42501. Entry (progress, manpower, receipts and
--     issues): the admin, an active contractor or an active GS
--     (is_contractor() / is_gs()), then, once the package is known,
--     gt_is_progress_writer(package): the admin, a contractor account given
--     the package, or a GS of the package's project. Messages unchanged
--     ('Bạn không có quyền cập nhật tiến độ / nhập nhân lực / nhập vật tư
--     gói thầu này'). Configuration (role, KPI colours, copy): the admin
--     only, 'Chỉ admin được cấu hình gói thầu'.
--   * A GS has the contractor's limits: a `done` package is read-only, the
--     entry and edit windows apply (only the admin is exempt).
--   * Names: event rows and undo stamps store gt_actor_name() (null for the
--     admin); every other row is named by gt_stamp (0061). *_by ids are
--     always the caller.
--   * security definer, search_path = public, pg_temp, volatile, one
--     overload; revoked from public and anon, executable by authenticated.
--     Argument names are the ones src/lib/goithauApi sends. A changed
--     signature is dropped and created again with defaulted new parameters,
--     so a 4.1.0 named-argument call still resolves.
--   * A rule violation raises P0001 with the Vietnamese message of the
--     contract, shown as is. Text inputs are trimmed and NFC-normalised;
--     blank is null.
--   * Locks as 0055-0060: the package row (FOR UPDATE for configuration,
--     FOR SHARE for entries), then gt_lock('item', id), then gt_lock('zone',
--     id) / gt_lock('material', id) ascending.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * gt_set_zone_steps and gt_set_item_pcts gain p_waste_hours (default 0)
--     and p_waste_reason (default null); gt_save_role gains p_color
--     (default null: a new role takes the palette, an update keeps its
--     colour). A 4.1.0 call names the old arguments only and still works.
--   * A 4.1.0 admin's progress events and undo stamps store no name.
--   * gt_copy_config (same signature) also copies the KPI colours and the
--     role colours.
-- Every other 4.1.0 function keeps its signature and behaviour.

-- db push runs the file in one extended-protocol transaction without a transaction block, where
-- SET LOCAL and LOCK TABLE are refused or ignored; inside a DO block both hold until commit.
do $$ begin perform set_config('lock_timeout', '10s', true); end $$;

-- ---------------------------------------------------------------------------
-- 1. Who writes entries (contract-rel5 §3.1, R8-ROLE-2)
-- ---------------------------------------------------------------------------
-- Who may record progress on a package (GT-ROLE-4): the admin, or an
-- active contractor account given this package by its own contractor.
-- 0062 (R8-ROLE-2): or a GS whose projects hold the package (the
-- gt_my_packages() GS half); the 0054 contractor clause verbatim.
create or replace function gt_is_progress_writer(p_package uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select is_admin() or exists (
    select 1
    from gt_package_accounts pa
    join gt_contractor_accounts ca on ca.user_id = pa.user_id
    join gt_packages pk on pk.id = pa.package_id and pk.contractor_id = ca.contractor_id
    join profiles p on p.id = pa.user_id
    where pa.package_id = p_package and pa.user_id = auth.uid() and p.active and p.role = 'contractor'
  ) or exists (
    select 1 from gt_packages pk
    where pk.id = p_package and is_gs() and pk.project_id in (select my_projects())
  );
$$;

revoke all on function gt_is_progress_writer(uuid) from public, anon;
grant execute on function gt_is_progress_writer(uuid) to authenticated;

comment on function gt_is_progress_writer(uuid) is
  'Gói thầu (0054): the caller may enter progress, manpower and materials on the package (admin, a contractor account given it) (0062: + a GS of its project).';

-- ---------------------------------------------------------------------------
-- 2. Progress (contract-rel5 §3.2, R8-RUL-5, CR5-8, CR5-9)
-- ---------------------------------------------------------------------------
-- Waste, checked after the note and before «Không có thay đổi»: hours
-- 0..9999.99 with at most 2 decimals; a reason (trimmed, NFC, at most 200
-- characters) required when the hours are above 0, dropped when they are 0.

drop function gt_set_zone_steps(uuid[], uuid, date, text);

-- gt_set_zone_steps(p_zones uuid[], p_step uuid, p_work_date date, p_note
--   text) returns jsonb {changed, skipped, batch_id}. Sets the current step
--   (null = Chưa bắt đầu) of one or many zones of ONE zones item, all or
--   nothing (GT-UPD-3). Choosing step k means steps 1..k done (GT-UPD-4);
--   a decrease is allowed. Zones already at p_step are skipped; the changed
--   ones get one event each, sharing one batch_id.
-- 0062: p_waste_hours / p_waste_reason (defaults 0 / null: a 4.1.0 call
--   still resolves), split over the CHANGED zones in insert order (code,
--   id) by cumulative rounding (R8-RUL-5, CR5-9): C_k = round(h x (a_1 +
--   .. + a_k) / A, 2), share_k = C_k - C_(k-1), a_k the zone area (A = 0:
--   every a_k = 1); Σ shares = h exactly, a zero share carries no reason.
--   A GS of the package's project writes too (R8-ROLE-2); the writer
--   check runs as soon as the package is known, before any zone or item
--   name is shown. Names through gt_actor_name() (R8-NAME).
create function gt_set_zone_steps(p_zones uuid[], p_step uuid, p_work_date date, p_note text,
                                  p_waste_hours numeric default 0, p_waste_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ids      uuid[];
  v_changed  uuid[];
  v_n_pkg    int;
  v_n_item   int;
  v_package  uuid;
  v_item_id  uuid;
  v_item     gt_items%rowtype;
  v_pkg      gt_packages%rowtype;
  v_step     gt_steps%rowtype;
  v_code     text;
  v_latest   date;
  v_note     text;
  v_h        numeric;
  v_r        text;
  v_area     numeric;
  v_den      numeric;
  v_lock     uuid;
  v_uname    text;
  v_n        int;
  v_batch    uuid := gen_random_uuid();
begin
  if not is_admin() and not is_contractor() and not is_gs() then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;

  -- 2. The zones, once each, ascending (the lock order).
  v_ids := array(
    select distinct x.id from unnest(p_zones) as x(id) where x.id is not null order by x.id);
  if cardinality(v_ids) = 0 then
    raise exception 'Chọn ít nhất một zone';
  end if;
  if cardinality(v_ids) > 500 then
    raise exception 'Tối đa 500 zone một lần';
  end if;

  -- 3. One package, one zones item.
  if (select count(*) from gt_zones z where z.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Không tìm thấy zone';
  end if;
  select count(distinct z.package_id), count(distinct z.item_id) into v_n_pkg, v_n_item
  from gt_zones z where z.id = any (v_ids);
  if v_n_pkg > 1 then
    raise exception 'Các zone phải cùng một hạng mục';
  end if;
  select z.package_id, z.item_id into v_package, v_item_id from gt_zones z where z.id = v_ids[1];
  -- 4. The caller writes this package (0062: checked as soon as the
  -- package is known, before a zone or item name is shown).
  if not gt_is_progress_writer(v_package) then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
  if v_n_item > 1 then
    raise exception 'Các zone phải cùng một hạng mục';
  end if;
  select z.code into v_code from gt_zones z where z.id = any (v_ids) and z.item_id is null order by z.code limit 1;
  if found then
    raise exception 'Zone % chưa gán hạng mục', v_code;
  end if;
  select * into v_item from gt_items i where i.id = v_item_id;
  if v_item.mode is distinct from 'zones' then
    raise exception using message = 'Hạng mục «' || v_item.name || '» cập nhật theo %, không cập nhật theo zone';
  end if;

  -- 4. The caller writes this package; 5. which is locked against a
  -- concurrent save / delete, and read-only for contractors once done.
  -- (0062: step 4 runs above; a GS has the contractor's limits.)
  select * into v_pkg from gt_packages pk where pk.id = v_package for share;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ';
  end if;

  -- 7. The item, then its zones. Read again under the locks: a zone
  -- re-assigned or removed, or the item switched to percent, since step 3.
  perform gt_lock('item', v_item_id);
  foreach v_lock in array v_ids loop
    perform gt_lock('zone', v_lock);
  end loop;
  if (select count(*) from gt_zones z where z.id = any (v_ids) and z.item_id = v_item_id) <> cardinality(v_ids)
     or not exists (select 1 from gt_items i where i.id = v_item_id and i.mode = 'zones') then
    raise exception 'Zone đã thay đổi, tải lại rồi thử lại';
  end if;

  -- 6. The target step, under the item lock (gt_save_item edits steps
  -- holding it).
  if p_step is not null then
    select * into v_step from gt_steps s where s.id = p_step and s.item_id = v_item_id;
    if not found then
      raise exception 'Bước không thuộc hạng mục này';
    end if;
  end if;

  -- 9. Zones already at the step are skipped: they are not written, so
  -- they do not hold the work date back either (controller ruling).
  v_changed := array(
    select z.id
    from gt_zones z
    left join gt_zone_states st on st.zone_id = z.id
    where z.id = any (v_ids) and st.step_id is distinct from p_step
    order by z.id);

  -- 8. Work date: not before the latest non-undone update of any zone
  -- written (the message names the zone holding it).
  select e.work_date, z.code into v_latest, v_code
  from gt_zone_events e
  join gt_zones z on z.id = e.zone_id
  where e.zone_id = any (v_changed) and e.undone_at is null
  order by e.work_date desc, z.code
  limit 1;
  perform gt_assert_work_date(v_pkg, p_work_date, 'Zone ' || v_code, v_latest);
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if length(v_note) > 1000 then
    raise exception 'Ghi chú tối đa 1000 ký tự';
  end if;
  -- 0062: the waste (contract-rel5 §3.2), after the note and before «Không
  -- có thay đổi»: hours 0..9999.99 with at most 2 decimals; a reason
  -- (trimmed, NFC, at most 200 characters) required above 0 hours, dropped
  -- at 0.
  v_h := coalesce(p_waste_hours, 0);
  if v_h < 0 or v_h > 9999.99 or v_h <> round(v_h, 2) then
    raise exception 'Giờ hao phí phải từ 0 đến 9999,99';
  end if;
  v_r := nullif(btrim(normalize(p_waste_reason, NFC)), '');
  if v_h > 0 and v_r is null then
    raise exception 'Chọn lý do hao phí';
  end if;
  if length(v_r) > 200 then
    raise exception 'Lý do hao phí tối đa 200 ký tự';
  end if;
  if v_h = 0 then
    v_r := null;
  end if;
  if cardinality(v_changed) = 0 then
    raise exception 'Không có thay đổi nào để lưu';
  end if;

  -- 10. One event per changed zone (from the state it leaves), then the
  -- states.
  -- 0062: each with its waste share (R8-RUL-5); the name through
  -- gt_actor_name() (none for the admin).
  select coalesce(sum(z.area_m2), 0) into v_area from gt_zones z where z.id = any (v_changed);
  v_den := case when v_area = 0 then cardinality(v_changed) else v_area end;
  v_uname := gt_actor_name();
  insert into gt_zone_events (package_id, zone_id, zone_code, item_id, batch_id, from_step_id, to_step_id,
                              from_step_name, to_step_name, from_seq, to_seq, area_m2, work_date, note,
                              created_by, created_by_name, waste_hours, waste_reason)
  select y.package_id, y.id, y.code, v_item_id, v_batch, y.from_step_id, p_step,
         y.from_step_name, v_step.name, y.from_seq, coalesce(v_step.seq, 0), y.area_m2, p_work_date,
         coalesce(v_note, ''), auth.uid(), v_uname, y.share, case when y.share > 0 then v_r end
  from (
    select x.package_id, x.id, x.code, x.area_m2, x.from_step_id, x.from_step_name, x.from_seq,
           round(v_h * x.cum / v_den, 2) - round(v_h * (x.cum - x.a) / v_den, 2) as share
    from (
      select z.package_id, z.id, z.code, z.area_m2, st.step_id as from_step_id, fs.name as from_step_name,
             coalesce(fs.seq, 0) as from_seq, w.a,
             sum(w.a) over (order by z.code, z.id rows between unbounded preceding and current row) as cum
      from gt_zones z
      left join gt_zone_states st on st.zone_id = z.id
      left join gt_steps fs on fs.id = st.step_id
      cross join lateral (select case when v_area = 0 then 1::numeric else z.area_m2 end as a) w
      where z.id = any (v_changed)
    ) x
  ) y
  order by y.code, y.id;
  get diagnostics v_n = row_count;
  insert into gt_zone_states (zone_id, package_id, step_id, work_date, note)
  select z.id, z.package_id, p_step, p_work_date, coalesce(v_note, '')
  from gt_zones z
  where z.id = any (v_changed)
  on conflict (zone_id) do update
    set step_id = excluded.step_id, work_date = excluded.work_date, note = excluded.note;
  return jsonb_build_object('changed', v_n, 'skipped', cardinality(v_ids) - v_n, 'batch_id', v_batch);
end;
$$;

-- gt_undo_zone_event(p_event bigint) returns void (GT-UPD-7). Undoes the
-- latest non-undone update of its zone: the event is stamped undone and
-- the zone goes back to the event's from-step, with the work date and note
-- of the zone's latest remaining update (none: null / '').
-- 0062: a GS of the package's project undoes too (R8-ROLE-2); the undo
-- stamp names the caller through gt_actor_name() (none for the admin).
create or replace function gt_undo_zone_event(p_event bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ev    gt_zone_events%rowtype;
  v_pkg   gt_packages%rowtype;
  v_state gt_zone_states%rowtype;
  v_last  gt_zone_events%rowtype;
begin
  if not is_admin() and not is_contractor() and not is_gs() then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
  -- An event of a package the caller does not read is not there for it.
  select * into v_ev from gt_zone_events e where e.id = p_event;
  if not found or not gt_can_read(v_ev.package_id) then
    raise exception 'Không tìm thấy lần cập nhật';
  end if;
  if not gt_is_progress_writer(v_ev.package_id) then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
  if v_ev.undone_at is not null then
    raise exception 'Lần cập nhật này đã được hoàn tác';
  end if;
  select * into v_pkg from gt_packages pk where pk.id = v_ev.package_id for share;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ';
  end if;

  -- Locks, then the event again (a concurrent undo of the same event).
  perform gt_lock('item', v_ev.item_id);
  perform gt_lock('zone', v_ev.zone_id);
  select * into v_ev from gt_zone_events e where e.id = p_event;
  if v_ev.undone_at is not null then
    raise exception 'Lần cập nhật này đã được hoàn tác';
  end if;
  if exists (
    select 1 from gt_zone_events e where e.zone_id = v_ev.zone_id and e.id > p_event and e.undone_at is null
  ) then
    raise exception 'Chỉ hoàn tác được lần cập nhật gần nhất của zone';
  end if;
  if not is_admin() and v_ev.work_date < gt_today() - v_pkg.edit_window_days then
    if v_pkg.edit_window_days = 0 then
      raise exception 'Chỉ hoàn tác được cập nhật ngày hôm nay';
    end if;
    raise exception 'Chỉ hoàn tác được cập nhật trong % ngày gần nhất', v_pkg.edit_window_days;
  end if;
  select * into v_state from gt_zone_states st where st.zone_id = v_ev.zone_id;
  if not found or v_state.step_id is distinct from v_ev.to_step_id then
    raise exception 'Zone đã thay đổi, tải lại rồi thử lại';
  end if;

  update gt_zone_events e
  set undone_at = now(), undone_by = auth.uid(), undone_by_name = gt_actor_name()
  where e.id = p_event;
  select * into v_last
  from gt_zone_events e
  where e.zone_id = v_ev.zone_id and e.undone_at is null
  order by e.id desc
  limit 1;
  update gt_zone_states st
  set step_id = v_ev.from_step_id, work_date = v_last.work_date, note = coalesce(v_last.note, '')
  where st.zone_id = v_ev.zone_id;
end;
$$;

drop function gt_set_item_pcts(uuid, jsonb, date, text);

-- gt_set_item_pcts(p_item uuid, p_pcts jsonb, p_work_date date, p_note
--   text) returns jsonb {changed, batch_id}. p_pcts = [{step_id, pct}], one
--   entry per step of the item; pct is the cumulative share of the item
--   area where the step is done, 0..100 with at most 2 decimals, never
--   above the previous step's (R-PCT). Steps whose % does not change are
--   skipped; the changed ones get one event each, sharing one batch_id.
-- 0062: p_waste_hours / p_waste_reason (defaults 0 / null: a 4.1.0 call
--   still resolves); the whole waste goes on the batch's first event
--   (lowest step seq), the others 0 / null (CR5-8; undo is per batch, so
--   totals stay right). A GS of the package's project writes too; the
--   writer check runs before the item's name is shown. Names through
--   gt_actor_name() (R8-NAME).
create function gt_set_item_pcts(p_item uuid, p_pcts jsonb, p_work_date date, p_note text,
                                 p_waste_hours numeric default 0, p_waste_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item   gt_items%rowtype;
  v_pkg    gt_packages%rowtype;
  v_e      jsonb;
  v_sid    uuid;
  v_pct    numeric;
  v_latest date;
  v_note   text;
  v_h      numeric;
  v_r      text;
  v_uname  text;
  v_n      int;
  v_batch  uuid := gen_random_uuid();
  r        record;
  k        int;
  e_ids    uuid[] := '{}';
  e_pcts   jsonb[] := '{}';
  s_ids    uuid[] := '{}';
  s_names  text[] := '{}';
  s_pcts   numeric[] := '{}';
begin
  if not is_admin() and not is_contractor() and not is_gs() then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;

  -- 2. A percent item.
  select * into v_item from gt_items i where i.id = p_item;
  if not found then
    raise exception 'Không tìm thấy hạng mục';
  end if;
  -- 3. The caller writes this package (0062: checked before the item's
  -- name is shown).
  if not gt_is_progress_writer(v_item.package_id) then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
  if v_item.mode is distinct from 'percent' then
    raise exception using message = 'Hạng mục «' || v_item.name || '» cập nhật theo zone, không nhập % được';
  end if;

  -- 3. The caller writes this package; locked, read-only for contractors
  -- once done. (0062: the writer check runs above; a GS has the
  -- contractor's limits.)
  select * into v_pkg from gt_packages pk where pk.id = v_item.package_id for share;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ';
  end if;

  -- 4. The item lock (gt_save_item edits mode, area and steps holding it);
  -- the item row again under it, the one the messages and snapshots use.
  perform gt_lock('item', p_item);
  select * into v_item from gt_items i where i.id = p_item;
  if not found or v_item.mode is distinct from 'percent' then
    raise exception 'Hạng mục đã thay đổi, tải lại rồi thử lại';
  end if;

  -- 5. The payload: every entry a step of the item, once; every step
  -- present; every % a number in 0..100 with at most 2 decimals.
  if p_pcts is null or jsonb_typeof(p_pcts) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (pcts)';
  end if;
  for v_e in
    select x.value from jsonb_array_elements(p_pcts) with ordinality as x(value, ord) order by x.ord
  loop
    if jsonb_typeof(v_e) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (pcts)';
    end if;
    v_sid := gt_json_uuid(v_e, 'step_id', null);
    if v_sid is null or not exists (select 1 from gt_steps s where s.id = v_sid and s.item_id = p_item) then
      raise exception 'Không tìm thấy bước';
    end if;
    if v_sid = any (e_ids) then
      raise exception 'Dữ liệu không hợp lệ (step_id)';
    end if;
    e_ids := array_append(e_ids, v_sid);
    e_pcts := array_append(e_pcts, v_e -> 'pct');
  end loop;
  for r in select s.name from gt_steps s where s.item_id = p_item and s.id <> all (e_ids) order by s.seq loop
    raise exception using message = 'Thiếu % của bước «' || r.name || '»';
  end loop;
  for r in
    select s.id, s.name, x.pct
    from gt_steps s
    join unnest(e_ids, e_pcts) as x(id, pct) on x.id = s.id
    where s.item_id = p_item
    order by s.seq
  loop
    if r.pct is null or jsonb_typeof(r.pct) <> 'number' then
      raise exception using message = '% của bước «' || r.name || '» phải từ 0 đến 100';
    end if;
    v_pct := (r.pct #>> '{}')::numeric;
    if v_pct < 0 or v_pct > 100 or v_pct <> round(v_pct, 2) then
      raise exception using message = '% của bước «' || r.name || '» phải từ 0 đến 100';
    end if;
    s_ids := array_append(s_ids, r.id);
    s_names := array_append(s_names, r.name);
    s_pcts := array_append(s_pcts, v_pct);
  end loop;

  -- 6. R-PCT: non-increasing by seq.
  for k in 2 .. cardinality(s_pcts) loop
    if s_pcts[k] > s_pcts[k - 1] then
      raise exception using message = '% ' || s_names[k] || ' không được lớn hơn % ' || s_names[k - 1];
    end if;
  end loop;

  -- 7. Work date: not before the item's latest non-undone save.
  select max(e.work_date) into v_latest from gt_pct_events e where e.item_id = p_item and e.undone_at is null;
  perform gt_assert_work_date(v_pkg, p_work_date, 'Hạng mục ' || v_item.name, v_latest);
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if length(v_note) > 1000 then
    raise exception 'Ghi chú tối đa 1000 ký tự';
  end if;

  -- 0062: the waste (contract-rel5 §3.2), after the note and before «Không
  -- có thay đổi»: hours 0..9999.99 with at most 2 decimals; a reason
  -- (trimmed, NFC, at most 200 characters) required above 0 hours, dropped
  -- at 0.
  v_h := coalesce(p_waste_hours, 0);
  if v_h < 0 or v_h > 9999.99 or v_h <> round(v_h, 2) then
    raise exception 'Giờ hao phí phải từ 0 đến 9999,99';
  end if;
  v_r := nullif(btrim(normalize(p_waste_reason, NFC)), '');
  if v_h > 0 and v_r is null then
    raise exception 'Chọn lý do hao phí';
  end if;
  if length(v_r) > 200 then
    raise exception 'Lý do hao phí tối đa 200 ký tự';
  end if;
  if v_h = 0 then
    v_r := null;
  end if;

  -- 8. Steps whose % (no row = 0) is unchanged are skipped.
  if not exists (
    select 1
    from unnest(s_ids, s_pcts) as x(id, pct)
    left join gt_item_pcts c on c.item_id = p_item and c.step_id = x.id
    where coalesce(c.pct, 0) <> x.pct
  ) then
    raise exception 'Không có thay đổi nào để lưu';
  end if;

  -- 9. One event per changed step (from the % it leaves), then the rows.
  -- 0062: the waste on the first (lowest seq) event (CR5-8); the name
  -- through gt_actor_name() (none for the admin).
  v_uname := gt_actor_name();
  insert into gt_pct_events (package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, to_pct,
                             area_m2, work_date, note, created_by, created_by_name, waste_hours, waste_reason)
  select v_item.package_id, p_item, y.id, v_batch, y.name, y.seq, y.from_pct, y.pct,
         v_item.area_m2, p_work_date, coalesce(v_note, ''), auth.uid(), v_uname,
         case when y.rn = 1 then v_h else 0 end, case when y.rn = 1 then v_r end
  from (
    select s.id, s.name, s.seq, coalesce(c.pct, 0) as from_pct, x.pct,
           row_number() over (order by s.seq) as rn
    from unnest(s_ids, s_pcts) as x(id, pct)
    join gt_steps s on s.id = x.id
    left join gt_item_pcts c on c.item_id = p_item and c.step_id = x.id
    where coalesce(c.pct, 0) <> x.pct
  ) y
  order by y.seq;
  get diagnostics v_n = row_count;
  insert into gt_item_pcts (item_id, step_id, package_id, pct, work_date)
  select p_item, x.id, v_item.package_id, x.pct, p_work_date
  from unnest(s_ids, s_pcts) as x(id, pct)
  left join gt_item_pcts c on c.item_id = p_item and c.step_id = x.id
  where coalesce(c.pct, 0) <> x.pct
  on conflict (item_id, step_id) do update
    set pct = excluded.pct, work_date = excluded.work_date;
  return jsonb_build_object('changed', v_n, 'batch_id', v_batch);
end;
$$;

-- gt_undo_pct_event(p_event bigint) returns void (GT-UPD-7, CR-17). Undoes
-- the whole save (batch) the event belongs to, which must be the item's
-- latest non-undone save: every step of the batch goes back to its from-%,
-- with the work date of that step's latest remaining save (none: the
-- batch's own). A whole batch at a time, so R-PCT still holds after it.
-- 0062: a GS of the package's project undoes too (R8-ROLE-2); the undo
-- stamp names the caller through gt_actor_name() (none for the admin).
create or replace function gt_undo_pct_event(p_event bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ev    gt_pct_events%rowtype;
  v_pkg   gt_packages%rowtype;
begin
  if not is_admin() and not is_contractor() and not is_gs() then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
  -- An event of a package the caller does not read is not there for it.
  select * into v_ev from gt_pct_events e where e.id = p_event;
  if not found or not gt_can_read(v_ev.package_id) then
    raise exception 'Không tìm thấy lần cập nhật';
  end if;
  if not gt_is_progress_writer(v_ev.package_id) then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
  if v_ev.undone_at is not null then
    raise exception 'Lần cập nhật này đã được hoàn tác';
  end if;
  select * into v_pkg from gt_packages pk where pk.id = v_ev.package_id for share;
  if v_pkg.status = 'done' and not is_admin() then
    raise exception 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ';
  end if;

  -- The item lock, then the event again (a concurrent undo of the batch).
  perform gt_lock('item', v_ev.item_id);
  select * into v_ev from gt_pct_events e where e.id = p_event;
  if v_ev.undone_at is not null then
    raise exception 'Lần cập nhật này đã được hoàn tác';
  end if;
  if exists (
    select 1 from gt_pct_events e
    where e.item_id = v_ev.item_id and e.undone_at is null
      and e.id > (select max(b.id) from gt_pct_events b where b.batch_id = v_ev.batch_id)
  ) then
    raise exception 'Chỉ hoàn tác được lần cập nhật gần nhất của hạng mục';
  end if;
  if not is_admin() and v_ev.work_date < gt_today() - v_pkg.edit_window_days then
    if v_pkg.edit_window_days = 0 then
      raise exception 'Chỉ hoàn tác được cập nhật ngày hôm nay';
    end if;
    raise exception 'Chỉ hoàn tác được cập nhật trong % ngày gần nhất', v_pkg.edit_window_days;
  end if;
  if exists (
    select 1
    from gt_pct_events b
    left join gt_item_pcts c on c.item_id = b.item_id and c.step_id = b.step_id
    where b.batch_id = v_ev.batch_id and coalesce(c.pct, 0) <> b.to_pct
  ) then
    raise exception 'Hạng mục đã thay đổi, tải lại rồi thử lại';
  end if;

  update gt_pct_events e
  set undone_at = now(), undone_by = auth.uid(), undone_by_name = gt_actor_name()
  where e.batch_id = v_ev.batch_id;
  update gt_item_pcts c
  set pct = b.from_pct,
      work_date = coalesce(
        (select e.work_date from gt_pct_events e
         where e.item_id = c.item_id and e.step_id = c.step_id and e.undone_at is null
         order by e.id desc
         limit 1),
        b.work_date)
  from gt_pct_events b
  where b.batch_id = v_ev.batch_id and c.item_id = b.item_id and c.step_id = b.step_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Manpower (contract-rel5 §2.2, §3.2; contract-p23 §2.5)
-- ---------------------------------------------------------------------------

-- gt_save_manpower(p_package, p_work_date, p_shift, p_rows, p_overtime,
--   p_note) returns void. p_rows = [{role_id, item_id|null, headcount}],
--   p_overtime = [{item_id, hours}]: the sheet's COMPLETE new content (one
--   sheet per date x shift; a night shift belongs to the day it starts).
--   Zeros are dropped (only non-zero rows are stored, R3-LOAD); nothing left
--   and a blank note deletes the sheet (CR3-19). Inactive roles are
--   accepted (CR3-20).
-- 0062: a GS of the package's project writes too (R8-ROLE-2); a re-save
--   by the admin keeps the stored updated_by / updated_by_name (R8-NAME;
--   gt_stamp of 0061 is the belt).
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
  r_keys   text[] := '{}';
  r_roles  uuid[] := '{}';
  r_items  uuid[] := '{}';
  r_counts int[] := '{}';
  o_items  uuid[] := '{}';
  o_hours  numeric[] := '{}';
begin
  -- 1. The caller: the admin or an active contractor (0062: or an active GS).
  if not is_admin() and not is_contractor() and not is_gs() then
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
  -- 0062 (R8-NAME): not the admin, who keeps the stored editor; the insert
  -- branch is named by gt_stamp.
  insert into gt_manpower_sheets (package_id, work_date, shift, note)
  values (p_package, p_work_date, v_shift, coalesce(v_note, ''))
  on conflict (package_id, work_date, shift) do update
    set note = excluded.note, updated_at = now(),
        updated_by = case when is_admin() then gt_manpower_sheets.updated_by else auth.uid() end,
        updated_by_name = case when is_admin() then gt_manpower_sheets.updated_by_name else gt_actor_name() end;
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
-- 4. Receipts and issues (contract-rel5 §3.1, §3.2, R8-VT-4, CR5-14, CR5-15)
-- ---------------------------------------------------------------------------

-- gt_save_receipt(p_id, p_package, p_work_date, p_material, p_qty,
--   p_slip_no, p_note) returns uuid. Creates (p_id null) or edits a
--   receipt. An inactive material takes no new receipt (CR3-20); an edit
--   that lowers, moves or re-dates a receipt may not take the stock of its
--   former material below 0.
-- 0062: a GS of the package's project writes too (R8-ROLE-2); a line
-- edit keeps its slip_id and slip_no.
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
  -- 1. The caller: the admin or an active contractor (0062: or an active GS).
  if not is_admin() and not is_contractor() and not is_gs() then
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
-- 0062: a GS of the package's project writes too (R8-ROLE-2); a line
-- edit keeps its slip_id and slip_no.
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
  if not is_admin() and not is_contractor() and not is_gs() then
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
-- 0062: a GS of the package's project writes too (R8-ROLE-2); a line
-- edit keeps its slip_id and slip_no.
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
  -- 1. The caller: the admin or an active contractor (0062: or an active GS).
  if not is_admin() and not is_contractor() and not is_gs() then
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
-- 0062: a GS of the package's project writes too (R8-ROLE-2); a line
-- edit keeps its slip_id and slip_no.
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
  if not is_admin() and not is_contractor() and not is_gs() then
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

-- gt_save_receipt_slip(p_package, p_work_date, p_slip_no, p_note, p_lines)
--   returns jsonb {slip_id, ids}. p_lines = [{material_id, qty}] in screen
--   order: one receipt per line, all with one new slip_id, the date, slip
--   number and note. Every line message is prefixed «Dòng <n>: »; a
--   material twice is refused (CR5-15). All or nothing.
create function gt_save_receipt_slip(p_package uuid, p_work_date date, p_slip_no text, p_note text,
                                     p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pkg   gt_packages%rowtype;
  v_mat   gt_materials%rowtype;
  v_slip  text;
  v_note  text;
  v_e     jsonb;
  v_ord   bigint;
  v_label text;
  v_mid   uuid;
  v_qty   numeric;
  v_dup   int;
  v_lock  uuid;
  v_id    uuid;
  v_sid   uuid := gen_random_uuid();
  k       int;
  m_ids   uuid[] := '{}';
  q_vals  numeric[] := '{}';
  v_ids   uuid[] := '{}';
begin
  -- 1. The caller.
  if not is_admin() and not is_contractor() and not is_gs() then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;

  -- 2. The package, written by this caller; locked; done.
  perform 1 from gt_packages pk where pk.id = p_package;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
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

  -- 3. The date; 4. slip number and note.
  perform gt_assert_entry_date(v_pkg, p_work_date);
  v_slip := nullif(btrim(normalize(p_slip_no, NFC)), '');
  if length(v_slip) > 50 then
    raise exception 'Số phiếu tối đa 50 ký tự';
  end if;
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if length(v_note) > 1000 then
    raise exception 'Ghi chú tối đa 1000 ký tự';
  end if;

  -- 5. The lines.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (lines)';
  end if;
  if jsonb_array_length(p_lines) = 0 then
    raise exception 'Thêm ít nhất một dòng vật tư';
  end if;
  if jsonb_array_length(p_lines) > 100 then
    raise exception 'Tối đa 100 dòng một phiếu';
  end if;

  -- The materials of the lines, ascending, before any material state or
  -- paint system is read (AM3-10: gt_save_paint_system checks issues under
  -- the material lock). A silent pass: a malformed or foreign line is left
  -- to the per-line checks below, which keep their messages and order.
  foreach v_lock in array array(
    select distinct m.id
    from jsonb_array_elements(p_lines) as x(value)
    join gt_materials m
      on m.package_id = p_package
     and m.id = case when jsonb_typeof(x.value) = 'object'
                          and btrim(x.value ->> 'material_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     then btrim(x.value ->> 'material_id')::uuid end
    order by m.id)
  loop
    perform gt_lock('material', v_lock);
  end loop;

  -- 6. Each line, in order.
  for v_e, v_ord in
    select x.value, x.ord from jsonb_array_elements(p_lines) with ordinality as x(value, ord) order by x.ord
  loop
    v_label := 'Dòng ' || v_ord || ': ';
    if jsonb_typeof(v_e) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ (lines)', v_label;
    end if;
    v_mid := gt_json_uuid(v_e, 'material_id', v_label);
    if v_mid is null then
      raise exception '%Chọn vật tư', v_label;
    end if;
    select * into v_mat from gt_materials m where m.id = v_mid and m.package_id = p_package;
    if not found then
      raise exception '%Không tìm thấy vật tư', v_label;
    end if;
    if not v_mat.active then
      raise exception '%Vật tư «%» đã ngưng dùng', v_label, v_mat.name;
    end if;
    v_dup := array_position(m_ids, v_mid);
    if v_dup is not null then
      raise exception '%Vật tư «%» bị trùng với dòng %', v_label, v_mat.name, v_dup;
    end if;
    v_qty := gt_json_num(v_e, 'qty', v_label);
    if v_qty is null or v_qty <= 0 then
      raise exception '%Số lượng phải lớn hơn 0', v_label;
    end if;
    if v_qty <> round(v_qty, 3) then
      raise exception '%Số lượng tối đa 3 chữ số thập phân', v_label;
    end if;
    if v_qty > 99999999999.999 then
      raise exception '%Số lượng quá lớn', v_label;
    end if;
    m_ids := array_append(m_ids, v_mid);
    q_vals := array_append(q_vals, v_qty);
  end loop;

  -- 7. The materials were locked above, before the lines were read.

  -- 8. The lines, in order, under one slip.
  for k in 1 .. cardinality(m_ids) loop
    insert into gt_receipts (package_id, work_date, material_id, qty, slip_no, note, slip_id)
    values (p_package, p_work_date, m_ids[k], q_vals[k], v_slip, coalesce(v_note, ''), v_sid)
    returning id into v_id;
    v_ids := array_append(v_ids, v_id);
  end loop;
  return jsonb_build_object('slip_id', v_sid, 'ids', to_jsonb(v_ids));
end;
$$;

-- gt_save_issue_slip(p_package, p_work_date, p_slip_no, p_item, p_note,
--   p_lines) returns jsonb {slip_id, ids}. p_item null = «Chung cả gói»
--   for every line; p_lines = [{material_id, step_id|null, qty}] in screen
--   order. Each line's step is resolved as gt_save_issue does (GT-STK-3);
--   the same material on the same resolved step twice is refused (CR5-15);
--   no line may take its material's stock below 0, counting the earlier
--   lines of the slip (GT-STK-5). All or nothing.
create function gt_save_issue_slip(p_package uuid, p_work_date date, p_slip_no text, p_item uuid, p_note text,
                                   p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pkg   gt_packages%rowtype;
  v_mat   gt_materials%rowtype;
  v_slip  text;
  v_note  text;
  v_e     jsonb;
  v_ord   bigint;
  v_label text;
  v_mid   uuid;
  v_sin   uuid;
  v_step  uuid;
  v_steps uuid[];
  v_qty   numeric;
  v_avail numeric;
  v_lock  uuid;
  v_id    uuid;
  v_sid   uuid := gen_random_uuid();
  j       int;
  k       int;
  m_ids   uuid[] := '{}';
  s_ids   uuid[] := '{}';
  q_vals  numeric[] := '{}';
  v_ids   uuid[] := '{}';
begin
  -- 1. The caller.
  if not is_admin() and not is_contractor() and not is_gs() then
    raise exception 'Bạn không có quyền nhập vật tư gói thầu này' using errcode = '42501';
  end if;

  -- 2. The package, written by this caller; locked; done.
  perform 1 from gt_packages pk where pk.id = p_package;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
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

  -- 3. The date; 4. slip number and note.
  perform gt_assert_entry_date(v_pkg, p_work_date);
  v_slip := nullif(btrim(normalize(p_slip_no, NFC)), '');
  if length(v_slip) > 50 then
    raise exception 'Số phiếu tối đa 50 ký tự';
  end if;
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if length(v_note) > 1000 then
    raise exception 'Ghi chú tối đa 1000 ký tự';
  end if;

  -- 5. The lines.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (lines)';
  end if;
  if jsonb_array_length(p_lines) = 0 then
    raise exception 'Thêm ít nhất một dòng vật tư';
  end if;
  if jsonb_array_length(p_lines) > 100 then
    raise exception 'Tối đa 100 dòng một phiếu';
  end if;

  -- The target: a leaf of the package or none; its lock (against a paint
  -- system save of its steps), then the materials' (order: package, item,
  -- materials ascending, as gt_save_issue, AM3-12), before the steps are
  -- resolved.
  if p_item is not null and not exists (
    select 1 from gt_items i where i.id = p_item and i.package_id = p_package and i.mode is not null
  ) then
    raise exception 'Chọn hạng mục lá của gói';
  end if;
  if p_item is not null then
    perform gt_lock('item', p_item);
  end if;

  -- The materials of the lines, ascending, before any material state or
  -- paint system is read (AM3-10: gt_save_paint_system checks issues under
  -- the material lock). A silent pass: a malformed or foreign line is left
  -- to the per-line checks below, which keep their messages and order.
  foreach v_lock in array array(
    select distinct m.id
    from jsonb_array_elements(p_lines) as x(value)
    join gt_materials m
      on m.package_id = p_package
     and m.id = case when jsonb_typeof(x.value) = 'object'
                          and btrim(x.value ->> 'material_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     then btrim(x.value ->> 'material_id')::uuid end
    order by m.id)
  loop
    perform gt_lock('material', v_lock);
  end loop;

  -- 6. Each line, in order.
  for v_e, v_ord in
    select x.value, x.ord from jsonb_array_elements(p_lines) with ordinality as x(value, ord) order by x.ord
  loop
    v_label := 'Dòng ' || v_ord || ': ';
    if jsonb_typeof(v_e) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ (lines)', v_label;
    end if;
    v_mid := gt_json_uuid(v_e, 'material_id', v_label);
    v_sin := gt_json_uuid(v_e, 'step_id', v_label);
    if v_mid is null then
      raise exception '%Chọn vật tư', v_label;
    end if;
    select * into v_mat from gt_materials m where m.id = v_mid and m.package_id = p_package;
    if not found then
      raise exception '%Không tìm thấy vật tư', v_label;
    end if;
    if not v_mat.active then
      raise exception '%Vật tư «%» đã ngưng dùng', v_label, v_mat.name;
    end if;
    -- The step (GT-STK-3), as gt_save_issue step 8.
    if v_mat.grp = 'paint'
       and exists (select 1 from gt_paint_systems ps where ps.package_id = p_package and ps.paint_id = v_mid) then
      if p_item is null then
        raise exception '%Sơn này thuộc hệ sơn, chọn hạng mục', v_label;
      end if;
      v_steps := array(
        select ps.step_id from gt_paint_systems ps
        where ps.package_id = p_package and ps.item_id = p_item and ps.paint_id = v_mid
        order by ps.step_id);
      if cardinality(v_steps) = 0 then
        raise exception '%Sơn này không thuộc hệ sơn của hạng mục', v_label;
      end if;
      if cardinality(v_steps) = 1 then
        if v_sin is not null and v_sin <> v_steps[1] then
          raise exception '%Lớp không dùng sơn này', v_label;
        end if;
        v_step := v_steps[1];
      else
        if v_sin is null then
          raise exception '%Chọn lớp sơn', v_label;
        end if;
        if not (v_sin = any (v_steps)) then
          raise exception '%Lớp không dùng sơn này', v_label;
        end if;
        v_step := v_sin;
      end if;
    else
      if v_sin is not null then
        raise exception '%Chỉ sơn thuộc hệ sơn mới chọn lớp', v_label;
      end if;
      v_step := null;
    end if;
    for j in 1 .. coalesce(cardinality(m_ids), 0) loop
      if m_ids[j] = v_mid and s_ids[j] is not distinct from v_step then
        raise exception '%Vật tư «%» bị trùng với dòng %', v_label, v_mat.name, j;
      end if;
    end loop;
    v_qty := gt_json_num(v_e, 'qty', v_label);
    if v_qty is null or v_qty <= 0 then
      raise exception '%Số lượng phải lớn hơn 0', v_label;
    end if;
    if v_qty <> round(v_qty, 3) then
      raise exception '%Số lượng tối đa 3 chữ số thập phân', v_label;
    end if;
    if v_qty > 99999999999.999 then
      raise exception '%Số lượng quá lớn', v_label;
    end if;
    m_ids := array_append(m_ids, v_mid);
    s_ids := array_append(s_ids, v_step);
    q_vals := array_append(q_vals, v_qty);
  end loop;

  -- 7. The materials were locked above (after the item), before the lines
  -- were read; the stock is read under them.

  -- 8. The stock (GT-STK-5), line by line: what the material holds less
  -- the earlier lines of the slip on it.
  for k in 1 .. cardinality(m_ids) loop
    select * into v_mat from gt_materials m where m.id = m_ids[k];
    v_avail := (select coalesce(sum(r.qty), 0) from gt_receipts r where r.material_id = m_ids[k])
               - (select coalesce(sum(x.qty), 0) from gt_issues x where x.material_id = m_ids[k])
               - (select coalesce(sum(y.q), 0)
                    from unnest(m_ids[1:k - 1], q_vals[1:k - 1]) as y(m, q)
                   where y.m = m_ids[k]);
    if q_vals[k] > v_avail then
      raise exception 'Dòng %: Xuất vượt tồn: còn % %', k, gt_fmt_qty(v_avail), v_mat.unit;
    end if;
  end loop;

  -- 9. The lines, in order, under one slip.
  for k in 1 .. cardinality(m_ids) loop
    insert into gt_issues (package_id, work_date, item_id, step_id, material_id, qty, note, slip_id, slip_no)
    values (p_package, p_work_date, p_item, s_ids[k], m_ids[k], q_vals[k], coalesce(v_note, ''), v_sid, v_slip)
    returning id into v_id;
    v_ids := array_append(v_ids, v_id);
  end loop;
  return jsonb_build_object('slip_id', v_sid, 'ids', to_jsonb(v_ids));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Configuration (contract-rel5 §3.2, CR5-12, CR5-13)
-- ---------------------------------------------------------------------------

drop function gt_save_role(uuid, uuid, text, text, boolean);

-- gt_save_role(p_id, p_package, p_name, p_kind, p_active) returns uuid.
-- Create (p_id null, appended last) or update a role; p_active null means
-- active. A role with headcounts keeps its kind; an inactive role stays
-- valid on a sheet (CR3-20).
-- 0062: p_color text default null (CR5-12): '#rrggbb' in any case, stored
-- lowercase; null on a create = the palette colour of the new seq (the
-- gt_roles_default_color trigger), null on an update = the colour stays.
create function gt_save_role(p_id uuid, p_package uuid, p_name text, p_kind text, p_active boolean,
                             p_color text default null)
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
  v_c    text;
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
  v_c := lower(nullif(btrim(p_color), ''));
  if v_c is not null and v_c !~ '^#[0-9a-f]{6}$' then
    raise exception 'Màu vai trò không hợp lệ';
  end if;
  if p_id is null then
    insert into gt_roles (package_id, name, kind, seq, active, color)
    values (p_package, v_name, v_kind,
            (select coalesce(max(r.seq), 0) + 1 from gt_roles r where r.package_id = p_package),
            coalesce(p_active, true), v_c)
    returning id into v_id;
  else
    update gt_roles r
    set name = v_name, kind = v_kind, active = coalesce(p_active, true), color = coalesce(v_c, r.color)
    where r.id = p_id;
  end if;
  return v_id;
end;
$$;

-- gt_save_package_kpi_colors(p_package, p_plan, p_actual) returns void. The
-- KPI chart colours of a package: '#rrggbb' (any case, stored lowercase);
-- null or blank = the app's default (a reset).
create function gt_save_package_kpi_colors(p_package uuid, p_plan text, p_actual text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan   text;
  v_actual text;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  v_plan := lower(nullif(btrim(p_plan), ''));
  if v_plan is not null and v_plan !~ '^#[0-9a-f]{6}$' then
    raise exception 'Màu kế hoạch không hợp lệ';
  end if;
  v_actual := lower(nullif(btrim(p_actual), ''));
  if v_actual is not null and v_actual !~ '^#[0-9a-f]{6}$' then
    raise exception 'Màu thực hiện không hợp lệ';
  end if;
  update gt_packages pk
  set kpi_plan_color = v_plan, kpi_actual_color = v_actual
  where pk.id = p_package;
end;
$$;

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
-- 0062: the KPI colours come with the three settings (CR5-13) and each
-- copied role takes its source role's colour.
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
  -- The settings (0062: and the KPI colours).
  update gt_packages t
  set hours_per_shift = s.hours_per_shift, warn_pct = s.warn_pct, thinner_norm_pct = s.thinner_norm_pct,
      kpi_plan_color = s.kpi_plan_color, kpi_actual_color = s.kpi_actual_color
  from gt_packages s
  where t.id = p_target and s.id = p_source;
  -- The roles: the target's unused ones go, the source's come in source
  -- order (temporary seq), then the target's are numbered 1..n -- the
  -- copied ones first, the kept ones after in their own order. (0062: with
  -- the source role's colour.)
  delete from gt_roles r
  where r.package_id = p_target
    and not exists (select 1 from gt_manpower m where m.package_id = p_target and m.role_id = r.id);
  v_kept := array(select r.id from gt_roles r where r.package_id = p_target);
  insert into gt_roles (package_id, name, kind, seq, active, color)
  select p_target, s.name, s.kind, row_number() over (order by s.seq, s.id), s.active, s.color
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

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------
revoke all on function gt_set_zone_steps(uuid[], uuid, date, text, numeric, text) from public, anon;
revoke all on function gt_undo_zone_event(bigint) from public, anon;
revoke all on function gt_set_item_pcts(uuid, jsonb, date, text, numeric, text) from public, anon;
revoke all on function gt_undo_pct_event(bigint) from public, anon;
revoke all on function gt_save_manpower(uuid, date, text, jsonb, jsonb, text) from public, anon;
revoke all on function gt_save_receipt(uuid, uuid, date, uuid, numeric, text, text) from public, anon;
revoke all on function gt_delete_receipt(uuid) from public, anon;
revoke all on function gt_save_issue(uuid, uuid, date, uuid, uuid, uuid, numeric, text) from public, anon;
revoke all on function gt_delete_issue(uuid) from public, anon;
revoke all on function gt_save_receipt_slip(uuid, date, text, text, jsonb) from public, anon;
revoke all on function gt_save_issue_slip(uuid, date, text, uuid, text, jsonb) from public, anon;
revoke all on function gt_save_role(uuid, uuid, text, text, boolean, text) from public, anon;
revoke all on function gt_save_package_kpi_colors(uuid, text, text) from public, anon;
revoke all on function gt_copy_config(uuid, uuid) from public, anon;
grant execute on function gt_set_zone_steps(uuid[], uuid, date, text, numeric, text) to authenticated;
grant execute on function gt_undo_zone_event(bigint) to authenticated;
grant execute on function gt_set_item_pcts(uuid, jsonb, date, text, numeric, text) to authenticated;
grant execute on function gt_undo_pct_event(bigint) to authenticated;
grant execute on function gt_save_manpower(uuid, date, text, jsonb, jsonb, text) to authenticated;
grant execute on function gt_save_receipt(uuid, uuid, date, uuid, numeric, text, text) to authenticated;
grant execute on function gt_delete_receipt(uuid) to authenticated;
grant execute on function gt_save_issue(uuid, uuid, date, uuid, uuid, uuid, numeric, text) to authenticated;
grant execute on function gt_delete_issue(uuid) to authenticated;
grant execute on function gt_save_receipt_slip(uuid, date, text, text, jsonb) to authenticated;
grant execute on function gt_save_issue_slip(uuid, date, text, uuid, text, jsonb) to authenticated;
grant execute on function gt_save_role(uuid, uuid, text, text, boolean, text) to authenticated;
grant execute on function gt_save_package_kpi_colors(uuid, text, text) to authenticated;
grant execute on function gt_copy_config(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Prove it
-- ---------------------------------------------------------------------------
-- Shape, then behaviour on probe rows rolled back (GTPRB). Probe accounts:
-- 1 admin / 2 gs (member of the probe project P) / 3 gs2 (member of
-- another project only) / 4 contractor U1 (C1, given K). The fixture is
-- written as the migration role with the admin's claims; every function
-- call runs as `authenticated` (SET ROLE inside the probe) with its
-- caller's claims, as the app calls it; the checks read as the migration
-- role. K (of P) starts 10 days ago: a zones leaf LZ on drawing D (steps
-- S1, S2; zones A1..A3 of 10 m², B1 30, B2 50, B3 20 m²), a percent leaf LP
-- (100 m², steps P1, P2), an unassigned zone C1, materials M1, M2, M3
-- (other) and the paint PA (in the paint systems of P1 and P2). KD (of P,
-- done): a percent leaf IKD (step K1). KT: a copy target without items.
do $$
declare
  n          int;
  f          text;
  msg        text;
  st         text;
  i          int;
  who        int;
  me         name := current_user;
  suffix     text := replace(gen_random_uuid()::text, '-', '');
  today      date := gt_today();
  no_right   text := 'Bạn không có quyền cập nhật tiến độ gói thầu này';
  no_mp      text := 'Bạn không có quyền nhập nhân lực gói thầu này';
  no_stk     text := 'Bạn không có quyền nhập vật tư gói thầu này';
  no_cfg     text := 'Chỉ admin được cấu hình gói thầu';
  rpcs       text[] := array[
    'public.gt_set_zone_steps(uuid[], uuid, date, text, numeric, text)', 'public.gt_undo_zone_event(bigint)',
    'public.gt_set_item_pcts(uuid, jsonb, date, text, numeric, text)', 'public.gt_undo_pct_event(bigint)',
    'public.gt_save_manpower(uuid, date, text, jsonb, jsonb, text)',
    'public.gt_save_receipt(uuid, uuid, date, uuid, numeric, text, text)', 'public.gt_delete_receipt(uuid)',
    'public.gt_save_issue(uuid, uuid, date, uuid, uuid, uuid, numeric, text)', 'public.gt_delete_issue(uuid)',
    'public.gt_save_receipt_slip(uuid, date, text, text, jsonb)',
    'public.gt_save_issue_slip(uuid, date, text, uuid, text, jsonb)',
    'public.gt_save_role(uuid, uuid, text, text, boolean, text)',
    'public.gt_save_package_kpi_colors(uuid, text, text)', 'public.gt_copy_config(uuid, uuid)'];
  writers    text[] := array[
    'gt_set_zone_steps', 'gt_undo_zone_event', 'gt_set_item_pcts', 'gt_undo_pct_event', 'gt_save_manpower',
    'gt_save_receipt', 'gt_delete_receipt', 'gt_save_issue', 'gt_delete_issue', 'gt_save_receipt_slip',
    'gt_save_issue_slip'];
  roles      text[] := array['admin', 'gs', 'gs', 'contractor'];
  ids        uuid[] := '{}';
  uid        uuid;
  admin_id   uuid;
  gs_id      uuid;
  gs_name    text;
  u1         uuid;
  u1_name    text;
  prj        uuid;
  prj2       uuid;
  c1         uuid;
  pk         uuid;
  pkt        uuid;
  d          uuid;
  lz         uuid;
  lp         uuid;
  s1         uuid;
  s2         uuid;
  p1         uuid;
  p2         uuid;
  a1         uuid;
  a2         uuid;
  a3         uuid;
  b1         uuid;
  b2         uuid;
  b3         uuid;
  m1         uuid;
  m2         uuid;
  pa         uuid;
  m3         uuid;
  zc         uuid;
  pkd        uuid;
  ikd        uuid;
  k1         uuid;
  lk         bigint;
  foreman    uuid;
  res        jsonb;
  calls      text[];
begin
  -- Shape: the fourteen functions pinned volatile security definers, anon
  -- no, authenticated yes; the old signatures gone; defaults where the
  -- 4.1.0 client omits arguments.
  foreach f in array rpcs loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(f) and prosecdef and provolatile = 'v'
      and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0062: % is not a pinned volatile security definer function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0062: % has the wrong grants', f;
    end if;
  end loop;
  if to_regprocedure('public.gt_set_zone_steps(uuid[], uuid, date, text)') is not null
     or to_regprocedure('public.gt_set_item_pcts(uuid, jsonb, date, text)') is not null
     or to_regprocedure('public.gt_save_role(uuid, uuid, text, text, boolean)') is not null then
    raise exception '0062: an old signature is still there';
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and ((proname in ('gt_set_zone_steps', 'gt_set_item_pcts') and pronargs = 6 and pronargdefaults = 2)
      or (proname = 'gt_save_role' and pronargs = 6 and pronargdefaults = 1));
  if n <> 3 then
    raise exception '0062: % of the 3 changed signatures carry their defaults', n;
  end if;
  -- GS rights: the predicate and the eleven writers.
  if not exists (
    select 1 from pg_proc
    where oid = 'public.gt_is_progress_writer(uuid)'::regprocedure and prosecdef and provolatile = 's'
      and proconfig @> array['search_path=public, pg_temp'] and prosrc like '%is_gs()%'
  ) or has_function_privilege('anon', 'public.gt_is_progress_writer(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.gt_is_progress_writer(uuid)', 'execute') then
    raise exception '0062: gt_is_progress_writer is not a stable pinned definer for authenticated that knows a GS';
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (writers) and prosrc like '%is_gs()%';
  if n <> 11 then
    raise exception '0062: % of the 11 writer functions let a GS in', n;
  end if;
  -- Every gt_ function pinned and one overload each; 48 definers (the 45 of
  -- 0054-0060 and the 3 new).
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0062: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) o;
  if n <> 0 then
    raise exception '0062: % gt_ function name(s) have more than one overload', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%' and prosecdef;
  if n <> 48 then
    raise exception '0062: % gt_ security definer functions, expected 48', n;
  end if;

  begin
    -- Probe accounts.
    for i in 1 .. 4 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0062_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0062_probe_' || i || '_' || suffix, '0062 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    gs_id := ids[2];
    gs_name := '0062 probe 2 ' || suffix;
    u1 := ids[4];
    u1_name := '0062 probe 4 ' || suffix;

    -- The fixture, as the admin.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    insert into projects (name, code) values ('0062 probe', '__0062_probe_' || suffix) returning id into prj;
    insert into projects (name, code) values ('0062 probe 2', '__0062_probe2_' || suffix) returning id into prj2;
    insert into project_members (project_id, user_id) values (prj, gs_id), (prj2, ids[3]);
    insert into gt_contractors (name) values ('0062 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0062_K_' || suffix, '0062 probe K', today - 10, today + 30)
    returning id into pk;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0062_KT_' || suffix, '0062 probe KT', today, today + 30)
    returning id into pkt;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date, status)
    values (prj, c1, '__0062_KD_' || suffix, '0062 probe KD', today - 10, today, 'done')
    returning id into pkd;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pkd, null, 1, 'IKD', 1, 'percent', 10) returning id into ikd;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pkd, ikd, 1, 'K1', 1, '#FF0000')
      returning id into k1;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1);
    insert into gt_drawings (package_id, seq, name) values (pk, 1, 'D') returning id into d;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
      values (pk, null, 1, 'LZ', 0.5, 'zones', d) returning id into lz;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 2, 'LP', 0.5, 'percent', 100) returning id into lp;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lz, 1, 'S1', 0.5, '#FF0000')
      returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lz, 2, 'S2', 0.5, '#00FF00')
      returning id into s2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lp, 1, 'P1', 0.5, '#FF0000')
      returning id into p1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lp, 2, 'P2', 0.5, '#00FF00')
      returning id into p2;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'A1', 0, 0, 0.1, 0.1, 10) returning id into a1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'A2', 0.1, 0, 0.1, 0.1, 10) returning id into a2;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'A3', 0.2, 0, 0.1, 0.1, 10) returning id into a3;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'B1', 0, 0.5, 0.1, 0.1, 30) returning id into b1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'B2', 0.1, 0.5, 0.1, 0.1, 50) returning id into b2;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'B3', 0.2, 0.5, 0.1, 0.1, 20) returning id into b3;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, null, 'C1', 0.5, 0.5, 0.1, 0.1, 5) returning id into zc;
    insert into gt_materials (package_id, name, unit, grp, seq) values (pk, 'Vật tư 1', 'Lít', 'other', 1)
      returning id into m1;
    insert into gt_materials (package_id, name, unit, grp, seq) values (pk, 'Vật tư 2', 'Lít', 'other', 2)
      returning id into m2;
    insert into gt_materials (package_id, name, unit, grp, seq) values (pk, 'Sơn A', 'Lít', 'paint', 3)
      returning id into pa;
    insert into gt_materials (package_id, name, unit, grp, seq) values (pk, 'Vật tư 3', 'Lít', 'other', 4)
      returning id into m3;
    insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct)
      values (pk, lp, p1, pa, 100, 50, 30), (pk, lp, p2, pa, 100, 50, 30);
    insert into gt_receipts (package_id, work_date, material_id, qty)
    values (pk, today, m1, 10), (pk, today, pa, 5), (pk, today, m3, 5);
    select r.id into foreman from gt_roles r where r.package_id = pk and r.name = 'Foreman';

    -- A GS receipt slip, called directly for its result: two lines under
    -- one slip, in order, named as the GS.
    perform set_config('request.jwt.claims', json_build_object('sub', gs_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', gs_id::text, true),
            set_config('role', 'authenticated', true);
    res := gt_save_receipt_slip(pk, today, ' PN1 ', null,
                                jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 5),
                                                  jsonb_build_object('material_id', m2, 'qty', 3)));
    perform set_config('role', me::text, true);
    if (select count(*) from gt_receipts r where r.slip_id = (res ->> 'slip_id')::uuid) <> 2
       or array(select r.id::text from gt_receipts r where r.slip_id = (res ->> 'slip_id')::uuid
                order by r.material_id = m2, r.id)
          is distinct from array(select x from jsonb_array_elements_text(res -> 'ids') x)
       or exists (select 1 from gt_receipts r where r.slip_id = (res ->> 'slip_id')::uuid
                  and (r.slip_no is distinct from 'PN1' or r.created_by is distinct from gs_id
                       or r.created_by_name is distinct from gs_name or r.work_date <> today or r.note <> '')) then
      raise exception '0062: a GS receipt slip did not write its two lines under one slip (%)', res;
    end if;

    -- The calls, in order: {caller, statement, sqlstate, message}; null /
    -- null = succeeds. Each runs as `authenticated` with the caller's claims.
    calls := array[
      -- GS of K's project sets zone steps; a GS of another project cannot.
      '2', format('select gt_set_zone_steps(%L::uuid[], %L, %L, %L)', array[a1], s1, today, 'GS'), null, null,
      '3', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[a2], s1, today), '42501', no_right,
      -- The writer check comes before any zone or item name (0062).
      '3', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[zc], s1, today), '42501', no_right,
      '3', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', lz, '[]', today), '42501', no_right,
      -- A GS has the contractor's limits: a done package, the entry window.
      '2', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ikd,
                  jsonb_build_array(jsonb_build_object('step_id', k1, 'pct', 10)), today),
      'P0001', 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ',
      '2', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pkd, today, '[]'),
      'P0001', 'Gói đã hoàn thành, chỉ admin được nhập số liệu',
      '2', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, %L)', pk, today - 5, 'day', '[]', '[]', 'X'),
      'P0001', 'Chỉ được nhập trong 3 ngày gần nhất',
      -- The 4.1.0 shapes (named, four arguments) of both writers.
      '4', format('select gt_set_zone_steps(p_zones => %L::uuid[], p_step => %L, p_work_date => %L, p_note => null)',
                  array[a2], s1, today), null, null,
      '4', format('select gt_set_item_pcts(p_item => %L, p_pcts => %L::jsonb, p_work_date => %L, p_note => null)',
                  lp, jsonb_build_array(jsonb_build_object('step_id', p1, 'pct', 50),
                                        jsonb_build_object('step_id', p2, 'pct', 20)), today), null, null,
      -- Waste rules.
      '4', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null, 3)', array[a3], s1, today),
      'P0001', 'Chọn lý do hao phí',
      '4', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null, 3, %L)', array[a3], s1, today, '   '),
      'P0001', 'Chọn lý do hao phí',
      '4', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null, 10000, %L)', array[a3], s1, today, 'Mưa'),
      'P0001', 'Giờ hao phí phải từ 0 đến 9999,99',
      '4', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null, 1.234, %L)', array[a3], s1, today, 'Mưa'),
      'P0001', 'Giờ hao phí phải từ 0 đến 9999,99',
      '4', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null, 1, %L)', array[a3], s1, today, repeat('x', 201)),
      'P0001', 'Lý do hao phí tối đa 200 ký tự',
      '4', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null, -1, %L)', lp,
                  jsonb_build_array(jsonb_build_object('step_id', p1, 'pct', 60),
                                    jsonb_build_object('step_id', p2, 'pct', 20)), today, 'Mưa'),
      'P0001', 'Giờ hao phí phải từ 0 đến 9999,99',
      -- 1 h over three equal zones (admin: no names); 10 h over 30 / 50 /
      -- 20 m² (GS); 2.5 h on a percent save (GS).
      '1', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null, 1, %L)', array[a1, a2, a3], s2, today, ' Mưa '),
      null, null,
      '2', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null, 10, %L)', array[b3, b1, b2], s1, today,
                  'Chờ vật tư'), null, null,
      '2', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null, 2.5, %L)', lp,
                  jsonb_build_array(jsonb_build_object('step_id', p2, 'pct', 30),
                                    jsonb_build_object('step_id', p1, 'pct', 70)), today, 'Mưa'), null, null,
      -- Undo by a GS (percent batch) and by the admin (B1).
      '2', format('select gt_undo_pct_event((select max(e.id) from gt_pct_events e where e.item_id = %L))', lp),
      null, null,
      '1', format('select gt_undo_zone_event((select max(e.id) from gt_zone_events e where e.zone_id = %L))', b1),
      null, null,
      -- Manpower: a GS saves, the admin re-saves; a GS of another project
      -- cannot.
      '2', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, %L)', pk, today, 'day',
                  jsonb_build_array(jsonb_build_object('role_id', foreman, 'headcount', 2)), '[]', 'GS'), null, null,
      '1', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, %L)', pk, today, 'day',
                  jsonb_build_array(jsonb_build_object('role_id', foreman, 'headcount', 4)), '[]', 'GS'), null, null,
      '3', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, null)', pk, today, 'day', '[]', '[]'),
      '42501', no_mp,
      -- Receipt slips refused, nothing written.
      '4', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 1),
                                    jsonb_build_object('material_id', null, 'qty', 1))),
      'P0001', 'Dòng 2: Chọn vật tư',
      '4', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 1),
                                    jsonb_build_object('material_id', m1, 'qty', 2))),
      'P0001', 'Dòng 2: Vật tư «Vật tư 1» bị trùng với dòng 1',
      '4', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 1),
                                    jsonb_build_object('material_id', m2, 'qty', 1.2345))),
      'P0001', 'Dòng 2: Số lượng tối đa 3 chữ số thập phân',
      '4', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 0))),
      'P0001', 'Dòng 1: Số lượng phải lớn hơn 0',
      '4', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pk, today, '[]'),
      'P0001', 'Thêm ít nhất một dòng vật tư',
      '3', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 1))),
      '42501', no_stk,
      -- The silent material pre-pass leaves a malformed line to its message.
      '4', format('select gt_save_receipt_slip(%L, %L, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', 'abc', 'qty', 1))),
      'P0001', 'Dòng 1: Dữ liệu không hợp lệ (material_id)',
      -- A GS's single-line receipt, then its delete (in scope).
      '2', format('select gt_save_receipt(null, %L, %L, %L, 1, null, null)', pk, today, m1), null, null,
      '2', format('select gt_delete_receipt((select r.id from gt_receipts r where r.package_id = %L '
                  || 'and r.slip_id is null and r.created_by = %L))', pk, gs_id), null, null,
      '3', format('select gt_save_issue_slip(%L, %L, null, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 1))),
      '42501', no_stk,
      '2', format('select gt_save_issue_slip(%L, %L, null, null, null, %L::jsonb)', pk, today, '[1]'),
      'P0001', 'Dòng 1: Dữ liệu không hợp lệ (lines)',
      -- p_item null: no item lock, the material lock still taken (checked
      -- below).
      '2', format('select gt_save_issue_slip(%L, %L, null, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m3, 'qty', 1))), null, null,
      -- Issue slips: per-line rules; the stock counts the earlier lines.
      '2', format('select gt_save_issue_slip(%L, %L, null, %L, null, %L::jsonb)', pk, today, lp,
                  jsonb_build_array(jsonb_build_object('material_id', pa, 'step_id', p1, 'qty', 4),
                                    jsonb_build_object('material_id', pa, 'step_id', p2, 'qty', 3))),
      'P0001', 'Dòng 2: Xuất vượt tồn: còn 1 Lít',
      '2', format('select gt_save_issue_slip(%L, %L, null, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', pa, 'qty', 1))),
      'P0001', 'Dòng 1: Sơn này thuộc hệ sơn, chọn hạng mục',
      '2', format('select gt_save_issue_slip(%L, %L, null, %L, null, %L::jsonb)', pk, today, lp,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 1),
                                    jsonb_build_object('material_id', pa, 'step_id', null, 'qty', 1))),
      'P0001', 'Dòng 2: Chọn lớp sơn',
      '2', format('select gt_save_issue_slip(%L, %L, null, %L, null, %L::jsonb)', pk, today, lp,
                  jsonb_build_array(jsonb_build_object('material_id', pa, 'step_id', p1, 'qty', 1),
                                    jsonb_build_object('material_id', pa, 'step_id', p1, 'qty', 1))),
      'P0001', 'Dòng 2: Vật tư «Sơn A» bị trùng với dòng 1',
      '2', format('select gt_save_issue_slip(%L, %L, null, %L, null, %L::jsonb)', pk, today, lp,
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'step_id', p1, 'qty', 1))),
      'P0001', 'Dòng 1: Chỉ sơn thuộc hệ sơn mới chọn lớp',
      '2', format('select gt_save_issue_slip(%L, %L, null, %L, null, %L::jsonb)', pk, today, gen_random_uuid(),
                  jsonb_build_array(jsonb_build_object('material_id', m1, 'qty', 1))),
      'P0001', 'Chọn hạng mục lá của gói',
      '2', format('select gt_save_issue_slip(%L, %L, %L, %L, null, %L::jsonb)', pk, today, 'PX1', lp,
                  jsonb_build_array(jsonb_build_object('material_id', pa, 'step_id', p1, 'qty', 2),
                                    jsonb_build_object('material_id', m1, 'qty', 4),
                                    jsonb_build_object('material_id', pa, 'step_id', p2, 'qty', 3))), null, null,
      '4', format('select gt_save_issue_slip(%L, %L, null, null, null, %L::jsonb)', pk, today,
                  jsonb_build_array(jsonb_build_object('material_id', m2, 'qty', 4))),
      'P0001', 'Dòng 1: Xuất vượt tồn: còn 3 Lít',
      -- Configuration: a 4.1.0-shape role create (palette), a colour, an
      -- update without one (kept), an invalid one, a non-admin.
      '1', format('select gt_save_role(p_id => null, p_package => %L, p_name => %L, p_kind => %L, p_active => true)',
                  pk, 'Rigger', 'direct'), null, null,
      '1', format('select gt_save_role((select id from gt_roles where package_id = %L and name = %L), %L, %L, %L, true, %L)',
                  pk, 'Foreman', pk, 'Foreman', 'indirect', ' #ABCDEF '), null, null,
      '1', format('select gt_save_role((select id from gt_roles where package_id = %L and name = %L), %L, %L, %L, false)',
                  pk, 'Foreman', pk, 'Foreman', 'indirect'), null, null,
      '1', format('select gt_save_role(null, %L, %L, %L, true, %L)', pk, 'Fitter', 'direct', 'blue'),
      'P0001', 'Màu vai trò không hợp lệ',
      '4', format('select gt_save_role(null, %L, %L, %L, true)', pk, 'Fitter', 'direct'), '42501', no_cfg,
      -- KPI colours.
      '1', format('select gt_save_package_kpi_colors(%L, %L, null)', pk, ' #11AA33 '), null, null,
      '1', format('select gt_save_package_kpi_colors(%L, %L, null)', pk, '#11AA3'),
      'P0001', 'Màu kế hoạch không hợp lệ',
      '1', format('select gt_save_package_kpi_colors(%L, null, %L)', pk, 'red'),
      'P0001', 'Màu thực hiện không hợp lệ',
      '1', format('select gt_save_package_kpi_colors(%L, null, null)', gen_random_uuid()),
      'P0001', 'Không tìm thấy gói thầu',
      '2', format('select gt_save_package_kpi_colors(%L, null, null)', pk), '42501', no_cfg,
      -- The copy brings the KPI colours and the role colours.
      '1', format('select gt_copy_config(%L, %L)', pkt, pk), null, null];
    for i in 1 .. cardinality(calls) by 4 loop
      who := calls[i]::int;
      perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[who]::text, true),
              set_config('role', 'authenticated', true);
      st := null;
      msg := null;
      begin
        execute calls[i + 1];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      perform set_config('role', me::text, true);
      if st is distinct from calls[i + 2] or msg is distinct from calls[i + 3] then
        raise exception '0062: caller % ran % and got % % (expected % %)',
          who, calls[i + 1], st, msg, calls[i + 2], calls[i + 3];
      end if;
    end loop;

    -- The item-less slip took M3's material lock (held to the end of the
    -- transaction; nothing else here locks M3).
    lk := hashtextextended('material:' || m3::text, 0);
    if not exists (select 1 from pg_locks l
                   where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
                     and l.classid = ((lk >> 32) & 4294967295)::oid and l.objid = (lk & 4294967295)::oid) then
      raise exception '0062: an issue slip without an item did not lock its material';
    end if;

    -- Names and waste of the progress events.
    if not exists (select 1 from gt_zone_events where zone_id = a1 and to_step_id = s1
                   and created_by = gs_id and created_by_name = gs_name and waste_hours = 0 and waste_reason is null)
       or not exists (select 1 from gt_zone_events where zone_id = a2 and to_step_id = s1
                      and created_by = u1 and created_by_name = u1_name and waste_hours = 0 and waste_reason is null)
       or (select count(*) from gt_pct_events where item_id = lp and created_by = u1 and created_by_name = u1_name
             and waste_hours = 0 and waste_reason is null) <> 2 then
      raise exception '0062: a GS / 4.1.0-shape event is not named or has a waste';
    end if;
    select string_agg(zone_code || '=' || waste_hours || ':' || coalesce(waste_reason, '-'), ',' order by zone_code)
      into f
    from gt_zone_events
    where item_id = lz and to_step_id = s2 and created_by = admin_id and created_by_name is null;
    if f is distinct from 'A1=0.33:Mưa,A2=0.34:Mưa,A3=0.33:Mưa' then
      raise exception '0062: 1 h over three equal zones split as % (expected 0,33 / 0,34 / 0,33, no admin name)', f;
    end if;
    select string_agg(zone_code || '=' || waste_hours || ':' || coalesce(waste_reason, '-'), ',' order by zone_code)
      into f
    from gt_zone_events
    where item_id = lz and zone_code like 'B%' and created_by_name = gs_name;
    if f is distinct from 'B1=3.00:Chờ vật tư,B2=5.00:Chờ vật tư,B3=2.00:Chờ vật tư' then
      raise exception '0062: 10 h over 30 / 50 / 20 m² split as % (expected 3 / 5 / 2)', f;
    end if;
    select string_agg(step_name || '=' || waste_hours || ':' || coalesce(waste_reason, '-'), ',' order by step_seq)
      into f
    from gt_pct_events
    where item_id = lp and created_by = gs_id;
    if f is distinct from 'P1=2.50:Mưa,P2=0.00:-' then
      raise exception '0062: a percent save kept its waste as % (expected all on the first step)', f;
    end if;
    -- Undo stamps: the GS named, the admin not.
    if exists (select 1 from gt_pct_events where item_id = lp and created_by = gs_id
               and (undone_at is null or undone_by is distinct from gs_id or undone_by_name is distinct from gs_name))
       or not exists (select 1 from gt_zone_events where zone_id = b1 and undone_at is not null
                      and undone_by = admin_id and undone_by_name is null) then
      raise exception '0062: an undo is not stamped with its caller''s gt_actor_name()';
    end if;
    if (select pct from gt_item_pcts where item_id = lp and step_id = p1) <> 50
       or (select step_id from gt_zone_states where zone_id = b1) is not null then
      raise exception '0062: an undo did not restore the item / zone';
    end if;

    -- Manpower: the GS's sheet, re-saved by the admin, still names the GS.
    if not exists (select 1 from gt_manpower_sheets
                   where package_id = pk and work_date = today and shift = 'day' and note = 'GS'
                     and created_by = gs_id and created_by_name = gs_name
                     and updated_by = gs_id and updated_by_name = gs_name)
       or (select headcount from gt_manpower where package_id = pk and role_id = foreman) <> 4 then
      raise exception '0062: the admin''s manpower re-save did not keep the GS''s name or did not write';
    end if;

    -- Stock: the failed slips wrote nothing; the issue slip is one slip of
    -- three lines with its number and resolved steps.
    if (select count(*) from gt_receipts where package_id = pk) <> 5 then
      raise exception '0062: a refused receipt slip wrote a line';
    end if;
    select string_agg(m.name || ':' || coalesce(s.name, '-') || ':' || x.qty, ',' order by m.seq, s.seq nulls first)
      into f
    from gt_issues x
    join gt_materials m on m.id = x.material_id
    left join gt_steps s on s.id = x.step_id
    where x.package_id = pk and x.slip_no = 'PX1';
    if f is distinct from 'Vật tư 1:-:4.000,Sơn A:P1:2.000,Sơn A:P2:3.000'
       or (select count(distinct x.slip_id) from gt_issues x where x.package_id = pk and x.slip_no = 'PX1') <> 1
       or exists (select 1 from gt_issues x where x.package_id = pk and x.slip_no = 'PX1'
                  and (x.slip_id is null or x.item_id is distinct from lp or x.created_by_name is distinct from gs_name))
       or not exists (select 1 from gt_issues x where x.package_id = pk and x.material_id = m3 and x.item_id is null
                      and x.step_id is null and x.slip_no is null and x.slip_id is not null and x.qty = 1) then
      raise exception '0062: the issue slip wrote % (expected Sơn A P1 2, Vật tư 1 4, Sơn A P2 3 under PX1)', f;
    end if;

    -- Configuration.
    if (select color from gt_roles where package_id = pk and name = 'Rigger') is distinct from '#cf813a'
       or (select color from gt_roles where package_id = pk and name = 'Foreman') is distinct from '#abcdef'
       or (select active from gt_roles where package_id = pk and name = 'Foreman')
       or exists (select 1 from gt_roles where package_id = pk and name = 'Fitter') then
      raise exception '0062: gt_save_role did not default, set and keep the role colour';
    end if;
    if not exists (select 1 from gt_packages where id = pk and kpi_plan_color = '#11aa33' and kpi_actual_color is null)
       or not exists (select 1 from gt_packages where id = pkt and kpi_plan_color = '#11aa33'
                      and kpi_actual_color is null) then
      raise exception '0062: the KPI colours were not saved or not copied';
    end if;
    if (select string_agg(name || ':' || color || ':' || seq, ',' order by seq) from gt_roles where package_id = pkt)
       is distinct from
       (select string_agg(name || ':' || color || ':' || seq, ',' order by seq) from gt_roles where package_id = pk) then
      raise exception '0062: gt_copy_config did not copy the roles with their colours';
    end if;

    -- Phase 2, with ids known: a GS of another project cannot undo (the
    -- event is not there for it); the manpower RPC's own admin rule with
    -- gt_stamp out of the way (its trigger disabled here, rolled back with
    -- the probe): the admin's re-save keeps the stored editor, a non-admin's
    -- re-save stamps itself.
    alter table gt_manpower_sheets disable trigger gt_manpower_sheets_stamp;
    calls := array[
      '3', format('select gt_undo_zone_event(%s)', (select max(e.id) from gt_zone_events e where e.zone_id = a1)),
      'P0001', 'Không tìm thấy lần cập nhật',
      '1', format('select gt_save_manpower(%L, %L, %L, %L::jsonb, %L::jsonb, %L)', pk, today, 'day',
                  jsonb_build_array(jsonb_build_object('role_id', foreman, 'headcount', 5)), '[]', 'ADM'), null, null];
    for i in 1 .. cardinality(calls) by 4 loop
      who := calls[i]::int;
      perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[who]::text, true),
              set_config('role', 'authenticated', true);
      st := null;
      msg := null;
      begin
        execute calls[i + 1];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      perform set_config('role', me::text, true);
      if st is distinct from calls[i + 2] or msg is distinct from calls[i + 3] then
        raise exception '0062: caller % ran % and got % % (expected % %)',
          who, calls[i + 1], st, msg, calls[i + 2], calls[i + 3];
      end if;
    end loop;
    if not exists (select 1 from gt_manpower_sheets
                   where package_id = pk and work_date = today and shift = 'day' and note = 'ADM'
                     and updated_by = gs_id and updated_by_name = gs_name) then
      raise exception '0062: gt_save_manpower''s admin re-save (no stamp trigger) did not keep the stored editor';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true),
            set_config('role', 'authenticated', true);
    perform gt_save_manpower(pk, today, 'day', jsonb_build_array(jsonb_build_object('role_id', foreman, 'headcount', 6)),
                             '[]'::jsonb, 'U1');
    perform set_config('role', me::text, true);
    if not exists (select 1 from gt_manpower_sheets
                   where package_id = pk and work_date = today and shift = 'day' and note = 'U1'
                     and updated_by = u1 and updated_by_name = u1_name) then
      raise exception '0062: gt_save_manpower''s non-admin re-save (no stamp trigger) did not stamp the saver';
    end if;
    alter table gt_manpower_sheets enable trigger gt_manpower_sheets_stamp;

    raise exception using errcode = 'GTPRB', message = '0062 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0062: the probe caller outlived its rollback';
  end if;
end $$;
