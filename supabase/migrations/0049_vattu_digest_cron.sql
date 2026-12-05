-- 0049: Vật tư -- the daily alert email's schedule (spec 2026-12-05-vattu §15
-- MAIL-1/2, §21 B44; contract §3.4).
--
-- Every day at 00:00 UTC (07:00 in Vietnam) pg_cron runs vt_digest_call(),
-- which POSTs {"action":"send"} to the `vt-digest` Edge Function through
-- pg_net with the shared secret header. The function decides whether there
-- is anything to send (digest_enabled, recipients, alerts) and sends it with
-- Resend.
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0049 -> app.
-- Deploy `vt-digest` and set its secrets whenever convenient: until the
-- Vault holds `vt_digest_url` and `vt_digest_secret`, the job runs and does
-- nothing (a NOTICE), and until the function has its secrets it answers
-- "not configured". The app never fails because email is missing (MAIL-2).
--
-- What this changes for a deployed app: nothing a user sees. New: the
-- extensions pg_cron and pg_net (when this role may create them), the
-- internal function vt_digest_call(), the cron job `vt-digest`, and explicit
-- SELECT grants to service_role on what the function reads.
--
-- Permission (B44): on Supabase the migration role may create both
-- extensions. If a project refuses, each step below only raises a NOTICE and
-- the migration still applies; supabase/README.md "Vật tư alert email" has
-- the dashboard steps (Database -> Extensions: pg_cron, pg_net; then re-run
-- section 3 of this file in the SQL editor).
--
-- Secrets never live in this file or in git: the URL and the shared secret
-- are Vault entries created by hand per environment (README).

-- ---------------------------------------------------------------------------
-- 1. Extensions (guarded)
-- ---------------------------------------------------------------------------
-- The schemas Supabase documents: pg_cron in pg_catalog (its objects are in
-- schema `cron`), pg_net in extensions (its functions are in schema `net`).
do $$
begin
  begin
    create extension if not exists pg_cron with schema pg_catalog;
  exception when others then
    raise notice '0049: pg_cron not enabled (%); enable it in the dashboard, see supabase/README.md', sqlerrm;
  end;
  begin
    create extension if not exists pg_net with schema extensions;
  exception when others then
    raise notice '0049: pg_net not enabled (%); enable it in the dashboard, see supabase/README.md', sqlerrm;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 2. vt_digest_call(): one POST to the function, or nothing
-- ---------------------------------------------------------------------------
-- Reads the function URL and the shared secret from Vault; either missing
-- (or Vault or pg_net absent) -> a NOTICE and no request. Internal: only
-- the owner (and so the cron job, which runs as the owner) calls it.
-- The 30 s timeout covers a cold start plus the reads and the Resend call.
create or replace function vt_digest_call()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_url    text;
  v_secret text;
begin
  -- One step at a time: a lookup inside a schema the owner may not use
  -- raises instead of answering null.
  if to_regnamespace('vault') is null then
    raise notice 'vt_digest_call: Vault is not available; nothing sent';
    return;
  end if;
  if not has_schema_privilege('vault', 'usage') then
    raise notice 'vt_digest_call: Vault is not available; nothing sent';
    return;
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    raise notice 'vt_digest_call: Vault is not available; nothing sent';
    return;
  end if;
  if to_regnamespace('net') is null then
    raise notice 'vt_digest_call: pg_net is not enabled; nothing sent';
    return;
  end if;
  select s.decrypted_secret into v_url
  from vault.decrypted_secrets s where s.name = 'vt_digest_url'
  order by s.created_at desc limit 1;
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s where s.name = 'vt_digest_secret'
  order by s.created_at desc limit 1;
  if coalesce(btrim(v_url), '') = '' or coalesce(btrim(v_secret), '') = '' then
    raise notice 'vt_digest_call: Vault has no vt_digest_url or vt_digest_secret; nothing sent';
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := '{"action":"send"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-vt-digest-secret', btrim(v_secret)),
    timeout_milliseconds := 30000
  );
end;
$$;

-- Functions are executable by PUBLIC unless told otherwise (0022, 0028).
revoke all on function vt_digest_call() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The job: daily at 00:00 UTC = 07:00 Asia/Ho_Chi_Minh (guarded)
-- ---------------------------------------------------------------------------
-- Re-running this section replaces the job instead of adding a second one.
do $$
begin
  if to_regnamespace('cron') is null then
    raise notice '0049: pg_cron is not enabled; job vt-digest not scheduled, see supabase/README.md';
    return;
  end if;
  begin
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'vt-digest';
    perform cron.schedule('vt-digest', '0 0 * * *', 'select public.vt_digest_call()');
  exception when others then
    raise notice '0049: job vt-digest not scheduled (%), see supabase/README.md', sqlerrm;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 4. What the function reads with the service role
