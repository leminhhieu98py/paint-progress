-- 0053: a fifth role, contractor ("Nhà thầu"), for the Gói thầu module
-- (spec 2026-12-14-goithau §1 GT-ROLE-1, GT-ROLE-5, GT-ROLE-7; §15 R-ISO,
-- R-ROLECHG; contract §1.1, CR-1, CR-2).
--
-- The contractor updates the progress of the Gói thầu packages it is given
-- and reads nothing else. It signs in like a Thủ kho (a login and a password
-- made by the admin-users Edge Function, called from Gói thầu › Nhà thầu),
-- holds no project membership, and is never converted to or from another
-- role. Its Gói thầu rights come later, from 0054's `gt_my_packages()`.
--
-- Everything else in the database already gives it nothing: every policy and
-- definer read keys on is_admin(), is_gs(), is_viewer(), my_projects() /
-- my_works() (membership) or vt_can_read() (an explicit role list without
-- contractor). This migration closes the rest (R-ISO):
--
--   * employees_read admitted any signed-in session; it now refuses a
--     contractor account (L1), locked or not. Exactly the same rows for every
--     other role.
--   * coworker_names() returned every admin's name to anyone; it now returns
--     nothing to a contractor account (L2), locked or not. Unchanged for every
--     other role.
--   These two exclusions use is_contractor_account(), which ignores `active`
--   (AM-4): a LOCKED contractor still holds a valid token for up to an hour,
--   and `not is_contractor()` -- active contractors only -- would let it read
--   both again. is_contractor() stays the predicate of what a contractor may
--   DO or read in Gói thầu (0054), which needs an active one.
--   * the two 0037/0043 name checks cover the contractor: one person, one
--     name, across GS/Visitor/Thủ kho/Nhà thầu accounts and employees (L3, L4).
--   * a contractor profile can never be written into project_members or
--     work_members (P1): a membership row would make my_projects() /
--     my_works() hand it every paint and Piping read of that project. This
--     replaces R-ISO's "the Edge Function removes memberships" (CR-2): no
--     account becomes a contractor, and create never adds one.
--   * a role change to or from contractor is refused (R-ROLECHG, CR-1), for
--     every writer -- the Edge Function, the service role, a SQL session. The
--     Edge Function refuses it too; a manual fix disables this trigger.
--
-- `my_projects()`, `my_works()` and every other policy and function are NOT
-- touched.
--
-- WHAT CHANGES FOR A DEPLOYED APP: nothing it can notice. No profile is a
-- contractor until the admin makes one, and the deployed app cannot make one
-- (its Edge Function refuses the role). The constraint only widens; employees
-- and coworker_names() read the same rows for admin, gs, viewer and
-- storekeeper. anon reads no employee either way, but HOW changes: the
-- policy now calls is_contractor_account(), which anon may not execute (like
-- vt_can_read() on the vt_ tables), and PostgreSQL checks that right when it
-- prepares the policy expression, before `auth.uid() is not null` is
-- evaluated -- so anon is expected to get 42501 (permission denied for
-- function is_contractor_account) where it got 0 rows. The verify block
-- probes it as anon, accepts 0 rows or 42501 (both read nothing), and says
-- which one this database gave in a NOTICE.
--
-- Deploy order for the 4.0.0 release:
--   0053 -> admin-users redeploy -> 0054 -> 0055 -> 0056 -> app.
-- The Edge Function or the app before this migration fails a contractor
-- create with `profiles_role_check` (23514); this migration first is safe for
-- both the deployed function and the deployed app.

-- ---------------------------------------------------------------------------
-- 1. The role.
-- ---------------------------------------------------------------------------
alter table profiles drop constraint profiles_role_check;
alter table profiles
  add constraint profiles_role_check check (role in ('admin', 'gs', 'viewer', 'storekeeper', 'contractor'));

-- ---------------------------------------------------------------------------
-- 2. The predicate, the shape of is_storekeeper() (0043).
-- ---------------------------------------------------------------------------
create or replace function is_contractor()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'contractor' and active
  );
$$;

