-- 0043: a fourth role, storekeeper ("Thủ kho"), for the Vật tư module
-- (spec 2026-12-05-vattu §1 VT-ROLE-1, VT-ROLE-4; contract §1).
--
-- The storekeeper runs the warehouse: receiving, put-away, issues, returns.
-- It signs in like a GS or a Visitor (a login and a password made by the
-- admin-users Edge Function), holds no project membership, and never sees the
-- paint or Piping screens. Its Vật tư rights come later, from 0045's
-- predicates (`vt_is_writer()` reads `is_storekeeper()` from here).
--
-- WHAT CHANGES FOR A DEPLOYED APP: nothing it can notice. No profile is a
-- storekeeper until the admin makes one, and the deployed app cannot make one
-- (its Edge Function refuses the role). The constraint only widens; the two
-- 0037 name checks keep their behaviour for gs and viewer exactly and add the
-- storekeeper to the same one-person-one-name rule. No table, column, policy
-- or grant on a table changes.
--
--   * `my_projects()` / `my_works()` are NOT touched: a storekeeper has no
--     membership, so every paint and Piping read policy gives it nothing, which
--     is what VT-ROLE-1 asks.
--   * `coworker_names()` is NOT touched: the storekeeper reads names through
--     0045's `vt_people()`.
--
-- Deploy order: 0043 → admin-users redeploy → app (the Vật tư release goes
-- 0043 → admin-users redeploy → 0044 → 0045-0049 → app). The Edge Function
-- before this migration fails a storekeeper create with `profiles_role_check`
-- (23514), and so does the app before it; this migration first is safe for
-- both the deployed function and the deployed app.

-- ---------------------------------------------------------------------------
-- 1. The role.
-- ---------------------------------------------------------------------------
alter table profiles drop constraint profiles_role_check;
alter table profiles
  add constraint profiles_role_check check (role in ('admin', 'gs', 'viewer', 'storekeeper'));

-- ---------------------------------------------------------------------------
-- 2. The predicate, the shape of is_gs() (0028) and is_viewer() (0034).
-- ---------------------------------------------------------------------------
create or replace function is_storekeeper()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'storekeeper' and active
  );
$$;

-- Functions are executable by PUBLIC unless told otherwise (see 0022, 0028).
revoke all on function is_storekeeper() from public, anon;
grant execute on function is_storekeeper() to authenticated;

comment on function is_storekeeper() is
  'Vật tư (0043): the caller is an active storekeeper (Thủ kho).';

-- ---------------------------------------------------------------------------
-- 3. One person, one name (0037) covers the storekeeper too.
-- ---------------------------------------------------------------------------
-- The bodies are 0037's verbatim but for the role list, in the early return
-- and in both holder lookups: a storekeeper is an account on the Nhân lực
-- list, so it may share a name with no other account (hidden included) and,
-- while visible, with no employee. `create or replace` keeps the oid, the
-- owner, the grants and both triggers.
create or replace function employees_assert_unique_name()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  name_key text := lower(btrim(new.full_name));
begin
  -- Only an admin, the service role (the admin-users Edge Function) or a SQL
  -- session may write this table's names. anon and every other signed-in
  -- session are refused here, before a name is looked up, with the same
  -- 42501 and message RLS gives them -- so the answer is identical for a name
  -- that exists and one that does not (review I-1) -- and a security definer
  -- function they call cannot write around the rule either (N-1). `role` is
  -- the role PostgREST set for the request; security definer changes the
  -- user, not that setting.
  if current_setting('role', true) in ('anon', 'authenticated') and not is_admin() then
    raise exception 'new row violates row-level security policy for table "employees"'
      using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtext('nhan_luc_person_name'), hashtext(name_key));
  if exists (
    select 1 from profiles p
    where p.role in ('gs', 'viewer', 'storekeeper')
      and not p.hidden
      and lower(btrim(p.full_name)) = name_key
  ) then
    raise exception 'duplicate_person_name: % is already the name of an account', new.full_name
      using errcode = 'PPDUP', detail = 'account';
  end if;
  return new;
end;
$$;

create or replace function profiles_assert_unique_name()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  name_key text := lower(btrim(new.full_name));
  holder_hidden boolean;
  holder_active boolean;
begin
  if new.role not in ('gs', 'viewer', 'storekeeper') then
    return new;
  end if;
  -- Only an admin, the service role (the admin-users Edge Function) or a SQL
  -- session may write this table's names. anon and every other signed-in
  -- session are refused here, before a name is looked up, with the same
  -- 42501 and message RLS gives them -- so the answer is identical for a name
  -- that exists and one that does not (review I-1) -- and a security definer
  -- function they call cannot write around the rule either (N-1). `role` is
  -- the role PostgREST set for the request; security definer changes the
  -- user, not that setting.
  if current_setting('role', true) in ('anon', 'authenticated') and not is_admin() then
    raise exception 'new row violates row-level security policy for table "profiles"'
      using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtext('nhan_luc_person_name'), hashtext(name_key));
  select p.hidden into holder_hidden from profiles p
  where p.id <> new.id
    and p.role in ('gs', 'viewer', 'storekeeper')
    and lower(btrim(p.full_name)) = name_key
  order by p.hidden
  limit 1;
  if found then
    raise exception 'duplicate_person_name: % is already the name of an account', new.full_name
      using errcode = 'PPDUP', detail = case when holder_hidden then 'hidden_account' else 'account' end;
  end if;
  if not new.hidden then
    select e.active into holder_active from employees e
    where lower(btrim(e.full_name)) = name_key
    limit 1;
    if found then
      raise exception 'duplicate_person_name: % is already the name of an employee', new.full_name
        using errcode = 'PPDUP', detail = case when holder_active then 'employee' else 'retired_employee' end;
    end if;
  end if;
  return new;
