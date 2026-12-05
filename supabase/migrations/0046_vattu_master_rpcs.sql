-- 0046: Vật tư -- master data functions (spec 2026-12-05-vattu §1, §6-§8,
-- §10, §16, §21; contract §3.1).
--
-- What the admin writes outside the daily flows: Cấu hình (settings, digest
-- recipients, warehouses, locations, usage locations, their order), Danh mục
-- (materials, their images, the catalogue import), the Vật tư fields of
-- projects (create, edit, import), budgets (import Plan / Update Plan, edit a
-- line), and the stock corrections (Tồn đầu entered or imported, Kiểm kê,
-- batch dates, cancelling a movement). The flows (requests, deliveries,
-- put-away, issues, returns, assets) are 0047; the history imports 0048.
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0049 -> app.
-- 0046 needs the tables and helpers of 0045 and piping_is_iso_date (0038).
--
-- ---------------------------------------------------------------------------
-- Common to every function the client calls here
-- ---------------------------------------------------------------------------
--   * Admin only (§1 matrix): the caller check comes first and raises 42501
--     'Chỉ admin được thực hiện thao tác này'.
--   * security definer, search_path = public, pg_temp, one overload;
--     revoked from public and anon, executable by authenticated. Argument
--     names are the ones src/lib/vattuApi sends (PostgREST matches by name).
--   * A rule violation raises P0001 with a Vietnamese message shown as is.
--     An import re-validates every row and raises 'Dòng N: ...' on the first
--     failure (CR-9); each call is one transaction, so nothing is written.
--   * jsonb dates are 'YYYY-MM-DD' strings, numbers JSON numbers, ids uuid
--     strings. Codes, names and units are trimmed and NFC-normalised.
--   * Quantities: at most 2 decimals; arrays of more than 20 000 rows are
--     refused ('File vượt quá 20 000 dòng').
--   * Stock-changing functions (Tồn đầu, Kiểm kê, cancel) take the
--     per-material advisory lock FIRST (vt_lock_materials, B22) and assert no
--     negative stock row after their writes (vt_assert_no_negative).
--
-- What changes for a deployed app: nothing until the 3.0.0 app calls these.
-- Purely additive: new functions only; no table, policy or existing function
-- changes.

