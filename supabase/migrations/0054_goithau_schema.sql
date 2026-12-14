-- 0054: Gói thầu -- schema (spec 2026-12-14-goithau §1 GT-ROLE-2/3/4/6,
-- §3 GT-DATA [P1], §7 GT-DRW-5/6/7, §12 GT-AUD, §15 R-MERGE / R-BUCKET;
-- contract §1.2, rulings CR-3, CR-4, CR-5, CR-13, CR-16, CR-22).
--
-- The contractor-package module beside the paint tracker, Piping and Vật tư:
-- contractors (Nhà thầu) and their accounts, packages (gói thầu) of a
-- project, the item tree of a package (hạng mục, up to 4 levels), the steps
-- of a leaf item, the package's own drawings and the zones drawn on them,
-- the current progress (zone step / percent per step) with its event
-- history, and a configuration audit trail. This file creates the tables,
-- the read predicates, internal helpers, stamp / audit / shape triggers,
-- the view `gt_packages_v`, RLS and the storage bucket `goithau`. The
-- functions the client writes through are NOT here: 0055 (configuration),
-- 0056 (progress).
--
-- Apply order for the 4.0.0 release:
--   0053 -> admin-users redeploy -> 0054 -> 0055 -> 0056 -> app.
-- 0054 needs the role 'contractor' and is_contractor() of 0053 and
-- is_admin() / is_gs() / my_projects() (0008, 0028, 0034).
--
-- ---------------------------------------------------------------------------
-- Who may do what (GT-ROLE-2/3/4/6), and where it is enforced
-- ---------------------------------------------------------------------------
--   * Reading: gt_my_packages() is the set of packages the caller reads:
--     every package for an ACTIVE admin, viewer or storekeeper; the packages
--     of the projects in my_projects() for an active gs; the packages listed
--     in gt_package_accounts for an active contractor whose contractor
--     company is the package's. Everything under a package (items, steps,
--     drawings, zones, states, events -- and the P2/P3 tables later) carries
--     `package_id` (CR-3) and one policy `package_id in (select
--     gt_my_packages())`. gt_contractors: admin, or a contractor of a package
--     the caller reads. gt_contractor_accounts / gt_package_accounts: admin,
--     or the caller's own rows while it is an active contractor
--     (is_contractor(), 0053). gt_audit_log: admin only. A locked contractor
--     with a live token reads nothing (contract AM-4).
--   * Project and contractor names reach a gs, viewer, storekeeper or
--     contractor only through the view gt_packages_v (owner rights,
--     security_barrier, filtered by gt_my_packages(); CR-4, GT-ROLE-6) --
--     never `projects` directly, so projects_member_read / my_projects()
--     stay untouched and a contractor still reads no project row.
--   * Writing: no INSERT / UPDATE / DELETE policy anywhere, and INSERT /
--     UPDATE / DELETE / TRUNCATE revoked from authenticated on every gt_
--     table. Every write goes through a security definer function: 0055
--     (configuration, admin only) and 0056 (progress, admin or a contractor
--     of the package: gt_is_progress_writer()).
--   * anon holds nothing on any gt_ table, the view or a gt_ function.
--   * Storage bucket `goithau` (CR-5, R-BUCKET): private, PNG only, 25 MB,
--     path `<packageId>/<drawingId>.png`; read = the admin, or the first
--     folder in gt_my_packages() (AM-6: the admin also reads, so removes,
--     the files of a package already deleted); insert / update / delete =
--     admin.
--
-- ---------------------------------------------------------------------------
-- Rules that live in the tables and triggers, whoever writes
-- ---------------------------------------------------------------------------
--   * `package_id` is denormalised onto every child table and every link
--     between children is a composite (package_id, x_id) foreign key, so a
--     row pointing into another package is a constraint error (CR-3). The
--     composite `on delete set null (col)` form needs PostgreSQL 15+.
--   * Names and codes are stored trimmed (check), unique case-insensitively
--     where the contract says so (contractor name, package code, drawing
--     name per package, item name per sibling group, step name per item,
--     zone code per drawing).
--   * Items: level = parent level + 1, at most 4; no re-parenting (CR-11);
--     no child under an item with zones, steps or progress; an item with
--     children carries no mode / drawing / steps / zones (shape triggers,
--     section 5). Event foreign keys are RESTRICT: history is never deleted
--     (CR-16).
--   * A contractor account is a profile with role 'contractor' tied to one
--     contractor; it is given only packages of that contractor (GT-ROLE-2).
--
-- ---------------------------------------------------------------------------
-- Stamps and audit (GT-UPD-8, GT-AUD, CR-13)
-- ---------------------------------------------------------------------------
-- `created_by/_name/_at` on insert and `updated_by/_name/_at` on a real data
-- change, by one BEFORE trigger (`gt_stamp`, = vt_stamp of 0045) on every
-- gt_ table except gt_audit_log and the two event tables (their rows are
-- stamped by the 0056 functions). One AFTER trigger (`gt_audit`) writes
-- old/new JSON of every insert, real update and delete of the eight
-- configuration tables into gt_audit_log; `package_id` there has no foreign
-- key, so the log of a deleted package survives. Progress tables are not
-- audited: their event tables are the history.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * projects can no longer be deleted once a package names them
--     (gt_packages.project_id ON DELETE RESTRICT, 23503; CR-22 -- the 4.0.0
--     Projects screen says so). No project has a package until the 4.0.0 app
--     creates one.
--   * decks: deleting a deck sets gt_drawings.source_deck_id to null (a
--     drawing copied from it keeps its own image and zones).
--   * storage gets the bucket `goithau` and four policies on
--     storage.objects, all scoped to bucket_id = 'goithau'; the `drawings`
--     and `vattu` policies are untouched.
-- Otherwise purely additive: no existing table, column, policy or function
-- changes. Safe to apply ahead of the app; the reverse order is not.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
-- Stamps: created_by, created_by_name, created_at, updated_by,
-- updated_by_name, updated_at (the two link tables and the two event tables
-- carry the created_* trio only). Every actor column is a NAMED foreign key
-- onto profiles, on delete set null; the names are snapshots, so a gs,
-- viewer or contractor -- who cannot read other profiles -- still sees who.

-- Nhà thầu. Never deleted while it has packages or accounts (0055).
create table gt_contractors (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  note            text,
  active          boolean not null default true,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_contractors_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 200),
  constraint gt_contractors_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_contractors_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_contractors_name_key on gt_contractors (lower(name));

-- A contractor account belongs to exactly one contractor (GT-ROLE-2). The
-- profile must have role 'contractor' (gt_contractor_accounts_assert_role).
create table gt_contractor_accounts (
  user_id         uuid primary key,
  contractor_id   uuid not null,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  constraint gt_contractor_accounts_user_id_fkey
    foreign key (user_id) references profiles on delete cascade,
  constraint gt_contractor_accounts_contractor_id_fkey
    foreign key (contractor_id) references gt_contractors on delete restrict,
  constraint gt_contractor_accounts_created_by_fkey
    foreign key (created_by) references profiles on delete set null
);
create index gt_contractor_accounts_contractor_id_idx on gt_contractor_accounts (contractor_id);

-- Gói thầu: one project, one contractor (Q1). A project with a package
-- cannot be deleted (CR-22).
create table gt_packages (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null,
  contractor_id    uuid not null,
  code             text not null,
  name             text not null,
  start_date       date not null,
  end_date         date not null,
  status           text not null default 'active',
  edit_window_days int not null default 3,
  created_by       uuid,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  updated_by       uuid,
  updated_by_name  text,
  updated_at       timestamptz not null default now(),
  constraint gt_packages_project_id_fkey
    foreign key (project_id) references projects on delete restrict,
  constraint gt_packages_contractor_id_fkey
    foreign key (contractor_id) references gt_contractors on delete restrict,
  constraint gt_packages_code_check
    check (code = btrim(code) and code <> '' and length(code) <= 50),
  constraint gt_packages_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 200),
  constraint gt_packages_status_check check (status in ('active', 'done')),
  constraint gt_packages_edit_window_days_check check (edit_window_days between 0 and 30),
  constraint gt_packages_dates_check check (end_date >= start_date),
  constraint gt_packages_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_packages_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_packages_code_key on gt_packages (lower(code));
create index gt_packages_project_id_idx on gt_packages (project_id);
create index gt_packages_contractor_id_idx on gt_packages (contractor_id);

-- The packages a contractor account may enter (GT-ROLE-2): only packages of
-- the account's own contractor (gt_package_accounts_assert_contractor).
create table gt_package_accounts (
  package_id      uuid not null,
  user_id         uuid not null,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  constraint gt_package_accounts_pkey primary key (package_id, user_id),
  constraint gt_package_accounts_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_package_accounts_user_id_fkey
    foreign key (user_id) references gt_contractor_accounts (user_id) on delete cascade,
  constraint gt_package_accounts_created_by_fkey
    foreign key (created_by) references profiles on delete set null
);
create index gt_package_accounts_user_id_idx on gt_package_accounts (user_id);

