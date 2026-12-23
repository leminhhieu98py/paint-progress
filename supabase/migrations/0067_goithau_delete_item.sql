-- 0067: delete a Gói thầu item with its data
-- (spec 2026-12-22-rv9b-feedback R9B-DEL).
--
-- An item whose subtree has progress, manpower, overtime or issues could not
-- be deleted at all. The admin now deletes it by typing its name; without the
-- name it is refused as before.
--
-- Apply order for the 5.1.0 release:
--   0065 -> 0066 -> 0067 -> app 5.1.0. Off-shift, the app at once after.
-- 0067 needs 0001-0066. It replaces two functions and adds two; no table is
-- altered and no existing row is touched.
--
-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------
--   * gt_item_delete_impact(p_id) counts what a delete takes over the item and
--     everything under it. gt_delete_item reads the same function under its
--     locks, so what is refused, what is counted and what is deleted agree.
--   * The name is asked for when zones_with_progress, progress_events,
--     manpower_rows, overtime_rows or issues is above 0. Both names are
--     compared trimmed and NFC, case kept.
--   * Undone events count and go too: "has progress" is any event (CR-16).
--   * Zones stay on their drawing, unassigned and not started.
--   * A manpower sheet left without rows and without a note goes: a save that
--     empties a sheet deletes it as well (CR3-19).
--   * Stock = received - issued (gt_stock), so it goes up by the issues.
--   * Audit: the row gt_audit() writes for the item's own delete carries the
--     counts, in new_row -> 'impact'. Events, manpower and overtime have no
--     audit of their own (0054, 0057): only their counts remain. Issues,
--     steps, plans and paint systems are logged row by row as always.
--   * Not recoverable from the app.
--   * An undo that waited while its event went with the item is refused:
--     gt_undo_pct_event returned as if it had undone it, and now answers
--     «Không tìm thấy lần cập nhật» (section 3); gt_undo_zone_event already
--     answers «Zone đã thay đổi, tải lại rồi thử lại».
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed (5.0.0) app
-- ---------------------------------------------------------------------------
-- Nothing: its one-argument call resolves to the new function through the
-- default and is still refused when there is data.

-- db push: SET LOCAL is ignored outside a DO block (see 0066).
do $$ begin perform set_config('lock_timeout', '10s', true); end $$;

-- ---------------------------------------------------------------------------
-- 1. What a delete takes
-- ---------------------------------------------------------------------------

-- gt_item_subtree(p_id uuid) returns uuid[]: the item and every item under it
-- (empty when there is no such item). Internal.
create function gt_item_subtree(p_id uuid)
returns uuid[]
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with recursive t(id, package_id) as (
    select i.id, i.package_id from gt_items i where i.id = p_id
    union all
    select c.id, c.package_id from gt_items c join t on c.parent_id = t.id and c.package_id = t.package_id
  )
  select coalesce(array_agg(t.id order by t.id), '{}') from t;
$$;

