-- 0056: Gói thầu -- progress functions (spec 2026-12-14-goithau §8
-- GT-UPD-2..8, §15 R-PCT; contract §1.4, §2.5, rulings CR-12, CR-14,
-- CR-16, CR-17, CR-18).
--
-- What a contractor (on the packages given to it) and the admin write on
-- the Tiến độ tab: the step of one or many zones of a zones item, the
-- cumulative % per step of a percent item, and the undo of the latest
-- update of a zone or of a percent item. Every write records its event
-- row (who, name snapshot, when, work date, note): the event tables are
-- the history the Lịch sử tab reads (GT-UPD-8).
--
-- Apply order for the 4.0.0 release:
--   0053 -> admin-users redeploy -> 0054 -> 0055 -> 0056 -> app.
-- 0056 needs the tables, predicates (gt_is_progress_writer, gt_today) and
-- helpers (gt_lock, gt_day, gt_json_uuid) of 0054.
--
-- ---------------------------------------------------------------------------
-- Common to every function here
-- ---------------------------------------------------------------------------
--   * Caller: the admin, or an active contractor (is_contractor(), 0053)
--     checked first; then, once the package is known,
--     gt_is_progress_writer(package) (the admin, or an active contractor
--     account given that package by its own contractor, GT-ROLE-4). Both
--     raise 42501 'Bạn không có quyền cập nhật tiến độ gói thầu này'.
--   * A `done` package is read-only for contractors; the admin still
--     writes and undoes (CR-12).
--   * Work date (GT-UPD-6, CR-18, gt_assert_work_date): required; never
--     after today (Asia/Ho_Chi_Minh); never before the package start; for
--     a contractor not before today - edit_window_days (a 0-day window:
--     today only); and never before the latest non-undone update of the
--     zones written / of the item.
--   * Undo (GT-UPD-7): the latest non-undone update of a zone, or the
--     latest non-undone save of a percent item (the whole batch, CR-17);
--     a contractor only while its work date is inside the window. The
--     event row stays, stamped undone_* (history is never deleted, CR-16).
--     An event of a package the caller does not read is answered 'Không
--     tìm thấy lần cập nhật'.
--   * security definer, search_path = public, pg_temp, volatile, one
--     overload; revoked from public and anon, executable by authenticated.
--     Argument names are the ones src/lib/goithauApi sends.
--   * A rule violation raises P0001 with the Vietnamese message of the
--     contract, shown as is. The note is trimmed and NFC-normalised.
--   * Locks, in the order 0055 takes them: the package row FOR SHARE (a
--     concurrent package save or delete waits), then gt_lock('item', id),
--     then gt_lock('zone', id) ascending. What was read before the locks
--     is read again under them: a configuration change that committed in
--     between is refused, never written over.
--
-- What changes for a deployed app: nothing until the 4.0.0 app calls these.
-- Purely additive: new functions only; no table, policy or existing
-- function changes.

-- ---------------------------------------------------------------------------
-- 1. Internal helper
-- ---------------------------------------------------------------------------
-- The work-date rules (contract §2.5), in order. p_label names what holds
-- p_latest: 'Zone <code>' or 'Hạng mục <name>'.
create or replace function gt_assert_work_date(p_package gt_packages, p_day date, p_label text, p_latest date)
returns void
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if p_day is null then
    raise exception 'Chọn ngày thi công';
  end if;
  if p_day > gt_today() then
    raise exception 'Ngày thi công không được sau hôm nay';
  end if;
  if p_day < p_package.start_date then
    raise exception 'Ngày thi công không được trước ngày bắt đầu gói (%)', gt_day(p_package.start_date);
  end if;
  if not is_admin() and p_day < gt_today() - p_package.edit_window_days then
    if p_package.edit_window_days = 0 then
      raise exception 'Chỉ được nhập tiến độ ngày hôm nay';
    end if;
    raise exception 'Chỉ được nhập trong % ngày gần nhất', p_package.edit_window_days;
  end if;
  if p_latest is not null and p_day < p_latest then
    raise exception '% đã có cập nhật ngày %', p_label, gt_day(p_latest);
  end if;
end;
$$;