-- The package's own drawings (Q2-1). The image is `<packageId>/<id>.png` in
-- the bucket `goithau`, set together with its size.
create table gt_drawings (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  seq             int not null,
  name            text not null,
  image_path      text,
  image_w         int,
  image_h         int,
  source_deck_id  uuid,
  drawing_name    text,
  drawing_page    int,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_drawings_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_drawings_source_deck_id_fkey
    foreign key (source_deck_id) references decks on delete set null,
  constraint gt_drawings_package_id_id_key unique (package_id, id),
  constraint gt_drawings_seq_check check (seq >= 1),
  constraint gt_drawings_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 200),
  constraint gt_drawings_image_w_check check (image_w > 0),
  constraint gt_drawings_image_h_check check (image_h > 0),
  constraint gt_drawings_drawing_page_check check (drawing_page >= 1),
  constraint gt_drawings_image_check
    check ((image_path is null) = (image_w is null) and (image_path is null) = (image_h is null)),
  constraint gt_drawings_image_path_check
    check (image_path is null or image_path = package_id::text || '/' || id::text || '.png'),
  constraint gt_drawings_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_drawings_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_drawings_name_key on gt_drawings (package_id, lower(name));

-- Hạng mục. A leaf has a mode ('zones': progress per zone; 'percent': % per
-- step) and may name a drawing; an item with children has none of these,
-- only its weight among its siblings (Q2-4). level is set by
-- gt_items_set_level. unit is fixed in P1.
create table gt_items (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  parent_id       uuid,
  seq             int not null,
  name            text not null,
  weight          numeric(7,6) not null,
  level           smallint not null,
  mode            text,
  drawing_id      uuid,
  area_m2         numeric(12,2),
  unit            text not null default 'm²',
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_items_package_id_fkey
    foreign key (package_id) references gt_packages on delete cascade,
  constraint gt_items_package_id_id_key unique (package_id, id),
  constraint gt_items_parent_fkey
    foreign key (package_id, parent_id) references gt_items (package_id, id) on delete cascade,
  constraint gt_items_drawing_fkey
    foreign key (package_id, drawing_id) references gt_drawings (package_id, id)
    on delete set null (drawing_id),
  constraint gt_items_seq_check check (seq >= 1),
  constraint gt_items_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 200),
  constraint gt_items_weight_check check (weight > 0 and weight <= 1),
  constraint gt_items_level_check check (level between 1 and 4),
  constraint gt_items_mode_check check (mode in ('zones', 'percent')),
  constraint gt_items_area_m2_check check (area_m2 >= 0),
  constraint gt_items_unit_check check (unit = 'm²'),
  -- An item without a mode (it has children) carries weight only.
  constraint gt_items_non_leaf_check check (mode is not null or (drawing_id is null and area_m2 is null)),
  -- A zones item's area is the sum of its zones.
  constraint gt_items_area_mode_check check (mode = 'percent' or area_m2 is null),
  constraint gt_items_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_items_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_items_sibling_name_key
  on gt_items (package_id, parent_id, lower(name)) nulls not distinct;
create index gt_items_package_parent_seq_idx on gt_items (package_id, parent_id, seq);

