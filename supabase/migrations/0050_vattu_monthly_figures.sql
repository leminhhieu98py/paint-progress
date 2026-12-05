-- 0050: Vật tư -- monthly figures per project and material (spec
-- 2026-12-05-vattu §8 BUD-2, §14 ANA-1, §21 C9; controller ruling R-MONTHLY).
--
-- The Budget strip's trends and Phân tích read one row per month, project and
-- material in one call instead of one vt_project_material_between() call per
-- month. Read only: no table, no write, nothing else changes.
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0050 -> app.
-- 0050 needs the tables of 0045 and vt_today() (0045).
--
-- Counting rules are vt_project_material_between()'s (0045), bucketed by the
-- first day of the month of each event's own day:
--   requested     Σ qty of non-cancelled request lines, by the request's request_date;
--   delivered     Σ non-cancelled deliveries of non-cancelled lines, by delivered_on;
--   put_away      Σ non-cancelled 'putaway' movements of those deliveries, by
--                 occurred_on, plus 1 per active asset registered from one of
--                 those deliveries (non-cancelled), by the delivery's
--                 delivered_on -- as `stored` in 0045 (assets are not
--                 movements, B7);
--   issued        Σ live issue lines (line and header not cancelled) with a
--                 material, by the header's issued_on (an asset line counts 1);
--   returned      live returns of assets with a material and a project, by returned_on;
--   returned_good of those, the conditions new / used / good (C9 net use).
-- Historical rows are included (R-HIST). A null bound is open. Only rows with
-- a non-zero figure are returned.
--
-- security invoker: the caller's RLS applies (vt_can_read() on every table
-- read here). Revoked from public and anon, executable by authenticated.

create or replace function vt_monthly_figures(p_from date default null, p_to date default null)
returns table (month date, project_id uuid, material_id uuid, requested numeric, delivered numeric,
               put_away numeric, issued numeric, returned numeric, returned_good numeric)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with
  lines as (
    select r.project_id, rl.id as line_id, rl.material_id, rl.qty, r.request_date
    from vt_request_lines rl
    join vt_requests r on r.id = rl.request_id
    where not rl.cancelled
  ),
  events as (
    select l.project_id, l.material_id, l.request_date as day,
           l.qty as requested, 0::numeric as delivered, 0::numeric as put_away, 0::numeric as issued,
           0::numeric as returned, 0::numeric as returned_good
    from lines l
    union all
    select l.project_id, l.material_id, d.delivered_on, 0, d.qty, 0, 0, 0, 0
    from vt_deliveries d
    join lines l on l.line_id = d.line_id
    where not d.cancelled
    union all
    select l.project_id, l.material_id, v.occurred_on, 0, 0, v.qty, 0, 0, 0
    from vt_movements v
    join vt_deliveries d on d.id = v.delivery_id
    join lines l on l.line_id = d.line_id
    where v.kind = 'putaway' and not v.cancelled
    union all
    select l.project_id, l.material_id, d.delivered_on, 0, 0, 1, 0, 0, 0
    from vt_assets a
    join vt_deliveries d on d.id = a.delivery_id
    join lines l on l.line_id = d.line_id
    where a.active and not d.cancelled
    union all
    select i.project_id, il.material_id, i.issued_on, 0, 0, 0, il.qty, 0, 0
    from vt_issue_lines il
    join vt_issues i on i.id = il.issue_id
    where not il.cancelled and not i.cancelled and il.material_id is not null
    union all
    select t.project_id, a.material_id, t.returned_on, 0, 0, 0, 0, 1,
           case when t.condition in ('new', 'used', 'good') then 1 else 0 end
    from vt_returns t
    join vt_assets a on a.id = t.asset_id
    where not t.cancelled and t.project_id is not null and a.material_id is not null
  )
  select date_trunc('month', e.day)::date as month, e.project_id, e.material_id,
         sum(e.requested)::numeric, sum(e.delivered)::numeric, sum(e.put_away)::numeric,
         sum(e.issued)::numeric, sum(e.returned)::numeric, sum(e.returned_good)::numeric
  from events e
  where (p_from is null or e.day >= p_from) and (p_to is null or e.day <= p_to)
  group by 1, 2, 3
  having sum(e.requested) <> 0 or sum(e.delivered) <> 0 or sum(e.put_away) <> 0
      or sum(e.issued) <> 0 or sum(e.returned) <> 0;
$$;

revoke all on function vt_monthly_figures(date, date) from public, anon;
grant execute on function vt_monthly_figures(date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n     int;
  today date := vt_today();
  f     text := 'public.vt_monthly_figures(date, date)';
begin
  -- Shape: one overload, stable, security invoker, pinned search_path, the nine columns in order.
  select count(*) into n from pg_proc where proname = 'vt_monthly_figures' and pronamespace = 'public'::regnamespace;
  if n <> 1 then
    raise exception '0050: % overloads of vt_monthly_figures, expected 1', n;
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = f::regprocedure and provolatile = 's' and not prosecdef
      and proconfig @> array['search_path=public, pg_temp']
  ) then
    raise exception '0050: vt_monthly_figures is not stable, security invoker with a pinned search_path';
  end if;
  if pg_get_function_result(f::regprocedure) is distinct from
     'TABLE(month date, project_id uuid, material_id uuid, requested numeric, delivered numeric, '
     || 'put_away numeric, issued numeric, returned numeric, returned_good numeric)' then
    raise exception '0050: vt_monthly_figures returns %', pg_get_function_result(f::regprocedure);
  end if;

  -- put_away counts registered assets as 0045's `stored` does.
  if not exists (select 1 from pg_proc where oid = f::regprocedure and prosrc like '%from vt_assets a%') then
    raise exception '0050: vt_monthly_figures does not count registered assets in put_away';
  end if;

  -- Grants: anon nothing, authenticated executes.
  if has_function_privilege('anon', f, 'execute') then
    raise exception '0050: anon can execute vt_monthly_figures';
  end if;
  if not has_function_privilege('authenticated', f, 'execute') then
    raise exception '0050: authenticated cannot execute vt_monthly_figures';
  end if;

  -- It runs, open and bounded; months are first days; no all-zero row; nothing after the bound.
  perform count(*) from vt_monthly_figures(null, null);
  select count(*) into n from vt_monthly_figures(today - 365, today)
  where extract(day from month) <> 1
     or (requested = 0 and delivered = 0 and put_away = 0 and issued = 0 and returned = 0);
  if n <> 0 then
    raise exception '0050: % rows are not month-keyed or carry no figure', n;
  end if;
  select count(*) into n from vt_monthly_figures(today + 1, null) where month < date_trunc('month', today + 1)::date;
  if n <> 0 then
    raise exception '0050: vt_monthly_figures does not bound by date';
  end if;
end $$;