-- ---------------------------------------------------------------------------
-- Explicit rather than inherited from the default privileges, which a
-- project that does not auto-expose new entities (config.toml [api]) does
-- not give to service_role. The views are
-- security_invoker, so their tables and vt_project_material_between (which
-- calls vt_today()) need the grant too. service_role bypasses RLS already;
-- this adds no row it could not see, only the right to ask.
grant select
  on vt_settings, vt_alert_recipients, vt_warehouses, vt_locations, vt_materials, vt_budget_lines,
     vt_requests, vt_request_lines, vt_deliveries, vt_batches, vt_assets, vt_issues, vt_issue_lines,
     vt_movements, vt_returns, vt_stock, vt_line_progress, vt_project_material, projects
  to service_role;
grant execute on function vt_project_material_between(date, date) to service_role;
grant execute on function vt_today() to service_role;

-- ---------------------------------------------------------------------------
-- 5. Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n   int;
  t   text;
  sig      text := 'public.vt_digest_call()';
  readable boolean;
begin
  -- One overload, security definer, pinned, nobody's but the owner's.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'vt_digest_call';
  if n <> 1 then
    raise exception '0049: expected exactly 1 vt_digest_call overload, found %', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'vt_digest_call'
    and prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 1 then
    raise exception '0049: vt_digest_call is not a pinned security definer';
  end if;
  if exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = sig::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception '0049: PUBLIC can execute %', sig;
  end if;
  if has_function_privilege('anon', sig, 'execute') or has_function_privilege('authenticated', sig, 'execute') then
    raise exception '0049: anon or authenticated can execute %', sig;
  end if;

  -- The service role can read everything the function reads.
  foreach t in array array[
    'vt_settings', 'vt_alert_recipients', 'vt_warehouses', 'vt_locations', 'vt_materials', 'vt_budget_lines',
    'vt_requests', 'vt_request_lines', 'vt_deliveries', 'vt_batches', 'vt_assets', 'vt_issues',
    'vt_issue_lines', 'vt_movements', 'vt_returns', 'vt_stock', 'vt_line_progress', 'vt_project_material',
    'projects'] loop
    if not has_table_privilege('service_role', 'public.' || t, 'select') then
      raise exception '0049: service_role cannot read %', t;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.vt_project_material_between(date, date)', 'execute')
     or not has_function_privilege('service_role', 'public.vt_today()', 'execute') then
    raise exception '0049: service_role cannot execute vt_project_material_between or vt_today';
  end if;
  -- The grants above went to service_role only.
  if has_function_privilege('anon', 'public.vt_project_material_between(date, date)', 'execute')
     or has_table_privilege('anon', 'public.vt_stock', 'select') then
    raise exception '0049: anon gained a privilege';
  end if;

  -- The job, when pg_cron is there and this role may read it: exactly one,
  -- daily at 00:00 UTC, calling the function. Otherwise the README steps
  -- apply (B44).
  -- One step at a time: a lookup inside a schema this role may not use
  -- raises instead of answering null.
  readable := to_regnamespace('cron') is not null;
  if readable then
    readable := has_schema_privilege('cron', 'usage');
  end if;
  if readable then
    readable := to_regclass('cron.job') is not null;
  end if;
  if readable then
    readable := has_table_privilege('cron.job', 'select');
  end if;
  if not readable then
    raise notice '0049: pg_cron absent or not readable, job vt-digest not verified';
  else
    select count(*) into n from cron.job
    where jobname = 'vt-digest' and schedule = '0 0 * * *' and command = 'select public.vt_digest_call()'
      and active;
    if n <> 1 or (select count(*) from cron.job where jobname = 'vt-digest') <> 1 then
      raise exception '0049: expected exactly one active job vt-digest at 0 0 * * *, found %', n;
    end if;
  end if;
  if to_regnamespace('net') is null then
    raise notice '0049: pg_net absent, vt_digest_call will send nothing until it is enabled';
  end if;

  -- Unconfigured, the call is a no-op that does not fail. Only proven when
  -- Vault has no URL: with one, calling it here would send a real request.
  readable := to_regnamespace('vault') is not null;
  if readable then
    readable := has_schema_privilege('vault', 'usage');
  end if;
  if readable then
    readable := to_regclass('vault.decrypted_secrets') is not null;
  end if;
  if not readable then
    perform vt_digest_call();
  elsif not exists (select 1 from vault.decrypted_secrets where name = 'vt_digest_url') then
    perform vt_digest_call();
  end if;
end $$;
