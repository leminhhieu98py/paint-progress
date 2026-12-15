-- 0059: Gói thầu -- phase 3 schema (spec 2026-12-14-goithau §16.2 [P3]
-- GT-MAT-1, GT-PS-1, GT-STK-1..5, §17 R3-AUDIT / R3-VERIFY / R3-LOAD;
-- contract-p23 §1.0, §1.3, rulings CR3-4, CR3-5, CR3-20).
--
-- What phase 3 of the contractor-package module stores: the materials list
-- of a package (Sơn, Thinner, Dung môi, Khác; a paint's default thinner; the
-- admin's planned quantity), the paint system of a leaf step (paint,
-- thinner, NDFT, VS, LF, coefficient, thinner norm), and the receipts and
-- issues of materials (Vật tư). It also adds the gt_stock view the Vật tư
-- tab reads. The functions the client writes through are NOT here: 0060.
--
-- Apply order for the 4.1.0 release:
--   0057 -> 0058 -> 0059 -> 0060 -> app 4.1.0.
-- All additive: a 4.0.0 client keeps working (gt_save_package keeps its
-- signature; gt_packages_v only appends columns; gt_copy_config and
-- gt_delete_item keep their signatures).
-- 0059 needs the tables, predicates and helpers of 0054 (gt_my_packages,
-- gt_stamp, gt_audit) and the package settings of 0057.
--
-- ---------------------------------------------------------------------------
-- Who may do what, and where it is enforced
-- ---------------------------------------------------------------------------
--   * Reading: as every table under a package (0054, CR-3): `package_id`
--     on every row and one policy `package_id in (select
--     gt_my_packages())`. gt_stock is security_invoker, so it reads through
--     those same policies.
--   * Writing: no INSERT / UPDATE / DELETE policy, and INSERT / UPDATE /
--     DELETE / TRUNCATE revoked from authenticated; every write goes through
--     a 0060 security definer function. anon holds nothing.
--
-- ---------------------------------------------------------------------------
-- Rules that live in the tables and triggers, whoever writes
-- ---------------------------------------------------------------------------
--   * Composite (package_id, x_id) foreign keys within a package (CR-3).
--     Paint systems and entries reference items, steps and materials ON
--     DELETE CASCADE, guarded by the deleting functions (CR3-4): RESTRICT
--     would fire before a package delete reaches the referencing rows. An
--     issue keeps its row when its step goes (step_id SET NULL); a paint
--     keeps its row when its thinner goes (thinner_id SET NULL).
--   * One unit per material (R3-10); a name is unique per package, a code
--     too when given (case-insensitive). Only a paint names a thinner, and
--     only a thinner of its package.
--   * One paint system per step (gt_paint_systems_step_key); its paint is a
--     paint, its thinner (null = the paint's default) a thinner.
--   * An issue names a leaf or no item («Chung cả gói»); a step only with
--     an item, and only a step of that item. Quantities are > 0 with at
--     most 3 decimals (numeric(14,3)); stock never below 0 is 0060's rule.
--
-- ---------------------------------------------------------------------------
-- Stamps and audit (R3-AUDIT, CR-13, CR3-5)
-- ---------------------------------------------------------------------------
-- gt_stamp() of 0054 on the four tables. gt_audit() of 0054, unchanged, on
-- the four as well: materials and paint systems are configuration; receipts
-- and issues are hard-deleted, not cancelled, so who deleted 28 L of paint
-- stays in «Nhật ký cấu hình» (CR3-5). Each has a surrogate `id uuid`,
-- which gt_audit() logs as the row id.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * Nothing a 4.0.0 client reads or writes: four new tables and one new
--     view. A package delete also deletes its materials, paint systems,
--     receipts and issues (all cascade).
--   * Deploy locks: each CREATE TABLE ... REFERENCES holds SHARE ROW
--     EXCLUSIVE on the referenced tables (profiles, gt_packages, gt_items,
--     gt_steps) until commit: reads are not blocked, writes to them wait.
-- Purely additive: no existing column, policy or function changes. Safe to
-- apply ahead of the app; the reverse order is not.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
-- Stamps as 0054: created_by, created_by_name, created_at, updated_by,
-- updated_by_name, updated_at. Every actor column is a NAMED foreign key
-- onto profiles, on delete set null.

-- The materials list of a package (GT-MAT-1). thinner_id: the default
-- thinner of a paint. plan_qty: the admin's figure -- the override of a
-- material the paint systems compute, the plan of any other (GT-MAT-5);
-- null = none. A material with receipts or issues is deactivated, not
-- deleted (0060).
create table gt_materials (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  code            text,
  name            text not null,
  unit            text not null,
  grp             text not null,
  thinner_id      uuid,
  plan_qty        numeric(14,3),
  active          boolean not null default true,
  seq             int not null,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_materials_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_materials_package_id_id_key unique (package_id, id),
  constraint gt_materials_code_check
    check (code = btrim(code) and code <> '' and length(code) <= 50),
  constraint gt_materials_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 200),
  constraint gt_materials_unit_check
    check (unit = btrim(unit) and unit <> '' and length(unit) <= 20),
  constraint gt_materials_grp_check check (grp in ('paint', 'thinner', 'solvent', 'other')),
  constraint gt_materials_plan_qty_check check (plan_qty >= 0),
  constraint gt_materials_seq_check check (seq >= 1),
  constraint gt_materials_thinner_paint_check check (thinner_id is null or grp = 'paint'),
  constraint gt_materials_thinner_self_check check (thinner_id is distinct from id),
  constraint gt_materials_thinner_fkey
    foreign key (package_id, thinner_id) references gt_materials (package_id, id)
    on delete set null (thinner_id),
  constraint gt_materials_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_materials_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_materials_name_key on gt_materials (package_id, lower(name));
create unique index gt_materials_code_key on gt_materials (package_id, lower(code)) where code is not null;
create index gt_materials_package_seq_idx on gt_materials (package_id, seq);

-- The paint system of one step of a leaf (GT-PS-1): one per step; a step
-- without one has no paint check. Percentages are 0..100 numbers.
-- thinner_id null = the paint's default thinner; thinner_norm_pct null =
-- the package's thinner_norm_pct.
create table gt_paint_systems (
  id               uuid primary key default gen_random_uuid(),
  package_id       uuid not null,
  item_id          uuid not null,
  step_id          uuid not null,
  paint_id         uuid not null,
  thinner_id       uuid,
  ndft_um          numeric(8,2) not null,
  vs_pct           numeric(5,2) not null,
  lf_pct           numeric(5,2) not null,
  coef_pct         numeric(6,2) not null default 100,
  thinner_norm_pct numeric(5,2),
  created_by       uuid,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  updated_by       uuid,
  updated_by_name  text,
  updated_at       timestamptz not null default now(),
  constraint gt_paint_systems_ndft_check check (ndft_um > 0 and ndft_um <= 10000),
  constraint gt_paint_systems_vs_check check (vs_pct > 0 and vs_pct <= 100),
  constraint gt_paint_systems_lf_check check (lf_pct >= 0 and lf_pct < 100),
  constraint gt_paint_systems_coef_check check (coef_pct > 0 and coef_pct <= 1000),
  constraint gt_paint_systems_thinner_norm_check check (thinner_norm_pct >= 0 and thinner_norm_pct <= 100),
  constraint gt_paint_systems_step_key unique (step_id),
  constraint gt_paint_systems_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete cascade,
  constraint gt_paint_systems_step_fkey
    foreign key (item_id, step_id) references gt_steps (item_id, id) on delete cascade,
  constraint gt_paint_systems_paint_fkey
    foreign key (package_id, paint_id) references gt_materials (package_id, id) on delete cascade,
  constraint gt_paint_systems_thinner_fkey
    foreign key (package_id, thinner_id) references gt_materials (package_id, id)
    on delete set null (thinner_id),
  constraint gt_paint_systems_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_paint_systems_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index gt_paint_systems_package_id_idx on gt_paint_systems (package_id);
create index gt_paint_systems_paint_id_idx on gt_paint_systems (paint_id);

-- A receipt of a material (GT-STK-1): date, quantity in the material's
-- unit, slip number, note. Hard-deleted, audited (CR3-5).
create table gt_receipts (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  work_date       date not null,
  material_id     uuid not null,
  qty             numeric(14,3) not null,
  slip_no         text,
  note            text not null default '',
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_receipts_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_receipts_qty_check check (qty > 0),
  constraint gt_receipts_slip_no_check
    check (slip_no = btrim(slip_no) and slip_no <> '' and length(slip_no) <= 50),
  constraint gt_receipts_note_check check (length(note) <= 1000),
  constraint gt_receipts_material_fkey
    foreign key (package_id, material_id) references gt_materials (package_id, id) on delete cascade,
  constraint gt_receipts_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_receipts_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index gt_receipts_package_work_date_idx on gt_receipts (package_id, work_date);
create index gt_receipts_material_id_idx on gt_receipts (material_id);

-- An issue of a material (GT-STK-2): to a leaf, or to no item = «Chung cả
-- gói»; step_id = the step a system paint went to (GT-STK-3, resolved by
-- 0060), null for every other material. Hard-deleted, audited (CR3-5).
create table gt_issues (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  work_date       date not null,
  item_id         uuid,
  step_id         uuid,
  material_id     uuid not null,
  qty             numeric(14,3) not null,
  note            text not null default '',
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_issues_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_issues_qty_check check (qty > 0),
  constraint gt_issues_note_check check (length(note) <= 1000),
  constraint gt_issues_step_needs_item_check check (step_id is null or item_id is not null),
  constraint gt_issues_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete cascade,
  constraint gt_issues_step_fkey
    foreign key (item_id, step_id) references gt_steps (item_id, id) on delete set null (step_id),
  constraint gt_issues_material_fkey
    foreign key (package_id, material_id) references gt_materials (package_id, id) on delete cascade,
  constraint gt_issues_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_issues_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index gt_issues_package_work_date_idx on gt_issues (package_id, work_date);
create index gt_issues_material_id_idx on gt_issues (material_id);
create index gt_issues_item_id_idx on gt_issues (item_id);

-- ---------------------------------------------------------------------------
-- 2. Shape triggers (contract-p23 §1.3), whoever writes
-- ---------------------------------------------------------------------------
-- BEFORE, FOR EACH ROW, security invoker, as 0054 section 5 and 0057: every
-- writer is a definer function running as the owner (or a SQL session). The
-- 0060 functions check the same rules first with the same messages. A
-- "leaf" is an item with a mode.

-- A paint's default thinner is a thinner of its package.
create or replace function gt_materials_assert_thinner()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.thinner_id is not null
     and (select m.grp from gt_materials m where m.id = new.thinner_id and m.package_id = new.package_id)
         is distinct from 'thinner' then
    raise exception 'Thinner không hợp lệ';
  end if;
  return new;
end;
$$;

-- A paint system's paint is a paint, its thinner a thinner.
create or replace function gt_paint_systems_assert()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if (select m.grp from gt_materials m where m.id = new.paint_id and m.package_id = new.package_id)
     is distinct from 'paint' then
    raise exception 'Sơn không hợp lệ';
  end if;
  if new.thinner_id is not null
     and (select m.grp from gt_materials m where m.id = new.thinner_id and m.package_id = new.package_id)
         is distinct from 'thinner' then
    raise exception 'Thinner không hợp lệ';
  end if;
  return new;
end;
$$;

-- An issue names a leaf or no item.
create or replace function gt_issues_assert_item()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.item_id is not null
     and (select i.mode from gt_items i where i.id = new.item_id and i.package_id = new.package_id) is null then
    raise exception 'Chọn hạng mục lá của gói';
  end if;
  return new;
end;
$$;

revoke all on function gt_materials_assert_thinner() from public, anon, authenticated;
revoke all on function gt_paint_systems_assert() from public, anon, authenticated;
revoke all on function gt_issues_assert_item() from public, anon, authenticated;

create trigger gt_materials_assert_thinner
  before insert or update of thinner_id, grp on gt_materials
  for each row execute function gt_materials_assert_thinner();
create trigger gt_paint_systems_assert
  before insert or update on gt_paint_systems
  for each row execute function gt_paint_systems_assert();
create trigger gt_issues_assert_item
  before insert or update of item_id on gt_issues
  for each row execute function gt_issues_assert_item();

-- ---------------------------------------------------------------------------
-- 3. Stamps and audit (0054's gt_stamp / gt_audit, unchanged)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['gt_materials', 'gt_paint_systems', 'gt_receipts', 'gt_issues'] loop
    execute format(
      'create trigger %I before insert or update on %I for each row execute function gt_stamp()',
      t || '_stamp', t);
    -- Audit: configuration and the hard-deleted entries (CR3-5), deletes
    -- included.
    execute format(
      'create trigger %I after insert or update or delete on %I for each row execute function gt_audit()',
      t || '_audit', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. View (R3-LOAD, R3-STOCK)
-- ---------------------------------------------------------------------------
-- One row per material, zeros included: Σ receipts and Σ issues of every
-- date (stock = received - issued, computed by the client). security_invoker:
-- the caller's RLS on gt_materials, gt_receipts and gt_issues decides the
-- rows.
create view gt_stock with (security_invoker = true) as
select m.package_id, m.id as material_id,
       coalesce((select sum(r.qty) from gt_receipts r where r.material_id = m.id), 0)::numeric(14,3) as received,
       coalesce((select sum(i.qty) from gt_issues i where i.material_id = m.id), 0)::numeric(14,3) as issued
from gt_materials m;

comment on view gt_stock is
  'Gói thầu (0059): received and issued quantity of every material of a package, all dates (R3-LOAD, R3-STOCK).';

-- ---------------------------------------------------------------------------
-- 5. RLS and grants
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  -- Everything under a package follows its package (CR-3).
  foreach t in array array['gt_materials', 'gt_paint_systems', 'gt_receipts', 'gt_issues'] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy %I on %I for select using (package_id in (select gt_my_packages()))', t || '_read', t);
  end loop;
end $$;

-- As 0054: fail closed on the grant, not only on the missing policy.
revoke all on gt_materials, gt_paint_systems, gt_receipts, gt_issues from anon;
revoke insert, update, delete, truncate on gt_materials, gt_paint_systems, gt_receipts, gt_issues
  from authenticated;
grant select on gt_materials, gt_paint_systems, gt_receipts, gt_issues to authenticated;
revoke all on gt_stock from anon, authenticated;
grant select on gt_stock to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Prove it
-- ---------------------------------------------------------------------------
-- Shape first, then behaviour on probe rows rolled back (GTPRB). Probe
-- accounts admin / viewer / contractor U1 (C1, given K) / U2 (C1, given
-- only K2: a contractor of another package), created and rolled back here.
-- Fixture of K: a group G with percent leaves L1 (steps S1, S2) and L2;
-- materials thinner TH, paint PA (code 'PA', thinner TH) and solvent SV; a
-- paint system on S1 with PA; receipts PA 10 and SV 3; an issue PA 4 to L1 /
-- S1. Written directly as the admin (0060 proves its own functions). The
-- reads run as `authenticated` (SET ROLE inside the probe), so RLS is what
-- is tested.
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
  new_tables text[] := array['gt_materials', 'gt_paint_systems', 'gt_receipts', 'gt_issues'];
  shape_triggers text[] := array[
    'gt_materials.gt_materials_assert_thinner', 'gt_paint_systems.gt_paint_systems_assert',
    'gt_issues.gt_issues_assert_item'];
  trigger_fns text[] := array[
    'public.gt_materials_assert_thinner()', 'public.gt_paint_systems_assert()', 'public.gt_issues_assert_item()'];
  -- Probes: 1 admin, 2 viewer, 3 U1, 4 U2.
  roles      text[] := array['admin', 'viewer', 'contractor', 'contractor'];
  e_k        boolean[] := array[true, true, true, false];   -- reads K's rows
  e_k2       int[] := array[1, 1, 0, 1];                     -- materials of K2 read
  ids        uuid[] := '{}';
  uid        uuid;
  admin_id   uuid;
  u1         uuid;
  u2         uuid;
  prj        uuid;
  c1         uuid;
  pk         uuid;
  pk2        uuid;
  g          uuid;
  l1         uuid;
  l2         uuid;
  s1         uuid;
  s2         uuid;
  th         uuid;
  pa         uuid;
  sv         uuid;
  m2         uuid;
  ps1        uuid;
  rc1        uuid;
  rc2        uuid;
  is1        uuid;
  checks     text[];
  want       text;
  got        text;
  g_k2       int;
begin
  -- Four tables, RLS on every one, exactly one policy: the SELECT
  -- <table>_read through gt_my_packages() of the contract.
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity
    and relname = any (new_tables);
  if n <> 4 then
    raise exception '0059: % of the 4 new gt_ tables exist with row level security enabled', n;
  end if;
  foreach t in array new_tables loop
    select count(*) into n from pg_policies where schemaname = 'public' and tablename = t;
    if n <> 1 then
      raise exception '0059: % carries % policies, expected 1', t, n;
    end if;
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and cmd = 'SELECT' and policyname = t || '_read'
        and qual like '%package_id%' and qual like '%gt_my_packages()%'
    ) then
      raise exception '0059: the policy of % is missing, not SELECT-only, or not the contract''s', t;
    end if;
  end loop;

  -- Grants: anon nothing; authenticated reads and never writes (tables and
  -- the view).
  foreach t in array new_tables || array['gt_stock'] loop
    if has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('anon', 'public.' || t, 'insert')
       or has_table_privilege('anon', 'public.' || t, 'update')
       or has_table_privilege('anon', 'public.' || t, 'delete')
       or has_table_privilege('anon', 'public.' || t, 'truncate')
       or has_table_privilege('anon', 'public.' || t, 'references')
       or has_table_privilege('anon', 'public.' || t, 'trigger') then
      raise exception '0059: anon still holds a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update')
       or has_table_privilege('authenticated', 'public.' || t, 'delete')
       or has_table_privilege('authenticated', 'public.' || t, 'truncate') then
      raise exception '0059: authenticated holds a write grant on %', t;
    end if;
    if not has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception '0059: authenticated cannot select %', t;
    end if;
  end loop;

  -- gt_stock: security_invoker (the caller's RLS), the contract's columns.
  if not exists (
    select 1 from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'v' and relname = 'gt_stock'
      and reloptions @> array['security_invoker=true']
  ) then
    raise exception '0059: gt_stock is missing or not security_invoker';
  end if;
  select string_agg(a.attname::text, ',' order by a.attnum) into f
  from pg_attribute a
  where a.attrelid = 'public.gt_stock'::regclass and a.attnum > 0 and not a.attisdropped;
  if f is distinct from 'package_id,material_id,received,issued' then
    raise exception '0059: gt_stock columns are %', f;
  end if;

  -- Quantities are numeric(14,3).
  select count(*) into n from pg_attribute
  where not attisdropped and format_type(atttypid, atttypmod) = 'numeric(14,3)'
    and ((attrelid = 'public.gt_materials'::regclass and attname = 'plan_qty')
      or (attrelid = 'public.gt_receipts'::regclass and attname = 'qty')
      or (attrelid = 'public.gt_issues'::regclass and attname = 'qty'));
  if n <> 3 then
    raise exception '0059: % of the 3 quantity columns are numeric(14,3)', n;
  end if;

  -- Foreign keys: none with a bare ON DELETE; actor columns named set-null
  -- keys onto profiles; the composite links within a package (CR-3), six
  -- cascading, three nulling their one id column only.
  select count(*) into n from pg_constraint c join pg_class r on r.oid = c.conrelid
  where c.contype = 'f' and c.confdeltype = 'a' and r.relnamespace = 'public'::regnamespace
    and r.relname = any (new_tables);
  if n <> 0 then
    raise exception '0059: % new foreign key(s) have a bare ON DELETE', n;
  end if;
  foreach t in array new_tables loop
    select count(*) into n from pg_constraint
    where contype = 'f' and confdeltype = 'n' and conrelid = ('public.' || t)::regclass
      and confrelid = 'public.profiles'::regclass and conname in (t || '_created_by_fkey', t || '_updated_by_fkey');
    if n <> 2 then
      raise exception '0059: % has % of its 2 actor foreign keys on delete set null', t, n;
    end if;
  end loop;
  select count(*) into n from pg_constraint
  where contype = 'f' and confdeltype = 'c' and array_length(conkey, 1) = 2
    and conname in (
      'gt_paint_systems_item_fkey', 'gt_paint_systems_step_fkey', 'gt_paint_systems_paint_fkey',
      'gt_receipts_material_fkey', 'gt_issues_item_fkey', 'gt_issues_material_fkey');
  if n <> 6 then
    raise exception '0059: % of the 6 composite cascading foreign keys exist', n;
  end if;
  select count(*) into n from pg_constraint
  where contype = 'f' and confdeltype = 'n' and array_length(conkey, 1) = 2 and array_length(confdelsetcols, 1) = 1
    and conname in ('gt_materials_thinner_fkey', 'gt_paint_systems_thinner_fkey', 'gt_issues_step_fkey');
  if n <> 3 then
    raise exception '0059: % of the 3 composite SET NULL (one column) foreign keys exist', n;
  end if;

  -- Indexes the screens and functions rely on (each table has one leading
  -- with package_id).
  select count(*) into n from pg_indexes
  where schemaname = 'public' and indexname in (
    'gt_materials_package_id_id_key', 'gt_materials_name_key', 'gt_materials_code_key',
    'gt_materials_package_seq_idx', 'gt_paint_systems_step_key', 'gt_paint_systems_package_id_idx',
    'gt_paint_systems_paint_id_idx', 'gt_receipts_package_work_date_idx', 'gt_receipts_material_id_idx',
    'gt_issues_package_work_date_idx', 'gt_issues_material_id_idx', 'gt_issues_item_id_idx');
  if n <> 12 then
    raise exception '0059: % of the 12 new gt_ indexes exist', n;
  end if;

  -- Triggers: stamp and audit on the 4 tables, the 3 shape triggers; all
  -- enabled.
  foreach t in array new_tables loop
    select count(*) into n from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = ('public.' || t)::regclass
      and tgname in (t || '_stamp', t || '_audit');
    if n <> 2 then
      raise exception '0059: % has % of its stamp and audit triggers enabled', t, n;
    end if;
  end loop;
  foreach f in array shape_triggers loop
    if not exists (
      select 1 from pg_trigger
      where not tgisinternal and tgenabled = 'O'
        and tgrelid = ('public.' || split_part(f, '.', 1))::regclass and tgname = split_part(f, '.', 2)
    ) then
      raise exception '0059: trigger % is missing or disabled', f;
    end if;
  end loop;

  -- Trigger functions: pinned invokers no client role executes; every gt_
  -- function still pinned with one overload.
  foreach f in array trigger_fns loop
    if not exists (
      select 1 from pg_proc
      where oid = to_regprocedure(f) and not prosecdef and proconfig @> array['search_path=public, pg_temp']
    ) then
      raise exception '0059: % is missing or not a pinned security invoker function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0059: anon or authenticated can execute trigger function %', f;
    end if;
  end loop;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0059: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) o;
  if n <> 0 then
    raise exception '0059: % gt_ function name(s) have more than one overload', n;
  end if;

  begin
    -- The probe accounts.
    for i in 1 .. 4 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0059_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0059_probe_' || i || '_' || suffix, '0059 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    u1 := ids[3];
    u2 := ids[4];

    -- The fixture, written as the admin (stamps and audit name it).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0059: the probe cannot act as an admin';
    end if;
    insert into projects (name, code) values ('0059 probe', '__0059_probe_' || suffix) returning id into prj;
    insert into gt_contractors (name) values ('0059 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1), (u2, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0059_K_' || suffix, '0059 probe K', today - 10, today + 30)
    returning id into pk;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0059_K2_' || suffix, '0059 probe K2', today - 10, today + 30)
    returning id into pk2;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1), (pk2, u2);
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, null, 1, 'G', 1)
      returning id into g;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, g, 1, 'L1', 0.5, 'percent', 100) returning id into l1;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, g, 2, 'L2', 0.5, 'percent', 50) returning id into l2;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, l1, 1, 'S1', 0.5, '#FF0000')
      returning id into s1;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, l1, 2, 'S2', 0.5, '#00FF00')
      returning id into s2;
    insert into gt_materials (package_id, code, name, unit, grp, seq)
      values (pk, null, 'Thinner TH', 'Lít', 'thinner', 1) returning id into th;
    insert into gt_materials (package_id, code, name, unit, grp, thinner_id, plan_qty, seq)
      values (pk, 'PA', 'Sơn PA', 'Lít', 'paint', th, 120.5, 2) returning id into pa;
    insert into gt_materials (package_id, code, name, unit, grp, seq)
      values (pk, 'SV', 'Dung môi SV', 'Lít', 'solvent', 3) returning id into sv;
    insert into gt_materials (package_id, code, name, unit, grp, seq)
      values (pk2, 'PA', 'Sơn PA', 'Lít', 'paint', 1) returning id into m2;
    insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct)
      values (pk, l1, s1, pa, 75, 65, 30) returning id into ps1;
    insert into gt_receipts (package_id, work_date, material_id, qty, slip_no)
      values (pk, today, pa, 10, 'PN-01') returning id into rc1;
    insert into gt_receipts (package_id, work_date, material_id, qty)
      values (pk, today - 1, sv, 3) returning id into rc2;
    insert into gt_issues (package_id, work_date, item_id, step_id, material_id, qty)
      values (pk, today, l1, s1, pa, 4) returning id into is1;

    -- Stamps (as the admin), defaults, and one audit row per insert.
    if not exists (select 1 from gt_materials where id = pa and created_by = admin_id and updated_by = admin_id
                     and active and plan_qty = 120.5)
       or not exists (select 1 from gt_paint_systems where id = ps1 and created_by = admin_id
                        and coef_pct = 100 and thinner_id is null and thinner_norm_pct is null)
       or not exists (select 1 from gt_receipts where id = rc1 and created_by = admin_id and note = '')
       or not exists (select 1 from gt_issues where id = is1 and created_by = admin_id and note = '') then
      raise exception '0059: a material, paint system, receipt or issue is not stamped or lacks its defaults';
    end if;
    select count(*) into n from gt_audit_log a
    where a.package_id = pk and a.op = 'INSERT' and a.actor_id = admin_id
      and ((a.table_name = 'gt_materials' and a.row_id in (th::text, pa::text, sv::text))
        or (a.table_name = 'gt_paint_systems' and a.row_id = ps1::text)
        or (a.table_name = 'gt_receipts' and a.row_id in (rc1::text, rc2::text))
        or (a.table_name = 'gt_issues' and a.row_id = is1::text));
    if n <> 7 then
      raise exception '0059: % of the 7 material / paint system / receipt / issue inserts were audited', n;
    end if;

    -- gt_stock: one row per material, zeros included; receipt 10 + issue 4.
    if (select count(*) from gt_stock where package_id = pk) <> 3
       or not exists (select 1 from gt_stock where material_id = pa and package_id = pk and received = 10 and issued = 4)
       or not exists (select 1 from gt_stock where material_id = th and received = 0 and issued = 0)
       or not exists (select 1 from gt_stock where material_id = sv and received = 3 and issued = 0) then
      raise exception '0059: gt_stock is not (PA 10 / 4, TH 0 / 0, SV 3 / 0)';
    end if;

    -- The constraints and shape triggers: {statement, sqlstate, message for
    -- P0001 / constraint name otherwise}. Each runs as the admin.
    checks := array[
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct) '
             || 'values (%L, %L, %L, %L, 75, 65, 30)', pk, l1, s2, th),
      'P0001', 'Sơn không hợp lệ',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, thinner_id, ndft_um, vs_pct, '
             || 'lf_pct) values (%L, %L, %L, %L, %L, 75, 65, 30)', pk, l1, s2, pa, pa),
      'P0001', 'Thinner không hợp lệ',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct) '
             || 'values (%L, %L, %L, %L, 75, 65, 30)', pk, l1, s1, pa),
      '23505', 'gt_paint_systems_step_key',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct) '
             || 'values (%L, %L, %L, %L, 75, 65, 30)', pk, l2, s2, pa),
      '23503', 'gt_paint_systems_step_fkey',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct) '
             || 'values (%L, %L, %L, %L, 0, 65, 30)', pk, l1, s2, pa),
      '23514', 'gt_paint_systems_ndft_check',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct) '
             || 'values (%L, %L, %L, %L, 75, 100.01, 30)', pk, l1, s2, pa),
      '23514', 'gt_paint_systems_vs_check',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct) '
             || 'values (%L, %L, %L, %L, 75, 65, 100)', pk, l1, s2, pa),
      '23514', 'gt_paint_systems_lf_check',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct, '
             || 'coef_pct) values (%L, %L, %L, %L, 75, 65, 30, 0)', pk, l1, s2, pa),
      '23514', 'gt_paint_systems_coef_check',
      format('insert into gt_paint_systems (package_id, item_id, step_id, paint_id, ndft_um, vs_pct, lf_pct, '
             || 'thinner_norm_pct) values (%L, %L, %L, %L, 75, 65, 30, 101)', pk, l1, s2, pa),
      '23514', 'gt_paint_systems_thinner_norm_check',
      format('insert into gt_materials (package_id, name, unit, grp, thinner_id, seq) values (%L, %L, %L, %L, %L, 4)',
             pk, 'Dung môi 2', 'Lít', 'solvent', th),
      '23514', 'gt_materials_thinner_paint_check',
      format('insert into gt_materials (package_id, name, unit, grp, thinner_id, seq) values (%L, %L, %L, %L, %L, 4)',
             pk, 'Sơn PB', 'Lít', 'paint', pa),
      'P0001', 'Thinner không hợp lệ',
      format('update gt_materials set grp = %L where id = %L', 'other', pa),
      '23514', 'gt_materials_thinner_paint_check',
      format('insert into gt_materials (package_id, name, unit, grp, seq) values (%L, %L, %L, %L, 4)',
             pk, 'sơn pa', 'Lít', 'paint'),
      '23505', 'gt_materials_name_key',
      format('insert into gt_materials (package_id, code, name, unit, grp, seq) values (%L, %L, %L, %L, %L, 4)',
             pk, 'pa', 'Sơn PB', 'Lít', 'paint'),
      '23505', 'gt_materials_code_key',
      format('insert into gt_materials (package_id, name, unit, grp, seq) values (%L, %L, %L, %L, 4)',
             pk, 'Giẻ', 'Kg', 'rag'),
      '23514', 'gt_materials_grp_check',
      format('insert into gt_materials (package_id, name, unit, grp, plan_qty, seq) values (%L, %L, %L, %L, -1, 4)',
             pk, 'Giẻ', 'Kg', 'other'),
      '23514', 'gt_materials_plan_qty_check',
      format('insert into gt_materials (package_id, code, name, unit, grp, seq) values (%L, %L, %L, %L, %L, 4)',
             pk, ' X ', 'Giẻ', 'Kg', 'other'),
      '23514', 'gt_materials_code_check',
      format('insert into gt_materials (package_id, name, unit, grp, seq) values (%L, %L, %L, %L, 4)',
             pk, 'Giẻ', repeat('x', 21), 'other'),
      '23514', 'gt_materials_unit_check',
      format('insert into gt_receipts (package_id, work_date, material_id, qty) values (%L, %L, %L, 0)', pk, today, pa),
      '23514', 'gt_receipts_qty_check',
      format('insert into gt_receipts (package_id, work_date, material_id, qty, slip_no) values (%L, %L, %L, 1, %L)',
             pk, today, pa, ''),
      '23514', 'gt_receipts_slip_no_check',
      format('insert into gt_receipts (package_id, work_date, material_id, qty) values (%L, %L, %L, 1)', pk, today, m2),
      '23503', 'gt_receipts_material_fkey',
      format('insert into gt_issues (package_id, work_date, item_id, step_id, material_id, qty) '
             || 'values (%L, %L, null, %L, %L, 1)', pk, today, s1, pa),
      '23514', 'gt_issues_step_needs_item_check',
      format('insert into gt_issues (package_id, work_date, item_id, material_id, qty) values (%L, %L, %L, %L, 1)',
             pk, today, g, sv),
      'P0001', 'Chọn hạng mục lá của gói',
      format('insert into gt_issues (package_id, work_date, item_id, step_id, material_id, qty) '
             || 'values (%L, %L, %L, %L, %L, 1)', pk, today, l2, s1, pa),
      '23503', 'gt_issues_step_fkey',
      format('insert into gt_issues (package_id, work_date, material_id, qty) values (%L, %L, %L, -1)', pk, today, sv),
      '23514', 'gt_issues_qty_check',
      format('insert into gt_issues (package_id, work_date, material_id, qty, note) values (%L, %L, %L, 1, %L)',
             pk, today, sv, repeat('x', 1001)),
      '23514', 'gt_issues_note_check'];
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
        raise exception '0059: % gave % % % (expected % %)', checks[i], st, msg, f, checks[i + 1], checks[i + 2];
      end if;
    end loop;

    -- Reads, as each probe, under RLS: K's rows of every new table and of
    -- gt_stock (the owner sees them all), and the materials of K2.
    want := '';
    foreach t in array new_tables || array['gt_stock'] loop
      execute format('select count(*) from %I where package_id = $1', t) into n using pk;
      if n = 0 then
        raise exception '0059: the fixture left % empty', t;
      end if;
      want := want || t || '=' || n || ',';
    end loop;
    for i in 1 .. 4 loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[i], 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', ids[i]::text, true);
      perform set_config('role', 'authenticated', true);
      got := '';
      foreach t in array new_tables || array['gt_stock'] loop
        execute format('select count(*) from %I where package_id = $1', t) into n using pk;
        got := got || t || '=' || n || ',';
      end loop;
      select count(*) into g_k2 from gt_materials where package_id = pk2;
      perform set_config('role', me::text, true);
      if got is distinct from (case when e_k[i] then want else regexp_replace(want, '=[0-9]+', '=0', 'g') end)
         or g_k2 <> e_k2[i] then
        raise exception '0059: the % probe reads % and % materials of K2 (expected K %, K2 %)',
          roles[i] || i, got, g_k2, e_k[i], e_k2[i];
      end if;
    end loop;

    -- CR3-4 shapes: a deleted step nulls its issues' step and takes its
    -- paint system; a deleted thinner nulls its paints' thinner_id.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    delete from gt_steps where id = s1;
    if exists (select 1 from gt_paint_systems where id = ps1)
       or not exists (select 1 from gt_issues where id = is1 and item_id = l1 and step_id is null) then
      raise exception '0059: deleting a step did not take its paint system and null its issues'' step';
    end if;
    delete from gt_materials where id = th;
    if not exists (select 1 from gt_materials where id = pa and thinner_id is null) then
      raise exception '0059: deleting a thinner did not null its paint''s thinner_id';
    end if;

    -- A package delete cascades through every new table.
    delete from gt_packages where id = pk;
    foreach t in array new_tables loop
      execute format('select count(*) from %I where package_id = $1', t) into n using pk;
      if n <> 0 then
        raise exception '0059: deleting the package left % row(s) in %', n, t;
      end if;
    end loop;

    raise exception using errcode = 'GTPRB', message = '0059 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0059: the probe caller outlived its rollback';
  end if;
end $$;
