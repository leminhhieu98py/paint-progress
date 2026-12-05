-- 0052: Vật tư -- hardening after the final review (task T20; spec
-- 2026-12-05-vattu §21 B22, B27, B28, B43; ruling R-DISPOSE).
--
-- Four functions of 0045 / 0047 are re-created with the same signatures,
-- the same security (definer / invoker), the same pinned search_path and
-- the same grants:
--   * vt_lock_materials (internal, B22): locks only ids that are in
--     vt_materials -- an unknown id is dropped silently, every caller still
--     raises its own "not found" -- and refuses more than 2 000 distinct ids
--     ('Quá nhiều vật tư trong một lần (tối đa 2 000)'), so a client cannot
--     make one call take an unbounded number of advisory locks. The order is
--     unchanged (lock key, then id).
--   * vt_check_place (internal, B27): reads the warehouse row and the
--     location row FOR SHARE, so a put-away, transfer or return into a place
--     waits for a concurrent deactivation (vt_save_warehouse /
--     vt_save_location take the row FOR UPDATE, then look for stock) and
--     sees its result, instead of writing stock into a place being turned
--     off. A row lock is not allowed in a stable function, so it is now
--     volatile; every caller is a volatile write function.
--   * vt_dispose_asset (ruling R-DISPOSE): a Thủ kho disposes only an asset
--     in repair (Chờ sửa); disposing an asset in stock is admin only ('Chỉ
--     admin được thanh lý tài sản trong kho', P0001 so the app shows it).
--     Everything else is 0047's.
--   * vt_set_return_file: a cancelled return takes no repair slip ('Phiếu
--     trả đã huỷ'); the return row is read FOR UPDATE.
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0051 -> 0052 -> app.
-- 0052 needs the tables and helpers of 0045-0047.
--
-- What changes for a deployed app: a Thủ kho can no longer dispose of an
-- asset in stock (the 3.0.0 app hides that action for the Thủ kho); a
-- repair slip cannot be attached to a cancelled return. No table, policy or
-- client-callable signature changes.

-- B22: one transaction-scoped advisory lock per material. Every
-- stock-changing function calls this FIRST with every material it touches.
-- Taken in lock-key order (ties by id), so two callers can never wait on each
-- other in a cycle, hash collisions included.
-- 0052: only ids of vt_materials are locked, at most 2 000 distinct ids.
create or replace function vt_lock_materials(p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  m     uuid;
  v_ids uuid[];
begin
  select coalesce(array_agg(distinct x.id), '{}'::uuid[]) into v_ids
  from unnest(p_ids) as x(id)
  where x.id is not null;
  if cardinality(v_ids) > 2000 then
    raise exception 'Quá nhiều vật tư trong một lần (tối đa 2 000)';
  end if;
  for m in
    select mt.id
    from vt_materials mt
    where mt.id = any(v_ids)
    order by hashtext(mt.id::text), mt.id
  loop
    perform pg_advisory_xact_lock(hashtext('vt_stock'), hashtext(m::text));
  end loop;
end;
$$;

-- A warehouse (required) and an optional location of it that something is
-- put into: both must exist and be in use (B27).
-- 0052: both rows are read FOR SHARE (a concurrent deactivation waits, or is
-- waited for and seen), so the function is volatile.
create or replace function vt_check_place(p_warehouse uuid, p_location uuid)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_active boolean;
begin
  if p_warehouse is null then
    raise exception 'Cần chọn kho';
  end if;
  select w.active into v_active from vt_warehouses w where w.id = p_warehouse for share;
  if not found then
    raise exception 'Không tìm thấy kho';
  end if;
  if not v_active then
    raise exception 'Kho đã ngưng sử dụng';
  end if;
  if p_location is not null then
    select l.active into v_active from vt_locations l
    where l.id = p_location and l.warehouse_id = p_warehouse
    for share;
    if not found then
      raise exception 'Vị trí không thuộc kho';
    end if;
    if not v_active then
      raise exception 'Vị trí đã ngưng sử dụng';
    end if;
  end if;
end;
$$;

-- vt_set_return_file(p_return uuid, p_path text) returns void
--   The repair slip uploaded to the bucket: 'repairs/<returnId>.<ext>'.
--   0052: refused on a cancelled return.
create or replace function vt_set_return_file(p_return uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prefix    text := 'repairs/' || p_return::text || '.';
  v_cancelled boolean;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  select r.cancelled into v_cancelled from vt_returns r where r.id = p_return for update;
  if not found then
    raise exception 'Không tìm thấy phiếu trả';
  end if;
  if v_cancelled then
    raise exception 'Phiếu trả đã huỷ';
  end if;
  if p_path is null or left(p_path, length(v_prefix)) <> v_prefix or length(p_path) = length(v_prefix)
     or strpos(substr(p_path, length(v_prefix) + 1), '/') > 0 then
    raise exception 'Đường dẫn file không hợp lệ';
  end if;
  update vt_returns r set repair_file_path = p_path where r.id = p_return;
end;
$$;

-- vt_dispose_asset(p_asset uuid, p_on date, p_note text) returns void
--   Thanh lý (RET-2; a lost asset too, B28): from stock or repair;
--   event 'dispose'.
--   0052 (ruling R-DISPOSE): an asset in stock is disposed by the admin only;
--   the Thủ kho disposes an asset in repair.
create or replace function vt_dispose_asset(p_asset uuid, p_on date, p_note text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat uuid;
  ast   vt_assets%rowtype;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  select a.material_id into v_mat from vt_assets a where a.id = p_asset;
  if not found then
    raise exception 'Không tìm thấy tài sản';
  end if;
  perform vt_lock_materials(array[v_mat]);
  select * into ast from vt_assets a where a.id = p_asset for update;
  if not ast.active or ast.status not in ('in_stock', 'repair') then
    raise exception 'Chỉ thanh lý tài sản trong kho hoặc chờ sửa';
  end if;
  if ast.status = 'in_stock' and not vt_is_admin() then
    raise exception 'Chỉ admin được thanh lý tài sản trong kho';
  end if;
  perform vt_check_day(p_on, null, false);
  update vt_assets a
  set status = 'disposed', warehouse_id = null, location_id = null,
      holder_employee_id = null, holder_profile_id = null, holder_name = null, project_id = null,
      return_due_on = null
  where a.id = ast.id;
  insert into vt_asset_events (asset_id, kind, event_on, note)
  values (ast.id, 'dispose', p_on, nullif(btrim(normalize(p_note, NFC)), ''));
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
end;
$$;

-- Grants as in 0045 / 0047 (create or replace keeps them; stated again).
revoke all on function vt_lock_materials(uuid[]) from public, anon, authenticated;
revoke all on function vt_check_place(uuid, uuid) from public, anon, authenticated;
revoke all on function vt_set_return_file(uuid, text) from public, anon;
grant execute on function vt_set_return_file(uuid, text) to authenticated;
revoke all on function vt_dispose_asset(uuid, date, text) from public, anon;
grant execute on function vt_dispose_asset(uuid, date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Verify: the four functions' shape, then the behaviour on probe rows that
-- are rolled back (VTPRB), acting as the oldest active admin and Thủ kho (or
-- probe accounts created and rolled back here).
-- ---------------------------------------------------------------------------
do $$
declare
  n        int;
  sig      text;
  admin_id uuid;
  sk_id    uuid;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today_s  text := to_char(vt_today(), 'YYYY-MM-DD');
  wh       uuid;
  wh2      uuid;
  loc      uuid;
  loc_off  uuid;
  ma       uuid;
  ghost    uuid := gen_random_uuid();
  res      jsonb;
  a1       uuid;
  a2       uuid;
  a3       uuid;
  ret_ok   uuid;
  ret_off  uuid;
  msg      text;
begin
  -- Shape: one overload each, pinned search_path, the same security as before.
  foreach sig in array array['public.vt_lock_materials(uuid[])', 'public.vt_check_place(uuid, uuid)'] loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(sig) and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0052: % is not a pinned security invoker function', sig;
    end if;
    if has_function_privilege('anon', sig, 'execute') or has_function_privilege('authenticated', sig, 'execute') then
      raise exception '0052: % is executable by a client role', sig;
    end if;
  end loop;
  foreach sig in array array['public.vt_set_return_file(uuid, text)', 'public.vt_dispose_asset(uuid, date, text)'] loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(sig) and prosecdef and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0052: % is not a pinned security definer function', sig;
    end if;
    if has_function_privilege('anon', sig, 'execute') or not has_function_privilege('authenticated', sig, 'execute') then
      raise exception '0052: % has the wrong grants', sig;
    end if;
  end loop;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname in ('vt_lock_materials', 'vt_check_place', 'vt_set_return_file', 'vt_dispose_asset');
  if n <> 4 then
    raise exception '0052: expected one overload each of the four functions, found %', n;
  end if;
  -- S2: volatile, both reads FOR SHARE.
  select count(*) into n from pg_proc
  where oid = 'public.vt_check_place(uuid, uuid)'::regprocedure and provolatile = 'v'
    and (length(prosrc) - length(replace(prosrc, 'for share', ''))) / length('for share') = 2;
  if n <> 1 then
    raise exception '0052: vt_check_place does not read the warehouse and the location FOR SHARE';
  end if;

  begin
    select pr.id into admin_id from profiles pr
    where pr.role = 'admin' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if admin_id is null then
      admin_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0052_probe_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (admin_id, '__0052_probe_' || suffix, '0052 probe ' || suffix, 'admin', true);
    end if;
    select pr.id into sk_id from profiles pr
    where pr.role = 'storekeeper' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if sk_id is null then
      sk_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (sk_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0052_probe_kho_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (sk_id, '__0052_probe_kho_' || suffix, '0052 probe thủ kho ' || suffix, 'storekeeper', true);
    end if;

    -- As the admin: the master rows.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0052: the probe cannot act as an admin';
    end if;
    -- A go-live date still ahead would refuse today's movements (B29).
    update vt_settings s set opening_date = vt_today() where s.id = 1 and s.opening_date > vt_today();
    wh := vt_save_warehouse(null, 'Probe kho 0052 ' || suffix, true);
    wh2 := vt_save_warehouse(null, 'Probe kho 0052b ' || suffix, true);
    loc := vt_save_location(null, wh, 'A1', true);
    loc_off := vt_save_location(null, wh, 'A2', true);
    perform vt_save_location(loc_off, wh, 'A2', false);
    ma := vt_save_material(jsonb_build_object(
      'code', 'P52A-' || suffix, 'name', 'Probe CCDC 0052', 'grp', 'CCDC', 'unit', 'Cái', 'active', true));

    -- S1: an unknown id takes no lock, a known one does; 2 000 distinct ids
    -- pass, 2 001 are refused.
    perform vt_lock_materials(array[ghost, null, ghost]);
    if exists (
      select 1 from pg_locks l
      where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 2
        and l.classid = hashtext('vt_stock')::oid and l.objid = hashtext(ghost::text)::oid
    ) then
      raise exception '0052: vt_lock_materials locked an id that is not a material';
    end if;
    perform vt_lock_materials(array[ma, ghost, ma]);
    if not exists (
      select 1 from pg_locks l
      where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 2
        and l.classid = hashtext('vt_stock')::oid and l.objid = hashtext(ma::text)::oid
    ) then
      raise exception '0052: vt_lock_materials did not lock a material';
    end if;
    perform vt_lock_materials(array(select gen_random_uuid() from generate_series(1, 1999)) || array[ma, ma]);
    msg := null;
    begin
      perform vt_lock_materials(array(select gen_random_uuid() from generate_series(1, 2001)));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Quá nhiều vật tư trong một lần (tối đa 2 000)' then
      raise exception '0052: vt_lock_materials took more than 2 000 ids (%)', msg;
    end if;

    -- S2: the refusals are unchanged.
    perform vt_check_place(wh, loc);
    msg := null;
    begin
      perform vt_check_place(wh, loc_off);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vị trí đã ngưng sử dụng' then
      raise exception '0052: vt_check_place took a location not in use (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_check_place(wh2, loc);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vị trí không thuộc kho' then
      raise exception '0052: vt_check_place took a location of another warehouse (%)', msg;
    end if;
    perform vt_save_warehouse(wh2, 'Probe kho 0052b ' || suffix, false);
    msg := null;
    begin
      perform vt_check_place(wh2, null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Kho đã ngưng sử dụng' then
      raise exception '0052: vt_check_place took a warehouse not in use (%)', msg;
    end if;

    -- Three assets in stock; the second goes to repair.
    res := vt_other_in(jsonb_build_object(
      'material_id', ma, 'warehouse_id', wh, 'location_id', loc, 'occurred_on', today_s,
      'reason', 'Probe 0052', 'parts', '[]'::jsonb,
      'assets', jsonb_build_array(jsonb_build_object('mgmt_code', 'P52-A1-' || suffix),
                                  jsonb_build_object('mgmt_code', 'P52-A2-' || suffix),
                                  jsonb_build_object('mgmt_code', 'P52-A3-' || suffix))));
    a1 := (res -> 'asset_ids' ->> 0)::uuid;
    a2 := (res -> 'asset_ids' ->> 1)::uuid;
    a3 := (res -> 'asset_ids' ->> 2)::uuid;
    if (select count(*) from vt_assets a where a.id in (a1, a2, a3) and a.status = 'in_stock') <> 3 then
      raise exception '0052: the probe assets are not in stock (%)', res;
    end if;
    update vt_assets a set status = 'repair' where a.id = a2;

    -- S4: returns of a1, one live and one cancelled.
    insert into vt_returns (asset_id, returned_on, condition, warehouse_id, location_id)
    values (a1, vt_today(), 'good', wh, loc)
    returning id into ret_ok;
    insert into vt_returns (asset_id, returned_on, condition, warehouse_id, location_id, cancelled, cancelled_at)
    values (a1, vt_today(), 'good', wh, loc, true, now())
    returning id into ret_off;

    -- As the Thủ kho.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', sk_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', sk_id::text, true);
    if not is_storekeeper() or vt_is_admin() then
      raise exception '0052: the probe cannot act as a Thủ kho';
    end if;

    -- S3 (R-DISPOSE): in stock is refused, in repair is disposed.
    msg := null;
    begin
      perform vt_dispose_asset(a1, vt_today(), null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Chỉ admin được thanh lý tài sản trong kho' then
      raise exception '0052: a Thủ kho disposed of an asset in stock (%)', msg;
    end if;
    if not exists (select 1 from vt_assets a where a.id = a1 and a.status = 'in_stock' and a.warehouse_id = wh) then
      raise exception '0052: a refused disposal changed the asset';
    end if;
    perform vt_dispose_asset(a2, vt_today(), ' Hỏng ');
    if not exists (select 1 from vt_assets a where a.id = a2 and a.status = 'disposed' and a.warehouse_id is null)
       or not exists (
         select 1 from vt_asset_events e where e.asset_id = a2 and e.kind = 'dispose' and e.note = 'Hỏng') then
      raise exception '0052: a Thủ kho could not dispose of an asset in repair';
    end if;

    -- S4: a cancelled return takes no slip; a live one still does.
    msg := null;
    begin
      perform vt_set_return_file(ret_off, 'repairs/' || ret_off::text || '.pdf');
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Phiếu trả đã huỷ' then
      raise exception '0052: vt_set_return_file took a cancelled return (%)', msg;
    end if;
    if (select r.repair_file_path from vt_returns r where r.id = ret_off) is not null then
      raise exception '0052: a refused slip was recorded';
    end if;
    perform vt_set_return_file(ret_ok, 'repairs/' || ret_ok::text || '.pdf');
    if not exists (
      select 1 from vt_returns r where r.id = ret_ok and r.repair_file_path = 'repairs/' || ret_ok::text || '.pdf'
    ) then
      raise exception '0052: vt_set_return_file did not record the path of a live return';
    end if;

    -- As the admin again: an asset in stock is disposed.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    perform vt_dispose_asset(a3, vt_today(), null);
    if not exists (select 1 from vt_assets a where a.id = a3 and a.status = 'disposed') then
      raise exception '0052: the admin could not dispose of an asset in stock';
    end if;

    raise exception using errcode = 'VTPRB', message = '0052 probe rolled back';
  exception when sqlstate 'VTPRB' then
    null;
  end;
  if auth.uid() is not null then
    raise exception '0052: the probe caller outlived its rollback';
  end if;
end $$;
