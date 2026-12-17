-- 0061: Gói thầu -- Rv8 schema (spec 2026-12-17-rv8-goithau-san R8-NAME,
-- R8-MP-5, R8-VT-4, R8-KPI, waste; contract-rel5 §1.1-§1.4, §1.6, §2.1,
-- §2.2, rulings CR5-10, CR5-11, CR5-12, CR5-13, CR5-14).
--
-- What the Rv8 refinements of the contractor-package module store: the
-- waste hours and reason of a progress update (both event tables), the KPI
-- chart colours of a package, a colour per role (default from the palette
-- by seq), the slip a receipt or issue line was saved with (and the slip
-- number of an issue), and an aggregate view of headcounts per role and
-- day for the Nhân lực chart. Admin names leave the stamps: a row written
-- by the admin carries no name (gt_actor_name), an admin edit keeps the
-- last non-admin editor (gt_stamp), and the stored admin names are cleared.
-- The functions the client writes through are NOT here: 0062.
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
-- 0061 needs the tables, triggers and helpers of 0054-0060 (gt_stamp,
-- gt_audit, gt_packages_v of 0057, gt_roles and its audit trigger,
-- gt_receipts, gt_issues, gt_manpower).
--
-- ---------------------------------------------------------------------------
-- Rules that live in the tables and triggers, whoever writes
-- ---------------------------------------------------------------------------
--   * Waste (gt_zone_events, gt_pct_events): hours 0..9999.99, a reason
--     exactly when the hours are above 0, trimmed, 1..200 characters
--     (CR5-11: free text, the client's label).
--   * Package KPI colours: '#rrggbb' lowercase or null (null = the app's
--     defaults, plan '#8698AA', actual '#0A8175').
--   * Role colour: '#rrggbb' lowercase, never null. An insert without one
--     (the 0057 seed trigger, a 4.1.0 gt_save_role, gt_copy_config) takes
--     the palette colour of its seq (gt_roles_default_color, CR5-12).
--   * Slips: lines saved together share slip_id (null = a 4.1.0 line); an
--     issue line carries the slip number (CR5-14).
--
-- ---------------------------------------------------------------------------
-- Stamps (R8-NAME, CR5-10)
-- ---------------------------------------------------------------------------
--   * gt_actor_name(): null for the admin, the caller's full name otherwise.
--   * gt_stamp() (same signature, triggers untouched): an insert names the
--     caller through gt_actor_name(); an update by the admin keeps
--     updated_by AND updated_by_name as they were (only updated_at moves,
--     on a real change); an update by anyone else with a real change
--     stamps the caller; with no caller nothing changes (as 0054).
--   * Backfill: every stored name whose *_by is an admin is cleared; an
--     admin's updated_* on a row a non-admin created goes back to that
--     creator. gt_audit_log.actor_name is untouched.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * gt_packages_v appends kpi_plan_color, kpi_actual_color; the 4.1.0
--     client selects named columns and does not see them.
--   * New columns have defaults or are nullable: every 4.1.0 insert keeps
--     working (a role insert gets its palette colour from the trigger).
--   * The 4.1.0 history and lists show no name where the admin wrote
--     (stored names cleared); its rows of other users are unchanged.
--   * gt_roles is written once (the colour) with its audit trigger
--     disabled for that statement: no audit row per role. The other
--     backfill statements change stamps only, which gt_audit skips.
-- Otherwise additive: no policy or client function changes here.

-- db push runs the file in one extended-protocol transaction without a transaction block, where
-- SET LOCAL and LOCK TABLE are refused or ignored; inside a DO block both hold until commit.
do $$ begin perform set_config('lock_timeout', '10s', true); end $$;

-- ---------------------------------------------------------------------------
-- 1. Columns (contract-rel5 §2.1)
-- ---------------------------------------------------------------------------
alter table gt_zone_events
  add column waste_hours numeric(8,2) not null default 0,
  add column waste_reason text,
  add constraint gt_zone_events_waste_check check (
    waste_hours >= 0 and waste_hours <= 9999.99
    and (waste_hours = 0) = (waste_reason is null)
    and (waste_reason is null or (waste_reason = btrim(waste_reason) and waste_reason <> '' and length(waste_reason) <= 200)));

alter table gt_pct_events
  add column waste_hours numeric(8,2) not null default 0,
  add column waste_reason text,
  add constraint gt_pct_events_waste_check check (
    waste_hours >= 0 and waste_hours <= 9999.99
    and (waste_hours = 0) = (waste_reason is null)
    and (waste_reason is null or (waste_reason = btrim(waste_reason) and waste_reason <> '' and length(waste_reason) <= 200)));

-- null = KPI_COLOR_DEFAULTS (plan '#8698AA', actual '#0A8175',
-- src/screens/dashboard/kpiColors.ts).
alter table gt_packages
  add column kpi_plan_color text constraint gt_packages_kpi_plan_color_check check (kpi_plan_color ~ '^#[0-9a-f]{6}$'),
  add column kpi_actual_color text constraint gt_packages_kpi_actual_color_check check (kpi_actual_color ~ '^#[0-9a-f]{6}$');

-- Filled in section 3, then NOT NULL.
alter table gt_roles add column color text;

-- Lines saved together share slip_id; null = a 4.1.0 line.
alter table gt_receipts add column slip_id uuid;
alter table gt_issues add column slip_id uuid,
  add column slip_no text constraint gt_issues_slip_no_check check (slip_no = btrim(slip_no) and slip_no <> '' and length(slip_no) <= 50);
create index gt_receipts_slip_id_idx on gt_receipts (slip_id) where slip_id is not null;
create index gt_issues_slip_id_idx on gt_issues (slip_id) where slip_id is not null;

-- ---------------------------------------------------------------------------
-- 2. gt_packages_v (contract-rel5 §2.1)
-- ---------------------------------------------------------------------------
-- The 0057 select list verbatim, the two KPI colours appended last (a 4.1.0
-- client's column list still matches). Owner rights and security_barrier as
-- 0054 (CR-4).
create or replace view gt_packages_v with (security_barrier = true) as
select pk.id, pk.code, pk.name, pk.project_id, pr.code as project_code, pr.name as project_name,
       pk.contractor_id, c.name as contractor_name, pk.start_date, pk.end_date, pk.status,
       pk.edit_window_days, pk.created_at, pk.created_by_name, pk.updated_at, pk.updated_by_name,
       pk.hours_per_shift, pk.warn_pct, pk.thinner_norm_pct, pk.kpi_plan_color, pk.kpi_actual_color
from gt_packages pk
join projects pr on pr.id = pk.project_id
join gt_contractors c on c.id = pk.contractor_id
where pk.id in (select gt_my_packages());

-- ---------------------------------------------------------------------------
-- 3. Role colours (contract-rel5 §2.1, CHT-01, CR5-12)
-- ---------------------------------------------------------------------------
-- The palette by seq (palette.categorical lowercased; GT_ROLE_PALETTE in
-- the client is the same list).
create or replace function gt_role_default_color(p_seq int)
returns text
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select (array['#0a8175','#88690b','#2563eb','#8f1d21','#a13a97','#d22766','#cf813a','#1e9dd1'])[((p_seq - 1) % 8) + 1];
$$;

-- An insert without a colour takes its seq's: the 0057 seed trigger, a
-- 4.1.0 gt_save_role and gt_copy_config insert none.
create or replace function gt_roles_default_color()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  new.color := gt_role_default_color(new.seq);
  return new;
end;
$$;

revoke all on function gt_role_default_color(int) from public, anon, authenticated;
revoke all on function gt_roles_default_color() from public, anon, authenticated;

create trigger gt_roles_default_color
  before insert on gt_roles
  for each row when (new.color is null)
  execute function gt_roles_default_color();

-- Every existing role: no audit row per role for a column fill; gt_stamp
-- (no caller) leaves the stamps as they are.
alter table gt_roles disable trigger gt_roles_audit;
update gt_roles set color = gt_role_default_color(seq);
alter table gt_roles enable trigger gt_roles_audit;
alter table gt_roles alter column color set not null,
  add constraint gt_roles_color_check check (color ~ '^#[0-9a-f]{6}$');

-- ---------------------------------------------------------------------------
-- 4. Actor names (contract-rel5 §2.2, R8-NAME, CR5-10)
-- ---------------------------------------------------------------------------
-- The name a write by the caller stores: none for the admin, the caller's
-- full name otherwise (null without a caller or profile). Invoker, revoked
-- from every client role: it runs as the owner inside the definer functions
-- and the stamp trigger.
create or replace function gt_actor_name()
returns text
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select case when is_admin() then null else (select p.full_name from profiles p where p.id = auth.uid()) end;
$$;

revoke all on function gt_actor_name() from public, anon, authenticated;

-- INSERT: the caller (its profile id, null without one) and its
-- gt_actor_name(); updated_* = created_*. UPDATE by the admin (any update,
-- a stamp-only one included, because a function may pre-set NEW): the
-- stored updated_by / updated_by_name stay; updated_at moves on a real
-- change, otherwise what the function set stands. UPDATE by anyone else
-- with a real change: the caller, its name, now(). No caller (service_role,
-- SQL, the ON DELETE SET NULL cascade of a profile delete): unchanged, as
-- 0054.
create or replace function gt_stamp()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  skip  text[] := array['created_by', 'created_by_name', 'created_at',
                        'updated_by', 'updated_by_name', 'updated_at'];
  has_updated boolean := to_jsonb(new) ? 'updated_at';
  uid   uuid;
begin
  if tg_op = 'INSERT' then
    select p.id into uid from profiles p where p.id = auth.uid();
    new.created_by := uid;
    new.created_by_name := gt_actor_name();
    new.created_at := now();
    if has_updated then
      new.updated_by := new.created_by;
      new.updated_by_name := new.created_by_name;
      new.updated_at := now();
    end if;
  elsif has_updated and auth.uid() is not null then
    if is_admin() then
      new.updated_by := old.updated_by;
      new.updated_by_name := old.updated_by_name;
      if (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then
        new.updated_at := now();
      end if;
    elsif (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then
      select p.id into uid from profiles p where p.id = auth.uid();
      new.updated_by := uid;
      new.updated_by_name := gt_actor_name();
      new.updated_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke all on function gt_stamp() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Admin-name backfill (contract-rel5 §2.2)
-- ---------------------------------------------------------------------------
-- Every gt_ TABLE (relkind 'r': gt_packages_v has the column too) but the
-- audit log that has created_by_name. Each statement touches only rows
-- whose name actually changes, so full-row BEFORE UPDATE triggers re-fire
-- on those rows only and pass (no checked column changes). With no caller
-- gt_stamp changes nothing; gt_audit skips stamp-only updates.
do $$
declare
  t        text;
  admins   text := '(select a.id from profiles a where a.role = ''admin'')';
  keep_by  text;
  keep_nm  text;
begin
  keep_by := 'case when created_by is not null and created_by not in ' || admins
             || ' then created_by else updated_by end';
  keep_nm := 'case when created_by is not null and created_by not in ' || admins
             || ' then created_by_name end';
  for t in
    select c.relname::text
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'gt\_%'
      and c.relname <> 'gt_audit_log'
      and exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'created_by_name' and not a.attisdropped)
    order by c.relname
  loop
    execute format(
      'update %I set created_by_name = null where created_by in %s and created_by_name is not null', t, admins);
    if exists (select 1 from pg_attribute a
               where a.attrelid = ('public.' || t)::regclass and a.attname = 'updated_by_name' and not a.attisdropped) then
      execute format(
        'update %I set updated_by = %s, updated_by_name = %s'
        || ' where updated_by in %s and (updated_by_name is distinct from %s or updated_by is distinct from %s)',
        t, keep_by, keep_nm, admins, keep_nm, keep_by);
    end if;
    if exists (select 1 from pg_attribute a
               where a.attrelid = ('public.' || t)::regclass and a.attname = 'undone_by_name' and not a.attisdropped) then
      execute format(
        'update %I set undone_by_name = null where undone_by in %s and undone_by_name is not null', t, admins);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Manpower per role and day (contract-rel5 §2.1, R8-MP-5)
-- ---------------------------------------------------------------------------
-- security_invoker: the caller's RLS on gt_manpower decides the rows. Read
-- order (readAll): work_date, shift, role_id, item_id (nulls first).
create view gt_manpower_role_days with (security_invoker = true) as
select m.package_id, m.work_date, m.shift, m.role_id, m.item_id, sum(m.headcount)::int as people
from gt_manpower m
group by m.package_id, m.work_date, m.shift, m.role_id, m.item_id;

-- ---------------------------------------------------------------------------
-- 7. Grants and comments
-- ---------------------------------------------------------------------------
revoke all on gt_packages_v from anon, authenticated;
grant select on gt_packages_v to authenticated;
revoke all on gt_manpower_role_days from anon, authenticated;
grant select on gt_manpower_role_days to authenticated;

comment on view gt_packages_v is
  'Gói thầu (0054): packages the caller reads, with project and contractor names (owner rights, CR-4) (0057: + hours_per_shift, warn_pct, thinner_norm_pct) (0061: + kpi_plan_color, kpi_actual_color).';
comment on view gt_manpower_role_days is
  'Gói thầu (0061): headcount per package, day, shift, role and item (R8-MP-5), for the Nhân lực chart.';

-- ---------------------------------------------------------------------------
-- 8. Prove it
-- ---------------------------------------------------------------------------
-- Shape first, then behaviour on probe rows rolled back (GTPRB). Probe
-- accounts admin / gs (member of the probe project) / contractor U1 (C1,
-- given K). The fixture is written directly as the migration role with the
-- caller's claims (the stamps read them); gt_save_manpower (0058) runs as
-- `authenticated` (SET ROLE inside the probe), as the app calls it.
do $$
declare
  n          int;
  f          text;
  msg        text;
  st         text;
  i          int;
  t          text;
  me         name := current_user;
  suffix     text := replace(gen_random_uuid()::text, '-', '');
  today      date := gt_today();
  pkv_cols   text := 'id,code,name,project_id,project_code,project_name,contractor_id,contractor_name,'
                     || 'start_date,end_date,status,edit_window_days,created_at,created_by_name,updated_at,'
                     || 'updated_by_name,hours_per_shift,warn_pct,thinner_norm_pct,kpi_plan_color,kpi_actual_color';
  palette    text := '#0a8175,#88690b,#2563eb,#8f1d21,#a13a97,#d22766,#cf813a,#1e9dd1';
  helpers    text[] := array['public.gt_actor_name()', 'public.gt_role_default_color(integer)',
                             'public.gt_roles_default_color()', 'public.gt_stamp()'];
  -- Probes: 1 admin, 2 gs (member), 3 U1.
  roles      text[] := array['admin', 'gs', 'contractor'];
  ids        uuid[] := '{}';
  uid        uuid;
  admin_id   uuid;
  gs_id      uuid;
  gs_name    text;
  u1         uuid;
  u1_name    text;
  prj        uuid;
  c1         uuid;
  pk         uuid;
  d          uuid;
  lz         uuid;
  lp         uuid;
  s1         uuid;
  p1         uuid;
  z1         uuid;
  mat        uuid;
  r_admin    uuid;
  r_u1       uuid;
  foreman    uuid;
  role7      uuid;
  checks     text[];
begin
  -- Columns: the waste pair on both event tables, the KPI colours, the
  -- role colour NOT NULL, the slip columns; their checks.
  select count(*) into n from pg_attribute
  where not attisdropped and (
        (attrelid = 'public.gt_zone_events'::regclass and attname = 'waste_hours' and attnotnull and atthasdef
         and format_type(atttypid, atttypmod) = 'numeric(8,2)')
     or (attrelid = 'public.gt_zone_events'::regclass and attname = 'waste_reason' and not attnotnull
         and format_type(atttypid, atttypmod) = 'text')
     or (attrelid = 'public.gt_pct_events'::regclass and attname = 'waste_hours' and attnotnull and atthasdef
         and format_type(atttypid, atttypmod) = 'numeric(8,2)')
     or (attrelid = 'public.gt_pct_events'::regclass and attname = 'waste_reason' and not attnotnull
         and format_type(atttypid, atttypmod) = 'text')
     or (attrelid = 'public.gt_packages'::regclass and attname in ('kpi_plan_color', 'kpi_actual_color')
         and not attnotnull and format_type(atttypid, atttypmod) = 'text')
     or (attrelid = 'public.gt_roles'::regclass and attname = 'color' and attnotnull
         and format_type(atttypid, atttypmod) = 'text')
     or (attrelid = 'public.gt_receipts'::regclass and attname = 'slip_id' and not attnotnull
         and format_type(atttypid, atttypmod) = 'uuid')
     or (attrelid = 'public.gt_issues'::regclass and attname = 'slip_id' and not attnotnull
         and format_type(atttypid, atttypmod) = 'uuid')
     or (attrelid = 'public.gt_issues'::regclass and attname = 'slip_no' and not attnotnull
         and format_type(atttypid, atttypmod) = 'text'));
  if n <> 10 then
    raise exception '0061: % of the 10 new columns exist with their type and nullability', n;
  end if;
  select count(*) into n from pg_constraint
  where contype = 'c' and conname in (
    'gt_zone_events_waste_check', 'gt_pct_events_waste_check', 'gt_packages_kpi_plan_color_check',
    'gt_packages_kpi_actual_color_check', 'gt_roles_color_check', 'gt_issues_slip_no_check');
  if n <> 6 then
    raise exception '0061: % of the 6 new checks exist', n;
  end if;
  select count(*) into n from pg_indexes
  where schemaname = 'public' and indexname in ('gt_receipts_slip_id_idx', 'gt_issues_slip_id_idx');
  if n <> 2 then
    raise exception '0061: % of the 2 slip indexes exist', n;
  end if;

  -- gt_packages_v: still security_barrier with owner rights and the
  -- gt_my_packages() filter; the 0057 columns in order, the two colours
  -- appended last; authenticated reads it, anon nothing.
  if not exists (
    select 1 from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'v' and relname = 'gt_packages_v'
      and reloptions @> array['security_barrier=true']
      and not coalesce(reloptions @> array['security_invoker=true'], false)
  ) or pg_get_viewdef('public.gt_packages_v'::regclass) not like '%gt_my_packages()%' then
    raise exception '0061: gt_packages_v is missing, not security_barrier, or not filtered by gt_my_packages()';
  end if;
  select string_agg(a.attname::text, ',' order by a.attnum) into f
  from pg_attribute a
  where a.attrelid = 'public.gt_packages_v'::regclass and a.attnum > 0 and not a.attisdropped;
  if f is distinct from pkv_cols then
    raise exception '0061: gt_packages_v columns are % (expected %)', f, pkv_cols;
  end if;

  -- gt_manpower_role_days: security_invoker, its columns, readable by
  -- authenticated only.
  if not exists (
    select 1 from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'v' and relname = 'gt_manpower_role_days'
      and reloptions @> array['security_invoker=true']
  ) then
    raise exception '0061: gt_manpower_role_days is missing or not security_invoker';
  end if;
  select string_agg(a.attname::text, ',' order by a.attnum) into f
  from pg_attribute a
  where a.attrelid = 'public.gt_manpower_role_days'::regclass and a.attnum > 0 and not a.attisdropped;
  if f is distinct from 'package_id,work_date,shift,role_id,item_id,people' then
    raise exception '0061: gt_manpower_role_days columns are %', f;
  end if;
  foreach t in array array['gt_packages_v', 'gt_manpower_role_days'] loop
    if has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update')
       or has_table_privilege('authenticated', 'public.' || t, 'delete')
       or not has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception '0061: % has the wrong grants', t;
    end if;
  end loop;

  -- The role colour trigger: enabled, BEFORE INSERT with its WHEN; the
  -- audit trigger of gt_roles enabled again; every role coloured.
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.gt_roles'::regclass and tgname = 'gt_roles_default_color' and not tgisinternal
      and tgenabled = 'O' and tgqual is not null and (tgtype & 2) = 2 and (tgtype & 4) = 4 and (tgtype & 16) = 0
  ) then
    raise exception '0061: trigger gt_roles_default_color is missing, disabled or not BEFORE INSERT WHEN';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.gt_roles'::regclass and tgname = 'gt_roles_audit' and not tgisinternal and tgenabled = 'O'
  ) then
    raise exception '0061: trigger gt_roles_audit is not enabled again';
  end if;
  if exists (select 1 from gt_roles r where r.color is distinct from gt_role_default_color(r.seq)) then
    raise exception '0061: a role''s colour is not its seq''s palette colour after the backfill';
  end if;
  select string_agg(gt_role_default_color(x), ',' order by x) into f from generate_series(1, 8) x;
  if f is distinct from palette or gt_role_default_color(9) <> '#0a8175' or gt_role_default_color(15) <> '#cf813a' then
    raise exception '0061: gt_role_default_color is % (expected % repeating)', f, palette;
  end if;

  -- Helpers and trigger functions: pinned invokers no client role
  -- executes; gt_stamp names through gt_actor_name(); every gt_ function
  -- pinned with one overload.
  foreach f in array helpers loop
    if not exists (
      select 1 from pg_proc
      where oid = to_regprocedure(f) and not prosecdef and proconfig @> array['search_path=public, pg_temp']
    ) then
      raise exception '0061: % is missing or not a pinned security invoker function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0061: anon or authenticated can execute %', f;
    end if;
  end loop;
  if not exists (select 1 from pg_proc where oid = 'public.gt_stamp()'::regprocedure
                 and prosrc like '%gt_actor_name()%' and prosrc like '%old.updated_by_name%') then
    raise exception '0061: gt_stamp does not name through gt_actor_name() or keep the editor on an admin update';
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0061: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) o;
  if n <> 0 then
    raise exception '0061: % gt_ function name(s) have more than one overload', n;
  end if;

  -- The backfill: no stored name whose actor is an admin is left.
  for t in
    select c.relname::text
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'gt\_%'
      and c.relname <> 'gt_audit_log'
      and exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'created_by_name' and not a.attisdropped)
  loop
    execute format(
      'select count(*) from %I where created_by in (select a.id from profiles a where a.role = ''admin'')'
      || ' and created_by_name is not null', t) into n;
    if n <> 0 then
      raise exception '0061: % row(s) of % still name an admin creator', n, t;
    end if;
    if exists (select 1 from pg_attribute a
               where a.attrelid = ('public.' || t)::regclass and a.attname = 'updated_by_name' and not a.attisdropped) then
      execute format(
        'select count(*) from %I where updated_by in (select a.id from profiles a where a.role = ''admin'')'
        || ' and updated_by_name is not null', t) into n;
      if n <> 0 then
        raise exception '0061: % row(s) of % still name an admin editor', n, t;
      end if;
      -- ... and no admin is the editor of a row a non-admin created (the
      -- creator stands in for the admin, CR5-10).
      execute format(
        'select count(*) from %I where updated_by in (select a.id from profiles a where a.role = ''admin'')'
        || ' and created_by is not null'
        || ' and created_by not in (select a.id from profiles a where a.role = ''admin'')', t) into n;
      if n <> 0 then
        raise exception '0061: % row(s) of % name an admin editor over a non-admin creator', n, t;
      end if;
    end if;
    if exists (select 1 from pg_attribute a
               where a.attrelid = ('public.' || t)::regclass and a.attname = 'undone_by_name' and not a.attisdropped) then
      execute format(
        'select count(*) from %I where undone_by in (select a.id from profiles a where a.role = ''admin'')'
        || ' and undone_by_name is not null', t) into n;
      if n <> 0 then
        raise exception '0061: % row(s) of % still name an admin undo', n, t;
      end if;
    end if;
  end loop;

  begin
    -- Probe accounts.
    for i in 1 .. 3 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0061_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0061_probe_' || i || '_' || suffix, '0061 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    gs_id := ids[2];
    gs_name := '0061 probe 2 ' || suffix;
    u1 := ids[3];
    u1_name := '0061 probe 3 ' || suffix;

    -- The fixture, as the admin: package K of the probe project (the GS a
    -- member), given to U1; a zones leaf LZ on drawing D (zone Z1, step S1),
    -- a percent leaf LP (step P1), a material.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() or gt_actor_name() is not null then
      raise exception '0061: the probe cannot act as an admin, or the admin has a name';
    end if;
    insert into projects (name, code) values ('0061 probe', '__0061_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, gs_id);
    insert into gt_contractors (name) values ('0061 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0061_K_' || suffix, '0061 probe K', today - 10, today + 30)
    returning id into pk;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1);
    insert into gt_drawings (package_id, seq, name) values (pk, 1, 'D') returning id into d;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
      values (pk, null, 1, 'LZ', 0.5, 'zones', d) returning id into lz;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 2, 'LP', 0.5, 'percent', 100) returning id into lp;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lz, 1, 'S1', 1, '#FF0000')
      returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lp, 1, 'P1', 1, '#FF0000')
      returning id into p1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, lz, 'Z1', 0, 0, 0.5, 0.5, 10) returning id into z1;
    insert into gt_materials (package_id, name, unit, grp, seq) values (pk, 'Vật tư 1', 'Lít', 'other', 1)
      returning id into mat;

    -- A new package's six roles: the palette colours of seq 1..6, and no
    -- admin name.
    select string_agg(r.color, ',' order by r.seq) into f from gt_roles r where r.package_id = pk;
    if f is distinct from '#0a8175,#88690b,#2563eb,#8f1d21,#a13a97,#d22766' then
      raise exception '0061: the seeded roles are coloured % ', f;
    end if;
    if exists (select 1 from gt_roles r where r.package_id = pk
               and (r.created_by is distinct from admin_id or r.created_by_name is not null
                    or r.updated_by is distinct from admin_id or r.updated_by_name is not null)) then
      raise exception '0061: the seeded roles are not stamped with the admin and no name';
    end if;
    -- A new role takes its seq's colour; an explicit colour stands.
    insert into gt_roles (package_id, name, kind, seq) values (pk, 'Rigger', 'direct', 7) returning id into role7;
    if (select color from gt_roles where id = role7) is distinct from '#cf813a' then
      raise exception '0061: a role of seq 7 did not get the palette colour #cf813a';
    end if;
    insert into gt_roles (package_id, name, kind, seq, color) values (pk, 'Fitter', 'direct', 8, '#123abc')
      returning id into role7;
    if (select color from gt_roles where id = role7) is distinct from '#123abc' then
      raise exception '0061: an explicit role colour was overwritten';
    end if;

    -- (1) An admin's receipt: created_by the admin, no name.
    insert into gt_receipts (package_id, work_date, material_id, qty) values (pk, today, mat, 10)
      returning id into r_admin;
    if not exists (select 1 from gt_receipts
                   where id = r_admin and created_by = admin_id and created_by_name is null
                     and updated_by = admin_id and updated_by_name is null) then
      raise exception '0061: an admin insert is not stamped with the admin and no name';
    end if;

    -- (2) U1 inserts, the admin updates: updated_* stay U1's.
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true);
    insert into gt_receipts (package_id, work_date, material_id, qty) values (pk, today, mat, 5)
      returning id into r_u1;
    if not exists (select 1 from gt_receipts
                   where id = r_u1 and created_by = u1 and created_by_name = u1_name
                     and updated_by = u1 and updated_by_name = u1_name) then
      raise exception '0061: a contractor insert is not stamped with its name';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    update gt_receipts set qty = 6 where id = r_u1;
    if not exists (select 1 from gt_receipts
                   where id = r_u1 and qty = 6 and created_by_name = u1_name
                     and updated_by = u1 and updated_by_name = u1_name) then
      raise exception '0061: an admin update did not keep the contractor''s updated_by / updated_by_name';
    end if;
    -- ... and an admin update that pre-sets its own stamps keeps them too.
    update gt_receipts set note = 'A', updated_by = admin_id, updated_by_name = 'x' where id = r_u1;
    if not exists (select 1 from gt_receipts
                   where id = r_u1 and note = 'A' and updated_by = u1 and updated_by_name = u1_name) then
      raise exception '0061: an admin update that set the stamps itself overwrote the contractor''s';
    end if;

    -- (4) A GS (in scope) updates U1's row: the GS is stamped with its name.
    perform set_config('request.jwt.claims', json_build_object('sub', gs_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', gs_id::text, true);
    update gt_receipts set qty = 7 where id = r_u1;
    if not exists (select 1 from gt_receipts
                   where id = r_u1 and qty = 7 and updated_by = gs_id and updated_by_name = gs_name
                     and created_by = u1 and created_by_name = u1_name) then
      raise exception '0061: a GS update is not stamped with the GS and its name';
    end if;

    -- (3) U1 saves a manpower sheet (0058's gt_save_manpower, as
    -- authenticated); the admin re-saves it with other rows only, the note
    -- unchanged: the sheet still names U1.
    select r.id into foreman from gt_roles r where r.package_id = pk and r.name = 'Foreman';
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', u1::text, true),
            set_config('role', 'authenticated', true);
    perform gt_save_manpower(pk, today, 'day', jsonb_build_array(jsonb_build_object('role_id', foreman, 'headcount', 2)),
                             '[]'::jsonb, 'N1');
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    perform gt_save_manpower(pk, today, 'day', jsonb_build_array(jsonb_build_object('role_id', foreman, 'headcount', 3)),
                             '[]'::jsonb, 'N1');
    perform set_config('role', me::text, true);
    if not exists (select 1 from gt_manpower_sheets
                   where package_id = pk and work_date = today and shift = 'day' and note = 'N1'
                     and created_by = u1 and created_by_name = u1_name
                     and updated_by = u1 and updated_by_name = u1_name) then
      raise exception '0061: the admin''s re-save of a contractor''s manpower sheet did not keep the contractor''s name';
    end if;
    if (select count(*) from gt_manpower_role_days where package_id = pk) <> 1
       or not exists (select 1 from gt_manpower_role_days
                      where package_id = pk and work_date = today and shift = 'day' and role_id = foreman
                        and item_id is null and people = 3) then
      raise exception '0061: gt_manpower_role_days does not show Foreman 3 on the day shift';
    end if;

    -- The new checks: {statement, constraint name}; each must fail with a
    -- check violation on that constraint (run as the admin).
    insert into gt_zone_events (package_id, zone_id, zone_code, item_id, batch_id, from_step_id, to_step_id,
                                from_seq, to_seq, area_m2, work_date, waste_hours, waste_reason)
    values (pk, z1, 'Z1', lz, gen_random_uuid(), null, s1, 0, 1, 10, today, 1.5, 'Mưa');
    insert into gt_pct_events (package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, to_pct,
                               area_m2, work_date)
    values (pk, lp, p1, gen_random_uuid(), 'P1', 1, 0, 10, 100, today);
    if not exists (select 1 from gt_zone_events where zone_id = z1 and waste_hours = 1.5 and waste_reason = 'Mưa')
       or not exists (select 1 from gt_pct_events where item_id = lp and waste_hours = 0 and waste_reason is null) then
      raise exception '0061: the waste columns do not store a waste or default to 0 / null';
    end if;
    checks := array[
      format('insert into gt_zone_events (package_id, zone_id, zone_code, item_id, batch_id, to_step_id, from_seq, '
             || 'to_seq, area_m2, work_date, waste_hours) values (%L, %L, %L, %L, %L, %L, 0, 1, 10, %L, 1)',
             pk, z1, 'Z1', lz, gen_random_uuid(), s1, today),
      'gt_zone_events_waste_check',
      format('insert into gt_zone_events (package_id, zone_id, zone_code, item_id, batch_id, to_step_id, from_seq, '
             || 'to_seq, area_m2, work_date, waste_reason) values (%L, %L, %L, %L, %L, %L, 0, 1, 10, %L, %L)',
             pk, z1, 'Z1', lz, gen_random_uuid(), s1, today, 'Mưa'),
      'gt_zone_events_waste_check',
      format('insert into gt_pct_events (package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, '
             || 'to_pct, work_date, waste_hours, waste_reason) values (%L, %L, %L, %L, %L, 1, 0, 10, %L, 1, %L)',
             pk, lp, p1, gen_random_uuid(), 'P1', today, ' Mưa'),
      'gt_pct_events_waste_check',
      format('insert into gt_pct_events (package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, '
             || 'to_pct, work_date, waste_hours, waste_reason) values (%L, %L, %L, %L, %L, 1, 0, 10, %L, -1, %L)',
             pk, lp, p1, gen_random_uuid(), 'P1', today, 'Mưa'),
      'gt_pct_events_waste_check',
      format('insert into gt_pct_events (package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, '
             || 'to_pct, work_date, waste_hours, waste_reason) values (%L, %L, %L, %L, %L, 1, 0, 10, %L, 1, %L)',
             pk, lp, p1, gen_random_uuid(), 'P1', today, repeat('x', 201)),
      'gt_pct_events_waste_check',
      format('update gt_packages set kpi_plan_color = %L where id = %L', '#ABCDEF', pk),
      'gt_packages_kpi_plan_color_check',
      format('update gt_packages set kpi_actual_color = %L where id = %L', 'red', pk),
      'gt_packages_kpi_actual_color_check',
      format('update gt_roles set color = %L where id = %L', '#12345', foreman),
      'gt_roles_color_check',
      format('insert into gt_issues (package_id, work_date, material_id, qty, slip_no) values (%L, %L, %L, 1, %L)',
             pk, today, mat, ' P1'),
      'gt_issues_slip_no_check'];
    for i in 1 .. cardinality(checks) by 2 loop
      st := null;
      msg := null;
      begin
        execute checks[i];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = constraint_name;
      end;
      if st is distinct from '23514' or msg is distinct from checks[i + 1] then
        raise exception '0061: % gave % % (expected 23514 %)', checks[i], st, msg, checks[i + 1];
      end if;
    end loop;
    update gt_packages set kpi_plan_color = '#abcdef', kpi_actual_color = null where id = pk;
    if not exists (select 1 from gt_packages_v where id = pk and kpi_plan_color = '#abcdef' and kpi_actual_color is null) then
      raise exception '0061: gt_packages_v does not carry the KPI colours';
    end if;

    raise exception using errcode = 'GTPRB', message = '0061 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0061: the probe caller outlived its rollback';
  end if;
end $$;