-- Functions are executable by PUBLIC unless told otherwise (see 0022, 0028).
revoke all on function is_contractor() from public, anon;
grant execute on function is_contractor() to authenticated;

comment on function is_contractor() is
  'Gói thầu (0053): the caller is an active contractor (Nhà thầu).';

-- Any contractor account, active or locked (AM-4): what the exclusions below
-- key on, so locking a contractor never gives it back what it was refused.
create or replace function is_contractor_account()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'contractor'
  );
$$;

revoke all on function is_contractor_account() from public, anon;
grant execute on function is_contractor_account() to authenticated;

comment on function is_contractor_account() is
  'Gói thầu (0053): the caller is a contractor (Nhà thầu) account, active or locked; the exclusions of employees_read and coworker_names() use it.';

-- ---------------------------------------------------------------------------
-- 3. One person, one name (0037, 0043) covers the contractor too (L3, L4).
-- ---------------------------------------------------------------------------
-- The bodies are 0043's verbatim but for the role list, in the early return
-- and in both holder lookups: a contractor is an account on the Nhân lực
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
    where p.role in ('gs', 'viewer', 'storekeeper', 'contractor')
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
  if new.role not in ('gs', 'viewer', 'storekeeper', 'contractor') then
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
    and p.role in ('gs', 'viewer', 'storekeeper', 'contractor')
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
  'Nhân lực (0037, 0043, 0053): tên nhân viên không trùng tên tài khoản GS/Visitor/Thủ kho/Nhà thầu đang hiện. So sánh lower(btrim()).';
comment on function profiles_assert_unique_name() is
  'Nhân lực (0037, 0043, 0053): tên tài khoản GS/Visitor/Thủ kho/Nhà thầu không trùng tài khoản GS/Visitor/Thủ kho/Nhà thầu khác (kể cả đã ẩn), và khi đang hiện thì không trùng tên nhân viên.';

-- ---------------------------------------------------------------------------
-- 4. The employee roster: every signed-in session but a contractor (L1).
-- ---------------------------------------------------------------------------
-- `not is_contractor_account()` rather than a positive role list: the old
-- policy admitted any session with a uid, an inactive profile included, and
-- every existing role must keep exactly that. A locked contractor stays out.
drop policy employees_read on employees;
create policy employees_read on employees
  for select using (auth.uid() is not null and not is_contractor_account());

-- ---------------------------------------------------------------------------
-- 5. Names beside a note: nothing for a contractor (L2).
-- ---------------------------------------------------------------------------
-- 0034's body inside `not is_contractor_account() and (...)`. Same signature and
-- attributes, so `create or replace` keeps the grants of 0022.
create or replace function coworker_names()
returns table (id uuid, full_name text)
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select p.id, p.full_name
  from profiles p
  where not is_contractor_account()
    and (
      p.role = 'admin'
      or is_viewer()
      or p.id in (
        select pm2.user_id
        from project_members pm1
        join project_members pm2 on pm2.project_id = pm1.project_id
        where pm1.user_id = auth.uid()
      )
    );
$$;

-- ---------------------------------------------------------------------------
-- 6. No membership for a contractor (P1, R-ISO, CR-2).
-- ---------------------------------------------------------------------------
-- Security definer: it reads the profile whatever the writer may read -- the
-- admin through RLS, the Edge Function as the service role.
create or replace function memberships_refuse_contractor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from profiles where id = new.user_id and role = 'contractor') then
    raise exception 'Tài khoản Nhà thầu không được gán vào dự án';
  end if;
  return new;
end;
$$;

revoke all on function memberships_refuse_contractor() from public, anon, authenticated;

comment on function memberships_refuse_contractor() is
  'Gói thầu (0053): refuses a project_members / work_members row for a contractor (Nhà thầu) profile, which would make my_projects() / my_works() grant it paint and Piping reads.';

create trigger project_members_refuse_contractor
  before insert or update of user_id on project_members
  for each row execute function memberships_refuse_contractor();

create trigger work_members_refuse_contractor
  before insert or update of user_id on work_members
  for each row execute function memberships_refuse_contractor();