-- ---------------------------------------------------------------------------
-- 1. Internal helpers (also for 0047-0048)
-- ---------------------------------------------------------------------------
-- Security invoker with a pinned search_path, revoked from every client role
-- (section 7): they run as the owner inside the definer functions. p_prefix
-- is prepended to every message as is: 'Dòng 3: ' in an import, null in a
-- form (as vt_check_day's p_label).

-- A text field of a payload: trimmed, NFC; null when absent or blank.
create or replace function vt_json_text(p jsonb, p_key text)
returns text
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select nullif(btrim(normalize(p ->> p_key, NFC)), '');
$$;

-- A uuid field: null when absent, null or blank; a malformed one would
-- otherwise surface as an English 22P02.
create or replace function vt_json_uuid(p jsonb, p_key text, p_prefix text)
returns uuid
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v text := nullif(btrim(p ->> p_key), '');
begin
  if v is null then
    return null;
  end if;
  if v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '%Dữ liệu không hợp lệ (%)', coalesce(p_prefix, ''), p_key;
  end if;
  return v::uuid;
end;
$$;

-- A number field: null when absent or null; anything but a JSON number is
-- refused.
create or replace function vt_json_num(p jsonb, p_key text, p_prefix text)
returns numeric
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  j jsonb := p -> p_key;
begin
  if j is null or jsonb_typeof(j) = 'null' then
    return null;
  end if;
  if jsonb_typeof(j) <> 'number' then
    raise exception '%Dữ liệu không hợp lệ (%)', coalesce(p_prefix, ''), p_key;
  end if;
  return (j #>> '{}')::numeric;
end;
$$;

-- A boolean field: null when absent or null; anything but true / false is
-- refused.
create or replace function vt_json_bool(p jsonb, p_key text, p_prefix text)
returns boolean
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  j jsonb := p -> p_key;
begin
  if j is null or jsonb_typeof(j) = 'null' then
    return null;
  end if;
  if jsonb_typeof(j) <> 'boolean' then
    raise exception '%Dữ liệu không hợp lệ (%)', coalesce(p_prefix, ''), p_key;
  end if;
  return (j #>> '{}')::boolean;
end;
$$;

-- A 'YYYY-MM-DD' field (contract §1: piping_is_iso_date reused): null when
-- absent, null or blank.
create or replace function vt_json_day(p jsonb, p_key text, p_prefix text)
returns date
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v text := nullif(btrim(p ->> p_key), '');
begin
  if v is null then
    return null;
  end if;
  if not piping_is_iso_date(v) then
    if p_prefix is null then
      raise exception 'Ngày không hợp lệ (%)', v;
    end if;
    raise exception '%ngày không hợp lệ (%)', p_prefix, v;
  end if;
  return v::date;
end;
$$;

-- A quantity: present, > 0 (>= 0 when p_allow_zero), 2 decimals at most,
-- within numeric(14,2).
create or replace function vt_check_qty(p_qty numeric, p_prefix text, p_allow_zero boolean)
returns void
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  prefix text := coalesce(p_prefix, '');
begin
  if p_qty is null then
    raise exception '%Thiếu số lượng', prefix;
  end if;
  if not p_allow_zero and p_qty <= 0 then
    raise exception '%Số lượng phải lớn hơn 0', prefix;
  end if;
  if p_qty < 0 then
    raise exception '%Số lượng không được âm', prefix;
  end if;
  if p_qty <> round(p_qty, 2) then
    raise exception '%Số lượng tối đa 2 chữ số thập phân', prefix;
  end if;
  if p_qty >= 1000000000000 then
    raise exception '%Số lượng quá lớn', prefix;
  end if;
end;
$$;

-- The fields of a material as they will be stored (CAT-2, CAT-3): the
-- table's CHECKs, in Vietnamese. p_price is already rounded to 2 decimals.
create or replace function vt_check_material(
  p_prefix text,
  p_code   text,
  p_name   text,
  p_grp    text,
  p_unit   text,
  p_price  numeric,
  p_warn   numeric,
  p_batch  boolean
)
returns void
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  prefix text := coalesce(p_prefix, '');
begin
  if p_code is null then
    raise exception '%Thiếu mã vật tư', prefix;
  end if;
  if p_name is null then
    raise exception '%Thiếu tên vật tư', prefix;
  end if;
  if p_grp is null or p_grp not in ('VTTH', 'CCDC', 'MMTB', 'BHLD', 'VTTH_SON', 'HAT_MAI') then
    raise exception '%Nhóm không hợp lệ: %', prefix, coalesce(p_grp, '');
  end if;
  if p_unit is null then
    raise exception '%Thiếu đơn vị tính', prefix;
  end if;
  -- R-NEGPRICE: the client never sends a negative price; refused anyway.
  if p_price < 0 then
    raise exception '%Đơn giá phải ≥ 0', prefix;
  end if;
  if p_price >= 100000000000000 then
    raise exception '%Đơn giá quá lớn', prefix;
  end if;
  if p_warn < 0 then
    raise exception '%Ngưỡng cảnh báo không được âm', prefix;
  end if;
  if p_warn <> round(p_warn, 2) then
    raise exception '%Ngưỡng cảnh báo tối đa 2 chữ số thập phân', prefix;
  end if;
  if p_warn >= 1000000000000 then
    raise exception '%Ngưỡng cảnh báo quá lớn', prefix;
  end if;
  if p_batch and p_grp in ('CCDC', 'MMTB') then
    raise exception '%Nhóm CCDC/MMTB không quản lý theo batch', prefix;
  end if;
end;
$$;

-- BatchJson (contract §3, B16) of a material that exists: null for a
-- material without batches; an existing (material, batch no) must carry its
-- stored dates (a null NSX accepts the stored one); a new one is created.
-- The caller holds the material's lock, so two callers never create the same
-- batch at once.
create or replace function vt_resolve_batch(p_material uuid, p_batch jsonb, p_prefix text)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  prefix  text := coalesce(p_prefix, '');
  tracked boolean;
  v_no    text;
  v_mfg   date;
  v_exp   date;
  v_id    uuid;
  b       vt_batches%rowtype;
begin
  select m.batch_tracked into tracked from vt_materials m where m.id = p_material;
  if p_batch is null or jsonb_typeof(p_batch) = 'null' then
    if tracked then
      raise exception '%Vật tư quản lý theo batch: cần Batch No và HSD', prefix;
    end if;
    return null;
  end if;
  if jsonb_typeof(p_batch) <> 'object' then
    raise exception '%Dữ liệu không hợp lệ (batch)', prefix;
  end if;
  if not tracked then
    raise exception '%Vật tư không quản lý theo batch', prefix;
  end if;
  v_no := vt_json_text(p_batch, 'batch_no');
  v_mfg := vt_json_day(p_batch, 'mfg_date', p_prefix);
  v_exp := vt_json_day(p_batch, 'expiry_date', p_prefix);
  if v_no is null or v_exp is null then
    raise exception '%Vật tư quản lý theo batch: cần Batch No và HSD', prefix;
  end if;
  if v_mfg > v_exp then
    raise exception '%NSX phải trước HSD', prefix;
  end if;
  select * into b from vt_batches t where t.material_id = p_material and lower(t.batch_no) = lower(v_no);
  if found then
    if b.expiry_date <> v_exp or (v_mfg is not null and v_mfg is distinct from b.mfg_date) then
      raise exception '%Batch % đã có NSX/HSD khác (%)', prefix, b.batch_no,
        coalesce('NSX ' || to_char(b.mfg_date, 'DD/MM/YYYY') || ', ', '')
        || 'HSD ' || to_char(b.expiry_date, 'DD/MM/YYYY');
    end if;
    return b.id;
  end if;
  insert into vt_batches (material_id, batch_no, mfg_date, expiry_date)
  values (p_material, v_no, v_mfg, v_exp)
  returning id into v_id;
  return v_id;
end;
$$;

-- One Tồn đầu row (STK-3), shared by vt_save_opening and vt_import_opening.
-- The caller has checked the admin, that the opening date is set, and holds
-- the material's lock. p_id = edit the quantity of that opening movement and
-- nothing else. Otherwise a new (material, warehouse, location, batch) key is
-- inserted, dated the opening date (B29); an existing one is refused in a
-- form and has its quantity updated in an import (p_import).
-- o_outcome: 'added', 'changed' or 'unchanged'.
create or replace function vt_write_opening(
  p_id       uuid,
  p          jsonb,
  p_prefix   text,
  p_import   boolean,
  out o_id      uuid,
  out o_outcome text
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  prefix    text := coalesce(p_prefix, '');
  v_opening date;
  v_qty     numeric;
  v_mat     uuid;
  v_wh      uuid;
  v_loc     uuid;
  v_batch   uuid;
  v_grp     text;
  v_active  boolean;
  mv        vt_movements%rowtype;
begin
  v_qty := vt_json_num(p, 'qty', p_prefix);
  perform vt_check_qty(v_qty, p_prefix, false);

  if p_id is not null then
    select * into mv from vt_movements v where v.id = p_id for update;
    if not found or mv.kind <> 'opening' or mv.cancelled then
      raise exception '%Không tìm thấy dòng tồn đầu', prefix;
    end if;
    o_id := mv.id;
    o_outcome := 'unchanged';
    if mv.qty <> v_qty then
      update vt_movements v set qty = v_qty where v.id = mv.id;
      o_outcome := 'changed';
    end if;
    return;
  end if;

  v_mat := vt_json_uuid(p, 'material_id', p_prefix);
  if v_mat is null then
    raise exception '%Thiếu vật tư', prefix;
  end if;
  select m.grp into v_grp from vt_materials m where m.id = v_mat;
  if not found then
    raise exception '%Không tìm thấy vật tư', prefix;
  end if;
  -- B9: CCDC / MMTB are counted as assets, never as opening quantities.
  if vt_is_asset_group(v_grp) then
    raise exception '%Dùng Import tài sản cho CCDC/MMTB', prefix;
  end if;
  v_wh := vt_json_uuid(p, 'warehouse_id', p_prefix);
  if v_wh is null then
    raise exception '%Thiếu kho', prefix;
  end if;
  select w.active into v_active from vt_warehouses w where w.id = v_wh;
  if not found then
    raise exception '%Không tìm thấy kho', prefix;
  end if;
  if not v_active then
    raise exception '%Kho đã ngưng sử dụng', prefix;
  end if;
  v_loc := vt_json_uuid(p, 'location_id', p_prefix);
  if v_loc is not null then
    select l.active into v_active from vt_locations l where l.id = v_loc and l.warehouse_id = v_wh;
    if not found then
      raise exception '%Vị trí không thuộc kho', prefix;
    end if;
    if not v_active then
      raise exception '%Vị trí đã ngưng sử dụng', prefix;
    end if;
  end if;
  v_batch := vt_resolve_batch(v_mat, p -> 'batch', p_prefix);

  select * into mv
  from vt_movements v
  where v.kind = 'opening' and not v.cancelled and v.material_id = v_mat and v.warehouse_id = v_wh
    and v.location_id is not distinct from v_loc and v.batch_id is not distinct from v_batch
  limit 1
  for update;
  if found then
    if not p_import then
      raise exception '%Đã có tồn đầu cho vật tư này tại vị trí này', prefix;
    end if;
    o_id := mv.id;
    o_outcome := 'unchanged';
    if mv.qty <> v_qty then
      update vt_movements v set qty = v_qty where v.id = mv.id;
      o_outcome := 'changed';
    end if;
    return;
  end if;

  select s.opening_date into v_opening from vt_settings s where s.id = 1;
  insert into vt_movements (kind, material_id, warehouse_id, location_id, batch_id, qty, occurred_on)
  values ('opening', v_mat, v_wh, v_loc, v_batch, v_qty, v_opening)
  returning id into o_id;
  o_outcome := 'added';
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Cấu hình (§16, CR-1, B4, B27, B29)
-- ---------------------------------------------------------------------------

-- vt_save_settings(p jsonb) returns void
--   Writes the keys present in p and only those: default_lead_days (1..365),
--   batch_warn_days (1..3650), shortage_warn_days, ycxk_warn_days (0..365),
--   digest_enabled, opening_date, history_note. Changing opening_date (B29)
--   is refused when a non-cancelled movement other than an opening one is
--   dated before the new day, and moves every non-cancelled opening movement
--   to it. A future day is allowed (go-live preparation). (contract choice)
--   It cannot be cleared while an opening movement exists.
create or replace function vt_save_settings(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  k        text;
  j        jsonb;
  lo       int;
  hi       int;
  v_open   date;
  cur_open date;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  foreach k in array array['default_lead_days', 'batch_warn_days', 'shortage_warn_days', 'ycxk_warn_days'] loop
    if p ? k then
      j := p -> k;
      lo := case when k in ('default_lead_days', 'batch_warn_days') then 1 else 0 end;
      hi := case when k = 'batch_warn_days' then 3650 else 365 end;
      if jsonb_typeof(j) <> 'number' then
        raise exception 'Giá trị ngoài khoảng cho phép: % (%–%)', j::text, lo, hi;
      end if;
      if (j #>> '{}')::numeric <> trunc((j #>> '{}')::numeric)
         or (j #>> '{}')::numeric not between lo and hi then
        raise exception 'Giá trị ngoài khoảng cho phép: % (%–%)', j::text, lo, hi;
      end if;
    end if;
  end loop;
  if p ? 'digest_enabled' and jsonb_typeof(p -> 'digest_enabled') <> 'boolean' then
    raise exception 'Dữ liệu không hợp lệ (digest_enabled)';
  end if;

  insert into vt_settings (id) values (1) on conflict (id) do nothing;
  select s.opening_date into cur_open from vt_settings s where s.id = 1 for update;

  if p ? 'opening_date' then
    v_open := vt_json_day(p, 'opening_date', null);
    if v_open is distinct from cur_open then
      if v_open is null then
        if exists (select 1 from vt_movements v where v.kind = 'opening' and not v.cancelled) then
          raise exception 'Đã có tồn đầu, không xoá được Ngày tồn đầu';
        end if;
      else
        if exists (
          select 1 from vt_movements v
          where not v.cancelled and v.kind <> 'opening' and v.occurred_on < v_open
        ) then
          raise exception 'Đã có phát sinh trước ngày %, không đổi được Ngày tồn đầu',
            to_char(v_open, 'DD/MM/YYYY');
        end if;
        update vt_movements v set occurred_on = v_open
        where v.kind = 'opening' and not v.cancelled and v.occurred_on <> v_open;
      end if;
    end if;
  end if;

  update vt_settings s set
    default_lead_days = case when p ? 'default_lead_days'
                             then (p ->> 'default_lead_days')::numeric::int else s.default_lead_days end,
    batch_warn_days = case when p ? 'batch_warn_days'
                           then (p ->> 'batch_warn_days')::numeric::int else s.batch_warn_days end,
    shortage_warn_days = case when p ? 'shortage_warn_days'
                              then (p ->> 'shortage_warn_days')::numeric::int else s.shortage_warn_days end,
    ycxk_warn_days = case when p ? 'ycxk_warn_days'
                          then (p ->> 'ycxk_warn_days')::numeric::int else s.ycxk_warn_days end,
    digest_enabled = case when p ? 'digest_enabled'
                          then (p ->> 'digest_enabled')::boolean else s.digest_enabled end,
    opening_date = case when p ? 'opening_date' then v_open else s.opening_date end,
    history_note = case when p ? 'history_note'
                        then nullif(btrim(p ->> 'history_note'), '') else s.history_note end
  where s.id = 1;
end;
$$;

-- vt_set_alert_recipients(p_emails text[]) returns void
--   Replaces the active digest list (B4): addresses not given are
--   deactivated, given ones inserted or re-activated (never deleted, §15).
--   Each trimmed; blanks skipped; repeated ones (case-insensitive) once;
--   at most 20.
create or replace function vt_set_alert_recipients(p_emails text[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  x        text;
  v_emails text[] := '{}';
  v_keys   text[] := '{}';
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if cardinality(p_emails) > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  foreach x in array coalesce(p_emails, '{}'::text[]) loop
    x := btrim(x);
    continue when x is null or x = '';
    if x !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Email không hợp lệ: %', x;
    end if;
    continue when lower(x) = any (v_keys);
    v_keys := v_keys || lower(x);
    v_emails := v_emails || x;
  end loop;
  if cardinality(v_emails) > 20 then
    raise exception 'Tối đa 20 email';
  end if;

  update vt_alert_recipients r set active = false
  where r.active and lower(r.email) <> all (v_keys);
  insert into vt_alert_recipients (email)
  select e.addr from unnest(v_emails) as e(addr)
  on conflict ((lower(email))) do update
    set active = true, email = excluded.email
    where not vt_alert_recipients.active or vt_alert_recipients.email <> excluded.email;
end;
$$;

-- vt_save_warehouse(p_id uuid, p_name text, p_active boolean) returns uuid
--   p_id null creates (sort = last + 1). Name trimmed, unique
--   case-insensitively. Deactivating a warehouse that holds a stock row or an
--   active asset in stock or in repair is refused (B27).
create or replace function vt_save_warehouse(p_id uuid, p_name text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name   text;
  v_active boolean;
  v_id     uuid;
  cur      vt_warehouses%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  if v_name is null then
    raise exception 'Cần nhập tên';
  end if;
  if p_id is not null then
    select * into cur from vt_warehouses w where w.id = p_id for update;
    if not found then
      raise exception 'Không tìm thấy kho';
    end if;
  end if;
  if exists (
    select 1 from vt_warehouses w
    where lower(btrim(w.name)) = lower(v_name) and w.id is distinct from p_id
  ) then
    raise exception 'Tên đã tồn tại: %', v_name;
  end if;

  if p_id is null then
    insert into vt_warehouses (name, active, sort)
    values (v_name, coalesce(p_active, true),
            coalesce((select max(w.sort) from vt_warehouses w), 0) + 1)
    returning id into v_id;
    return v_id;
  end if;

  v_active := coalesce(p_active, cur.active);
  if cur.active and not v_active and (
    exists (
      select 1 from vt_movements v
      where v.warehouse_id = p_id and not v.cancelled
      group by v.material_id, v.location_id, v.batch_id
      having sum(v.qty) <> 0)
    or exists (
      select 1 from vt_assets a
      where a.warehouse_id = p_id and a.active and a.status in ('in_stock', 'repair'))
  ) then
    raise exception 'Kho còn tồn hoặc tài sản, không ngưng được';
  end if;
  update vt_warehouses w set name = v_name, active = v_active where w.id = p_id;
  return p_id;
end;
$$;

-- vt_save_location(p_id uuid, p_warehouse uuid, p_name text, p_active
--                  boolean) returns uuid
--   As vt_save_warehouse, within one warehouse (sort = last of that
--   warehouse + 1). A location never changes warehouse.
create or replace function vt_save_location(p_id uuid, p_warehouse uuid, p_name text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name   text;
  v_active boolean;
  v_id     uuid;
  cur      vt_locations%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  if v_name is null then
    raise exception 'Cần nhập tên';
  end if;
  if p_warehouse is null then
    raise exception 'Cần chọn kho';
  end if;
  perform 1 from vt_warehouses w where w.id = p_warehouse;
  if not found then
    raise exception 'Không tìm thấy kho';
  end if;
  if p_id is not null then
    select * into cur from vt_locations l where l.id = p_id for update;
    if not found then
      raise exception 'Không tìm thấy vị trí';
    end if;
    if cur.warehouse_id <> p_warehouse then
      raise exception 'Không đổi kho của vị trí';
    end if;
  end if;
  if exists (
    select 1 from vt_locations l
    where l.warehouse_id = p_warehouse and lower(btrim(l.name)) = lower(v_name)
      and l.id is distinct from p_id
  ) then
    raise exception 'Tên đã tồn tại: %', v_name;
  end if;

  if p_id is null then
    insert into vt_locations (warehouse_id, name, active, sort)
    values (p_warehouse, v_name, coalesce(p_active, true),
            coalesce((select max(l.sort) from vt_locations l where l.warehouse_id = p_warehouse), 0) + 1)
    returning id into v_id;
    return v_id;
  end if;

  v_active := coalesce(p_active, cur.active);
  if cur.active and not v_active and (
    exists (
      select 1 from vt_movements v
      where v.location_id = p_id and not v.cancelled
      group by v.material_id, v.batch_id
      having sum(v.qty) <> 0)
    or exists (
      select 1 from vt_assets a
      where a.location_id = p_id and a.active and a.status in ('in_stock', 'repair'))
  ) then
    raise exception 'Vị trí còn tồn hoặc tài sản, không ngưng được';
  end if;
  update vt_locations l set name = v_name, active = v_active where l.id = p_id;
  return p_id;
end;
$$;

-- vt_save_usage_location(p_id uuid, p_name text, p_active boolean) returns
--   uuid. Vị trí sử dụng: the name rules of vt_save_warehouse.
create or replace function vt_save_usage_location(p_id uuid, p_name text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
  v_id   uuid;
  cur    vt_usage_locations%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  v_name := nullif(btrim(normalize(p_name, NFC)), '');
  if v_name is null then
    raise exception 'Cần nhập tên';
  end if;
  if p_id is not null then
    select * into cur from vt_usage_locations u where u.id = p_id for update;
    if not found then
      raise exception 'Không tìm thấy vị trí sử dụng';
    end if;
  end if;
  if exists (
    select 1 from vt_usage_locations u
    where lower(btrim(u.name)) = lower(v_name) and u.id is distinct from p_id
  ) then
    raise exception 'Tên đã tồn tại: %', v_name;
  end if;

  if p_id is null then
    insert into vt_usage_locations (name, active, sort)
    values (v_name, coalesce(p_active, true),
            coalesce((select max(u.sort) from vt_usage_locations u), 0) + 1)
    returning id into v_id;
    return v_id;
  end if;
  update vt_usage_locations u set name = v_name, active = coalesce(p_active, cur.active)
  where u.id = p_id;
  return p_id;
end;
$$;

-- vt_reorder(p_kind text, p_ids uuid[]) returns void
--   p_kind 'warehouse' | 'location' | 'usage_location'; sort = position in
--   p_ids. p_ids must be the whole list (every location of one warehouse),
--   each once, inactive ones included.
create or replace function vt_reorder(p_kind text, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  n    int := coalesce(cardinality(p_ids), 0);
  v_wh uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('warehouse', 'location', 'usage_location') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if n = 0
     or exists (select 1 from unnest(p_ids) as x(id) where x.id is null)
     or (select count(distinct x.id) from unnest(p_ids) as x(id)) <> n then
    raise exception 'Danh sách không đầy đủ';
  end if;

  if p_kind = 'warehouse' then
    if (select count(*) from vt_warehouses) <> n
       or (select count(*) from vt_warehouses w where w.id = any (p_ids)) <> n then
      raise exception 'Danh sách không đầy đủ';
    end if;
    update vt_warehouses w set sort = o.ord::int
    from unnest(p_ids) with ordinality as o(id, ord)
    where w.id = o.id and w.sort <> o.ord;
  elsif p_kind = 'location' then
    select l.warehouse_id into v_wh from vt_locations l where l.id = p_ids[1];
    if v_wh is null
       or (select count(*) from vt_locations l where l.warehouse_id = v_wh) <> n
       or (select count(*) from vt_locations l where l.warehouse_id = v_wh and l.id = any (p_ids)) <> n then
      raise exception 'Danh sách không đầy đủ';
    end if;
    update vt_locations l set sort = o.ord::int
    from unnest(p_ids) with ordinality as o(id, ord)
    where l.id = o.id and l.sort <> o.ord;
  else
    if (select count(*) from vt_usage_locations) <> n
       or (select count(*) from vt_usage_locations u where u.id = any (p_ids)) <> n then
      raise exception 'Danh sách không đầy đủ';
    end if;
    update vt_usage_locations u set sort = o.ord::int
    from unnest(p_ids) with ordinality as o(id, ord)
    where u.id = o.id and u.sort <> o.ord;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Danh mục (§6 CAT-2/3, B13, B25, C3)
-- ---------------------------------------------------------------------------
-- B25 compares codes and units case-insensitively, as every match in the
-- module does (B13, R-UNITS): a case-only fix stays possible on a material in
-- use. (contract choice)

-- vt_save_material(p jsonb) returns uuid
--   p = {id?, code, name, grp, unit, spec, unit_price, warn_threshold,
--   batch_tracked?, active}. No id creates (batch_tracked absent -> grp =
--   'VTTH_SON'; active absent -> true); with an id, an absent batch_tracked
--   or active keeps the stored one. Code unique case-insensitively. A
--   material in use (vt_material_in_use) keeps its code, group, unit and
--   batch flag (B25).
create or replace function vt_save_material(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id     uuid;
  v_code   text;
  v_name   text;
  v_grp    text;
  v_unit   text;
  v_spec   text;
  v_price  numeric;
  v_warn   numeric;
  v_batch  boolean;
  v_active boolean;
  cur      vt_materials%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_id := vt_json_uuid(p, 'id', null);
  v_code := vt_json_text(p, 'code');
  v_name := vt_json_text(p, 'name');
  v_grp := vt_json_text(p, 'grp');
  v_unit := vt_json_text(p, 'unit');
  v_spec := vt_json_text(p, 'spec');
  v_price := round(vt_json_num(p, 'unit_price', null), 2);
  v_warn := vt_json_num(p, 'warn_threshold', null);
  v_batch := vt_json_bool(p, 'batch_tracked', null);
  v_active := vt_json_bool(p, 'active', null);

  if v_id is null then
    v_batch := coalesce(v_batch, v_grp = 'VTTH_SON');
    perform vt_check_material(null, v_code, v_name, v_grp, v_unit, v_price, v_warn, v_batch);
    if exists (select 1 from vt_materials m where lower(btrim(m.code)) = lower(v_code)) then
      raise exception 'Mã vật tư đã tồn tại: %', v_code;
    end if;
    insert into vt_materials (code, name, grp, unit, spec, unit_price, warn_threshold, batch_tracked, active)
    values (v_code, v_name, v_grp, v_unit, v_spec, v_price, v_warn, v_batch, coalesce(v_active, true))
    returning id into v_id;
    return v_id;
  end if;

  select * into cur from vt_materials m where m.id = v_id for update;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  v_batch := coalesce(v_batch, cur.batch_tracked);
  v_active := coalesce(v_active, cur.active);
  perform vt_check_material(null, v_code, v_name, v_grp, v_unit, v_price, v_warn, v_batch);
  if exists (
    select 1 from vt_materials m where lower(btrim(m.code)) = lower(v_code) and m.id <> v_id
  ) then
    raise exception 'Mã vật tư đã tồn tại: %', v_code;
  end if;
  if (lower(v_code) <> lower(cur.code) or v_grp <> cur.grp or lower(v_unit) <> lower(cur.unit)
      or v_batch <> cur.batch_tracked)
     and vt_material_in_use(v_id) then
    raise exception 'Vật tư % đã có phát sinh nên không đổi được Nhóm, ĐVT hoặc Quản lý theo Batch', cur.code;
  end if;
  update vt_materials m set
    code = v_code, name = v_name, grp = v_grp, unit = v_unit, spec = v_spec, unit_price = v_price,
    warn_threshold = v_warn, batch_tracked = v_batch, active = v_active
  where m.id = v_id;
  return v_id;
end;
$$;

-- vt_set_material_images(p_items jsonb) returns int
--   p_items = [{material_id, path}], path exactly 'materials/<id>.jpg'
--   (CAT-2: one image per code, a replacement keeps the path). Sets
--   image_path and updated_at, so the client's URL changes even when the
--   path did not (cache-busting). Returns the rows written.
create or replace function vt_set_material_images(p_items jsonb)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r     record;
  v_mat uuid;
  n     int := 0;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if jsonb_array_length(p_items) > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  for r in select e.j from jsonb_array_elements(p_items) as e(j) loop
    v_mat := vt_json_uuid(r.j, 'material_id', null);
    if v_mat is null or (r.j ->> 'path') is distinct from ('materials/' || v_mat::text || '.jpg') then
      raise exception 'Đường dẫn ảnh không hợp lệ';
    end if;
    update vt_materials m set image_path = r.j ->> 'path', updated_at = now() where m.id = v_mat;
    if not found then
      raise exception 'Không tìm thấy vật tư';
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- vt_import_materials(p_rows jsonb, p_file_name text, p_summary jsonb)
--   returns jsonb
--   CAT-3: rows [{row, code, name, grp, unit, unit_price, warn_threshold,
--   spec, active, batch_tracked}] upserted by lower(btrim(code)), never
--   deleting. For an existing code a null unit_price / warn_threshold / spec
--   / active / batch_tracked keeps the stored value and the stored code
--   spelling is kept; a new one is active, batch_tracked per group. A code
--   twice in the file, or a B25 change of a material in use, is a row error.
--   Writes one vt_import_log row (kind 'catalogue', summary = p_summary +
--   counts). Returns {log_id, added, changed, unchanged, ids: {<lower code>:
--   id}} -- every row's material, for the images.
create or replace function vt_import_materials(p_rows jsonb, p_file_name text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r           record;
  prefix      text;
  n_rows      int;
  n_added     int := 0;
  n_changed   int := 0;
  n_unchanged int := 0;
  v_id        uuid;
  v_code      text;
  v_name      text;
  v_grp       text;
  v_unit      text;
  v_spec      text;
  v_price     numeric;
  v_warn      numeric;
  v_batch     boolean;
  v_active    boolean;
  cur         vt_materials%rowtype;
  a_keys      text[] := '{}';
  a_ids       uuid[] := '{}';
  v_log       uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or (p_summary is not null and jsonb_typeof(p_summary) <> 'object') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  n_rows := jsonb_array_length(p_rows);
  if n_rows > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;

  for r in
    select e.j, e.ord,
           row_number() over (partition by lower(vt_json_text(e.j, 'code')) order by e.ord) as rank
    from jsonb_array_elements(p_rows) with ordinality as e(j, ord)
    order by e.ord
  loop
    prefix := 'Dòng ' || coalesce(case when jsonb_typeof(r.j -> 'row') = 'number' then r.j ->> 'row' end,
                                  r.ord::text) || ': ';
    if jsonb_typeof(r.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    v_code := vt_json_text(r.j, 'code');
    v_name := vt_json_text(r.j, 'name');
    v_grp := vt_json_text(r.j, 'grp');
    v_unit := vt_json_text(r.j, 'unit');
    v_spec := vt_json_text(r.j, 'spec');
    v_price := round(vt_json_num(r.j, 'unit_price', prefix), 2);
    v_warn := vt_json_num(r.j, 'warn_threshold', prefix);
    v_batch := vt_json_bool(r.j, 'batch_tracked', prefix);
    v_active := vt_json_bool(r.j, 'active', prefix);
    if v_code is null then
      raise exception '%Thiếu mã vật tư', prefix;
    end if;
    if r.rank > 1 then
      raise exception '%Mã % lặp lại trong file', prefix, v_code;
    end if;

    select * into cur from vt_materials m where lower(btrim(m.code)) = lower(v_code) for update;
    if not found then
      v_batch := coalesce(v_batch, v_grp = 'VTTH_SON');
      perform vt_check_material(prefix, v_code, v_name, v_grp, v_unit, v_price, v_warn, v_batch);
      insert into vt_materials (code, name, grp, unit, spec, unit_price, warn_threshold, batch_tracked, active)
      values (v_code, v_name, v_grp, v_unit, v_spec, v_price, v_warn, v_batch, coalesce(v_active, true))
      returning id into v_id;
      n_added := n_added + 1;
    else
      v_id := cur.id;
      v_spec := coalesce(v_spec, cur.spec);
      v_price := coalesce(v_price, cur.unit_price);
      v_warn := coalesce(v_warn, cur.warn_threshold);
      v_batch := coalesce(v_batch, cur.batch_tracked);
      v_active := coalesce(v_active, cur.active);
      perform vt_check_material(prefix, cur.code, v_name, v_grp, v_unit, v_price, v_warn, v_batch);
      if (v_grp <> cur.grp or lower(v_unit) <> lower(cur.unit) or v_batch <> cur.batch_tracked)
         and vt_material_in_use(cur.id) then
        raise exception '%Vật tư % đã có phát sinh nên không đổi được Nhóm, ĐVT hoặc Quản lý theo Batch',
          prefix, cur.code;
      end if;
      if (v_name, v_grp, v_unit, v_spec, v_price, v_warn, v_batch, v_active)
         is distinct from
         (cur.name, cur.grp, cur.unit, cur.spec, cur.unit_price, cur.warn_threshold, cur.batch_tracked, cur.active) then
        update vt_materials m set
          name = v_name, grp = v_grp, unit = v_unit, spec = v_spec, unit_price = v_price,
          warn_threshold = v_warn, batch_tracked = v_batch, active = v_active
        where m.id = cur.id;
        n_changed := n_changed + 1;
      else
        n_unchanged := n_unchanged + 1;
      end if;
    end if;
    a_keys := a_keys || lower(v_code);
    a_ids := a_ids || v_id;
  end loop;

  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('catalogue', coalesce(btrim(p_file_name), ''), n_rows,
          coalesce(p_summary, '{}'::jsonb) || jsonb_build_object(
            'rows', n_rows, 'added', n_added, 'changed', n_changed, 'unchanged', n_unchanged))
  returning id into v_log;
  return jsonb_build_object(
    'log_id', v_log, 'added', n_added, 'changed', n_changed, 'unchanged', n_unchanged,
    'ids', coalesce((select jsonb_object_agg(k.key, k.id) from unnest(a_keys, a_ids) as k(key, id)),
                    '{}'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Dự án (§7 PRJ-2/4, B46)
-- ---------------------------------------------------------------------------
-- The paint Projects screen's rules: name and code trimmed and required;
-- codes unique (here case-insensitively, B13). The four Vật tư columns are
-- 0044's; projects_vt_audit (0045) logs their changes.

-- vt_create_project(p jsonb) returns uuid
--   p = {name, code, manager, start_date, end_date}; created active.
create or replace function vt_create_project(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name    text;
  v_code    text;
  v_manager text;
  v_start   date;
  v_end     date;
  v_id      uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_name := vt_json_text(p, 'name');
  v_code := vt_json_text(p, 'code');
  v_manager := vt_json_text(p, 'manager');
  v_start := vt_json_day(p, 'start_date', null);
  v_end := vt_json_day(p, 'end_date', null);
  if v_name is null then
    raise exception 'Cần nhập tên dự án';
  end if;
  if v_code is null then
    raise exception 'Cần nhập mã dự án';
  end if;
  if v_end < v_start then
    raise exception 'Ngày kết thúc phải sau ngày bắt đầu';
  end if;
  if exists (select 1 from projects pr where lower(btrim(pr.code)) = lower(v_code)) then
    raise exception 'Mã dự án đã tồn tại';
  end if;
  insert into projects (name, code, manager, start_date, end_date, active)
  values (v_name, v_code, v_manager, v_start, v_end, true)
  returning id into v_id;
  return v_id;
end;
$$;

-- vt_update_project(p_project uuid, p jsonb) returns void
--   p = {manager, start_date, end_date, active}: all four written, never the
--   name or the code.
create or replace function vt_update_project(p_project uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_manager text;
  v_start   date;
  v_end     date;
  v_active  boolean;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_manager := vt_json_text(p, 'manager');
  v_start := vt_json_day(p, 'start_date', null);
  v_end := vt_json_day(p, 'end_date', null);
  v_active := vt_json_bool(p, 'active', null);
  if v_active is null then
    raise exception 'Dữ liệu không hợp lệ (active)';
  end if;
  if v_end < v_start then
    raise exception 'Ngày kết thúc phải sau ngày bắt đầu';
  end if;
  update projects pr
  set manager = v_manager, start_date = v_start, end_date = v_end, active = v_active
  where pr.id = p_project;
  if not found then
    raise exception 'Không tìm thấy dự án';
  end if;
end;
$$;

-- vt_import_projects(p_rows jsonb, p_file_name text, p_summary jsonb)
--   returns jsonb
--   PRJ-4: rows [{row, code, name, manager, start_date, end_date}] matched on
--   lower(btrim(code)). A new code is created active; an existing one gets
--   manager and dates from the file (empty cells included), its name kept.
--   Writes one vt_import_log row (kind 'projects'). Returns {log_id, added,
--   updated, unchanged}.
create or replace function vt_import_projects(p_rows jsonb, p_file_name text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r           record;
  prefix      text;
  n_rows      int;
  n_added     int := 0;
  n_updated   int := 0;
  n_unchanged int := 0;
  v_code      text;
  v_name      text;
  v_manager   text;
  v_start     date;
  v_end       date;
  cur         projects%rowtype;
  v_log       uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or (p_summary is not null and jsonb_typeof(p_summary) <> 'object') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  n_rows := jsonb_array_length(p_rows);
  if n_rows > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;

  for r in
    select e.j, e.ord,
           row_number() over (partition by lower(vt_json_text(e.j, 'code')) order by e.ord) as rank
    from jsonb_array_elements(p_rows) with ordinality as e(j, ord)
    order by e.ord
  loop
    prefix := 'Dòng ' || coalesce(case when jsonb_typeof(r.j -> 'row') = 'number' then r.j ->> 'row' end,
                                  r.ord::text) || ': ';
    if jsonb_typeof(r.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    v_code := vt_json_text(r.j, 'code');
    v_name := vt_json_text(r.j, 'name');
    v_manager := vt_json_text(r.j, 'manager');
    v_start := vt_json_day(r.j, 'start_date', prefix);
    v_end := vt_json_day(r.j, 'end_date', prefix);
    if v_code is null then
      raise exception '%Thiếu mã dự án', prefix;
    end if;
    if r.rank > 1 then
      raise exception '%Mã dự án % lặp lại trong file', prefix, v_code;
    end if;
    if v_end < v_start then
      raise exception '%Ngày kết thúc phải sau ngày bắt đầu', prefix;
    end if;

    select * into cur from projects pr
    where lower(btrim(pr.code)) = lower(v_code)
    order by pr.code, pr.id
    limit 1
    for update;
    if not found then
      if v_name is null then
        raise exception '%Thiếu tên dự án', prefix;
      end if;
      insert into projects (name, code, manager, start_date, end_date, active)
      values (v_name, v_code, v_manager, v_start, v_end, true);
      n_added := n_added + 1;
    elsif (v_manager, v_start, v_end) is distinct from (cur.manager, cur.start_date, cur.end_date) then
      update projects pr set manager = v_manager, start_date = v_start, end_date = v_end
      where pr.id = cur.id;
      n_updated := n_updated + 1;
    else
      n_unchanged := n_unchanged + 1;
    end if;
  end loop;

  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('projects', coalesce(btrim(p_file_name), ''), n_rows,
          coalesce(p_summary, '{}'::jsonb) || jsonb_build_object(
            'rows', n_rows, 'added', n_added, 'updated', n_updated, 'unchanged', n_unchanged))
  returning id into v_log;
  return jsonb_build_object('log_id', v_log, 'added', n_added, 'updated', n_updated, 'unchanged', n_unchanged);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Budget (§8 BUD-3/4, C12, Q6, Q16)
-- ---------------------------------------------------------------------------
-- A removed line keeps its row (removed_at); putting it back clears
-- removed_at. vt_budget_history gets a row for every quantity change: old
-- null = the line did not exist (or was removed), new null = removed. A note
-- change alone is in the audit log only.

-- vt_import_budget(p_rows jsonb, p_mode text, p_file_name text, p_summary
--                  jsonb) returns jsonb
--   p_mode 'replace' (Plan: every live line of the file's projects that the
--   file lacks is removed) | 'update' (Update Plan: the others are kept).
--   rows [{row, project_id, material_id, unit, qty, note}]: project and
--   material exist, unit = the catalogue unit case-insensitively, qty >= 0,
--   each (project, material) once. Writes one vt_import_log row (kind
--   'budget') first, so history rows carry its id. Returns {log_id, added,
--   changed, unchanged, removed}.
create or replace function vt_import_budget(p_rows jsonb, p_mode text, p_file_name text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r           record;
  prefix      text;
  n_rows      int;
  n_added     int := 0;
  n_changed   int := 0;
  n_unchanged int := 0;
  n_removed   int := 0;
  v_prj       uuid;
  v_mat       uuid;
  v_unit      text;
  v_cat_unit  text;
  v_qty       numeric;
  v_note      text;
  v_source    text;
  cur         vt_budget_lines%rowtype;
  a_prj       uuid[] := '{}';
  a_mat       uuid[] := '{}';
  v_log       uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('replace', 'update')
     or p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or (p_summary is not null and jsonb_typeof(p_summary) <> 'object') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  n_rows := jsonb_array_length(p_rows);
  if n_rows > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  v_source := case when p_mode = 'replace' then 'import_plan' else 'import_update' end;

  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('budget', coalesce(btrim(p_file_name), ''), n_rows, coalesce(p_summary, '{}'::jsonb))
  returning id into v_log;

  for r in
    select e.j, e.ord,
           row_number() over (partition by lower(btrim(e.j ->> 'project_id')), lower(btrim(e.j ->> 'material_id'))
                              order by e.ord) as rank
    from jsonb_array_elements(p_rows) with ordinality as e(j, ord)
    order by e.ord
  loop
    prefix := 'Dòng ' || coalesce(case when jsonb_typeof(r.j -> 'row') = 'number' then r.j ->> 'row' end,
                                  r.ord::text) || ': ';
    if jsonb_typeof(r.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    v_prj := vt_json_uuid(r.j, 'project_id', prefix);
    v_mat := vt_json_uuid(r.j, 'material_id', prefix);
    if v_prj is null then
      raise exception '%Thiếu dự án', prefix;
    end if;
    perform 1 from projects pr where pr.id = v_prj;
    if not found then
      raise exception '%Không tìm thấy dự án', prefix;
    end if;
    if v_mat is null then
      raise exception '%Thiếu vật tư', prefix;
    end if;
    select m.unit into v_cat_unit from vt_materials m where m.id = v_mat;
    if not found then
      raise exception '%Không tìm thấy vật tư', prefix;
    end if;
    v_unit := vt_json_text(r.j, 'unit');
    if v_unit is null or lower(v_unit) <> lower(normalize(btrim(v_cat_unit), NFC)) then
      raise exception '%đơn vị % khác danh mục (%)', prefix, coalesce(v_unit, ''), v_cat_unit;
    end if;
    v_qty := vt_json_num(r.j, 'qty', prefix);
    perform vt_check_qty(v_qty, prefix, true);
    if r.rank > 1 then
      raise exception '%trùng dự án và mã vật tư', prefix;
    end if;
    v_note := vt_json_text(r.j, 'note');

    select * into cur from vt_budget_lines b
    where b.project_id = v_prj and b.material_id = v_mat
    for update;
    if not found then
      insert into vt_budget_lines (project_id, material_id, qty, note)
      values (v_prj, v_mat, v_qty, v_note);
      insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source, import_id)
      values (v_prj, v_mat, null, v_qty, v_source, v_log);
      n_added := n_added + 1;
    elsif cur.removed_at is not null then
      update vt_budget_lines b set qty = v_qty, note = v_note, removed_at = null where b.id = cur.id;
      insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source, import_id)
      values (v_prj, v_mat, null, v_qty, v_source, v_log);
      n_added := n_added + 1;
    elsif cur.qty <> v_qty or cur.note is distinct from v_note then
      update vt_budget_lines b set qty = v_qty, note = v_note where b.id = cur.id;
      if cur.qty <> v_qty then
        insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source, import_id)
        values (v_prj, v_mat, cur.qty, v_qty, v_source, v_log);
      end if;
      n_changed := n_changed + 1;
    else
      n_unchanged := n_unchanged + 1;
    end if;
    a_prj := a_prj || v_prj;
    a_mat := a_mat || v_mat;
  end loop;

  if p_mode = 'replace' then
    with gone as (
      update vt_budget_lines b set removed_at = now()
      where b.removed_at is null
        and b.project_id in (select distinct f.project_id from unnest(a_prj) as f(project_id))
        and not exists (
          select 1 from unnest(a_prj, a_mat) as f(project_id, material_id)
          where f.project_id = b.project_id and f.material_id = b.material_id)
      returning b.project_id, b.material_id, b.qty
    )
    insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source, import_id)
    select g.project_id, g.material_id, g.qty, null, 'import_plan', v_log from gone g;
    get diagnostics n_removed = row_count;
  end if;

  update vt_import_log l
  set summary = l.summary || jsonb_build_object(
    'rows', n_rows, 'mode', p_mode, 'added', n_added, 'changed', n_changed,
    'unchanged', n_unchanged, 'removed', n_removed)
  where l.id = v_log;
  return jsonb_build_object('log_id', v_log, 'added', n_added, 'changed', n_changed,
                            'unchanged', n_unchanged, 'removed', n_removed);
end;
$$;

-- vt_update_budget_line(p_project uuid, p_material uuid, p_qty numeric,
--                       p_note text) returns void
--   BUD-4. p_qty null removes the live line (nothing when there is none);
--   otherwise the line is created, put back or updated (qty >= 0, note).
--   History 'edit' whenever the quantity changes.
create or replace function vt_update_budget_line(p_project uuid, p_material uuid, p_qty numeric, p_note text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_note text;
  cur    vt_budget_lines%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  perform 1 from projects pr where pr.id = p_project;
  if not found then
    raise exception 'Không tìm thấy dự án';
  end if;
  perform 1 from vt_materials m where m.id = p_material;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  if p_qty is not null then
    perform vt_check_qty(p_qty, null, true);
  end if;
  v_note := nullif(btrim(normalize(p_note, NFC)), '');

  select * into cur from vt_budget_lines b
  where b.project_id = p_project and b.material_id = p_material
  for update;
  if p_qty is null then
    if found and cur.removed_at is null then
      update vt_budget_lines b set removed_at = now() where b.id = cur.id;
      insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source)
      values (p_project, p_material, cur.qty, null, 'edit');
    end if;
    return;
  end if;
  if not found then
    insert into vt_budget_lines (project_id, material_id, qty, note)
    values (p_project, p_material, p_qty, v_note);
    insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source)
    values (p_project, p_material, null, p_qty, 'edit');
  elsif cur.removed_at is not null then
    update vt_budget_lines b set qty = p_qty, note = v_note, removed_at = null where b.id = cur.id;
    insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source)
    values (p_project, p_material, null, p_qty, 'edit');
  else
    update vt_budget_lines b set qty = p_qty, note = v_note where b.id = cur.id;
    if cur.qty <> p_qty then
      insert into vt_budget_history (project_id, material_id, old_qty, new_qty, source)
      values (p_project, p_material, cur.qty, p_qty, 'edit');
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Tồn đầu, Kiểm kê, batches, cancelling a movement (§10 STK-3/4, B16,
--    B18, B22, B29)
-- ---------------------------------------------------------------------------

-- vt_save_opening(p_id uuid, p jsonb) returns uuid
--   p = {material_id, warehouse_id, location_id, batch: BatchJson|null,
--   qty}. p_id null adds a Tồn đầu row (refused when the key already has
--   one); p_id edits that opening movement's quantity and nothing else.
--   Needs the opening date (Cấu hình). Returns the movement id.
create or replace function vt_save_opening(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat     uuid;
  v_id      uuid;
  v_outcome text;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if p_id is not null then
    select v.material_id into v_mat from vt_movements v where v.id = p_id;
    if not found then
      raise exception 'Không tìm thấy dòng tồn đầu';
    end if;
  else
    v_mat := vt_json_uuid(p, 'material_id', null);
  end if;
  perform vt_lock_materials(array[v_mat]);
  -- Opening date stable until commit: vt_save_settings changes it FOR UPDATE.
  perform 1 from vt_settings s where s.id = 1 for share;
  perform 1 from vt_settings s where s.id = 1 and s.opening_date is not null;
  if not found then
    raise exception 'Chưa đặt Ngày tồn đầu ở Cấu hình';
  end if;

  select o.o_id, o.o_outcome into v_id, v_outcome from vt_write_opening(p_id, p, null, false) as o;
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn để huỷ');
  return v_id;
end;
$$;

-- vt_import_opening(p_rows jsonb, p_file_name text, p_summary jsonb)
--   returns jsonb
--   rows [{row, material_id, warehouse_id, location_id, batch, qty}] with the
--   rules of vt_save_opening; an existing key has its quantity updated; a key
--   twice in the file is a row error. Writes one vt_import_log row (kind
--   'opening_stock'). Returns {log_id, added, changed}.
create or replace function vt_import_opening(p_rows jsonb, p_file_name text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r           record;
  prefix      text;
  n_rows      int;
  n_added     int := 0;
  n_changed   int := 0;
  n_unchanged int := 0;
  v_mats      uuid[];
  v_id        uuid;
  v_outcome   text;
  v_log       uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or (p_summary is not null and jsonb_typeof(p_summary) <> 'object') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  n_rows := jsonb_array_length(p_rows);
  if n_rows > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  select coalesce(array_agg(distinct btrim(e.j ->> 'material_id')::uuid), '{}'::uuid[]) into v_mats
  from jsonb_array_elements(p_rows) as e(j)
  where jsonb_typeof(e.j) = 'object'
    and btrim(e.j ->> 'material_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  perform vt_lock_materials(v_mats);
  -- Opening date stable until commit: vt_save_settings changes it FOR UPDATE.
  perform 1 from vt_settings s where s.id = 1 for share;
  perform 1 from vt_settings s where s.id = 1 and s.opening_date is not null;
  if not found then
    raise exception 'Chưa đặt Ngày tồn đầu ở Cấu hình';
  end if;

  for r in
    select e.j, e.ord,
           row_number() over (
             partition by lower(btrim(e.j ->> 'material_id')), lower(btrim(e.j ->> 'warehouse_id')),
                          lower(btrim(coalesce(e.j ->> 'location_id', ''))),
                          lower(coalesce(vt_json_text(e.j -> 'batch', 'batch_no'), ''))
             order by e.ord) as rank
    from jsonb_array_elements(p_rows) with ordinality as e(j, ord)
    order by e.ord
  loop
    prefix := 'Dòng ' || coalesce(case when jsonb_typeof(r.j -> 'row') = 'number' then r.j ->> 'row' end,
                                  r.ord::text) || ': ';
    if jsonb_typeof(r.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    if r.rank > 1 then
      raise exception '%trùng vật tư, kho, vị trí và batch', prefix;
    end if;
    select o.o_id, o.o_outcome into v_id, v_outcome from vt_write_opening(null, r.j, prefix, true) as o;
    perform vt_assert_no_negative(array[(select v.material_id from vt_movements v where v.id = v_id)],
                                  prefix || 'Không đủ tồn để huỷ');
    if v_outcome = 'added' then
      n_added := n_added + 1;
    elsif v_outcome = 'changed' then
      n_changed := n_changed + 1;
    else
      n_unchanged := n_unchanged + 1;
    end if;
  end loop;

  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('opening_stock', coalesce(btrim(p_file_name), ''), n_rows,
          coalesce(p_summary, '{}'::jsonb) || jsonb_build_object(
            'rows', n_rows, 'added', n_added, 'changed', n_changed, 'unchanged', n_unchanged))
  returning id into v_log;
  return jsonb_build_object('log_id', v_log, 'added', n_added, 'changed', n_changed);
end;
$$;

-- vt_adjust_stock(p jsonb) returns uuid
--   Kiểm kê (STK-4, Q30, no reason): p = {material_id, warehouse_id,
--   location_id, batch_id, counted, occurred_on}. Writes one 'adjust'
--   movement of counted - the row's stock and returns its id; returns null
--   and writes nothing when they match. (contract choice) CCDC / MMTB are
--   counted as assets and refused here; a batch-tracked material needs its
--   batch, another none; a count above the stock is refused in an inactive
--   warehouse or location.
create or replace function vt_adjust_stock(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat     uuid;
  v_wh      uuid;
  v_loc     uuid;
  v_batch   uuid;
  v_counted numeric;
  v_day     date;
  v_diff    numeric;
  v_id      uuid;
  v_wh_active  boolean;
  v_loc_active boolean;
  m         vt_materials%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_mat := vt_json_uuid(p, 'material_id', null);
  if v_mat is null then
    raise exception 'Thiếu vật tư';
  end if;
  perform vt_lock_materials(array[v_mat]);
  -- Opening date stable until commit: vt_save_settings changes it FOR UPDATE.
  perform 1 from vt_settings s where s.id = 1 for share;

  select * into m from vt_materials mt where mt.id = v_mat;
  if not found then
    raise exception 'Không tìm thấy vật tư';
  end if;
  if vt_is_asset_group(m.grp) then
    raise exception 'Dùng Tài sản cho CCDC/MMTB';
  end if;
  v_wh := vt_json_uuid(p, 'warehouse_id', null);
  if v_wh is null then
    raise exception 'Thiếu kho';
  end if;
  select w.active into v_wh_active from vt_warehouses w where w.id = v_wh;
  if not found then
    raise exception 'Không tìm thấy kho';
  end if;
  v_loc := vt_json_uuid(p, 'location_id', null);
  if v_loc is not null then
    select l.active into v_loc_active from vt_locations l where l.id = v_loc and l.warehouse_id = v_wh;
    if not found then
      raise exception 'Vị trí không thuộc kho';
    end if;
  end if;
  v_batch := vt_json_uuid(p, 'batch_id', null);
  if m.batch_tracked and v_batch is null then
    raise exception 'Vật tư quản lý theo batch: cần Batch No và HSD';
  end if;
  if not m.batch_tracked and v_batch is not null then
    raise exception 'Vật tư không quản lý theo batch';
  end if;
  if v_batch is not null then
    perform 1 from vt_batches t where t.id = v_batch and t.material_id = v_mat;
    if not found then
      raise exception 'Batch không thuộc vật tư';
    end if;
  end if;
  v_counted := vt_json_num(p, 'counted', null);
  perform vt_check_qty(v_counted, null, true);
  v_day := vt_json_day(p, 'occurred_on', null);
  perform vt_check_day(v_day, null, true);

  v_diff := v_counted - vt_stock_at(v_mat, v_wh, v_loc, v_batch);
  if v_diff = 0 then
    return null;
  end if;
  -- A count may empty a row in a deactivated place, never add to one (B27).
  if v_diff > 0 and not v_wh_active then
    raise exception 'Kho đã ngưng sử dụng';
  end if;
  if v_diff > 0 and v_loc is not null and not v_loc_active then
    raise exception 'Vị trí đã ngưng sử dụng';
  end if;
  insert into vt_movements (kind, material_id, warehouse_id, location_id, batch_id, qty, occurred_on)
  values ('adjust', v_mat, v_wh, v_loc, v_batch, v_diff, v_day)
  returning id into v_id;
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn');
  return v_id;
end;
$$;

-- vt_save_batch_dates(p_batch uuid, p_mfg date, p_expiry date) returns void
--   B16: the admin corrects a batch's NSX / HSD (HSD required, NSX <= HSD).
create or replace function vt_save_batch_dates(p_batch uuid, p_mfg date, p_expiry date)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p_expiry is null then
    raise exception 'Cần nhập HSD';
  end if;
  if p_mfg > p_expiry then
    raise exception 'NSX phải trước HSD';
  end if;
  update vt_batches t set mfg_date = p_mfg, expiry_date = p_expiry where t.id = p_batch;
  if not found then
    raise exception 'Không tìm thấy batch';
  end if;
end;
$$;

-- vt_cancel_movement(p_movement uuid) returns void
--   B18: opening, putaway, other_in, adjust, or both halves of a transfer.
--   An issue movement is cancelled with its issue; refused when any stock
--   row of the material would go negative.
create or replace function vt_cancel_movement(p_movement uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mat uuid;
  mv    vt_movements%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  select v.material_id into v_mat from vt_movements v where v.id = p_movement;
  if not found then
    raise exception 'Không tìm thấy phát sinh kho';
  end if;
  perform vt_lock_materials(array[v_mat]);
  -- Opening date stable until commit: vt_save_settings changes it FOR UPDATE.
  perform 1 from vt_settings s where s.id = 1 for share;

  select * into mv from vt_movements v where v.id = p_movement for update;
  if mv.kind = 'issue' then
    raise exception 'Huỷ ở phiếu cấp phát';
  end if;
  if mv.cancelled then
    raise exception 'Đã huỷ';
  end if;
  if mv.kind in ('transfer_out', 'transfer_in') then
    update vt_movements v set cancelled = true, cancelled_at = now()
    where v.pair_id = mv.pair_id and v.kind in ('transfer_out', 'transfer_in') and not v.cancelled;
  else
    update vt_movements v set cancelled = true, cancelled_at = now() where v.id = mv.id;
  end if;
  perform vt_assert_no_negative(array[v_mat], 'Không đủ tồn để huỷ');
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
-- Functions are executable by PUBLIC unless told otherwise (0022, 0028).
revoke all on function vt_json_text(jsonb, text) from public, anon, authenticated;
revoke all on function vt_json_uuid(jsonb, text, text) from public, anon, authenticated;
revoke all on function vt_json_num(jsonb, text, text) from public, anon, authenticated;
revoke all on function vt_json_bool(jsonb, text, text) from public, anon, authenticated;
revoke all on function vt_json_day(jsonb, text, text) from public, anon, authenticated;
revoke all on function vt_check_qty(numeric, text, boolean) from public, anon, authenticated;
revoke all on function vt_check_material(text, text, text, text, text, numeric, numeric, boolean)
  from public, anon, authenticated;
revoke all on function vt_resolve_batch(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function vt_write_opening(uuid, jsonb, text, boolean) from public, anon, authenticated;

revoke all on function vt_save_settings(jsonb) from public, anon;
grant execute on function vt_save_settings(jsonb) to authenticated;
revoke all on function vt_set_alert_recipients(text[]) from public, anon;
grant execute on function vt_set_alert_recipients(text[]) to authenticated;
revoke all on function vt_save_warehouse(uuid, text, boolean) from public, anon;
grant execute on function vt_save_warehouse(uuid, text, boolean) to authenticated;
revoke all on function vt_save_location(uuid, uuid, text, boolean) from public, anon;
grant execute on function vt_save_location(uuid, uuid, text, boolean) to authenticated;
revoke all on function vt_save_usage_location(uuid, text, boolean) from public, anon;
grant execute on function vt_save_usage_location(uuid, text, boolean) to authenticated;
revoke all on function vt_reorder(text, uuid[]) from public, anon;
grant execute on function vt_reorder(text, uuid[]) to authenticated;
revoke all on function vt_save_material(jsonb) from public, anon;
grant execute on function vt_save_material(jsonb) to authenticated;
revoke all on function vt_set_material_images(jsonb) from public, anon;
grant execute on function vt_set_material_images(jsonb) to authenticated;
revoke all on function vt_import_materials(jsonb, text, jsonb) from public, anon;
grant execute on function vt_import_materials(jsonb, text, jsonb) to authenticated;
revoke all on function vt_create_project(jsonb) from public, anon;
grant execute on function vt_create_project(jsonb) to authenticated;
revoke all on function vt_update_project(uuid, jsonb) from public, anon;
grant execute on function vt_update_project(uuid, jsonb) to authenticated;
revoke all on function vt_import_projects(jsonb, text, jsonb) from public, anon;
grant execute on function vt_import_projects(jsonb, text, jsonb) to authenticated;
revoke all on function vt_import_budget(jsonb, text, text, jsonb) from public, anon;
grant execute on function vt_import_budget(jsonb, text, text, jsonb) to authenticated;
revoke all on function vt_update_budget_line(uuid, uuid, numeric, text) from public, anon;
grant execute on function vt_update_budget_line(uuid, uuid, numeric, text) to authenticated;
revoke all on function vt_save_opening(uuid, jsonb) from public, anon;
grant execute on function vt_save_opening(uuid, jsonb) to authenticated;
revoke all on function vt_import_opening(jsonb, text, jsonb) from public, anon;
grant execute on function vt_import_opening(jsonb, text, jsonb) to authenticated;
revoke all on function vt_adjust_stock(jsonb) from public, anon;
grant execute on function vt_adjust_stock(jsonb) to authenticated;
revoke all on function vt_save_batch_dates(uuid, date, date) from public, anon;
grant execute on function vt_save_batch_dates(uuid, date, date) to authenticated;
revoke all on function vt_cancel_movement(uuid) from public, anon;
grant execute on function vt_cancel_movement(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n        int;
  f        text;
  msg      text;
  res      jsonb;
  admin_id uuid;
  wh       uuid;
  loc      uuid;
  loc2     uuid;
  uloc     uuid;
  mat      uuid;
  mat2     uuid;
  mat3     uuid;
  prj      uuid;
  o1       uuid;
  o2       uuid;
  adj      uuid;
  bat      uuid;
  v_open   date;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today    date := vt_today();
  rpcs     text[] := array[
    'vt_save_settings', 'vt_set_alert_recipients', 'vt_save_warehouse', 'vt_save_location',
    'vt_save_usage_location', 'vt_reorder', 'vt_save_material', 'vt_set_material_images',
    'vt_import_materials', 'vt_create_project', 'vt_update_project', 'vt_import_projects',
    'vt_import_budget', 'vt_update_budget_line', 'vt_save_opening', 'vt_import_opening',
    'vt_adjust_stock', 'vt_save_batch_dates', 'vt_cancel_movement'];
  rpc_sigs text[] := array[
    'public.vt_save_settings(jsonb)', 'public.vt_set_alert_recipients(text[])',
    'public.vt_save_warehouse(uuid, text, boolean)', 'public.vt_save_location(uuid, uuid, text, boolean)',
    'public.vt_save_usage_location(uuid, text, boolean)', 'public.vt_reorder(text, uuid[])',
    'public.vt_save_material(jsonb)', 'public.vt_set_material_images(jsonb)',
    'public.vt_import_materials(jsonb, text, jsonb)', 'public.vt_create_project(jsonb)',
    'public.vt_update_project(uuid, jsonb)', 'public.vt_import_projects(jsonb, text, jsonb)',
    'public.vt_import_budget(jsonb, text, text, jsonb)',
    'public.vt_update_budget_line(uuid, uuid, numeric, text)', 'public.vt_save_opening(uuid, jsonb)',
    'public.vt_import_opening(jsonb, text, jsonb)', 'public.vt_adjust_stock(jsonb)',
    'public.vt_save_batch_dates(uuid, date, date)', 'public.vt_cancel_movement(uuid)'];
  helpers  text[] := array[
    'vt_json_text', 'vt_json_uuid', 'vt_json_num', 'vt_json_bool', 'vt_json_day', 'vt_check_qty',
    'vt_check_material', 'vt_resolve_batch', 'vt_write_opening'];
  helper_sigs text[] := array[
    'public.vt_json_text(jsonb, text)', 'public.vt_json_uuid(jsonb, text, text)',
    'public.vt_json_num(jsonb, text, text)', 'public.vt_json_bool(jsonb, text, text)',
    'public.vt_json_day(jsonb, text, text)', 'public.vt_check_qty(numeric, text, boolean)',
    'public.vt_check_material(text, text, text, text, text, numeric, numeric, boolean)',
    'public.vt_resolve_batch(uuid, jsonb, text)', 'public.vt_write_opening(uuid, jsonb, text, boolean)'];
begin
  -- The nineteen client functions: one overload each, security definer,
  -- pinned, not executable by anon, executable by authenticated.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs)
    and prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 19 then
    raise exception '0046: % of the 19 functions are a pinned security definer', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs);
  if n <> 19 then
    raise exception '0046: expected exactly 19 function overloads, found %', n;
  end if;
  foreach f in array rpc_sigs loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception '0046: anon can execute %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0046: authenticated cannot execute %', f;
    end if;
  end loop;

  -- The nine helpers: invoker, pinned, one overload, nobody else's.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (helpers)
    and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 9 then
    raise exception '0046: % of the 9 helpers are a pinned security invoker', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (helpers);
  if n <> 9 then
    raise exception '0046: expected exactly 9 helper overloads, found %', n;
  end if;
  foreach f in array helper_sigs loop
    if has_function_privilege('anon', f, 'execute')
       or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0046: anon or authenticated can execute internal %', f;
    end if;
  end loop;

  -- Each function checks its caller first, admin only, with 42501.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs)
    and prosrc like '%if not is_admin() then%'
    and prosrc like '%Chỉ admin được thực hiện thao tác này%'
    and prosrc like '%errcode = ''42501''%';
  if n <> 19 then
    raise exception '0046: % of the 19 functions are admin-only with 42501', n;
  end if;

  -- And really refuses: a migration session has no caller.
  begin
    perform vt_save_settings('{}'::jsonb);
    raise exception '0046: vt_save_settings ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_set_alert_recipients('{}'::text[]);
    raise exception '0046: vt_set_alert_recipients ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_save_warehouse(null, 'x', true);
    raise exception '0046: vt_save_warehouse ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_save_location(null, gen_random_uuid(), 'x', true);
    raise exception '0046: vt_save_location ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_save_usage_location(null, 'x', true);
    raise exception '0046: vt_save_usage_location ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_reorder('warehouse', array[gen_random_uuid()]);
    raise exception '0046: vt_reorder ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_save_material('{}'::jsonb);
    raise exception '0046: vt_save_material ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_set_material_images('[]'::jsonb);
    raise exception '0046: vt_set_material_images ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_import_materials('[]'::jsonb, 'x.xlsx', '{}'::jsonb);
    raise exception '0046: vt_import_materials ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_create_project('{}'::jsonb);
    raise exception '0046: vt_create_project ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_update_project(gen_random_uuid(), '{}'::jsonb);
    raise exception '0046: vt_update_project ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_import_projects('[]'::jsonb, 'x.xlsx', '{}'::jsonb);
    raise exception '0046: vt_import_projects ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_import_budget('[]'::jsonb, 'replace', 'x.xlsx', '{}'::jsonb);
    raise exception '0046: vt_import_budget ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_update_budget_line(gen_random_uuid(), gen_random_uuid(), 1, null);
    raise exception '0046: vt_update_budget_line ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_save_opening(null, '{}'::jsonb);
    raise exception '0046: vt_save_opening ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_import_opening('[]'::jsonb, 'x.xlsx', '{}'::jsonb);
    raise exception '0046: vt_import_opening ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_adjust_stock('{}'::jsonb);
    raise exception '0046: vt_adjust_stock ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_save_batch_dates(gen_random_uuid(), null, current_date);
    raise exception '0046: vt_save_batch_dates ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_cancel_movement(gen_random_uuid());
    raise exception '0046: vt_cancel_movement ran with no caller';
  exception when insufficient_privilege then null;
  end;

  -- Behaviour, as an admin, on probe rows that are rolled back (VTPRB
  -- below). The caller is the oldest active admin profile, or -- on a
  -- database without one -- a probe auth user and admin profile created and
  -- rolled back here. request.jwt.claims is set transaction-locally inside
  -- the probe's subtransaction, so the rollback unsets it too.
  begin
    select pr.id into admin_id from profiles pr
    where pr.role = 'admin' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if admin_id is null then
      admin_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0046_probe_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (admin_id, '__0046_probe_' || suffix, '0046 probe', 'admin', true);
    end if;
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0046: the probe cannot act as an admin';
    end if;

    -- Settings: the keys given and only those. The opening date is set no
    -- later than any movement already there.
    select least(today - 10, coalesce(min(v.occurred_on), today - 10)) into v_open
    from vt_movements v where not v.cancelled and v.kind <> 'opening';
    select s.batch_warn_days into n from vt_settings s where s.id = 1;
    perform vt_save_settings(jsonb_build_object(
      'default_lead_days', 45, 'opening_date', to_char(v_open, 'YYYY-MM-DD'), 'history_note', '  probe  '));
    if not exists (
      select 1 from vt_settings s
      where s.id = 1 and s.default_lead_days = 45 and s.batch_warn_days = n and s.opening_date = v_open
        and s.history_note = 'probe'
    ) then
      raise exception '0046: vt_save_settings did not write exactly the keys given';
    end if;
    msg := null;
    begin
      perform vt_save_settings('{"batch_warn_days": 0}'::jsonb);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Giá trị ngoài khoảng cho phép: 0 (1–3650)' then
      raise exception '0046: vt_save_settings accepted an out-of-range value (%)', msg;
    end if;

    -- Recipients: replaced, deactivated rather than deleted, repeats once.
    perform vt_set_alert_recipients(array[
      ' A.probe' || suffix || '@example.com ', 'b.probe' || suffix || '@example.com',
      'a.PROBE' || suffix || '@example.com', '']);
    perform vt_set_alert_recipients(array['b.probe' || suffix || '@example.com']);
    if (select count(*) from vt_alert_recipients r where r.active) <> 1
       or not exists (
         select 1 from vt_alert_recipients r
         where not r.active and r.email = ('A.probe' || suffix || '@example.com')) then
      raise exception '0046: vt_set_alert_recipients did not replace the active list';
    end if;
    msg := null;
    begin
      perform vt_set_alert_recipients(array['khong-hop-le']);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Email không hợp lệ: khong-hop-le' then
      raise exception '0046: vt_set_alert_recipients accepted a malformed address (%)', msg;
    end if;

    -- Warehouses, locations, usage locations, their order.
    wh := vt_save_warehouse(null, '  Probe kho ' || suffix || ' ', true);
    if not exists (
      select 1 from vt_warehouses w
      where w.id = wh and w.name = ('Probe kho ' || suffix) and w.active
        and w.sort = (select max(x.sort) from vt_warehouses x)
    ) then
      raise exception '0046: vt_save_warehouse did not create a trimmed, last warehouse';
    end if;
    perform vt_reorder('warehouse', array(select w.id from vt_warehouses w order by w.sort desc, w.id));
    if (select w.sort from vt_warehouses w where w.id = wh) <> 1 then
      raise exception '0046: vt_reorder did not reorder the warehouses';
    end if;
    loc := vt_save_location(null, wh, 'A1', true);
    loc2 := vt_save_location(null, wh, 'A2', true);
    perform vt_reorder('location', array[loc2, loc]);
    if (select l.sort from vt_locations l where l.id = loc) <> 2
       or (select l.sort from vt_locations l where l.id = loc2) <> 1 then
      raise exception '0046: vt_reorder did not reorder the locations';
    end if;
    msg := null;
    begin
      perform vt_reorder('location', array[loc]);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Danh sách không đầy đủ' then
      raise exception '0046: vt_reorder accepted a partial list (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_location(null, wh, ' a1 ', true);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Tên đã tồn tại: a1' then
      raise exception '0046: vt_save_location accepted a duplicate name (%)', msg;
    end if;
    uloc := vt_save_usage_location(null, 'Probe nơi dùng ' || suffix, true);
    perform vt_save_usage_location(uloc, 'Probe nơi dùng 2 ' || suffix, false);
    if not exists (
      select 1 from vt_usage_locations u
      where u.id = uloc and not u.active and u.name = ('Probe nơi dùng 2 ' || suffix)
    ) then
      raise exception '0046: vt_save_usage_location did not save';
    end if;

    -- Danh mục: create, defaults per group, duplicate code, import upsert.
    mat := vt_save_material(jsonb_build_object(
      'code', ' PRB-' || suffix || ' ', 'name', 'Probe sơn', 'grp', 'VTTH_SON', 'unit', 'kg', 'spec', null,
      'unit_price', 1000.5, 'warn_threshold', 2, 'active', true));
    if not exists (
      select 1 from vt_materials m
      where m.id = mat and m.code = ('PRB-' || suffix) and m.batch_tracked and m.unit_price = 1000.5
        and m.warn_threshold = 2 and m.active
    ) then
      raise exception '0046: vt_save_material did not create the material';
    end if;
    mat2 := vt_save_material(jsonb_build_object(
      'code', 'PRB2-' || suffix, 'name', 'Probe vật tư', 'grp', 'VTTH', 'unit', 'Cái', 'spec', null,
      'unit_price', null, 'warn_threshold', null, 'active', true));
    if (select m.batch_tracked from vt_materials m where m.id = mat2) then
      raise exception '0046: a VTTH material defaulted to batch tracking';
    end if;
    msg := null;
    begin
      perform vt_save_material(jsonb_build_object(
        'code', 'prb2-' || suffix, 'name', 'x', 'grp', 'VTTH', 'unit', 'Cái', 'active', true));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Mã vật tư đã tồn tại: prb2-' || suffix then
      raise exception '0046: vt_save_material accepted a duplicate code (%)', msg;
    end if;
    res := vt_import_materials(jsonb_build_array(
        jsonb_build_object('row', 2, 'code', 'prb2-' || suffix, 'name', 'Probe vật tư 2', 'grp', 'VTTH',
                           'unit', 'cái', 'unit_price', null, 'warn_threshold', null, 'spec', null,
                           'active', null, 'batch_tracked', null),
        jsonb_build_object('row', 3, 'code', 'PRB3-' || suffix, 'name', 'Probe CCDC', 'grp', 'CCDC',
                           'unit', 'Cái', 'unit_price', 5, 'warn_threshold', null, 'spec', 'x',
                           'active', null, 'batch_tracked', null)),
      'probe.xlsx', '{"note": "probe"}'::jsonb);
    select m.id into mat3 from vt_materials m where m.code = ('PRB3-' || suffix);
    if (res ->> 'added')::int <> 1 or (res ->> 'changed')::int <> 1 or (res ->> 'unchanged')::int <> 0
       or (res -> 'ids' ->> ('prb2-' || suffix)) is distinct from mat2::text
       or (res -> 'ids' ->> ('prb3-' || suffix)) is distinct from mat3::text
       or not exists (
         select 1 from vt_materials m
         where m.id = mat2 and m.code = ('PRB2-' || suffix) and m.name = 'Probe vật tư 2' and m.unit = 'cái')
       or not exists (
         select 1 from vt_materials m
         where m.id = mat3 and not m.batch_tracked and m.active and m.spec = 'x' and m.unit_price = 5)
       or not exists (
         select 1 from vt_import_log l
         where l.id = (res ->> 'log_id')::uuid and l.kind = 'catalogue' and l.row_count = 2
           and l.summary ->> 'note' = 'probe' and (l.summary ->> 'added')::int = 1) then
      raise exception '0046: vt_import_materials did not upsert by code (%)', res;
    end if;

    -- Dự án: create, edit the four fields (audited), import keeps names.
    prj := vt_create_project(jsonb_build_object(
      'name', '  Probe dự án ', 'code', ' PRB-' || suffix, 'manager', 'GST Probe',
      'start_date', to_char(today - 30, 'YYYY-MM-DD'), 'end_date', to_char(today + 30, 'YYYY-MM-DD')));
    if not exists (
      select 1 from vt_projects() v
      where v.id = prj and v.name = 'Probe dự án' and v.code = ('PRB-' || suffix) and v.manager = 'GST Probe'
        and v.active and v.phase = 'ongoing'
    ) then
      raise exception '0046: vt_create_project did not create an active project';
    end if;
    msg := null;
    begin
      perform vt_create_project(jsonb_build_object('name', 'x', 'code', 'prb-' || suffix));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Mã dự án đã tồn tại' then
      raise exception '0046: vt_create_project accepted a duplicate code (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_create_project(jsonb_build_object(
        'name', 'x', 'code', 'PRBX-' || suffix,
        'start_date', to_char(today, 'YYYY-MM-DD'), 'end_date', to_char(today - 1, 'YYYY-MM-DD')));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Ngày kết thúc phải sau ngày bắt đầu' then
      raise exception '0046: vt_create_project accepted an end before the start (%)', msg;
    end if;
    perform vt_update_project(prj, jsonb_build_object(
      'manager', null, 'start_date', null, 'end_date', null, 'active', false));
    if not exists (
      select 1 from projects pr
      where pr.id = prj and pr.manager is null and pr.start_date is null and pr.end_date is null
        and not pr.active
    ) or not exists (
      select 1 from vt_audit_log a
      where a.table_name = 'projects' and a.row_id = prj::text and a.actor_id = admin_id
        and a.new_row ->> 'active' = 'false'
    ) then
      raise exception '0046: vt_update_project did not write (and audit) the four fields';
    end if;
    res := vt_import_projects(jsonb_build_array(
        jsonb_build_object('row', 2, 'code', 'prb-' || suffix, 'name', 'Tên khác', 'manager', 'GST 3',
                           'start_date', null, 'end_date', null),
        jsonb_build_object('row', 3, 'code', 'PRB2-' || suffix, 'name', 'Probe dự án 2', 'manager', null,
                           'start_date', to_char(today, 'YYYY-MM-DD'), 'end_date', null)),
      'du-an.xlsx', '{}'::jsonb);
    if (res ->> 'added')::int <> 1 or (res ->> 'updated')::int <> 1 or (res ->> 'unchanged')::int <> 0
       or not exists (
         select 1 from projects pr
         where pr.id = prj and pr.name = 'Probe dự án' and pr.manager = 'GST 3' and not pr.active)
       or not exists (
         select 1 from projects pr
         where pr.code = ('PRB2-' || suffix) and pr.name = 'Probe dự án 2' and pr.active
           and pr.start_date = today) then
      raise exception '0046: vt_import_projects did not upsert by code keeping names (%)', res;
    end if;

    -- Budget: Plan, Update Plan, Plan again (removes), history, edit.
    res := vt_import_budget(jsonb_build_array(
        jsonb_build_object('row', 2, 'project_id', prj, 'material_id', mat, 'unit', 'KG', 'qty', 10,
                           'note', null),
        jsonb_build_object('row', 3, 'project_id', prj, 'material_id', mat2, 'unit', 'Cái', 'qty', 4.5,
                           'note', 'ghi chú')),
      'replace', 'budget.xlsx', '{}'::jsonb);
    if (res ->> 'added')::int <> 2 or (res ->> 'removed')::int <> 0 then
      raise exception '0046: vt_import_budget (Plan) did not add the lines (%)', res;
    end if;
    res := vt_import_budget(jsonb_build_array(
        jsonb_build_object('row', 2, 'project_id', prj, 'material_id', mat, 'unit', 'kg', 'qty', 12,
                           'note', null)),
      'update', 'budget2.xlsx', '{}'::jsonb);
    if (res ->> 'changed')::int <> 1 or (res ->> 'removed')::int <> 0
       or not exists (
         select 1 from vt_budget_lines b
         where b.project_id = prj and b.material_id = mat2 and b.removed_at is null) then
      raise exception '0046: vt_import_budget (Update Plan) did not keep the other lines (%)', res;
    end if;
    res := vt_import_budget(jsonb_build_array(
        jsonb_build_object('row', 2, 'project_id', prj, 'material_id', mat, 'unit', 'kg', 'qty', 12,
                           'note', null)),
      'replace', 'budget3.xlsx', '{}'::jsonb);
    if (res ->> 'unchanged')::int <> 1 or (res ->> 'removed')::int <> 1
       or not exists (
         select 1 from vt_budget_lines b
         where b.project_id = prj and b.material_id = mat2 and b.removed_at is not null)
       or not exists (
         select 1 from vt_budget_history h
         where h.project_id = prj and h.material_id = mat2 and h.old_qty = 4.5 and h.new_qty is null
           and h.source = 'import_plan' and h.import_id = (res ->> 'log_id')::uuid)
       or (select count(*) from vt_budget_history h where h.project_id = prj and h.material_id = mat) <> 2
       or not exists (
         select 1 from vt_budget_history h
         where h.project_id = prj and h.material_id = mat and h.old_qty = 10 and h.new_qty = 12
           and h.source = 'import_update') then
      raise exception '0046: vt_import_budget (Plan) did not remove the missing line with history (%)', res;
    end if;
    msg := null;
    begin
      perform vt_import_budget(jsonb_build_array(
          jsonb_build_object('row', 7, 'project_id', prj, 'material_id', mat, 'unit', 'g', 'qty', 1,
                             'note', null)),
        'update', 'x.xlsx', '{}'::jsonb);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 7: đơn vị g khác danh mục (kg)' then
      raise exception '0046: vt_import_budget accepted a unit other than the catalogue''s (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_import_budget(jsonb_build_array(
          jsonb_build_object('row', 2, 'project_id', prj, 'material_id', mat, 'unit', 'kg', 'qty', 1,
                             'note', null),
          jsonb_build_object('row', 3, 'project_id', prj, 'material_id', mat, 'unit', 'kg', 'qty', 2,
                             'note', null)),
        'update', 'x.xlsx', '{}'::jsonb);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 3: trùng dự án và mã vật tư' then
      raise exception '0046: vt_import_budget accepted a repeated (project, material) (%)', msg;
    end if;
    perform vt_update_budget_line(prj, mat2, 3, ' sửa ');
    if not exists (
      select 1 from vt_budget_lines b
      where b.project_id = prj and b.material_id = mat2 and b.removed_at is null and b.qty = 3
        and b.note = 'sửa'
    ) or not exists (
      select 1 from vt_budget_history h
      where h.project_id = prj and h.material_id = mat2 and h.old_qty is null and h.new_qty = 3
        and h.source = 'edit'
    ) then
      raise exception '0046: vt_update_budget_line did not put the line back with history';
    end if;

    -- Tồn đầu: dated the opening date, batches resolved, the rules of B9/B16.
    o1 := vt_save_opening(null, jsonb_build_object(
      'material_id', mat2, 'warehouse_id', wh, 'location_id', loc, 'batch', null, 'qty', 5));
    if not exists (
      select 1 from vt_movements v
      where v.id = o1 and v.kind = 'opening' and v.qty = 5 and v.occurred_on = v_open
        and v.location_id = loc and v.batch_id is null
    ) then
      raise exception '0046: vt_save_opening did not write the opening movement';
    end if;
    o2 := vt_save_opening(null, jsonb_build_object(
      'material_id', mat, 'warehouse_id', wh, 'location_id', null,
      'batch', jsonb_build_object('batch_no', ' L1 ', 'mfg_date', null,
                                  'expiry_date', to_char(today + 100, 'YYYY-MM-DD')),
      'qty', 3));
    select t.id into bat from vt_batches t where t.material_id = mat and t.batch_no = 'L1';
    if bat is null or not exists (
      select 1 from vt_movements v where v.id = o2 and v.batch_id = bat and v.location_id is null
    ) then
      raise exception '0046: vt_save_opening did not create the batch';
    end if;
    msg := null;
    begin
      perform vt_save_opening(null, jsonb_build_object(
        'material_id', mat2, 'warehouse_id', wh, 'location_id', loc, 'batch', null, 'qty', 1));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Đã có tồn đầu cho vật tư này tại vị trí này' then
      raise exception '0046: vt_save_opening added a second opening row for one key (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_opening(null, jsonb_build_object(
        'material_id', mat3, 'warehouse_id', wh, 'location_id', null, 'batch', null, 'qty', 1));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dùng Import tài sản cho CCDC/MMTB' then
      raise exception '0046: vt_save_opening accepted a CCDC material (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_opening(null, jsonb_build_object(
        'material_id', mat, 'warehouse_id', wh, 'location_id', loc,
        'batch', jsonb_build_object('batch_no', 'l1', 'mfg_date', null,
                                    'expiry_date', to_char(today + 101, 'YYYY-MM-DD')),
        'qty', 1));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Batch L1 đã có NSX/HSD khác (HSD ' || to_char(today + 100, 'DD/MM/YYYY') || ')' then
      raise exception '0046: vt_save_opening accepted other dates for an existing batch (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_opening(null, jsonb_build_object(
        'material_id', mat, 'warehouse_id', wh, 'location_id', loc, 'batch', null, 'qty', 1));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vật tư quản lý theo batch: cần Batch No và HSD' then
      raise exception '0046: vt_save_opening accepted a batch-tracked row without a batch (%)', msg;
    end if;
    res := vt_import_opening(jsonb_build_array(
        jsonb_build_object('row', 2, 'material_id', mat2, 'warehouse_id', wh, 'location_id', loc,
                           'batch', null, 'qty', 6),
        jsonb_build_object('row', 3, 'material_id', mat2, 'warehouse_id', wh, 'location_id', loc2,
                           'batch', null, 'qty', 2)),
      'ton-dau.xlsx', '{}'::jsonb);
    if (res ->> 'added')::int <> 1 or (res ->> 'changed')::int <> 1
       or vt_stock_at(mat2, wh, loc, null) <> 6 or vt_stock_at(mat2, wh, loc2, null) <> 2
       or not exists (
         select 1 from vt_import_log l
         where l.id = (res ->> 'log_id')::uuid and l.kind = 'opening_stock' and l.row_count = 2) then
      raise exception '0046: vt_import_opening did not add and update by key (%)', res;
    end if;

    -- Kiểm kê, cancelling, and an opening edit below what has gone out.
    adj := vt_adjust_stock(jsonb_build_object(
      'material_id', mat2, 'warehouse_id', wh, 'location_id', loc, 'batch_id', null, 'counted', 4,
      'occurred_on', to_char(today, 'YYYY-MM-DD')));
    if not exists (select 1 from vt_movements v where v.id = adj and v.kind = 'adjust' and v.qty = -2)
       or vt_stock_at(mat2, wh, loc, null) <> 4 then
      raise exception '0046: vt_adjust_stock did not record the difference';
    end if;
    if vt_adjust_stock(jsonb_build_object(
         'material_id', mat2, 'warehouse_id', wh, 'location_id', loc, 'batch_id', null, 'counted', 4,
         'occurred_on', to_char(today, 'YYYY-MM-DD'))) is not null then
      raise exception '0046: a Kiểm kê that matched the stock wrote a movement';
    end if;
    perform vt_cancel_movement(adj);
    if vt_stock_at(mat2, wh, loc, null) <> 6 then
      raise exception '0046: vt_cancel_movement did not cancel the adjustment';
    end if;
    msg := null;
    begin
      perform vt_cancel_movement(adj);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Đã huỷ' then
      raise exception '0046: vt_cancel_movement cancelled twice (%)', msg;
    end if;
    adj := vt_adjust_stock(jsonb_build_object(
      'material_id', mat2, 'warehouse_id', wh, 'location_id', loc, 'batch_id', null, 'counted', 1,
      'occurred_on', to_char(v_open + 1, 'YYYY-MM-DD')));
    msg := null;
    begin
      perform vt_save_opening(o1, jsonb_build_object('qty', 2));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Không đủ tồn để huỷ' then
      raise exception '0046: vt_save_opening let a stock row go negative (%)', msg;
    end if;
    perform vt_save_opening(o1, jsonb_build_object('qty', 7));
    if vt_stock_at(mat2, wh, loc, null) <> 2 then
      raise exception '0046: vt_save_opening did not edit the opening quantity';
    end if;

    -- The opening date cannot pass a movement; otherwise it moves the
    -- opening rows (B29).
    msg := null;
    begin
      perform vt_save_settings(jsonb_build_object('opening_date', to_char(v_open + 2, 'YYYY-MM-DD')));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from
       'Đã có phát sinh trước ngày ' || to_char(v_open + 2, 'DD/MM/YYYY') || ', không đổi được Ngày tồn đầu' then
      raise exception '0046: vt_save_settings moved the opening date past a movement (%)', msg;
    end if;
    perform vt_save_settings(jsonb_build_object('opening_date', to_char(v_open - 1, 'YYYY-MM-DD')));
    if exists (
      select 1 from vt_movements v
      where v.kind = 'opening' and not v.cancelled and v.occurred_on <> v_open - 1
    ) then
      raise exception '0046: vt_save_settings did not move the opening rows to the new date';
    end if;

    -- B27: a warehouse or location with stock stays active. B25: a material
    -- in use keeps its unit.
    msg := null;
    begin
      perform vt_save_warehouse(wh, 'Probe kho ' || suffix, false);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Kho còn tồn hoặc tài sản, không ngưng được' then
      raise exception '0046: vt_save_warehouse deactivated a warehouse with stock (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_location(loc, wh, 'A1', false);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Vị trí còn tồn hoặc tài sản, không ngưng được' then
      raise exception '0046: vt_save_location deactivated a location with stock (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_save_material(jsonb_build_object(
        'id', mat2, 'code', 'PRB2-' || suffix, 'name', 'Probe vật tư 2', 'grp', 'VTTH', 'unit', 'bộ',
        'active', true));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from
       'Vật tư PRB2-' || suffix || ' đã có phát sinh nên không đổi được Nhóm, ĐVT hoặc Quản lý theo Batch' then
      raise exception '0046: vt_save_material changed the unit of a material in use (%)', msg;
    end if;

    -- Batch dates, images, stamps.
    perform vt_save_batch_dates(bat, today - 5, today + 200);
    if not exists (
      select 1 from vt_batches t where t.id = bat and t.mfg_date = today - 5 and t.expiry_date = today + 200
    ) then
      raise exception '0046: vt_save_batch_dates did not save';
    end if;
    msg := null;
    begin
      perform vt_save_batch_dates(bat, today + 300, today + 200);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'NSX phải trước HSD' then
      raise exception '0046: vt_save_batch_dates accepted NSX after HSD (%)', msg;
    end if;
    n := vt_set_material_images(jsonb_build_array(
      jsonb_build_object('material_id', mat, 'path', 'materials/' || mat::text || '.jpg')));
    if n <> 1 or not exists (
      select 1 from vt_materials m where m.id = mat and m.image_path = ('materials/' || mat::text || '.jpg')
    ) then
      raise exception '0046: vt_set_material_images did not set the path';
    end if;
    msg := null;
    begin
      perform vt_set_material_images(jsonb_build_array(
        jsonb_build_object('material_id', mat, 'path', 'materials/x.jpg')));
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Đường dẫn ảnh không hợp lệ' then
      raise exception '0046: vt_set_material_images accepted another path (%)', msg;
    end if;
    if not exists (select 1 from vt_materials m where m.id = mat and m.created_by = admin_id) then
      raise exception '0046: the probe writes are not stamped with their caller';
    end if;

    raise exception using errcode = 'VTPRB', message = '0046 probe rolled back';
  exception when sqlstate 'VTPRB' then
    null;
  end;
  if auth.uid() is not null then
    raise exception '0046: the probe caller outlived its rollback';
  end if;
end $$;
