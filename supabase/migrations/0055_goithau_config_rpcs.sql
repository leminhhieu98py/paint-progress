-- 0055: Gói thầu -- configuration functions (spec 2026-12-14-goithau §1
-- GT-ROLE-2/4/7, §5 GT-PKG-2/3, §6 GT-CFG, §7 GT-DRW-5/6/7, §12 GT-AUD, §15
-- R-MERGE; contract §1.3, §2.1-§2.4, rulings CR-8, CR-9, CR-11, CR-13,
-- CR-16, CR-19).
--
-- What the admin writes in Gói thầu: contractors and the link of a
-- contractor account to its contractor, packages and the accounts given
-- each package (from either side, CR-19), the item tree and the steps of a
-- leaf, drawings (create, image, rename, delete, copy from a Sàn deck) and
-- the zones of a drawing. Progress (zone steps, percent, undo) is 0056.
--
-- Apply order for the 4.0.0 release:
--   0053 -> admin-users redeploy -> 0054 -> 0055 -> 0056 -> app.
-- 0055 needs the tables and helpers of 0054.
--
-- ---------------------------------------------------------------------------
-- Common to every function here
-- ---------------------------------------------------------------------------
--   * Admin only (GT-ROLE-4): the caller check comes first and raises 42501
--     'Chỉ admin được cấu hình gói thầu'.
--   * security definer, search_path = public, pg_temp, volatile, one
--     overload; revoked from public and anon, executable by authenticated.
--     Argument names are the ones src/lib/goithauApi sends (PostgREST
--     matches by name).
--   * A rule violation raises P0001 with the Vietnamese message of the
--     contract, shown as is. Text inputs are trimmed and NFC-normalised;
--     blank is null.
--   * Locks, always in this order: the package row (FOR UPDATE), then
--     gt_lock('item', id) ascending, then gt_lock('zone', id) ascending --
--     the order 0056 takes them in (package FOR SHARE there).
--   * Nothing here writes gt_audit_log itself: the 0054 gt_audit triggers
--     log every row these functions insert, update or delete (CR-13).
--
-- Groups (T02 deviation D1, contract AM-7): gt_save_item with p_id null
-- and p_leaf null creates an item WITHOUT a mode, a group that receives
-- children (a new leaf needs at least one step, and an item with steps
-- takes no child, so a tree needs groups). Refused at level 4, where no
-- child can follow, and for a leaf saved without p_leaf ('Thiếu cấu hình
-- hạng mục lá'). Deleting the last child leaves its parent a group.
--
-- Locks on a drawing row are FOR NO KEY UPDATE where the row is only
-- updated (not deleted): a concurrent gt_save_item inserting an item that
-- names the drawing takes KEY SHARE on it while holding its item lock, so
-- FOR UPDATE here would close a deadlock cycle (review M-1).
--
-- What changes for a deployed app: nothing until the 4.0.0 app calls these.
-- Purely additive: new functions only; no table, policy or existing
-- function changes.

-- ---------------------------------------------------------------------------
-- 1. Internal helper
-- ---------------------------------------------------------------------------
-- Zone codes in a refusal: the first 20, comma-separated, then ', …'.
create or replace function gt_code_list(p_codes text[])
returns text
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select array_to_string(p_codes[1:20], ', ')
         || case when cardinality(p_codes) > 20 then ', …' else '' end;
$$;

revoke all on function gt_code_list(text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Contractors and accounts (contract §2.1)
-- ---------------------------------------------------------------------------

-- gt_save_contractor(p_id uuid, p_name text, p_note text, p_active boolean)
--   returns uuid. Create (p_id null) or update a contractor; p_active null
--   means active.
create or replace function gt_save_contractor(p_id uuid, p_name text, p_note text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id   uuid := p_id;
  v_name text;
  v_note text;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  v_note := nullif(btrim(normalize(p_note, NFC)), '');
  if p_id is not null then
    perform 1 from gt_contractors c where c.id = p_id for update;
    if not found then
      raise exception 'Không tìm thấy nhà thầu';
    end if;
  end if;
  if v_name is null then
    raise exception 'Nhập tên nhà thầu';
  end if;
  if length(v_name) > 200 then
    raise exception 'Tên nhà thầu tối đa 200 ký tự';
  end if;
  if exists (
    select 1 from gt_contractors c where lower(c.name) = lower(v_name) and c.id is distinct from p_id
  ) then
    raise exception 'Nhà thầu «%» đã có', v_name;
  end if;
  if p_id is null then
    insert into gt_contractors (name, note, active)
    values (v_name, v_note, coalesce(p_active, true))
    returning id into v_id;
  else
    update gt_contractors c
    set name = v_name, note = v_note, active = coalesce(p_active, true)
    where c.id = p_id;
  end if;
  return v_id;
end;
$$;

-- gt_delete_contractor(p_id uuid) returns void. Only a contractor with no
-- package and no account (CR-19); otherwise it is set "Ngưng hợp tác".
create or replace function gt_delete_contractor(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_contractors c where c.id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy nhà thầu';
  end if;
  if exists (select 1 from gt_packages pk where pk.contractor_id = p_id) then
    raise exception 'Nhà thầu đã có gói thầu, không xoá được; chuyển sang Ngưng hợp tác';
  end if;
  if exists (select 1 from gt_contractor_accounts ca where ca.contractor_id = p_id) then
    raise exception 'Nhà thầu còn tài khoản, gỡ tài khoản trước khi xoá';
  end if;
  delete from gt_contractors c where c.id = p_id;
end;
$$;

-- gt_link_account(p_user uuid, p_contractor uuid) returns void. Ties a
-- contractor account (made by the admin-users Edge Function) to its
-- contractor (GT-ROLE-7); linking it again to the same one is a no-op.
create or replace function gt_link_account(p_user uuid, p_contractor uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role    text;
  v_current uuid;
  v_name    text;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select p.role into v_role from profiles p where p.id = p_user;
  if not found then
    raise exception 'Không tìm thấy tài khoản';
  end if;
  if v_role <> 'contractor' then
    raise exception 'Tài khoản không phải tài khoản Nhà thầu';
  end if;
  perform 1 from gt_contractors c where c.id = p_contractor;
  if not found then
    raise exception 'Không tìm thấy nhà thầu';
  end if;
  select ca.contractor_id into v_current from gt_contractor_accounts ca where ca.user_id = p_user for update;
  if found then
    if v_current = p_contractor then
      return;
    end if;
    select c.name into v_name from gt_contractors c where c.id = v_current;
    raise exception 'Tài khoản đã gắn với nhà thầu «%»', v_name;
  end if;
  insert into gt_contractor_accounts (user_id, contractor_id) values (p_user, p_contractor);
end;
$$;

-- gt_unlink_account(p_user uuid) returns void. Removes the link; the
-- packages given to the account go with it (cascade). Not linked: no-op.
create or replace function gt_unlink_account(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  delete from gt_contractor_accounts ca where ca.user_id = p_user;
end;
$$;

-- gt_set_account_packages(p_user uuid, p_packages uuid[]) returns void.
-- Replaces the packages given to one account (the account row's side,
-- CR-19). The packages are read FOR SHARE, so a concurrent change of a
-- package's contractor waits.
create or replace function gt_set_account_packages(p_user uuid, p_packages uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_contractor uuid;
  v_ids        uuid[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  -- NO KEY UPDATE: serialises two calls for one account without blocking the
  -- KEY SHARE a concurrent gt_set_package_accounts insert takes on this row.
  select ca.contractor_id into v_contractor from gt_contractor_accounts ca
  where ca.user_id = p_user
  for no key update;
  if not found then
    raise exception 'Tài khoản chưa gắn nhà thầu';
  end if;
  v_ids := array(
    select distinct x.id from unnest(coalesce(p_packages, '{}'::uuid[])) as x(id)
    where x.id is not null order by x.id);
  perform 1 from gt_packages pk where pk.id = any (v_ids) order by pk.id for share;
  if (select count(*) from gt_packages pk where pk.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if exists (select 1 from gt_packages pk where pk.id = any (v_ids) and pk.contractor_id <> v_contractor) then
    raise exception 'Tài khoản thuộc nhà thầu khác';
  end if;
  delete from gt_package_accounts pa where pa.user_id = p_user and pa.package_id <> all (v_ids);
  insert into gt_package_accounts (package_id, user_id)
  select x.id, p_user from unnest(v_ids) as x(id)
  where not exists (select 1 from gt_package_accounts pa where pa.package_id = x.id and pa.user_id = p_user);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Packages (contract §2.2)
-- ---------------------------------------------------------------------------

-- gt_save_package(p_id, p_project, p_contractor, p_code, p_name, p_start,
--   p_end, p_status, p_edit_window_days) returns uuid. Create (p_id null)
--   or update (GT-PKG-2, GT-CFG-1). An inactive contractor cannot be given
--   a new package; a package that keeps its inactive contractor may still
--   be edited. Changing the contractor of a package given to accounts is
--   refused by gt_packages_assert_contractor (0054).
create or replace function gt_save_package(p_id uuid, p_project uuid, p_contractor uuid, p_code text, p_name text,
                                           p_start date, p_end date, p_status text, p_edit_window_days int)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id      uuid := p_id;
  v_old     gt_packages%rowtype;
  v_code    text;
  v_name    text;
  v_window  int;
  v_cname   text;
  v_cactive boolean;
  v_first   date;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  v_code := nullif(btrim(normalize(p_code, NFC)), '');
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  if p_id is not null then
    select * into v_old from gt_packages pk where pk.id = p_id for update;
    if not found then
      raise exception 'Không tìm thấy gói thầu';
    end if;
  end if;
  if p_project is null then
    raise exception 'Chọn dự án';
  end if;
  if not exists (select 1 from projects pr where pr.id = p_project) then
    raise exception 'Không tìm thấy dự án';
  end if;
  if p_contractor is null then
    raise exception 'Chọn nhà thầu';
  end if;
  select c.name, c.active into v_cname, v_cactive from gt_contractors c where c.id = p_contractor;
  if not found then
    raise exception 'Không tìm thấy nhà thầu';
  end if;
  if not v_cactive and (p_id is null or v_old.contractor_id is distinct from p_contractor) then
    raise exception 'Nhà thầu «%» đã ngưng hợp tác', v_cname;
  end if;
  if v_code is null then
    raise exception 'Nhập mã gói';
  end if;
  if length(v_code) > 50 then
    raise exception 'Mã gói tối đa 50 ký tự';
  end if;
  if exists (select 1 from gt_packages pk where lower(pk.code) = lower(v_code) and pk.id is distinct from p_id) then
    raise exception 'Mã gói «%» đã có', v_code;
  end if;
  if v_name is null then
    raise exception 'Nhập tên gói';
  end if;
  if length(v_name) > 200 then
    raise exception 'Tên gói tối đa 200 ký tự';
  end if;
  if p_start is null or p_end is null then
    raise exception 'Chọn ngày bắt đầu và ngày kết thúc';
  end if;
  if p_end < p_start then
    raise exception 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu';
  end if;
  -- AM-8: recorded progress (undone included) keeps the start on or before
  -- its earliest work date.
  if p_id is not null then
    select min(e.work_date) into v_first
    from (
      select z.work_date from gt_zone_events z where z.package_id = p_id
      union all
      select pe.work_date from gt_pct_events pe where pe.package_id = p_id
    ) e;
    if v_first is not null and p_start > v_first then
      raise exception 'Gói đã có tiến độ từ ngày %, ngày bắt đầu không được sau ngày đó', gt_day(v_first);
    end if;
  end if;
  if p_status is null or p_status not in ('active', 'done') then
    raise exception 'Trạng thái không hợp lệ';
  end if;
  v_window := coalesce(p_edit_window_days, 3);
  if v_window < 0 or v_window > 30 then
    raise exception 'Số ngày được sửa phải từ 0 đến 30';
  end if;
  if p_id is null then
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date, status, edit_window_days)
    values (p_project, p_contractor, v_code, v_name, p_start, p_end, p_status, v_window)
    returning id into v_id;
  else
    update gt_packages pk
    set project_id = p_project, contractor_id = p_contractor, code = v_code, name = v_name,
        start_date = p_start, end_date = p_end, status = p_status, edit_window_days = v_window
    where pk.id = p_id;
  end if;
  return v_id;
end;
$$;

-- gt_delete_package(p_id uuid) returns text[]: the drawing images the
-- client then removes from the bucket. Refused once any progress was
-- recorded, undone included (GT-PKG-2, CR-16). The package row is locked
-- FOR UPDATE, so a progress write (FOR SHARE in 0056) cannot slip in.
create or replace function gt_delete_package(p_id uuid)
returns text[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_paths text[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if exists (select 1 from gt_zone_events e where e.package_id = p_id)
     or exists (select 1 from gt_pct_events e where e.package_id = p_id) then
    raise exception 'Gói đã có tiến độ, chuyển trạng thái Hoàn thành thay vì xoá';
  end if;
  v_paths := array(
    select dr.image_path from gt_drawings dr
    where dr.package_id = p_id and dr.image_path is not null
    order by dr.seq, dr.id);
  delete from gt_packages pk where pk.id = p_id;
  return v_paths;
end;
$$;

-- gt_set_package_accounts(p_package uuid, p_users uuid[]) returns void.
-- Replaces the accounts given one package (the package card's side, CR-19).
create or replace function gt_set_package_accounts(p_package uuid, p_users uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_contractor uuid;
  v_ids        uuid[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select pk.contractor_id into v_contractor from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  v_ids := array(
    select distinct x.id from unnest(coalesce(p_users, '{}'::uuid[])) as x(id)
    where x.id is not null order by x.id);
  if exists (
    select 1 from unnest(v_ids) as x(id)
    where not exists (select 1 from gt_contractor_accounts ca where ca.user_id = x.id)
  ) then
    raise exception 'Tài khoản chưa gắn nhà thầu';
  end if;
  if exists (
    select 1 from gt_contractor_accounts ca where ca.user_id = any (v_ids) and ca.contractor_id <> v_contractor
  ) then
    raise exception 'Tài khoản thuộc nhà thầu khác';
  end if;
  delete from gt_package_accounts pa where pa.package_id = p_package and pa.user_id <> all (v_ids);
  insert into gt_package_accounts (package_id, user_id)
  select p_package, x.id from unnest(v_ids) as x(id)
  where not exists (select 1 from gt_package_accounts pa where pa.package_id = p_package and pa.user_id = x.id);
end;
$$;

-- gt_copy_config(p_target uuid, p_source uuid) returns int (items copied).
-- GT-PKG-3: the item tree (names, order, weights, modes, the area of a
-- percent item) and the steps, into a package without items. Drawings,
-- zones and figures are not copied; a copied leaf has no drawing. Both
-- package rows are locked in id order.
create or replace function gt_copy_config(p_target uuid, p_source uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_map   jsonb;
  v_level int;
  v_n     int;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id in (p_target, p_source) order by pk.id for update;
  if not exists (select 1 from gt_packages pk where pk.id = p_target)
     or not exists (select 1 from gt_packages pk where pk.id = p_source) then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  if p_target = p_source then
    raise exception 'Chọn gói nguồn khác gói đang cấu hình';
  end if;
  if exists (select 1 from gt_items i where i.package_id = p_target) then
    raise exception 'Gói đã có hạng mục, chỉ sao chép vào gói chưa có hạng mục';
  end if;
  if not exists (select 1 from gt_items i where i.package_id = p_source) then
    raise exception 'Gói nguồn chưa có hạng mục';
  end if;
  -- New ids up front, so a child names its copied parent.
  select jsonb_object_agg(i.id::text, gen_random_uuid()) into v_map
  from gt_items i where i.package_id = p_source;
  -- Level by level: gt_items_set_level reads the copied parent's level.
  for v_level in 1 .. 4 loop
    insert into gt_items (id, package_id, parent_id, seq, name, weight, mode, drawing_id, area_m2)
    select (v_map ->> i.id::text)::uuid, p_target, (v_map ->> i.parent_id::text)::uuid, i.seq, i.name,
           i.weight, i.mode, null, case when i.mode = 'percent' then i.area_m2 end
    from gt_items i
    where i.package_id = p_source and i.level = v_level
    order by i.parent_id nulls first, i.seq, i.id;
  end loop;
  insert into gt_steps (package_id, item_id, seq, name, weight, color)
  select p_target, (v_map ->> s.item_id::text)::uuid, s.seq, s.name, s.weight, s.color
  from gt_steps s
  where s.package_id = p_source
  order by s.item_id, s.seq;
  select count(*) into v_n from gt_items i where i.package_id = p_target;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Items and steps (contract §2.3)
-- ---------------------------------------------------------------------------

-- gt_save_item(p_id, p_package, p_parent, p_name, p_weight, p_leaf) returns
-- uuid. Create (p_id null; p_parent is read on create only) or update an
-- item. p_leaf = {mode, drawing_id, area_m2, steps: [{id, name, weight,
-- color}]} with the steps in display order, null for an item without a
-- mode. Sibling weights are not checked (CR-8); step weights must sum to
-- 100%. Once the item has progress its mode is locked and its persisted
-- steps keep their order (new steps only at the end); a step that progress
-- references cannot be removed. Creating the first child of a leaf clears
-- the leaf's mode / drawing / area (the leaf had no zone, step or progress).
create or replace function gt_save_item(p_id uuid, p_package uuid, p_parent uuid, p_name text, p_weight numeric,
                                        p_leaf jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id        uuid := p_id;
  v_item      gt_items%rowtype;
  v_parent    gt_items%rowtype;
  v_parent_id uuid;
  v_leaf      jsonb;
  v_name      text;
  v_weight    numeric;
  v_children  boolean := false;
  v_progress  boolean := false;
  v_mode      text;
  v_drawing   uuid;
  v_area      numeric;
  v_steps     jsonb;
  v_n         int;
  v_e         jsonb;
  v_sname     text;
  v_color     text;
  v_w         numeric;
  v_pos       int;
  v_sum       numeric;
  v_seq       int;
  v_last      int;
  v_new_seen  boolean;
  v_ref       text;
  v_kept      uuid[];
  s_ids       uuid[] := '{}';
  s_names     text[] := '{}';
  s_lnames    text[] := '{}';
  s_colors    text[] := '{}';
  s_lcolors   text[] := '{}';
  s_weights   numeric[] := '{}';
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  v_leaf := case when jsonb_typeof(p_leaf) = 'null' then null else p_leaf end;

  -- 2. The package and parent (create) or the item (update), locked.
  if p_id is null then
    perform 1 from gt_packages pk where pk.id = p_package for update;
    if not found then
      raise exception 'Không tìm thấy gói thầu';
    end if;
    if p_parent is not null then
      perform 1 from gt_items i where i.id = p_parent and i.package_id = p_package;
      if not found then
        raise exception 'Không tìm thấy hạng mục cha';
      end if;
      perform gt_lock('item', p_parent);
      select * into v_parent from gt_items i where i.id = p_parent for update;
      if v_parent.level >= 4 then
        raise exception 'Hạng mục tối đa 4 cấp';
      end if;
      if exists (select 1 from gt_zones z where z.item_id = p_parent)
         or exists (select 1 from gt_steps s where s.item_id = p_parent)
         or gt_item_has_progress(p_parent) then
        raise exception 'Hạng mục đã có zone / bước / tiến độ, không thêm hạng mục con được';
      end if;
    end if;
    v_parent_id := p_parent;
  else
    select * into v_item from gt_items i where i.id = p_id;
    if not found or v_item.package_id is distinct from p_package then
      raise exception 'Không tìm thấy hạng mục';
    end if;
    perform gt_lock('item', p_id);
    select * into v_item from gt_items i where i.id = p_id for update;
    if not found then
      raise exception 'Không tìm thấy hạng mục';
    end if;
    v_parent_id := v_item.parent_id;
    v_children := exists (
      select 1 from gt_items c where c.package_id = v_item.package_id and c.parent_id = p_id);
    v_progress := gt_item_has_progress(p_id);
  end if;

  -- 3. Name, unique among the siblings.
  if v_name is null then
    raise exception 'Nhập tên hạng mục';
  end if;
  if length(v_name) > 200 then
    raise exception 'Tên hạng mục tối đa 200 ký tự';
  end if;
  if exists (
    select 1 from gt_items i
    where i.package_id = p_package and i.parent_id is not distinct from v_parent_id
      and lower(i.name) = lower(v_name) and i.id is distinct from p_id
  ) then
    raise exception 'Tên hạng mục «%» đã có ở cùng cấp', v_name;
  end if;

  -- 4. Weight in (0, 1].
  v_weight := round(p_weight, 6);
  if v_weight is null or v_weight <= 0 or v_weight > 1 then
    raise exception 'Tỉ trọng phải lớn hơn 0%% và không quá 100%%';
  end if;

  -- 5. Leaf or not. A new item without p_leaf is a group (see the header),
  -- except at level 4 (AM-7).
  if v_children and v_leaf is not null then
    raise exception 'Hạng mục có hạng mục con, không gắn bản vẽ / bước được';
  end if;
  if v_leaf is null
     and ((p_id is not null and v_item.mode is not null)
          or (case when p_id is null then coalesce(v_parent.level, 0) + 1 else v_item.level end) = 4) then
    raise exception 'Thiếu cấu hình hạng mục lá';
  end if;

  if v_leaf is not null then
    if jsonb_typeof(v_leaf) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (leaf)';
    end if;

    -- 6. Mode, locked once the item has progress.
    v_mode := gt_json_text(v_leaf, 'mode');
    if v_mode is null or v_mode not in ('zones', 'percent') then
      raise exception 'Loại hạng mục không hợp lệ';
    end if;
    if p_id is not null and v_progress and v_item.mode is distinct from v_mode then
      raise exception 'Hạng mục đã có tiến độ, không đổi loại được';
    end if;

    -- 7. Drawing: one of the package's; kept while the item has zones on it.
    v_drawing := gt_json_uuid(v_leaf, 'drawing_id', null);
    if v_drawing is not null
       and not exists (select 1 from gt_drawings dr where dr.id = v_drawing and dr.package_id = p_package) then
      raise exception 'Không tìm thấy bản vẽ';
    end if;
    if p_id is not null and v_drawing is distinct from v_item.drawing_id
       and exists (select 1 from gt_zones z where z.item_id = p_id and z.drawing_id is distinct from v_drawing) then
      raise exception 'Hạng mục đã có zone trên bản vẽ khác, gỡ zone trước khi đổi bản vẽ';
    end if;

    -- 8. Area: a percent item's own; a zones item's is the sum of its zones.
    if v_mode = 'percent' then
      v_area := round(gt_json_num(v_leaf, 'area_m2', null), 2);
      if v_area is not null and (v_area < 0 or v_area > 9999999999.99) then
        raise exception 'Diện tích không hợp lệ';
      end if;
    end if;

    -- 9. Steps, in display order.
    v_steps := v_leaf -> 'steps';
    if v_steps is null or jsonb_typeof(v_steps) = 'null' then
      v_steps := '[]'::jsonb;
    elsif jsonb_typeof(v_steps) <> 'array' then
      raise exception 'Dữ liệu không hợp lệ (steps)';
    end if;
    v_n := jsonb_array_length(v_steps);
    if v_n = 0 then
      raise exception 'Hạng mục cần ít nhất một bước';
    end if;
    if v_n > 20 then
      raise exception 'Tối đa 20 bước cho một hạng mục';
    end if;
    for v_e in
      select x.value from jsonb_array_elements(v_steps) with ordinality as x(value, ord) order by x.ord
    loop
      if jsonb_typeof(v_e) <> 'object' then
        raise exception 'Dữ liệu không hợp lệ (steps)';
      end if;
      v_sname := gt_json_text(v_e, 'name');
      if v_sname is null then
        raise exception 'Nhập tên bước';
      end if;
      if length(v_sname) > 100 then
        raise exception 'Tên bước tối đa 100 ký tự';
      end if;
      if lower(v_sname) = any (s_lnames) then
        raise exception 'Tên bước «%» bị trùng', v_sname;
      end if;
      v_color := gt_json_text(v_e, 'color');
      if v_color is null or v_color !~ '^#[0-9A-Fa-f]{6}$' then
        raise exception 'Màu của bước «%» không hợp lệ', v_sname;
      end if;
      v_pos := array_position(s_lcolors, lower(v_color));
      if v_pos is not null then
        raise exception 'Màu của bước «%» trùng với bước «%»', v_sname, s_names[v_pos];
      end if;
      v_w := round(gt_json_num(v_e, 'weight', null), 6);
      if v_w is null or v_w < 0 or v_w > 1 then
        raise exception 'Tỉ trọng bước «%» không hợp lệ', v_sname;
      end if;
      s_ids := array_append(s_ids, gt_json_uuid(v_e, 'id', null));
      s_names := array_append(s_names, v_sname);
      s_lnames := array_append(s_lnames, lower(v_sname));
      s_colors := array_append(s_colors, v_color);
      s_lcolors := array_append(s_lcolors, lower(v_color));
      s_weights := array_append(s_weights, v_w);
    end loop;
    v_sum := (select sum(x.w) from unnest(s_weights) as x(w));
    if abs(v_sum - 1) > 0.000001 then
      raise exception using message = 'Tổng tỉ trọng các bước phải bằng 100% (đang là '
        || replace(to_char(round(v_sum * 100, 2), 'FM9999990.00'), '.', ',') || '%)';
    end if;
    for v_pos in 1 .. v_n loop
      if s_ids[v_pos] is not null then
        if array_position(s_ids, s_ids[v_pos]) <> v_pos then
          raise exception 'Dữ liệu không hợp lệ (steps)';
        end if;
        if p_id is null
           or not exists (select 1 from gt_steps s where s.id = s_ids[v_pos] and s.item_id = p_id) then
          raise exception 'Không tìm thấy bước';
        end if;
      end if;
    end loop;
    v_kept := array_remove(s_ids, null);
    if p_id is not null then
      select s.name into v_ref
      from gt_steps s
      where s.item_id = p_id and s.id <> all (v_kept)
        and (exists (select 1 from gt_zone_states st where st.step_id = s.id)
          or exists (select 1 from gt_item_pcts ip where ip.step_id = s.id)
          or exists (select 1 from gt_zone_events e
                     where e.item_id = p_id and (e.from_step_id = s.id or e.to_step_id = s.id))
          or exists (select 1 from gt_pct_events e where e.step_id = s.id))
      order by s.seq
      limit 1;
      if v_ref is not null then
        raise exception 'Bước «%» đã có tiến độ, không xoá được', v_ref;
      end if;
      if v_progress then
        v_new_seen := false;
        v_last := 0;
        for v_pos in 1 .. v_n loop
          if s_ids[v_pos] is null then
            v_new_seen := true;
          else
            select s.seq into v_seq from gt_steps s where s.id = s_ids[v_pos];
            if v_new_seen or v_seq <= v_last then
              raise exception 'Hạng mục đã có tiến độ: không đổi thứ tự bước, chỉ thêm bước mới ở cuối';
            end if;
            v_last := v_seq;
          end if;
        end loop;
      end if;
    end if;
  end if;

  -- 10. Write the item, then its steps.
  if p_id is null then
    if v_parent_id is not null then
      update gt_items i set mode = null, drawing_id = null, area_m2 = null
      where i.id = v_parent_id and (i.mode is not null or i.drawing_id is not null or i.area_m2 is not null);
    end if;
    select coalesce(max(i.seq), 0) + 1 into v_seq
    from gt_items i
    where i.package_id = p_package and i.parent_id is not distinct from v_parent_id;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id, area_m2)
    values (p_package, v_parent_id, v_seq, v_name, v_weight, v_mode, v_drawing, v_area)
    returning id into v_id;
  elsif v_leaf is null then
    update gt_items i set name = v_name, weight = v_weight where i.id = p_id;
  else
    update gt_items i
    set name = v_name, weight = v_weight, mode = v_mode, drawing_id = v_drawing, area_m2 = v_area
    where i.id = p_id;
  end if;

  if v_leaf is not null then
    delete from gt_steps s where s.item_id = v_id and s.id <> all (v_kept);
    -- Renamed steps step aside first, so a swap of two names never meets
    -- gt_steps_name_key half way.
    update gt_steps s set name = '~' || s.id::text
    from unnest(s_ids, s_names) as x(id, name)
    where s.id = x.id and s.name is distinct from x.name;
    for v_pos in 1 .. v_n loop
      if s_ids[v_pos] is null then
        insert into gt_steps (package_id, item_id, seq, name, weight, color)
        values (p_package, v_id, v_pos, s_names[v_pos], s_weights[v_pos], s_colors[v_pos]);
      else
        update gt_steps s
        set seq = v_pos, name = s_names[v_pos], weight = s_weights[v_pos], color = s_colors[v_pos]
        where s.id = s_ids[v_pos];
      end if;
    end loop;
  end if;
  return v_id;
end;
$$;

-- gt_reorder_items(p_package uuid, p_parent uuid, p_ids uuid[]) returns
-- void. The new order of one sibling group (p_parent null = level 1);
-- p_ids must be exactly that group (GT-CFG-2 drag, siblings only).
create or replace function gt_reorder_items(p_package uuid, p_parent uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_have uuid[];
  v_want uuid[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  v_have := array(
    select i.id from gt_items i
    where i.package_id = p_package and i.parent_id is not distinct from p_parent
    order by i.id);
  v_want := array(select distinct x.id from unnest(coalesce(p_ids, '{}'::uuid[])) as x(id) order by x.id);
  if v_have <> v_want or cardinality(v_want) <> cardinality(coalesce(p_ids, '{}'::uuid[])) then
    raise exception 'Danh sách hạng mục đã thay đổi, tải lại rồi thử lại';
  end if;
  update gt_items i set seq = x.ord
  from unnest(p_ids) with ordinality as x(id, ord)
  where i.id = x.id and i.seq <> x.ord;
end;
$$;

-- gt_delete_item(p_id uuid) returns void. Deletes the item with its
-- subtree and steps; its zones become unassigned. Refused when any item of
-- the subtree has progress. The siblings are renumbered 1..n; a parent left
-- without children stays a group (mode null, AM-7).
create or replace function gt_delete_item(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item gt_items%rowtype;
  v_sub  uuid[];
  v_lock uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_item from gt_items i where i.id = p_id;
  if not found then
    raise exception 'Không tìm thấy hạng mục';
  end if;
  perform 1 from gt_packages pk where pk.id = v_item.package_id for update;
  v_sub := array(
    with recursive t(id) as (
      select p_id
      union all
      select c.id from gt_items c join t on c.parent_id = t.id where c.package_id = v_item.package_id
    )
    select t.id from t);
  for v_lock in
    select x.id from unnest(array_append(v_sub, v_item.parent_id)) as x(id)
    where x.id is not null order by x.id
  loop
    perform gt_lock('item', v_lock);
  end loop;
  if exists (select 1 from unnest(v_sub) as x(id) where gt_item_has_progress(x.id)) then
    raise exception 'Hạng mục đã có tiến độ, không xoá được';
  end if;
  delete from gt_items i where i.id = p_id;
  update gt_items i set seq = r.rn
  from (
    select c.id, row_number() over (order by c.seq, c.id) as rn
    from gt_items c
    where c.package_id = v_item.package_id and c.parent_id is not distinct from v_item.parent_id
  ) r
  where i.id = r.id and i.seq <> r.rn;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Drawings and zones (contract §2.4)
-- ---------------------------------------------------------------------------

-- gt_create_drawing(p_package uuid, p_name text) returns uuid. A drawing
-- without an image yet; the client uploads it, then gt_set_drawing_image.
create or replace function gt_create_drawing(p_package uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id   uuid;
  v_name text;
  v_seq  int;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  perform 1 from gt_packages pk where pk.id = p_package for update;
  if not found then
    raise exception 'Không tìm thấy gói thầu';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  if v_name is null then
    raise exception 'Nhập tên bản vẽ';
  end if;
  if length(v_name) > 200 then
    raise exception 'Tên bản vẽ tối đa 200 ký tự';
  end if;
  if exists (
    select 1 from gt_drawings dr where dr.package_id = p_package and lower(dr.name) = lower(v_name)
  ) then
    raise exception 'Tên bản vẽ «%» đã có trong gói', v_name;
  end if;
  select coalesce(max(dr.seq), 0) + 1 into v_seq from gt_drawings dr where dr.package_id = p_package;
  insert into gt_drawings (package_id, seq, name) values (p_package, v_seq, v_name)
  returning id into v_id;
  return v_id;
end;
$$;

-- gt_set_drawing_image(p_drawing, p_image_w, p_image_h, p_drawing_name,
--   p_drawing_page) returns text: the image path '<packageId>/<id>.png',
--   recorded after the upload with the PNG's size and where it came from.
--   An uploaded image is no longer a copy of a Sàn deck: source_deck_id is
--   cleared (AM-8).
create or replace function gt_set_drawing_image(p_drawing uuid, p_image_w int, p_image_h int, p_drawing_name text,
                                                p_drawing_page int)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draw gt_drawings%rowtype;
  v_path text;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_draw from gt_drawings dr where dr.id = p_drawing for no key update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ';
  end if;
  if p_image_w is null or p_image_h is null or p_image_w <= 0 or p_image_h <= 0 then
    raise exception 'Kích thước bản vẽ không hợp lệ';
  end if;
  if p_drawing_page is not null and p_drawing_page < 1 then
    raise exception 'Trang bản vẽ không hợp lệ';
  end if;
  v_path := v_draw.package_id::text || '/' || v_draw.id::text || '.png';
  update gt_drawings dr
  set image_path = v_path, image_w = p_image_w, image_h = p_image_h,
      drawing_name = nullif(btrim(normalize(p_drawing_name, NFC)), ''), drawing_page = p_drawing_page,
      source_deck_id = null
  where dr.id = p_drawing;
  return v_path;
end;
$$;

-- gt_rename_drawing(p_drawing uuid, p_name text) returns void.
create or replace function gt_rename_drawing(p_drawing uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draw gt_drawings%rowtype;
  v_name text;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_draw from gt_drawings dr where dr.id = p_drawing for no key update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  if v_name is null then
    raise exception 'Nhập tên bản vẽ';
  end if;
  if length(v_name) > 200 then
    raise exception 'Tên bản vẽ tối đa 200 ký tự';
  end if;
  if exists (
    select 1 from gt_drawings dr
    where dr.package_id = v_draw.package_id and lower(dr.name) = lower(v_name) and dr.id <> p_drawing
  ) then
    raise exception 'Tên bản vẽ «%» đã có trong gói', v_name;
  end if;
  update gt_drawings dr set name = v_name where dr.id = p_drawing;
end;
$$;

-- gt_delete_drawing(p_drawing uuid) returns text: the image path to remove
-- from the bucket (null without an image). Its zones go with it; items on
-- it lose their drawing (foreign key). Refused when a zone has progress.
create or replace function gt_delete_drawing(p_drawing uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draw  gt_drawings%rowtype;
  v_lock  uuid;
  v_codes text[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_draw from gt_drawings dr where dr.id = p_drawing for update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ';
  end if;
  for v_lock in select z.id from gt_zones z where z.drawing_id = p_drawing order by z.id loop
    perform gt_lock('zone', v_lock);
  end loop;
  select array_agg(z.code order by z.code) into v_codes
  from gt_zones z
  where z.drawing_id = p_drawing and gt_zone_has_progress(z.id);
  if v_codes is not null then
    raise exception using message = 'Bản vẽ có zone đã có tiến độ, không xoá được: ' || gt_code_list(v_codes);
  end if;
  delete from gt_drawings dr where dr.id = p_drawing;
  return v_draw.image_path;
end;
$$;

-- gt_copy_deck_zones(p_drawing uuid, p_deck uuid) returns int (zones
-- made). GT-DRW-7, R-BUCKET: after the client copied the deck's PNG to
-- '<packageId>/<drawingId>.png' (storage copy), the drawing takes the deck's
-- image size and origin and one unassigned zone per cell of the deck
-- (code, geometry, area to 2 decimals, not manual). Every cell code must
-- make a zone code -- trimmed, not blank, at most 30 characters, unique
-- case-insensitively -- or the copy is refused listing them (review M-3).
create or replace function gt_copy_deck_zones(p_drawing uuid, p_deck uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draw  gt_drawings%rowtype;
  v_deck  decks%rowtype;
  v_n     int;
  v_codes text[];
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_draw from gt_drawings dr where dr.id = p_drawing for no key update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ';
  end if;
  if exists (select 1 from gt_zones z where z.drawing_id = p_drawing) then
    raise exception 'Bản vẽ đã có zone, chỉ sao chép vào bản vẽ chưa có zone';
  end if;
  select * into v_deck from decks dk where dk.id = p_deck;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  if v_deck.image_path is null or v_deck.image_w is null or v_deck.image_h is null then
    raise exception 'Sàn chưa có bản vẽ';
  end if;
  select array_agg(case when b.k = '' then '(trống)' else b.k end order by lower(b.k), b.k collate "C")
    into v_codes
  from (
    select a.k, count(*) over (partition by lower(a.k)) as dup
    from (select btrim(normalize(c.code, NFC)) as k from cells c where c.deck_id = p_deck) a
  ) b
  where b.k = '' or length(b.k) > 30 or b.dup > 1;
  if v_codes is not null then
    raise exception using message = 'Mã ô không dùng được làm mã zone: ' || gt_code_list(v_codes);
  end if;
  update gt_drawings dr
  set image_path = v_draw.package_id::text || '/' || v_draw.id::text || '.png',
      image_w = v_deck.image_w, image_h = v_deck.image_h, drawing_name = v_deck.drawing_name,
      drawing_page = case when v_deck.drawing_page >= 1 then v_deck.drawing_page end,
      source_deck_id = v_deck.id
  where dr.id = p_drawing;
  insert into gt_zones (package_id, drawing_id, code, x, y, w, h, area_m2, area_manual)
  select v_draw.package_id, p_drawing, btrim(normalize(c.code, NFC)), c.x, c.y, c.w, c.h, round(c.area_m2, 2), false
  from cells c
  where c.deck_id = p_deck
  order by c.code;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- gt_save_zones(p_drawing uuid, p_zones jsonb) returns jsonb {inserted,
-- updated, deleted}. GT-DRW-5/6, R-MERGE, CR-9: p_zones is the drawing's
-- complete new zone set, [{id: uuid|null, code, x, y, w, h, area_m2,
-- area_manual, item_id: uuid|null}], keyed by id (null = new). A zone with
-- progress cannot be removed (deleted or merged away), reshaped or given
-- another item; its code and area may change. An item that gets zones here
-- and has no drawing takes this one.
create or replace function gt_save_zones(p_drawing uuid, p_zones jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draw    gt_drawings%rowtype;
  v_e       jsonb;
  v_code    text;
  v_label   text;
  v_x       numeric;
  v_y       numeric;
  v_w       numeric;
  v_h       numeric;
  v_area    numeric;
  v_zid     uuid;
  v_item    uuid;
  v_iname   text;
  v_idraw   uuid;
  v_lock    uuid;
  v_codes   text[];
  v_kept    uuid[];
  v_ins     int := 0;
  v_upd     int := 0;
  v_del     int := 0;
  z_ids     uuid[] := '{}';
  z_codes   text[] := '{}';
  z_lcodes  text[] := '{}';
  z_x       numeric[] := '{}';
  z_y       numeric[] := '{}';
  z_w       numeric[] := '{}';
  z_h       numeric[] := '{}';
  z_areas   numeric[] := '{}';
  z_manuals boolean[] := '{}';
  z_items   uuid[] := '{}';
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình gói thầu' using errcode = '42501';
  end if;
  select * into v_draw from gt_drawings dr where dr.id = p_drawing for no key update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ';
  end if;
  if v_draw.image_path is null then
    raise exception 'Bản vẽ chưa có ảnh, tải ảnh lên trước';
  end if;
  if p_zones is null or jsonb_typeof(p_zones) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (zones)';
  end if;
  if jsonb_array_length(p_zones) > 2000 then
    raise exception 'Tối đa 2000 zone trên một bản vẽ';
  end if;

  -- 4. Every zone of the payload.
  for v_e in
    select x.value from jsonb_array_elements(p_zones) with ordinality as x(value, ord) order by x.ord
  loop
    if jsonb_typeof(v_e) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (zones)';
    end if;
    v_code := gt_json_text(v_e, 'code');
    if v_code is null then
      raise exception 'Nhập mã zone';
    end if;
    if length(v_code) > 30 then
      raise exception 'Mã zone tối đa 30 ký tự';
    end if;
    if lower(v_code) = any (z_lcodes) then
      raise exception 'Mã zone «%» bị trùng', v_code;
    end if;
    v_label := 'Zone ' || v_code || ': ';
    v_x := round(gt_json_num(v_e, 'x', v_label), 6);
    v_y := round(gt_json_num(v_e, 'y', v_label), 6);
    v_w := round(gt_json_num(v_e, 'w', v_label), 6);
    v_h := round(gt_json_num(v_e, 'h', v_label), 6);
    if v_x is null or v_y is null or v_w is null or v_h is null
       or v_x < 0 or v_y < 0 or v_w <= 0 or v_h <= 0 or v_x + v_w > 1.000001 or v_y + v_h > 1.000001 then
      raise exception 'Toạ độ zone «%» không hợp lệ', v_code;
    end if;
    v_area := round(gt_json_num(v_e, 'area_m2', v_label), 2);
    if v_area is null or v_area < 0 or v_area > 9999999999.99 then
      raise exception 'Diện tích zone «%» không hợp lệ', v_code;
    end if;
    v_zid := gt_json_uuid(v_e, 'id', v_label);
    if v_zid is not null then
      if v_zid = any (z_ids) then
        raise exception '%Dữ liệu không hợp lệ (id)', v_label;
      end if;
      if not exists (select 1 from gt_zones z where z.id = v_zid and z.drawing_id = p_drawing) then
        raise exception 'Zone «%» không thuộc bản vẽ này', v_code;
      end if;
    end if;
    v_item := gt_json_uuid(v_e, 'item_id', v_label);
    if v_item is not null then
      select i.name, i.drawing_id into v_iname, v_idraw
      from gt_items i
      where i.id = v_item and i.package_id = v_draw.package_id and i.mode is not null
        and not exists (select 1 from gt_items c where c.package_id = i.package_id and c.parent_id = i.id);
      if not found then
        raise exception 'Zone «%»: chỉ gán cho hạng mục lá của gói', v_code;
      end if;
      if v_idraw is not null and v_idraw <> p_drawing then
        raise exception 'Hạng mục «%» đã gắn với bản vẽ khác', v_iname;
      end if;
    end if;
    z_ids := array_append(z_ids, v_zid);
    z_codes := array_append(z_codes, v_code);
    z_lcodes := array_append(z_lcodes, lower(v_code));
    z_x := array_append(z_x, v_x);
    z_y := array_append(z_y, v_y);
    z_w := array_append(z_w, v_w);
    z_h := array_append(z_h, v_h);
    z_areas := array_append(z_areas, v_area);
    z_manuals := array_append(z_manuals, coalesce(gt_json_bool(v_e, 'area_manual', v_label), false));
    z_items := array_append(z_items, v_item);
  end loop;

  -- 5. Every item touched (before or after), then every persisted zone.
  for v_lock in
    select s.id from (
      select z.item_id as id from gt_zones z where z.drawing_id = p_drawing
      union
      select x.id from unnest(z_items) as x(id)
    ) s
    where s.id is not null
    order by s.id
  loop
    perform gt_lock('item', v_lock);
  end loop;
  for v_lock in select z.id from gt_zones z where z.drawing_id = p_drawing order by z.id loop
    perform gt_lock('zone', v_lock);
  end loop;

  -- 6. Zones with progress keep their place, shape and item (R-MERGE).
  select array_agg(z.code order by z.code) into v_codes
  from gt_zones z
  left join unnest(z_ids, z_x, z_y, z_w, z_h, z_items) as p(id, x, y, w, h, item_id) on p.id = z.id
  where z.drawing_id = p_drawing and gt_zone_has_progress(z.id)
    and (p.id is null or z.x <> p.x or z.y <> p.y or z.w <> p.w or z.h <> p.h
         or z.item_id is distinct from p.item_id);
  if v_codes is not null then
    raise exception using message =
      'Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: ' || gt_code_list(v_codes);
  end if;

  -- 7. Write: removed zones go; a zone whose code changes steps aside to a
  -- temporary code ('~' + 29 hex digits of its id, within the 30-character
  -- limit), so a swap of codes never meets gt_zones_code_key half way; then
  -- every changed zone takes its values and the new zones come in.
  v_kept := array_remove(z_ids, null);
  delete from gt_zones z where z.drawing_id = p_drawing and z.id <> all (v_kept);
  get diagnostics v_del = row_count;
  update gt_zones z set code = '~' || left(replace(z.id::text, '-', ''), 29)
  from unnest(z_ids, z_codes) as p(id, code)
  where z.id = p.id and z.code is distinct from p.code;
  update gt_zones z
  set code = p.code, x = p.x, y = p.y, w = p.w, h = p.h, area_m2 = p.area, area_manual = p.manual,
      item_id = p.item_id
  from unnest(z_ids, z_codes, z_x, z_y, z_w, z_h, z_areas, z_manuals, z_items)
    as p(id, code, x, y, w, h, area, manual, item_id)
  where z.id = p.id
    and (z.code, z.x, z.y, z.w, z.h, z.area_m2, z.area_manual, z.item_id)
        is distinct from (p.code, p.x, p.y, p.w, p.h, p.area, p.manual, p.item_id);
  get diagnostics v_upd = row_count;
  insert into gt_zones (package_id, drawing_id, code, x, y, w, h, area_m2, area_manual, item_id)
  select v_draw.package_id, p_drawing, p.code, p.x, p.y, p.w, p.h, p.area, p.manual, p.item_id
  from unnest(z_ids, z_codes, z_x, z_y, z_w, z_h, z_areas, z_manuals, z_items)
    with ordinality as p(id, code, x, y, w, h, area, manual, item_id, ord)
  where p.id is null
  order by p.ord;
  get diagnostics v_ins = row_count;
  update gt_items i set drawing_id = p_drawing where i.id = any (z_items) and i.drawing_id is null;
  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'deleted', v_del);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------
revoke all on function gt_save_contractor(uuid, text, text, boolean) from public, anon;
revoke all on function gt_delete_contractor(uuid) from public, anon;
revoke all on function gt_link_account(uuid, uuid) from public, anon;
revoke all on function gt_unlink_account(uuid) from public, anon;
revoke all on function gt_set_account_packages(uuid, uuid[]) from public, anon;
revoke all on function gt_save_package(uuid, uuid, uuid, text, text, date, date, text, int) from public, anon;
revoke all on function gt_delete_package(uuid) from public, anon;
revoke all on function gt_set_package_accounts(uuid, uuid[]) from public, anon;
revoke all on function gt_copy_config(uuid, uuid) from public, anon;
revoke all on function gt_save_item(uuid, uuid, uuid, text, numeric, jsonb) from public, anon;
revoke all on function gt_reorder_items(uuid, uuid, uuid[]) from public, anon;
revoke all on function gt_delete_item(uuid) from public, anon;
revoke all on function gt_create_drawing(uuid, text) from public, anon;
revoke all on function gt_set_drawing_image(uuid, int, int, text, int) from public, anon;
revoke all on function gt_rename_drawing(uuid, text) from public, anon;
revoke all on function gt_delete_drawing(uuid) from public, anon;
revoke all on function gt_copy_deck_zones(uuid, uuid) from public, anon;
revoke all on function gt_save_zones(uuid, jsonb) from public, anon;
grant execute on function gt_save_contractor(uuid, text, text, boolean) to authenticated;
grant execute on function gt_delete_contractor(uuid) to authenticated;
grant execute on function gt_link_account(uuid, uuid) to authenticated;
grant execute on function gt_unlink_account(uuid) to authenticated;
grant execute on function gt_set_account_packages(uuid, uuid[]) to authenticated;
grant execute on function gt_save_package(uuid, uuid, uuid, text, text, date, date, text, int) to authenticated;
grant execute on function gt_delete_package(uuid) to authenticated;
grant execute on function gt_set_package_accounts(uuid, uuid[]) to authenticated;
grant execute on function gt_copy_config(uuid, uuid) to authenticated;
grant execute on function gt_save_item(uuid, uuid, uuid, text, numeric, jsonb) to authenticated;
grant execute on function gt_reorder_items(uuid, uuid, uuid[]) to authenticated;
grant execute on function gt_delete_item(uuid) to authenticated;
grant execute on function gt_create_drawing(uuid, text) to authenticated;
grant execute on function gt_set_drawing_image(uuid, int, int, text, int) to authenticated;
grant execute on function gt_rename_drawing(uuid, text) to authenticated;
grant execute on function gt_delete_drawing(uuid) to authenticated;
grant execute on function gt_copy_deck_zones(uuid, uuid) to authenticated;
grant execute on function gt_save_zones(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Prove it
-- ---------------------------------------------------------------------------
-- Shape, then behaviour on probe rows rolled back (GTPRB). Probe accounts
-- as in 0054: admin / gs (member) / gs2 / viewer / storekeeper / contractor
-- U1 (given K) / U2 / U3. The admin's calls run as `authenticated` (SET ROLE
-- inside the probe), as the app calls them; progress rows, which only 0056
-- writes, are inserted directly as the migration role.
do $$
declare
  n        int;
  f        text;
  msg      text;
  st       text;
  i        int;
  v_call   text;
  pair     text[];
  checks   text[];
  calls    text[];
  me       name := current_user;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today    date := gt_today();
  rpcs     text[] := array[
    'public.gt_save_contractor(uuid, text, text, boolean)', 'public.gt_delete_contractor(uuid)',
    'public.gt_link_account(uuid, uuid)', 'public.gt_unlink_account(uuid)',
    'public.gt_set_account_packages(uuid, uuid[])',
    'public.gt_save_package(uuid, uuid, uuid, text, text, date, date, text, integer)',
    'public.gt_delete_package(uuid)', 'public.gt_set_package_accounts(uuid, uuid[])',
    'public.gt_copy_config(uuid, uuid)', 'public.gt_save_item(uuid, uuid, uuid, text, numeric, jsonb)',
    'public.gt_reorder_items(uuid, uuid, uuid[])', 'public.gt_delete_item(uuid)',
    'public.gt_create_drawing(uuid, text)', 'public.gt_set_drawing_image(uuid, integer, integer, text, integer)',
    'public.gt_rename_drawing(uuid, text)', 'public.gt_delete_drawing(uuid)',
    'public.gt_copy_deck_zones(uuid, uuid)', 'public.gt_save_zones(uuid, jsonb)'];
  roles    text[] := array['admin', 'gs', 'gs', 'viewer', 'storekeeper', 'contractor', 'contractor', 'contractor'];
  ids      uuid[] := '{}';
  uid      uuid;
  admin_id uuid;
  gs_id    uuid;
  u1       uuid;
  u2       uuid;
  u3       uuid;
  prj      uuid;
  deck     uuid;
  deck2    uuid;
  deck3    uuid;
  c1       uuid;
  c2       uuid;
  c1_name  text := 'Probe NT1 ' || suffix;
  c2_name  text := 'Probe NT2 ' || suffix;
  pk       uuid;
  pk2      uuid;
  pk3      uuid;
  pk_code  text := 'K-' || suffix;
  g1       uuid;
  l11      uuid;
  l12      uuid;
  lp       uuid;
  h2       uuid;
  h3       uuid;
  h4       uuid;
  st1      uuid;
  d1       uuid;
  d2       uuid;
  d3       uuid;
  z1       uuid;
  z2       uuid;
  z3       uuid;
  res      jsonb;
  base     jsonb;
  l11_steps jsonb;
  paths    text[];
  steps_a  jsonb := '[{"id": null, "name": "Lớp 1", "weight": 0.25, "color": "#1F77B4"},
                      {"id": null, "name": "Lớp 2", "weight": 0.15, "color": "#FF7F0E"},
                      {"id": null, "name": "Lớp 3", "weight": 0.35, "color": "#2CA02C"},
                      {"id": null, "name": "Lớp 4", "weight": 0.15, "color": "#D62728"},
                      {"id": null, "name": "Final", "weight": 0.10, "color": "#9467BD"}]';
  steps_b  jsonb := '[{"id": null, "name": "Lớp 1", "weight": 0.40, "color": "#1F77B4"},
                      {"id": null, "name": "Lớp 2", "weight": 0.15, "color": "#FF7F0E"},
                      {"id": null, "name": "Lớp 3", "weight": 0.20, "color": "#2CA02C"},
                      {"id": null, "name": "Lớp 4", "weight": 0.15, "color": "#D62728"},
                      {"id": null, "name": "Final", "weight": 0.10, "color": "#9467BD"}]';
  steps_c  jsonb := '[{"id": null, "name": "Lớp 1", "weight": 0.40, "color": "#1F77B4"},
                      {"id": null, "name": "Lớp 2", "weight": 0.15, "color": "#FF7F0E"},
                      {"id": null, "name": "Lớp 3", "weight": 0.25, "color": "#2CA02C"},
                      {"id": null, "name": "Lớp 4", "weight": 0.15, "color": "#D62728"},
                      {"id": null, "name": "Final", "weight": 0.05, "color": "#9467BD"}]';
  leaf_a   jsonb;
begin
  -- Shape: eighteen client functions, pinned volatile security definer,
  -- anon no, authenticated yes.
  foreach f in array rpcs loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(f) and prosecdef and provolatile = 'v'
      and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0055: % is not a pinned volatile security definer function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0055: % has the wrong grants', f;
    end if;
  end loop;
  -- Every gt_ function pinned and one overload each; the definer set is the
  -- four of 0054 and these eighteen; gt_code_list is internal.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    and not coalesce(proconfig @> array['search_path=public, pg_temp'], false);
  if n <> 0 then
    raise exception '0055: % gt_ function(s) without a pinned search_path', n;
  end if;
  select count(*) into n from (
    select proname from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'gt\_%'
    group by proname having count(*) > 1
  ) d;
  if n <> 0 then
    raise exception '0055: % gt_ function name(s) have more than one overload', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname like 'gt\_%' and prosecdef;
  if n <> 22 then
    raise exception '0055: % gt_ security definer functions, expected 22', n;
  end if;
  if has_function_privilege('anon', 'public.gt_code_list(text[])', 'execute')
     or has_function_privilege('authenticated', 'public.gt_code_list(text[])', 'execute') then
    raise exception '0055: anon or authenticated can execute gt_code_list';
  end if;
  if gt_code_list(array['Z1', 'Z2']) is distinct from 'Z1, Z2'
     or gt_code_list(array(select 'Z' || g from generate_series(1, 21) g order by g))
        is distinct from 'Z1, Z2, Z3, Z4, Z5, Z6, Z7, Z8, Z9, Z10, Z11, Z12, Z13, Z14, Z15, Z16, Z17, Z18, Z19, Z20, …' then
    raise exception '0055: gt_code_list() is wrong';
  end if;

  begin
    -- Probe accounts and the rows only SQL writes: a project (the gs is a
    -- member), a Sàn deck with a drawing and two cells, a deck without one.
    for i in 1 .. 8 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0055_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0055_probe_' || i || '_' || suffix, '0055 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    gs_id := ids[2];
    u1 := ids[6];
    u2 := ids[7];
    u3 := ids[8];
    insert into projects (name, code) values ('0055 probe', '__0055_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, gs_id);
    insert into decks (project_id, seq, name, code, image_path, image_w, image_h, drawing_name, drawing_page)
    values (prj, 1, 'Probe deck', 'PD', prj::text || '/probe.png', 1000, 500, 'probe.pdf', 2)
    returning id into deck;
    insert into cells (deck_id, code, x, y, w, h, area_m2)
    values (deck, 'B1', 0.5, 0, 0.5, 1, 20.125), (deck, 'A1', 0, 0, 0.5, 1, 30);
    insert into decks (project_id, seq, name, code) values (prj, 2, 'Probe deck 2', 'PD2') returning id into deck2;
    -- A deck whose cell codes cannot be zone codes (review M-3).
    insert into decks (project_id, seq, name, code, image_path, image_w, image_h)
    values (prj, 3, 'Probe deck 3', 'PD3', prj::text || '/probe3.png', 100, 100)
    returning id into deck3;
    insert into cells (deck_id, code, x, y, w, h, area_m2)
    values (deck3, 'C1', 0, 0, 0.5, 0.5, 1), (deck3, 'c1', 0.5, 0, 0.5, 0.5, 1),
           (deck3, repeat('L', 31), 0, 0.5, 0.5, 0.5, 1), (deck3, 'D1', 0.5, 0.5, 0.5, 0.5, 1);

    -- As the admin, through the client role.
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    perform set_config('role', 'authenticated', true);
    if not is_admin() then
      raise exception '0055: the probe cannot act as an admin';
    end if;

    -- Contractors and accounts.
    c1 := gt_save_contractor(null, '  ' || c1_name || ' ', ' Ghi chú ', null);
    c2 := gt_save_contractor(null, c2_name, null, true);
    if not exists (
      select 1 from gt_contractors where id = c1 and name = c1_name and note = 'Ghi chú' and active
    ) then
      raise exception '0055: gt_save_contractor did not store a trimmed, active contractor';
    end if;
    perform gt_link_account(u1, c1);
    perform gt_link_account(u2, c1);
    perform gt_link_account(u3, c2);
    perform gt_link_account(u1, c1);
    if (select count(*) from gt_contractor_accounts where user_id in (u1, u2, u3)) <> 3 then
      raise exception '0055: gt_link_account did not link the three accounts once each';
    end if;
    checks := array[
      [format('select gt_save_contractor(null, %L, null, true)', upper(c1_name)),
       'Nhà thầu «' || upper(c1_name) || '» đã có'],
      [format('select gt_save_contractor(null, %L, null, true)', '   '), 'Nhập tên nhà thầu'],
      [format('select gt_save_contractor(null, %L, null, true)', repeat('x', 201)), 'Tên nhà thầu tối đa 200 ký tự'],
      [format('select gt_save_contractor(%L, %L, null, true)', gen_random_uuid(), 'x'), 'Không tìm thấy nhà thầu'],
      [format('select gt_link_account(%L, %L)', gs_id, c1), 'Tài khoản không phải tài khoản Nhà thầu'],
      [format('select gt_link_account(%L, %L)', u1, c2), 'Tài khoản đã gắn với nhà thầu «' || c1_name || '»'],
      [format('select gt_link_account(%L, %L)', gen_random_uuid(), c1), 'Không tìm thấy tài khoản'],
      [format('select gt_link_account(%L, %L)', u1, gen_random_uuid()), 'Không tìm thấy nhà thầu'],
      [format('select gt_set_account_packages(%L, %L::uuid[])', gs_id, '{}'), 'Tài khoản chưa gắn nhà thầu']];
    foreach pair slice 1 in array checks loop
      msg := null;
      begin
        execute pair[1];
      exception when raise_exception then msg := sqlerrm;
      end;
      if msg is distinct from pair[2] then
        raise exception '0055: % said % (expected %)', pair[1], msg, pair[2];
      end if;
    end loop;

    -- Packages and the accounts given them.
    pk := gt_save_package(null, prj, c1, ' ' || pk_code || ' ', ' Gói K ', today - 10, today + 30, 'active', null);
    pk2 := gt_save_package(null, prj, c1, 'K2-' || suffix, 'Gói K2', today, today, 'active', 0);
    pk3 := gt_save_package(null, prj, c1, 'K3-' || suffix, 'Gói K3', today, today, 'done', 30);
    if not exists (
      select 1 from gt_packages
      where id = pk and code = pk_code and name = 'Gói K' and edit_window_days = 3 and status = 'active'
        and project_id = prj and contractor_id = c1
    ) then
      raise exception '0055: gt_save_package did not store the trimmed package with its defaults';
    end if;
    perform gt_set_package_accounts(pk, array[u1, u1]);
    perform gt_set_account_packages(u2, array[pk2, pk3, pk2]);
    if (select count(*) from gt_package_accounts where user_id = u2) <> 2
       or (select count(*) from gt_package_accounts where package_id = pk) <> 1 then
      raise exception '0055: the package accounts are not as set';
    end if;
    perform gt_set_account_packages(u2, '{}'::uuid[]);
    if exists (select 1 from gt_package_accounts where user_id = u2) then
      raise exception '0055: gt_set_account_packages did not clear the account''s packages';
    end if;
    perform gt_save_contractor(c2, c2_name, null, false);
    checks := array[
      [format('select gt_save_package(null, null, %L, %L, %L, %L, %L, %L, 3)', c1, 'X', 'X', today, today, 'active'),
       'Chọn dự án'],
      [format('select gt_save_package(null, %L, %L, %L, %L, %L, %L, %L, 3)',
              gen_random_uuid(), c1, 'X', 'X', today, today, 'active'), 'Không tìm thấy dự án'],
      [format('select gt_save_package(null, %L, null, %L, %L, %L, %L, %L, 3)', prj, 'X', 'X', today, today, 'active'),
       'Chọn nhà thầu'],
      [format('select gt_save_package(null, %L, %L, %L, %L, %L, %L, %L, 3)', prj, c2, 'X', 'X', today, today, 'active'),
       'Nhà thầu «' || c2_name || '» đã ngưng hợp tác'],
      [format('select gt_save_package(null, %L, %L, %L, %L, %L, %L, %L, 3)',
              prj, c1, lower(pk_code), 'X', today, today, 'active'), 'Mã gói «' || lower(pk_code) || '» đã có'],
      [format('select gt_save_package(null, %L, %L, %L, %L, %L, %L, %L, 3)', prj, c1, ' ', 'X', today, today, 'active'),
       'Nhập mã gói'],
      [format('select gt_save_package(null, %L, %L, %L, %L, null, %L, %L, 3)', prj, c1, 'X', 'X', today, 'active'),
       'Chọn ngày bắt đầu và ngày kết thúc'],
      [format('select gt_save_package(null, %L, %L, %L, %L, %L, %L, %L, 3)',
              prj, c1, 'X', 'X', today, today - 1, 'active'), 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu'],
      [format('select gt_save_package(null, %L, %L, %L, %L, %L, %L, %L, 3)', prj, c1, 'X', 'X', today, today, 'closed'),
       'Trạng thái không hợp lệ'],
      [format('select gt_save_package(null, %L, %L, %L, %L, %L, %L, %L, 31)', prj, c1, 'X', 'X', today, today, 'active'),
       'Số ngày được sửa phải từ 0 đến 30'],
      [format('select gt_save_package(%L, %L, %L, %L, %L, %L, %L, %L, 3)',
              gen_random_uuid(), prj, c1, 'X', 'X', today, today, 'active'), 'Không tìm thấy gói thầu'],
      [format('select gt_set_package_accounts(%L, %L::uuid[])', pk, array[u3]), 'Tài khoản thuộc nhà thầu khác'],
      [format('select gt_set_package_accounts(%L, %L::uuid[])', pk, array[gs_id]), 'Tài khoản chưa gắn nhà thầu'],
      [format('select gt_set_package_accounts(%L, %L::uuid[])', gen_random_uuid(), '{}'), 'Không tìm thấy gói thầu'],
      [format('select gt_set_account_packages(%L, %L::uuid[])', u3, array[pk]), 'Tài khoản thuộc nhà thầu khác'],
      [format('select gt_set_account_packages(%L, %L::uuid[])', u1, array[gen_random_uuid()]), 'Không tìm thấy gói thầu'],
      [format('select gt_delete_contractor(%L)', c1), 'Nhà thầu đã có gói thầu, không xoá được; chuyển sang Ngưng hợp tác'],
      [format('select gt_delete_contractor(%L)', c2), 'Nhà thầu còn tài khoản, gỡ tài khoản trước khi xoá']];
    foreach pair slice 1 in array checks loop
      msg := null;
      begin
        execute pair[1];
      exception when raise_exception then msg := sqlerrm;
      end;
      if msg is distinct from pair[2] then
        raise exception '0055: % said % (expected %)', pair[1], msg, pair[2];
      end if;
    end loop;
    -- A package given to accounts keeps its contractor (trigger, CR-19).
    perform gt_save_contractor(c2, c2_name, null, true);
    msg := null;
    begin
      perform gt_save_package(pk, prj, c2, pk_code, 'Gói K', today - 10, today + 30, 'active', 3);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Gói đã giao cho tài khoản của nhà thầu cũ, gỡ tài khoản trước khi đổi nhà thầu' then
      raise exception '0055: a package given to accounts changed its contractor (%)', msg;
    end if;
    perform gt_unlink_account(u3);
    perform gt_unlink_account(u3);
    perform gt_delete_contractor(c2);
    if exists (select 1 from gt_contractors where id = c2) then
      raise exception '0055: gt_delete_contractor did not delete a contractor without packages or accounts';
    end if;

    -- The item tree (DailyRP shape): group 1 "Khu 1" with two zones leaves,
    -- a percent leaf, and a chain of groups down to level 4.
    leaf_a := jsonb_build_object('mode', 'zones', 'drawing_id', null, 'area_m2', null, 'steps', steps_a);
    g1 := gt_save_item(null, pk, null, 'Khu 1', 0.55, null);
    l11 := gt_save_item(null, pk, g1, 'Structure', 0.9, leaf_a);
    l12 := gt_save_item(null, pk, g1, 'Truss', 0.1,
                        jsonb_build_object('mode', 'zones', 'drawing_id', null, 'area_m2', 12, 'steps', steps_b));
    lp := gt_save_item(null, pk, null, ' Floor CD ', 0.45,
                       jsonb_build_object('mode', 'percent', 'drawing_id', null, 'area_m2', 4500.004, 'steps', steps_c));
    h2 := gt_save_item(null, pk, g1, 'Nhóm 2', 0.1, null);
    h3 := gt_save_item(null, pk, h2, 'Nhóm 3', 1, null);
    h4 := gt_save_item(null, pk, h3, 'Nhóm 4', 1, leaf_a);
    if (select string_agg(name || ':' || level || ':' || seq || ':' || coalesce(mode, '-') || ':'
                          || coalesce(area_m2::text, '-'), ',' order by level, name)
        from gt_items where package_id = pk)
       is distinct from 'Floor CD:1:2:percent:4500.00,Khu 1:1:1:-:-,Nhóm 2:2:3:-:-,Structure:2:1:zones:-,'
                        'Truss:2:2:zones:-,Nhóm 3:3:1:-:-,Nhóm 4:4:1:zones:-' then
      raise exception '0055: the probe item tree is wrong: %',
        (select string_agg(name || ':' || level || ':' || seq || ':' || coalesce(mode, '-') || ':'
                           || coalesce(area_m2::text, '-'), ',' order by level, name)
         from gt_items where package_id = pk);
    end if;
    if (select string_agg(name || '=' || weight::text, ',' order by seq) from gt_steps where item_id = l11)
       is distinct from 'Lớp 1=0.250000,Lớp 2=0.150000,Lớp 3=0.350000,Lớp 4=0.150000,Final=0.100000' then
      raise exception '0055: the steps of the probe leaf are wrong';
    end if;
    checks := array[
      [format('select gt_save_item(null, %L, %L, %L, 1, null)', pk, h4, 'X'), 'Hạng mục tối đa 4 cấp'],
      -- AM-7: no group at level 4.
      [format('select gt_save_item(null, %L, %L, %L, 1, null)', pk, h3, 'X'), 'Thiếu cấu hình hạng mục lá'],
      [format('select gt_save_item(null, %L, %L, %L, 1, null)', pk, l11, 'X'),
       'Hạng mục đã có zone / bước / tiến độ, không thêm hạng mục con được'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'steps',
                '[{"name": "A", "weight": 0.5, "color": "#111111"}, {"name": "B", "weight": 0.45, "color": "#222222"}]'::jsonb)),
       'Tổng tỉ trọng các bước phải bằng 100% (đang là 95,00%)'],
      [format('select gt_save_item(null, %L, null, %L, 0, null)', pk, 'X'), 'Tỉ trọng phải lớn hơn 0% và không quá 100%'],
      [format('select gt_save_item(null, %L, null, %L, 1.5, null)', pk, 'X'), 'Tỉ trọng phải lớn hơn 0% và không quá 100%'],
      [format('select gt_save_item(null, %L, %L, %L, 0.5, %L::jsonb)', pk, g1, ' STRUCTURE ', leaf_a),
       'Tên hạng mục «STRUCTURE» đã có ở cùng cấp'],
      [format('select gt_save_item(null, %L, null, %L, 1, null)', pk, '  '), 'Nhập tên hạng mục'],
      [format('select gt_save_item(%L, %L, null, %L, 0.9, null)', l11, pk, 'Structure'), 'Thiếu cấu hình hạng mục lá'],
      [format('select gt_save_item(%L, %L, null, %L, 0.55, %L::jsonb)', g1, pk, 'Khu 1', leaf_a),
       'Hạng mục có hạng mục con, không gắn bản vẽ / bước được'],
      [format('select gt_save_item(null, %L, %L, %L, 1, null)', pk, gen_random_uuid(), 'X'), 'Không tìm thấy hạng mục cha'],
      [format('select gt_save_item(null, %L, null, %L, 1, null)', gen_random_uuid(), 'X'), 'Không tìm thấy gói thầu'],
      [format('select gt_save_item(%L, %L, null, %L, 1, null)', l11, pk2, 'X'), 'Không tìm thấy hạng mục'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'lines', 'steps', steps_a)), 'Loại hạng mục không hợp lệ'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'steps', '[]'::jsonb)), 'Hạng mục cần ít nhất một bước'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'steps',
                '[{"name": "Lớp 1", "weight": 0.5, "color": "#111111"}, {"name": " lớp 1 ", "weight": 0.5, "color": "#222222"}]'::jsonb)),
       'Tên bước «lớp 1» bị trùng'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'steps',
                '[{"name": "A", "weight": 0.5, "color": "#aabbcc"}, {"name": "B", "weight": 0.5, "color": "#AABBCC"}]'::jsonb)),
       'Màu của bước «B» trùng với bước «A»'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'steps', '[{"name": "A", "weight": 1, "color": "red"}]'::jsonb)),
       'Màu của bước «A» không hợp lệ'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'steps', '[{"name": "A", "weight": 1.2, "color": "#111111"}]'::jsonb)),
       'Tỉ trọng bước «A» không hợp lệ'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'drawing_id', gen_random_uuid(), 'steps', steps_a)),
       'Không tìm thấy bản vẽ'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'percent', 'area_m2', -1, 'steps', steps_a)), 'Diện tích không hợp lệ'],
      [format('select gt_save_item(null, %L, null, %L, 1, %L::jsonb)', pk, 'X',
              jsonb_build_object('mode', 'zones', 'steps',
                jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', 'A', 'weight', 1, 'color', '#111111')))),
       'Không tìm thấy bước']];
    foreach pair slice 1 in array checks loop
      msg := null;
      begin
        execute pair[1];
      exception when raise_exception then msg := sqlerrm;
      end;
      if msg is distinct from pair[2] then
        raise exception '0055: % said % (expected %)', pair[1], msg, pair[2];
      end if;
    end loop;

    -- Drawings and zones.
    d1 := gt_create_drawing(pk, ' Sub Cellar Deck ');
    d2 := gt_create_drawing(pk, 'D2');
    checks := array[
      [format('select gt_create_drawing(%L, %L)', pk, 'sub cellar deck'), 'Tên bản vẽ «sub cellar deck» đã có trong gói'],
      [format('select gt_create_drawing(%L, %L)', pk, ''), 'Nhập tên bản vẽ'],
      [format('select gt_create_drawing(%L, %L)', gen_random_uuid(), 'X'), 'Không tìm thấy gói thầu'],
      [format('select gt_rename_drawing(%L, %L)', d2, ' SUB CELLAR DECK '), 'Tên bản vẽ «SUB CELLAR DECK» đã có trong gói'],
      [format('select gt_rename_drawing(%L, %L)', gen_random_uuid(), 'X'), 'Không tìm thấy bản vẽ'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1, '[]'), 'Bản vẽ chưa có ảnh, tải ảnh lên trước'],
      [format('select gt_set_drawing_image(%L, 0, 10, null, null)', d1), 'Kích thước bản vẽ không hợp lệ'],
      [format('select gt_set_drawing_image(%L, 10, 10, null, 0)', d1), 'Trang bản vẽ không hợp lệ'],
      [format('select gt_set_drawing_image(%L, 10, 10, null, null)', gen_random_uuid()), 'Không tìm thấy bản vẽ']];
    foreach pair slice 1 in array checks loop
      msg := null;
      begin
        execute pair[1];
      exception when raise_exception then msg := sqlerrm;
      end;
      if msg is distinct from pair[2] then
        raise exception '0055: % said % (expected %)', pair[1], msg, pair[2];
      end if;
    end loop;
    f := gt_set_drawing_image(d1, 1000, 800, ' A.pdf ', 1);
    if f is distinct from pk::text || '/' || d1::text || '.png' or not exists (
      select 1 from gt_drawings
      where id = d1 and name = 'Sub Cellar Deck' and seq = 1 and image_path = f and image_w = 1000 and image_h = 800
        and drawing_name = 'A.pdf' and drawing_page = 1
    ) then
      raise exception '0055: gt_set_drawing_image did not record the image (%)', f;
    end if;
    perform gt_set_drawing_image(d2, 100, 100, null, null);
    res := gt_save_zones(d1, jsonb_build_array(
      jsonb_build_object('id', null, 'code', ' Z1 ', 'x', 0, 'y', 0, 'w', 0.25, 'h', 0.5, 'area_m2', 10,
                         'area_manual', false, 'item_id', l11),
      jsonb_build_object('id', null, 'code', 'Z2', 'x', 0.25, 'y', 0, 'w', 0.25, 'h', 0.5, 'area_m2', 10.005,
                         'item_id', l11),
      jsonb_build_object('id', null, 'code', 'Z3', 'x', 0.5, 'y', 0, 'w', 0.25, 'h', 0.5, 'area_m2', 5,
                         'area_manual', true, 'item_id', l12),
      jsonb_build_object('id', null, 'code', 'Z4', 'x', 0.75, 'y', 0, 'w', 0.25, 'h', 0.5, 'area_m2', 0,
                         'item_id', null)));
    if res is distinct from '{"inserted": 4, "updated": 0, "deleted": 0}'::jsonb then
      raise exception '0055: gt_save_zones inserted %', res;
    end if;
    select id into z1 from gt_zones where drawing_id = d1 and code = 'Z1';
    select id into z2 from gt_zones where drawing_id = d1 and code = 'Z2';
    select id into z3 from gt_zones where drawing_id = d1 and code = 'Z3';
    if (select count(*) from gt_items where id in (l11, l12) and drawing_id = d1) <> 2
       or (select area_m2 from gt_zones where id = z2) <> 10.01
       or not (select area_manual from gt_zones where id = z3) then
      raise exception '0055: gt_save_zones did not set the items'' drawing, round the area or keep area_manual';
    end if;
    -- Swapping two codes.
    select jsonb_agg(jsonb_build_object('id', z.id, 'code', case z.id when z1 then 'Z2' when z2 then 'Z1' else z.code end,
                                        'x', z.x, 'y', z.y, 'w', z.w, 'h', z.h, 'area_m2', z.area_m2,
                                        'area_manual', z.area_manual, 'item_id', z.item_id) order by z.code)
      into base
    from gt_zones z where z.drawing_id = d1;
    res := gt_save_zones(d1, base);
    if res is distinct from '{"inserted": 0, "updated": 2, "deleted": 0}'::jsonb
       or (select code from gt_zones where id = z1) <> 'Z2' or (select code from gt_zones where id = z2) <> 'Z1' then
      raise exception '0055: gt_save_zones did not swap two codes (%)', res;
    end if;

    -- Progress on z1 (now Z2), as 0056 would write it.
    perform set_config('role', me::text, true);
    select id into st1 from gt_steps where item_id = l11 and seq = 1;
    insert into gt_zone_states (zone_id, package_id, step_id, work_date) values (z1, pk, st1, today);
    insert into gt_zone_events (package_id, zone_id, zone_code, item_id, batch_id, from_step_id, to_step_id,
                                from_step_name, to_step_name, from_seq, to_seq, area_m2, work_date)
    values (pk, z1, 'Z2', l11, gen_random_uuid(), null, st1, null, 'Lớp 1', 0, 1, 10, today);
    perform set_config('role', 'authenticated', true);

    perform gt_save_item(lp, pk, null, 'Floor CD', 0.45,
                         jsonb_build_object('mode', 'percent', 'drawing_id', d2, 'area_m2', 4500,
                           'steps', (select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'weight', s.weight,
                                                                         'color', s.color) order by s.seq)
                                     from gt_steps s where s.item_id = lp)));
    select jsonb_agg(jsonb_build_object('id', z.id, 'code', z.code, 'x', z.x, 'y', z.y, 'w', z.w, 'h', z.h,
                                        'area_m2', z.area_m2, 'area_manual', z.area_manual, 'item_id', z.item_id)
                     order by z.code)
      into base
    from gt_zones z where z.drawing_id = d1;
    select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'weight', s.weight, 'color', s.color) order by s.seq)
      into l11_steps
    from gt_steps s where s.item_id = l11;
    checks := array[
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              (select jsonb_agg(e) from jsonb_array_elements(base) e where e ->> 'id' <> z1::text)),
       'Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: Z2'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              (select jsonb_agg(case when e ->> 'id' = z1::text then jsonb_set(e, '{w}', '0.2') else e end)
               from jsonb_array_elements(base) e)),
       'Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: Z2'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              (select jsonb_agg(case when e ->> 'id' = z1::text then jsonb_set(e, '{item_id}', to_jsonb(l12)) else e end)
               from jsonb_array_elements(base) e)),
       'Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: Z2'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              base || jsonb_build_object('code', 'z1', 'x', 0, 'y', 0.6, 'w', 0.1, 'h', 0.1, 'area_m2', 0)),
       'Mã zone «z1» bị trùng'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              base || jsonb_build_object('code', 'Z9', 'x', 0.95, 'y', 0.6, 'w', 0.1, 'h', 0.1, 'area_m2', 0)),
       'Toạ độ zone «Z9» không hợp lệ'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              base || jsonb_build_object('code', 'Z9', 'x', 0, 'y', 0.6, 'w', 0.1, 'h', 0.1, 'area_m2', -1)),
       'Diện tích zone «Z9» không hợp lệ'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              base || jsonb_build_object('id', gen_random_uuid(), 'code', 'Z9', 'x', 0, 'y', 0.6, 'w', 0.1, 'h', 0.1,
                                         'area_m2', 0)),
       'Zone «Z9» không thuộc bản vẽ này'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              base || jsonb_build_object('code', 'Z9', 'x', 0, 'y', 0.6, 'w', 0.1, 'h', 0.1, 'area_m2', 0, 'item_id', g1)),
       'Zone «Z9»: chỉ gán cho hạng mục lá của gói'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              base || jsonb_build_object('code', 'Z9', 'x', 0, 'y', 0.6, 'w', 0.1, 'h', 0.1, 'area_m2', 0, 'item_id', lp)),
       'Hạng mục «Floor CD» đã gắn với bản vẽ khác'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1,
              base || jsonb_build_object('code', ' ', 'x', 0, 'y', 0.6, 'w', 0.1, 'h', 0.1, 'area_m2', 0)),
       'Nhập mã zone'],
      [format('select gt_save_zones(%L, %L::jsonb)', d1, '{}'), 'Dữ liệu không hợp lệ (zones)'],
      [format('select gt_delete_drawing(%L)', d1), 'Bản vẽ có zone đã có tiến độ, không xoá được: Z2'],
      [format('select gt_delete_package(%L)', pk), 'Gói đã có tiến độ, chuyển trạng thái Hoàn thành thay vì xoá'],
      [format('select gt_delete_item(%L)', l11), 'Hạng mục đã có tiến độ, không xoá được'],
      [format('select gt_delete_item(%L)', g1), 'Hạng mục đã có tiến độ, không xoá được'],
      [format('select gt_save_item(%L, %L, null, %L, 0.9, %L::jsonb)', l11, pk, 'Structure',
              jsonb_build_object('mode', 'percent', 'drawing_id', d1, 'steps', l11_steps)),
       'Hạng mục đã có tiến độ, không đổi loại được'],
      [format('select gt_save_item(%L, %L, null, %L, 0.9, %L::jsonb)', l11, pk, 'Structure',
              jsonb_build_object('mode', 'zones', 'drawing_id', d2, 'steps', l11_steps)),
       'Hạng mục đã có zone trên bản vẽ khác, gỡ zone trước khi đổi bản vẽ'],
      [format('select gt_save_item(%L, %L, null, %L, 0.9, %L::jsonb)', l11, pk, 'Structure',
              jsonb_build_object('mode', 'zones', 'drawing_id', d1, 'steps',
                (select jsonb_agg(e order by o desc) from jsonb_array_elements(l11_steps) with ordinality as x(e, o)))),
       'Hạng mục đã có tiến độ: không đổi thứ tự bước, chỉ thêm bước mới ở cuối'],
      [format('select gt_save_item(%L, %L, null, %L, 0.9, %L::jsonb)', l11, pk, 'Structure',
              jsonb_build_object('mode', 'zones', 'drawing_id', d1, 'steps',
                (select jsonb_agg(case when o = 2 then jsonb_set(e, '{weight}', '0.40') else e end order by o)
                 from jsonb_array_elements(l11_steps) with ordinality as x(e, o) where o > 1))),
       'Bước «Lớp 1» đã có tiến độ, không xoá được'],
      -- AM-8: the start stays on or before the earliest progress work date.
      [format('select gt_save_package(%L, %L, %L, %L, %L, %L, %L, %L, 3)',
              pk, prj, c1, pk_code, 'Gói K', today + 1, today + 30, 'active'),
       'Gói đã có tiến độ từ ngày ' || to_char(today, 'DD/MM/YYYY') || ', ngày bắt đầu không được sau ngày đó']];
    foreach pair slice 1 in array checks loop
      msg := null;
      begin
        execute pair[1];
      exception when raise_exception then msg := sqlerrm;
      end;
      if msg is distinct from pair[2] then
        raise exception '0055: % said % (expected %)', pair[1], msg, pair[2];
      end if;
    end loop;
    -- With progress, a code and an area may still change, and a step may be
    -- renamed, recoloured and reweighted, or a new one added at the end.
    res := gt_save_zones(d1, (
      select jsonb_agg(case when e ->> 'id' = z1::text
                            then jsonb_set(jsonb_set(e, '{code}', '"Z9"'), '{area_m2}', '11') else e end)
      from jsonb_array_elements(base) e));
    if res is distinct from '{"inserted": 0, "updated": 1, "deleted": 0}'::jsonb
       or not exists (select 1 from gt_zones where id = z1 and code = 'Z9' and area_m2 = 11) then
      raise exception '0055: gt_save_zones refused a new code and area of a zone with progress (%)', res;
    end if;
    -- A zone without progress is deleted (review M-6).
    res := gt_save_zones(d1, (
      select jsonb_agg(jsonb_build_object('id', z.id, 'code', z.code, 'x', z.x, 'y', z.y, 'w', z.w, 'h', z.h,
                                          'area_m2', z.area_m2, 'area_manual', z.area_manual, 'item_id', z.item_id)
                       order by z.code)
      from gt_zones z where z.drawing_id = d1 and z.code <> 'Z4'));
    if res is distinct from '{"inserted": 0, "updated": 0, "deleted": 1}'::jsonb
       or exists (select 1 from gt_zones where drawing_id = d1 and code = 'Z4')
       or (select count(*) from gt_zones where drawing_id = d1) <> 3 then
      raise exception '0055: gt_save_zones did not delete a zone without progress (%)', res;
    end if;
    -- AM-8: a start on the earliest progress work date is accepted.
    perform gt_save_package(pk, prj, c1, pk_code, 'Gói K', today, today + 30, 'active', 3);
    if (select start_date from gt_packages where id = pk) <> today then
      raise exception '0055: gt_save_package refused a start on the earliest progress date';
    end if;
    perform gt_save_item(l11, pk, null, 'Structure', 0.9,
      jsonb_build_object('mode', 'zones', 'drawing_id', d1, 'steps',
        (select jsonb_agg(case when o = 1 then jsonb_set(jsonb_set(e, '{name}', '"Lớp lót"'), '{weight}', '0.20')
                               else e end order by o)
         from jsonb_array_elements(l11_steps) with ordinality as x(e, o))
        || '[{"id": null, "name": "Nghiệm thu", "weight": 0.05, "color": "#17BECF"}]'::jsonb));
    if (select string_agg(name, ',' order by seq) from gt_steps where item_id = l11)
       is distinct from 'Lớp lót,Lớp 2,Lớp 3,Lớp 4,Final,Nghiệm thu'
       or (select id from gt_steps where item_id = l11 and seq = 1) <> st1 then
      raise exception '0055: a leaf with progress could not rename a step and add one at the end';
    end if;

    -- Copy configuration (GT-PKG-3).
    checks := array[
      [format('select gt_copy_config(%L, %L)', pk, pk), 'Chọn gói nguồn khác gói đang cấu hình'],
      [format('select gt_copy_config(%L, %L)', pk2, gen_random_uuid()), 'Không tìm thấy gói thầu'],
      [format('select gt_copy_config(%L, %L)', pk2, pk3), 'Gói nguồn chưa có hạng mục']];
    foreach pair slice 1 in array checks loop
      msg := null;
      begin
        execute pair[1];
      exception when raise_exception then msg := sqlerrm;
      end;
      if msg is distinct from pair[2] then
        raise exception '0055: % said % (expected %)', pair[1], msg, pair[2];
      end if;
    end loop;
    n := gt_copy_config(pk2, pk);
    if n <> 7
       or (select string_agg(name || ':' || level || ':' || seq || ':' || coalesce(mode, '-') || ':'
                             || coalesce(area_m2::text, '-'), ',' order by level, name) from gt_items where package_id = pk2)
          is distinct from
          (select string_agg(name || ':' || level || ':' || seq || ':' || coalesce(mode, '-') || ':'
                             || coalesce(area_m2::text, '-'), ',' order by level, name) from gt_items where package_id = pk)
       or exists (select 1 from gt_items where package_id = pk2 and drawing_id is not null)
       or (select count(*) from gt_steps where package_id = pk2) <> (select count(*) from gt_steps where package_id = pk)
       or exists (select 1 from gt_zones where package_id = pk2) then
      raise exception '0055: gt_copy_config copied % items, not the source tree and steps without drawings', n;
    end if;
    msg := null;
    begin
      perform gt_copy_config(pk2, pk);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Gói đã có hạng mục, chỉ sao chép vào gói chưa có hạng mục' then
      raise exception '0055: gt_copy_config copied into a package with items (%)', msg;
    end if;

    -- Reorder, then deletes: siblings renumbered, zones unassigned, a parent
    -- left childless becomes a zones leaf.
    perform gt_reorder_items(pk, g1, array[h2, l12, l11]);
    if (select string_agg(name, ',' order by seq) from gt_items where parent_id = g1)
       is distinct from 'Nhóm 2,Truss,Structure' then
      raise exception '0055: gt_reorder_items did not reorder the siblings';
    end if;
    msg := null;
    begin
      perform gt_reorder_items(pk, g1, array[l11, l12]);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Danh sách hạng mục đã thay đổi, tải lại rồi thử lại' then
      raise exception '0055: gt_reorder_items took a partial sibling list (%)', msg;
    end if;
    perform gt_delete_item(l12);
    if (select item_id from gt_zones where id = z3) is not null
       or (select string_agg(name || ':' || seq, ',' order by seq) from gt_items where parent_id = g1)
          is distinct from 'Nhóm 2:1,Structure:2' then
      raise exception '0055: gt_delete_item did not unassign the zones or renumber the siblings';
    end if;
    perform gt_delete_item(h4);
    if (select mode from gt_items where id = h3) is not null then
      raise exception '0055: a parent left without children did not stay a group (AM-7)';
    end if;
    perform gt_delete_item(h2);
    if exists (select 1 from gt_items where id in (h2, h3))
       or (select seq from gt_items where id = l11) <> 1 then
      raise exception '0055: gt_delete_item did not delete the subtree';
    end if;

    -- Copy a Sàn deck (GT-DRW-7).
    d3 := gt_create_drawing(pk, 'Từ sàn');
    n := gt_copy_deck_zones(d3, deck);
    if n <> 2 or not exists (
      select 1 from gt_drawings
      where id = d3 and image_path = pk::text || '/' || d3::text || '.png' and image_w = 1000 and image_h = 500
        and drawing_name = 'probe.pdf' and drawing_page = 2 and source_deck_id = deck
    ) or (select string_agg(code || '=' || area_m2::text, ',' order by code) from gt_zones
          where drawing_id = d3 and item_id is null and not area_manual)
         is distinct from 'A1=30.00,B1=20.13' then
      raise exception '0055: gt_copy_deck_zones copied % zones, or not the deck''s image and cells', n;
    end if;
    checks := array[
      [format('select gt_copy_deck_zones(%L, %L)', d3, deck), 'Bản vẽ đã có zone, chỉ sao chép vào bản vẽ chưa có zone'],
      [format('select gt_copy_deck_zones(%L, %L)', d2, gen_random_uuid()), 'Không tìm thấy sàn'],
      [format('select gt_copy_deck_zones(%L, %L)', d2, deck2), 'Sàn chưa có bản vẽ'],
      [format('select gt_copy_deck_zones(%L, %L)', d2, deck3),
       'Mã ô không dùng được làm mã zone: C1, c1, ' || repeat('L', 31)],
      [format('select gt_copy_deck_zones(%L, %L)', gen_random_uuid(), deck), 'Không tìm thấy bản vẽ']];
    foreach pair slice 1 in array checks loop
      msg := null;
      begin
        execute pair[1];
      exception when raise_exception then msg := sqlerrm;
      end;
      if msg is distinct from pair[2] then
        raise exception '0055: % said % (expected %)', pair[1], msg, pair[2];
      end if;
    end loop;
    perform gt_rename_drawing(d3, 'Từ sàn 2');
    -- AM-8: an uploaded image is no longer the deck's.
    perform gt_set_drawing_image(d3, 1000, 500, 'probe.pdf', 2);
    if (select source_deck_id from gt_drawings where id = d3) is not null then
      raise exception '0055: gt_set_drawing_image kept source_deck_id';
    end if;
    f := gt_delete_drawing(d3);
    if f is distinct from pk::text || '/' || d3::text || '.png'
       or exists (select 1 from gt_drawings where id = d3) or exists (select 1 from gt_zones where drawing_id = d3) then
      raise exception '0055: gt_delete_drawing did not delete the drawing and its zones (%)', f;
    end if;
    paths := gt_delete_package(pk3);
    if paths is distinct from '{}'::text[] or exists (select 1 from gt_packages where id = pk3) then
      raise exception '0055: gt_delete_package did not delete a package without progress';
    end if;

    -- Audit (CR-13): the triggers logged the functions' writes, with the admin.
    if not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_items' and row_id = l11::text and op = 'INSERT' and package_id = pk
        and actor_id = admin_id
    ) or not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_items' and row_id = l12::text and op = 'DELETE' and package_id = pk
    ) or not exists (
      select 1 from gt_audit_log
      where table_name = 'gt_packages' and row_id = pk3::text and op = 'DELETE' and package_id = pk3
    ) then
      raise exception '0055: the configuration writes were not audited';
    end if;

    -- Every function refuses every caller but the admin with 42501: no
    -- caller, gs (member and not), viewer, storekeeper, the three
    -- contractors -- U1 included, though K is given to it.
    calls := array[
      format('select gt_save_contractor(%L, %L, null, true)', c1, 'X'),
      format('select gt_delete_contractor(%L)', c1),
      format('select gt_link_account(%L, %L)', u2, c1),
      format('select gt_unlink_account(%L)', u1),
      format('select gt_set_account_packages(%L, %L::uuid[])', u1, array[pk]),
      format('select gt_save_package(%L, %L, %L, %L, %L, %L, %L, %L, 3)', pk, prj, c1, 'X', 'X', today, today, 'active'),
      format('select gt_delete_package(%L)', pk2),
      format('select gt_set_package_accounts(%L, %L::uuid[])', pk, '{}'),
      format('select gt_copy_config(%L, %L)', pk2, pk),
      format('select gt_save_item(null, %L, null, %L, 1, null)', pk, 'X'),
      format('select gt_reorder_items(%L, null, %L::uuid[])', pk, '{}'),
      format('select gt_delete_item(%L)', lp),
      format('select gt_create_drawing(%L, %L)', pk, 'X'),
      format('select gt_set_drawing_image(%L, 10, 10, null, null)', d1),
      format('select gt_rename_drawing(%L, %L)', d1, 'X'),
      format('select gt_delete_drawing(%L)', d2),
      format('select gt_copy_deck_zones(%L, %L)', d2, deck),
      format('select gt_save_zones(%L, %L::jsonb)', d1, '[]')];
    for i in 0 .. 8 loop
      continue when i = 1;
      if i = 0 then
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
      else
        perform set_config('request.jwt.claims',
                           json_build_object('sub', ids[i], 'role', 'authenticated')::text, true);
        perform set_config('request.jwt.claim.sub', ids[i]::text, true);
      end if;
      foreach v_call in array calls loop
        st := null;
        msg := null;
        begin
          execute v_call;
        exception when others then
          st := sqlstate;
          msg := sqlerrm;
        end;
        if st is distinct from '42501' or msg is distinct from 'Chỉ admin được cấu hình gói thầu' then
          raise exception '0055: % as % gave % %', v_call, coalesce(roles[i] || i, 'no caller'), st, msg;
        end if;
      end loop;
    end loop;

    raise exception using errcode = 'GTPRB', message = '0055 probe rolled back';
  exception when sqlstate 'GTPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0055: the probe caller outlived its rollback';
  end if;
end $$;