-- ---------------------------------------------------------------------------
-- 7. A contractor stays a contractor; nothing becomes one (R-ROLECHG, CR-1).
-- ---------------------------------------------------------------------------
-- Only create makes a contractor (an insert, never refused here). This also
-- covers "no role change to contractor while memberships exist": the change
-- itself is refused. The trigger's WHEN already narrows it to such a change;
-- the body says the same, so the function cannot refuse anything else.
create or replace function profiles_lock_contractor_role()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if old.role is distinct from new.role and 'contractor' in (old.role, new.role) then
    raise exception 'Không đổi được phân quyền của tài khoản Nhà thầu';
  end if;
  return new;
end;
$$;

revoke all on function profiles_lock_contractor_role() from public, anon, authenticated;

comment on function profiles_lock_contractor_role() is
  'Gói thầu (0053): refuses every role change to or from contractor (Nhà thầu), whoever writes it; a contractor account is made by admin-users create.';

create trigger profiles_lock_contractor_role
  before update of role on profiles
  for each row
  when (old.role is distinct from new.role and 'contractor' in (old.role, new.role))
  execute function profiles_lock_contractor_role();

-- ---------------------------------------------------------------------------
-- 8. Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n int;
  def text;
  msg text;
  migrator text := current_user;
  suffix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  nt_id uuid := gen_random_uuid();
  vw_id uuid := gen_random_uuid();
