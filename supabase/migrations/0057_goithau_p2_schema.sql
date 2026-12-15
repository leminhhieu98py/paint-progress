-- 0057: Gói thầu -- phase 2 schema (spec 2026-12-14-goithau §16.2 [P2]
-- with R3-ROLES, §17 R3-AUDIT / R3-VERIFY / R3-SETTINGS / R3-LOAD;
-- contract-p23 §1.0, §1.1, rulings CR3-2, CR3-3, CR3-4, CR3-9, CR3-10).
--
-- What phase 2 of the contractor-package module stores: the package
-- settings (hours per shift, the warning band, the thinner norm), the plan
-- of each step of a leaf (Kế hoạch), the plan zones drawn over the zones of
-- a zones leaf, the roles of a package (Foreman, Painter, ...) and the
-- manpower sheets of a day and shift with their headcounts and overtime
-- (Nhân lực). It also adds the two aggregate views the Năng suất and Nhân
-- lực tabs read, re-creates gt_packages_v with the settings appended, and
-- gives every package -- existing and new -- the six default roles. The
-- functions the client writes through are NOT here: 0058.
--
-- Apply order for the 4.1.0 release:
--   0057 -> 0058 -> 0059 -> 0060 -> app 4.1.0.
-- All additive: a 4.0.0 client keeps working (gt_save_package keeps its
-- signature; gt_packages_v only appends columns; gt_copy_config and
-- gt_delete_item keep their signatures).
-- 0057 needs the tables, predicates and helpers of 0054 (gt_my_packages,
-- gt_stamp, gt_audit, gt_today).
--
-- ---------------------------------------------------------------------------
-- Who may do what, and where it is enforced
-- ---------------------------------------------------------------------------
--   * Reading: as every table under a package (0054, CR-3): `package_id`
--     on every row and one policy `package_id in (select
--     gt_my_packages())`. The two views are security_invoker, so they read
--     through those same policies.
--   * Writing: no INSERT / UPDATE / DELETE policy, and INSERT / UPDATE /
--     DELETE / TRUNCATE revoked from authenticated; every write goes through
--     a 0058 security definer function. anon holds nothing.
--
-- ---------------------------------------------------------------------------
-- Rules that live in the tables and triggers, whoever writes
-- ---------------------------------------------------------------------------
--   * Composite (package_id, x_id) foreign keys within a package (CR-3).
--     Entry rows reference items and roles ON DELETE CASCADE, guarded by
--     the deleting functions (CR3-4): RESTRICT would fire before a package
--     delete reaches the referencing rows.
--   * One plan per step (gt_plans_step_key); a plan zone belongs to a zones
--     leaf; a zone is in at most one plan zone per step and only in a plan
--     zone of its own item and drawing (checked at write time, CR3-13).
--   * A manpower row of an indirect role names no item, a direct role's
--     names a leaf; overtime names a leaf. Only non-zero headcounts and
--     hours are stored (R3-LOAD): a zero is the absence of a row.
--   * Hours = headcount x the package's CURRENT hours_per_shift, computed
--     in the views (CR3-9): changing the setting re-states past hours.
--
-- ---------------------------------------------------------------------------
-- Stamps and audit (R3-AUDIT, CR-13)
-- ---------------------------------------------------------------------------
-- gt_stamp() of 0054 on gt_plans, gt_plan_zones, gt_plan_zone_members,
-- gt_roles and gt_manpower_sheets (the sheet carries who and when for its
-- headcount and overtime rows). gt_audit() of 0054, unchanged, on the four
-- configuration tables gt_plans, gt_plan_zones, gt_plan_zone_members and
-- gt_roles: each has a surrogate `id uuid`, which gt_audit() logs as the
-- row id. Manpower sheets are not audited (replace semantics, CR3-5).
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * gt_packages gains hours_per_shift (8), warn_pct (5) and
--     thinner_norm_pct (10), NOT NULL with defaults; gt_save_package (0055)
--     leaves them at their defaults. gt_packages_v appends them; the 4.0.0
--     client selects named columns and does not see them.
--   * Every package gets six roles; their insert is in gt_audit_log (no
--     actor for the backfill), so a 4.0.0 «Nhật ký cấu hình» lists them
--     under the raw table name gt_roles.
--   * A package created by a 4.0.0 client (gt_save_package) gets the six
--     roles from the trigger; a package delete also deletes its roles,
--     plans, plan zones and manpower (all cascade).
-- Otherwise purely additive: no existing column, policy or function
-- changes. Safe to apply ahead of the app; the reverse order is not.

-- ---------------------------------------------------------------------------
-- 1. Package settings (R3-SETTINGS, CR3-2)
-- ---------------------------------------------------------------------------
-- All three here, so 0058's gt_save_package_settings has one signature for
-- the release. Percentages are 0..100 numbers (warn_pct 5 = ±5 points).
alter table gt_packages
  add column hours_per_shift numeric(4,2) not null default 8
    constraint gt_packages_hours_per_shift_check check (hours_per_shift > 0 and hours_per_shift <= 24),
  add column warn_pct numeric(5,2) not null default 5
    constraint gt_packages_warn_pct_check check (warn_pct >= 0 and warn_pct <= 100),
  add column thinner_norm_pct numeric(5,2) not null default 10
    constraint gt_packages_thinner_norm_pct_check check (thinner_norm_pct >= 0 and thinner_norm_pct <= 100);

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------
-- Stamps as 0054: created_by, created_by_name, created_at, updated_by,
-- updated_by_name, updated_at (gt_plan_zone_members carries the created_*
-- trio only; gt_manpower and gt_overtime none -- their sheet is stamped).
-- Every actor column is a NAMED foreign key onto profiles, on delete set
-- null.

