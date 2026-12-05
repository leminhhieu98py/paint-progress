-- 0045: Vật tư -- schema (spec 2026-12-05-vattu §3, §18, §21; contract §2).
--
-- The materials module beside the paint tracker and Piping: catalogue,
-- warehouses, project budgets, purchase requests (PDX) and their deliveries,
-- put-away into stock, issues to projects, CCDC/MMTB assets and their
-- returns, and an audit trail of every write. This file creates the tables,
-- views, predicates, internal helpers, triggers, RLS, the storage bucket
-- `vattu` and the seeds. The functions the client writes through are NOT
-- here: 0046 (master data), 0047 (flows), 0048 (history imports).
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0049 -> app.
-- 0045 needs `is_storekeeper()` (0043) and projects.manager / start_date /
-- end_date / active (0044).
--
-- ---------------------------------------------------------------------------
-- Who may do what (§1, §21 B4), and where it is enforced
-- ---------------------------------------------------------------------------
--   * Reading: every vt_ table has exactly one policy. Seventeen carry
--     `<table>_read` (select, vt_can_read()): an ACTIVE profile with role
--     admin, storekeeper, gs or viewer reads all Vật tư data, every project.
--     vt_settings is among them.
--   * Admin only (B4): vt_audit_log, vt_import_log and vt_alert_recipients
--     carry `<table>_admin_read` (select, is_admin()) instead.
--   * Writing: no INSERT / UPDATE / DELETE policy anywhere, and INSERT /
--     UPDATE / DELETE / TRUNCATE revoked from authenticated on every vt_
--     table. Every write goes through a security definer function (0046-0048)
--     that checks `is_admin()` or `vt_is_writer()` (admin or storekeeper)
--     itself and raises 42501 otherwise. No row is ever deleted (§3, §15):
--     rows are deactivated, cancelled, closed or removed_at-stamped.
--   * anon holds nothing on any vt_ table, view or function.
--   * Projects: views and screens read them through the definer
--     `vt_projects()` gated by vt_can_read() (C16), never `projects`
--     directly, so projects_member_read / my_projects() stay untouched and a
--     storekeeper (who has no membership) still reads every project's code.
--     People pickers read `vt_people()` the same way (B2/B3).
--   * Storage bucket `vattu` (B43): private; read vt_can_read(); write the
--     admin under materials/, admin or storekeeper under repairs/; no delete.
--
-- ---------------------------------------------------------------------------
-- Rules that live in the table, whoever writes
-- ---------------------------------------------------------------------------
--   * quantities numeric(14,2), money numeric(16,2), signs per movement kind;
--   * codes unique on lower(btrim()) (B13), request numbers on a normalised
--     key (B15), batch numbers per material case-insensitively;
--   * a location belongs to its row's warehouse and a batch to its row's
--     material (composite foreign keys, CR-5), and a location never stands
--     without a warehouse nor a batch without a material;
--   * people are `<role>_employee_id` or `<role>_profile_id`, never both,
--     with a `<role>_name` snapshot (CR-4);
--   * assets are never in the quantity ledger (B7, CR-2): an asset in stock or
--     in repair has a warehouse, an issued or disposed one has none;
--     an issued one may carry return_due_on, "Hạn trả" (R-MMTBDUE).
-- Dates in the future, dates before the opening date and stock that would go
-- negative are refused by the writing functions (vt_check_day,
-- vt_assert_no_negative below), which hold the per-material advisory lock
-- (vt_lock_materials) while they check (B22).
--
-- ---------------------------------------------------------------------------
-- Stamps and audit (§18, CR-15)
-- ---------------------------------------------------------------------------
-- `created_by/_name/_at` on insert and `updated_by/_name/_at` on a real data
-- change, by one BEFORE trigger (`vt_stamp`) on every vt_ table but the audit
-- log. The name is a snapshot of profiles.full_name, so a gs or viewer -- who
-- cannot read other profiles -- still sees who did what. Stamps are only ever
-- SET, never copied back from OLD: a profile deleted later reaches these rows
-- as an ON DELETE SET NULL update (0038's reason). Every actor column is a
-- NAMED foreign key onto profiles, on delete set null.
--
-- One AFTER trigger (`vt_audit`) writes old/new JSON of every insert and
-- every real update into vt_audit_log, on every vt_ table except the four log
-- tables (vt_audit_log, vt_import_log, vt_budget_history, vt_asset_events).
-- `projects_vt_audit` does the same for a projects UPDATE that changes one of
-- the four Vật tư columns (B46); project inserts are not audited. The log is
-- append-only by system: the admin reads it, nothing a client holds writes it.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed app
-- ---------------------------------------------------------------------------
--   * projects gets one AFTER UPDATE trigger (projects_vt_audit). It fires
--     only when manager / start_date / end_date / active change, which the
--     2.2.x app never writes.
--   * Every vt_ foreign key onto projects is ON DELETE RESTRICT (history):
--     once a project has Vật tư rows it cannot be deleted (23503; the
--     Projects screen says so, T02).
--   * Every vt_ foreign key onto employees is ON DELETE SET NULL (ruling
--     R-EMPFK): the `<role>_name` snapshot keeps the person, and the
--     admin-users employee -> account conversion, which deletes the
--     employee row, keeps working for people named on an issue, return or
--     asset.
--   * storage gets the bucket `vattu` and five policies on storage.objects,
--     all scoped to bucket_id = 'vattu'; the `drawings` policies are
--     untouched.
-- Otherwise purely additive: no existing table, column, policy or function
-- changes. Safe to apply ahead of the app; the reverse order is not.

-- ---------------------------------------------------------------------------
-- 1. Predicates
-- ---------------------------------------------------------------------------
-- Same shape as is_viewer() (0034): an ACTIVE profile, so a locked account
-- reads nothing.
create or replace function vt_can_read()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and active and role in ('admin', 'storekeeper', 'gs', 'viewer')
  );
$$;

create or replace function vt_is_admin()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select is_admin();
$$;

-- Admin or storekeeper (Thủ kho): who records stock movements.
create or replace function vt_is_writer()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select is_admin() or is_storekeeper();
$$;

-- "Today" in Vietnam, the calendar piping_vn_today() and the client use.
create or replace function vt_today()
returns date
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select (now() at time zone 'Asia/Ho_Chi_Minh')::date;
$$;

-- CCDC and MMTB are counted as assets, one row per item (Q4, B7).
create or replace function vt_is_asset_group(p_grp text)
returns boolean
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select p_grp in ('CCDC', 'MMTB');
$$;

