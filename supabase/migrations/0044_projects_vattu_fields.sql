-- 0044: projects carry the Vật tư facts (spec 2026-12-05-vattu §3, §7 VT-PRJ-1/2,
-- §21 R-INACTIVE; contract §1).
--
-- The materials module lists every project with its Giám sát trưởng, its
-- start and end dates and a status, Đang hoạt động or Ngưng. Those are facts
-- of the project itself, shared by the paint tracker, Piping and Vật tư, so
-- they live on `projects` rather than in a vt_ side table: four nullable or
-- defaulted columns and one check, nothing else.
--
--   * manager     Giám sát trưởng, free text (a name, not an account: the
--                 Excel DIM_DuAN carries a name, and the person may have no
--                 login at all).
--   * start_date  Ngày bắt đầu; end_date Ngày kết thúc. Either may be
--                 missing; when both are set, the end is not before the start.
--   * active      Đang hoạt động (true) / Ngưng (false). A display filter, not
--                 an access rule: no policy reads it, so a Ngưng project's
--                 rows stay readable and writable exactly as before (R-INACTIVE
--                 hides it from input selects in the app, nothing more).
--
-- WHAT CHANGES FOR A DEPLOYED APP: nothing. Every existing project gets
-- active = true and nulls elsewhere; every client select names its columns,
-- and `createProject` / `updateProject` send only name and code, so the
-- defaults fill the new columns on insert. No policy, function, trigger or
-- grant changes here (0045 adds the Vật tư audit trigger on projects).
--
-- Deploy order: 0043 -> admin-users redeploy -> 0044 -> 0045-0049 -> app.
-- 0045 reads these columns (vt_projects(), projects_vt_audit), so 0044 goes
-- first; the 3.0.0 app reads `active` on its project lists, so it goes after.

alter table projects add column manager text;
alter table projects add column start_date date;
alter table projects add column end_date date;
alter table projects add column active boolean not null default true;
alter table projects
  add constraint projects_vt_dates_check
  check (start_date is null or end_date is null or end_date >= start_date);

comment on column projects.manager is
  'Vật tư (0044): Giám sát trưởng, as a name. Null when not recorded.';
comment on column projects.start_date is
  'Vật tư (0044): Ngày bắt đầu. Null when not recorded.';
comment on column projects.end_date is
  'Vật tư (0044): Ngày kết thúc; not before start_date (projects_vt_dates_check). Null when not recorded.';
comment on column projects.active is
  'Vật tư (0044): Đang hoạt động (true) / Ngưng (false). A display filter for input selects (R-INACTIVE); no policy reads it.';

-- ---------------------------------------------------------------------------
-- Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n int;
  def text;
begin
  -- The four columns, with the types, nullability and default asked for.
  select count(*) into n from information_schema.columns
  where table_schema = 'public' and table_name = 'projects'
    and (
      (column_name = 'manager' and data_type = 'text' and is_nullable = 'YES' and column_default is null)
      or (column_name = 'start_date' and data_type = 'date' and is_nullable = 'YES' and column_default is null)
      or (column_name = 'end_date' and data_type = 'date' and is_nullable = 'YES' and column_default is null)
      or (column_name = 'active' and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'true')
    );
  if n <> 4 then
    raise exception '0044: % of the 4 projects columns (manager, start_date, end_date, active) have the expected shape', n;
  end if;

  -- The dates check: one, named, the rule asked for.
  select count(*), max(pg_get_constraintdef(oid)) into n, def from pg_constraint
  where conrelid = 'public.projects'::regclass and conname = 'projects_vt_dates_check' and contype = 'c';
  if n <> 1 then
    raise exception '0044: expected exactly one projects_vt_dates_check, found %', n;
  end if;
  if def not like '%start_date IS NULL%' or def not like '%end_date IS NULL%'
     or def not like '%end_date >= start_date%' then
    raise exception '0044: projects_vt_dates_check is not (start_date null or end_date null or end_date >= start_date): %', def;
  end if;

  -- Every existing project is Đang hoạt động: nothing disappears from a select.
  select count(*) into n from public.projects where not active;
  if n <> 0 then
    raise exception '0044: % project(s) are not active right after the column was added', n;
  end if;

  -- No policy change: still exactly the two of 0006.
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'projects';
  if n <> 2 or not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'projects' and policyname = 'projects_admin_all'
  ) or not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'projects' and policyname = 'projects_member_read'
  ) then
    raise exception '0044: projects policies are not exactly projects_admin_all and projects_member_read (% found)', n;
  end if;
end $$;