begin
  -- The constraint: one, named, the five roles and nothing else.
  select count(*), max(pg_get_constraintdef(oid)) into n, def from pg_constraint
  where conrelid = 'public.profiles'::regclass and conname = 'profiles_role_check' and contype = 'c';
  if n <> 1 then
    raise exception '0053: expected exactly one profiles_role_check, found %', n;
  end if;
  if def not like '%''admin''%' or def not like '%''gs''%' or def not like '%''viewer''%'
     or def not like '%''storekeeper''%' or def not like '%''contractor''%'
     or (length(def) - length(replace(def, '''::text', ''))) / length('''::text') <> 5 then
    raise exception '0053: profiles_role_check is not exactly admin, gs, viewer, storekeeper, contractor (%)', def;
  end if;

  -- is_contractor(): one overload, the shape of is_storekeeper(), the right check.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'is_contractor';
  if n <> 1 then
    raise exception '0053: expected exactly one is_contractor overload, found %', n;
  end if;
  if not exists (
    select 1 from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'is_contractor'
      and pronargs = 0 and prorettype = 'boolean'::regtype
      and prosecdef and provolatile = 's' and prolang = (select oid from pg_language where lanname = 'sql')
      and proconfig @> array['search_path=public, pg_temp']
      and prosrc like '%where id = auth.uid() and role = ''contractor'' and active%'
  ) then
    raise exception '0053: is_contractor() is not a stable pinned security definer sql function checking an active contractor';
  end if;
  if has_function_privilege('anon', 'public.is_contractor()', 'execute') then
    raise exception '0053: anon can execute is_contractor()';
  end if;
  if not has_function_privilege('authenticated', 'public.is_contractor()', 'execute') then
    raise exception '0053: authenticated cannot execute is_contractor()';
  end if;

  -- is_contractor_account(): one overload, the same shape, any contractor
  -- account -- no `active` in it (AM-4).
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'is_contractor_account';
  if n <> 1 then
    raise exception '0053: expected exactly one is_contractor_account overload, found %', n;
  end if;
  if not exists (
    select 1 from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'is_contractor_account'
      and pronargs = 0 and prorettype = 'boolean'::regtype
      and prosecdef and provolatile = 's' and prolang = (select oid from pg_language where lanname = 'sql')
      and proconfig @> array['search_path=public, pg_temp']
      and prosrc like '%where id = auth.uid() and role = ''contractor''%'
      and prosrc not like '%active%'
  ) then
    raise exception '0053: is_contractor_account() is not a stable pinned security definer sql function checking any contractor account';
  end if;
  if has_function_privilege('anon', 'public.is_contractor_account()', 'execute') then
    raise exception '0053: anon can execute is_contractor_account()';
  end if;
  if not has_function_privilege('authenticated', 'public.is_contractor_account()', 'execute') then
    raise exception '0053: authenticated cannot execute is_contractor_account()';
  end if;

  -- The two name checks: still pinned definers, still guarded, still raising
  -- PPDUP, and every role list names the contractor -- the early return and
  -- both holder lookups. No list without the contractor is left.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname in ('employees_assert_unique_name', 'profiles_assert_unique_name')
    and prosecdef and proconfig @> array['search_path=public, pg_temp']
    and pronargs = 0
    and prosrc like '%current_setting(''role'', true) in (''anon'', ''authenticated'') and not is_admin() then%'
    and prosrc like '%errcode = ''insufficient_privilege''%'
    and prosrc like '%PPDUP%' and prosrc like '%duplicate_person_name%'
    and prosrc not like '%(''gs'', ''viewer'')%'
    and prosrc not like '%(''gs'', ''viewer'', ''storekeeper'')%';
  if n <> 2 then
    raise exception '0053: % of the 2 name checks are pinned, guarded, PPDUP-raising definers with no list lacking the contractor', n;
  end if;
  if not exists (
    select 1 from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'employees_assert_unique_name'
      and prosrc like '%where p.role in (''gs'', ''viewer'', ''storekeeper'', ''contractor'')%'
  ) then
    raise exception '0053: employees_assert_unique_name does not look up contractor accounts';
  end if;
  if not exists (
    select 1 from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'profiles_assert_unique_name'
      and prosrc like '%if new.role not in (''gs'', ''viewer'', ''storekeeper'', ''contractor'') then%'
      and prosrc like '%and p.role in (''gs'', ''viewer'', ''storekeeper'', ''contractor'')%'
  ) then
    raise exception '0053: profiles_assert_unique_name does not check contractor accounts in its early return and holder lookup';
  end if;

  -- Both 0037 triggers survived the replace, enabled, on the same events.
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.employees'::regclass and tgname = 'employees_assert_unique_name'
      and not tgisinternal and tgenabled = 'O'
      and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE OF full_name ON %employees FOR EACH ROW%'
  ) then
    raise exception '0053: employees_assert_unique_name trigger is missing, disabled, or changed';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.profiles'::regclass and tgname = 'profiles_assert_unique_name'
      and not tgisinternal and tgenabled = 'O'
      and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE OF full_name, role, hidden ON %profiles FOR EACH ROW%'
  ) then
    raise exception '0053: profiles_assert_unique_name trigger is missing, disabled, or changed';
  end if;

  -- employees_read: one select policy, refusing any contractor account.
  select count(*) into n from pg_policy
  where polrelid = 'public.employees'::regclass and polname = 'employees_read'
    and polcmd = 'r' and polpermissive
    and pg_get_expr(polqual, polrelid) ilike '%auth.uid() is not null%'
    and pg_get_expr(polqual, polrelid) ilike '%not is_contractor_account()%';
  if n <> 1 then
    raise exception '0053: employees_read is not the one select policy refusing a contractor account';
  end if;

  -- coworker_names(): refuses any contractor account, still a pinned definer, same grants.
  if not exists (
    select 1 from pg_proc
    where oid = 'public.coworker_names()'::regprocedure
      and prosecdef and provolatile = 's' and proconfig @> array['search_path=public, pg_temp']
      and prosrc like '%not is_contractor_account()%'
  ) then
    raise exception '0053: coworker_names() is not a stable pinned definer refusing a contractor account';
  end if;
  if has_function_privilege('anon', 'public.coworker_names()', 'execute')
     or not has_function_privilege('authenticated', 'public.coworker_names()', 'execute') then
    raise exception '0053: coworker_names() has the wrong grants';
  end if;

  -- The three new triggers, enabled, on the right events; their functions
  -- pinned and callable by no client.
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.project_members'::regclass and tgname = 'project_members_refuse_contractor'
      and not tgisinternal and tgenabled = 'O'
      and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE OF user_id ON %project_members FOR EACH ROW EXECUTE FUNCTION %memberships_refuse_contractor()'
  ) then
    raise exception '0053: project_members_refuse_contractor trigger is missing, disabled, or changed';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.work_members'::regclass and tgname = 'work_members_refuse_contractor'
      and not tgisinternal and tgenabled = 'O'
      and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE OF user_id ON %work_members FOR EACH ROW EXECUTE FUNCTION %memberships_refuse_contractor()'
  ) then
    raise exception '0053: work_members_refuse_contractor trigger is missing, disabled, or changed';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.profiles'::regclass and tgname = 'profiles_lock_contractor_role'
      and not tgisinternal and tgenabled = 'O'
      and pg_get_triggerdef(oid) like '%BEFORE UPDATE OF role ON %profiles FOR EACH ROW WHEN %contractor% EXECUTE FUNCTION %profiles_lock_contractor_role()'
  ) then
    raise exception '0053: profiles_lock_contractor_role trigger is missing, disabled, or changed';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = 'public.memberships_refuse_contractor()'::regprocedure
      and prosecdef and proconfig @> array['search_path=public, pg_temp']
  ) or not exists (
    select 1 from pg_proc
    where oid = 'public.profiles_lock_contractor_role()'::regprocedure
      and proconfig @> array['search_path=public, pg_temp']
  ) then
    raise exception '0053: a trigger function is not pinned (or the membership guard is not a definer)';
  end if;
  if has_function_privilege('authenticated', 'public.memberships_refuse_contractor()', 'execute')
     or has_function_privilege('anon', 'public.memberships_refuse_contractor()', 'execute')
     or has_function_privilege('authenticated', 'public.profiles_lock_contractor_role()', 'execute')
     or has_function_privilege('anon', 'public.profiles_lock_contractor_role()', 'execute') then
    raise exception '0053: a client can execute a trigger function';
  end if;

  -- anon and authenticated still hold no insert on profiles (0037).
  if has_table_privilege('anon', 'public.profiles', 'insert')
     or has_table_privilege('authenticated', 'public.profiles', 'insert') then
    raise exception '0053: anon or authenticated holds INSERT on profiles';
  end if;

  -- The data obeys the widened rule, and no contractor holds a membership.
  select count(*) into n from (
    select 1 from public.profiles
    where role in ('gs', 'viewer', 'storekeeper', 'contractor')
    group by lower(btrim(full_name))
    having count(*) > 1
  ) d;
  if n <> 0 then
    raise exception '0053: % name(s) are shared by several GS/Visitor/Thủ kho/Nhà thầu accounts', n;
  end if;
  select count(*) into n from public.employees e
  join public.profiles p
    on lower(btrim(p.full_name)) = lower(btrim(e.full_name))
   and p.role in ('gs', 'viewer', 'storekeeper', 'contractor') and not p.hidden;
  if n <> 0 then
    raise exception '0053: % employee(s) share a name with a visible account', n;
  end if;
  select count(*) into n from public.project_members pm
  join public.profiles p on p.id = pm.user_id and p.role = 'contractor';
  if n <> 0 then
    raise exception '0053: % project membership(s) belong to a contractor', n;
  end if;
  select count(*) into n from public.work_members wm
  join public.profiles p on p.id = wm.user_id and p.role = 'contractor';
  if n <> 0 then
    raise exception '0053: % work membership(s) belong to a contractor', n;
  end if;

  -- Behaviour, rolled back: a probe contractor, a probe Visitor and a probe
  -- employee, made as the migration (the name checks pass a SQL session).
  begin
    insert into auth.users (id, instance_id, aud, role, email)
    values (nt_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            '__0053_probe_nt_' || suffix || '@app.local'),
           (vw_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            '__0053_probe_vw_' || suffix || '@app.local');
    insert into profiles (id, username, full_name, role, active)
    values (nt_id, '__0053_probe_nt_' || suffix, '0053 probe nhà thầu ' || suffix, 'contractor', true),
           (vw_id, '__0053_probe_vw_' || suffix, '0053 probe visitor ' || suffix, 'viewer', true);
    insert into employees (full_name) values ('0053 probe nhân viên ' || suffix);

    -- The membership guard, on both tables (an unknown project / work: the
    -- guard fires before the foreign key is checked).
    msg := null;
    begin
      insert into project_members (project_id, user_id) values (gen_random_uuid(), nt_id);
    exception when others then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài khoản Nhà thầu không được gán vào dự án' then
      raise exception '0053: a contractor was written into project_members (%)', msg;
    end if;
    msg := null;
    begin
      insert into work_members (work_id, user_id) values (gen_random_uuid(), nt_id);
    exception when others then msg := sqlerrm;
    end;
    if msg is distinct from 'Tài khoản Nhà thầu không được gán vào dự án' then
      raise exception '0053: a contractor was written into work_members (%)', msg;
    end if;

    -- The role lock, both ways.
    msg := null;
    begin
      update profiles set role = 'gs' where id = nt_id;
    exception when others then msg := sqlerrm;
    end;
    if msg is distinct from 'Không đổi được phân quyền của tài khoản Nhà thầu' then
      raise exception '0053: a contractor changed role (%)', msg;
    end if;
    msg := null;
    begin
      update profiles set role = 'contractor' where id = vw_id;
    exception when others then msg := sqlerrm;
    end;
    if msg is distinct from 'Không đổi được phân quyền của tài khoản Nhà thầu' then
      raise exception '0053: a Visitor became a contractor (%)', msg;
    end if;
    if (select role from profiles where id = nt_id) <> 'contractor'
       or (select role from profiles where id = vw_id) <> 'viewer' then
      raise exception '0053: a refused role change changed a role';
    end if;

    -- anon reads no employee: 0 rows, or 42501 when the policy's
    -- is_contractor_account() is refused to it (see the header).
    set local role anon;
    msg := null;
    begin
      select count(*) into n from employees;
      if n <> 0 then
        raise exception '0053: anon reads % employee(s)', n;
      end if;
      msg := '0 rows';
    exception when insufficient_privilege then
      msg := '42501 ' || sqlerrm;
    end;
    raise notice '0053: anon reading employees gets %', msg;

    -- Reads, as a signed-in session under RLS (the migration role bypasses it).
    set local role authenticated;

    -- The Visitor still reads the roster: the policy narrowed for the contractor only.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', vw_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', vw_id::text, true);
    if is_contractor() then
      raise exception '0053: a Visitor reads as a contractor';
    end if;
    select count(*) into n from employees where full_name = '0053 probe nhân viên ' || suffix;
    if n <> 1 then
      raise exception '0053: a Visitor no longer reads employees';
    end if;

    -- The contractor reads nothing outside its own profile.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', nt_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', nt_id::text, true);
    if not is_contractor() then
      raise exception '0053: the probe cannot act as a contractor';
    end if;
    select count(*) into n from employees;
    if n <> 0 then
      raise exception '0053: a contractor reads % employee(s)', n;
    end if;
    select count(*) into n from coworker_names();
    if n <> 0 then
      raise exception '0053: coworker_names() gives a contractor % name(s)', n;
    end if;
    select count(*) into n from my_projects();
    if n <> 0 then
      raise exception '0053: my_projects() gives a contractor % project(s)', n;
    end if;
    if vt_can_read() then
      raise exception '0053: vt_can_read() admits a contractor';
    end if;
    select count(*) into n from profiles where id = nt_id;
    if n <> 1 then
      raise exception '0053: a contractor cannot read its own profile';
    end if;

    -- Locked, with its token still valid (AM-4): still nothing.
    execute format('set local role %I', migrator);
    update profiles set active = false where id = nt_id;
    set local role authenticated;
    if is_contractor() or not is_contractor_account() then
      raise exception '0053: a locked contractor is not a contractor account only';
    end if;
    select count(*) into n from employees;
    if n <> 0 then
      raise exception '0053: a locked contractor reads % employee(s)', n;
    end if;
    select count(*) into n from coworker_names();
    if n <> 0 then
      raise exception '0053: coworker_names() gives a locked contractor % name(s)', n;
    end if;

    raise exception using errcode = 'GTPRB', message = '0053 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if current_user <> migrator then
    raise exception '0053: the probe role outlived its rollback (%)', current_user;
  end if;
  if auth.uid() is not null then
    raise exception '0053: the probe caller outlived its rollback';
  end if;
end $$;