end;
$$;

comment on function employees_assert_unique_name() is
  'Nhân lực (0037, 0043): tên nhân viên không trùng tên tài khoản GS/Visitor/Thủ kho đang hiện. So sánh lower(btrim()).';
comment on function profiles_assert_unique_name() is
  'Nhân lực (0037, 0043): tên tài khoản GS/Visitor/Thủ kho không trùng tài khoản GS/Visitor/Thủ kho khác (kể cả đã ẩn), và khi đang hiện thì không trùng tên nhân viên.';

-- ---------------------------------------------------------------------------
-- 4. Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n int;
  def text;
begin
  -- The constraint: one, named, the four roles and nothing else.
  select count(*), max(pg_get_constraintdef(oid)) into n, def from pg_constraint
  where conrelid = 'public.profiles'::regclass and conname = 'profiles_role_check' and contype = 'c';
  if n <> 1 then
    raise exception '0043: expected exactly one profiles_role_check, found %', n;
  end if;
  if def not like '%''admin''%' or def not like '%''gs''%' or def not like '%''viewer''%'
     or def not like '%''storekeeper''%'
     or (length(def) - length(replace(def, '''::text', ''))) / length('''::text') <> 4 then
    raise exception '0043: profiles_role_check is not exactly admin, gs, viewer, storekeeper (%)', def;
  end if;

  -- is_storekeeper(): one overload, the shape of is_viewer(), the right check.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'is_storekeeper';
  if n <> 1 then
    raise exception '0043: expected exactly one is_storekeeper overload, found %', n;
  end if;
  if not exists (
    select 1 from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'is_storekeeper'
      and pronargs = 0 and prorettype = 'boolean'::regtype
      and prosecdef and provolatile = 's' and prolang = (select oid from pg_language where lanname = 'sql')
      and proconfig @> array['search_path=public, pg_temp']
      and prosrc like '%where id = auth.uid() and role = ''storekeeper'' and active%'
  ) then
    raise exception '0043: is_storekeeper() is not a stable pinned security definer sql function checking an active storekeeper';
  end if;
  if has_function_privilege('anon', 'public.is_storekeeper()', 'execute') then
    raise exception '0043: anon can execute is_storekeeper()';
  end if;
  if not has_function_privilege('authenticated', 'public.is_storekeeper()', 'execute') then
    raise exception '0043: authenticated cannot execute is_storekeeper()';
  end if;

  -- The two 0037 name checks: still pinned definers, still guarded, still
  -- raising PPDUP, and every role list names the storekeeper -- the early
  -- return and both holder lookups. No list of the old two roles is left.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname in ('employees_assert_unique_name', 'profiles_assert_unique_name')
    and prosecdef and proconfig @> array['search_path=public, pg_temp']
    and pronargs = 0
    and prosrc like '%current_setting(''role'', true) in (''anon'', ''authenticated'') and not is_admin() then%'
    and prosrc like '%errcode = ''insufficient_privilege''%'
    and prosrc like '%PPDUP%' and prosrc like '%duplicate_person_name%'
    and prosrc not like '%(''gs'', ''viewer'')%';
  if n <> 2 then
    raise exception '0043: % of the 2 name checks are pinned, guarded, PPDUP-raising definers with no gs/viewer-only list', n;
  end if;
  if not exists (
    select 1 from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'employees_assert_unique_name'
      and prosrc like '%where p.role in (''gs'', ''viewer'', ''storekeeper'')%'
  ) then
    raise exception '0043: employees_assert_unique_name does not look up storekeeper accounts';
  end if;
  if not exists (
    select 1 from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'profiles_assert_unique_name'
      and prosrc like '%if new.role not in (''gs'', ''viewer'', ''storekeeper'') then%'
      and prosrc like '%and p.role in (''gs'', ''viewer'', ''storekeeper'')%'
  ) then
    raise exception '0043: profiles_assert_unique_name does not check storekeeper accounts in its early return and holder lookup';
  end if;

  -- Both triggers survived the replace, enabled, on the same events.
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.employees'::regclass and tgname = 'employees_assert_unique_name'
      and not tgisinternal and tgenabled = 'O'
      and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE OF full_name ON %employees FOR EACH ROW%'
  ) then
    raise exception '0043: employees_assert_unique_name trigger is missing, disabled, or changed';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.profiles'::regclass and tgname = 'profiles_assert_unique_name'
      and not tgisinternal and tgenabled = 'O'
      and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE OF full_name, role, hidden ON %profiles FOR EACH ROW%'
  ) then
    raise exception '0043: profiles_assert_unique_name trigger is missing, disabled, or changed';
  end if;

  -- anon still holds nothing new: no insert on profiles (0037), no predicate.
  if has_table_privilege('anon', 'public.profiles', 'insert')
     or has_table_privilege('authenticated', 'public.profiles', 'insert') then
    raise exception '0043: anon or authenticated holds INSERT on profiles';
  end if;

  -- The data obeys the widened rule.
  select count(*) into n from (
    select 1 from public.profiles
    where role in ('gs', 'viewer', 'storekeeper')
    group by lower(btrim(full_name))
    having count(*) > 1
  ) d;
  if n <> 0 then
    raise exception '0043: % name(s) are shared by several GS/Visitor/Thủ kho accounts', n;
  end if;
  select count(*) into n from public.employees e
  join public.profiles p
    on lower(btrim(p.full_name)) = lower(btrim(e.full_name))
   and p.role in ('gs', 'viewer', 'storekeeper') and not p.hidden;
  if n <> 0 then
    raise exception '0043: % employee(s) share a name with a visible account', n;
  end if;
end $$;