-- The plan of one step of a leaf (GT-PLAN-1/2): one per step, admin only,
-- edits overwrite (R3-5). planned_area_m2 null = the step's remaining area
-- at the start (CR3-6).
create table gt_plans (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  item_id         uuid not null,
  step_id         uuid not null,
  start_date      date not null,
  end_date        date not null,
  planned_area_m2 numeric(12,2),
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_plans_area_check check (planned_area_m2 >= 0),
  constraint gt_plans_window_check check (end_date >= start_date),
  constraint gt_plans_step_key unique (item_id, step_id),
  constraint gt_plans_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete cascade,
  constraint gt_plans_step_fkey
    foreign key (item_id, step_id) references gt_steps (item_id, id) on delete cascade,
  constraint gt_plans_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_plans_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index gt_plans_package_id_idx on gt_plans (package_id);

-- A plan zone (GT-PLAN-3, R3-PZ): a named group of zones of one zones leaf
-- on one drawing, planned for one step. color null = the palette by
-- position.
create table gt_plan_zones (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  drawing_id      uuid not null,
  item_id         uuid not null,
  step_id         uuid not null,
  name            text not null,
  start_date      date not null,
  end_date        date not null,
  color           text,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_plan_zones_package_id_id_key unique (package_id, id),
  constraint gt_plan_zones_id_step_id_key unique (id, step_id),
  constraint gt_plan_zones_drawing_fkey
    foreign key (package_id, drawing_id) references gt_drawings (package_id, id) on delete cascade,
  constraint gt_plan_zones_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete cascade,
  constraint gt_plan_zones_step_fkey
    foreign key (item_id, step_id) references gt_steps (item_id, id) on delete cascade,
  constraint gt_plan_zones_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 100),
  constraint gt_plan_zones_color_check check (color ~ '^#[0-9a-f]{6}$'),
  constraint gt_plan_zones_window_check check (end_date >= start_date),
  constraint gt_plan_zones_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_plan_zones_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_plan_zones_name_key on gt_plan_zones (drawing_id, step_id, lower(name));
create index gt_plan_zones_package_id_idx on gt_plan_zones (package_id);
create index gt_plan_zones_item_id_idx on gt_plan_zones (item_id);

-- The zones of a plan zone. step_id repeats the plan zone's (kept equal by
-- the cascading foreign key) so a zone sits in at most one plan zone per
-- step.
create table gt_plan_zone_members (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  plan_zone_id    uuid not null,
  step_id         uuid not null,
  zone_id         uuid not null,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  constraint gt_plan_zone_members_zone_key unique (plan_zone_id, zone_id),
  constraint gt_plan_zone_members_step_key unique (zone_id, step_id),
  constraint gt_plan_zone_members_plan_zone_fkey
    foreign key (package_id, plan_zone_id) references gt_plan_zones (package_id, id) on delete cascade,
  constraint gt_plan_zone_members_plan_zone_step_fkey
    foreign key (plan_zone_id, step_id) references gt_plan_zones (id, step_id)
    on delete cascade on update cascade,
  constraint gt_plan_zone_members_zone_fkey
    foreign key (package_id, zone_id) references gt_zones (package_id, id) on delete cascade,
  constraint gt_plan_zone_members_created_by_fkey
    foreign key (created_by) references profiles on delete set null
);
create index gt_plan_zone_members_package_id_idx on gt_plan_zone_members (package_id);

-- Vai trò of a package (GT-MP-1): direct roles work on a leaf, indirect
-- roles on the package. Seeded with six defaults (section 5, R3-ROLES).
-- A role with headcounts is deactivated, not deleted (0058).
create table gt_roles (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  name            text not null,
  kind            text not null,
  seq             int not null,
  active          boolean not null default true,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_roles_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_roles_package_id_id_key unique (package_id, id),
  constraint gt_roles_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 100),
  constraint gt_roles_kind_check check (kind in ('direct', 'indirect')),
  constraint gt_roles_seq_check check (seq >= 1),
  constraint gt_roles_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_roles_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_roles_name_key on gt_roles (package_id, lower(name));
create index gt_roles_package_seq_idx on gt_roles (package_id, seq);

-- One manpower sheet per date x shift (GT-MP-2); a night shift belongs to
-- the day it starts (R3-6). Saving a sheet replaces its rows (0058).
create table gt_manpower_sheets (
  package_id      uuid not null,
  work_date       date not null,
  shift           text not null,
  note            text not null default '',
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_manpower_sheets_pkey primary key (package_id, work_date, shift),
  constraint gt_manpower_sheets_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_manpower_sheets_shift_check check (shift in ('day', 'night')),
  constraint gt_manpower_sheets_note_check check (length(note) <= 1000),
  constraint gt_manpower_sheets_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_manpower_sheets_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);

-- Headcount of a role on a sheet: item_id null = an indirect role, a leaf
-- = a direct role working on that item (gt_manpower_assert_row). The
-- role and item foreign keys cascade; 0058 refuses those deletes first.
create table gt_manpower (
  id              bigint generated always as identity primary key,
  package_id      uuid not null,
  work_date       date not null,
  shift           text not null,
  role_id         uuid not null,
  item_id         uuid,
  headcount       int not null,
  constraint gt_manpower_headcount_check check (headcount > 0 and headcount <= 1000),
  constraint gt_manpower_sheet_fkey
    foreign key (package_id, work_date, shift) references gt_manpower_sheets on delete cascade,
  constraint gt_manpower_role_fkey
    foreign key (package_id, role_id) references gt_roles (package_id, id) on delete cascade,
  constraint gt_manpower_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete cascade
);
create unique index gt_manpower_key
  on gt_manpower (package_id, work_date, shift, role_id, item_id) nulls not distinct;
create index gt_manpower_package_item_work_date_idx on gt_manpower (package_id, item_id, work_date);
create index gt_manpower_role_id_idx on gt_manpower (role_id);