-- gt_item_delete_impact(p_id uuid) returns jsonb, admin only. Over the item
-- and everything under it: items (the item included), zones,
-- zones_with_progress, progress_events (zone and percent events, the undone
-- ones too), manpower_rows, manpower_hours (their headcount x the package's
-- hours_per_shift, as gt_direct_hours_daily; overtime apart), overtime_rows,
-- overtime_hours, waste_hours (of the events not undone), issues; and what
-- goes without a confirm, as before: plans, plan_zones, paint_systems, and
-- manpower_sheets = the sheets the delete leaves empty.
create function gt_item_delete_impact(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_package  uuid;
  v_sub      uuid[];
  v_zones    uuid[];
  v_progress int;
  v_events   int;
  v_waste    numeric;
  v_rows     int;
  v_hours    numeric;
  v_ot_rows  int;
  v_ot_hours numeric;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select i.package_id into v_package from gt_items i where i.id = p_id;
  if not found then
    raise exception 'Không tìm thấy hạng mục';
  end if;
  v_sub := gt_item_subtree(p_id);
  v_zones := array(select z.id from gt_zones z where z.item_id = any (v_sub));
  select count(*) into v_progress from unnest(v_zones) as x(id) where gt_zone_has_progress(x.id);
  select count(*), coalesce(sum(x.waste_hours) filter (where x.undone_at is null), 0) into v_events, v_waste
  from (select e.waste_hours, e.undone_at from gt_zone_events e
        where e.item_id = any (v_sub) or e.zone_id = any (v_zones)
        union all
        select e.waste_hours, e.undone_at from gt_pct_events e where e.item_id = any (v_sub)) x;
  select count(*), coalesce(sum(m.headcount * pk.hours_per_shift), 0) into v_rows, v_hours
  from gt_manpower m
  join gt_packages pk on pk.id = m.package_id
  where m.package_id = v_package and m.item_id = any (v_sub);
  select count(*), coalesce(sum(o.hours), 0) into v_ot_rows, v_ot_hours
  from gt_overtime o
  where o.package_id = v_package and o.item_id = any (v_sub);
  return jsonb_build_object(
    'items', cardinality(v_sub),
    'zones', cardinality(v_zones),
    'zones_with_progress', v_progress,
    'progress_events', v_events,
    'waste_hours', v_waste,
    'manpower_rows', v_rows,
    'manpower_hours', v_hours,
    'overtime_rows', v_ot_rows,
    'overtime_hours', v_ot_hours,
    'issues', (select count(*) from gt_issues x where x.package_id = v_package and x.item_id = any (v_sub)),
    'plans', (select count(*) from gt_plans pl where pl.item_id = any (v_sub)),
    'plan_zones', (select count(*) from gt_plan_zones pz where pz.item_id = any (v_sub)),
    'paint_systems', (select count(*) from gt_paint_systems ps where ps.item_id = any (v_sub)),
    'manpower_sheets', (
      select count(*) from gt_manpower_sheets s
      where s.package_id = v_package and s.note = ''
        and not exists (
          select 1 from gt_manpower m
          where m.package_id = s.package_id and m.work_date = s.work_date and m.shift = s.shift
            and (m.item_id is null or m.item_id <> all (v_sub)))
        and not exists (
          select 1 from gt_overtime o
          where o.package_id = s.package_id and o.work_date = s.work_date and o.shift = s.shift
            and o.item_id <> all (v_sub))));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. gt_delete_item, replaced (0060)
-- ---------------------------------------------------------------------------
-- Dropped first: a second overload would make the one-argument call ambiguous.
drop function gt_delete_item(uuid);

-- gt_delete_item(p_id uuid, p_confirm_name text default null) returns void.
-- Deletes the item with its subtree and steps (their plans, plan zones and
-- paint systems cascade); its zones become unassigned. A subtree with
-- progress, manpower, overtime or issues is refused unless p_confirm_name is
-- the item's name; with it that data goes first (its foreign keys restrict,
-- or would cascade unseen). The siblings are renumbered 1..n; a parent left
-- without children stays a group (mode null, AM-7). The package row FOR
-- UPDATE keeps every progress, manpower and issue save (FOR SHARE) out.
create function gt_delete_item(p_id uuid, p_confirm_name text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item    gt_items%rowtype;
  v_confirm text := nullif(btrim(normalize(p_confirm_name, NFC)), '');
  v_sub     uuid[];
  v_zones   uuid[];
  v_lock    uuid;
  v_impact  jsonb;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_item from gt_items i where i.id = p_id;
  if not found then
    raise exception 'Không tìm thấy hạng mục';
  end if;
  perform 1 from gt_packages pk where pk.id = v_item.package_id for update;
  v_sub := gt_item_subtree(p_id);
  for v_lock in
    select x.id from unnest(array_append(v_sub, v_item.parent_id)) as x(id)
    where x.id is not null order by x.id
  loop
    perform gt_lock('item', v_lock);
  end loop;
  -- Again under the locks: renamed or deleted since.
  select * into v_item from gt_items i where i.id = p_id;
  if not found then
    raise exception 'Không tìm thấy hạng mục';
  end if;
  v_impact := gt_item_delete_impact(p_id);

  if (v_impact ->> 'zones_with_progress')::int > 0 or (v_impact ->> 'progress_events')::int > 0
     or (v_impact ->> 'manpower_rows')::int > 0 or (v_impact ->> 'overtime_rows')::int > 0
     or (v_impact ->> 'issues')::int > 0 then
    if v_confirm is null then
      if (v_impact ->> 'zones_with_progress')::int > 0 or (v_impact ->> 'progress_events')::int > 0 then
        raise exception 'Hạng mục đã có tiến độ, không xoá được';
      end if;
      if (v_impact ->> 'manpower_rows')::int > 0 or (v_impact ->> 'overtime_rows')::int > 0 then
        raise exception 'Hạng mục đã có nhân lực, không xoá được';
      end if;
      raise exception 'Hạng mục đã có phiếu xuất vật tư, không xoá được';
    end if;
    if v_confirm <> btrim(normalize(v_item.name, NFC)) then
      raise exception 'Tên xác nhận không khớp tên hạng mục';
    end if;

    v_zones := array(select z.id from gt_zones z where z.item_id = any (v_sub));
    delete from gt_zone_events e where e.item_id = any (v_sub) or e.zone_id = any (v_zones);
    delete from gt_zone_states st
    where st.zone_id = any (v_zones)
       or st.step_id in (select s.id from gt_steps s where s.item_id = any (v_sub));
    delete from gt_pct_events e where e.item_id = any (v_sub);
    delete from gt_item_pcts c where c.item_id = any (v_sub);
    delete from gt_manpower m where m.package_id = v_item.package_id and m.item_id = any (v_sub);
    delete from gt_overtime o where o.package_id = v_item.package_id and o.item_id = any (v_sub);
    delete from gt_manpower_sheets s
    where s.package_id = v_item.package_id and s.note = ''
      and not exists (
        select 1 from gt_manpower m
        where m.package_id = s.package_id and m.work_date = s.work_date and m.shift = s.shift)
      and not exists (
        select 1 from gt_overtime o
        where o.package_id = s.package_id and o.work_date = s.work_date and o.shift = s.shift);
    delete from gt_issues x where x.package_id = v_item.package_id and x.item_id = any (v_sub);
  end if;

  delete from gt_items i where i.id = p_id;
  -- The counts, on the row gt_audit() has just written for the item (at =
  -- now() is this transaction's).
  update gt_audit_log a
  set new_row = jsonb_build_object('impact', v_impact)
  where a.package_id = v_item.package_id and a.at = now()
    and a.table_name = 'gt_items' and a.row_id = p_id::text and a.op = 'DELETE';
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
-- 3. gt_undo_pct_event, replaced (0062)
-- ---------------------------------------------------------------------------
-- 0062's body plus one refusal: the event is gone when it is read again under
-- the locks (its item was deleted meanwhile). Every later check passed on an
-- empty row and the undo returned without undoing anything.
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

  -- The item lock, then the event again (a concurrent undo of the batch, or
  -- a delete of the item: 0067).
  perform gt_lock('item', v_ev.item_id);
  select * into v_ev from gt_pct_events e where e.id = p_event;
  if not found then
    raise exception 'Không tìm thấy lần cập nhật';
  end if;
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
-- 4. Grants
-- ---------------------------------------------------------------------------
revoke all on function gt_item_subtree(uuid) from public, anon, authenticated;
revoke all on function gt_item_delete_impact(uuid) from public, anon;
revoke all on function gt_delete_item(uuid, text) from public, anon;
revoke all on function gt_undo_pct_event(bigint) from public, anon;
grant execute on function gt_item_delete_impact(uuid) to authenticated;
grant execute on function gt_delete_item(uuid, text) to authenticated;
grant execute on function gt_undo_pct_event(bigint) to authenticated;

comment on function gt_item_delete_impact(uuid) is
  'Gói thầu (0067): what deleting an item takes, over its subtree (R9B-DEL). Admin only.';
comment on function gt_delete_item(uuid, text) is
  'Gói thầu (0055, 0067): deletes an item and its subtree; '
  'with progress, manpower or issues only when p_confirm_name is its name (R9B-DEL).';

-- ---------------------------------------------------------------------------
-- 5. Prove it
-- ---------------------------------------------------------------------------
-- Shape first, then behaviour on probe rows rolled back (SLPRB). Probe
-- accounts admin / gs (member of the project) / viewer / contractor U1 (given
-- K). Configuration is written directly; progress, manpower and issues through
-- their functions as `authenticated`, as the app calls them.
do $$
declare
  n          int;
  i          int;
  f          text;
  st         text;
  msg        text;
  me         name := current_user;
  suffix     text := replace(gen_random_uuid()::text, '-', '');
  today      date := gt_today();
  roles      text[] := array['admin', 'gs', 'viewer', 'contractor'];
  ids        uuid[] := '{}';
  uid        uuid;
  prj        uuid;
  c1         uuid;
  pk         uuid;
  d          uuid;
  g          uuid;
  lz         uuid;
  lp         uuid;
  t          uuid;
  s          uuid;
  e          uuid;
  im         uuid;
  io         uuid;
  ix         uuid;
  s1         uuid;
  q1         uuid;
  t1         uuid;
  t2         uuid;
  v1         uuid;
  e1         uuid;
  a1         uuid;
  a2         uuid;
  painter    uuid;
  foreman    uuid;
  m1         uuid;
  pa         uuid;
  pz         uuid;
  ev_s       bigint;
  imp        jsonb;
  want       jsonb;
  before     text;
  calls      text[];
  no_cfg     text := 'Chỉ admin được cấu hình gói thầu';
  no_prog    text := 'Hạng mục đã có tiến độ, không xoá được';
  no_mp      text := 'Hạng mục đã có nhân lực, không xoá được';
  no_iss     text := 'Hạng mục đã có phiếu xuất vật tư, không xoá được';
  no_item    text := 'Không tìm thấy hạng mục';
  no_match   text := 'Tên xác nhận không khớp tên hạng mục';
  -- Everything a refused delete must leave: rows per table and the stock.
  q_all      text := 'select concat_ws('','', (select count(*) from gt_items where package_id = $1),'
                     || ' (select count(*) from gt_steps where package_id = $1),'
                     || ' (select count(*) from gt_zones where package_id = $1 and item_id is not null),'
                     || ' (select count(*) from gt_zone_events where package_id = $1),'
                     || ' (select count(*) from gt_zone_states where package_id = $1),'
                     || ' (select count(*) from gt_pct_events where package_id = $1),'
                     || ' (select count(*) from gt_item_pcts where package_id = $1),'
                     || ' (select count(*) from gt_manpower where package_id = $1),'
                     || ' (select count(*) from gt_overtime where package_id = $1),'
                     || ' (select count(*) from gt_manpower_sheets where package_id = $1),'
                     || ' (select count(*) from gt_issues where package_id = $1),'
                     || ' (select count(*) from gt_plans where package_id = $1),'
                     || ' (select count(*) from gt_plan_zones where package_id = $1),'
                     || ' (select count(*) from gt_plan_zone_members where package_id = $1),'
                     || ' (select count(*) from gt_paint_systems where package_id = $1),'
                     || ' (select sum(issued) from gt_stock where package_id = $1))';
  q_top      text := 'select string_agg(i.name || '':'' || i.seq, '','' order by i.seq)'
                     || ' from gt_items i where i.package_id = $1 and i.parent_id is null';
begin
  -- Shape.
  if to_regprocedure('public.gt_delete_item(uuid)') is not null then
    raise exception '0067: the one-argument gt_delete_item is still there';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = to_regprocedure('public.gt_delete_item(uuid, text)') and prosecdef and provolatile = 'v'
      and pronargdefaults = 1 and proconfig @> array['search_path=public, pg_temp']
  ) then
    raise exception '0067: gt_delete_item is not a pinned volatile definer with one default';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = to_regprocedure('public.gt_item_delete_impact(uuid)') and prosecdef and provolatile = 's'
      and proconfig @> array['search_path=public, pg_temp']
  ) then
    raise exception '0067: gt_item_delete_impact is not a pinned stable definer';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = to_regprocedure('public.gt_undo_pct_event(bigint)') and prosecdef and provolatile = 'v'
      and proconfig @> array['search_path=public, pg_temp']
  ) then
    raise exception '0067: gt_undo_pct_event is not a pinned volatile definer';
  end if;
  foreach f in array array['public.gt_delete_item(uuid, text)', 'public.gt_item_delete_impact(uuid)',
                           'public.gt_undo_pct_event(bigint)'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0067: % has the wrong grants', f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.gt_item_subtree(uuid)', 'execute')
     or has_function_privilege('anon', 'public.gt_item_subtree(uuid)', 'execute') then
    raise exception '0067: a client role executes gt_item_subtree';
  end if;

  begin
    for i in 1 .. 4 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0067_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0067_probe_' || i || '_' || suffix, '0067 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;

    -- Package K. G (group) holds LZ (3 zones) and LP (percent); beside it T
    -- (percent, its only progress undone, its stored name not NFC), S
    -- (percent, survives), E (configured, no data), IM / IO / IX (only
    -- manpower / only overtime / only an issue).
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true);
    insert into projects (name, code) values ('0067 probe', '__0067_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, ids[2]), (prj, ids[3]);
    insert into gt_contractors (name) values ('0067 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (ids[4], c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0067_K_' || suffix, '0067 probe K', today - 10, today + 30)
    returning id into pk;
    insert into gt_package_accounts (package_id, user_id) values (pk, ids[4]);
    insert into gt_drawings (package_id, seq, name) values (pk, 1, 'D') returning id into d;
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, null, 1, 'G', 0.4)
      returning id into g;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
      values (pk, g, 1, 'LZ', 0.5, 'zones', d) returning id into lz;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, g, 2, 'LP', 0.5, 'percent', 100) returning id into lp;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 2, normalize('Tháp Ống', NFD), 0.1, 'percent', 50) returning id into t;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 3, 'S', 0.1, 'percent', 50) returning id into s;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 4, 'E', 0.1, 'percent', 50) returning id into e;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 5, 'IM', 0.1, 'percent', 50) returning id into im;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 6, 'IO', 0.1, 'percent', 50) returning id into io;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 7, 'IX', 0.1, 'percent', 50) returning id into ix;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lz, 1, 'S1', 0.5, '#FF0000')
      returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lz, 2, 'S2', 0.5, '#00FF00');
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lp, 1, 'Q1', 1, '#FF0000')
      returning id into q1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, t, 1, 'T1', 0.5, '#FF0000')
      returning id into t1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, t, 2, 'T2', 0.5, '#00FF00')
      returning id into t2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, s, 1, 'V1', 1, '#FF0000')
      returning id into v1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, e, 1, 'E1', 1, '#FF0000')
      returning id into e1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'A1', 0, 0, 0.1, 0.1, 10) returning id into a1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'A2', 0.1, 0, 0.1, 0.1, 10) returning id into a2;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'A3', 0.2, 0, 0.1, 0.1, 10);
    insert into gt_plans (package_id, item_id, step_id, start_date, end_date)
      values (pk, lz, s1, today, today + 5), (pk, e, e1, today, today + 5);
    insert into gt_plan_zones (package_id, drawing_id, item_id, step_id, name, start_date, end_date)
      values (pk, d, lz, s1, 'PZ', today, today + 5) returning id into pz;
    insert into gt_plan_zone_members (package_id, plan_zone_id, step_id, zone_id) values (pk, pz, s1, a1);
    insert into gt_materials (package_id, name, unit, grp, seq) values (pk, 'Vật tư 1', 'Lít', 'other', 1)
      returning id into m1;
    insert into gt_materials (package_id, name, unit, grp, seq) values (pk, 'Sơn A', 'Lít', 'paint', 2)
      returning id into pa;
    insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct)
      values (pk, lp, q1, pa, 100, 50, 30);
    insert into gt_receipts (package_id, work_date, material_id, qty) values (pk, today, m1, 10), (pk, today, pa, 5);
    select r.id into painter from gt_roles r where r.package_id = pk and r.name = 'Painter';
    select r.id into foreman from gt_roles r where r.package_id = pk and r.name = 'Foreman';

    -- Its data. Sheets: today / day keeps rows of others; today / night only
    -- LP's (goes with G); yesterday / day only LP's, with a note (stays);
    -- yesterday / night IM's and IO's.
    perform set_config('role', 'authenticated', true);
    perform gt_set_zone_steps(array[a1, a2], s1, today, null, 3, 'Mưa');
    perform gt_set_item_pcts(lp, jsonb_build_array(jsonb_build_object('step_id', q1, 'pct', 30)), today, null, 2.25,
                             'Mưa');
    perform gt_set_item_pcts(s, jsonb_build_array(jsonb_build_object('step_id', v1, 'pct', 40)), today, null, 1, 'Mưa');
    perform gt_set_item_pcts(t, jsonb_build_array(jsonb_build_object('step_id', t1, 'pct', 50),
                                                  jsonb_build_object('step_id', t2, 'pct', 0)), today, null);
    perform gt_undo_zone_event((select max(x.id) from gt_zone_events x where x.zone_id = a2));
    perform gt_undo_pct_event((select max(x.id) from gt_pct_events x where x.item_id = t));
    perform gt_save_manpower(pk, today, 'day', jsonb_build_array(
      jsonb_build_object('role_id', painter, 'item_id', lz, 'headcount', 3),
      jsonb_build_object('role_id', painter, 'item_id', s, 'headcount', 2),
      jsonb_build_object('role_id', foreman, 'item_id', null, 'headcount', 1)),
      jsonb_build_array(jsonb_build_object('item_id', lz, 'hours', 4.5)), null);
    perform gt_save_manpower(pk, today, 'night', jsonb_build_array(
      jsonb_build_object('role_id', painter, 'item_id', lp, 'headcount', 5)), '[]', null);
    perform gt_save_manpower(pk, today - 1, 'day', jsonb_build_array(
      jsonb_build_object('role_id', painter, 'item_id', lp, 'headcount', 1)), '[]', 'mưa');
    perform gt_save_manpower(pk, today - 1, 'night', jsonb_build_array(
      jsonb_build_object('role_id', painter, 'item_id', im, 'headcount', 2)),
      jsonb_build_array(jsonb_build_object('item_id', io, 'hours', 1)), null);
    perform gt_save_issue(null, pk, today, lz, null, m1, 1.5, null);
    perform gt_save_issue(null, pk, today, lp, null, m1, 2, null);
    perform gt_save_issue(null, pk, today, s, null, m1, 1, null);
    perform gt_save_issue(null, pk, today, ix, null, m1, 0.5, null);
    perform gt_save_issue(null, pk, today, null, null, m1, 1, null);
    perform set_config('role', me::text, true);
    -- One batch over LP (goes with G) and S (survives).
    select x.id into ev_s from gt_pct_events x where x.item_id = s;
    update gt_pct_events x set batch_id = (select y.batch_id from gt_pct_events y where y.id = ev_s)
    where x.item_id = lp;

    -- The impact: subtree only, overtime apart, undone events counted (A1,
    -- A2 undone, LP) but not their waste (A1's 1.5 of the 3, LP's 2.25).
    want := '{"items": 3, "zones": 3, "zones_with_progress": 2, "progress_events": 3, "waste_hours": 3.75,
              "manpower_rows": 3, "manpower_hours": 72, "overtime_rows": 1, "overtime_hours": 4.5, "issues": 2,
              "plans": 1, "plan_zones": 1, "paint_systems": 1, "manpower_sheets": 1}';
    execute q_all into before using pk;
    perform set_config('role', 'authenticated', true);
    imp := gt_item_delete_impact(g);
    perform set_config('role', me::text, true);
    if imp is distinct from want then
      raise exception '0067: the impact of G is %, expected %', imp, want;
    end if;

    -- Refusals: {caller, call, sqlstate, message}; nothing changes.
    calls := array[
      '2', format('select gt_item_delete_impact(%L)', g), '42501', no_cfg,
      '3', format('select gt_item_delete_impact(%L)', g), '42501', no_cfg,
      '4', format('select gt_item_delete_impact(%L)', g), '42501', no_cfg,
      '2', format('select gt_delete_item(%L, ''G'')', g), '42501', no_cfg,
      '3', format('select gt_delete_item(%L, ''G'')', g), '42501', no_cfg,
      '4', format('select gt_delete_item(%L, ''G'')', g), '42501', no_cfg,
      '1', format('select gt_item_delete_impact(%L)', gen_random_uuid()), 'P0001', no_item,
      '1', format('select gt_delete_item(%L, ''G'')', gen_random_uuid()), 'P0001', no_item,
      -- 5.0.0's call, by argument name as PostgREST sends it.
      '1', format('select gt_delete_item(p_id => %L)', g), 'P0001', no_prog,
      '1', format('select gt_delete_item(p_id => %L)', lz), 'P0001', no_prog,
      '1', format('select gt_delete_item(p_id => %L)', t), 'P0001', no_prog,
      '1', format('select gt_delete_item(p_id => %L)', im), 'P0001', no_mp,
      '1', format('select gt_delete_item(p_id => %L)', io), 'P0001', no_mp,
      '1', format('select gt_delete_item(p_id => %L)', ix), 'P0001', no_iss,
      -- A blank name is no name; a wrong one says so.
      '1', format('select gt_delete_item(%L, ''  '')', g), 'P0001', no_prog,
      '1', format('select gt_delete_item(%L, ''g'')', g), 'P0001', no_match,
      '1', format('select gt_delete_item(%L, ''LZ'')', g), 'P0001', no_match,
      '1', format('select gt_delete_item(%L, ''Thap Ong'')', t), 'P0001', no_match,
      '1', format('select gt_delete_item(%L, ''IO'')', im), 'P0001', no_match,
      '1', format('select gt_delete_item(%L, ''IM'')', ix), 'P0001', no_match];
    for i in 1 .. cardinality(calls) by 4 loop
      uid := ids[calls[i]::int];
      perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', uid::text, true),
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
        raise exception '0067: caller % ran % and got % % (expected % %)', calls[i], calls[i + 1], st, msg,
          calls[i + 2], calls[i + 3];
      end if;
    end loop;
    execute q_all into f using pk;
    if f is distinct from before then
      raise exception '0067: refused deletes changed the package: % became %', before, f;
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true);

    -- An undo whose event goes while it waits for the item lock. gt_lock
    -- stands in for the other session: it deletes the event, between the two
    -- reads. {undo, table, event, message}; the refusal rolls it all back.
    calls := array[
      'gt_undo_zone_event', 'gt_zone_events', (select max(x.id) from gt_zone_events x where x.zone_id = a1)::text,
      'Zone đã thay đổi, tải lại rồi thử lại',
      'gt_undo_pct_event', 'gt_pct_events', ev_s::text, 'Không tìm thấy lần cập nhật'];
    for i in 1 .. cardinality(calls) by 4 loop
      st := null;
      msg := null;
      begin
        execute format('create or replace function gt_lock(p_kind text, p_id uuid) returns void language plpgsql '
                       || 'security invoker set search_path = public, pg_temp as '
                       || '''begin delete from %I x where x.id = %s; end''', calls[i + 1], calls[i + 2]);
        perform set_config('role', 'authenticated', true);
        execute format('select %I(%s)', calls[i], calls[i + 2]);
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      perform set_config('role', me::text, true);
      if st is distinct from 'P0001' or msg is distinct from calls[i + 3] then
        raise exception '0067: % of an event deleted meanwhile got % % (expected %)', calls[i], st, msg, calls[i + 3];
      end if;
    end loop;
    execute q_all into f using pk;
    if f is distinct from before or (select x.prosrc like '%pg_advisory_xact_lock%' from pg_proc x
                                     where x.oid = 'public.gt_lock(text, uuid)'::regprocedure) is distinct from true then
      raise exception '0067: the refused undos left % (expected %), or the stand-in gt_lock', f, before;
    end if;

    -- No data: as before, by the one-argument call; the plan goes along.
    perform set_config('role', 'authenticated', true);
    perform gt_delete_item(p_id => e);
    -- AC-1: only undone progress, by its name typed in NFC with spaces.
    perform gt_delete_item(t, ' Tháp Ống ');
    perform set_config('role', me::text, true);
    execute q_top into f using pk;
    if f is distinct from 'G:1,S:2,IM:3,IO:4,IX:5' then
      raise exception '0067: after deleting E and T the top items are %', f;
    end if;
    if exists (select 1 from gt_pct_events x where x.item_id = t)
       or exists (select 1 from gt_item_pcts x where x.item_id = t)
       or exists (select 1 from gt_plans x where x.item_id = e)
       or exists (select 1 from gt_steps x where x.item_id in (t, e)) then
      raise exception '0067: deleting E and T left rows of theirs';
    end if;

    -- G with everything under it.
    perform set_config('role', 'authenticated', true);
    perform gt_delete_item(g, 'G');
    perform set_config('role', me::text, true);
    set constraints all immediate;
    execute q_top into f using pk;
    if f is distinct from 'S:1,IM:2,IO:3,IX:4' then
      raise exception '0067: after deleting G the top items are %', f;
    end if;
    -- Left, in the order of q_all: S, IM, IO, IX; V1; no zone assigned, no
    -- zone event or state; S's event and value; S's, the foreman's and IM's
    -- rows; IO's overtime; three sheets; S's, IX's and the package's issues
    -- (2.5 of 6 issued); no plan, plan zone, member or paint system.
    execute q_all into f using pk;
    if f is distinct from '4,1,0,0,0,1,1,3,1,3,3,0,0,0,0,2.500' then
      raise exception '0067: after deleting G the package holds %', f;
    end if;
    if (select count(*) from gt_zones z where z.package_id = pk and z.drawing_id = d) <> 3
       or gt_zone_has_progress(a1) or gt_zone_has_progress(a2) then
      raise exception '0067: the zones of G did not stay on the drawing without progress';
    end if;
    if (select st1.received - st1.issued from gt_stock st1 where st1.material_id = m1) <> 7.5 then
      raise exception '0067: the stock did not go up by the issues of G';
    end if;
    if not exists (select 1 from gt_manpower_sheets x where x.package_id = pk and x.work_date = today - 1
                   and x.shift = 'day' and x.note = 'mưa')
       or exists (select 1 from gt_manpower_sheets x where x.package_id = pk and x.work_date = today
                  and x.shift = 'night') then
      raise exception '0067: the sheet with a note went or the emptied one stayed';
    end if;
    -- One audit row for the item, with the counts and the admin.
    select count(*), count(*) filter (where a.new_row = jsonb_build_object('impact', want)
                                        and a.old_row ->> 'name' = 'G' and a.actor_id = ids[1])
      into n, i
    from gt_audit_log a
    where a.package_id = pk and a.table_name = 'gt_items' and a.row_id = g::text and a.op = 'DELETE';
    if n <> 1 or i <> 1 then
      raise exception '0067: % audit row(s) for G, % with the counts', n, i;
    end if;

    -- The batch that also touched LP: its undo still works for S.
    perform set_config('role', 'authenticated', true);
    perform gt_undo_pct_event(ev_s);
    perform set_config('role', me::text, true);
    if (select c.pct from gt_item_pcts c where c.item_id = s and c.step_id = v1) is distinct from 0
       or not exists (select 1 from gt_pct_events x where x.id = ev_s and x.undone_at is not null) then
      raise exception '0067: the batch over G and S was not undone for S';
    end if;

    -- Manpower only, overtime only, an issue only.
    perform set_config('role', 'authenticated', true);
    perform gt_delete_item(im, 'IM');
    perform gt_delete_item(io, 'IO');
    perform gt_delete_item(ix, 'IX');
    perform set_config('role', me::text, true);
    execute q_all into f using pk;
    if f is distinct from '1,1,0,0,0,1,1,2,0,2,2,0,0,0,0,2.000' then
      raise exception '0067: after deleting IM, IO and IX the package holds %', f;
    end if;
    set constraints all immediate;

    raise exception using errcode = 'SLPRB', message = '0067 probe rolled back';
  exception when sqlstate 'SLPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0067: the probe caller outlived its rollback';
  end if;
end $$;