-- Bước of a leaf item, in seq order; weights sum to 1 per item (0055).
create table gt_steps (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  item_id         uuid not null,
  seq             int not null,
  name            text not null,
  weight          numeric(7,6) not null,
  color           text not null,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_steps_item_id_id_key unique (item_id, id),
  constraint gt_steps_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete cascade,
  constraint gt_steps_seq_check check (seq >= 1),
  constraint gt_steps_name_check
    check (name = btrim(name) and name <> '' and length(name) <= 100),
  constraint gt_steps_weight_check check (weight >= 0 and weight <= 1),
  constraint gt_steps_color_check check (color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint gt_steps_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_steps_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_steps_name_key on gt_steps (item_id, lower(name));
create index gt_steps_package_id_idx on gt_steps (package_id);

-- A rectangle on a drawing, normalised 0..1 like `cells` (Q2-2). item_id
-- null = unassigned (not counted). area_manual: typed by the admin, kept by
-- "Chia theo diện tích vẽ" (GT-DRW-6).
create table gt_zones (
  id              uuid primary key default gen_random_uuid(),
  package_id      uuid not null,
  drawing_id      uuid not null,
  item_id         uuid,
  code            text not null,
  x               numeric(8,6) not null,
  y               numeric(8,6) not null,
  w               numeric(8,6) not null,
  h               numeric(8,6) not null,
  area_m2         numeric(12,2) not null default 0,
  area_manual     boolean not null default false,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_zones_package_id_id_key unique (package_id, id),
  constraint gt_zones_drawing_fkey
    foreign key (package_id, drawing_id) references gt_drawings (package_id, id) on delete cascade,
  constraint gt_zones_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete set null (item_id),
  constraint gt_zones_code_check
    check (code = btrim(code) and code <> '' and length(code) <= 30),
  constraint gt_zones_area_m2_check check (area_m2 >= 0),
  constraint gt_zones_geometry_check
    check (x >= 0 and y >= 0 and w > 0 and h > 0 and x + w <= 1.000001 and y + h <= 1.000001),
  constraint gt_zones_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_zones_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index gt_zones_code_key on gt_zones (drawing_id, lower(code));
create index gt_zones_item_id_idx on gt_zones (item_id);
create index gt_zones_package_id_idx on gt_zones (package_id);

-- The current step of a zone (null = not started), written by 0056 with
-- its event.
create table gt_zone_states (
  zone_id         uuid primary key,
  package_id      uuid not null,
  step_id         uuid,
  work_date       date,
  note            text not null default '',
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_zone_states_zone_fkey
    foreign key (package_id, zone_id) references gt_zones (package_id, id) on delete restrict,
  constraint gt_zone_states_step_id_fkey
    foreign key (step_id) references gt_steps on delete restrict,
  constraint gt_zone_states_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_zone_states_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index gt_zone_states_package_id_idx on gt_zone_states (package_id);

-- One row per zone step change (GT-UPD-8). Never deleted; an undo stamps
-- undone_* (GT-UPD-7). area_m2 is a snapshot for audit only (CR-14).
create table gt_zone_events (
  id              bigint generated always as identity primary key,
  package_id      uuid not null,
  zone_id         uuid not null,
  zone_code       text not null,
  item_id         uuid not null,
  batch_id        uuid not null,
  from_step_id    uuid,
  to_step_id      uuid,
  from_step_name  text,
  to_step_name    text,
  from_seq        int not null,
  to_seq          int not null,
  area_m2         numeric(12,2) not null,
  work_date       date not null,
  note            text not null default '',
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  undone_at       timestamptz,
  undone_by       uuid,
  undone_by_name  text,
  constraint gt_zone_events_zone_fkey
    foreign key (package_id, zone_id) references gt_zones (package_id, id) on delete restrict,
  constraint gt_zone_events_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete restrict,
  constraint gt_zone_events_from_step_fkey
    foreign key (item_id, from_step_id) references gt_steps (item_id, id) on delete restrict,
  constraint gt_zone_events_to_step_fkey
    foreign key (item_id, to_step_id) references gt_steps (item_id, id) on delete restrict,
  constraint gt_zone_events_from_seq_check check (from_seq >= 0),
  constraint gt_zone_events_to_seq_check check (to_seq >= 0),
  constraint gt_zone_events_step_change_check check (from_step_id is distinct from to_step_id),
  constraint gt_zone_events_from_check check ((from_step_id is null) = (from_seq = 0)),
  constraint gt_zone_events_to_check check ((to_step_id is null) = (to_seq = 0)),
  constraint gt_zone_events_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_zone_events_undone_by_fkey
    foreign key (undone_by) references profiles on delete set null
);
create index gt_zone_events_zone_id_idx on gt_zone_events (zone_id, id desc);
create index gt_zone_events_package_work_date_idx on gt_zone_events (package_id, work_date);
create index gt_zone_events_batch_id_idx on gt_zone_events (batch_id);
-- "Has progress" of an item (gt_item_has_progress) looks events up by item.
create index gt_zone_events_item_id_idx on gt_zone_events (item_id, id desc);

-- The current cumulative % of each step of a percent item (R-PCT).
create table gt_item_pcts (
  item_id         uuid not null,
  step_id         uuid not null,
  package_id      uuid not null,
  pct             numeric(5,2) not null,
  work_date       date not null,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint gt_item_pcts_pkey primary key (item_id, step_id),
  constraint gt_item_pcts_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete restrict,
  constraint gt_item_pcts_step_fkey
    foreign key (item_id, step_id) references gt_steps (item_id, id) on delete restrict,
  constraint gt_item_pcts_pct_check check (pct >= 0 and pct <= 100),
  constraint gt_item_pcts_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_item_pcts_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index gt_item_pcts_package_id_idx on gt_item_pcts (package_id);

-- One row per changed step of a percent save (one batch_id per save,
-- CR-17). Never deleted; an undo stamps undone_*.
create table gt_pct_events (
  id              bigint generated always as identity primary key,
  package_id      uuid not null,
  item_id         uuid not null,
  step_id         uuid not null,
  batch_id        uuid not null,
  step_name       text not null,
  step_seq        int not null,
  from_pct        numeric(5,2) not null,
  to_pct          numeric(5,2) not null,
  area_m2         numeric(12,2),
  work_date       date not null,
  note            text not null default '',
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  undone_at       timestamptz,
  undone_by       uuid,
  undone_by_name  text,
  constraint gt_pct_events_item_fkey
    foreign key (package_id, item_id) references gt_items (package_id, id) on delete restrict,
  constraint gt_pct_events_step_fkey
    foreign key (item_id, step_id) references gt_steps (item_id, id) on delete restrict,
  constraint gt_pct_events_step_seq_check check (step_seq >= 1),
  constraint gt_pct_events_from_pct_check check (from_pct between 0 and 100),
  constraint gt_pct_events_to_pct_check check (to_pct between 0 and 100),
  constraint gt_pct_events_change_check check (from_pct <> to_pct),
  constraint gt_pct_events_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint gt_pct_events_undone_by_fkey
    foreign key (undone_by) references profiles on delete set null
);
create index gt_pct_events_item_id_idx on gt_pct_events (item_id, id desc);
create index gt_pct_events_package_work_date_idx on gt_pct_events (package_id, work_date);
create index gt_pct_events_batch_id_idx on gt_pct_events (batch_id);

-- Old/new JSON of every configuration write, deletes included (CR-13).
-- Written only by gt_audit(); admin-only read. package_id has NO foreign
-- key: the log of a deleted package survives it.
create table gt_audit_log (
  id         bigint generated always as identity primary key,
  package_id uuid,
  table_name text not null,
  row_id     text not null,
  op         text not null,
  old_row    jsonb,
  new_row    jsonb,
  actor_id   uuid,
  actor_name text,
  at         timestamptz not null default now(),
  constraint gt_audit_log_op_check check (op in ('INSERT', 'UPDATE', 'DELETE')),
  constraint gt_audit_log_actor_id_fkey
    foreign key (actor_id) references profiles on delete set null
);
create index gt_audit_log_package_at_idx on gt_audit_log (package_id, at desc);
create index gt_audit_log_at_idx on gt_audit_log (at desc);

-- ---------------------------------------------------------------------------
-- 2. Predicates (GT-ROLE-3/4)
-- ---------------------------------------------------------------------------
-- "Today" in Vietnam, the calendar vt_today() and the client (gtToday) use.
create or replace function gt_today()
returns date
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select (now() at time zone 'Asia/Ho_Chi_Minh')::date;
$$;

-- The packages the caller reads. Every half requires an ACTIVE profile, so
-- a locked account reads nothing. The contractor half also requires the
-- account's contractor to be the package's (belt to the trigger).
create or replace function gt_my_packages()
returns setof uuid
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select pk.id
  from gt_packages pk
  where exists (
    select 1 from profiles p
    where p.id = auth.uid() and p.active and p.role in ('admin', 'viewer', 'storekeeper')
  )
  union
  select pk.id
  from gt_packages pk
  where is_gs() and pk.project_id in (select my_projects())
  union
  select pa.package_id
  from gt_package_accounts pa
  join gt_contractor_accounts ca on ca.user_id = pa.user_id
  join gt_packages pk on pk.id = pa.package_id and pk.contractor_id = ca.contractor_id
  join profiles p on p.id = pa.user_id
  where pa.user_id = auth.uid() and p.active and p.role = 'contractor';
$$;

create or replace function gt_can_read(p_package uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (select 1 from gt_my_packages() g where g = p_package);
$$;

-- Who may record progress on a package (GT-ROLE-4): the admin, or an
-- active contractor account given this package by its own contractor.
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
  );
$$;

-- Functions are executable by PUBLIC unless told otherwise (see 0022, 0028).
revoke all on function gt_today() from public, anon;
revoke all on function gt_my_packages() from public, anon;
revoke all on function gt_can_read(uuid) from public, anon;
revoke all on function gt_is_progress_writer(uuid) from public, anon;
grant execute on function gt_today() to authenticated;
grant execute on function gt_my_packages() to authenticated;
grant execute on function gt_can_read(uuid) to authenticated;
grant execute on function gt_is_progress_writer(uuid) to authenticated;

comment on function gt_my_packages() is
  'Gói thầu (0054): the packages the caller reads (GT-ROLE-3); every gt_ read policy goes through it.';
comment on function gt_is_progress_writer(uuid) is
  'Gói thầu (0054): the caller may record progress on the package (admin, or a contractor account given it).';

-- ---------------------------------------------------------------------------
-- 3. Internal helpers (for 0055 / 0056)
-- ---------------------------------------------------------------------------
-- Security invoker with a pinned search_path, revoked from every client role:
-- they run as the owner inside the definer functions.

-- One transaction-scoped advisory lock per item / zone. Callers take them in
-- the order package row -> items ascending -> zones ascending (contract §2).
create or replace function gt_lock(p_kind text, p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_kind || ':' || p_id::text, 0));
end;
$$;

-- dd/mm/yyyy for messages.
create or replace function gt_day(p date)
returns text
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select to_char(p, 'DD/MM/YYYY');
$$;

-- Payload fields (copies of 0046's vt_json_*). p_label is prepended to
-- every message as is: 'Zone X1: ' in a zone list, null in a form.

-- A text field: trimmed, NFC; null when absent or blank.
create or replace function gt_json_text(p jsonb, k text)
returns text
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select nullif(btrim(normalize(p ->> k, NFC)), '');
$$;

-- A uuid field: null when absent, null or blank; a malformed one would
-- otherwise surface as an English 22P02.
create or replace function gt_json_uuid(p jsonb, k text, p_label text)
returns uuid
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v text := nullif(btrim(p ->> k), '');
begin
  if v is null then
    return null;
  end if;
  if v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '%Dữ liệu không hợp lệ (%)', coalesce(p_label, ''), k;
  end if;
  return v::uuid;
end;
$$;

-- A number field: null when absent or null; anything but a JSON number is
-- refused.
create or replace function gt_json_num(p jsonb, k text, p_label text)
returns numeric
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  j jsonb := p -> k;
begin
  if j is null or jsonb_typeof(j) = 'null' then
    return null;
  end if;
  if jsonb_typeof(j) <> 'number' then
    raise exception '%Dữ liệu không hợp lệ (%)', coalesce(p_label, ''), k;
  end if;
  return (j #>> '{}')::numeric;
end;
$$;

-- A boolean field: null when absent or null; anything but true / false is
-- refused.
create or replace function gt_json_bool(p jsonb, k text, p_label text)
returns boolean
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  j jsonb := p -> k;
begin
  if j is null or jsonb_typeof(j) = 'null' then
    return null;
  end if;
  if jsonb_typeof(j) <> 'boolean' then
    raise exception '%Dữ liệu không hợp lệ (%)', coalesce(p_label, ''), k;
  end if;
  return (j #>> '{}')::boolean;
end;
$$;

-- "Has progress" (CR-16): any event row, undone ones included -- history is
-- never deleted, so such a zone / item stays locked against delete, merge,
-- reshape, re-assignment and a mode change.
create or replace function gt_zone_has_progress(p_zone uuid)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select exists (select 1 from gt_zone_events e where e.zone_id = p_zone);
$$;

create or replace function gt_item_has_progress(p_item uuid)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select exists (select 1 from gt_zone_events e where e.item_id = p_item)
      or exists (select 1 from gt_pct_events e where e.item_id = p_item);
$$;

revoke all on function gt_lock(text, uuid) from public, anon, authenticated;
revoke all on function gt_day(date) from public, anon, authenticated;
revoke all on function gt_json_text(jsonb, text) from public, anon, authenticated;
revoke all on function gt_json_uuid(jsonb, text, text) from public, anon, authenticated;
revoke all on function gt_json_num(jsonb, text, text) from public, anon, authenticated;
revoke all on function gt_json_bool(jsonb, text, text) from public, anon, authenticated;
revoke all on function gt_zone_has_progress(uuid) from public, anon, authenticated;
revoke all on function gt_item_has_progress(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Stamps and audit
-- ---------------------------------------------------------------------------
-- The actor is the caller's profile: auth.uid() when it has one, null for a
-- service_role or SQL session (which has no profile to name). An UPDATE with
-- no caller (service_role, SQL, or the ON DELETE SET NULL cascade of a
-- profile delete) keeps the last real editor's updated_* stamps as they are:
-- it neither stamps nobody nor copies OLD back. Same as vt_stamp (0045).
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
  uname text;
begin
  if tg_op = 'INSERT' then
    select p.id, p.full_name into uid, uname from profiles p where p.id = auth.uid();
    new.created_by := uid;
    new.created_by_name := uname;
    new.created_at := now();
    if has_updated then
      new.updated_by := uid;
      new.updated_by_name := uname;
      new.updated_at := now();
    end if;
  elsif has_updated and auth.uid() is not null
        and (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then
    select p.id, p.full_name into uid, uname from profiles p where p.id = auth.uid();
    new.updated_by := uid;
    new.updated_by_name := uname;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

-- Definer: it writes gt_audit_log, which no client role may write. Skips an
-- UPDATE that changes nothing but stamps. package_id: the row's own id for
-- gt_packages, its package_id elsewhere, null for gt_contractors and
-- gt_contractor_accounts (no such key). row_id: '<packageId>/<userId>' for
-- gt_package_accounts, the user id for gt_contractor_accounts, else the id.
create or replace function gt_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  skip  text[] := array['created_by', 'created_by_name', 'created_at',
                        'updated_by', 'updated_by_name', 'updated_at'];
  r     jsonb;
  uid   uuid;
  uname text;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - skip) is not distinct from (to_jsonb(old) - skip) then
    return null;
  end if;
  if tg_op = 'DELETE' then
    r := to_jsonb(old);
  else
    r := to_jsonb(new);
  end if;
  select p.id, p.full_name into uid, uname from profiles p where p.id = auth.uid();
  insert into gt_audit_log (package_id, table_name, row_id, op, old_row, new_row, actor_id, actor_name)
  values (
    case tg_table_name when 'gt_packages' then (r ->> 'id')::uuid else (r ->> 'package_id')::uuid end,
    tg_table_name,
    case tg_table_name
      when 'gt_package_accounts' then (r ->> 'package_id') || '/' || (r ->> 'user_id')
      when 'gt_contractor_accounts' then r ->> 'user_id'
      else r ->> 'id'
    end,
    tg_op,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    uid, uname);
  return null;
end;
$$;

-- Trigger functions cannot be called directly; no client role holds them.
revoke all on function gt_stamp() from public, anon, authenticated;
revoke all on function gt_audit() from public, anon, authenticated;

do $$
declare
  t text;
begin
  -- Stamps: every gt_ table but the audit log and the two event tables.
  foreach t in array array[
    'gt_contractors', 'gt_contractor_accounts', 'gt_packages', 'gt_package_accounts', 'gt_drawings',
    'gt_items', 'gt_steps', 'gt_zones', 'gt_zone_states', 'gt_item_pcts'] loop
    execute format(
      'create trigger %I before insert or update on %I for each row execute function gt_stamp()',
      t || '_stamp', t);
  end loop;
  -- Audit: the eight configuration tables (CR-13), deletes included.
  foreach t in array array[
    'gt_contractors', 'gt_contractor_accounts', 'gt_packages', 'gt_package_accounts', 'gt_items',
    'gt_steps', 'gt_drawings', 'gt_zones'] loop
    execute format(
      'create trigger %I after insert or update or delete on %I for each row execute function gt_audit()',
      t || '_audit', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Shape triggers (contract §1.2), whoever writes
-- ---------------------------------------------------------------------------
-- BEFORE, FOR EACH ROW, security invoker: every writer is a definer function
-- running as the owner (or a SQL session). The 0055 functions check the same
-- rules first with the same messages; these keep them true for any writer.
-- A "leaf" is an item with a mode; an item with children has none (the 0055
-- functions keep "mode <=> no children").

-- Level = parent level + 1, at most 4 (Q3); no re-parenting (CR-11).
create or replace function gt_items_set_level()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_level smallint;
begin
  if tg_op = 'UPDATE' then
    if new.parent_id is distinct from old.parent_id then
      raise exception 'Không chuyển hạng mục sang hạng mục cha khác được';
    end if;
    return new;
  end if;
  if new.parent_id is null then
    new.level := 1;
    return new;
  end if;
  select i.level into v_level
  from gt_items i
  where i.id = new.parent_id and i.package_id = new.package_id;
  if not found then
    raise exception 'Không tìm thấy hạng mục cha';
  end if;
  if v_level >= 4 then
    raise exception 'Hạng mục tối đa 4 cấp';
  end if;
  new.level := v_level + 1;
  return new;
end;
$$;

-- No child under an item that already has zones, steps or progress.
create or replace function gt_items_assert_parent()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from gt_zones z where z.item_id = new.parent_id)
     or exists (select 1 from gt_steps s where s.item_id = new.parent_id)
     or gt_item_has_progress(new.parent_id) then
    raise exception 'Hạng mục đã có zone / bước / tiến độ, không thêm hạng mục con được';
  end if;
  return new;
end;
$$;

-- An item with children takes no mode (so no drawing / area / steps); an
-- item whose zones lie on a drawing cannot name another drawing. Setting
-- drawing_id to null is left to 0055 (a deleted drawing nulls it here
-- through its foreign key, after its zones are gone).
create or replace function gt_items_assert_leaf_fields()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if new.mode is not null
       and exists (select 1 from gt_items c where c.package_id = new.package_id and c.parent_id = new.id) then
      raise exception 'Hạng mục có hạng mục con, không gắn bản vẽ / bước được';
    end if;
    if new.drawing_id is not null and new.drawing_id is distinct from old.drawing_id
       and exists (select 1 from gt_zones z where z.item_id = new.id and z.drawing_id <> new.drawing_id) then
      raise exception 'Hạng mục đã có zone trên bản vẽ khác, gỡ zone trước khi đổi bản vẽ';
    end if;
  end if;
  return new;
end;
$$;

-- Steps belong to a leaf only.
create or replace function gt_steps_assert_leaf()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if exists (
       select 1 from gt_items c where c.package_id = new.package_id and c.parent_id = new.item_id)
     or exists (select 1 from gt_items i where i.id = new.item_id and i.mode is null) then
    raise exception 'Chỉ hạng mục lá mới có bước';
  end if;
  return new;
end;
$$;

-- A zone is assigned to a leaf only, and only to a leaf whose drawing (when
-- it has one) is the zone's.
create or replace function gt_zones_assert_item()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_name    text;
  v_mode    text;
  v_drawing uuid;
begin
  if new.item_id is null then
    return new;
  end if;
  select i.name, i.mode, i.drawing_id into v_name, v_mode, v_drawing
  from gt_items i
  where i.id = new.item_id;
  if v_mode is null
     or exists (select 1 from gt_items c where c.package_id = new.package_id and c.parent_id = new.item_id) then
    raise exception 'Chỉ gán zone cho hạng mục lá';
  end if;
  if v_drawing is not null and v_drawing <> new.drawing_id then
    raise exception 'Hạng mục «%» đã gắn với bản vẽ khác', v_name;
  end if;
  return new;
end;
$$;

-- A zone's current step is a step of the zone's item.
create or replace function gt_zone_states_assert_step()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.step_id is not null
     and (select s.item_id from gt_steps s where s.id = new.step_id)
         is distinct from (select z.item_id from gt_zones z where z.id = new.zone_id) then
    raise exception 'Bước không thuộc hạng mục của zone';
  end if;
  return new;
end;
$$;

-- Only a contractor profile is a contractor account (GT-ROLE-2).
create or replace function gt_contractor_accounts_assert_role()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from profiles p where p.id = new.user_id and p.role = 'contractor') then
    raise exception 'Tài khoản không phải tài khoản Nhà thầu';
  end if;
  return new;
end;
$$;

-- An account given packages keeps its contractor.
create or replace function gt_contractor_accounts_assert_move()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.contractor_id is distinct from old.contractor_id
     and exists (select 1 from gt_package_accounts pa where pa.user_id = old.user_id) then
    raise exception 'Tài khoản đang được giao gói thầu, gỡ gói trước khi đổi nhà thầu';
  end if;
  return new;
end;
$$;

-- A package is given only to accounts of its own contractor (GT-ROLE-2). A
-- missing account or package is left to the foreign keys.
create or replace function gt_package_accounts_assert_contractor()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_account uuid;
  v_package uuid;
begin
  select ca.contractor_id into v_account from gt_contractor_accounts ca where ca.user_id = new.user_id;
  select pk.contractor_id into v_package from gt_packages pk where pk.id = new.package_id;
  if v_account is not null and v_package is not null and v_account <> v_package then
    raise exception 'Tài khoản thuộc nhà thầu khác';
  end if;
  return new;
end;
$$;

-- A package given to accounts keeps its contractor.
create or replace function gt_packages_assert_contractor()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.contractor_id is distinct from old.contractor_id
     and exists (select 1 from gt_package_accounts pa where pa.package_id = old.id) then
    raise exception 'Gói đã giao cho tài khoản của nhà thầu cũ, gỡ tài khoản trước khi đổi nhà thầu';
  end if;
  return new;
end;
$$;

revoke all on function gt_items_set_level() from public, anon, authenticated;
revoke all on function gt_items_assert_parent() from public, anon, authenticated;
revoke all on function gt_items_assert_leaf_fields() from public, anon, authenticated;
revoke all on function gt_steps_assert_leaf() from public, anon, authenticated;
revoke all on function gt_zones_assert_item() from public, anon, authenticated;
revoke all on function gt_zone_states_assert_step() from public, anon, authenticated;
revoke all on function gt_contractor_accounts_assert_role() from public, anon, authenticated;
revoke all on function gt_contractor_accounts_assert_move() from public, anon, authenticated;
revoke all on function gt_package_accounts_assert_contractor() from public, anon, authenticated;
revoke all on function gt_packages_assert_contractor() from public, anon, authenticated;

-- BEFORE triggers of one table fire in name order: on gt_items,
-- assert_leaf_fields, assert_parent, set_level, then stamp.
create trigger gt_items_set_level
  before insert or update of parent_id on gt_items
  for each row execute function gt_items_set_level();
create trigger gt_items_assert_parent
  before insert on gt_items
  for each row when (new.parent_id is not null)
  execute function gt_items_assert_parent();
create trigger gt_items_assert_leaf_fields
  before insert or update of mode, drawing_id, area_m2 on gt_items
  for each row execute function gt_items_assert_leaf_fields();
create trigger gt_steps_assert_leaf
  before insert or update of item_id on gt_steps
  for each row execute function gt_steps_assert_leaf();
create trigger gt_zones_assert_item
  before insert or update of item_id, drawing_id on gt_zones
  for each row execute function gt_zones_assert_item();
create trigger gt_zone_states_assert_step
  before insert or update of step_id on gt_zone_states
  for each row execute function gt_zone_states_assert_step();
create trigger gt_contractor_accounts_assert_role
  before insert or update of user_id on gt_contractor_accounts
  for each row execute function gt_contractor_accounts_assert_role();
create trigger gt_contractor_accounts_assert_move
  before update of contractor_id on gt_contractor_accounts
  for each row execute function gt_contractor_accounts_assert_move();
create trigger gt_package_accounts_assert_contractor
  before insert or update on gt_package_accounts
  for each row execute function gt_package_accounts_assert_contractor();
create trigger gt_packages_assert_contractor
  before update of contractor_id on gt_packages
  for each row execute function gt_packages_assert_contractor();

-- ---------------------------------------------------------------------------
-- 6. The package list view (CR-4, GT-ROLE-6)
-- ---------------------------------------------------------------------------
-- Owner rights on purpose: a gs, viewer, storekeeper or contractor reads the
-- project code / name and the contractor name of the packages in
-- gt_my_packages() and of nothing else, while the client keeps `.from()`
-- paging and filters. security_barrier keeps a caller's own predicates from
-- running before the gt_my_packages() filter. Supabase's linter flags a
-- "security definer view"; accepted (CR-4).
create view gt_packages_v with (security_barrier = true) as
select pk.id, pk.code, pk.name, pk.project_id, pr.code as project_code, pr.name as project_name,
       pk.contractor_id, c.name as contractor_name, pk.start_date, pk.end_date, pk.status,
       pk.edit_window_days, pk.created_at, pk.created_by_name, pk.updated_at, pk.updated_by_name
from gt_packages pk
join projects pr on pr.id = pk.project_id
join gt_contractors c on c.id = pk.contractor_id
where pk.id in (select gt_my_packages());

revoke all on gt_packages_v from anon, authenticated;
grant select on gt_packages_v to authenticated;

comment on view gt_packages_v is
  'Gói thầu (0054): packages the caller reads, with project and contractor names (owner rights, CR-4).';

-- ---------------------------------------------------------------------------
-- 7. RLS and grants
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  -- Everything under a package follows its package (CR-3).
  foreach t in array array[
    'gt_items', 'gt_steps', 'gt_drawings', 'gt_zones', 'gt_zone_states', 'gt_zone_events',
    'gt_item_pcts', 'gt_pct_events'] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy %I on %I for select using (package_id in (select gt_my_packages()))', t || '_read', t);
  end loop;
end $$;

alter table gt_packages enable row level security;
create policy gt_packages_read on gt_packages
  for select using (id in (select gt_my_packages()));

alter table gt_contractors enable row level security;
create policy gt_contractors_read on gt_contractors
  for select using (
    is_admin()
    or id in (select pk.contractor_id from gt_packages pk where pk.id in (select gt_my_packages())));

-- Own rows only while the account is an ACTIVE contractor (contract AM-4:
-- a locked contractor holding a live token reads nothing; is_contractor()
-- of 0053 requires active).
alter table gt_contractor_accounts enable row level security;
create policy gt_contractor_accounts_read on gt_contractor_accounts
  for select using (is_admin() or (user_id = auth.uid() and is_contractor()));

alter table gt_package_accounts enable row level security;
create policy gt_package_accounts_read on gt_package_accounts
  for select using (is_admin() or (user_id = auth.uid() and is_contractor()));

alter table gt_audit_log enable row level security;
create policy gt_audit_log_admin_read on gt_audit_log
  for select using (is_admin());

-- Supabase's default privileges hand every new table to anon and
-- authenticated in full. Nothing signed out touches Gói thầu, and nothing
-- signed in writes it except through the definer functions (which run as
-- the owner): fail closed on the grant, not only on the missing policy.
revoke all on gt_contractors, gt_contractor_accounts, gt_packages, gt_package_accounts, gt_drawings,
              gt_items, gt_steps, gt_zones, gt_zone_states, gt_zone_events, gt_item_pcts,
              gt_pct_events, gt_audit_log
  from anon;
revoke insert, update, delete, truncate
  on gt_contractors, gt_contractor_accounts, gt_packages, gt_package_accounts, gt_drawings,
     gt_items, gt_steps, gt_zones, gt_zone_states, gt_zone_events, gt_item_pcts,
     gt_pct_events, gt_audit_log
  from authenticated;
-- Explicit rather than inherited from the default privileges: the policies
-- above decide which rows, this decides that reading is possible at all.
grant select
  on gt_contractors, gt_contractor_accounts, gt_packages, gt_package_accounts, gt_drawings,
     gt_items, gt_steps, gt_zones, gt_zone_states, gt_zone_events, gt_item_pcts,
     gt_pct_events, gt_audit_log
  to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Storage: bucket `goithau` (CR-5, R-BUCKET)
-- ---------------------------------------------------------------------------
-- Path `<packageId>/<drawingId>.png`; PDF pages and JPG/PNG uploads are
-- rendered / re-encoded to PNG in the browser; 25 MB as the `drawings`
-- bucket. Read: the admin, or the first folder is a package the caller
-- reads (AM-6: storage.remove needs SELECT, and gt_delete_package deletes
-- the package before the client removes its files). Write and delete: the
-- admin (upsert = INSERT + UPDATE + SELECT; a deleted package or
-- drawing removes its file). As 0010 notes, anon and authenticated hold
-- stock write grants on storage.objects, so these policies are the only
-- boundary.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('goithau', 'goithau', false, 26214400, array['image/png'])
on conflict (id) do update
  set name = excluded.name,
      public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy goithau_read on storage.objects
  for select using (
    bucket_id = 'goithau'
    and (is_admin() or (storage.foldername(name))[1] in (select p::text from gt_my_packages() p)));
create policy goithau_admin_insert on storage.objects
  for insert with check (bucket_id = 'goithau' and is_admin());
create policy goithau_admin_update on storage.objects
  for update
  using (bucket_id = 'goithau' and is_admin())
  with check (bucket_id = 'goithau' and is_admin());
create policy goithau_admin_delete on storage.objects
  for delete using (bucket_id = 'goithau' and is_admin());

-- ---------------------------------------------------------------------------
-- 9. Prove it
-- ---------------------------------------------------------------------------
-- Shape first, then behaviour on probe rows rolled back (GTPRB): probe
-- accounts admin / gs (member of the probe project) / gs2 (no member) /
-- viewer / storekeeper / contractor U1 (C1, given K) / U2 (C1, not given K)
-- / U3 (C2) / U4 (C1, given K), created and rolled back here. The reads run as `authenticated`
-- (SET ROLE inside the probe), so RLS is what is tested.
do $$
declare
  n        int;
  t        text;
  f        text;
  msg      text;
  i        int;
  me       name := current_user;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today    date := gt_today();
  all_tables text[] := array[
    'gt_contractors', 'gt_contractor_accounts', 'gt_packages', 'gt_package_accounts', 'gt_drawings',
    'gt_items', 'gt_steps', 'gt_zones', 'gt_zone_states', 'gt_zone_events', 'gt_item_pcts',
    'gt_pct_events', 'gt_audit_log'];
  pkg_tables text[] := array[
    'gt_items', 'gt_steps', 'gt_drawings', 'gt_zones', 'gt_zone_states', 'gt_zone_events',
    'gt_item_pcts', 'gt_pct_events'];
  stamp_tables text[] := array[
    'gt_contractors', 'gt_contractor_accounts', 'gt_packages', 'gt_package_accounts', 'gt_drawings',
    'gt_items', 'gt_steps', 'gt_zones', 'gt_zone_states', 'gt_item_pcts'];
  audit_tables text[] := array[
    'gt_contractors', 'gt_contractor_accounts', 'gt_packages', 'gt_package_accounts', 'gt_items',
    'gt_steps', 'gt_drawings', 'gt_zones'];
  cstamp_tables text[] := array[
    'gt_contractor_accounts', 'gt_package_accounts', 'gt_zone_events', 'gt_pct_events'];
  shape_triggers text[] := array[
    'gt_items.gt_items_set_level', 'gt_items.gt_items_assert_parent',
    'gt_items.gt_items_assert_leaf_fields', 'gt_steps.gt_steps_assert_leaf',
    'gt_zones.gt_zones_assert_item', 'gt_zone_states.gt_zone_states_assert_step',
    'gt_contractor_accounts.gt_contractor_accounts_assert_role',
    'gt_contractor_accounts.gt_contractor_accounts_assert_move',
    'gt_package_accounts.gt_package_accounts_assert_contractor',
    'gt_packages.gt_packages_assert_contractor'];
  client_fns text[] := array[
    'public.gt_my_packages()', 'public.gt_can_read(uuid)', 'public.gt_is_progress_writer(uuid)'];
  internal_fns text[] := array[
    'public.gt_lock(text, uuid)', 'public.gt_day(date)', 'public.gt_json_text(jsonb, text)',
    'public.gt_json_uuid(jsonb, text, text)', 'public.gt_json_num(jsonb, text, text)',
    'public.gt_json_bool(jsonb, text, text)', 'public.gt_zone_has_progress(uuid)',
    'public.gt_item_has_progress(uuid)', 'public.gt_stamp()', 'public.gt_audit()',
    'public.gt_items_set_level()', 'public.gt_items_assert_parent()',
    'public.gt_items_assert_leaf_fields()', 'public.gt_steps_assert_leaf()',
    'public.gt_zones_assert_item()', 'public.gt_zone_states_assert_step()',
    'public.gt_contractor_accounts_assert_role()', 'public.gt_contractor_accounts_assert_move()',
    'public.gt_package_accounts_assert_contractor()', 'public.gt_packages_assert_contractor()'];
  -- Probes: 1 admin, 2 gs (member), 3 gs2, 4 viewer, 5 storekeeper, 6 U1,
  -- 7 U2, 8 U3, 9 U4.
  roles    text[] := array['admin', 'gs', 'gs', 'viewer', 'storekeeper', 'contractor', 'contractor', 'contractor',
                            'contractor'];
  ids      uuid[] := '{}';
  -- Expectations per probe: 'all' packages, only 'K', or 'none'.
  e_pkgs   text[] := array['all', 'K', 'none', 'all', 'all', 'K', 'none', 'none', 'K'];
  e_writer boolean[] := array[true, false, false, false, false, true, false, false, true];
  e_contr  int[] := array[2, 1, 0, 1, 1, 1, 0, 0, 1];      -- of C1, C2
  e_cacc   int[] := array[4, 0, 0, 0, 0, 1, 1, 1, 1];      -- of U1..U4's links
  e_pacc   int[] := array[2, 0, 0, 0, 0, 1, 0, 0, 1];      -- of K's account rows (U1, U4)
  -- Storage (AM-6): sees K's file, K2's file, the file of a gone package.
  e_store  text[] := array['111', '100', '000', '110', '110', '100', '000', '000', '100'];
  uid      uuid;
  admin_id uuid;
  gs_id    uuid;
  u1       uuid;
  u2       uuid;
  u3       uuid;
  u4       uuid;
  prj2     uuid;
  pk2      uuid;
  p_k      text;
  p_k2     text;
  p_gone   text;
  storage_ok boolean := false;
  g_store  text;
  g_pother int;
  prj      uuid;
  c1       uuid;
  c2       uuid;
  pk       uuid;
  i1       uuid;
  i2       uuid;
  i3       uuid;
  i4       uuid;
  ia       uuid;
  s4       uuid;
  sa       uuid;
  d1       uuid;
  d2       uuid;
  z1       uuid;
  all_pkgs uuid[];
  got_pkgs uuid[];
  want     uuid[];
  n_child  int;
  g_read   boolean;
  g_writer boolean;
  g_pk     int;
  g_view   int;
  g_child  int;
  g_contr  int;
  g_cacc   int;
  g_pacc   int;
  g_audit  int;
  g_iso    int;
begin
  -- Thirteen tables, RLS on every one.
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity
    and relname = any (all_tables);
  if n <> 13 then
    raise exception '0054: % of the 13 gt_ tables exist with row level security enabled', n;
  end if;

  -- Exactly one SELECT policy per table, with the predicate of the contract.
  -- No write policy anywhere.
  foreach t in array all_tables loop
    select count(*) into n from pg_policies where schemaname = 'public' and tablename = t;
    if n <> 1 then
      raise exception '0054: % carries % policies, expected 1', t, n;
    end if;
    select count(*) into n from pg_policies
    where schemaname = 'public' and tablename = t and cmd = 'SELECT'
      and case
            when t = any (pkg_tables) then
              policyname = t || '_read' and qual like '%package_id%' and qual like '%gt_my_packages()%'
            when t = 'gt_packages' then
              policyname = t || '_read' and qual like '%gt_my_packages()%'
            when t = 'gt_contractors' then
              policyname = t || '_read' and qual like '%is_admin()%' and qual like '%gt_my_packages()%'
            when t in ('gt_contractor_accounts', 'gt_package_accounts') then
              policyname = t || '_read' and qual like '%is_admin()%' and qual like '%auth.uid()%'
                and qual like '%is_contractor()%'
            else
              policyname = 'gt_audit_log_admin_read' and qual like '%is_admin()%'
                and qual not like '%gt_my_packages%'
          end;
    if n <> 1 then
      raise exception '0054: the policy of % is missing, not SELECT-only, or not the contract''s', t;
    end if;
  end loop;

  -- Grants: anon nothing; authenticated reads and never writes (tables and
  -- the view).
  foreach t in array all_tables || array['gt_packages_v'] loop
    if has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('anon', 'public.' || t, 'insert')
       or has_table_privilege('anon', 'public.' || t, 'update')
       or has_table_privilege('anon', 'public.' || t, 'delete')
       or has_table_privilege('anon', 'public.' || t, 'truncate')
       or has_table_privilege('anon', 'public.' || t, 'references')
       or has_table_privilege('anon', 'public.' || t, 'trigger') then
      raise exception '0054: anon still holds a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update')
       or has_table_privilege('authenticated', 'public.' || t, 'delete')
       or has_table_privilege('authenticated', 'public.' || t, 'truncate') then
      raise exception '0054: authenticated holds a write grant on %', t;
    end if;
    if not has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception '0054: authenticated cannot select %', t;
    end if;
  end loop;

  -- The view: security_barrier, owner rights (not security_invoker), the
  -- explicit gt_my_packages() filter.
  if not exists (
    select 1 from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'v' and relname = 'gt_packages_v'
      and reloptions @> array['security_barrier=true']
      and not coalesce(reloptions @> array['security_invoker=true'], false)
  ) or pg_get_viewdef('public.gt_packages_v'::regclass) not like '%gt_my_packages()%' then
    raise exception '0054: gt_packages_v is missing, not security_barrier, or not filtered by gt_my_packages()';
  end if;

  -- Functions: every gt_ function pinned, one overload each; exactly these
  -- four are security definer.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0054: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) d;
  if n <> 0 then
    raise exception '0054: % gt_ function name(s) have more than one overload', n;
  end if;
  select string_agg(proname, ',' order by proname) into f from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%' and prosecdef;
  if f is distinct from 'gt_audit,gt_can_read,gt_is_progress_writer,gt_my_packages' then
    raise exception '0054: unexpected security definer set: %', f;
  end if;
  -- The three predicates: stable definer, anon no, authenticated yes.
  foreach f in array client_fns loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(f) and prosecdef and provolatile = 's'
      and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0054: % is not a pinned stable security definer function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0054: % has the wrong grants', f;
    end if;
  end loop;
  if (select count(*) from pg_proc
      where oid = to_regprocedure('public.gt_today()') and not prosecdef and provolatile = 's') <> 1
     or has_function_privilege('anon', 'public.gt_today()', 'execute')
     or not has_function_privilege('authenticated', 'public.gt_today()', 'execute') then
    raise exception '0054: gt_today() is not a stable invoker function executable by authenticated only';
  end if;
  foreach f in array internal_fns loop
    if to_regprocedure(f) is null then
      raise exception '0054: % is missing', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0054: anon or authenticated can execute internal %', f;
    end if;
  end loop;

  -- Foreign keys: no bare ON DELETE; every actor column a named set-null key
  -- onto profiles; projects and contractors RESTRICT (CR-22).
  select count(*) into n from pg_constraint c join pg_class r on r.oid = c.conrelid
  where c.contype = 'f' and c.confdeltype = 'a' and r.relnamespace = 'public'::regnamespace
    and r.relname like 'gt\_%';
  if n <> 0 then
    raise exception '0054: % gt_ foreign key(s) have a bare ON DELETE', n;
  end if;
  foreach t in array all_tables loop
    continue when t = 'gt_audit_log';
    if not exists (
      select 1 from pg_constraint
      where contype = 'f' and confdeltype = 'n' and conname = t || '_created_by_fkey'
        and conrelid = ('public.' || t)::regclass and confrelid = 'public.profiles'::regclass
    ) then
      raise exception '0054: %_created_by_fkey is missing or not on delete set null', t;
    end if;
    if not (t = any (cstamp_tables)) and not exists (
      select 1 from pg_constraint
      where contype = 'f' and confdeltype = 'n' and conname = t || '_updated_by_fkey'
        and conrelid = ('public.' || t)::regclass and confrelid = 'public.profiles'::regclass
    ) then
      raise exception '0054: %_updated_by_fkey is missing or not on delete set null', t;
    end if;
  end loop;
  select count(*) into n from pg_constraint
  where contype = 'f' and confdeltype = 'n' and confrelid = 'public.profiles'::regclass
    and conname in ('gt_zone_events_undone_by_fkey', 'gt_pct_events_undone_by_fkey', 'gt_audit_log_actor_id_fkey');
  if n <> 3 then
    raise exception '0054: % of the 3 named undone_by / actor_id foreign keys exist with on delete set null', n;
  end if;
  select count(*) into n from pg_constraint
  where contype = 'f' and confdeltype = 'r'
    and ((conname = 'gt_packages_project_id_fkey' and confrelid = 'public.projects'::regclass)
      or (conname = 'gt_packages_contractor_id_fkey' and confrelid = 'public.gt_contractors'::regclass)
      or (conname = 'gt_contractor_accounts_contractor_id_fkey'
          and confrelid = 'public.gt_contractors'::regclass));
  if n <> 3 then
    raise exception '0054: % of the 3 project / contractor foreign keys are ON DELETE RESTRICT', n;
  end if;
  -- CR-3: the composite links within a package.
  select count(*) into n from pg_constraint
  where contype = 'f' and array_length(conkey, 1) = 2
    and conname in (
      'gt_items_parent_fkey', 'gt_items_drawing_fkey', 'gt_steps_item_fkey', 'gt_zones_drawing_fkey',
      'gt_zones_item_fkey', 'gt_zone_states_zone_fkey', 'gt_zone_events_zone_fkey',
      'gt_zone_events_item_fkey', 'gt_zone_events_from_step_fkey', 'gt_zone_events_to_step_fkey',
      'gt_item_pcts_item_fkey', 'gt_item_pcts_step_fkey', 'gt_pct_events_item_fkey',
      'gt_pct_events_step_fkey');
  if n <> 14 then
    raise exception '0054: % of the 14 composite foreign keys exist', n;
  end if;

  -- Indexes the screens and functions rely on.
  select count(*) into n from pg_indexes
  where schemaname = 'public' and indexname in (
    'gt_contractors_name_key', 'gt_contractor_accounts_contractor_id_idx', 'gt_packages_code_key',
    'gt_packages_project_id_idx', 'gt_packages_contractor_id_idx', 'gt_package_accounts_user_id_idx',
    'gt_drawings_name_key', 'gt_items_sibling_name_key', 'gt_items_package_parent_seq_idx',
    'gt_steps_name_key', 'gt_steps_package_id_idx', 'gt_zones_code_key', 'gt_zones_item_id_idx',
    'gt_zones_package_id_idx', 'gt_zone_states_package_id_idx', 'gt_zone_events_zone_id_idx',
    'gt_zone_events_package_work_date_idx', 'gt_zone_events_batch_id_idx', 'gt_zone_events_item_id_idx',
    'gt_item_pcts_package_id_idx', 'gt_pct_events_item_id_idx', 'gt_pct_events_package_work_date_idx',
    'gt_pct_events_batch_id_idx', 'gt_audit_log_package_at_idx', 'gt_audit_log_at_idx');
  if n <> 25 then
    raise exception '0054: % of the 25 gt_ indexes exist', n;
  end if;

  -- Triggers: stamp on 10 tables, audit on the 8 configuration tables, the
  -- 10 shape triggers; all enabled.
  foreach t in array all_tables loop
    select count(*) into n from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = ('public.' || t)::regclass
      and tgname = t || '_stamp';
    if n <> (case when t = any (stamp_tables) then 1 else 0 end) then
      raise exception '0054: % has % enabled stamp trigger(s)', t, n;
    end if;
    select count(*) into n from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = ('public.' || t)::regclass
      and tgname = t || '_audit';
    if n <> (case when t = any (audit_tables) then 1 else 0 end) then
      raise exception '0054: % has % enabled audit trigger(s)', t, n;
    end if;
  end loop;
  foreach f in array shape_triggers loop
    if not exists (
      select 1 from pg_trigger
      where not tgisinternal and tgenabled = 'O'
        and tgrelid = ('public.' || split_part(f, '.', 1))::regclass and tgname = split_part(f, '.', 2)
    ) then
      raise exception '0054: shape trigger % is missing or disabled', f;
    end if;
  end loop;

  -- The bucket and its four policies.
  if not exists (
    select 1 from storage.buckets
    where id = 'goithau' and not public and file_size_limit = 26214400
      and allowed_mime_types = array['image/png']
  ) then
    raise exception '0054: bucket goithau is missing, public, or without its limits';
  end if;
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'goithau\_%';
  if n <> 4 then
    raise exception '0054: storage.objects carries % goithau_ policies, expected 4', n;
  end if;
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and ((policyname = 'goithau_read' and cmd = 'SELECT' and qual like '%goithau%'
          and qual like '%is_admin()%' and qual like '%gt_my_packages()%' and qual like '%foldername%')
      or (policyname = 'goithau_admin_insert' and cmd = 'INSERT'
          and with_check like '%goithau%' and with_check like '%is_admin()%')
      or (policyname = 'goithau_admin_update' and cmd = 'UPDATE'
          and qual like '%goithau%' and qual like '%is_admin()%'
          and with_check like '%goithau%' and with_check like '%is_admin()%')
      or (policyname = 'goithau_admin_delete' and cmd = 'DELETE'
          and qual like '%goithau%' and qual like '%is_admin()%'));
  if n <> 4 then
    raise exception '0054: % of the 4 goithau_ storage policies have the expected command and rule', n;
  end if;

  -- With no caller (a migration session) nobody reads anything.
  select count(*) into n from gt_my_packages();
  if n <> 0 or gt_is_progress_writer(gen_random_uuid()) then
    raise exception '0054: a predicate holds with no caller';
  end if;
  if gt_today() is distinct from (now() at time zone 'Asia/Ho_Chi_Minh')::date
     or gt_day(date '2026-12-05') is distinct from '05/12/2026' then
    raise exception '0054: gt_today() or gt_day() is wrong';
  end if;

  begin
    -- The probe accounts.
    for i in 1 .. 9 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0054_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0054_probe_' || i || '_' || suffix, '0054 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    gs_id := ids[2];
    u1 := ids[6];
    u2 := ids[7];
    u3 := ids[8];
    u4 := ids[9];

    -- The fixture, written as the admin (stamps and audit name it).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0054: the probe cannot act as an admin';
    end if;
    insert into projects (name, code) values ('0054 probe', '__0054_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, gs_id);
    insert into gt_contractors (name) values ('0054 probe C1 ' || suffix) returning id into c1;
    insert into gt_contractors (name) values ('0054 probe C2 ' || suffix) returning id into c2;
    insert into gt_contractor_accounts (user_id, contractor_id) values (u1, c1), (u2, c1), (u3, c2), (u4, c1);
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, c1, '__0054_K_' || suffix, '0054 probe K', today - 10, today + 30)
    returning id into pk;
    insert into gt_package_accounts (package_id, user_id) values (pk, u1), (pk, u4);

    -- Stamps and audit.
    if not exists (
      select 1 from gt_packages
      where id = pk and created_by = admin_id and created_by_name = '0054 probe 1 ' || suffix
        and updated_by = admin_id and status = 'active' and edit_window_days = 3
    ) then
      raise exception '0054: the probe package is not stamped or not at its defaults';
    end if;
    if not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_packages' and row_id = pk::text and op = 'INSERT' and package_id = pk
        and old_row is null and new_row ->> 'code' = '__0054_K_' || suffix and actor_id = admin_id
        and actor_name = '0054 probe 1 ' || suffix
    ) or not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_package_accounts' and row_id = pk::text || '/' || u1::text and op = 'INSERT'
        and package_id = pk
    ) or not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_contractor_accounts' and row_id = u1::text and op = 'INSERT'
        and package_id is null and new_row ->> 'contractor_id' = c1::text
    ) then
      raise exception '0054: inserting a package, a package account or a contractor account wrote no audit row';
    end if;
    select count(*) into n from gt_audit_log where table_name = 'gt_packages' and row_id = pk::text;
    update gt_packages set name = name where id = pk;
    if (select count(*) from gt_audit_log where table_name = 'gt_packages' and row_id = pk::text) <> n then
      raise exception '0054: a no-op package update was audited';
    end if;
    update gt_packages set edit_window_days = 5 where id = pk;
    if not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_packages' and row_id = pk::text and op = 'UPDATE'
        and (old_row ->> 'edit_window_days')::int = 3 and (new_row ->> 'edit_window_days')::int = 5
    ) then
      raise exception '0054: updating a package wrote no audit row';
    end if;

    -- GT-ROLE-2: a package is given only to accounts of its contractor.
    msg := null;
    begin
      insert into gt_package_accounts (package_id, user_id) values (pk, u3);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài khoản thuộc nhà thầu khác' then
      raise exception '0054: an account of another contractor was given the package (%)', msg;
    end if;
    msg := null;
    begin
      insert into gt_contractor_accounts (user_id, contractor_id) values (gs_id, c1);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài khoản không phải tài khoản Nhà thầu' then
      raise exception '0054: a gs profile became a contractor account (%)', msg;
    end if;
    msg := null;
    begin
      update gt_contractor_accounts set contractor_id = c2 where user_id = u1;
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài khoản đang được giao gói thầu, gỡ gói trước khi đổi nhà thầu' then
      raise exception '0054: an account with packages moved to another contractor (%)', msg;
    end if;
    msg := null;
    begin
      update gt_packages set contractor_id = c2 where id = pk;
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Gói đã giao cho tài khoản của nhà thầu cũ, gỡ tài khoản trước khi đổi nhà thầu' then
      raise exception '0054: a package given to accounts changed its contractor (%)', msg;
    end if;

    -- The item tree: four levels, then a fifth is refused.
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, null, 1, 'I1', 1)
      returning id into i1;
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, i1, 1, 'I2', 1)
      returning id into i2;
    insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, i2, 1, 'I3', 1)
      returning id into i3;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode) values (pk, i3, 1, 'I4', 1, 'zones')
      returning id into i4;
    if (select string_agg(level::text, ',' order by level) from gt_items where package_id = pk) <> '1,2,3,4' then
      raise exception '0054: item levels are not 1..4';
    end if;
    msg := null;
    begin
      insert into gt_items (package_id, parent_id, seq, name, weight, mode) values (pk, i4, 1, 'I5', 1, 'zones');
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Hạng mục tối đa 4 cấp' then
      raise exception '0054: a fifth item level was accepted (%)', msg;
    end if;
    msg := null;
    begin
      update gt_items set parent_id = i1 where id = i3;
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Không chuyển hạng mục sang hạng mục cha khác được' then
      raise exception '0054: an item moved to another parent (%)', msg;
    end if;
    msg := null;
    begin
      update gt_items set mode = 'zones' where id = i1;
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Hạng mục có hạng mục con, không gắn bản vẽ / bước được' then
      raise exception '0054: an item with children took a mode (%)', msg;
    end if;

    -- Steps on leaves only; no child under a stepped leaf.
    msg := null;
    begin
      insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, i3, 1, 'Lớp 1', 1, '#FF0000');
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Chỉ hạng mục lá mới có bước' then
      raise exception '0054: a step was added to a non-leaf item (%)', msg;
    end if;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, i4, 1, 'Lớp 1', 1, '#FF0000')
      returning id into s4;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, area_m2)
      values (pk, null, 2, 'IA', 1, 'percent', 100) returning id into ia;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (pk, ia, 1, 'Lớp 1', 1, '#00FF00')
      returning id into sa;
    msg := null;
    begin
      insert into gt_items (package_id, parent_id, seq, name, weight) values (pk, ia, 1, 'IA1', 1);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Hạng mục đã có zone / bước / tiến độ, không thêm hạng mục con được' then
      raise exception '0054: a child was added under a stepped leaf (%)', msg;
    end if;

    -- Zones: leaf only, on the leaf's drawing only.
    insert into gt_drawings (package_id, seq, name) values (pk, 1, 'D1') returning id into d1;
    insert into gt_drawings (package_id, seq, name) values (pk, 2, 'D2') returning id into d2;
    msg := null;
    begin
      insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h)
      values (pk, d1, i3, 'Z0', 0, 0, 0.1, 0.1);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Chỉ gán zone cho hạng mục lá' then
      raise exception '0054: a zone was assigned to a non-leaf item (%)', msg;
    end if;
    insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h, area_m2)
    values (pk, d1, i4, 'Z1', 0, 0, 0.5, 0.5, 12.5) returning id into z1;
    update gt_items set drawing_id = d1 where id = i4;
    msg := null;
    begin
      insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h)
      values (pk, d2, i4, 'Z2', 0, 0, 0.1, 0.1);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Hạng mục «I4» đã gắn với bản vẽ khác' then
      raise exception '0054: a zone was assigned to an item of another drawing (%)', msg;
    end if;
    msg := null;
    begin
      update gt_items set drawing_id = d2 where id = i4;
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Hạng mục đã có zone trên bản vẽ khác, gỡ zone trước khi đổi bản vẽ' then
      raise exception '0054: an item with zones moved to another drawing (%)', msg;
    end if;
    msg := null;
    begin
      insert into gt_zones (package_id, drawing_id, item_id, code, x, y, w, h)
      values (pk, d1, null, 'Z3', 0.95, 0, 0.1, 0.1);
    exception when check_violation then msg := 'check';
    end;
    if msg is distinct from 'check' then
      raise exception '0054: a zone outside the drawing was accepted';
    end if;

    -- A zone's step is a step of its item.
    msg := null;
    begin
      insert into gt_zone_states (zone_id, package_id, step_id, work_date) values (z1, pk, sa, today);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Bước không thuộc hạng mục của zone' then
      raise exception '0054: a zone took a step of another item (%)', msg;
    end if;
    insert into gt_zone_states (zone_id, package_id, step_id, work_date) values (z1, pk, s4, today);

    -- A delete is audited with the old row.
    delete from gt_steps where id = sa;
    if not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_steps' and row_id = sa::text and op = 'DELETE' and package_id = pk
        and new_row is null and old_row ->> 'name' = 'Lớp 1'
    ) then
      raise exception '0054: deleting a step wrote no audit row';
    end if;

    -- Reads, as each probe, under RLS.
    all_pkgs := array(select p.id from gt_packages p order by p.id);
    select (select count(*) from gt_items where package_id = pk) + (select count(*) from gt_steps where package_id = pk)
         + (select count(*) from gt_drawings where package_id = pk) + (select count(*) from gt_zones where package_id = pk)
         + (select count(*) from gt_zone_states where package_id = pk)
      into n_child;
    for i in 1 .. 9 loop
      perform set_config('request.jwt.claims',
                         json_build_object('sub', ids[i], 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', ids[i]::text, true);
      perform set_config('role', 'authenticated', true);
      got_pkgs := array(select g from gt_my_packages() g order by 1);
      g_read := gt_can_read(pk);
      g_writer := gt_is_progress_writer(pk);
      select count(*) into g_pk from gt_packages where id = pk;
      select count(*) into g_view from gt_packages_v
      where id = pk and project_code = '__0054_probe_' || suffix and contractor_name = '0054 probe C1 ' || suffix;
      select (select count(*) from gt_items where package_id = pk) + (select count(*) from gt_steps where package_id = pk)
           + (select count(*) from gt_drawings where package_id = pk) + (select count(*) from gt_zones where package_id = pk)
           + (select count(*) from gt_zone_states where package_id = pk)
        into g_child;
      select count(*) into g_contr from gt_contractors where id in (c1, c2);
      select count(*) into g_cacc from gt_contractor_accounts where user_id in (u1, u2, u3, u4);
      select count(*) into g_pacc from gt_package_accounts where package_id = pk;
      select count(*) into g_pother from gt_package_accounts where package_id = pk and user_id <> ids[i];
      select count(*) into g_audit from gt_audit_log where package_id = pk;
      if ids[i] = u1 then
        select (select count(*) from projects) + (select count(*) from decks) + (select count(*) from employees)
          into g_iso;
      end if;
      perform set_config('role', me::text, true);

      want := case e_pkgs[i] when 'all' then all_pkgs when 'K' then array[pk] else '{}'::uuid[] end;
      if got_pkgs is distinct from want then
        raise exception '0054: gt_my_packages() for the % probe is % (expected %)', roles[i] || i, got_pkgs, e_pkgs[i];
      end if;
      if g_read is distinct from (e_pkgs[i] <> 'none') or g_pk <> (case when e_pkgs[i] = 'none' then 0 else 1 end)
         or g_view <> g_pk or g_child <> (case when e_pkgs[i] = 'none' then 0 else n_child end) then
        raise exception '0054: the % probe reads the package wrongly (can_read %, packages %, view %, children % of %)',
          roles[i] || i, g_read, g_pk, g_view, g_child, n_child;
      end if;
      if g_writer is distinct from e_writer[i] then
        raise exception '0054: gt_is_progress_writer() is % for the % probe', g_writer, roles[i] || i;
      end if;
      if g_contr <> e_contr[i] or g_cacc <> e_cacc[i] or g_pacc <> e_pacc[i]
         or (i <> 1 and g_pother <> 0) then
        raise exception '0054: the % probe reads % contractors, % contractor accounts, % package accounts',
          roles[i] || i, g_contr, g_cacc, g_pacc;
      end if;
      if (g_audit > 0) is distinct from (i = 1) then
        raise exception '0054: the % probe reads % audit rows', roles[i] || i, g_audit;
      end if;
    end loop;
    -- R-ISO: the contractor reads no project, deck or employee.
    if g_iso <> 0 then
      raise exception '0054: contractor U1 reads % projects / decks / employees', g_iso;
    end if;

    -- AM-6: storage read policy, on three objects: a file of K, a file of
    -- K2 (C2's package on a project the gs is not a member of), and a file
    -- of a package that no longer exists (the admin still reads it, so can
    -- remove it). Rows are inserted as the admin (goithau_admin_insert); if
    -- this database does not let the migration role write storage.objects,
    -- the probe is skipped with a notice rather than failing the migration.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    insert into projects (name, code) values ('0054 probe 2', '__0054_probe2_' || suffix) returning id into prj2;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj2, c2, '__0054_K2_' || suffix, '0054 probe K2', today, today)
    returning id into pk2;
    p_k := pk::text || '/' || gen_random_uuid()::text || '.png';
    p_k2 := pk2::text || '/' || gen_random_uuid()::text || '.png';
    p_gone := gen_random_uuid()::text || '/' || gen_random_uuid()::text || '.png';
    begin
      insert into storage.objects (bucket_id, name) values ('goithau', p_k), ('goithau', p_k2), ('goithau', p_gone);
      storage_ok := true;
    exception when others then
      raise notice '0054: storage policy probe skipped, storage.objects not writable here (% %)', sqlstate, sqlerrm;
    end;
    if storage_ok then
      for i in 1 .. 9 loop
        perform set_config('request.jwt.claims',
                           json_build_object('sub', ids[i], 'role', 'authenticated')::text, true);
        perform set_config('request.jwt.claim.sub', ids[i]::text, true);
        perform set_config('role', 'authenticated', true);
        select string_agg(case when exists (
                            select 1 from storage.objects o where o.bucket_id = 'goithau' and o.name = x.n)
                          then '1' else '0' end, '' order by x.o)
          into g_store
        from unnest(array[p_k, p_k2, p_gone]) with ordinality as x(n, o);
        perform set_config('role', me::text, true);
        if g_store is distinct from e_store[i] then
          raise exception '0054: the % probe reads goithau files % (expected %)', roles[i] || i, g_store, e_store[i];
        end if;
      end loop;
    end if;

    -- AM-4: a locked contractor with a live token reads and writes nothing.
    update profiles set active = false where id = u1;
    perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', u1::text, true);
    perform set_config('role', 'authenticated', true);
    select count(*) into n from gt_my_packages();
    g_read := gt_can_read(pk);
    g_writer := gt_is_progress_writer(pk);
    select (select count(*) from gt_packages where id = pk) + (select count(*) from gt_packages_v where id = pk)
         + (select count(*) from gt_items where package_id = pk) + (select count(*) from gt_zones where package_id = pk)
         + (select count(*) from gt_drawings where package_id = pk) + (select count(*) from gt_steps where package_id = pk)
         + (select count(*) from gt_contractors where id in (c1, c2))
         + (select count(*) from gt_contractor_accounts where user_id = u1)
         + (select count(*) from gt_package_accounts where user_id = u1)
         + (select count(*) from storage.objects o where o.bucket_id = 'goithau' and o.name = p_k)
      into g_child;
    perform set_config('role', me::text, true);
    if n <> 0 or g_read or g_writer or g_child <> 0 then
      raise exception '0054: a locked contractor still reads (% packages, % rows) or writes the package', n, g_child;
    end if;

    raise exception using errcode = 'GTPRB', message = '0054 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0054: the probe caller outlived its rollback';
  end if;
end $$;