revoke all on function gt_assert_work_date(gt_packages, date, text, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Zone steps (contract §2.5, GT-UPD-2/3/4)
-- ---------------------------------------------------------------------------

-- gt_set_zone_steps(p_zones uuid[], p_step uuid, p_work_date date, p_note
--   text) returns jsonb {changed, skipped, batch_id}. Sets the current step
--   (null = Chưa bắt đầu) of one or many zones of ONE zones item, all or
--   nothing (GT-UPD-3). Choosing step k means steps 1..k done (GT-UPD-4);
--   a decrease is allowed. Zones already at p_step are skipped; the changed
--   ones get one event each, sharing one batch_id.
create or replace function gt_set_zone_steps(p_zones uuid[], p_step uuid, p_work_date date, p_note text)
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
  v_lock     uuid;
  v_uname    text;
  v_n        int;
  v_batch    uuid := gen_random_uuid();
begin
  if not is_admin() and not is_contractor() then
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
  if v_n_pkg > 1 or v_n_item > 1 then
    raise exception 'Các zone phải cùng một hạng mục';
  end if;
  select z.code into v_code from gt_zones z where z.id = any (v_ids) and z.item_id is null order by z.code limit 1;
  if found then
    raise exception 'Zone % chưa gán hạng mục', v_code;
  end if;
  select z.package_id, z.item_id into v_package, v_item_id from gt_zones z where z.id = v_ids[1];
  select * into v_item from gt_items i where i.id = v_item_id;
  if v_item.mode is distinct from 'zones' then
    raise exception using message = 'Hạng mục «' || v_item.name || '» cập nhật theo %, không cập nhật theo zone';
  end if;

  -- 4. The caller writes this package; 5. which is locked against a
  -- concurrent save / delete, and read-only for contractors once done.
  if not gt_is_progress_writer(v_package) then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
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
  if cardinality(v_changed) = 0 then
    raise exception 'Không có thay đổi nào để lưu';
  end if;

  -- 10. One event per changed zone (from the state it leaves), then the
  -- states.
  select p.full_name into v_uname from profiles p where p.id = auth.uid();
  insert into gt_zone_events (package_id, zone_id, zone_code, item_id, batch_id, from_step_id, to_step_id,
                              from_step_name, to_step_name, from_seq, to_seq, area_m2, work_date, note,
                              created_by, created_by_name)
  select z.package_id, z.id, z.code, v_item_id, v_batch, st.step_id, p_step,
         fs.name, v_step.name, coalesce(fs.seq, 0), coalesce(v_step.seq, 0), z.area_m2, p_work_date,
         coalesce(v_note, ''), auth.uid(), v_uname
  from gt_zones z
  left join gt_zone_states st on st.zone_id = z.id
  left join gt_steps fs on fs.id = st.step_id
  where z.id = any (v_changed)
  order by z.code, z.id;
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
  v_uname text;
begin
  if not is_admin() and not is_contractor() then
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

  select p.full_name into v_uname from profiles p where p.id = auth.uid();
  update gt_zone_events e
  set undone_at = now(), undone_by = auth.uid(), undone_by_name = v_uname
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

-- ---------------------------------------------------------------------------
-- 3. Percent items (contract §2.5, GT-UPD-5, R-PCT)
-- ---------------------------------------------------------------------------

-- gt_set_item_pcts(p_item uuid, p_pcts jsonb, p_work_date date, p_note
--   text) returns jsonb {changed, batch_id}. p_pcts = [{step_id, pct}], one
--   entry per step of the item; pct is the cumulative share of the item
--   area where the step is done, 0..100 with at most 2 decimals, never
--   above the previous step's (R-PCT). Steps whose % does not change are
--   skipped; the changed ones get one event each, sharing one batch_id.
create or replace function gt_set_item_pcts(p_item uuid, p_pcts jsonb, p_work_date date, p_note text)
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
  if not is_admin() and not is_contractor() then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;

  -- 2. A percent item.
  select * into v_item from gt_items i where i.id = p_item;
  if not found then
    raise exception 'Không tìm thấy hạng mục';
  end if;
  if v_item.mode is distinct from 'percent' then
    raise exception using message = 'Hạng mục «' || v_item.name || '» cập nhật theo zone, không nhập % được';
  end if;

  -- 3. The caller writes this package; locked, read-only for contractors
  -- once done.
  if not gt_is_progress_writer(v_item.package_id) then
    raise exception 'Bạn không có quyền cập nhật tiến độ gói thầu này' using errcode = '42501';
  end if;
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
  select p.full_name into v_uname from profiles p where p.id = auth.uid();
  insert into gt_pct_events (package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, to_pct,
                             area_m2, work_date, note, created_by, created_by_name)
  select v_item.package_id, p_item, s.id, v_batch, s.name, s.seq, coalesce(c.pct, 0), x.pct,
         v_item.area_m2, p_work_date, coalesce(v_note, ''), auth.uid(), v_uname
  from unnest(s_ids, s_pcts) as x(id, pct)
  join gt_steps s on s.id = x.id
  left join gt_item_pcts c on c.item_id = p_item and c.step_id = x.id
  where coalesce(c.pct, 0) <> x.pct
  order by s.seq;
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
create or replace function gt_undo_pct_event(p_event bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ev    gt_pct_events%rowtype;
  v_pkg   gt_packages%rowtype;
  v_uname text;
begin
  if not is_admin() and not is_contractor() then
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

  select p.full_name into v_uname from profiles p where p.id = auth.uid();
  update gt_pct_events e
  set undone_at = now(), undone_by = auth.uid(), undone_by_name = v_uname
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
-- 4. Grants
-- ---------------------------------------------------------------------------
revoke all on function gt_set_zone_steps(uuid[], uuid, date, text) from public, anon;
revoke all on function gt_undo_zone_event(bigint) from public, anon;
revoke all on function gt_set_item_pcts(uuid, jsonb, date, text) from public, anon;
revoke all on function gt_undo_pct_event(bigint) from public, anon;
grant execute on function gt_set_zone_steps(uuid[], uuid, date, text) to authenticated;
grant execute on function gt_undo_zone_event(bigint) to authenticated;
grant execute on function gt_set_item_pcts(uuid, jsonb, date, text) to authenticated;
grant execute on function gt_undo_pct_event(bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Prove it
-- ---------------------------------------------------------------------------
-- Shape, then behaviour on probe rows rolled back (GTPRB). Probe accounts:
-- admin / gs (member of the probe project) / viewer / storekeeper /
-- contractor U1 (C1, given K and the done package KD) / U2 (C1, given
-- neither). The configuration rows are inserted as the migration role
-- (0055 proves its own functions); every progress call runs as
-- `authenticated` (SET ROLE inside the probe), as the app calls it, and the
-- checks read under RLS as the caller of the moment. K starts 20 days ago
-- with the default 3-day window.
do $$
declare
  n        int;
  f        text;
  msg      text;
  st       text;
  i        int;
  who      int;
  v_call   text;
  chk      text[];
  checks   text[];
  calls    text[];
  undo_calls text[];
  me       name := current_user;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today    date := gt_today();
  no_right text := 'Bạn không có quyền cập nhật tiến độ gói thầu này';
  rpcs     text[] := array[
    'public.gt_set_zone_steps(uuid[], uuid, date, text)', 'public.gt_undo_zone_event(bigint)',
    'public.gt_set_item_pcts(uuid, jsonb, date, text)', 'public.gt_undo_pct_event(bigint)'];
  helper   text := 'public.gt_assert_work_date(public.gt_packages, date, text, date)';
  -- Probes: 1 admin, 2 gs (member), 3 viewer, 4 storekeeper, 5 U1, 6 U2.
  roles    text[] := array['admin', 'gs', 'viewer', 'storekeeper', 'contractor', 'contractor'];
  ids      uuid[] := '{}';
  uid      uuid;
  admin_id uuid;
  u1       uuid;
  u2       uuid;
  u1_name  text;
  prj      uuid;
  c1       uuid;
  pk       uuid;
  pkd      uuid;
  d1       uuid;
  dd       uuid;
  iz       uuid;
  iz2      uuid;
  ip       uuid;
  ikd      uuid;
  ikz      uuid;
  s1       uuid;
  s2       uuid;
  s3       uuid;
  t1       uuid;
  p1       uuid;
  p2       uuid;
  p3       uuid;
  q1       uuid;
  r1       uuid;
  z1       uuid;
  z2       uuid;
  z3       uuid;
  z4       uuid;
  z5       uuid;
  z6       uuid;
  z7       uuid;
  zd       uuid;
  e1       bigint;
  e2       bigint;
  e3       bigint;
  e6       bigint;
  e6b      bigint;
  e6c      bigint;
  ed       bigint;
  eb1      bigint;
  eb2      bigint;
  eb2b     bigint;
  eb3      bigint;
  eb4      bigint;
  eb5      bigint;
  eq       bigint;
  res      jsonb;
  -- The % payload of IP's three steps: format(pj, <P1>, <P2>, <P3>).
  pj       text;
begin
  -- Shape: four client functions, pinned volatile security definer, anon
  -- no, authenticated yes; the work-date helper internal.
  foreach f in array rpcs loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(f) and prosecdef and provolatile = 'v'
      and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0056: % is not a pinned volatile security definer function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0056: % has the wrong grants', f;
    end if;
  end loop;
  select count(*) into n from pg_proc
  where oid = to_regprocedure(helper) and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 1 then
    raise exception '0056: gt_assert_work_date is missing, unpinned or security definer';
  end if;
  if has_function_privilege('anon', helper, 'execute') or has_function_privilege('authenticated', helper, 'execute') then
    raise exception '0056: anon or authenticated can execute gt_assert_work_date';
  end if;
  -- Every gt_ function pinned and one overload each; the definer set is the
  -- twenty-two of 0054 / 0055 and these four.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0056: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) d;
  if n <> 0 then
    raise exception '0056: % gt_ function name(s) have more than one overload', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%' and prosecdef;
  if n <> 26 then
    raise exception '0056: % gt_ security definer functions, expected 26', n;
  end if;

  begin
    -- Probe accounts.
    for i in 1 .. 6 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0056_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0056_probe_' || i || '_' || suffix, '0056 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    u1 := ids[5];
    u2 := ids[6];
    u1_name := '0056 probe 5 ' || suffix;

    -- The configuration, written as the admin (stamps name it): package K
    -- (active, given U1) with zones items IZ (S1 / S2 / S3; zones Z1..Z3, Z7)
    -- and IZ2 (T1; zone Z6), percent item IP (P1 / P2 / P3, 100 m²; zone
    -- Z5 assigned to it) and an unassigned zone Z4; package KD (done, given
    -- U1) with percent item IKD (Q1) and zones item IKZ (R1; zone ZD).
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    insert into projects (name, code) values ('0056 probe', '__0056_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, ids[2]);
    insert into gt_contractors (name) values ('0056 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1), (u2, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0056_K_' || suffix, '0056 probe K', today - 20, today + 30)
    returning id into pk;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date, status)
    values (prj, c1, '__0056_KD_' || suffix, '0056 probe KD', today - 20, today, 'done')
    returning id into pkd;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1), (pkd, u1);
    insert into gt_drawings (package_id, seq, name) values (pk, 1, 'D1') returning id into d1;
    insert into gt_drawings (package_id, seq, name) values (pkd, 1, 'DD') returning id into dd;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode)
    values (pk, null, 1, 'IZ', 0.5, 'zones') returning id into iz;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode)
    values (pk, null, 2, 'IZ2', 0.25, 'zones') returning id into iz2;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
    values (pk, null, 3, 'IP', 0.25, 'percent', 100) returning id into ip;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
    values (pkd, null, 1, 'IKD', 0.5, 'percent', 10) returning id into ikd;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode)
    values (pkd, null, 2, 'IKZ', 0.5, 'zones') returning id into ikz;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pk, iz, 1, 'S1', 0.3, '#1F77B4') returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pk, iz, 2, 'S2', 0.3, '#FF7F0E') returning id into s2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pk, iz, 3, 'S3', 0.4, '#2CA02C') returning id into s3;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pk, iz2, 1, 'T1', 1, '#1F77B4') returning id into t1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pk, ip, 1, 'P1', 0.4, '#1F77B4') returning id into p1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pk, ip, 2, 'P2', 0.3, '#FF7F0E') returning id into p2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pk, ip, 3, 'P3', 0.3, '#2CA02C') returning id into p3;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pkd, ikd, 1, 'Q1', 1, '#1F77B4') returning id into q1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color)
    values (pkd, ikz, 1, 'R1', 1, '#1F77B4') returning id into r1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, iz, 'Z1', 0, 0, 0.2, 0.2, 10) returning id into z1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, iz, 'Z2', 0.2, 0, 0.2, 0.2, 20) returning id into z2;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, iz, 'Z3', 0.4, 0, 0.2, 0.2, 30) returning id into z3;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, null, 'Z4', 0.6, 0, 0.2, 0.2, 0) returning id into z4;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, ip, 'Z5', 0.8, 0, 0.2, 0.2, 0) returning id into z5;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, iz2, 'Z6', 0, 0.2, 0.2, 0.2, 5) returning id into z6;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, iz, 'Z7', 0.2, 0.2, 0.2, 0.2, 4) returning id into z7;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pkd, dd, ikz, 'ZD', 0, 0, 0.5, 0.5, 7) returning id into zd;
    pj := format('[{"step_id": "%s", "pct": %%s}, {"step_id": "%s", "pct": %%s}, {"step_id": "%s", "pct": %%s}]',
                 p1, p2, p3);
    perform set_config('role', 'authenticated', true);

    -- Zones (GT-UPD-2/3): U1 sets two zones, inside the window; then three
    -- (duplicates and a null dropped), two of them already at the step.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    res := gt_set_zone_steps(array[z2, z1], s2, today - 1, '  Lớp 2 xong ');
    if res - 'batch_id' is distinct from '{"changed": 2, "skipped": 0}'::jsonb
       or (select count(*) from gt_zone_states
           where zone_id in (z1, z2) and step_id = s2 and work_date = today - 1 and note = 'Lớp 2 xong'
             and created_by = u1 and updated_by = u1) <> 2
       or (select count(*) from gt_zone_events
           where zone_id in (z1, z2) and batch_id = (res ->> 'batch_id')::uuid and package_id = pk and item_id = iz
             and from_step_id is null and from_step_name is null and from_seq = 0
             and to_step_id = s2 and to_step_name = 'S2' and to_seq = 2 and work_date = today - 1
             and note = 'Lớp 2 xong' and created_by = u1 and created_by_name = u1_name and undone_at is null) <> 2
       or not exists (select 1 from gt_zone_events where zone_id = z2 and zone_code = 'Z2' and area_m2 = 20) then
      raise exception '0056: the first zone update did not write its states and events (%)', res;
    end if;
    select id into e1 from gt_zone_events where zone_id = z1;
    select id into e2 from gt_zone_events where zone_id = z2;
    res := gt_set_zone_steps(array[z3, z2, z1, z1, null], s2, today, null);
    if res - 'batch_id' is distinct from '{"changed": 1, "skipped": 2}'::jsonb
       or not exists (select 1 from gt_zone_states where zone_id = z3 and step_id = s2 and work_date = today and note = '')
       or (select count(*) from gt_zone_events where zone_id in (z1, z2)) <> 2 then
      raise exception '0056: a zone already at the step was not skipped (%)', res;
    end if;

    -- Zone refusals (Z1, Z2 at S2 on today - 1; Z3 at S2 today).
    checks := array[
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z3], s3, today - 4),
       'Chỉ được nhập trong 3 ngày gần nhất'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1], s3, today + 1),
       'Ngày thi công không được sau hôm nay'],
      ['1', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1], s3, today + 1),
       'Ngày thi công không được sau hôm nay'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, null, null)', array[z1], s3), 'Chọn ngày thi công'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1], s3, today - 21),
       'Ngày thi công không được trước ngày bắt đầu gói (' || to_char(today - 20, 'DD/MM/YYYY') || ')'],
      ['1', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1], s3, today - 21),
       'Ngày thi công không được trước ngày bắt đầu gói (' || to_char(today - 20, 'DD/MM/YYYY') || ')'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1, z3], s3, today - 1),
       'Zone Z3 đã có cập nhật ngày ' || to_char(today, 'DD/MM/YYYY')],
      ['1', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1, z3], s3, today - 1),
       'Zone Z3 đã có cập nhật ngày ' || to_char(today, 'DD/MM/YYYY')],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', '{}', s3, today), 'Chọn ít nhất một zone'],
      ['5', format('select gt_set_zone_steps(null, %L, %L, null)', s3, today), 'Chọn ít nhất một zone'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)',
                   array(select gen_random_uuid() from generate_series(1, 501)), s3, today),
       'Tối đa 500 zone một lần'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[gen_random_uuid()], s3, today),
       'Không tìm thấy zone'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1, z6], s3, today),
       'Các zone phải cùng một hạng mục'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z4], s3, today),
       'Zone Z4 chưa gán hạng mục'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z5], p1, today),
       'Hạng mục «IP» cập nhật theo %, không cập nhật theo zone'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1], p1, today),
       'Bước không thuộc hạng mục này'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1, z2], s2, today),
       'Không có thay đổi nào để lưu'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, %L)', array[z1], s3, today, repeat('x', 1001)),
       'Ghi chú tối đa 1000 ký tự'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[zd], r1, today),
       'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;
    -- A 0-day window: today only, to write and to undo, with its own
    -- messages (controller rulings). e1 (Z1, today - 1) is Z1's latest.
    perform set_config('role', me::text, true);
    update gt_packages set edit_window_days = 0 where id = pk;
    perform set_config('role', 'authenticated', true);
    checks := array[
      ['5', format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1], s3, today - 1),
       'Chỉ được nhập tiến độ ngày hôm nay'],
      ['5', format('select gt_undo_zone_event(%s)', e1), 'Chỉ hoàn tác được cập nhật ngày hôm nay']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;
    perform set_config('role', me::text, true);
    update gt_packages set edit_window_days = 3 where id = pk;
    perform set_config('role', 'authenticated', true);

    -- The admin writes at any date from the start (outside the contractor
    -- window) and on a done package; U1 moves Z1 on to S3.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if (select count(*) from gt_zone_events where package_id in (pk, pkd)) <> 3 then
      raise exception '0056: a refused zone update wrote an event';
    end if;
    res := gt_set_zone_steps(array[z6], t1, today - 10, ' admin ');
    select id into e6 from gt_zone_events where zone_id = z6;
    res := gt_set_zone_steps(array[zd], r1, today, null);
    select id into ed from gt_zone_events where zone_id = zd;
    if e6 is null or ed is null
       or not exists (select 1 from gt_zone_states where zone_id = z6 and step_id = t1 and work_date = today - 10
                      and note = 'admin' and updated_by = admin_id) then
      raise exception '0056: the admin could not write outside the window or on a done package';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    res := gt_set_zone_steps(array[z1], s3, today, 'Lớp 3');
    select id into e3 from gt_zone_events where zone_id = z1 and to_step_id = s3;
    if not exists (
      select 1 from gt_zone_events
      where id = e3 and from_step_id = s2 and from_step_name = 'S2' and from_seq = 2 and to_step_name = 'S3'
        and to_seq = 3 and work_date = today and note = 'Lớp 3'
    ) or not exists (select 1 from gt_zone_states where zone_id = z1 and step_id = s3 and work_date = today) then
      raise exception '0056: moving a zone from S2 to S3 did not record the step it left';
    end if;

    -- Percent (GT-UPD-5, R-PCT): U1 saves P1 60 / P2 30 / P3 0 (P3 has no
    -- row and stays 0: skipped), then 80 / 30 / 10 (P2 skipped).
    res := gt_set_item_pcts(ip, format(pj, 60, 30, 0)::jsonb, today - 1, ' đợt 1 ');
    if res - 'batch_id' is distinct from '{"changed": 2}'::jsonb
       or (select string_agg(s.name || '=' || c.pct::text || '@' || (today - c.work_date)::text, ',' order by s.seq)
           from gt_item_pcts c join gt_steps s on s.id = c.step_id
           where c.item_id = ip and c.created_by = u1 and c.updated_by = u1)
          is distinct from 'P1=60.00@1,P2=30.00@1'
       or (select string_agg(step_name || ':' || step_seq || ':' || from_pct || '>' || to_pct, ',' order by step_seq)
           from gt_pct_events
           where batch_id = (res ->> 'batch_id')::uuid and package_id = pk and item_id = ip and area_m2 = 100
             and work_date = today - 1 and note = 'đợt 1' and created_by = u1 and created_by_name = u1_name
             and undone_at is null)
          is distinct from 'P1:1:0.00>60.00,P2:2:0.00>30.00' then
      raise exception '0056: the first percent save did not write its rows and events (%)', res;
    end if;
    select min(id) into eb1 from gt_pct_events where batch_id = (res ->> 'batch_id')::uuid;
    res := gt_set_item_pcts(ip, format(pj, 80, 30, 10)::jsonb, today, null);
    if res - 'batch_id' is distinct from '{"changed": 2}'::jsonb
       or (select string_agg(s.name || '=' || c.pct::text || '@' || (today - c.work_date)::text, ',' order by s.seq)
           from gt_item_pcts c join gt_steps s on s.id = c.step_id where c.item_id = ip)
          is distinct from 'P1=80.00@0,P2=30.00@1,P3=10.00@0' then
      raise exception '0056: the second percent save did not skip the unchanged step (%)', res;
    end if;
    select id into eb2 from gt_pct_events where batch_id = (res ->> 'batch_id')::uuid and step_id = p3;
    select id into eb2b from gt_pct_events where batch_id = (res ->> 'batch_id')::uuid and step_id = p1;

    -- Percent refusals (IP at 80 / 30 / 10, latest save today).
    checks := array[
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 80, 90, 10), today),
       '% P2 không được lớn hơn % P1'],
      ['1', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 80, 30, 40), today),
       '% P3 không được lớn hơn % P2'],
      -- Entries in any order: R-PCT runs by step seq.
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip,
                   format('[{"step_id": "%s", "pct": 40}, {"step_id": "%s", "pct": 30}, {"step_id": "%s", "pct": 80}]',
                          p3, p2, p1), today),
       '% P3 không được lớn hơn % P2'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip,
                   format('[{"step_id": "%s", "pct": 80}, {"step_id": "%s", "pct": 30}]', p1, p2), today),
       'Thiếu % của bước «P3»'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 100.5, 30, 10), today),
       '% của bước «P1» phải từ 0 đến 100'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 80, -1, 0), today),
       '% của bước «P2» phải từ 0 đến 100'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 80, 30, 10.005), today),
       '% của bước «P3» phải từ 0 đến 100'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, '"80"', 30, 10), today),
       '% của bước «P1» phải từ 0 đến 100'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 'null', 30, 10), today),
       '% của bước «P1» phải từ 0 đến 100'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip,
                   format('[{"step_id": "%s", "pct": 80}, {"step_id": "%s", "pct": 30}, {"step_id": "%s", "pct": 10},'
                          ' {"step_id": "%s", "pct": 0}]', p1, p2, p3, s1), today),
       'Không tìm thấy bước'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip,
                   format('[{"step_id": "%s", "pct": 80}, {"step_id": "%s", "pct": 30}, {"step_id": "%s", "pct": 10}]',
                          p1, p1, p3), today),
       'Dữ liệu không hợp lệ (step_id)'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, '{}', today), 'Dữ liệu không hợp lệ (pcts)'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', iz, format(pj, 80, 30, 10), today),
       'Hạng mục «IZ» cập nhật theo zone, không nhập % được'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', gen_random_uuid(), format(pj, 80, 30, 10), today),
       'Không tìm thấy hạng mục'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 90, 30, 10), today - 1),
       'Hạng mục IP đã có cập nhật ngày ' || to_char(today, 'DD/MM/YYYY')],
      ['1', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 90, 30, 10), today - 1),
       'Hạng mục IP đã có cập nhật ngày ' || to_char(today, 'DD/MM/YYYY')],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 90, 30, 10), today - 4),
       'Chỉ được nhập trong 3 ngày gần nhất'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 90, 30, 10), today + 1),
       'Ngày thi công không được sau hôm nay'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 80, 30, 10), today),
       'Không có thay đổi nào để lưu'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, %L)', ip, format(pj, 90, 30, 10), today, repeat('x', 1001)),
       'Ghi chú tối đa 1000 ký tự'],
      ['5', format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ikd,
                   format('[{"step_id": "%s", "pct": 10}]', q1), today),
       'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;

    -- 42501 for every function: no caller, gs (member of the project),
    -- viewer, storekeeper; U2 (a contractor of C1 not given K) on the two
    -- writes (its undo of an event of K: 'Không tìm thấy lần cập nhật',
    -- below); U1 once locked (AM-4), though still given K.
    calls := array[
      format('select gt_set_zone_steps(%L::uuid[], %L, %L, null)', array[z1], s1, today),
      format('select gt_set_item_pcts(%L, %L::jsonb, %L, null)', ip, format(pj, 90, 30, 10), today)];
    undo_calls := array[
      format('select gt_undo_zone_event(%s)', e3),
      format('select gt_undo_pct_event(%s)', eb2)];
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
      foreach v_call in array calls || (case when who = 6 then '{}'::text[] else undo_calls end) loop
        st := null;
        msg := null;
        begin
          execute v_call;
        exception when others then
          st := sqlstate;
          msg := sqlerrm;
        end;
        if st is distinct from '42501' or msg is distinct from no_right then
          raise exception '0056: % as % gave % %', v_call,
            coalesce(roles[who] || who || case when who = 5 then ' (locked)' else '' end, 'no caller'), st, msg;
        end if;
      end loop;
    end loop;
    perform set_config('role', me::text, true);
    update profiles set active = true where id = u1;
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if (select count(*) from gt_zone_events where package_id in (pk, pkd)) <> 6
       or (select count(*) from gt_pct_events where package_id in (pk, pkd)) <> 4
       or exists (select 1 from gt_zone_events where package_id in (pk, pkd) and undone_at is not null)
       or exists (select 1 from gt_pct_events where package_id in (pk, pkd) and undone_at is not null) then
      raise exception '0056: a refused call wrote or undid an event';
    end if;

    -- Zone undo (GT-UPD-7): the latest only; a contractor inside the window
    -- and not on a done package.
    checks := array[
      ['5', format('select gt_undo_zone_event(%s)', e1), 'Chỉ hoàn tác được lần cập nhật gần nhất của zone'],
      ['1', format('select gt_undo_zone_event(%s)', e1), 'Chỉ hoàn tác được lần cập nhật gần nhất của zone'],
      ['5', format('select gt_undo_zone_event(%s)', e6), 'Chỉ hoàn tác được cập nhật trong 3 ngày gần nhất'],
      ['5', format('select gt_undo_zone_event(%s)', ed), 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ'],
      ['5', 'select gt_undo_zone_event(-1)', 'Không tìm thấy lần cập nhật'],
      ['6', format('select gt_undo_zone_event(%s)', e1), 'Không tìm thấy lần cập nhật']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;
    -- U1 undoes Z1's S2 -> S3: back to S2 with e1's date and note; then e1:
    -- back to not started, no date, no note (a full round trip).
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    perform gt_undo_zone_event(e3);
    if not exists (
      select 1 from gt_zone_states
      where zone_id = z1 and step_id = s2 and work_date = today - 1 and note = 'Lớp 2 xong' and updated_by = u1
    ) or not exists (
      select 1 from gt_zone_events where id = e3 and undone_at is not null and undone_by = u1 and undone_by_name = u1_name
    ) or exists (select 1 from gt_zone_events where id = e1 and undone_at is not null) then
      raise exception '0056: undoing the latest zone update did not restore the step it left';
    end if;
    perform gt_undo_zone_event(e1);
    if not exists (
      select 1 from gt_zone_states where zone_id = z1 and step_id is null and work_date is null and note = ''
    ) or (select count(*) from gt_zone_events where zone_id = z1 and undone_at is not null) <> 2
       or (select count(*) from gt_zone_events where zone_id = z1) <> 2 then
      raise exception '0056: undoing every update of a zone did not bring it back to not started';
    end if;
    -- Undone updates no longer hold the date back.
    res := gt_set_zone_steps(array[z1], s1, today - 2, null);
    if (res ->> 'changed')::int <> 1 or not exists (
      select 1 from gt_zone_events
      where zone_id = z1 and undone_at is null and from_step_id is null and to_step_id = s1 and work_date = today - 2
    ) then
      raise exception '0056: an undone update still held the work date back (%)', res;
    end if;
    -- The admin undoes outside the window and on a done package.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    perform gt_undo_zone_event(e6);
    perform gt_undo_zone_event(ed);
    if not exists (select 1 from gt_zone_states where zone_id = z6 and step_id is null and work_date is null)
       or not exists (select 1 from gt_zone_states where zone_id = zd and step_id is null)
       or (select count(*) from gt_zone_events where id in (e6, ed) and undone_by = admin_id) <> 2 then
      raise exception '0056: the admin could not undo outside the window or on a done package';
    end if;
    -- The window's first day is inside it for the contractor, to write and
    -- to undo; the day before it is outside (inclusive bound, checked below).
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    res := gt_set_zone_steps(array[z6], t1, today - 3, null);
    if (res ->> 'changed')::int <> 1 then
      raise exception '0056: the contractor could not write on the first day of the window (%)', res;
    end if;
    select max(id) into e6b from gt_zone_events where zone_id = z6;
    perform gt_undo_zone_event(e6b);
    if not exists (select 1 from gt_zone_states where zone_id = z6 and step_id is null)
       or not exists (select 1 from gt_zone_events where id = e6b and undone_by = u1) then
      raise exception '0056: the contractor could not undo an update of the first day of the window';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    res := gt_set_zone_steps(array[z6], t1, today - 4, null);
    select max(id) into e6c from gt_zone_events where zone_id = z6;
    -- A skipped zone does not hold the date back (controller ruling): Z3
    -- (at S2, updated today) is skipped, Z1 (at S1 on today - 2) moves to
    -- S2 on today - 1.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    res := gt_set_zone_steps(array[z3, z1], s2, today - 1, null);
    if res - 'batch_id' is distinct from '{"changed": 1, "skipped": 1}'::jsonb
       or not exists (select 1 from gt_zone_states where zone_id = z1 and step_id = s2 and work_date = today - 1)
       or not exists (select 1 from gt_zone_states where zone_id = z3 and step_id = s2 and work_date = today) then
      raise exception '0056: a skipped zone held the work date back (%)', res;
    end if;
    -- Back to not started: Z7 (never started, no state row) is skipped.
    res := gt_set_zone_steps(array[z7, z1], null, today, null);
    if res - 'batch_id' is distinct from '{"changed": 1, "skipped": 1}'::jsonb
       or exists (select 1 from gt_zone_states where zone_id = z7)
       or exists (select 1 from gt_zone_events where zone_id = z7)
       or not exists (
         select 1 from gt_zone_states where zone_id = z1 and step_id is null and work_date = today and note = '')
       or not exists (
         select 1 from gt_zone_events
         where zone_id = z1 and undone_at is null and from_step_id = s2 and from_seq = 2 and to_step_id is null
           and to_step_name is null and to_seq = 0 and work_date = today) then
      raise exception '0056: a zone not started was not skipped by a not-started update (%)', res;
    end if;
    -- A zone whose state no longer matches its latest event.
    perform set_config('role', me::text, true);
    update gt_zone_states set step_id = s3 where zone_id = z2;
    perform set_config('role', 'authenticated', true);
    checks := array[
      ['5', format('select gt_undo_zone_event(%s)', e3), 'Lần cập nhật này đã được hoàn tác'],
      ['1', format('select gt_undo_zone_event(%s)', e1), 'Lần cập nhật này đã được hoàn tác'],
      ['5', format('select gt_undo_zone_event(%s)', e2), 'Zone đã thay đổi, tải lại rồi thử lại'],
      ['5', format('select gt_undo_zone_event(%s)', e6c), 'Chỉ hoàn tác được cập nhật trong 3 ngày gần nhất'],
      ['5', format('select gt_set_zone_steps(%L::uuid[], null, %L, null)', array[z1, z7], today),
       'Không có thay đổi nào để lưu']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;

    -- Percent undo (CR-17): the latest batch only, as a whole.
    checks := array[
      ['5', format('select gt_undo_pct_event(%s)', eb1), 'Chỉ hoàn tác được lần cập nhật gần nhất của hạng mục'],
      ['1', format('select gt_undo_pct_event(%s)', eb1), 'Chỉ hoàn tác được lần cập nhật gần nhất của hạng mục'],
      ['5', 'select gt_undo_pct_event(-1)', 'Không tìm thấy lần cập nhật'],
      ['6', format('select gt_undo_pct_event(%s)', eb1), 'Không tìm thấy lần cập nhật']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;
    -- U1 undoes the second save through its P3 row: P1 back to 60 with the
    -- first save's date, P3 back to 0 with the batch's own date, P2 as it was.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    perform gt_undo_pct_event(eb2);
    if (select string_agg(s.name || '=' || c.pct::text || '@' || (today - c.work_date)::text, ',' order by s.seq)
        from gt_item_pcts c join gt_steps s on s.id = c.step_id where c.item_id = ip)
       is distinct from 'P1=60.00@1,P2=30.00@1,P3=0.00@0'
       or (select count(*) from gt_pct_events where id in (eb2, eb2b) and undone_by = u1 and undone_by_name = u1_name) <> 2
       or (select count(*) from gt_pct_events where item_id = ip and undone_at is null) <> 2 then
      raise exception '0056: undoing a percent batch did not restore every step of it';
    end if;
    -- A % that no longer matches its latest event.
    perform set_config('role', me::text, true);
    update gt_item_pcts set pct = 61 where item_id = ip and step_id = p1;
    perform set_config('role', 'authenticated', true);
    checks := array[
      ['5', format('select gt_undo_pct_event(%s)', eb2b), 'Lần cập nhật này đã được hoàn tác'],
      ['5', format('select gt_undo_pct_event(%s)', eb1), 'Hạng mục đã thay đổi, tải lại rồi thử lại']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;
    perform set_config('role', me::text, true);
    update gt_item_pcts set pct = 60 where item_id = ip and step_id = p1;
    perform set_config('role', 'authenticated', true);
    -- Then the first save: every step back to 0 (a full round trip).
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    perform gt_undo_pct_event(eb1);
    if (select string_agg(s.name || '=' || c.pct::text || '@' || (today - c.work_date)::text, ',' order by s.seq)
        from gt_item_pcts c join gt_steps s on s.id = c.step_id where c.item_id = ip)
       is distinct from 'P1=0.00@1,P2=0.00@1,P3=0.00@0'
       or exists (select 1 from gt_pct_events where item_id = ip and undone_at is null)
       or (select count(*) from gt_pct_events where item_id = ip) <> 4 then
      raise exception '0056: undoing every percent save did not bring the item back to 0';
    end if;
    -- The admin saves outside the contractor window and on a done package;
    -- the contractor may undo neither, the admin both.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    res := gt_set_item_pcts(ip, format(pj, 50, 20, 0)::jsonb, today - 10, null);
    select max(id) into eb3 from gt_pct_events where batch_id = (res ->> 'batch_id')::uuid;
    res := gt_set_item_pcts(ikd, format('[{"step_id": "%s", "pct": 10}]', q1)::jsonb, today, null);
    select id into eq from gt_pct_events where batch_id = (res ->> 'batch_id')::uuid;
    if eb3 is null or eq is null then
      raise exception '0056: the admin could not save a percent item outside the window or on a done package';
    end if;
    checks := array[
      ['5', format('select gt_undo_pct_event(%s)', eb3), 'Chỉ hoàn tác được cập nhật trong 3 ngày gần nhất'],
      ['5', format('select gt_undo_pct_event(%s)', eq), 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    perform gt_undo_pct_event(eb3);
    perform gt_undo_pct_event(eq);
    if (select string_agg(s.name || '=' || c.pct::text || '@' || (today - c.work_date)::text, ',' order by s.seq)
        from gt_item_pcts c join gt_steps s on s.id = c.step_id where c.item_id = ip)
       is distinct from 'P1=0.00@10,P2=0.00@10,P3=0.00@0'
       or (select pct from gt_item_pcts where item_id = ikd and step_id = q1) <> 0
       or exists (select 1 from gt_pct_events where item_id in (ip, ikd) and undone_at is null)
       or (select count(*) from gt_pct_events where id in (eb3, eq) and undone_by = admin_id) <> 2 then
      raise exception '0056: the admin could not undo outside the window or on a done package';
    end if;
    -- Percent undo window, inclusive: a save of today - 3 is undone by the
    -- contractor, one of today - 4 is not.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    res := gt_set_item_pcts(ip, format(pj, 10, 0, 0)::jsonb, today - 3, null);
    select max(id) into eb4 from gt_pct_events where batch_id = (res ->> 'batch_id')::uuid;
    perform gt_undo_pct_event(eb4);
    if exists (select 1 from gt_pct_events where item_id = ip and undone_at is null) then
      raise exception '0056: the contractor could not undo a save of the first day of the window';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    res := gt_set_item_pcts(ip, format(pj, 10, 0, 0)::jsonb, today - 4, null);
    select max(id) into eb5 from gt_pct_events where batch_id = (res ->> 'batch_id')::uuid;
    checks := array[
      ['5', format('select gt_undo_pct_event(%s)', eb5), 'Chỉ hoàn tác được cập nhật trong 3 ngày gần nhất']];
    foreach chk slice 1 in array checks loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[chk[1]::int], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[chk[1]::int]::text, true);
      st := null;
      msg := null;
      begin
        execute chk[2];
      exception when others then
        st := sqlstate;
        msg := sqlerrm;
      end;
      if st is distinct from 'P0001' or msg is distinct from chk[3] then
        raise exception '0056: % as % gave % % (expected %)', chk[2], roles[chk[1]::int], st, msg, chk[3];
      end if;
    end loop;

    raise exception using errcode = 'GTPRB', message = '0056 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0056: the probe caller outlived its rollback';
  end if;
end $$;