-- Functions are executable by PUBLIC unless told otherwise (0022, 0028).
revoke all on function vt_can_read() from public, anon;
grant execute on function vt_can_read() to authenticated;
revoke all on function vt_is_admin() from public, anon;
grant execute on function vt_is_admin() to authenticated;
revoke all on function vt_is_writer() from public, anon;
grant execute on function vt_is_writer() to authenticated;
revoke all on function vt_today() from public, anon;
grant execute on function vt_today() to authenticated;
revoke all on function vt_is_asset_group(text) from public, anon;
grant execute on function vt_is_asset_group(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------
-- Stamps: created_by, created_by_name, created_at, updated_by,
-- updated_by_name, updated_at (the three log tables with an actor carry the
-- created_* trio only). Filled by vt_stamp (section 4), never by the client.

-- Singleton (id = 1): module settings (§16, CR-1, B29).
create table vt_settings (
  id                 smallint primary key default 1,
  default_lead_days  int not null default 50,
  batch_warn_days    int not null default 100,
  shortage_warn_days int not null default 30,
  ycxk_warn_days     int not null default 30,
  digest_enabled     boolean not null default false,
  -- Go-live date: opening stock is dated this day; no movement before it.
  opening_date       date,
  history_note       text,
  created_by         uuid,
  created_by_name    text,
  created_at         timestamptz not null default now(),
  updated_by         uuid,
  updated_by_name    text,
  updated_at         timestamptz not null default now(),
  constraint vt_settings_id_check check (id = 1),
  constraint vt_settings_default_lead_days_check check (default_lead_days between 1 and 365),
  constraint vt_settings_batch_warn_days_check check (batch_warn_days between 1 and 3650),
  constraint vt_settings_shortage_warn_days_check check (shortage_warn_days between 0 and 365),
  constraint vt_settings_ycxk_warn_days_check check (ycxk_warn_days between 0 and 365),
  constraint vt_settings_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_settings_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);

-- Daily digest recipients (B4: admin-only). Deactivated, never deleted.
create table vt_alert_recipients (
  id              uuid primary key default gen_random_uuid(),
  email           text not null,
  active          boolean not null default true,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_alert_recipients_email_check check (email = btrim(email) and email <> ''),
  constraint vt_alert_recipients_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_alert_recipients_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_alert_recipients_email_key on vt_alert_recipients (lower(email));

create table vt_warehouses (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  active          boolean not null default true,
  sort            int not null default 0,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_warehouses_name_check check (btrim(name) <> ''),
  constraint vt_warehouses_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_warehouses_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_warehouses_name_key on vt_warehouses (lower(btrim(name)));

-- A warehouse may have no locations (CR-5).
create table vt_locations (
  id              uuid primary key default gen_random_uuid(),
  warehouse_id    uuid not null references vt_warehouses on delete restrict,
  name            text not null,
  active          boolean not null default true,
  sort            int not null default 0,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_locations_name_check check (btrim(name) <> ''),
  -- Target of the composite foreign keys below: a stock row, asset, issue
  -- line or return names a location OF its own warehouse.
  constraint vt_locations_warehouse_id_id_key unique (warehouse_id, id),
  constraint vt_locations_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_locations_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_locations_name_key on vt_locations (warehouse_id, lower(btrim(name)));

-- Vị trí sử dụng (where an issue is used), an admin list.
create table vt_usage_locations (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  active          boolean not null default true,
  sort            int not null default 0,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_usage_locations_name_check check (btrim(name) <> ''),
  constraint vt_usage_locations_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_usage_locations_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_usage_locations_name_key on vt_usage_locations (lower(btrim(name)));

-- Danh mục (§6). grp shown as VTTH / CCDC / MMTB / BHLĐ / VTTH Sơn / Hạt mài.
create table vt_materials (
  id              uuid primary key default gen_random_uuid(),
  code            text not null,
  name            text not null,
  grp             text not null,
  unit            text not null,
  spec            text,
  image_path      text,
  unit_price      numeric(16,2),
  warn_threshold  numeric(14,2),
  batch_tracked   boolean not null default false,
  active          boolean not null default true,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_materials_code_check check (code = btrim(code) and code <> ''),
  constraint vt_materials_name_check check (btrim(name) <> ''),
  constraint vt_materials_grp_check
    check (grp in ('VTTH', 'CCDC', 'MMTB', 'BHLD', 'VTTH_SON', 'HAT_MAI')),
  constraint vt_materials_unit_check check (unit = btrim(unit) and unit <> ''),
  constraint vt_materials_unit_price_check check (unit_price >= 0),
  constraint vt_materials_warn_threshold_check check (warn_threshold >= 0),
  -- Assets are counted per item, never per batch.
  constraint vt_materials_batch_group_check check (not (batch_tracked and grp in ('CCDC', 'MMTB'))),
  constraint vt_materials_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_materials_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_materials_code_key on vt_materials (lower(btrim(code)));

-- Budget (§8). A removed line keeps its row with removed_at set (C12).
create table vt_budget_lines (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references projects on delete restrict,
  material_id     uuid not null references vt_materials on delete restrict,
  qty             numeric(14,2) not null,
  note            text,
  removed_at      timestamptz,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_budget_lines_qty_check check (qty >= 0),
  constraint vt_budget_lines_project_id_material_id_key unique (project_id, material_id),
  constraint vt_budget_lines_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_budget_lines_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index vt_budget_lines_material_id_idx on vt_budget_lines (material_id);

-- One row per confirmed import. Append-only by system, admin-only read (B4).
create table vt_import_log (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null,
  file_name       text not null default '',
  row_count       int not null,
  summary         jsonb not null default '{}'::jsonb,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  constraint vt_import_log_kind_check
    check (kind in ('catalogue', 'projects', 'budget', 'request_doc', 'request_history',
                    'issue_history', 'asset_history', 'opening_stock')),
  constraint vt_import_log_row_count_check check (row_count >= 0),
  constraint vt_import_log_summary_check check (jsonb_typeof(summary) = 'object'),
  constraint vt_import_log_created_by_fkey
    foreign key (created_by) references profiles on delete set null
);
create index vt_import_log_created_at_idx on vt_import_log (created_at desc);

-- Every budget quantity change. old_qty null = the line did not exist;
-- new_qty null = the line was removed.
create table vt_budget_history (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references projects on delete restrict,
  material_id     uuid not null references vt_materials on delete restrict,
  old_qty         numeric(14,2),
  new_qty         numeric(14,2),
  source          text not null,
  import_id       uuid references vt_import_log on delete restrict,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  constraint vt_budget_history_source_check check (source in ('import_plan', 'import_update', 'edit')),
  constraint vt_budget_history_created_by_fkey
    foreign key (created_by) references profiles on delete set null
);
create index vt_budget_history_project_material_idx
  on vt_budget_history (project_id, material_id, created_at);

-- Đề xuất mua (PDX, §9). number_key: trimmed, inner spaces collapsed,
-- case-folded, what an upload matches a number on (B15).
create table vt_requests (
  id              uuid primary key default gen_random_uuid(),
  number          text not null,
  number_key      text generated always as (lower(regexp_replace(btrim(number), '\s+', ' ', 'g'))) stored,
  project_id      uuid not null references projects on delete restrict,
  request_date    date not null,
  approver_name   text,
  note            text,
  source_file     text,
  historical      boolean not null default false,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_requests_number_check check (number = btrim(number) and number <> ''),
  constraint vt_requests_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_requests_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_requests_number_key on vt_requests (number_key);
create index vt_requests_project_id_idx on vt_requests (project_id);

-- historical per line (CR-6): a re-upload clears it on new lines only (B32).
create table vt_request_lines (
  id              uuid primary key default gen_random_uuid(),
  request_id      uuid not null references vt_requests on delete restrict,
  material_id     uuid not null references vt_materials on delete restrict,
  seq             int not null,
  qty             numeric(14,2) not null,
  qty_on_hand     numeric(14,2),
  need_by         date,
  purchase_status text not null default 'requested',
  closed          boolean not null default false,
  closed_at       timestamptz,
  cancelled       boolean not null default false,
  ycxk_no         text,
  note            text,
  historical      boolean not null default false,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_request_lines_seq_check check (seq >= 1),
  constraint vt_request_lines_qty_check check (qty > 0),
  constraint vt_request_lines_qty_on_hand_check check (qty_on_hand >= 0),
  constraint vt_request_lines_purchase_status_check
    check (purchase_status in ('requested', 'buying', 'shipping')),
  constraint vt_request_lines_need_by_check check (historical or need_by is not null),
  constraint vt_request_lines_request_id_material_id_key unique (request_id, material_id),
  constraint vt_request_lines_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_request_lines_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index vt_request_lines_material_id_idx on vt_request_lines (material_id);

-- Nhận hàng, step 1 (§9). warehouse_id = Kho nhận (C4), or the history
-- file's "Vị trí lưu trữ" on a historical row (CR-3). An edit cancels the row
-- and points replaced_by at the new one (CR-12).
create table vt_deliveries (
  id              uuid primary key default gen_random_uuid(),
  line_id         uuid not null references vt_request_lines on delete restrict,
  delivered_on    date not null,
  qty             numeric(14,2) not null,
  warehouse_id    uuid references vt_warehouses on delete restrict,
  note            text,
  historical      boolean not null default false,
  cancelled       boolean not null default false,
  cancelled_at    timestamptz,
  replaced_by     uuid references vt_deliveries on delete restrict,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_deliveries_qty_check check (qty > 0),
  constraint vt_deliveries_warehouse_check check (historical or warehouse_id is not null),
  constraint vt_deliveries_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_deliveries_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index vt_deliveries_line_id_idx on vt_deliveries (line_id);

-- Batches of batch-tracked materials (§10). Dates are fixed per batch (B16).
create table vt_batches (
  id              uuid primary key default gen_random_uuid(),
  material_id     uuid not null references vt_materials on delete restrict,
  batch_no        text not null,
  mfg_date        date,
  expiry_date     date not null,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_batches_batch_no_check check (batch_no = btrim(batch_no) and batch_no <> ''),
  constraint vt_batches_dates_check check (mfg_date is null or mfg_date <= expiry_date),
  -- Target of the composite foreign keys below: a stock row or issue line
  -- names a batch OF its own material.
  constraint vt_batches_material_id_id_key unique (material_id, id),
  constraint vt_batches_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_batches_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_batches_no_key on vt_batches (material_id, lower(batch_no));

-- CCDC/MMTB items, one row per Mã quản lý (Q4, §12). Never in vt_movements
-- (B7); an asset move is an update here plus a vt_asset_events row.
-- material_id is null for legacy items without a code (B8). A mistaken
-- registration is deactivated, never deleted (CR-11).
create table vt_assets (
  id                 uuid primary key default gen_random_uuid(),
  mgmt_code          text not null,
  material_id        uuid references vt_materials on delete restrict,
  name               text not null,
  full_name          text,
  model              text,
  maker              text,
  unit               text,
  team               text,
  dept               text,
  remark             text,
  status             text not null default 'in_stock',
  warehouse_id       uuid references vt_warehouses on delete restrict,
  location_id        uuid,
  holder_employee_id uuid references employees on delete set null,
  holder_profile_id  uuid,
  holder_name        text,
  -- Hạn trả (R-MMTBDUE): when an issued asset is due back; from the DIM_MMTB
  -- import (Ngày trả after today) or optionally set on issue.
  return_due_on      date,
  project_id         uuid references projects on delete restrict,
  delivery_id        uuid references vt_deliveries on delete restrict,
  active             boolean not null default true,
  created_by         uuid,
  created_by_name    text,
  created_at         timestamptz not null default now(),
  updated_by         uuid,
  updated_by_name    text,
  updated_at         timestamptz not null default now(),
  constraint vt_assets_mgmt_code_check check (mgmt_code = btrim(mgmt_code) and mgmt_code <> ''),
  constraint vt_assets_status_check check (status in ('in_stock', 'issued', 'repair', 'disposed')),
  constraint vt_assets_warehouse_check check ((status in ('in_stock', 'repair')) = (warehouse_id is not null)),
  constraint vt_assets_location_check check (location_id is null or warehouse_id is not null),
  constraint vt_assets_holder_check check (num_nonnulls(holder_employee_id, holder_profile_id) <= 1),
  constraint vt_assets_location_fkey
    foreign key (warehouse_id, location_id) references vt_locations (warehouse_id, id) on delete restrict,
  constraint vt_assets_holder_profile_id_fkey
    foreign key (holder_profile_id) references profiles on delete set null,
  constraint vt_assets_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_assets_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create unique index vt_assets_code_key on vt_assets (lower(mgmt_code));
create index vt_assets_material_id_idx on vt_assets (material_id);
create index vt_assets_status_idx on vt_assets (status);
create index vt_assets_delivery_id_idx on vt_assets (delivery_id);

-- Cấp phát header (§11). Each person: employee or account, never both, with
-- a name snapshot whenever one is set (CR-4).
create table vt_issues (
  id                    uuid primary key default gen_random_uuid(),
  project_id            uuid not null references projects on delete restrict,
  issued_on             date not null,
  requester_employee_id uuid references employees on delete set null,
  issuer_employee_id    uuid references employees on delete set null,
  receiver_employee_id  uuid references employees on delete set null,
  requester_profile_id  uuid,
  issuer_profile_id     uuid,
  receiver_profile_id   uuid,
  requester_name        text,
  issuer_name           text,
  receiver_name         text,
  usage_location_id     uuid references vt_usage_locations on delete restrict,
  usage_location_name   text,
  note                  text,
  historical            boolean not null default false,
  cancelled             boolean not null default false,
  cancel_reason         text,
  cancelled_at          timestamptz,
  edited_at             timestamptz,
  edited_by             uuid,
  edited_by_name        text,
  created_by            uuid,
  created_by_name       text,
  created_at            timestamptz not null default now(),
  updated_by            uuid,
  updated_by_name       text,
  updated_at            timestamptz not null default now(),
  constraint vt_issues_requester_check check (
    num_nonnulls(requester_employee_id, requester_profile_id) <= 1
    and (requester_name is not null or num_nonnulls(requester_employee_id, requester_profile_id) = 0)),
  constraint vt_issues_issuer_check check (
    num_nonnulls(issuer_employee_id, issuer_profile_id) <= 1
    and (issuer_name is not null or num_nonnulls(issuer_employee_id, issuer_profile_id) = 0)),
  constraint vt_issues_receiver_check check (
    num_nonnulls(receiver_employee_id, receiver_profile_id) <= 1
    and (receiver_name is not null or num_nonnulls(receiver_employee_id, receiver_profile_id) = 0)),
  constraint vt_issues_requester_profile_id_fkey
    foreign key (requester_profile_id) references profiles on delete set null,
  constraint vt_issues_issuer_profile_id_fkey
    foreign key (issuer_profile_id) references profiles on delete set null,
  constraint vt_issues_receiver_profile_id_fkey
    foreign key (receiver_profile_id) references profiles on delete set null,
  constraint vt_issues_edited_by_fkey
    foreign key (edited_by) references profiles on delete set null,
  constraint vt_issues_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_issues_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index vt_issues_project_issued_on_idx on vt_issues (project_id, issued_on);

-- Cấp phát lines. One line per asset for CCDC/MMTB (qty 1). stock_before /
-- stock_after = workshop good stock of the material at write time; a
-- historical line may lack them and the warehouse (B10). An edit cancels the
-- line and points replaced_by at the new one (C12).
create table vt_issue_lines (
  id                uuid primary key default gen_random_uuid(),
  issue_id          uuid not null references vt_issues on delete restrict,
  seq               int not null,
  material_id       uuid,
  qty               numeric(14,2) not null,
  warehouse_id      uuid references vt_warehouses on delete restrict,
  location_id       uuid,
  batch_id          uuid,
  asset_id          uuid references vt_assets on delete restrict,
  stock_before      numeric(14,2),
  stock_after       numeric(14,2),
  expired_confirmed boolean not null default false,
  outside_budget    boolean not null default false,
  historical        boolean not null default false,
  cancelled         boolean not null default false,
  cancelled_at      timestamptz,
  replaced_by       uuid references vt_issue_lines on delete restrict,
  created_by        uuid,
  created_by_name   text,
  created_at        timestamptz not null default now(),
  updated_by        uuid,
  updated_by_name   text,
  updated_at        timestamptz not null default now(),
  constraint vt_issue_lines_qty_check check (qty > 0),
  constraint vt_issue_lines_item_check check (material_id is not null or asset_id is not null),
  constraint vt_issue_lines_asset_qty_check check (asset_id is null or qty = 1),
  constraint vt_issue_lines_stock_check check (
    historical or (warehouse_id is not null and stock_before is not null and stock_after is not null)),
  constraint vt_issue_lines_location_check check (location_id is null or warehouse_id is not null),
  constraint vt_issue_lines_batch_check check (batch_id is null or material_id is not null),
  constraint vt_issue_lines_material_fkey
    foreign key (material_id) references vt_materials on delete restrict,
  constraint vt_issue_lines_location_fkey
    foreign key (warehouse_id, location_id) references vt_locations (warehouse_id, id) on delete restrict,
  constraint vt_issue_lines_batch_fkey
    foreign key (material_id, batch_id) references vt_batches (material_id, id) on delete restrict,
  constraint vt_issue_lines_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_issue_lines_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index vt_issue_lines_issue_seq_idx on vt_issue_lines (issue_id, seq);
create index vt_issue_lines_material_id_idx on vt_issue_lines (material_id);
create index vt_issue_lines_asset_id_idx on vt_issue_lines (asset_id);

-- The quantity stock ledger (CR-2): signed quantities, no assets. Stock of a
-- (material, warehouse, location, batch) row = Σ qty of its non-cancelled
-- movements. A transfer is a transfer_out / transfer_in pair sharing pair_id.
create table vt_movements (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null,
  material_id     uuid not null,
  warehouse_id    uuid not null references vt_warehouses on delete restrict,
  location_id     uuid,
  batch_id        uuid,
  qty             numeric(14,2) not null,
  occurred_on     date not null,
  project_id      uuid references projects on delete restrict,
  delivery_id     uuid references vt_deliveries on delete restrict,
  issue_line_id   uuid references vt_issue_lines on delete restrict,
  pair_id         uuid,
  reason          text,
  cancelled       boolean not null default false,
  cancelled_at    timestamptz,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_by_name text,
  updated_at      timestamptz not null default now(),
  constraint vt_movements_kind_check
    check (kind in ('opening', 'putaway', 'other_in', 'issue', 'adjust', 'transfer_out', 'transfer_in')),
  constraint vt_movements_qty_check check (qty <> 0),
  constraint vt_movements_sign_check check (
    case when kind in ('opening', 'putaway', 'other_in', 'transfer_in') then qty > 0
         when kind in ('issue', 'transfer_out') then qty < 0
         else true end),
  constraint vt_movements_putaway_check check (kind <> 'putaway' or delivery_id is not null),
  constraint vt_movements_issue_check check (kind <> 'issue' or issue_line_id is not null),
  -- Nhập khác always says why.
  constraint vt_movements_reason_check check (kind <> 'other_in' or btrim(coalesce(reason, '')) <> ''),
  constraint vt_movements_pair_check
    check (kind not in ('transfer_out', 'transfer_in') or pair_id is not null),
  constraint vt_movements_material_fkey
    foreign key (material_id) references vt_materials on delete restrict,
  constraint vt_movements_location_fkey
    foreign key (warehouse_id, location_id) references vt_locations (warehouse_id, id) on delete restrict,
  constraint vt_movements_batch_fkey
    foreign key (material_id, batch_id) references vt_batches (material_id, id) on delete restrict,
  constraint vt_movements_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_movements_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index vt_movements_material_id_idx on vt_movements (material_id);
create index vt_movements_batch_id_idx on vt_movements (batch_id);
create index vt_movements_delivery_id_idx on vt_movements (delivery_id);
create index vt_movements_issue_line_id_idx on vt_movements (issue_line_id);
create index vt_movements_occurred_on_idx on vt_movements (occurred_on);

-- Hoàn trả (§12, CCDC/MMTB only). A disposed return goes to no warehouse; a
-- damaged one carries its note and repair slip.
create table vt_returns (
  id                   uuid primary key default gen_random_uuid(),
  asset_id             uuid not null references vt_assets on delete restrict,
  issue_line_id        uuid references vt_issue_lines on delete restrict,
  project_id           uuid references projects on delete restrict,
  returned_on          date not null,
  returner_employee_id uuid references employees on delete set null,
  returner_profile_id  uuid,
  returner_name        text,
  receiver_employee_id uuid references employees on delete set null,
  receiver_profile_id  uuid,
  receiver_name        text,
  condition            text not null,
  warehouse_id         uuid references vt_warehouses on delete restrict,
  location_id          uuid,
  damage_note          text,
  repair_slip_no       text,
  repair_file_path     text,
  historical           boolean not null default false,
  cancelled            boolean not null default false,
  cancelled_at         timestamptz,
  created_by           uuid,
  created_by_name      text,
  created_at           timestamptz not null default now(),
  updated_by           uuid,
  updated_by_name      text,
  updated_at           timestamptz not null default now(),
  constraint vt_returns_condition_check
    check (condition in ('new', 'used', 'good', 'damaged', 'disposed')),
  constraint vt_returns_warehouse_check check (condition = 'disposed' or warehouse_id is not null),
  constraint vt_returns_location_check check (location_id is null or warehouse_id is not null),
  constraint vt_returns_damage_check check (
    condition <> 'damaged'
    or (btrim(coalesce(damage_note, '')) <> '' and btrim(coalesce(repair_slip_no, '')) <> '')),
  constraint vt_returns_returner_check check (
    num_nonnulls(returner_employee_id, returner_profile_id) <= 1
    and (returner_name is not null or num_nonnulls(returner_employee_id, returner_profile_id) = 0)),
  constraint vt_returns_receiver_check check (
    num_nonnulls(receiver_employee_id, receiver_profile_id) <= 1
    and (receiver_name is not null or num_nonnulls(receiver_employee_id, receiver_profile_id) = 0)),
  constraint vt_returns_location_fkey
    foreign key (warehouse_id, location_id) references vt_locations (warehouse_id, id) on delete restrict,
  constraint vt_returns_returner_profile_id_fkey
    foreign key (returner_profile_id) references profiles on delete set null,
  constraint vt_returns_receiver_profile_id_fkey
    foreign key (receiver_profile_id) references profiles on delete set null,
  constraint vt_returns_created_by_fkey
    foreign key (created_by) references profiles on delete set null,
  constraint vt_returns_updated_by_fkey
    foreign key (updated_by) references profiles on delete set null
);
create index vt_returns_asset_id_idx on vt_returns (asset_id);
create index vt_returns_project_id_idx on vt_returns (project_id);

-- An asset's life, one row per event (§12, CR-11). The only cascade in the
-- module: events are a pure child of their asset (and assets are never
-- deleted anyway).
create table vt_asset_events (
  id                uuid primary key default gen_random_uuid(),
  asset_id          uuid not null references vt_assets on delete cascade,
  kind              text not null,
  event_on          date not null,
  project_id        uuid references projects on delete restrict,
  person_name       text,
  warehouse_id      uuid references vt_warehouses on delete restrict,
  location_id       uuid,
  ref_issue_line_id uuid references vt_issue_lines on delete restrict,
  ref_return_id     uuid references vt_returns on delete restrict,
  note              text,
  historical        boolean not null default false,
  created_by        uuid,
  created_by_name   text,
  created_at        timestamptz not null default now(),
  constraint vt_asset_events_kind_check
    check (kind in ('register', 'issue', 'return', 'repair_done', 'dispose', 'transfer', 'edit',
                    'issue_cancel', 'return_cancel', 'deactivate')),
  constraint vt_asset_events_location_check check (location_id is null or warehouse_id is not null),
  constraint vt_asset_events_location_fkey
    foreign key (warehouse_id, location_id) references vt_locations (warehouse_id, id) on delete restrict,
  constraint vt_asset_events_created_by_fkey
    foreign key (created_by) references profiles on delete set null
);
create index vt_asset_events_asset_created_at_idx on vt_asset_events (asset_id, created_at);

-- Old/new JSON of every write (§18). Written only by the audit triggers;
-- admin-only read (B4). row_id is text: vt_settings' key is a smallint.
create table vt_audit_log (
  id         uuid primary key default gen_random_uuid(),
  table_name text not null,
  row_id     text not null,
  op         text not null,
  old_row    jsonb,
  new_row    jsonb,
  actor_id   uuid,
  actor_name text,
  at         timestamptz not null default now(),
  constraint vt_audit_log_op_check check (op in ('INSERT', 'UPDATE')),
  constraint vt_audit_log_actor_id_fkey
    foreign key (actor_id) references profiles on delete set null
);
create index vt_audit_log_table_at_idx on vt_audit_log (table_name, at desc);
create index vt_audit_log_at_idx on vt_audit_log (at desc);
create index vt_audit_log_actor_id_idx on vt_audit_log (actor_id);

-- ---------------------------------------------------------------------------
-- 3. Internal helpers (for 0046-0048)
-- ---------------------------------------------------------------------------
-- Security invoker with a pinned search_path: they run as the owner inside
-- the definer functions that call them, and nobody else may call them
-- (revoked from authenticated below) -- except vt_material_in_use, which the
-- security_invoker view vt_material_list calls as the reader.

-- B22: one transaction-scoped advisory lock per material. Every
-- stock-changing function calls this FIRST with every material it touches.
-- Taken in lock-key order (ties by id), so two callers can never wait on each
-- other in a cycle, hash collisions included.
create or replace function vt_lock_materials(p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  m uuid;
begin
  for m in
    select u.id
    from (select distinct x.id from unnest(p_ids) as x(id) where x.id is not null) u
    order by hashtext(u.id::text), u.id
  loop
    perform pg_advisory_xact_lock(hashtext('vt_stock'), hashtext(m::text));
  end loop;
end;
$$;

-- Quantity of one stock row (null location / batch = the row without one).
create or replace function vt_stock_at(p_material uuid, p_warehouse uuid, p_location uuid, p_batch uuid)
returns numeric
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(sum(v.qty), 0)
  from vt_movements v
  where not v.cancelled
    and v.material_id = p_material
    and v.warehouse_id is not distinct from p_warehouse
    and v.location_id is not distinct from p_location
    and v.batch_id is not distinct from p_batch;
$$;

-- Workshop physical good stock of a material (stock_before / stock_after):
-- every non-cancelled movement plus every active asset in stock.
create or replace function vt_material_stock(p_material uuid)
returns numeric
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce((select sum(v.qty) from vt_movements v
                   where v.material_id = p_material and not v.cancelled), 0)
         + (select count(*) from vt_assets a
            where a.material_id = p_material and a.active and a.status = 'in_stock');
$$;

-- Raises p_message (P0001, shown as is) when any stock row of the given
-- materials sums below zero. Called after the write, under the locks.
create or replace function vt_assert_no_negative(p_materials uuid[], p_message text)
returns void
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1
    from vt_movements v
    where not v.cancelled and v.material_id = any (p_materials)
    group by v.material_id, v.warehouse_id, v.location_id, v.batch_id
    having sum(v.qty) < 0
  ) then
    raise exception '%', p_message;
  end if;
end;
$$;

-- A day entered by the user. p_label is prepended to the message as is
-- ('Dòng 3: ' in an import; null in a form). p_movement: the day dates a
-- stock movement, so it may not fall before the opening date (B29).
create or replace function vt_check_day(p_day date, p_label text, p_movement boolean)
returns void
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  prefix  text := coalesce(p_label, '');
  opening date;
begin
  if p_day is null then
    raise exception '%Thiếu ngày', prefix;
  end if;
  if p_day > vt_today() then
    raise exception '%Không nhập được ngày trong tương lai (%)', prefix, to_char(p_day, 'DD/MM/YYYY');
  end if;
  if p_movement then
    select s.opening_date into opening from vt_settings s where s.id = 1;
    if opening is not null and p_day < opening then
      raise exception '%Ngày trước Ngày tồn đầu (%)', prefix, to_char(opening, 'DD/MM/YYYY');
    end if;
  end if;
end;
$$;

-- A quantity in a message, Vietnamese style: '.' thousands, ',' decimals,
-- trailing zeros dropped (1540 -> 1.540, 12.5 -> 12,5, 0 -> 0). The ',' in
-- the to_char pattern is the fixed group separator, not the locale's.
create or replace function vt_fmt_qty(p numeric)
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

-- Match keys of a person's name: the whole name, and the part after the
-- first ' - ' when there is one ("Tổ 1 - Nguyễn Văn A"). NFC, trimmed,
-- case-folded; distinct, never empty strings.
create or replace function vt_person_keys(p_name text)
returns text[]
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct s.k order by s.k), '{}'::text[])
  from (
    select lower(btrim(normalize(p_name, NFC))) as k
    union all
    select lower(btrim(normalize(substr(p_name, strpos(p_name, ' - ') + 3), NFC)))
    where strpos(p_name, ' - ') > 0
  ) s
  where s.k <> '';
$$;

-- A name from an import, matched to a person (B2/B3): employees first
-- (active or retired); only when none matches, active visible accounts of
-- the four Vật tư roles. More than one employee row means the caller raises
-- 'Dòng %: tên "%" khớp nhiều người'.
create or replace function vt_match_person(p_name text)
returns table (kind text, id uuid, name text)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  return query
    select 'employee'::text, e.id, e.full_name
    from employees e
    where vt_person_keys(e.full_name) && vt_person_keys(p_name)
    order by e.full_name, e.id;
  if found then
    return;
  end if;
  return query
    select 'account'::text, p.id, p.full_name
    from profiles p
    where p.active and not p.hidden and p.role in ('admin', 'storekeeper', 'gs', 'viewer')
      and vt_person_keys(p.full_name) && vt_person_keys(p_name)
    order by p.full_name, p.id;
end;
$$;

-- A person picked in a form: p = {"employee_id": uuid|null, "profile_id":
-- uuid|null}, at most one set; null p = nobody. The name snapshot is read
-- here, never taken from the client. p_label names the field in the message
-- (Người đề nghị, Người cấp, Người nhận, Người trả, Người tiếp nhận, Người giữ).
create or replace function vt_resolve_person(
  p jsonb,
  p_label text,
  out employee_id uuid,
  out profile_id uuid,
  out name text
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
  if p is null or jsonb_typeof(p) = 'null' then
    return;
  end if;
  if jsonb_typeof(p) <> 'object' then
    raise exception '% không hợp lệ', p_label;
  end if;
  emp := nullif(p ->> 'employee_id', '');
  prof := nullif(p ->> 'profile_id', '');
  if emp is not null and prof is not null then
    raise exception '% không hợp lệ', p_label;
  end if;
  if coalesce(emp, prof) is null then
    return;
  end if;
  -- A malformed id would otherwise surface as an English 22P02.
  if coalesce(emp, prof) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '% không hợp lệ', p_label;
  end if;
  if emp is not null then
    select e.id, e.full_name into employee_id, name
    from employees e
    where e.id = emp::uuid and e.active;
    if employee_id is null then
      raise exception '% không còn hoạt động', p_label;
    end if;
  else
    select pr.id, pr.full_name into profile_id, name
    from profiles pr
    where pr.id = prof::uuid and pr.active and pr.role in ('admin', 'storekeeper', 'gs', 'viewer');
    if profile_id is null then
      raise exception '% không còn hoạt động', p_label;
    end if;
  end if;
end;
$$;

-- B25 / catalogue import: a material any row already names.
create or replace function vt_material_in_use(p_material uuid)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select exists (select 1 from vt_budget_lines b where b.material_id = p_material)
      or exists (select 1 from vt_request_lines l where l.material_id = p_material)
      or exists (select 1 from vt_batches t where t.material_id = p_material)
      or exists (select 1 from vt_movements v where v.material_id = p_material)
      or exists (select 1 from vt_issue_lines i where i.material_id = p_material)
      or exists (select 1 from vt_assets a where a.material_id = p_material);
$$;

revoke all on function vt_lock_materials(uuid[]) from public, anon, authenticated;
revoke all on function vt_stock_at(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function vt_material_stock(uuid) from public, anon, authenticated;
revoke all on function vt_assert_no_negative(uuid[], text) from public, anon, authenticated;
revoke all on function vt_check_day(date, text, boolean) from public, anon, authenticated;
revoke all on function vt_fmt_qty(numeric) from public, anon, authenticated;
revoke all on function vt_person_keys(text) from public, anon, authenticated;
revoke all on function vt_match_person(text) from public, anon, authenticated;
revoke all on function vt_resolve_person(jsonb, text) from public, anon, authenticated;
revoke all on function vt_material_in_use(uuid) from public, anon;
grant execute on function vt_material_in_use(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Stamps and audit
-- ---------------------------------------------------------------------------
-- The actor is the caller's profile: auth.uid() when it has one, null for a
-- service_role or SQL session (which has no profile to name).

-- number_key (vt_requests) is generated after BEFORE triggers run, so it is
-- left out of the "did data change" comparison together with the stamps.
-- An UPDATE with no caller (service_role, SQL, or the ON DELETE SET NULL
-- cascade of an employee or profile delete) keeps the last real editor's
-- updated_* stamps as they are: it neither stamps nobody nor copies OLD back.
create or replace function vt_stamp()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  skip  text[] := array['created_by', 'created_by_name', 'created_at',
                        'updated_by', 'updated_by_name', 'updated_at', 'number_key'];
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

-- Definer: it writes vt_audit_log, which no client role may write.
create or replace function vt_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  skip  text[] := array['created_by', 'created_by_name', 'created_at',
                        'updated_by', 'updated_by_name', 'updated_at'];
  uid   uuid;
  uname text;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - skip) is not distinct from (to_jsonb(old) - skip) then
    return null;
  end if;
  select p.id, p.full_name into uid, uname from profiles p where p.id = auth.uid();
  insert into vt_audit_log (table_name, row_id, op, old_row, new_row, actor_id, actor_name)
  values (tg_table_name, coalesce(to_jsonb(new) ->> 'id', '1'), tg_op,
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), uid, uname);
  return null;
end;
$$;

-- B46: the four Vật tư columns of projects; the trigger's WHEN fires it only
-- when one of them changes.
create or replace function projects_vt_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid   uuid;
  uname text;
begin
  select p.id, p.full_name into uid, uname from profiles p where p.id = auth.uid();
  insert into vt_audit_log (table_name, row_id, op, old_row, new_row, actor_id, actor_name)
  values ('projects', new.id::text, 'UPDATE',
          jsonb_build_object('id', old.id, 'code', old.code, 'name', old.name, 'manager', old.manager,
                             'start_date', old.start_date, 'end_date', old.end_date, 'active', old.active),
          jsonb_build_object('id', new.id, 'code', new.code, 'name', new.name, 'manager', new.manager,
                             'start_date', new.start_date, 'end_date', new.end_date, 'active', new.active),
          uid, uname);
  return null;
end;
$$;

-- Trigger functions cannot be called directly; anon gets nothing anyway.
revoke all on function vt_stamp() from public, anon;
revoke all on function vt_audit() from public, anon;
revoke all on function projects_vt_audit() from public, anon;

do $$
declare
  t text;
begin
  -- Stamps: every vt_ table but the audit log.
  foreach t in array array[
    'vt_settings', 'vt_alert_recipients', 'vt_warehouses', 'vt_locations', 'vt_usage_locations',
    'vt_materials', 'vt_budget_lines', 'vt_import_log', 'vt_budget_history', 'vt_requests',
    'vt_request_lines', 'vt_deliveries', 'vt_batches', 'vt_assets', 'vt_issues', 'vt_issue_lines',
    'vt_movements', 'vt_returns', 'vt_asset_events'] loop
    execute format(
      'create trigger %I before insert or update on %I for each row execute function vt_stamp()',
      t || '_stamp', t);
  end loop;
  -- Audit: every vt_ table but the four logs (CR-15).
  foreach t in array array[
    'vt_settings', 'vt_alert_recipients', 'vt_warehouses', 'vt_locations', 'vt_usage_locations',
    'vt_materials', 'vt_budget_lines', 'vt_requests', 'vt_request_lines', 'vt_deliveries',
    'vt_batches', 'vt_assets', 'vt_issues', 'vt_issue_lines', 'vt_movements', 'vt_returns'] loop
    execute format(
      'create trigger %I after insert or update on %I for each row execute function vt_audit()',
      t || '_audit', t);
  end loop;
end $$;

create trigger projects_vt_audit
  after update on projects
  for each row
  when ((old.manager, old.start_date, old.end_date, old.active)
        is distinct from (new.manager, new.start_date, new.end_date, new.active))
  execute function projects_vt_audit();

-- ---------------------------------------------------------------------------
-- 5. RLS and grants
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'vt_settings', 'vt_warehouses', 'vt_locations', 'vt_usage_locations', 'vt_materials',
    'vt_budget_lines', 'vt_budget_history', 'vt_requests', 'vt_request_lines', 'vt_deliveries',
    'vt_batches', 'vt_assets', 'vt_movements', 'vt_issues', 'vt_issue_lines', 'vt_returns',
    'vt_asset_events'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (vt_can_read())', t || '_read', t);
  end loop;
  -- B4: admin-only reads.
  foreach t in array array['vt_alert_recipients', 'vt_import_log', 'vt_audit_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (is_admin())', t || '_admin_read', t);
  end loop;
end $$;

-- Supabase's default privileges hand every new table to anon and
-- authenticated in full. Nothing signed out touches Vật tư, and nothing
-- signed in writes it except through the definer functions (which run as
-- the owner): fail closed on the grant, not only on the missing policy.
revoke all on vt_settings, vt_alert_recipients, vt_warehouses, vt_locations, vt_usage_locations,
              vt_materials, vt_budget_lines, vt_import_log, vt_budget_history, vt_requests,
              vt_request_lines, vt_deliveries, vt_batches, vt_assets, vt_issues, vt_issue_lines,
              vt_movements, vt_returns, vt_asset_events, vt_audit_log
  from anon;
revoke insert, update, delete, truncate
  on vt_settings, vt_alert_recipients, vt_warehouses, vt_locations, vt_usage_locations,
     vt_materials, vt_budget_lines, vt_import_log, vt_budget_history, vt_requests,
     vt_request_lines, vt_deliveries, vt_batches, vt_assets, vt_issues, vt_issue_lines,
     vt_movements, vt_returns, vt_asset_events, vt_audit_log
  from authenticated;
-- Explicit rather than inherited from the default privileges: the policies
-- above decide which rows, this decides that reading is possible at all.
grant select
  on vt_settings, vt_alert_recipients, vt_warehouses, vt_locations, vt_usage_locations,
     vt_materials, vt_budget_lines, vt_import_log, vt_budget_history, vt_requests,
     vt_request_lines, vt_deliveries, vt_batches, vt_assets, vt_issues, vt_issue_lines,
     vt_movements, vt_returns, vt_asset_events, vt_audit_log
  to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Definer reads: projects and people (C16, B2/B3)
-- ---------------------------------------------------------------------------
-- phase (C1): null without a start date; 'upcoming' before it; 'done' after
-- the end date; 'ongoing' otherwise (no end date included).
create or replace function vt_projects()
returns table (id uuid, code text, name text, manager text, start_date date, end_date date,
               active boolean, phase text)
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select p.id, p.code, p.name, p.manager, p.start_date, p.end_date, p.active,
         case when p.start_date is null then null
              when p.start_date > vt_today() then 'upcoming'
              when p.end_date < vt_today() then 'done'
              else 'ongoing' end::text
  from projects p
  where vt_can_read()
  order by p.code;
$$;

-- Everyone a Vật tư form may name: active employees and active visible
-- accounts of the four roles. A gs or viewer cannot read profiles itself.
create or replace function vt_people()
returns table (kind text, id uuid, name text, role text)
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select s.kind, s.id, s.name, s.role
  from (
    select 'employee'::text as kind, e.id, e.full_name as name, null::text as role
    from employees e
    where e.active
    union all
    select 'account'::text, p.id, p.full_name, p.role
    from profiles p
    where p.active and not p.hidden and p.role in ('admin', 'storekeeper', 'gs', 'viewer')
  ) s
  where vt_can_read()
  order by s.name, s.kind, s.id;
$$;

revoke all on function vt_projects() from public, anon;
grant execute on function vt_projects() to authenticated;
revoke all on function vt_people() from public, anon;
grant execute on function vt_people() to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Views
-- ---------------------------------------------------------------------------
-- All security_invoker, so the reader's vt_can_read() policy applies.

-- Physical quantity stock per stock row (CR-2). Assets are not here.
create view vt_stock with (security_invoker = true) as
select material_id, warehouse_id, location_id, batch_id, sum(qty)::numeric(14,2) as qty,
       min(occurred_on) filter (where qty > 0) as first_in_on
from vt_movements
where not cancelled
group by material_id, warehouse_id, location_id, batch_id
having sum(qty) <> 0;

-- Catalogue rows plus what the table and the import need.
create view vt_material_list with (security_invoker = true) as
select m.*, vt_material_in_use(m.id) as in_use,
       coalesce((select sum(v.qty) from vt_movements v
                 where v.material_id = m.id and v.kind = 'opening' and not v.cancelled), 0)::numeric(14,2)
         as opening_qty
from vt_materials m;

-- One row per request line. Put away = non-cancelled putaway movements of the
-- line's deliveries plus one per active asset registered from them; places =
-- where those movements went and where those assets are now.
create view vt_line_progress with (security_invoker = true) as
with dl as (
  select d.line_id, sum(d.qty) as delivered, max(d.delivered_on) as last_delivered_on,
         count(*) as delivery_count
  from vt_deliveries d
  where not d.cancelled
  group by d.line_id
),
pa as (
  select d.line_id, v.qty, v.warehouse_id, v.location_id
  from vt_movements v
  join vt_deliveries d on d.id = v.delivery_id
  where v.kind = 'putaway' and not v.cancelled
  union all
  select d.line_id, 1::numeric, a.warehouse_id, a.location_id
  from vt_assets a
  join vt_deliveries d on d.id = a.delivery_id
  where a.active
),
pl as (
  select pa.line_id, sum(pa.qty) as put_away,
         string_agg(distinct w.name || coalesce(' / ' || l.name, ''), ', '
                    order by w.name || coalesce(' / ' || l.name, '')) as places
  from pa
  left join vt_warehouses w on w.id = pa.warehouse_id
  left join vt_locations l on l.id = pa.location_id
  group by pa.line_id
)
select rl.id as line_id,
       coalesce(dl.delivered, 0)::numeric(14,2) as delivered,
       dl.last_delivered_on,
       coalesce(dl.delivery_count, 0)::int as delivery_count,
       coalesce(pl.put_away, 0)::numeric(14,2) as put_away,
       pl.places
from vt_request_lines rl
left join dl on dl.line_id = rl.id
left join pl on pl.line_id = rl.id;

-- STK-1 "Chờ nhập kho": live deliveries not yet fully put away. Historical
-- deliveries never wait (B30).
create view vt_pending_putaway with (security_invoker = true) as
with pa as (
  select v.delivery_id, v.qty
  from vt_movements v
  where v.kind = 'putaway' and not v.cancelled
  union all
  select a.delivery_id, 1::numeric
  from vt_assets a
  where a.active and a.delivery_id is not null
),
pd as (
  select pa.delivery_id, sum(pa.qty) as put_away
  from pa
  group by pa.delivery_id
)
select d.id as delivery_id, d.line_id, rl.request_id, r.project_id, rl.material_id, d.warehouse_id,
       d.delivered_on, d.qty,
       coalesce(pd.put_away, 0)::numeric(14,2) as put_away,
       (d.qty - coalesce(pd.put_away, 0))::numeric(14,2) as remaining
from vt_deliveries d
join vt_request_lines rl on rl.id = d.line_id
join vt_requests r on r.id = rl.request_id
left join pd on pd.delivery_id = d.id
where not d.cancelled and not d.historical
  and d.qty - coalesce(pd.put_away, 0) > 0;

-- Per project x material over an optional date range (§4, §21). A null bound
-- is open. Keys: live budget lines, non-cancelled request lines, live issue
-- lines with a material, live returns of assets with a material.
--   budget      the live budget line's qty, null when none (not time-bound);
--   requested   Σ qty of non-cancelled lines, request_date in range;
--   delivered   Σ non-cancelled deliveries of non-cancelled lines, in range;
--   undelivered Σ over open non-cancelled lines with request_date in range of
--               max(qty - deliveries up to p_to (or today), 0);
--   stored      Σ putaway movements in range + active assets registered from
--               deliveries dated in range, both through the delivery's line;
--   issued      Σ live issue lines of live headers, issued_on in range
--               (historical included; an asset line counts 1);
--   returned    live returns in range, split good / repair / disposed (B12).
create or replace function vt_project_material_between(p_from date default null, p_to date default null)
returns table (project_id uuid, material_id uuid, budget numeric, requested numeric, delivered numeric,
               undelivered numeric, stored numeric, issued numeric, returned int, returned_good int,
               returned_repair int, returned_disposed int)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with
  lines as (
    select r.project_id, rl.id as line_id, rl.material_id, rl.qty, rl.closed, r.request_date
    from vt_request_lines rl
    join vt_requests r on r.id = rl.request_id
    where not rl.cancelled
  ),
  live_issue_lines as (
    select i.project_id, il.material_id, il.qty, i.issued_on
    from vt_issue_lines il
    join vt_issues i on i.id = il.issue_id
    where not il.cancelled and not i.cancelled and il.material_id is not null
  ),
  live_returns as (
    select t.project_id, a.material_id, t.condition, t.returned_on
    from vt_returns t
    join vt_assets a on a.id = t.asset_id
    where not t.cancelled and t.project_id is not null and a.material_id is not null
  ),
  pm_keys as (
    select b.project_id, b.material_id from vt_budget_lines b where b.removed_at is null
    union
    select l.project_id, l.material_id from lines l
    union
    select i.project_id, i.material_id from live_issue_lines i
    union
    select t.project_id, t.material_id from live_returns t
  ),
  req as (
    select l.project_id, l.material_id, sum(l.qty) as qty
    from lines l
    where (p_from is null or l.request_date >= p_from) and (p_to is null or l.request_date <= p_to)
    group by l.project_id, l.material_id
  ),
  dlv as (
    select l.project_id, l.material_id, sum(d.qty) as qty
    from vt_deliveries d
    join lines l on l.line_id = d.line_id
    where not d.cancelled
      and (p_from is null or d.delivered_on >= p_from) and (p_to is null or d.delivered_on <= p_to)
    group by l.project_id, l.material_id
  ),
  und as (
    select l.project_id, l.material_id,
           sum(greatest(l.qty - coalesce((select sum(d.qty) from vt_deliveries d
                                          where d.line_id = l.line_id and not d.cancelled
                                            and d.delivered_on <= coalesce(p_to, vt_today())), 0), 0)) as qty
    from lines l
    where not l.closed
      and (p_from is null or l.request_date >= p_from) and (p_to is null or l.request_date <= p_to)
    group by l.project_id, l.material_id
  ),
  sto as (
    select x.project_id, x.material_id, sum(x.qty) as qty
    from (
      select r.project_id, rl.material_id, v.qty
      from vt_movements v
      join vt_deliveries d on d.id = v.delivery_id
      join vt_request_lines rl on rl.id = d.line_id
      join vt_requests r on r.id = rl.request_id
      where v.kind = 'putaway' and not v.cancelled
        and (p_from is null or v.occurred_on >= p_from) and (p_to is null or v.occurred_on <= p_to)
      union all
      select r.project_id, rl.material_id, 1::numeric
      from vt_assets a
      join vt_deliveries d on d.id = a.delivery_id
      join vt_request_lines rl on rl.id = d.line_id
      join vt_requests r on r.id = rl.request_id
      where a.active
        and (p_from is null or d.delivered_on >= p_from) and (p_to is null or d.delivered_on <= p_to)
    ) x
    group by x.project_id, x.material_id
  ),
  iss as (
    select i.project_id, i.material_id, sum(i.qty) as qty
    from live_issue_lines i
    where (p_from is null or i.issued_on >= p_from) and (p_to is null or i.issued_on <= p_to)
    group by i.project_id, i.material_id
  ),
  ret as (
    select t.project_id, t.material_id,
           count(*) as n,
           count(*) filter (where t.condition in ('new', 'used', 'good')) as n_good,
           count(*) filter (where t.condition = 'damaged') as n_repair,
           count(*) filter (where t.condition = 'disposed') as n_disposed
    from live_returns t
    where (p_from is null or t.returned_on >= p_from) and (p_to is null or t.returned_on <= p_to)
    group by t.project_id, t.material_id
  )
  select k.project_id, k.material_id,
         b.qty::numeric,
         coalesce(req.qty, 0)::numeric,
         coalesce(dlv.qty, 0)::numeric,
         coalesce(und.qty, 0)::numeric,
         coalesce(sto.qty, 0)::numeric,
         coalesce(iss.qty, 0)::numeric,
         coalesce(ret.n, 0)::int,
         coalesce(ret.n_good, 0)::int,
         coalesce(ret.n_repair, 0)::int,
         coalesce(ret.n_disposed, 0)::int
  from pm_keys k
  left join vt_budget_lines b
    on b.project_id = k.project_id and b.material_id = k.material_id and b.removed_at is null
  left join req on req.project_id = k.project_id and req.material_id = k.material_id
  left join dlv on dlv.project_id = k.project_id and dlv.material_id = k.material_id
  left join und on und.project_id = k.project_id and und.material_id = k.material_id
  left join sto on sto.project_id = k.project_id and sto.material_id = k.material_id
  left join iss on iss.project_id = k.project_id and iss.material_id = k.material_id
  left join ret on ret.project_id = k.project_id and ret.material_id = k.material_id;
$$;

revoke all on function vt_project_material_between(date, date) from public, anon;
grant execute on function vt_project_material_between(date, date) to authenticated;

create view vt_project_material with (security_invoker = true) as
select * from vt_project_material_between(null, null);

-- Read-only for the client: SELECT and nothing else, nothing at all for anon.
revoke all on vt_stock, vt_material_list, vt_line_progress, vt_pending_putaway, vt_project_material
  from anon, authenticated;
grant select on vt_stock, vt_material_list, vt_line_progress, vt_pending_putaway, vt_project_material
  to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Storage: bucket `vattu` (B43)
-- ---------------------------------------------------------------------------
-- Paths: materials/<materialId>.jpg (admin), repairs/<returnId>.<pdf|jpg|
-- png|webp> (admin or storekeeper). Photos are resized in the browser first;
-- 10 MB bounds a repair slip PDF. No DELETE policy: nothing is removed
-- (§15), a new photo overwrites (upsert = INSERT + UPDATE + SELECT).
-- As 0010 notes, anon and authenticated hold stock write grants on
-- storage.objects, so these policies are the only boundary.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vattu', 'vattu', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set name = excluded.name,
      public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy vattu_read on storage.objects
  for select using (bucket_id = 'vattu' and vt_can_read());

create policy vattu_materials_insert on storage.objects
  for insert with check (
    bucket_id = 'vattu' and (storage.foldername(name))[1] = 'materials' and is_admin());
create policy vattu_materials_update on storage.objects
  for update
  using (bucket_id = 'vattu' and (storage.foldername(name))[1] = 'materials' and is_admin())
  with check (bucket_id = 'vattu' and (storage.foldername(name))[1] = 'materials' and is_admin());

create policy vattu_repairs_insert on storage.objects
  for insert with check (
    bucket_id = 'vattu' and (storage.foldername(name))[1] = 'repairs' and vt_is_writer());
create policy vattu_repairs_update on storage.objects
  for update
  using (bucket_id = 'vattu' and (storage.foldername(name))[1] = 'repairs' and vt_is_writer())
  with check (bucket_id = 'vattu' and (storage.foldername(name))[1] = 'repairs' and vt_is_writer());

-- ---------------------------------------------------------------------------
-- 9. Seeds
-- ---------------------------------------------------------------------------
-- The settings row and Linh's seven warehouses (Q12: "KX là kho"). No
-- locations, usage locations or recipients: the admin adds those.
insert into vt_settings (id) values (1);

insert into vt_warehouses (name, sort) values
  ('Kho GG', 1),
  ('Kho CAM 1', 2),
  ('Kho CAM 2', 3),
  ('Kho công ty', 4),
  ('KXDVTH', 5),
  ('KXKCT1', 6),
  ('KXTBTH', 7);

-- ---------------------------------------------------------------------------
-- 10. Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n     int;
  t     text;
  f     text;
  msg   text;
  who   record;
  wh    uuid;
  prj   uuid;
  mat   uuid;
  req   uuid;
  rline uuid;
  dlv   uuid;
  suffix text := replace(gen_random_uuid()::text, '-', '');
  today date := vt_today();
  all_tables text[] := array[
    'vt_settings', 'vt_alert_recipients', 'vt_warehouses', 'vt_locations', 'vt_usage_locations',
    'vt_materials', 'vt_budget_lines', 'vt_import_log', 'vt_budget_history', 'vt_requests',
    'vt_request_lines', 'vt_deliveries', 'vt_batches', 'vt_assets', 'vt_issues', 'vt_issue_lines',
    'vt_movements', 'vt_returns', 'vt_asset_events', 'vt_audit_log'];
  admin_tables text[] := array['vt_alert_recipients', 'vt_import_log', 'vt_audit_log'];
  log_tables   text[] := array['vt_audit_log', 'vt_import_log', 'vt_budget_history', 'vt_asset_events'];
  cstamp_tables text[] := array['vt_import_log', 'vt_budget_history', 'vt_asset_events'];
  view_names text[] := array['vt_stock', 'vt_material_list', 'vt_line_progress', 'vt_pending_putaway',
                        'vt_project_material'];
  client_fns text[] := array[
    'public.vt_can_read()', 'public.vt_is_admin()', 'public.vt_is_writer()', 'public.vt_today()',
    'public.vt_is_asset_group(text)', 'public.vt_projects()', 'public.vt_people()',
    'public.vt_project_material_between(date, date)', 'public.vt_material_in_use(uuid)'];
  internal_fns text[] := array[
    'public.vt_lock_materials(uuid[])', 'public.vt_stock_at(uuid, uuid, uuid, uuid)',
    'public.vt_material_stock(uuid)', 'public.vt_assert_no_negative(uuid[], text)',
    'public.vt_check_day(date, text, boolean)', 'public.vt_fmt_qty(numeric)',
    'public.vt_person_keys(text)', 'public.vt_match_person(text)',
    'public.vt_resolve_person(jsonb, text)'];
  trigger_fns text[] := array['public.vt_stamp()', 'public.vt_audit()', 'public.projects_vt_audit()'];
begin
  -- Twenty tables, RLS on every one.
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity
    and relname = any (all_tables);
  if n <> 20 then
    raise exception '0045: % of the 20 vt_ tables exist with row level security enabled', n;
  end if;

  -- Exactly one SELECT policy per table: vt_can_read() for 17, is_admin()
  -- for the three admin-only tables (B4). No write policy anywhere.
  foreach t in array all_tables loop
    select count(*) into n from pg_policies where schemaname = 'public' and tablename = t;
    if n <> 1 then
      raise exception '0045: % carries % policies, expected 1', t, n;
    end if;
    if t = any (admin_tables) then
      if not exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = t and policyname = t || '_admin_read'
          and cmd = 'SELECT' and qual like '%is_admin()%'
      ) then
        raise exception '0045: %_admin_read is missing, not SELECT-only, or not is_admin()', t;
      end if;
    elsif not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and policyname = t || '_read'
        and cmd = 'SELECT' and qual like '%vt_can_read()%'
    ) then
      raise exception '0045: %_read is missing, not SELECT-only, or not vt_can_read()', t;
    end if;
  end loop;

  -- Grants: anon nothing; authenticated reads and never writes.
  foreach t in array all_tables loop
    if has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('anon', 'public.' || t, 'insert')
       or has_table_privilege('anon', 'public.' || t, 'update')
       or has_table_privilege('anon', 'public.' || t, 'delete') then
      raise exception '0045: anon still holds a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update')
       or has_table_privilege('authenticated', 'public.' || t, 'delete')
       or has_table_privilege('authenticated', 'public.' || t, 'truncate') then
      raise exception '0045: authenticated holds a write grant on %', t;
    end if;
    if not has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception '0045: authenticated cannot select %', t;
    end if;
  end loop;

  -- Five views, security_invoker, select-only for authenticated.
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'v' and relname = any (view_names)
    and reloptions @> array['security_invoker=true'];
  if n <> 5 then
    raise exception '0045: % of the 5 vt_ views exist with security_invoker', n;
  end if;
  foreach t in array view_names loop
    if has_table_privilege('anon', 'public.' || t, 'select')
       or not has_table_privilege('authenticated', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update')
       or has_table_privilege('authenticated', 'public.' || t, 'delete') then
      raise exception '0045: % grants are not select-only for authenticated and none for anon', t;
    end if;
  end loop;

  -- Functions: one overload each, every one pinned; exactly these seven
  -- are security definer.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and (proname like 'vt\_%' or proname = 'projects_vt_audit')
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0045: % vt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace
      and (proname like 'vt\_%' or proname = 'projects_vt_audit')
    group by proname having count(*) > 1
  ) d;
  if n <> 0 then
    raise exception '0045: % vt_ function name(s) have more than one overload', n;
  end if;
  select string_agg(proname, ',' order by proname) into f from pg_proc
  where pronamespace = 'public'::regnamespace
    and (proname like 'vt\_%' or proname = 'projects_vt_audit') and prosecdef;
  if f is distinct from 'projects_vt_audit,vt_audit,vt_can_read,vt_is_admin,vt_is_writer,vt_people,vt_projects' then
    raise exception '0045: unexpected security definer set: %', f;
  end if;
  foreach f in array client_fns loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception '0045: anon can execute %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0045: authenticated cannot execute %', f;
    end if;
  end loop;
  foreach f in array internal_fns loop
    if has_function_privilege('anon', f, 'execute')
       or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0045: anon or authenticated can execute internal %', f;
    end if;
  end loop;
  foreach f in array trigger_fns loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception '0045: anon can execute %', f;
    end if;
  end loop;

  -- With no caller (a migration session) nobody reads anything.
  if vt_can_read() or vt_is_admin() or vt_is_writer() then
    raise exception '0045: a predicate holds with no caller';
  end if;
  select count(*) into n from vt_projects();
  if n <> 0 then
    raise exception '0045: vt_projects() returned % rows with no caller', n;
  end if;
  select count(*) into n from vt_people();
  if n <> 0 then
    raise exception '0045: vt_people() returned % rows with no caller', n;
  end if;

  -- Pure helpers.
  if vt_today() is distinct from (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    raise exception '0045: vt_today() is not the Asia/Ho_Chi_Minh calendar day';
  end if;
  if not (vt_is_asset_group('CCDC') and vt_is_asset_group('MMTB') and not vt_is_asset_group('VTTH')
          and not vt_is_asset_group('VTTH_SON')) then
    raise exception '0045: vt_is_asset_group() is wrong';
  end if;
  if vt_fmt_qty(1540) is distinct from '1.540' or vt_fmt_qty(12.5) is distinct from '12,5'
     or vt_fmt_qty(0) is distinct from '0' or vt_fmt_qty(12.50) is distinct from '12,5'
     or vt_fmt_qty(1234567.25) is distinct from '1.234.567,25'
     or vt_fmt_qty(-0.5) is distinct from '-0,5' or vt_fmt_qty(-1540) is distinct from '-1.540'
     or vt_fmt_qty(null) is not null then
    raise exception '0045: vt_fmt_qty() does not format the Vietnamese way';
  end if;
  if not (vt_person_keys(' To 1 - Nguyen Van A ') @> array['to 1 - nguyen van a', 'nguyen van a']
          and vt_person_keys(' To 1 - Nguyen Van A ') <@ array['to 1 - nguyen van a', 'nguyen van a']
          and vt_person_keys('Le Thi B') = array['le thi b']
          and vt_person_keys('  ') = '{}'::text[] and vt_person_keys(null) = '{}'::text[]) then
    raise exception '0045: vt_person_keys() is wrong';
  end if;
  select count(*) into n from vt_match_person('   ');
  if n <> 0 then
    raise exception '0045: vt_match_person() matched a blank name';
  end if;
  select * into who from vt_resolve_person(null, 'Người nhận');
  if who.employee_id is not null or who.profile_id is not null or who.name is not null then
    raise exception '0045: vt_resolve_person(null) is not nobody';
  end if;
  msg := null;
  begin
    perform vt_resolve_person(jsonb_build_object('employee_id', gen_random_uuid()), 'Người nhận');
  exception when raise_exception then msg := sqlerrm;
  end;
  if msg is distinct from 'Người nhận không còn hoạt động' then
    raise exception '0045: vt_resolve_person() accepted an unknown employee (%)', msg;
  end if;
  msg := null;
  begin
    perform vt_check_day(null, 'Dòng 2: ', false);
  exception when raise_exception then msg := sqlerrm;
  end;
  if msg is distinct from 'Dòng 2: Thiếu ngày' then
    raise exception '0045: vt_check_day(null) said %', msg;
  end if;
  msg := null;
  begin
    perform vt_check_day(today + 1, null, true);
  exception when raise_exception then msg := sqlerrm;
  end;
  if msg is distinct from 'Không nhập được ngày trong tương lai (' || to_char(today + 1, 'DD/MM/YYYY') || ')' then
    raise exception '0045: vt_check_day(tomorrow) said %', msg;
  end if;
  perform vt_check_day(today, null, true);

  -- Named actor foreign keys, all on delete set null onto profiles.
  foreach t in array all_tables loop
    continue when t = 'vt_audit_log';
    if not exists (
      select 1 from pg_constraint
      where contype = 'f' and confdeltype = 'n' and conname = t || '_created_by_fkey'
        and conrelid = ('public.' || t)::regclass and confrelid = 'public.profiles'::regclass
    ) then
      raise exception '0045: %_created_by_fkey is missing or not on delete set null', t;
    end if;
    if not (t = any (cstamp_tables)) and not exists (
      select 1 from pg_constraint
      where contype = 'f' and confdeltype = 'n' and conname = t || '_updated_by_fkey'
        and conrelid = ('public.' || t)::regclass and confrelid = 'public.profiles'::regclass
    ) then
      raise exception '0045: %_updated_by_fkey is missing or not on delete set null', t;
    end if;
  end loop;
  select count(*) into n from pg_constraint
  where contype = 'f' and confdeltype = 'n' and confrelid = 'public.profiles'::regclass
    and conname in (
      'vt_issues_requester_profile_id_fkey', 'vt_issues_issuer_profile_id_fkey',
      'vt_issues_receiver_profile_id_fkey', 'vt_issues_edited_by_fkey',
      'vt_returns_returner_profile_id_fkey', 'vt_returns_receiver_profile_id_fkey',
      'vt_assets_holder_profile_id_fkey', 'vt_audit_log_actor_id_fkey');
  if n <> 8 then
    raise exception '0045: % of the 8 named person/actor foreign keys exist with on delete set null', n;
  end if;
  -- R-EMPFK: the six employee references are on delete set null (the name
  -- snapshot stays), so converting an employee into an account still works.
  select count(*) into n from pg_constraint c join pg_class r on r.oid = c.conrelid
  where c.contype = 'f' and c.confrelid = 'public.employees'::regclass
    and r.relnamespace = 'public'::regnamespace and r.relname like 'vt\_%';
  if n <> 6 or exists (
    select 1 from pg_constraint c join pg_class r on r.oid = c.conrelid
    where c.contype = 'f' and c.confrelid = 'public.employees'::regclass and c.confdeltype <> 'n'
      and r.relnamespace = 'public'::regnamespace and r.relname like 'vt\_%'
  ) then
    raise exception '0045: % vt_ foreign keys onto employees; expected 6, all on delete set null', n;
  end if;
  -- Location of its own warehouse, batch of its own material (CR-5).
  select count(*) into n from pg_constraint
  where contype = 'f' and confdeltype = 'r' and array_length(conkey, 1) = 2
    and conname in (
      'vt_assets_location_fkey', 'vt_movements_location_fkey', 'vt_movements_batch_fkey',
      'vt_issue_lines_location_fkey', 'vt_issue_lines_batch_fkey', 'vt_returns_location_fkey',
      'vt_asset_events_location_fkey');
  if n <> 7 then
    raise exception '0045: % of the 7 composite location/batch foreign keys exist with on delete restrict', n;
  end if;
  -- verify_schema.sql check 21: no bare ON DELETE; and the only cascade is
  -- an asset's events.
  select count(*) into n from pg_constraint c join pg_class r on r.oid = c.conrelid
  where c.contype = 'f' and c.confdeltype = 'a' and r.relnamespace = 'public'::regnamespace
    and r.relname like 'vt\_%';
  if n <> 0 then
    raise exception '0045: % vt_ foreign key(s) have a bare ON DELETE', n;
  end if;
  select string_agg(c.conname, ',') into f from pg_constraint c join pg_class r on r.oid = c.conrelid
  where c.contype = 'f' and c.confdeltype = 'c' and r.relnamespace = 'public'::regnamespace
    and r.relname like 'vt\_%';
  if f is distinct from 'vt_asset_events_asset_id_fkey' then
    raise exception '0045: unexpected ON DELETE CASCADE set: %', f;
  end if;

  -- Indexes the screens, imports and functions rely on.
  select count(*) into n from pg_indexes
  where schemaname = 'public' and indexname in (
    'vt_alert_recipients_email_key', 'vt_warehouses_name_key', 'vt_locations_name_key',
    'vt_locations_warehouse_id_id_key', 'vt_usage_locations_name_key', 'vt_materials_code_key',
    'vt_budget_lines_project_id_material_id_key', 'vt_budget_lines_material_id_idx',
    'vt_import_log_created_at_idx',
    'vt_budget_history_project_material_idx', 'vt_requests_number_key', 'vt_requests_project_id_idx',
    'vt_request_lines_request_id_material_id_key', 'vt_request_lines_material_id_idx',
    'vt_deliveries_line_id_idx', 'vt_batches_no_key', 'vt_batches_material_id_id_key',
    'vt_assets_code_key', 'vt_assets_material_id_idx', 'vt_assets_status_idx',
    'vt_assets_delivery_id_idx', 'vt_movements_material_id_idx', 'vt_movements_batch_id_idx',
    'vt_movements_delivery_id_idx', 'vt_movements_issue_line_id_idx', 'vt_movements_occurred_on_idx',
    'vt_issues_project_issued_on_idx', 'vt_issue_lines_issue_seq_idx', 'vt_issue_lines_material_id_idx',
    'vt_issue_lines_asset_id_idx', 'vt_returns_asset_id_idx', 'vt_returns_project_id_idx',
    'vt_asset_events_asset_created_at_idx', 'vt_audit_log_table_at_idx', 'vt_audit_log_at_idx',
    'vt_audit_log_actor_id_idx');
  if n <> 36 then
    raise exception '0045: % of the 36 vt_ indexes exist', n;
  end if;

  -- Triggers: stamp on 19 tables, audit on 16 (CR-15), projects_vt_audit.
  foreach t in array all_tables loop
    select count(*) into n from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = ('public.' || t)::regclass
      and tgname = t || '_stamp';
    if n <> (case when t = 'vt_audit_log' then 0 else 1 end) then
      raise exception '0045: % has % enabled stamp trigger(s)', t, n;
    end if;
    select count(*) into n from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = ('public.' || t)::regclass
      and tgname = t || '_audit';
    if n <> (case when t = any (log_tables) then 0 else 1 end) then
      raise exception '0045: % has % enabled audit trigger(s)', t, n;
    end if;
  end loop;
  if not exists (
    select 1 from pg_trigger
    where not tgisinternal and tgenabled = 'O' and tgrelid = 'public.projects'::regclass
      and tgname = 'projects_vt_audit'
  ) then
    raise exception '0045: projects_vt_audit trigger is missing or disabled';
  end if;

  -- The bucket and its five policies; no delete policy.
  if not exists (
    select 1 from storage.buckets
    where id = 'vattu' and not public and file_size_limit = 10485760
      and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  ) then
    raise exception '0045: bucket vattu is missing, public, or without its limits';
  end if;
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'vattu\_%';
  if n <> 5 then
    raise exception '0045: storage.objects carries % vattu_ policies, expected 5', n;
  end if;
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and ((policyname = 'vattu_read' and cmd = 'SELECT' and qual like '%vattu%'
          and qual like '%vt_can_read()%')
      or (policyname = 'vattu_materials_insert' and cmd = 'INSERT'
          and with_check like '%materials%' and with_check like '%is_admin()%')
      or (policyname = 'vattu_materials_update' and cmd = 'UPDATE'
          and qual like '%materials%' and qual like '%is_admin()%'
          and with_check like '%materials%' and with_check like '%is_admin()%')
      or (policyname = 'vattu_repairs_insert' and cmd = 'INSERT'
          and with_check like '%repairs%' and with_check like '%vt_is_writer()%')
      or (policyname = 'vattu_repairs_update' and cmd = 'UPDATE'
          and qual like '%repairs%' and qual like '%vt_is_writer()%'
          and with_check like '%repairs%' and with_check like '%vt_is_writer()%'));
  if n <> 5 then
    raise exception '0045: % of the 5 vattu_ storage policies have the expected command and rule', n;
  end if;

  -- Seeds.
  if not exists (
    select 1 from vt_settings
    where id = 1 and default_lead_days = 50 and batch_warn_days = 100 and shortage_warn_days = 30
      and ycxk_warn_days = 30 and not digest_enabled and opening_date is null
  ) or (select count(*) from vt_settings) <> 1 then
    raise exception '0045: the vt_settings row is missing or not at its defaults';
  end if;
  select string_agg(name, '|' order by sort) into f from vt_warehouses where active;
  if f is distinct from 'Kho GG|Kho CAM 1|Kho CAM 2|Kho công ty|KXDVTH|KXKCT1|KXTBTH' then
    raise exception '0045: seeded warehouses are %', f;
  end if;

  -- Behaviour, on probe rows that are rolled back (VTPRB below): stamps,
  -- audit, the request key, the views and the stock helpers.
  begin
    select id into wh from vt_warehouses where name = 'Kho GG';
    insert into projects (name, code) values ('0045 probe', '__0045_probe_' || suffix)
      returning id into prj;
    insert into vt_materials (code, name, grp, unit) values ('__0045_probe_' || suffix, 'probe', 'VTTH', 'kg')
      returning id into mat;
    if not exists (
      select 1 from vt_audit_log
      where table_name = 'vt_materials' and row_id = mat::text and op = 'INSERT'
        and old_row is null and new_row ->> 'code' = '__0045_probe_' || suffix
    ) then
      raise exception '0045: inserting a material wrote no audit row';
    end if;
    -- A write that changes nothing but stamps is not audited.
    update vt_materials set name = name where id = mat;
    update vt_materials set updated_at = now() where id = mat;
    select count(*) into n from vt_audit_log where table_name = 'vt_materials' and row_id = mat::text;
    if n <> 1 then
      raise exception '0045: a no-op material update was audited (% rows)', n;
    end if;
    update vt_materials set warn_threshold = 2 where id = mat;
    if not exists (
      select 1 from vt_audit_log
      where table_name = 'vt_materials' and row_id = mat::text and op = 'UPDATE'
        and old_row ->> 'warn_threshold' is null and (new_row ->> 'warn_threshold')::numeric = 2
    ) then
      raise exception '0045: updating a material wrote no audit row';
    end if;

    insert into vt_budget_lines (project_id, material_id, qty) values (prj, mat, 10);
    insert into vt_requests (number, project_id, request_date)
      values ('0045  Probe ' || suffix, prj, today) returning id into req;
    if (select number_key from vt_requests where id = req) is distinct from '0045 probe ' || suffix then
      raise exception '0045: vt_requests.number_key does not normalise the number';
    end if;
    update vt_requests set number = number where id = req;
    select count(*) into n from vt_audit_log where table_name = 'vt_requests' and row_id = req::text;
    if n <> 1 then
      raise exception '0045: a no-op request update was audited (% rows)', n;
    end if;
    insert into vt_request_lines (request_id, material_id, seq, qty, need_by)
      values (req, mat, 1, 8, today) returning id into rline;
    insert into vt_deliveries (line_id, delivered_on, qty, warehouse_id)
      values (rline, today, 5, wh) returning id into dlv;
    perform vt_lock_materials(array[mat, null, mat]);
    insert into vt_movements (kind, material_id, warehouse_id, qty, occurred_on, project_id, delivery_id)
      values ('putaway', mat, wh, 3, today, prj, dlv);

    if not exists (
      select 1 from vt_line_progress
      where line_id = rline and delivered = 5 and last_delivered_on = today and delivery_count = 1
        and put_away = 3 and places = 'Kho GG'
    ) then
      raise exception '0045: vt_line_progress is wrong for the probe line';
    end if;
    if not exists (
      select 1 from vt_pending_putaway
      where delivery_id = dlv and line_id = rline and request_id = req and project_id = prj
        and material_id = mat and warehouse_id = wh and qty = 5 and put_away = 3 and remaining = 2
    ) then
      raise exception '0045: vt_pending_putaway is wrong for the probe delivery';
    end if;
    if not exists (
      select 1 from vt_stock
      where material_id = mat and warehouse_id = wh and location_id is null and batch_id is null
        and qty = 3 and first_in_on = today
    ) then
      raise exception '0045: vt_stock is wrong for the probe material';
    end if;
    if vt_stock_at(mat, wh, null, null) <> 3 or vt_material_stock(mat) <> 3 then
      raise exception '0045: vt_stock_at() or vt_material_stock() is wrong';
    end if;
    if not exists (select 1 from vt_material_list where id = mat and in_use and opening_qty = 0) then
      raise exception '0045: vt_material_list is wrong for the probe material';
    end if;
    select count(*) into n from vt_project_material
    where project_id = prj and material_id = mat and budget = 10 and requested = 8 and delivered = 5
      and undelivered = 3 and stored = 3 and issued = 0 and returned = 0;
    if n <> 1 then
      raise exception '0045: vt_project_material is wrong for the probe pair';
    end if;
    select count(*) into n from vt_project_material_between(today + 1, null)
    where project_id = prj and material_id = mat and budget = 10 and requested = 0 and delivered = 0
      and undelivered = 0 and stored = 0;
    if n <> 1 then
      raise exception '0045: vt_project_material_between() does not bound by date';
    end if;

    perform vt_assert_no_negative(array[mat], 'Không đủ tồn');
    insert into vt_movements (kind, material_id, warehouse_id, qty, occurred_on)
      values ('adjust', mat, wh, -5, today);
    msg := null;
    begin
      perform vt_assert_no_negative(array[mat], 'Không đủ tồn (probe)');
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Không đủ tồn (probe)' then
      raise exception '0045: vt_assert_no_negative() let a negative stock row pass (%)', msg;
    end if;

    -- projects: audited only when a Vật tư column changes (B46).
    update projects set name = '0045 probe renamed' where id = prj;
    select count(*) into n from vt_audit_log where table_name = 'projects' and row_id = prj::text;
    if n <> 0 then
      raise exception '0045: a projects update outside the Vật tư columns was audited';
    end if;
    update projects set manager = 'Probe' where id = prj;
    if not exists (
      select 1 from vt_audit_log
      where table_name = 'projects' and row_id = prj::text and op = 'UPDATE'
        and old_row ->> 'manager' is null and new_row ->> 'manager' = 'Probe'
        and new_row ? 'active' and not (new_row ? 'created_at')
    ) then
      raise exception '0045: a projects manager change was not audited';
    end if;

    raise exception using errcode = 'VTPRB', message = '0045 probe rolled back';
  exception when sqlstate 'VTPRB' then
    null;
  end;
end $$;