-- Overtime hours on a leaf for a sheet (R3-6: time a worker spends on an
-- item other than his main one is that item's overtime).
create table gt_overtime (
  id              bigint generated always as identity primary key,
  package_id      uuid not null,
  work_date       date not null,
  shift           text not null,
  item_id         uuid not null,
  hours           numeric(6,2) not null,
  constraint gt_overtime_hours_check check (hours > 0 and hours <= 9999.99),
  constraint gt_overtime_sheet_fkey
    foreign key (package_id, work_date, shift) references gt_manpower_sheets on delete cascade,
  constraint gt_overtime_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete cascade,
  constraint gt_overtime_key unique (package_id, work_date, shift, item_id)
);
create index gt_overtime_package_item_work_date_idx on gt_overtime (package_id, item_id, work_date);

-- ---------------------------------------------------------------------------
-- 3. Shape triggers (contract-p23 §1.1), whoever writes
-- ---------------------------------------------------------------------------
-- BEFORE, FOR EACH ROW, security invoker, as 0054 section 5: every writer
-- is a definer function running as the owner (or a SQL session). The 0058
-- functions check the same rules first with the same messages. A "leaf" is
-- an item with a mode. A referenced row that does not exist is left to the
-- foreign keys.

-- A plan zone is drawn for a zones leaf only.
create or replace function gt_plan_zones_assert_item()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if (select i.mode from gt_items i where i.id = new.item_id and i.package_id = new.package_id)
     is distinct from 'zones' then
    raise exception 'Zone kế hoạch chỉ dùng cho hạng mục theo zone';
  end if;
  return new;
end;
$$;

-- A member zone is a zone of the plan zone's item, on its drawing.
create or replace function gt_plan_zone_members_assert_zone()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_code       text;
  v_item       uuid;
  v_drawing    uuid;
  v_pz_item    uuid;
  v_pz_drawing uuid;
begin
  select z.code, z.item_id, z.drawing_id into v_code, v_item, v_drawing
  from gt_zones z
  where z.id = new.zone_id and z.package_id = new.package_id;
  if not found then
    return new;
  end if;
  select pz.item_id, pz.drawing_id into v_pz_item, v_pz_drawing
  from gt_plan_zones pz
  where pz.id = new.plan_zone_id and pz.package_id = new.package_id;
  if not found then
    return new;
  end if;
  if v_item is distinct from v_pz_item or v_drawing <> v_pz_drawing then
    raise exception 'Zone % không thuộc hạng mục này', v_code;
  end if;
  return new;
end;
$$;

-- An indirect role names no item; a direct role names a leaf.
create or replace function gt_manpower_assert_row()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_name text;
  v_kind text;
begin
  select r.name, r.kind into v_name, v_kind
  from gt_roles r
  where r.id = new.role_id and r.package_id = new.package_id;
  if v_kind = 'indirect' and new.item_id is not null then
    raise exception 'Vai trò «%» là gián tiếp, không gắn hạng mục', v_name;
  end if;
  if v_kind = 'direct' and new.item_id is null then
    raise exception 'Vai trò «%» là trực tiếp, chọn hạng mục', v_name;
  end if;
  if new.item_id is not null
     and (select i.mode from gt_items i where i.id = new.item_id and i.package_id = new.package_id) is null then
    raise exception 'Chọn hạng mục lá của gói';
  end if;
  return new;
end;
$$;

-- Overtime is booked on a leaf.
create or replace function gt_overtime_assert_item()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if (select i.mode from gt_items i where i.id = new.item_id and i.package_id = new.package_id) is null then
    raise exception 'Chọn hạng mục lá của gói';
  end if;
  return new;
end;
$$;

revoke all on function gt_plan_zones_assert_item() from public, anon, authenticated;
revoke all on function gt_plan_zone_members_assert_zone() from public, anon, authenticated;
revoke all on function gt_manpower_assert_row() from public, anon, authenticated;
revoke all on function gt_overtime_assert_item() from public, anon, authenticated;

create trigger gt_plan_zones_assert_item
  before insert or update of item_id, step_id, drawing_id on gt_plan_zones
  for each row execute function gt_plan_zones_assert_item();
create trigger gt_plan_zone_members_assert_zone
  before insert or update of zone_id, plan_zone_id on gt_plan_zone_members
  for each row execute function gt_plan_zone_members_assert_zone();
create trigger gt_manpower_assert_row
  before insert or update on gt_manpower
  for each row execute function gt_manpower_assert_row();
create trigger gt_overtime_assert_item
  before insert or update of item_id on gt_overtime
  for each row execute function gt_overtime_assert_item();

-- ---------------------------------------------------------------------------
-- 4. Stamps and audit (0054's gt_stamp / gt_audit, unchanged)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  -- Stamps: not gt_manpower and gt_overtime (the sheet carries who and when).
  foreach t in array array[
    'gt_plans', 'gt_plan_zones', 'gt_plan_zone_members', 'gt_roles', 'gt_manpower_sheets'] loop
    execute format(
      'create trigger %I before insert or update on %I for each row execute function gt_stamp()',
      t || '_stamp', t);
  end loop;
  -- Audit: the four configuration tables (CR-13), deletes included.
  foreach t in array array['gt_plans', 'gt_plan_zones', 'gt_plan_zone_members', 'gt_roles'] loop
    execute format(
      'create trigger %I after insert or update or delete on %I for each row execute function gt_audit()',
      t || '_audit', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Default roles (R3-ROLES, CR3-3)
-- ---------------------------------------------------------------------------
-- Linh's workbook roles for every new package, whoever creates it (a 4.0.0
-- client during the deploy window included). AFTER INSERT: the roles
-- reference the package row. Stamped and audited as the package's creator.
create or replace function gt_packages_seed_roles()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  insert into gt_roles (package_id, name, kind, seq)
  values (new.id, 'Foreman', 'indirect', 1), (new.id, 'Line QC', 'indirect', 2),
         (new.id, 'Supervisor', 'indirect', 3), (new.id, 'Blaster', 'direct', 4),
         (new.id, 'Painter', 'direct', 5), (new.id, 'Helper', 'direct', 6);
  return null;
end;
$$;

revoke all on function gt_packages_seed_roles() from public, anon, authenticated;

create trigger gt_packages_seed_roles
  after insert on gt_packages
  for each row execute function gt_packages_seed_roles();

-- The same six roles for every existing package (the prod DailyRP package
-- opens Nhân lực usable). After the stamp and audit triggers: the rows are
-- logged, with no actor.
insert into gt_roles (package_id, name, kind, seq)
select pk.id, r.name, r.kind, r.seq
from gt_packages pk
cross join (values ('Foreman', 'indirect', 1), ('Line QC', 'indirect', 2), ('Supervisor', 'indirect', 3),
                   ('Blaster', 'direct', 4), ('Painter', 'direct', 5), ('Helper', 'direct', 6))
  as r (name, kind, seq)
where not exists (select 1 from gt_roles x where x.package_id = pk.id)
order by pk.id, r.seq;

-- ---------------------------------------------------------------------------
-- 6. Views (R3-LOAD, CR3-9, CR3-10; R3-SETTINGS)
-- ---------------------------------------------------------------------------
-- security_invoker: the caller's RLS on gt_manpower, gt_overtime, gt_roles,
-- gt_manpower_sheets and gt_packages decides the rows.

-- Direct hours per leaf and day (both shifts): direct headcount x the
-- package's current hours_per_shift, and overtime apart. Năng suất reads
-- this instead of the raw rows.
create view gt_direct_hours_daily with (security_invoker = true) as
select x.package_id, x.item_id, x.work_date,
       sum(x.hours)::numeric(12,2) as hours,
       sum(x.ot_hours)::numeric(12,2) as ot_hours
from (
  select m.package_id, m.item_id, m.work_date, m.headcount * pk.hours_per_shift as hours, 0::numeric as ot_hours
  from gt_manpower m
  join gt_roles r on r.id = m.role_id and r.kind = 'direct'
  join gt_packages pk on pk.id = m.package_id
  where m.item_id is not null
  union all
  select o.package_id, o.item_id, o.work_date, 0::numeric, o.hours from gt_overtime o
) x
group by x.package_id, x.item_id, x.work_date;

-- One row per manpower sheet: R3-LOAD's key columns first, then the day
-- figures the Nhân lực list shows (CR3-10).
create view gt_manpower_days with (security_invoker = true) as
select s.package_id, s.work_date, s.shift,
       coalesce(sum(m.headcount) filter (where m.item_id is null), 0)::int as indirect_people,
       (coalesce(sum(m.headcount) filter (where m.item_id is null), 0) * pk.hours_per_shift)::numeric(12,2)
         as indirect_hours,
       coalesce(sum(m.headcount) filter (where m.item_id is not null), 0)::int as direct_people,
       (coalesce(sum(m.headcount) filter (where m.item_id is not null), 0) * pk.hours_per_shift)::numeric(12,2)
         as direct_hours,
       coalesce((select sum(o.hours) from gt_overtime o
                  where o.package_id = s.package_id and o.work_date = s.work_date and o.shift = s.shift), 0)::numeric(12,2)
         as ot_hours,
       s.note, s.updated_at, s.updated_by_name
from gt_manpower_sheets s
join gt_packages pk on pk.id = s.package_id
left join gt_manpower m on m.package_id = s.package_id and m.work_date = s.work_date and m.shift = s.shift
group by s.package_id, s.work_date, s.shift, s.note, s.updated_at, s.updated_by_name, pk.hours_per_shift;

-- The package list view of 0054, unchanged but for the three settings
-- appended last (a 4.0.0 client's column list still matches). Owner
-- rights and security_barrier as 0054 (CR-4).
create or replace view gt_packages_v with (security_barrier = true) as
select pk.id, pk.code, pk.name, pk.project_id, pr.code as project_code, pr.name as project_name,
       pk.contractor_id, c.name as contractor_name, pk.start_date, pk.end_date, pk.status,
       pk.edit_window_days, pk.created_at, pk.created_by_name, pk.updated_at, pk.updated_by_name,
       pk.hours_per_shift, pk.warn_pct, pk.thinner_norm_pct
from gt_packages pk
join projects pr on pr.id = pk.project_id
join gt_contractors c on c.id = pk.contractor_id
where pk.id in (select gt_my_packages());

revoke all on gt_packages_v from anon, authenticated;
grant select on gt_packages_v to authenticated;

comment on view gt_packages_v is
  'Gói thầu (0054): packages the caller reads, with project and contractor names (owner rights, CR-4) (0057: + hours_per_shift, warn_pct, thinner_norm_pct).';
comment on view gt_direct_hours_daily is
  'Gói thầu (0057): direct hours (headcount x current hours_per_shift) and overtime per leaf and day (R3-LOAD, CR3-9).';
comment on view gt_manpower_days is
  'Gói thầu (0057): one row per manpower sheet with its indirect / direct people and hours and overtime (R3-LOAD, CR3-10).';

-- ---------------------------------------------------------------------------
-- 7. RLS and grants
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  -- Everything under a package follows its package (CR-3).
  foreach t in array array[
    'gt_plans', 'gt_plan_zones', 'gt_plan_zone_members', 'gt_roles', 'gt_manpower_sheets', 'gt_manpower',
    'gt_overtime'] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy %I on %I for select using (package_id in (select gt_my_packages()))', t || '_read', t);
  end loop;
end $$;

-- As 0054: fail closed on the grant, not only on the missing policy.
revoke all on gt_plans, gt_plan_zones, gt_plan_zone_members, gt_roles, gt_manpower_sheets, gt_manpower,
              gt_overtime
  from anon;
revoke insert, update, delete, truncate
  on gt_plans, gt_plan_zones, gt_plan_zone_members, gt_roles, gt_manpower_sheets, gt_manpower, gt_overtime
  from authenticated;
grant select
  on gt_plans, gt_plan_zones, gt_plan_zone_members, gt_roles, gt_manpower_sheets, gt_manpower, gt_overtime
  to authenticated;
revoke all on gt_direct_hours_daily, gt_manpower_days from anon, authenticated;
grant select on gt_direct_hours_daily, gt_manpower_days to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Prove it
-- ---------------------------------------------------------------------------
-- Shape first, then behaviour on probe rows rolled back (GTPRB). Probe
-- accounts admin / viewer / contractor U1 (C1, given K) / U2 (C1, given
-- only K2: a contractor of another package), created and rolled back here.
-- Fixture of K: a group G with two zones leaves L1 / L2 on drawing D (zones
-- Z1 of L1, Z2 of L2) and a percent leaf LP, written directly as the admin
-- (0058 proves its own functions). The reads run as `authenticated` (SET
-- ROLE inside the probe), so RLS is what is tested.
do $$
declare
  n          int;
  t          text;
  f          text;
  msg        text;
  st         text;
  i          int;
  me         name := current_user;
  suffix     text := replace(gen_random_uuid()::text, '-', '');
  today      date := gt_today();
  new_tables text[] := array[
    'gt_plans', 'gt_plan_zones', 'gt_plan_zone_members', 'gt_roles', 'gt_manpower_sheets', 'gt_manpower',
    'gt_overtime'];
  new_views  text[] := array['gt_direct_hours_daily', 'gt_manpower_days'];
  stamp_tables text[] := array[
    'gt_plans', 'gt_plan_zones', 'gt_plan_zone_members', 'gt_roles', 'gt_manpower_sheets'];
  audit_tables text[] := array['gt_plans', 'gt_plan_zones', 'gt_plan_zone_members', 'gt_roles'];
  cstamp_tables text[] := array['gt_plan_zone_members'];
  shape_triggers text[] := array[
    'gt_plan_zones.gt_plan_zones_assert_item', 'gt_plan_zone_members.gt_plan_zone_members_assert_zone',
    'gt_manpower.gt_manpower_assert_row', 'gt_overtime.gt_overtime_assert_item',
    'gt_packages.gt_packages_seed_roles'];
  trigger_fns text[] := array[
    'public.gt_plan_zones_assert_item()', 'public.gt_plan_zone_members_assert_zone()',
    'public.gt_manpower_assert_row()', 'public.gt_overtime_assert_item()', 'public.gt_packages_seed_roles()'];
  pkv_cols   text := 'id,code,name,project_id,project_code,project_name,contractor_id,contractor_name,'
                     || 'start_date,end_date,status,edit_window_days,created_at,created_by_name,updated_at,'
                     || 'updated_by_name,hours_per_shift,warn_pct,thinner_norm_pct';
  default_roles text := 'Foreman:indirect:1,Line QC:indirect:2,Supervisor:indirect:3,'
                        || 'Blaster:direct:4,Painter:direct:5,Helper:direct:6';
  -- Probes: 1 admin, 2 viewer, 3 U1, 4 U2.
  roles      text[] := array['admin', 'viewer', 'contractor', 'contractor'];
  e_k        boolean[] := array[true, true, true, false];   -- reads K's rows
  e_k2       int[] := array[6, 6, 0, 6];                     -- roles of K2 read
  ids        uuid[] := '{}';
  uid        uuid;
  admin_id   uuid;
  admin_name text;
  u1         uuid;
  u2         uuid;
  prj        uuid;
  c1         uuid;
  pk         uuid;
  pk2        uuid;
  d          uuid;
  g          uuid;
  l1         uuid;
  l2         uuid;
  lp         uuid;
  s1         uuid;
  s2         uuid;
  sp         uuid;
  z1         uuid;
  z2         uuid;
  pl         uuid;
  pz         uuid;
  pz2        uuid;
  pm         uuid;
  foreman    uuid;
  painter    uuid;
  checks     text[];
  want       text;
  got        text;
  g_k2       int;
begin
  -- Seven tables, RLS on every one, exactly one policy: the SELECT
  -- <table>_read through gt_my_packages() of the contract.
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity
    and relname = any (new_tables);
  if n <> 7 then
    raise exception '0057: % of the 7 new gt_ tables exist with row level security enabled', n;
  end if;
  foreach t in array new_tables loop
    select count(*) into n from pg_policies where schemaname = 'public' and tablename = t;
    if n <> 1 then
      raise exception '0057: % carries % policies, expected 1', t, n;
    end if;
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and cmd = 'SELECT' and policyname = t || '_read'
        and qual like '%package_id%' and qual like '%gt_my_packages()%'
    ) then
      raise exception '0057: the policy of % is missing, not SELECT-only, or not the contract''s', t;
    end if;
  end loop;

  -- Grants: anon nothing; authenticated reads and never writes (tables and
  -- views, gt_packages_v included after its re-creation).
  foreach t in array new_tables || new_views || array['gt_packages_v'] loop
    if has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('anon', 'public.' || t, 'insert')
       or has_table_privilege('anon', 'public.' || t, 'update')
       or has_table_privilege('anon', 'public.' || t, 'delete')
       or has_table_privilege('anon', 'public.' || t, 'truncate')
       or has_table_privilege('anon', 'public.' || t, 'references')
       or has_table_privilege('anon', 'public.' || t, 'trigger') then
      raise exception '0057: anon still holds a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update')
       or has_table_privilege('authenticated', 'public.' || t, 'delete')
       or has_table_privilege('authenticated', 'public.' || t, 'truncate') then
      raise exception '0057: authenticated holds a write grant on %', t;
    end if;
    if not has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception '0057: authenticated cannot select %', t;
    end if;
  end loop;

  -- The two aggregate views are security_invoker (the caller's RLS).
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'v' and relname = any (new_views)
    and reloptions @> array['security_invoker=true'];
  if n <> 2 then
    raise exception '0057: % of the 2 views exist with security_invoker', n;
  end if;
  select string_agg(a.attname::text, ',' order by a.attnum) into f
  from pg_attribute a
  where a.attrelid = 'public.gt_direct_hours_daily'::regclass and a.attnum > 0 and not a.attisdropped;
  if f is distinct from 'package_id,item_id,work_date,hours,ot_hours' then
    raise exception '0057: gt_direct_hours_daily columns are %', f;
  end if;
  select string_agg(a.attname::text, ',' order by a.attnum) into f
  from pg_attribute a
  where a.attrelid = 'public.gt_manpower_days'::regclass and a.attnum > 0 and not a.attisdropped;
  if f is distinct from 'package_id,work_date,shift,indirect_people,indirect_hours,direct_people,direct_hours,'
                        || 'ot_hours,note,updated_at,updated_by_name' then
    raise exception '0057: gt_manpower_days columns are %', f;
  end if;

  -- gt_packages_v: still security_barrier with owner rights and the
  -- gt_my_packages() filter; the 0054 columns in order, the three settings
  -- appended last.
  if not exists (
    select 1 from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'v' and relname = 'gt_packages_v'
      and reloptions @> array['security_barrier=true']
      and not coalesce(reloptions @> array['security_invoker=true'], false)
  ) or pg_get_viewdef('public.gt_packages_v'::regclass) not like '%gt_my_packages()%' then
    raise exception '0057: gt_packages_v is missing, not security_barrier, or not filtered by gt_my_packages()';
  end if;
  select string_agg(a.attname::text, ',' order by a.attnum) into f
  from pg_attribute a
  where a.attrelid = 'public.gt_packages_v'::regclass and a.attnum > 0 and not a.attisdropped;
  if f is distinct from pkv_cols then
    raise exception '0057: gt_packages_v columns are % (expected %)', f, pkv_cols;
  end if;

  -- The three package settings: typed, NOT NULL with a default, checked.
  select count(*) into n from pg_attribute
  where attrelid = 'public.gt_packages'::regclass and not attisdropped and attnotnull and atthasdef
    and ((attname = 'hours_per_shift' and format_type(atttypid, atttypmod) = 'numeric(4,2)')
      or (attname = 'warn_pct' and format_type(atttypid, atttypmod) = 'numeric(5,2)')
      or (attname = 'thinner_norm_pct' and format_type(atttypid, atttypmod) = 'numeric(5,2)'));
  if n <> 3 then
    raise exception '0057: % of the 3 package settings columns have their type, NOT NULL and a default', n;
  end if;
  select count(*) into n from pg_constraint
  where conrelid = 'public.gt_packages'::regclass and contype = 'c'
    and conname in ('gt_packages_hours_per_shift_check', 'gt_packages_warn_pct_check',
                    'gt_packages_thinner_norm_pct_check');
  if n <> 3 then
    raise exception '0057: % of the 3 package settings checks exist', n;
  end if;

  -- Foreign keys: none with a bare ON DELETE; actor columns named set-null
  -- keys onto profiles; the composite links within a package (CR-3); the
  -- member's step follows its plan zone's (ON UPDATE CASCADE).
  select count(*) into n from pg_constraint c join pg_class r on r.oid = c.conrelid
  where c.contype = 'f' and c.confdeltype = 'a' and r.relnamespace = 'public'::regnamespace
    and r.relname = any (new_tables);
  if n <> 0 then
    raise exception '0057: % new foreign key(s) have a bare ON DELETE', n;
  end if;
  foreach t in array stamp_tables loop
    if not exists (
      select 1 from pg_constraint
      where contype = 'f' and confdeltype = 'n' and conname = t || '_created_by_fkey'
        and conrelid = ('public.' || t)::regclass and confrelid = 'public.profiles'::regclass
    ) then
      raise exception '0057: %_created_by_fkey is missing or not on delete set null', t;
    end if;
    if not (t = any (cstamp_tables)) and not exists (
      select 1 from pg_constraint
      where contype = 'f' and confdeltype = 'n' and conname = t || '_updated_by_fkey'
        and conrelid = ('public.' || t)::regclass and confrelid = 'public.profiles'::regclass
    ) then
      raise exception '0057: %_updated_by_fkey is missing or not on delete set null', t;
    end if;
  end loop;
  select count(*) into n from pg_constraint
  where contype = 'f' and confdeltype = 'c' and array_length(conkey, 1) >= 2
    and conname in (
      'gt_plans_item_fkey', 'gt_plans_step_fkey', 'gt_plan_zones_drawing_fkey', 'gt_plan_zones_item_fkey',
      'gt_plan_zones_step_fkey', 'gt_plan_zone_members_plan_zone_fkey', 'gt_plan_zone_members_plan_zone_step_fkey',
      'gt_plan_zone_members_zone_fkey', 'gt_manpower_sheet_fkey', 'gt_manpower_role_fkey', 'gt_manpower_item_fkey',
      'gt_overtime_sheet_fkey', 'gt_overtime_item_fkey');
  if n <> 13 then
    raise exception '0057: % of the 13 composite cascading foreign keys exist', n;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'gt_plan_zone_members_plan_zone_step_fkey' and confupdtype = 'c'
  ) then
    raise exception '0057: gt_plan_zone_members_plan_zone_step_fkey does not cascade updates';
  end if;

  -- Indexes the screens and functions rely on (each table has one leading
  -- with package_id).
  select count(*) into n from pg_indexes
  where schemaname = 'public' and indexname in (
    'gt_plans_step_key', 'gt_plans_package_id_idx', 'gt_plan_zones_name_key', 'gt_plan_zones_package_id_idx',
    'gt_plan_zones_item_id_idx', 'gt_plan_zone_members_zone_key', 'gt_plan_zone_members_step_key',
    'gt_plan_zone_members_package_id_idx', 'gt_roles_name_key', 'gt_roles_package_seq_idx',
    'gt_manpower_sheets_pkey', 'gt_manpower_key', 'gt_manpower_package_item_work_date_idx',
    'gt_manpower_role_id_idx', 'gt_overtime_key', 'gt_overtime_package_item_work_date_idx');
  if n <> 16 then
    raise exception '0057: % of the 16 new gt_ indexes exist', n;
  end if;

  -- Triggers: stamp on 5 tables, audit on the 4 configuration tables, the
  -- 4 shape triggers and the seed trigger; all enabled.
  foreach t in array new_tables loop
    select count(*) into n from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = ('public.' || t)::regclass
      and tgname = t || '_stamp';
    if n <> (case when t = any (stamp_tables) then 1 else 0 end) then
      raise exception '0057: % has % enabled stamp trigger(s)', t, n;
    end if;
    select count(*) into n from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = ('public.' || t)::regclass
      and tgname = t || '_audit';
    if n <> (case when t = any (audit_tables) then 1 else 0 end) then
      raise exception '0057: % has % enabled audit trigger(s)', t, n;
    end if;
  end loop;
  foreach f in array shape_triggers loop
    if not exists (
      select 1 from pg_trigger
      where not tgisinternal and tgenabled = 'O'
        and tgrelid = ('public.' || split_part(f, '.', 1))::regclass and tgname = split_part(f, '.', 2)
    ) then
      raise exception '0057: trigger % is missing or disabled', f;
    end if;
  end loop;

  -- Trigger functions: pinned invokers no client role executes; every gt_
  -- function still pinned with one overload.
  foreach f in array trigger_fns loop
    if not exists (
      select 1 from pg_proc
      where oid = to_regprocedure(f) and not prosecdef and proconfig @> array['search_path=public, pg_temp']
    ) then
      raise exception '0057: % is missing or not a pinned security invoker function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0057: anon or authenticated can execute trigger function %', f;
    end if;
  end loop;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0057: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) o;
  if n <> 0 then
    raise exception '0057: % gt_ function name(s) have more than one overload', n;
  end if;

  -- The backfill (CR3-3): every package has exactly the six default roles,
  -- each insert logged with no actor.
  select count(*) into n from gt_packages p
  where (select string_agg(r.name || ':' || r.kind || ':' || r.seq, ',' order by r.seq)
         from gt_roles r where r.package_id = p.id and r.active) is distinct from default_roles;
  if n <> 0 then
    raise exception '0057: % package(s) lack the six default roles after the backfill', n;
  end if;
  if (select count(*) from gt_audit_log a
      where a.table_name = 'gt_roles' and a.op = 'INSERT' and a.actor_id is null
        and a.row_id in (select r.id::text from gt_roles r))
     <> (select count(*) from gt_roles) then
    raise exception '0057: the backfilled roles are not each logged once with no actor';
  end if;

  begin
    -- The probe accounts.
    for i in 1 .. 4 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0057_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0057_probe_' || i || '_' || suffix, '0057 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    admin_name := '0057 probe 1 ' || suffix;
    u1 := ids[3];
    u2 := ids[4];

    -- The fixture, written as the admin (stamps and audit name it).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0057: the probe cannot act as an admin';
    end if;
    insert into projects (name, code) values ('0057 probe', '__0057_probe_' || suffix) returning id into prj;
    insert into gt_contractors (name) values ('0057 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1), (u2, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0057_K_' || suffix, '0057 probe K', today - 10, today + 30)
    returning id into pk;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0057_K2_' || suffix, '0057 probe K2', today - 10, today + 30)
    returning id into pk2;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1), (pk2, u2);

    -- (1) A new package gets the six default roles, stamped as its creator,
    -- and the settings at their defaults.
    select string_agg(r.name || ':' || r.kind || ':' || r.seq, ',' order by r.seq) into f
    from gt_roles r where r.package_id = pk and r.active;
    if f is distinct from default_roles or (select count(*) from gt_roles r where r.package_id = pk) <> 6 then
      raise exception '0057: a new package got roles % (expected %)', f, default_roles;
    end if;
    if exists (
      select 1 from gt_roles r
      where r.package_id = pk
        and (r.created_by is distinct from admin_id or r.created_by_name is distinct from admin_name
             or r.updated_by is distinct from admin_id)
    ) then
      raise exception '0057: the seeded roles are not stamped with the package''s creator';
    end if;
    if not exists (
      select 1 from gt_packages
      where id = pk and hours_per_shift = 8 and warn_pct = 5 and thinner_norm_pct = 10
    ) then
      raise exception '0057: a new package''s settings are not 8 / 5 / 10';
    end if;
    if not exists (
      select 1 from gt_packages_v
      where id = pk and hours_per_shift = 8 and warn_pct = 5 and thinner_norm_pct = 10
    ) then
      raise exception '0057: gt_packages_v does not carry the settings';
    end if;

    -- (7) ... and the seed wrote one audit row per role, as the admin.
    if array(select a.row_id from gt_audit_log a
             where a.table_name = 'gt_roles' and a.package_id = pk and a.op = 'INSERT'
               and a.old_row is null and a.actor_id = admin_id
             order by a.row_id)
       is distinct from array(select r.id::text from gt_roles r where r.package_id = pk order by r.id::text)
       or (select count(*) from gt_audit_log a where a.table_name = 'gt_roles' and a.package_id = pk) <> 6 then
      raise exception '0057: seeding the roles of a package did not write one audit row per role';
    end if;

    -- The settings checks.
    foreach f in array array[
      'hours_per_shift = 0', 'hours_per_shift = 24.5', 'warn_pct = -1', 'warn_pct = 100.5',
      'thinner_norm_pct = -0.01', 'thinner_norm_pct = 101'] loop
      msg := null;
      begin
        execute format('update gt_packages set %s where id = $1', f) using pk;
      exception when check_violation then
        get stacked diagnostics msg = constraint_name;
      end;
      if msg is distinct from 'gt_packages_' || split_part(f, ' ', 1) || '_check' then
        raise exception '0057: gt_packages accepted % (%)', f, msg;
      end if;
    end loop;

    -- The item tree, a drawing with two zones, a step per leaf.
    insert into gt_drawings (package_id, seq, name) values (pk, 1, 'D') returning id into d;
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, null, 1, 'G', 0.5)
      returning id into g;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
      values (pk, g, 1, 'L1', 0.5, 'zones', d) returning id into l1;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
      values (pk, g, 2, 'L2', 0.5, 'zones', d) returning id into l2;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 2, 'LP', 0.5, 'percent', 100) returning id into lp;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, l1, 1, 'Lớp 1', 1, '#FF0000')
      returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, l2, 1, 'Lớp 1', 1, '#FF0000')
      returning id into s2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, lp, 1, 'Lớp 1', 1, '#FF0000')
      returning id into sp;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, l1, 'Z1', 0, 0, 0.5, 0.5, 10) returning id into z1;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
      values (pk, d, l2, 'Z2', 0.5, 0, 0.5, 0.5, 10) returning id into z2;

    -- A plan, a plan zone of L1 with Z1: stamped and audited.
    insert into gt_plans (package_id, item_id, step_id, start_date, end_date)
      values (pk, l1, s1, today, today + 10) returning id into pl;
    insert into gt_plan_zones (package_id, drawing_id, item_id, step_id, name, start_date, end_date, color)
      values (pk, d, l1, s1, 'PZ1', today, today + 5, '#1f77b4') returning id into pz;
    insert into gt_plan_zones (package_id, drawing_id, item_id, step_id, name, start_date, end_date)
      values (pk, d, l1, s1, 'PZ2', today + 6, today + 10) returning id into pz2;
    insert into gt_plan_zone_members (package_id, plan_zone_id, step_id, zone_id)
      values (pk, pz, s1, z1) returning id into pm;
    if not exists (select 1 from gt_plans where id = pl and created_by = admin_id and updated_by = admin_id)
       or not exists (select 1 from gt_plan_zones where id = pz and created_by = admin_id and updated_by = admin_id)
       or not exists (select 1 from gt_plan_zone_members where id = pm and created_by = admin_id) then
      raise exception '0057: a plan, plan zone or member is not stamped';
    end if;
    select count(*) into n from gt_audit_log a
    where a.package_id = pk and a.op = 'INSERT' and a.actor_id = admin_id
      and ((a.table_name = 'gt_plans' and a.row_id = pl::text)
        or (a.table_name = 'gt_plan_zones' and a.row_id = pz::text)
        or (a.table_name = 'gt_plan_zone_members' and a.row_id = pm::text));
    if n <> 3 then
      raise exception '0057: % of the 3 plan / plan zone / member inserts were audited', n;
    end if;

    -- (5) A day sheet with Painter 3 on L1, Foreman 2 and OT 2 on L1; a
    -- night sheet of yesterday with OT 1.5 on L2 only.
    select r.id into foreman from gt_roles r where r.package_id = pk and r.name = 'Foreman';
    select r.id into painter from gt_roles r where r.package_id = pk and r.name = 'Painter';
    insert into gt_manpower_sheets (package_id, work_date, shift) values (pk, today, 'day');
    insert into gt_manpower_sheets (package_id, work_date, shift, note) values (pk, today - 1, 'night', 'N');
    insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount)
      values (pk, today, 'day', painter, l1, 3), (pk, today, 'day', foreman, null, 2);
    insert into gt_overtime (package_id, work_date, shift, item_id, hours)
      values (pk, today, 'day', l1, 2), (pk, today - 1, 'night', l2, 1.5);
    if not exists (
      select 1 from gt_manpower_sheets
      where package_id = pk and work_date = today and shift = 'day' and created_by = admin_id
        and updated_by_name = admin_name
    ) then
      raise exception '0057: a manpower sheet is not stamped';
    end if;
    if (select count(*) from gt_direct_hours_daily where package_id = pk) <> 2
       or not exists (select 1 from gt_direct_hours_daily
                      where package_id = pk and item_id = l1 and work_date = today and hours = 24 and ot_hours = 2)
       or not exists (select 1 from gt_direct_hours_daily
                      where package_id = pk and item_id = l2 and work_date = today - 1 and hours = 0
                        and ot_hours = 1.5) then
      raise exception '0057: gt_direct_hours_daily is wrong at 8 hours per shift';
    end if;
    if (select count(*) from gt_manpower_days where package_id = pk) <> 2
       or not exists (select 1 from gt_manpower_days
                      where package_id = pk and work_date = today and shift = 'day'
                        and indirect_people = 2 and indirect_hours = 16 and direct_people = 3
                        and direct_hours = 24 and ot_hours = 2 and note = '' and updated_by_name = admin_name)
       or not exists (select 1 from gt_manpower_days
                      where package_id = pk and work_date = today - 1 and shift = 'night'
                        and indirect_people = 0 and indirect_hours = 0 and direct_people = 0
                        and direct_hours = 0 and ot_hours = 1.5 and note = 'N') then
      raise exception '0057: gt_manpower_days is wrong at 8 hours per shift';
    end if;
    -- The views follow the current setting (CR3-9).
    update gt_packages set hours_per_shift = 10 where id = pk;
    if not exists (select 1 from gt_direct_hours_daily
                   where package_id = pk and item_id = l1 and work_date = today and hours = 30 and ot_hours = 2)
       or not exists (select 1 from gt_manpower_days
                      where package_id = pk and work_date = today and shift = 'day'
                        and indirect_hours = 20 and direct_hours = 30 and ot_hours = 2) then
      raise exception '0057: the views do not follow hours_per_shift 10';
    end if;

    -- (3), (4), (6) and the constraints: {statement, sqlstate, message for
    -- P0001 / constraint name otherwise}. Each runs as the admin.
    checks := array[
      format('insert into gt_plans (package_id, item_id, step_id, start_date, end_date) values (%L, %L, %L, %L, %L)',
             pk, l2, s2, today, today - 1),
      '23514', 'gt_plans_window_check',
      format('insert into gt_plans (package_id, item_id, step_id, start_date, end_date, planned_area_m2) '
             || 'values (%L, %L, %L, %L, %L, -1)', pk, l2, s2, today, today),
      '23514', 'gt_plans_area_check',
      format('insert into gt_plans (package_id, item_id, step_id, start_date, end_date) values (%L, %L, %L, %L, %L)',
             pk, l1, s1, today, today),
      '23505', 'gt_plans_step_key',
      format('insert into gt_plans (package_id, item_id, step_id, start_date, end_date) values (%L, %L, %L, %L, %L)',
             pk, l1, s2, today, today),
      '23503', 'gt_plans_step_fkey',
      format('insert into gt_plan_zones (package_id, drawing_id, item_id, step_id, name, start_date, end_date) '
             || 'values (%L, %L, %L, %L, %L, %L, %L)', pk, d, lp, sp, 'PZ3', today, today),
      'P0001', 'Zone kế hoạch chỉ dùng cho hạng mục theo zone',
      format('insert into gt_plan_zones (package_id, drawing_id, item_id, step_id, name, start_date, end_date) '
             || 'values (%L, %L, %L, %L, %L, %L, %L)', pk, d, l1, s1, 'pz1', today, today),
      '23505', 'gt_plan_zones_name_key',
      format('insert into gt_plan_zones (package_id, drawing_id, item_id, step_id, name, start_date, end_date, color) '
             || 'values (%L, %L, %L, %L, %L, %L, %L, %L)', pk, d, l1, s1, 'PZ4', today, today, '#1F77B4'),
      '23514', 'gt_plan_zones_color_check',
      format('insert into gt_plan_zone_members (package_id, plan_zone_id, step_id, zone_id) values (%L, %L, %L, %L)',
             pk, pz, s1, z2),
      'P0001', 'Zone Z2 không thuộc hạng mục này',
      format('insert into gt_plan_zone_members (package_id, plan_zone_id, step_id, zone_id) values (%L, %L, %L, %L)',
             pk, pz2, s1, z1),
      '23505', 'gt_plan_zone_members_step_key',
      format('insert into gt_roles (package_id, name, kind, seq) values (%L, %L, %L, 7)', pk, 'painter', 'direct'),
      '23505', 'gt_roles_name_key',
      format('insert into gt_roles (package_id, name, kind, seq) values (%L, %L, %L, 7)', pk, 'Rigger', 'other'),
      '23514', 'gt_roles_kind_check',
      format('insert into gt_manpower_sheets (package_id, work_date, shift) values (%L, %L, %L)', pk, today, 'evening'),
      '23514', 'gt_manpower_sheets_shift_check',
      format('insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount) '
             || 'values (%L, %L, %L, %L, %L, 1)', pk, today, 'day', foreman, l1),
      'P0001', 'Vai trò «Foreman» là gián tiếp, không gắn hạng mục',
      format('insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount) '
             || 'values (%L, %L, %L, %L, null, 1)', pk, today, 'day', painter),
      'P0001', 'Vai trò «Painter» là trực tiếp, chọn hạng mục',
      format('insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount) '
             || 'values (%L, %L, %L, %L, %L, 1)', pk, today, 'day', painter, g),
      'P0001', 'Chọn hạng mục lá của gói',
      format('insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount) '
             || 'values (%L, %L, %L, %L, %L, 0)', pk, today, 'day', painter, l2),
      '23514', 'gt_manpower_headcount_check',
      format('insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount) '
             || 'values (%L, %L, %L, %L, null, 5)', pk, today, 'day', foreman),
      '23505', 'gt_manpower_key',
      format('insert into gt_manpower (package_id, work_date, shift, role_id, item_id, headcount) '
             || 'values (%L, %L, %L, %L, %L, 1)', pk, today, 'night', painter, l1),
      '23503', 'gt_manpower_sheet_fkey',
      format('insert into gt_overtime (package_id, work_date, shift, item_id, hours) values (%L, %L, %L, %L, 1)',
             pk, today, 'day', g),
      'P0001', 'Chọn hạng mục lá của gói',
      format('insert into gt_overtime (package_id, work_date, shift, item_id, hours) values (%L, %L, %L, %L, 0)',
             pk, today, 'day', l2),
      '23514', 'gt_overtime_hours_check'];
    for i in 1 .. cardinality(checks) by 3 loop
      st := null;
      msg := null;
      f := null;
      begin
        execute checks[i];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text, f = constraint_name;
      end;
      if st is distinct from checks[i + 1]
         or (case when st = 'P0001' then msg else f end) is distinct from checks[i + 2] then
        raise exception '0057: % gave % % % (expected % %)', checks[i], st, msg, f, checks[i + 1], checks[i + 2];
      end if;
    end loop;

    -- (2) Reads, as each probe, under RLS: K's rows of every new table and
    -- view (the owner sees them all), and the roles of K2.
    want := '';
    foreach t in array new_tables || new_views loop
      execute format('select count(*) from %I where package_id = $1', t) into n using pk;
      if n = 0 then
        raise exception '0057: the fixture left % empty', t;
      end if;
      want := want || t || '=' || n || ',';
    end loop;
    for i in 1 .. 4 loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[i], 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', ids[i]::text, true);
      perform set_config('role', 'authenticated', true);
      got := '';
      foreach t in array new_tables || new_views loop
        execute format('select count(*) from %I where package_id = $1', t) into n using pk;
        got := got || t || '=' || n || ',';
      end loop;
      select count(*) into g_k2 from gt_roles where package_id = pk2;
      perform set_config('role', me::text, true);
      if got is distinct from (case when e_k[i] then want else regexp_replace(want, '=[0-9]+', '=0', 'g') end)
         or g_k2 <> e_k2[i] then
        raise exception '0057: the % probe reads % and % roles of K2 (expected K %, K2 %)',
          roles[i] || i, got, g_k2, e_k[i], e_k2[i];
      end if;
    end loop;

    -- CR3-4: a package delete cascades through every new table.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    delete from gt_packages where id = pk;
    foreach t in array new_tables loop
      execute format('select count(*) from %I where package_id = $1', t) into n using pk;
      if n <> 0 then
        raise exception '0057: deleting the package left % row(s) in %', n, t;
      end if;
    end loop;

    raise exception using errcode = 'GTPRB', message = '0057 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0057: the probe caller outlived its rollback';
  end if;
end $$;
