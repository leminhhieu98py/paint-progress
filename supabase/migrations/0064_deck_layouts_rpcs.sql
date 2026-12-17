-- 0064: Sàn -- many drawings (layouts) per deck, functions (spec
-- 2026-12-17-rv8-goithau-san R8-SAN-1..12, R8-RUL-1, R8-RUL-2, R8-RUL-4;
-- contract-rel5 §1.3, §1.6, §3.4-§3.6, rulings CR5-4, CR5-5, CR5-7, CR5-16,
-- CR5-20).
--
-- Everything the client writes about layouts goes through these definer
-- functions (deck_layouts and work_layouts have no client write grant):
-- layout create / update / image / reorder / impact / delete, the weights
-- of a (work, deck), the cells of ONE layout (save_layout_cells, replacing
-- the client's 3-step syncCells and its deck-wide delete trap), deck
-- duplication with its layouts, and the copies between Gói thầu drawings
-- and deck layouts in both directions.
--
-- Apply order for the 5.0.0 release:
--   0061 -> 0062 -> 0063 -> 0064 -> app 5.0.0.
-- Window (migrations applied, app 4.1.0 still deployed): the 4.1.0 app
-- keeps reading correctly; contractors' Gói thầu entry and GS Sàn progress
-- entry keep working (every 4.1.0 RPC signature stays callable, new
-- parameters have defaults). Refused with a message until the deploy:
-- admin deck drawing / cell geometry / deck area editing, deck duplication's
-- drawing copy and the admin's KPI plan windows on Sàn. GS entry in Gói thầu
-- exists only in the 5.0.0 app.
-- 0063 rewrites every cells row once (layout_id): open GS screens receive one
-- realtime cells UPDATE per cell while it runs; apply it off-shift.
--
-- 0064 needs 0063 (tables, helpers layout_denominator, layout_weight_qty,
-- layout_default_weights, deck_sync_total, cell_has_progress) and
-- gt_fmt_qty (0060), gt_code_list (0055).
--
-- ---------------------------------------------------------------------------
-- Conventions of every function here (§3.4)
-- ---------------------------------------------------------------------------
--   * plpgsql security definer, search_path pinned, one overload; caller
--     check first: «Chỉ admin được cấu hình sàn» (42501); save_layout_cells
--     also lets a GS of the deck draw on a gs_edit layout, else «Bạn không có
--     quyền vẽ ô trên bản vẽ này» (42501).
--   * Locks: the deck row FOR NO KEY UPDATE (no key changes, so field
--     users' cells / cell_states inserts, which take FOR KEY SHARE through
--     their foreign keys, are not blocked), then the layout row.
--   * Names and free text trimmed + NFC. Cell codes: a code equal byte for
--     byte to a stored code of the layout is that cell, used as stored
--     (legacy codes may carry blanks); any other code is trimmed + NFC.
--   * Quantities (cells.area_m2 is numeric(12,3)): x < 0, x > 999999999.999
--     or more than 3 decimals -> «Khối lượng không hợp lệ».
--   * Every writer ends with deck_sync_total (decks.total_area_m2 =
--     round(Σ layout denominators, 2), for legacy readers).
--   * Weights (R8-RUL-4, §3.5): rounded to 10 decimals, the residue 1 - Σ
--     added to the largest weight (ties: lowest seq), Σ = 1 exactly.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed (4.1.0) app
-- ---------------------------------------------------------------------------
--   * gt_copy_deck_zones(p_drawing, p_deck) keeps working: the new
--     p_layout defaults to null = the deck's only layout (every deck has
--     one in the window).
--   * duplicate_deck(src, new_name, new_code): same signature; copies the
--     row, layouts and cells; the client's drawing copy to the legacy path
--     is then refused by the storage policies (0063).

-- db push runs the file in one extended-protocol transaction without a transaction block, where
-- SET LOCAL and LOCK TABLE are refused or ignored; inside a DO block both hold until commit.
do $$ begin perform set_config('lock_timeout', '10s', true); end $$;

-- ---------------------------------------------------------------------------
-- 1. Internal helpers (revoked from every client role)
-- ---------------------------------------------------------------------------
-- deck_qty_invalid(p) returns boolean: the quantity check (§3.4); null in,
-- null out (callers decide what a missing quantity means).
create or replace function deck_qty_invalid(p numeric)
returns boolean
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select p < 0 or p > 999999999.999 or p <> round(p, 3);
$$;

-- deck_layout_name(p_deck, p_layout, p_name) returns text: the cleaned
-- layout name, or the refusal (empty, > 100 characters, the same name in
-- another layout of the deck, case-insensitively).
create or replace function deck_layout_name(p_deck uuid, p_layout uuid, p_name text)
returns text
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_name text := btrim(normalize(p_name, NFC));
begin
  if v_name is null or v_name = '' then
    raise exception 'Nhập tên bản vẽ';
  end if;
  if length(v_name) > 100 then
    raise exception 'Tên bản vẽ tối đa 100 ký tự';
  end if;
  if exists (select 1 from deck_layouts l
             where l.deck_id = p_deck and l.id is distinct from p_layout and lower(l.name) = lower(v_name)) then
    raise exception using message = format('Bản vẽ «%s» đã có trong sàn', v_name);
  end if;
  return v_name;
end;
$$;

-- layout_weights_settle(p_work, p_deck): the residue 1 - Σ of a (work,
-- deck) goes to its largest weight (ties: lowest seq).
create or replace function layout_weights_settle(p_work uuid, p_deck uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_sum  numeric;
  v_best uuid;
begin
  select coalesce(sum(wl.weight), 0) into v_sum
  from work_layouts wl
  where wl.work_id = p_work and wl.deck_id = p_deck;
  if v_sum = 1 then
    return;
  end if;
  select wl.layout_id into v_best
  from work_layouts wl
  join deck_layouts l on l.id = wl.layout_id
  where wl.work_id = p_work and wl.deck_id = p_deck
  order by wl.weight desc, l.seq, l.id
  limit 1;
  if v_best is not null then
    update work_layouts wl set weight = wl.weight + (1 - v_sum)
    where wl.work_id = p_work and wl.layout_id = v_best;
  end if;
end;
$$;

-- layout_weights_add(p_deck, p_layout): R8-RUL-4 "add" for every work
-- containing the deck. The new layout's share s = q_new / Σ q over all the
-- deck's layouts including it (Σ q = 0 -> 0); s_r = round(s, 10); every
-- other weight x (1 - s_r), rounded; the new weight s_r; residue.
create or replace function layout_weights_add(p_deck uuid, p_layout uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_sum  numeric;
  v_s    numeric;
  v_work uuid;
begin
  select coalesce(sum(layout_weight_qty(l.id)), 0) into v_sum from deck_layouts l where l.deck_id = p_deck;
  v_s := case when v_sum > 0 then round(layout_weight_qty(p_layout) / v_sum, 10) else 0 end;
  for v_work in select wd.work_id from work_decks wd where wd.deck_id = p_deck order by wd.work_id loop
    update work_layouts wl set weight = round(wl.weight * (1 - v_s), 10)
    where wl.work_id = v_work and wl.deck_id = p_deck and wl.layout_id <> p_layout;
    insert into work_layouts (work_id, deck_id, layout_id, weight) values (v_work, p_deck, p_layout, v_s)
    on conflict (work_id, layout_id) do update set weight = excluded.weight;
    perform layout_weights_settle(v_work, p_deck);
  end loop;
end;
$$;

-- layout_weights_after_delete(p_deck): R8-RUL-4 "delete", after the layout
-- and its weights are gone. Remaining R = Σ w; R > 0 -> w / R, rounded;
-- R = 0 -> the default quantity shares (all q = 0 -> 1/n); residue.
create or replace function layout_weights_after_delete(p_deck uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_work uuid;
  v_r    numeric;
begin
  for v_work in select wd.work_id from work_decks wd where wd.deck_id = p_deck order by wd.work_id loop
    select coalesce(sum(wl.weight), 0) into v_r
    from work_layouts wl
    where wl.work_id = v_work and wl.deck_id = p_deck;
    if v_r > 0 then
      update work_layouts wl set weight = round(wl.weight / v_r, 10)
      where wl.work_id = v_work and wl.deck_id = p_deck;
    else
      update work_layouts wl set weight = d.weight
      from layout_default_weights(p_deck) d
      where wl.work_id = v_work and wl.deck_id = p_deck and wl.layout_id = d.layout_id;
    end if;
    perform layout_weights_settle(v_work, p_deck);
  end loop;
end;
$$;

revoke all on function deck_qty_invalid(numeric) from public, anon, authenticated;
revoke all on function deck_layout_name(uuid, uuid, text) from public, anon, authenticated;
revoke all on function layout_weights_settle(uuid, uuid) from public, anon, authenticated;
revoke all on function layout_weights_add(uuid, uuid) from public, anon, authenticated;
revoke all on function layout_weights_after_delete(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Layouts (§3.4)
-- ---------------------------------------------------------------------------
-- create_deck_layout(p_deck, p_name, p_total_qty, p_qty_mode, p_gs_edit,
--   p_gs_ceiling_qty) returns uuid. Appended last (seq max + 1); every work
--   containing the deck gives it its quantity share (R8-RUL-4 add). Null
--   total / mode / gs_edit mean their defaults (0, 'area', false).
create or replace function create_deck_layout(p_deck uuid, p_name text, p_total_qty numeric default 0,
                                              p_qty_mode text default 'area', p_gs_edit boolean default false,
                                              p_gs_ceiling_qty numeric default null)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name  text;
  v_total numeric := coalesce(p_total_qty, 0);
  v_mode  text := coalesce(p_qty_mode, 'area');
  v_gs    boolean := coalesce(p_gs_edit, false);
  v_id    uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  perform 1 from decks d where d.id = p_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  v_name := deck_layout_name(p_deck, null, p_name);
  if deck_qty_invalid(v_total)
     or (p_gs_ceiling_qty is not null and (p_gs_ceiling_qty <= 0 or deck_qty_invalid(p_gs_ceiling_qty))) then
    raise exception 'Khối lượng không hợp lệ';
  end if;
  if v_mode not in ('area', 'even', 'manual') then
    raise exception 'Cách chia khối lượng không hợp lệ';
  end if;
  if v_gs and p_gs_ceiling_qty is null then
    raise exception 'Nhập khối lượng trần khi cho Giám sát tự vẽ ô';
  end if;
  insert into deck_layouts (deck_id, seq, name, total_qty, qty_mode, gs_edit, gs_ceiling_qty)
  values (p_deck, (select coalesce(max(l.seq), 0) + 1 from deck_layouts l where l.deck_id = p_deck),
          v_name, v_total, v_mode, v_gs, p_gs_ceiling_qty)
  returning id into v_id;
  perform layout_weights_add(p_deck, v_id);
  perform deck_sync_total(p_deck);
  return v_id;
end;
$$;

-- update_deck_layout(p_layout, p_name, p_gs_edit, p_gs_ceiling_qty)
--   returns void. Name, GS drawing right and ceiling (null keeps the stored
--   ceiling; refused only when GS drawing ends up on with no ceiling at
--   all). GS drawing switched off (R8-RUL-2):
--   every cell becomes manual, mode 'manual', total_qty = Σ cell quantities
--   (the denominator does not move); switched on: the cells stay, the
--   denominator becomes Σ cells. Weights are not rescaled.
create or replace function update_deck_layout(p_layout uuid, p_name text, p_gs_edit boolean,
                                              p_gs_ceiling_qty numeric)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deck    uuid;
  v_lay     deck_layouts%rowtype;
  v_name    text;
  v_gs      boolean;
  v_ceiling numeric;
  v_sum     numeric;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  select l.deck_id into v_deck from deck_layouts l where l.id = p_layout;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  perform 1 from decks d where d.id = v_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  select * into v_lay from deck_layouts l where l.id = p_layout and l.deck_id = v_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  v_name := deck_layout_name(v_deck, p_layout, p_name);
  v_gs := coalesce(p_gs_edit, v_lay.gs_edit);
  if p_gs_ceiling_qty is not null and (p_gs_ceiling_qty <= 0 or deck_qty_invalid(p_gs_ceiling_qty)) then
    raise exception 'Khối lượng không hợp lệ';
  end if;
  v_ceiling := coalesce(p_gs_ceiling_qty, v_lay.gs_ceiling_qty);
  if v_gs and v_ceiling is null then
    raise exception 'Nhập khối lượng trần khi cho Giám sát tự vẽ ô';
  end if;
  select coalesce(sum(c.area_m2), 0) into v_sum from cells c where c.layout_id = p_layout;
  if v_gs and v_ceiling < v_sum then
    raise exception using message = format('Khối lượng trần nhỏ hơn tổng khối lượng các ô hiện có (%s)',
                                           gt_fmt_qty(v_sum));
  end if;
  if v_lay.gs_edit and not v_gs then
    update cells c set qty_manual = true where c.layout_id = p_layout and not c.qty_manual;
    update deck_layouts l
    set name = v_name, gs_edit = false, gs_ceiling_qty = v_ceiling, qty_mode = 'manual', total_qty = v_sum
    where l.id = p_layout;
  else
    update deck_layouts l
    set name = v_name, gs_edit = v_gs, gs_ceiling_qty = v_ceiling
    where l.id = p_layout
      and (l.name, l.gs_edit, l.gs_ceiling_qty) is distinct from (v_name, v_gs, v_ceiling);
  end if;
  perform deck_sync_total(v_deck);
end;
$$;

-- set_deck_layout_image(p_layout, p_image_path, p_image_w, p_image_h,
--   p_drawing_name, p_drawing_page) returns text: the previous path (null if
--   none or the same), for the client to remove. The path must be the
--   layout's own '{projectId}/{deckId}/{layoutId}.png'. Cells and progress
--   are kept (R8-SAN-10).
create or replace function set_deck_layout_image(p_layout uuid, p_image_path text, p_image_w int, p_image_h int,
                                                 p_drawing_name text, p_drawing_page int)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deck    uuid;
  v_project uuid;
  v_lay     deck_layouts%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  select l.deck_id into v_deck from deck_layouts l where l.id = p_layout;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  select d.project_id into v_project from decks d where d.id = v_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  select * into v_lay from deck_layouts l where l.id = p_layout and l.deck_id = v_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  if p_image_path is distinct from format('%s/%s/%s.png', v_project, v_deck, p_layout) then
    raise exception 'Đường dẫn bản vẽ không hợp lệ';
  end if;
  if p_image_w is null or p_image_h is null or p_image_w <= 0 or p_image_h <= 0 then
    raise exception 'Kích thước bản vẽ không hợp lệ';
  end if;
  update deck_layouts l
  set image_path = p_image_path, image_w = p_image_w, image_h = p_image_h,
      drawing_name = nullif(btrim(normalize(p_drawing_name, NFC)), ''),
      drawing_page = case when p_drawing_page >= 1 then p_drawing_page end
  where l.id = p_layout;
  perform deck_sync_total(v_deck);
  return case when v_lay.image_path is distinct from p_image_path then v_lay.image_path end;
end;
$$;

-- reorder_deck_layouts(p_deck, p_ids) returns void: p_ids is the deck's
-- complete layout list in the new order; seq := position.
create or replace function reorder_deck_layouts(p_deck uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  perform 1 from decks d where d.id = p_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  if p_ids is null
     or array(select x from unnest(p_ids) x order by x)
        is distinct from array(select l.id from deck_layouts l where l.deck_id = p_deck order by l.id) then
    raise exception 'Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại';
  end if;
  update deck_layouts l set seq = u.ord
  from unnest(p_ids) with ordinality u(id, ord)
  where l.id = u.id and l.seq <> u.ord;
  perform deck_sync_total(p_deck);
end;
$$;

-- deck_layout_impact(p_layout) returns jsonb {cells, cells_with_progress,
--   work_hours, waste_hours, zones}: what deleting the layout takes with it
--   (R8-RUL-1, CR5-20). Read only: no deck_sync_total.
create or replace function deck_layout_impact(p_layout uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_cells    int;
  v_progress int;
  v_work     numeric;
  v_waste    numeric;
  v_zones    int;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  if not exists (select 1 from deck_layouts l where l.id = p_layout) then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  select count(*), count(*) filter (where cell_has_progress(c.id)) into v_cells, v_progress
  from cells c where c.layout_id = p_layout;
  select coalesce(sum(coalesce(e.work_hours, 0)), 0), coalesce(sum(coalesce(e.waste_hours, 0)), 0)
    into v_work, v_waste
  from cell_events e join cells c on c.id = e.cell_id
  where c.layout_id = p_layout;
  select count(*) into v_zones from zones z where z.layout_id = p_layout;
  return jsonb_build_object('cells', v_cells, 'cells_with_progress', v_progress, 'work_hours', v_work,
                            'waste_hours', v_waste, 'zones', v_zones);
end;
$$;

-- delete_deck_layout(p_layout, p_confirm_name) returns jsonb {…impact,
--   image_path}: deletes the layout with its cells, their progress, history
--   and logged hours (R8-RUL-1), its zones and plan windows and its
--   weights (cascades); renumbers seq 1..n; R8-RUL-4 delete rescale; the
--   image path is returned for the client to remove. With progress or
--   hours the layout's exact name (trimmed) must be typed.
create or replace function delete_deck_layout(p_layout uuid, p_confirm_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deck uuid;
  v_lay  deck_layouts%rowtype;
  v_imp  jsonb;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  select l.deck_id into v_deck from deck_layouts l where l.id = p_layout;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  perform 1 from decks d where d.id = v_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  select * into v_lay from deck_layouts l where l.id = p_layout and l.deck_id = v_deck for update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  if (select count(*) from deck_layouts l where l.deck_id = v_deck) <= 1 then
    raise exception 'Sàn phải có ít nhất một bản vẽ';
  end if;
  v_imp := deck_layout_impact(p_layout);
  if ((v_imp ->> 'cells_with_progress')::int > 0 or (v_imp ->> 'work_hours')::numeric > 0)
     and normalize(btrim(coalesce(p_confirm_name, '')), NFC) is distinct from normalize(v_lay.name, NFC) then
    raise exception 'Gõ đúng tên bản vẽ để xác nhận xoá';
  end if;
  delete from deck_layouts l where l.id = p_layout;
  update deck_layouts l set seq = r.n
  from (select x.id, row_number() over (order by x.seq, x.id) as n from deck_layouts x where x.deck_id = v_deck) r
  where l.id = r.id and l.seq <> r.n;
  perform layout_weights_after_delete(v_deck);
  perform deck_sync_total(v_deck);
  return v_imp || jsonb_build_object('image_path', v_lay.image_path);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Weights of a (work, deck) (§3.4, R8-SAN-2)
-- ---------------------------------------------------------------------------
-- save_work_layout_weights(p_work, p_deck, p_weights) returns void:
--   p_weights = [{layout_id, weight}] for every layout of the deck, each a
--   fraction 0..1, stored rounded to 10 decimals, summing to 1 within
--   0.00001 (also checked at commit by work_layouts_assert_sum).
create or replace function save_work_layout_weights(p_work uuid, p_deck uuid, p_weights jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_e   jsonb;
  v_ids uuid[] := '{}';
  v_ws  numeric[] := '{}';
  v_w   numeric;
  v_sum numeric := 0;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  perform 1 from decks d where d.id = p_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  if not exists (select 1 from work_decks wd where wd.work_id = p_work and wd.deck_id = p_deck) then
    raise exception 'Sàn không thuộc công việc này';
  end if;
  if p_weights is null or jsonb_typeof(p_weights) <> 'array' then
    raise exception 'Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại';
  end if;
  for v_e in select x from jsonb_array_elements(p_weights) x loop
    if jsonb_typeof(v_e) <> 'object' or jsonb_typeof(v_e -> 'layout_id') is distinct from 'string'
       or (v_e ->> 'layout_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại';
    end if;
    v_ids := v_ids || (v_e ->> 'layout_id')::uuid;
  end loop;
  if array(select x from unnest(v_ids) x order by x)
     is distinct from array(select l.id from deck_layouts l where l.deck_id = p_deck order by l.id) then
    raise exception 'Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại';
  end if;
  for v_e in select x from jsonb_array_elements(p_weights) x loop
    if jsonb_typeof(v_e -> 'weight') is distinct from 'number' then
      raise exception using message = 'Tỷ trọng phải từ 0% đến 100%';
    end if;
    v_w := (v_e ->> 'weight')::numeric;
    if v_w < 0 or v_w > 1 then
      raise exception using message = 'Tỷ trọng phải từ 0% đến 100%';
    end if;
    v_ws := v_ws || round(v_w, 10);
    v_sum := v_sum + round(v_w, 10);
  end loop;
  if abs(v_sum - 1) > 0.00001 then
    raise exception using message = 'Tổng tỷ trọng các bản vẽ phải bằng 100%';
  end if;
  insert into work_layouts (work_id, deck_id, layout_id, weight)
  select p_work, p_deck, u.id, u.w from unnest(v_ids, v_ws) u(id, w)
  on conflict (work_id, layout_id) do update set weight = excluded.weight
  where work_layouts.weight is distinct from excluded.weight;
  perform deck_sync_total(p_deck);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Cells of one layout (§3.6; replaces syncCells, CR5-5)
-- ---------------------------------------------------------------------------
-- save_layout_cells(p_layout, p_cells, p_inherit, p_total_qty, p_qty_mode)
--   returns jsonb {inserted, updated, deleted}. p_cells = the layout's
--   COMPLETE new cell set [{code, x, y, w, h, qty, qty_manual}], keyed by
--   code within the layout (a surviving code keeps its id, states, history
--   and zones); p_inherit = {survivorCode: [sourceCodes]} (a merge
--   survivor joins the zones of the codes it absorbed). Only this layout's
--   cells are written or deleted: the other layouts of the deck are never
--   touched (Review Focus 1). updated counts rows whose geometry, quantity
--   or manual flag actually changed. GS (gs_edit layout, a work of the deck
--   in my_works()): quantities typed (qty_manual forced), Σ ≤ ceiling, no
--   delete / reshape of a cell with progress, no layout quantity change.
create or replace function save_layout_cells(p_layout uuid, p_cells jsonb, p_inherit jsonb default '{}'::jsonb,
                                             p_total_qty numeric default null, p_qty_mode text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin   boolean := is_admin();
  v_deck    uuid;
  v_lay     deck_layouts%rowtype;
  v_n       int;
  v_e       jsonb;
  v_raw     text;
  v_stored  boolean[];
  v_codes   text[];
  v_x       numeric[] := '{}';
  v_y       numeric[] := '{}';
  v_w       numeric[] := '{}';
  v_h       numeric[] := '{}';
  v_q       numeric[] := '{}';
  v_man     boolean[] := '{}';
  v_dup     text;
  v_inherit jsonb := coalesce(p_inherit, '{}'::jsonb);
  v_key     text;
  v_val     jsonb;
  v_src     jsonb;
  v_survivor text;
  v_inh_s   text[] := '{}';
  v_inh_c   text[] := '{}';
  v_mode    text;
  v_total   numeric;
  v_manual  numeric;
  v_sum     numeric;
  v_i       int;
  v_zs      text[];
  v_zz      uuid[];
  v_ins     int;
  v_upd     int;
  v_del     int;
  r         record;
begin
  -- 1. Caller, locks.
  if not v_admin and not is_gs() then
    raise exception 'Bạn không có quyền vẽ ô trên bản vẽ này' using errcode = '42501';
  end if;
  select l.deck_id into v_deck from deck_layouts l where l.id = p_layout;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  perform 1 from decks d where d.id = v_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  select * into v_lay from deck_layouts l where l.id = p_layout and l.deck_id = v_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  if not v_admin
     and not (v_lay.gs_edit
              and exists (select 1 from work_decks wd
                          where wd.deck_id = v_lay.deck_id and wd.work_id in (select my_works()))) then
    raise exception 'Bạn không có quyền vẽ ô trên bản vẽ này' using errcode = '42501';
  end if;
  -- 2. A GS never changes the layout quantity.
  if not v_admin and (p_total_qty is not null or p_qty_mode is not null) then
    raise exception 'Chỉ admin được đổi khối lượng bản vẽ';
  end if;
  -- 3. Shape.
  if p_cells is null or jsonb_typeof(p_cells) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (cells)';
  end if;
  v_n := jsonb_array_length(p_cells);
  if v_n > 5000 then
    raise exception 'Tối đa 5000 ô một lần';
  end if;
  -- 4. Codes: byte-equal to a stored code of the layout (text equality under
  -- a deterministic collation compares bytes) -> as stored; otherwise
  -- trimmed + NFC. One pass over the payload, joined to the layout's cells
  -- through cells_layout_id_code_key.
  select coalesce(array_agg(s.id is not null order by t.ord), '{}'),
         coalesce(array_agg(case when s.id is not null then s.code
                                 else btrim(normalize(t.raw, NFC)) end order by t.ord), '{}')
    into v_stored, v_codes
  from (select e.ord, case when jsonb_typeof(e.v -> 'code') = 'string' then e.v ->> 'code' end as raw
        from jsonb_array_elements(p_cells) with ordinality e(v, ord)) t
  left join cells s on s.layout_id = p_layout and s.code = t.raw;
  for v_i in 1 .. v_n loop
    if jsonb_typeof(p_cells -> (v_i - 1)) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (cells)';
    end if;
    if not v_stored[v_i] then
      if v_codes[v_i] is null or v_codes[v_i] = '' then
        raise exception 'Mã ô không được trống';
      end if;
      if length(v_codes[v_i]) > 50 then
        raise exception 'Mã ô tối đa 50 ký tự';
      end if;
    end if;
  end loop;
  select u.c into v_dup
  from unnest(v_codes) with ordinality u(c, i)
  group by u.c
  having count(*) > 1
  order by min(u.i)
  limit 1;
  if v_dup is not null then
    raise exception using message = format('Mã ô %s bị trùng', v_dup);
  end if;
  if jsonb_typeof(v_inherit) <> 'object' then
    raise exception 'Dữ liệu không hợp lệ (inherit)';
  end if;
  for v_key, v_val in select k, v from jsonb_each(v_inherit) j(k, v) loop
    if jsonb_typeof(v_val) <> 'array' then
      raise exception 'Dữ liệu không hợp lệ (inherit)';
    end if;
    v_survivor := case when exists (select 1 from cells c where c.layout_id = p_layout and c.code = v_key)
                       then v_key else btrim(normalize(v_key, NFC)) end;
    for v_src in select x from jsonb_array_elements(v_val) x loop
      if jsonb_typeof(v_src) <> 'string' then
        raise exception 'Dữ liệu không hợp lệ (inherit)';
      end if;
      v_raw := v_src #>> '{}';
      v_inh_s := v_inh_s || v_survivor;
      v_inh_c := v_inh_c || case when exists (select 1 from cells c where c.layout_id = p_layout and c.code = v_raw)
                                 then v_raw else btrim(normalize(v_raw, NFC)) end;
    end loop;
  end loop;
  for v_i in 1 .. v_n loop
    v_e := p_cells -> (v_i - 1);
    v_x[v_i] := case when jsonb_typeof(v_e -> 'x') = 'number' then (v_e ->> 'x')::numeric end;
    v_y[v_i] := case when jsonb_typeof(v_e -> 'y') = 'number' then (v_e ->> 'y')::numeric end;
    v_w[v_i] := case when jsonb_typeof(v_e -> 'w') = 'number' then (v_e ->> 'w')::numeric end;
    v_h[v_i] := case when jsonb_typeof(v_e -> 'h') = 'number' then (v_e ->> 'h')::numeric end;
    if v_x[v_i] is null or v_y[v_i] is null or v_w[v_i] is null or v_h[v_i] is null
       or v_x[v_i] < 0 or v_x[v_i] > 1 or v_y[v_i] < 0 or v_y[v_i] > 1
       or v_w[v_i] <= 0 or v_w[v_i] > 1 or v_h[v_i] <= 0 or v_h[v_i] > 1
       or v_x[v_i] + v_w[v_i] > 1.000001 or v_y[v_i] + v_h[v_i] > 1.000001 then
      raise exception using message = format('Ô %s: vị trí không hợp lệ', v_codes[v_i]);
    end if;
    v_q[v_i] := case when jsonb_typeof(v_e -> 'qty') = 'number' then (v_e ->> 'qty')::numeric end;
    if v_q[v_i] is null or deck_qty_invalid(v_q[v_i]) then
      raise exception using message = format('Ô %s: khối lượng không hợp lệ', v_codes[v_i]);
    end if;
    -- qty_manual: the payload's flag (§3.6); a missing or non-boolean key is
    -- false (jsonb_typeof of a missing key is null, hence the coalesce); a
    -- GS write is always manual (R8-RUL-2). Never null.
    v_man[v_i] := not v_admin
                  or coalesce(case when jsonb_typeof(v_e -> 'qty_manual') = 'boolean'
                                   then (v_e -> 'qty_manual')::boolean end, false);
  end loop;
  select coalesce(sum(q), 0) into v_sum from unnest(v_q) q;
  -- 5. The admin's layout quantity.
  if v_admin then
    if p_qty_mode is not null and p_qty_mode not in ('area', 'even', 'manual') then
      raise exception 'Cách chia khối lượng không hợp lệ';
    end if;
    if p_total_qty is not null and deck_qty_invalid(p_total_qty) then
      raise exception 'Khối lượng không hợp lệ';
    end if;
    v_mode := coalesce(p_qty_mode, v_lay.qty_mode);
    v_total := coalesce(p_total_qty, v_lay.total_qty);
    if not v_lay.gs_edit and v_mode in ('area', 'even') then
      select coalesce(sum(u.q), 0) into v_manual from unnest(v_q, v_man) u(q, m) where u.m;
      if v_manual > v_total then
        raise exception using message = format('Tổng khối lượng nhập tay (%s) vượt tổng khối lượng bản vẽ (%s)',
                                               gt_fmt_qty(v_manual), gt_fmt_qty(v_total));
      end if;
    end if;
    if not v_lay.gs_edit and v_mode = 'manual' then
      if v_sum > 999999999.999 then
        raise exception 'Khối lượng không hợp lệ';
      end if;
      v_total := v_sum;
    end if;
  end if;
  -- 6. A GS cannot remove or reshape a cell with progress.
  if not v_admin then
    for r in select c.code, c.x, c.y, c.w, c.h from cells c
             where c.layout_id = p_layout and cell_has_progress(c.id) order by c.code loop
      v_i := array_position(v_codes, r.code);
      if v_i is null then
        raise exception using message = format('Ô %s đã có tiến độ, không xoá được', r.code);
      end if;
      if abs(v_x[v_i] - r.x) > 0.000001 or abs(v_y[v_i] - r.y) > 0.000001
         or abs(v_w[v_i] - r.w) > 0.000001 or abs(v_h[v_i] - r.h) > 0.000001 then
        raise exception using message = format('Ô %s đã có tiến độ, không sửa hình được', r.code);
      end if;
    end loop;
  end if;
  -- 7. The ceiling of a GS-drawn layout.
  if v_lay.gs_edit and v_sum > v_lay.gs_ceiling_qty then
    raise exception using message = format('Tổng khối lượng các ô (%s) vượt khối lượng trần (%s)',
                                           gt_fmt_qty(v_sum), gt_fmt_qty(v_lay.gs_ceiling_qty));
  end if;
  -- 8. Write. The zones of absorbed codes that go away, before the delete
  -- cascades their zone_cells.
  select coalesce(array_agg(p.s), '{}'), coalesce(array_agg(zc.zone_id), '{}') into v_zs, v_zz
  from unnest(v_inh_s, v_inh_c) p(s, src)
  join cells c on c.layout_id = p_layout and c.code = p.src
  join zone_cells zc on zc.cell_id = c.id
  where p.src <> all (v_codes);
  select count(*) into v_ins
  from unnest(v_codes) u(c)
  where not exists (select 1 from cells c where c.layout_id = p_layout and c.code = u.c);
  insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual)
  select v_lay.deck_id, p_layout, u.c, u.x, u.y, u.w, u.h, u.q, u.m
  from unnest(v_codes, v_x, v_y, v_w, v_h, v_q, v_man) u(c, x, y, w, h, q, m)
  on conflict (layout_id, code) do update
    set x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h,
        area_m2 = excluded.area_m2, qty_manual = excluded.qty_manual
    where (cells.x, cells.y, cells.w, cells.h, cells.area_m2, cells.qty_manual)
          is distinct from (excluded.x, excluded.y, excluded.w, excluded.h, excluded.area_m2, excluded.qty_manual);
  get diagnostics v_n = row_count;
  v_upd := v_n - v_ins;
  delete from cells c where c.layout_id = p_layout and c.code <> all (v_codes);
  get diagnostics v_del = row_count;
  insert into zone_cells (zone_id, cell_id)
  select z.zone_id, c.id
  from unnest(v_zs, v_zz) z(s, zone_id)
  join cells c on c.layout_id = p_layout and c.code = z.s
  where exists (select 1 from zones zn where zn.id = z.zone_id)
  on conflict do nothing;
  if v_admin then
    update deck_layouts l set total_qty = v_total, qty_mode = v_mode
    where l.id = p_layout and (l.total_qty, l.qty_mode) is distinct from (v_total, v_mode);
    if v_mode in ('area', 'even') and (select count(*) from deck_layouts l where l.deck_id = v_deck) = 1 then
      update decks d set area_source = 'prorated' where d.id = v_deck and d.area_source <> 'prorated';
    end if;
  end if;
  perform deck_sync_total(v_deck);
  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'deleted', v_del);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Copies (§3.4, R8-SAN-12, CR5-16)
-- ---------------------------------------------------------------------------
-- copy_gt_drawing_to_deck(p_deck, p_drawing, p_name) returns uuid: «Sao
--   chép từ gói thầu». A new layout named p_name (default: the drawing's
--   name) with the drawing's image size and origin (image_path null: the
--   client copies the PNG, then calls set_deck_layout_image), qty_mode
--   'manual', total = Σ zone areas, and one manual cell per zone (code,
--   geometry, quantity = zone area). No progress copied. R8-RUL-4 add.
create or replace function copy_gt_drawing_to_deck(p_deck uuid, p_drawing uuid, p_name text default null)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draw  gt_drawings%rowtype;
  v_name  text;
  v_total numeric;
  v_id    uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  perform 1 from decks d where d.id = p_deck for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;
  select * into v_draw from gt_drawings dr where dr.id = p_drawing for share;
  if not found then
    raise exception 'Không tìm thấy bản vẽ gói thầu';
  end if;
  if v_draw.image_path is null or v_draw.image_w is null or v_draw.image_h is null then
    raise exception 'Bản vẽ gói thầu chưa có ảnh';
  end if;
  if not exists (select 1 from gt_zones z where z.drawing_id = p_drawing) then
    raise exception 'Bản vẽ gói thầu chưa có zone';
  end if;
  v_name := deck_layout_name(p_deck, null, coalesce(p_name, v_draw.name));
  select coalesce(sum(z.area_m2), 0) into v_total from gt_zones z where z.drawing_id = p_drawing;
  if deck_qty_invalid(v_total) then
    raise exception 'Khối lượng không hợp lệ';
  end if;
  insert into deck_layouts (deck_id, seq, name, image_w, image_h, drawing_name, drawing_page, total_qty, qty_mode,
                            gs_edit)
  values (p_deck, (select coalesce(max(l.seq), 0) + 1 from deck_layouts l where l.deck_id = p_deck), v_name,
          v_draw.image_w, v_draw.image_h, v_draw.drawing_name, v_draw.drawing_page, v_total, 'manual', false)
  returning id into v_id;
  insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual)
  select p_deck, v_id, z.code, z.x, z.y, z.w, z.h, z.area_m2, true
  from gt_zones z
  where z.drawing_id = p_drawing
  order by z.code;
  perform layout_weights_add(p_deck, v_id);
  perform deck_sync_total(p_deck);
  return v_id;
end;
$$;

-- duplicate_deck(src, new_name, new_code) returns uuid (0029's signature).
-- WHAT IS COPIED: the deck row (same project, next seq, the given name and
-- code, the legacy area and drawing columns as 0029, image_path null),
-- every layout (name, quantity, mode, GS fields, image size and origin;
-- image_path null), every guide, every cell into its layout's copy (code,
-- geometry, quantity, manual flag). The seeded layout of the new deck
-- (decks_seed_layout) is ADOPTED as the copy of the first layout. The
-- images are copied by the client to each new layout path, then
-- set_deck_layout_image. WHAT IS NOT: works, weights, stages, states,
-- events, zones, plans (as 0029).
create or replace function duplicate_deck(src uuid, new_name text, new_code text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s      decks%rowtype;
  new_id uuid;
  v_seed uuid;
  v_map  uuid;
  v_first boolean := true;
  r      deck_layouts%rowtype;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được cấu hình sàn' using errcode = '42501';
  end if;
  select * into s from decks d where d.id = src for no key update;
  if not found then
    raise exception 'Không tìm thấy sàn';
  end if;

  insert into decks (
    project_id, seq, name, code, total_area_m2, area_source, image_w, image_h, drawing_name, drawing_page
  )
  values (
    s.project_id,
    (select coalesce(max(d.seq), 0) + 1 from decks d where d.project_id = s.project_id),
    new_name, new_code, s.total_area_m2, s.area_source, s.image_w, s.image_h, s.drawing_name, s.drawing_page
  )
  returning id into new_id;
  select l.id into v_seed from deck_layouts l where l.deck_id = new_id;

  for r in select * from deck_layouts l where l.deck_id = src order by l.seq, l.id loop
    if v_first then
      update deck_layouts l
      set name = r.name, total_qty = r.total_qty, qty_mode = r.qty_mode, gs_edit = r.gs_edit,
          gs_ceiling_qty = r.gs_ceiling_qty, image_path = null, image_w = r.image_w, image_h = r.image_h,
          drawing_name = r.drawing_name, drawing_page = r.drawing_page
      where l.id = v_seed;
      v_map := v_seed;
      v_first := false;
    else
      insert into deck_layouts (deck_id, seq, name, image_w, image_h, drawing_name, drawing_page, total_qty,
                                qty_mode, gs_edit, gs_ceiling_qty)
      values (new_id, r.seq, r.name, r.image_w, r.image_h, r.drawing_name, r.drawing_page, r.total_qty,
              r.qty_mode, r.gs_edit, r.gs_ceiling_qty)
      returning id into v_map;
    end if;
    insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual)
    select new_id, v_map, c.code, c.x, c.y, c.w, c.h, c.area_m2, c.qty_manual
    from cells c
    where c.layout_id = r.id;
  end loop;

  insert into deck_guides (deck_id, axis, pos, offset_mm, label)
  select new_id, g.axis, g.pos, g.offset_mm, g.label from deck_guides g where g.deck_id = src;

  perform deck_sync_total(new_id);
  return new_id;
end;
$$;

-- gt_copy_deck_zones(p_drawing, p_deck, p_layout default null) returns int
-- (zones made). 0055's body, per layout (CR5-16): p_layout null = the
-- deck's only layout (the 4.1.0 two-argument call), refused when the deck
-- has several; the image, size, origin and the cells come from the layout.
-- After the client copied the layout's PNG to '<packageId>/<drawingId>.png'
-- (storage copy), the drawing takes the layout's image size and origin and
-- one unassigned zone per cell of the layout (code, geometry, area to 2
-- decimals, not manual). Every cell code must make a zone code -- trimmed,
-- not blank, at most 30 characters, unique case-insensitively -- or the
-- copy is refused listing them (review M-3).
drop function gt_copy_deck_zones(uuid, uuid);
create function gt_copy_deck_zones(p_drawing uuid, p_deck uuid, p_layout uuid default null)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draw   gt_drawings%rowtype;
  v_deck   decks%rowtype;
  v_lay    deck_layouts%rowtype;
  v_layout uuid := p_layout;
  v_ids    uuid[];
  v_n      int;
  v_codes  text[];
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
  if v_layout is null then
    select array_agg(l.id) into v_ids from deck_layouts l where l.deck_id = p_deck;
    if cardinality(v_ids) is distinct from 1 then
      raise exception 'Sàn có nhiều bản vẽ, chọn bản vẽ cần sao chép';
    end if;
    v_layout := v_ids[1];
  end if;
  select * into v_lay from deck_layouts l where l.id = v_layout and l.deck_id = p_deck;
  if not found then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  if v_lay.image_path is null or v_lay.image_w is null or v_lay.image_h is null then
    raise exception 'Sàn chưa có bản vẽ';
  end if;
  select array_agg(case when b.k = '' then '(trống)' else b.k end order by lower(b.k), b.k collate "C")
    into v_codes
  from (
    select a.k, count(*) over (partition by lower(a.k)) as dup
    from (select btrim(normalize(c.code, NFC)) as k from cells c where c.layout_id = v_lay.id) a
  ) b
  where b.k = '' or length(b.k) > 30 or b.dup > 1;
  if v_codes is not null then
    raise exception using message = 'Mã ô không dùng được làm mã zone: ' || gt_code_list(v_codes);
  end if;
  update gt_drawings dr
  set image_path = v_draw.package_id::text || '/' || v_draw.id::text || '.png',
      image_w = v_lay.image_w, image_h = v_lay.image_h, drawing_name = v_lay.drawing_name,
      drawing_page = case when v_lay.drawing_page >= 1 then v_lay.drawing_page end,
      source_deck_id = v_deck.id
  where dr.id = p_drawing;
  insert into gt_zones (package_id, drawing_id, code, x, y, w, h, area_m2, area_manual)
  select v_draw.package_id, p_drawing, btrim(normalize(c.code, NFC)), c.x, c.y, c.w, c.h, round(c.area_m2, 2), false
  from cells c
  where c.layout_id = v_lay.id
  order by c.code;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants and comments
-- ---------------------------------------------------------------------------
revoke all on function create_deck_layout(uuid, text, numeric, text, boolean, numeric) from public, anon;
revoke all on function update_deck_layout(uuid, text, boolean, numeric) from public, anon;
revoke all on function set_deck_layout_image(uuid, text, int, int, text, int) from public, anon;
revoke all on function reorder_deck_layouts(uuid, uuid[]) from public, anon;
revoke all on function deck_layout_impact(uuid) from public, anon;
revoke all on function delete_deck_layout(uuid, text) from public, anon;
revoke all on function save_work_layout_weights(uuid, uuid, jsonb) from public, anon;
revoke all on function save_layout_cells(uuid, jsonb, jsonb, numeric, text) from public, anon;
revoke all on function copy_gt_drawing_to_deck(uuid, uuid, text) from public, anon;
revoke all on function duplicate_deck(uuid, text, text) from public, anon;
revoke all on function gt_copy_deck_zones(uuid, uuid, uuid) from public, anon;
grant execute on function create_deck_layout(uuid, text, numeric, text, boolean, numeric) to authenticated;
grant execute on function update_deck_layout(uuid, text, boolean, numeric) to authenticated;
grant execute on function set_deck_layout_image(uuid, text, int, int, text, int) to authenticated;
grant execute on function reorder_deck_layouts(uuid, uuid[]) to authenticated;
grant execute on function deck_layout_impact(uuid) to authenticated;
grant execute on function delete_deck_layout(uuid, text) to authenticated;
grant execute on function save_work_layout_weights(uuid, uuid, jsonb) to authenticated;
grant execute on function save_layout_cells(uuid, jsonb, jsonb, numeric, text) to authenticated;
grant execute on function copy_gt_drawing_to_deck(uuid, uuid, text) to authenticated;
grant execute on function duplicate_deck(uuid, text, text) to authenticated;
grant execute on function gt_copy_deck_zones(uuid, uuid, uuid) to authenticated;

comment on function duplicate_deck(uuid, text, text) is
  'Admin-only copy of a deck: row, layouts, guides and cells (the seeded layout adopted as the first). Works, weights, stages, states, events, zones and plans are not copied; the layout images are copied by the client.';
comment on function gt_copy_deck_zones(uuid, uuid, uuid) is
  'Admin-only: one unassigned zone per cell of a deck layout on an empty Gói thầu drawing. p_layout null = the deck''s only layout.';
comment on function save_layout_cells(uuid, jsonb, jsonb, numeric, text) is
  'The complete cell set of ONE layout, keyed by code; other layouts are never touched. Admin, or a GS of the deck on a gs_edit layout.';

-- ---------------------------------------------------------------------------
-- 7. Prove it
-- ---------------------------------------------------------------------------
-- Shape, then behaviour on probe rows rolled back (SLPRB). Probe accounts:
-- 1 admin / 2 gs (member of the probe project P, all works) / 3 gs2
-- (member of another project only) / 4 gs3 (member of P, no work). Fixture rows are written as the
-- migration role with the admin's claims; every function call runs as
-- `authenticated` with its caller's claims, as the app calls it; checks
-- read as the migration role. P has one work W and decks D1 (100), D2 (30,
-- stages S1, S2) and D3 (50), all in W.
do $$
declare
  n        int;
  f        text;
  g        text;
  st       text;
  msg      text;
  i        int;
  who      int;
  res      jsonb;
  me       name := current_user;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  today    date := gt_today();
  no_cfg   text := 'Chỉ admin được cấu hình sàn';
  no_draw  text := 'Bạn không có quyền vẽ ô trên bản vẽ này';
  roles    text[] := array['admin', 'gs', 'gs', 'gs'];
  ids      uuid[] := '{}';
  uid      uuid;
  admin_id uuid;
  gs_id    uuid;
  prj      uuid;
  prj2     uuid;
  wk       uuid;
  d1       uuid;
  d2       uuid;
  d3       uuid;
  dc       uuid;
  l1       uuid;
  l2       uuid;
  l3       uuid;
  la       uuid;
  lb       uuid;
  lg       uuid;
  lc       uuid;
  l3d      uuid;
  s1       uuid;
  s2       uuid;
  za       uuid;
  zb       uuid;
  c1       uuid;
  k        uuid;
  gd       uuid;
  snap_b   text[];
  calls    text[];
  rpcs     text[] := array[
    'public.create_deck_layout(uuid, text, numeric, text, boolean, numeric)',
    'public.update_deck_layout(uuid, text, boolean, numeric)',
    'public.set_deck_layout_image(uuid, text, integer, integer, text, integer)',
    'public.reorder_deck_layouts(uuid, uuid[])', 'public.deck_layout_impact(uuid)',
    'public.delete_deck_layout(uuid, text)', 'public.save_work_layout_weights(uuid, uuid, jsonb)',
    'public.save_layout_cells(uuid, jsonb, jsonb, numeric, text)',
    'public.copy_gt_drawing_to_deck(uuid, uuid, text)', 'public.duplicate_deck(uuid, text, text)',
    'public.gt_copy_deck_zones(uuid, uuid, uuid)'];
begin
  -- Shape: the eleven functions pinned security definers, one overload
  -- each, authenticated yes, anon no; the old two-argument
  -- gt_copy_deck_zones gone; the defaults the 4.1.0 client relies on.
  foreach f in array rpcs loop
    select count(*) into n from pg_proc
    where oid = to_regprocedure(f) and prosecdef and proconfig @> array['search_path=public, pg_temp'];
    if n <> 1 then
      raise exception '0064: % is not a pinned security definer function', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0064: % has the wrong grants', f;
    end if;
    if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
          and proname = (select proname from pg_proc where oid = to_regprocedure(f))) <> 1 then
      raise exception '0064: % has more than one overload', f;
    end if;
  end loop;
  if to_regprocedure('public.gt_copy_deck_zones(uuid, uuid)') is not null
     or not exists (select 1 from pg_proc where oid = 'public.gt_copy_deck_zones(uuid, uuid, uuid)'::regprocedure
                    and pronargs = 3 and pronargdefaults = 1)
     or not exists (select 1 from pg_proc where oid = 'public.save_layout_cells(uuid, jsonb, jsonb, numeric, text)'::regprocedure
                    and pronargdefaults = 3)
     or not exists (select 1 from pg_proc
                    where oid = 'public.create_deck_layout(uuid, text, numeric, text, boolean, numeric)'::regprocedure
                      and pronargdefaults = 4) then
    raise exception '0064: a signature or its defaults are not as the contract says';
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname in ('deck_qty_invalid', 'deck_layout_name', 'layout_weights_settle', 'layout_weights_add',
                    'layout_weights_after_delete')
    and not prosecdef and proconfig @> array['search_path=public, pg_temp']
    and not has_function_privilege('authenticated', oid, 'execute')
    and not has_function_privilege('anon', oid, 'execute');
  if n <> 5 then
    raise exception '0064: % of the 5 helpers are pinned invokers revoked from every client role', n;
  end if;

  begin
    for i in 1 .. 4 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0064_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0064_probe_' || i || '_' || suffix, '0064 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;
    admin_id := ids[1];
    gs_id := ids[2];

    -- The fixture, as the admin.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    insert into projects (name, code) values ('0064 probe', '__0064_probe_' || suffix) returning id into prj;
    insert into projects (name, code) values ('0064 probe 2', '__0064_probe2_' || suffix) returning id into prj2;
    insert into project_members (project_id, user_id) values (prj, gs_id), (prj2, ids[3]);
    -- gs3: a member of P without any work (all_works off, no work_members).
    insert into project_members (project_id, user_id, all_works) values (prj, ids[4], false);
    insert into works (project_id, seq, name, kind, weight, counts)
    values (prj, 1, 'W', 'bays', 1, true) returning id into wk;
    insert into decks (project_id, seq, name, code, total_area_m2) values (prj, 1, 'D1', '__0064_D1', 100)
    returning id into d1;
    insert into decks (project_id, seq, name, code, total_area_m2) values (prj, 2, 'D2', '__0064_D2', 30)
    returning id into d2;
    insert into decks (project_id, seq, name, code, total_area_m2) values (prj, 3, 'D3', '__0064_D3', 50)
    returning id into d3;
    insert into work_decks (work_id, deck_id, weight) values (wk, d1, 0.4), (wk, d2, 0.3), (wk, d3, 0.3);
    select l.id into l1 from deck_layouts l where l.deck_id = d1;
    select l.id into la from deck_layouts l where l.deck_id = d2;
    select l.id into l3d from deck_layouts l where l.deck_id = d3;
    insert into deck_stages (work_id, deck_id, seq, name, color, weight)
    values (wk, d2, 1, 'S1', '#fadb14', 0.5) returning id into s1;
    insert into deck_stages (work_id, deck_id, seq, name, color, weight)
    values (wk, d2, 2, 'S2', '#ff4d4f', 0.5) returning id into s2;

    -- Review Focus 5 / R8-RUL-4: the worked example, exact.
    perform set_config('role', 'authenticated', true);
    l2 := create_deck_layout(d1, 'L2', 100);
    l3 := create_deck_layout(d1, 'L3', 100);
    perform set_config('role', me::text, true);
    select string_agg(wl.weight::text, ' ' order by l.seq) into f
    from work_layouts wl join deck_layouts l on l.id = wl.layout_id where wl.work_id = wk and wl.deck_id = d1;
    if f is distinct from '0.3333333333 0.3333333334 0.3333333333'
       or (select total_area_m2 from decks where id = d1) <> 300 then
      raise exception '0064: three equal layouts weigh % (expected 0.3333333333 0.3333333334 0.3333333333), deck total %',
        f, (select total_area_m2 from decks where id = d1);
    end if;
    perform set_config('role', 'authenticated', true);
    res := delete_deck_layout(l2, null);
    perform set_config('role', me::text, true);
    select string_agg(wl.weight::text, ' ' order by l.seq) || ' / ' || string_agg(l.seq::text, ' ' order by l.seq)
      into f
    from work_layouts wl join deck_layouts l on l.id = wl.layout_id where wl.work_id = wk and wl.deck_id = d1;
    if f is distinct from '0.5000000000 0.5000000000 / 1 2' or (select total_area_m2 from decks where id = d1) <> 200
       or res is distinct from '{"cells": 0, "zones": 0, "image_path": null, "work_hours": 0, "waste_hours": 0, "cells_with_progress": 0}'::jsonb then
      raise exception '0064: after deleting L2 the weights / seqs are % (expected 0.5000000000 0.5000000000 / 1 2), result %',
        f, res;
    end if;

    -- Review Focus 1: deck D2 with layouts A (A1, A2, A3; A2 at S1; A3 in
    -- zone ZA) and B (B1, B2; B1 at S1 and in zone ZB). Saving A with A1
    -- enlarged over A3's place and A3 merged into A1 leaves B identical.
    perform set_config('role', 'authenticated', true);
    lb := create_deck_layout(d2, 'B', 0);
    perform save_layout_cells(la, '[{"code": "A1", "x": 0, "y": 0, "w": 0.3, "h": 0.5, "qty": 10},
                                    {"code": "A2", "x": 0.3, "y": 0, "w": 0.3, "h": 0.5, "qty": 10},
                                    {"code": "A3", "x": 0, "y": 0.5, "w": 0.3, "h": 0.5, "qty": 10}]'::jsonb);
    perform save_layout_cells(lb, '[{"code": "B1", "x": 0, "y": 0, "w": 0.5, "h": 1, "qty": 5},
                                    {"code": "B2", "x": 0.5, "y": 0, "w": 0.5, "h": 1, "qty": 5}]'::jsonb);
    perform set_config('role', me::text, true);
    insert into cell_states (cell_id, work_id, deck_id, stage_id)
    select c.id, wk, d2, s1 from cells c where c.layout_id in (la, lb) and c.code in ('A2', 'B1');
    insert into zones (deck_id, layout_id, seq, name, stage_id) values (d2, la, 1, 'ZA', s1) returning id into za;
    insert into zones (deck_id, layout_id, seq, name, stage_id) values (d2, lb, 2, 'ZB', s1) returning id into zb;
    insert into zone_cells (zone_id, cell_id)
    select za, c.id from cells c where c.layout_id = la and c.code = 'A3'
    union all
    select zb, c.id from cells c where c.layout_id = lb and c.code = 'B1';
    snap_b := array[
      (select string_agg(concat_ws(':', c.id, c.code, c.x, c.y, c.w, c.h, c.area_m2, c.qty_manual), ',' order by c.code)
         from cells c where c.layout_id = lb),
      (select string_agg(cs::text, ',' order by cs.cell_id, cs.work_id)
         from cell_states cs join cells c on c.id = cs.cell_id where c.layout_id = lb),
      (select string_agg(e.id::text, ',' order by e.id) from cell_events e join cells c on c.id = e.cell_id
        where c.layout_id = lb),
      (select string_agg(zc.zone_id || '/' || zc.cell_id, ',' order by zc.zone_id, zc.cell_id)
         from zone_cells zc join cells c on c.id = zc.cell_id where c.layout_id = lb)];
    if array_position(snap_b, null) is not null then
      raise exception '0064: the Review Focus 1 fixture is incomplete: %', snap_b;
    end if;
    perform set_config('role', 'authenticated', true);
    res := save_layout_cells(la, '[{"code": "A1", "x": 0, "y": 0, "w": 0.3, "h": 1, "qty": 20},
                                   {"code": "A2", "x": 0.3, "y": 0, "w": 0.3, "h": 0.5, "qty": 10}]'::jsonb,
                             '{"A1": ["A3"]}'::jsonb);
    perform set_config('role', me::text, true);
    if snap_b is distinct from array[
         (select string_agg(concat_ws(':', c.id, c.code, c.x, c.y, c.w, c.h, c.area_m2, c.qty_manual), ',' order by c.code)
            from cells c where c.layout_id = lb),
         (select string_agg(cs::text, ',' order by cs.cell_id, cs.work_id)
            from cell_states cs join cells c on c.id = cs.cell_id where c.layout_id = lb),
         (select string_agg(e.id::text, ',' order by e.id) from cell_events e join cells c on c.id = e.cell_id
           where c.layout_id = lb),
         (select string_agg(zc.zone_id || '/' || zc.cell_id, ',' order by zc.zone_id, zc.cell_id)
            from zone_cells zc join cells c on c.id = zc.cell_id where c.layout_id = lb)] then
      raise exception '0064: saving layout A changed layout B';
    end if;
    if res is distinct from '{"inserted": 0, "updated": 1, "deleted": 1}'::jsonb
       or exists (select 1 from cells c where c.layout_id = la and c.code = 'A3')
       or not exists (select 1 from zone_cells zc join cells c on c.id = zc.cell_id
                      where zc.zone_id = za and c.layout_id = la and c.code = 'A1')
       or (select cs.stage_id from cell_states cs join cells c on c.id = cs.cell_id
            where c.layout_id = la and c.code = 'A2') is distinct from s1 then
      raise exception '0064: the merge save of layout A returned % or did not move A3''s zone to A1', res;
    end if;

    -- Review Focus 3: the 4.1.0 GS progress write (setCellState's upsert),
    -- as a GS, on a cell without a state (insert) and one with (update).
    select c.id into c1 from cells c where c.layout_id = la and c.code = 'A1';
    perform set_config('request.jwt.claims', json_build_object('sub', gs_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', gs_id::text, true),
            set_config('role', 'authenticated', true);
    insert into cell_states (cell_id, work_id, deck_id, stage_id, note, lead_name, painter_name, work_hours,
                             waste_hours, waste_reason, waste_order)
    select c.id, wk, d2, case when c.code = 'A1' then s1 else s2 end, '', '', '', null, null, '', ''
    from cells c where c.layout_id = la and c.code in ('A1', 'A2')
    on conflict (cell_id, work_id) do update
      set cell_id = excluded.cell_id, work_id = excluded.work_id, deck_id = excluded.deck_id,
          stage_id = excluded.stage_id, note = excluded.note, lead_name = excluded.lead_name,
          painter_name = excluded.painter_name, work_hours = excluded.work_hours,
          waste_hours = excluded.waste_hours, waste_reason = excluded.waste_reason,
          waste_order = excluded.waste_order;
    get diagnostics n = row_count;
    perform set_config('role', me::text, true);
    if n <> 2
       or (select string_agg(c.code || '=' || ds.name, ',' order by c.code)
             from cell_states cs join cells c on c.id = cs.cell_id join deck_stages ds on ds.id = cs.stage_id
            where c.layout_id = la) is distinct from 'A1=S1,A2=S2'
       or (select count(*) from cell_events e where e.cell_id = c1 and e.by = gs_id) <> 1 then
      raise exception '0064: the 4.1.0 GS progress upsert did not write both states and their events';
    end if;

    -- A GS-drawn layout G on D2: ceiling 50; the GS draws G1, G2; G1 gets
    -- progress; then G3 (its manual flag forced).
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true),
            set_config('role', 'authenticated', true);
    lg := create_deck_layout(d2, 'G', 0, 'area', true, 50);
    perform set_config('request.jwt.claims', json_build_object('sub', gs_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', gs_id::text, true);
    perform save_layout_cells(lg, '[{"code": "G1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 20},
                                    {"code": "G2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.5, "qty": 20}]'::jsonb);
    insert into cell_states (cell_id, work_id, deck_id, stage_id)
    select c.id, wk, d2, s1 from cells c where c.layout_id = lg and c.code = 'G1';
    res := save_layout_cells(lg, '[{"code": "G1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 20},
                                   {"code": "G2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.5, "qty": 20},
                                   {"code": " G3 ", "x": 0, "y": 0.5, "w": 0.5, "h": 0.5, "qty": 5,
                                    "qty_manual": false}]'::jsonb);
    perform set_config('role', me::text, true);
    if res is distinct from '{"inserted": 1, "updated": 0, "deleted": 0}'::jsonb
       or (select string_agg(c.code || ':' || c.area_m2 || ':' || c.qty_manual::text, ',' order by c.code)
             from cells c where c.layout_id = lg) is distinct from 'G1:20.000:true,G2:20.000:true,G3:5.000:true'
       or (select string_agg(wl.weight::text, ' ' order by l.seq) from work_layouts wl
             join deck_layouts l on l.id = wl.layout_id where wl.work_id = wk and wl.deck_id = d2)
          is distinct from '0.3750000000 0.0000000000 0.6250000000'
       or (select total_area_m2 from decks where id = d2) <> 75 then
      raise exception '0064: the GS-drawn layout saved % / weights / deck total wrong', res;
    end if;

    -- D3: one layout with a drawing and two 4.1.0-style cells; a Gói thầu
    -- package K with an empty drawing GD. As the admin again.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    update deck_layouts set image_path = prj || '/' || d3 || '.png', image_w = 200, image_h = 100,
                            drawing_name = 'd3.pdf', drawing_page = 2
    where id = l3d;
    insert into cells (deck_id, code, x, y, w, h, area_m2)
    values (d3, 'R1C1', 0, 0, 0.5, 1, 30), (d3, 'R1C2', 0.5, 0, 0.5, 1, 20);
    insert into gt_contractors (name) values ('0064 probe C ' || suffix) returning id into uid;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, uid, '__0064_K_' || suffix, '0064 probe K', today, today + 30) returning id into k;
    insert into gt_drawings (package_id, seq, name) values (k, 1, 'GD') returning id into gd;

    -- Refusals: {caller, statement, sqlstate, message}. Each runs as
    -- `authenticated` with the caller's claims and changes nothing.
    calls := array[
      -- Callers.
      '2', format('select create_deck_layout(%L, %L)', d2, 'X'), '42501', no_cfg,
      '2', format('select delete_deck_layout(%L, %L)', lb, 'B'), '42501', no_cfg,
      '2', format('select duplicate_deck(%L, %L, %L)', d2, 'Copy', '__0064_C'), '42501', no_cfg,
      '2', format('select save_layout_cells(%L, %L::jsonb)', la, '[]'), '42501', no_draw,
      '3', format('select save_layout_cells(%L, %L::jsonb)', lg, '[]'), '42501', no_draw,
      '4', format('select save_layout_cells(%L, %L::jsonb)', lg, '[]'), '42501', no_draw,
      '2', format('select gt_copy_deck_zones(%L, %L)', gd, d3), '42501', 'Chỉ admin được cấu hình gói thầu',
      -- GS on its layout: no layout quantity, no delete / reshape of a cell
      -- with progress, the ceiling.
      '2', format('select save_layout_cells(%L, %L::jsonb, %L::jsonb, 10)', lg, '[]', '{}'), 'P0001',
      'Chỉ admin được đổi khối lượng bản vẽ',
      '2', format('select save_layout_cells(%L, %L::jsonb)', lg,
                  '[{"code": "G2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.5, "qty": 20}]'), 'P0001',
      'Ô G1 đã có tiến độ, không xoá được',
      '2', format('select save_layout_cells(%L, %L::jsonb)', lg,
                  '[{"code": "G1", "x": 0, "y": 0, "w": 0.4, "h": 0.5, "qty": 20}]'), 'P0001',
      'Ô G1 đã có tiến độ, không sửa hình được',
      '2', format('select save_layout_cells(%L, %L::jsonb)', lg,
                  '[{"code": "G1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 20},
                    {"code": "G2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.5, "qty": 40}]'), 'P0001',
      'Tổng khối lượng các ô (60) vượt khối lượng trần (50)',
      -- Cell payloads.
      '1', format('select save_layout_cells(%L, %L::jsonb)', la, '{}'), 'P0001', 'Dữ liệu không hợp lệ (cells)',
      '1', format('select save_layout_cells(%L, %L::jsonb)', la,
                  '[{"code": "A1", "x": 0, "y": 0, "w": 0.3, "h": 1, "qty": 0.0001}]'), 'P0001',
      'Ô A1: khối lượng không hợp lệ',
      '1', format('select save_layout_cells(%L, %L::jsonb)', la,
                  '[{"code": "A1", "x": 0, "y": 0, "w": 0.3, "h": 1, "qty": 1},
                    {"code": " A1", "x": 0.5, "y": 0, "w": 0.3, "h": 1, "qty": 1}]'), 'P0001', 'Mã ô A1 bị trùng',
      '1', format('select save_layout_cells(%L, %L::jsonb)', la,
                  '[{"code": "  ", "x": 0, "y": 0, "w": 0.3, "h": 1, "qty": 1}]'), 'P0001', 'Mã ô không được trống',
      '1', format('select save_layout_cells(%L, %L::jsonb)', la,
                  '[{"code": "Z", "x": 0.9, "y": 0, "w": 0.2, "h": 1, "qty": 1}]'), 'P0001', 'Ô Z: vị trí không hợp lệ',
      '1', format('select save_layout_cells(%L, %L::jsonb)', la,
                  '[{"code": "A1", "x": 0, "y": 0, "w": 0.3, "h": 1, "qty": 100, "qty_manual": true}]'), 'P0001',
      'Tổng khối lượng nhập tay (100) vượt tổng khối lượng bản vẽ (30)',
      '1', format('select save_layout_cells(%L, %L::jsonb, %L::jsonb, null, %L)', la, '[]', '{}', 'x'), 'P0001',
      'Cách chia khối lượng không hợp lệ',
      -- Layout fields.
      '1', format('select create_deck_layout(%L, %L, 1000000000)', d2, 'X'), 'P0001', 'Khối lượng không hợp lệ',
      '1', format('select create_deck_layout(%L, %L)', d2, ' b '), 'P0001', 'Bản vẽ «b» đã có trong sàn',
      '1', format('select create_deck_layout(%L, %L)', d2, '  '), 'P0001', 'Nhập tên bản vẽ',
      '1', format('select create_deck_layout(%L, %L)', d2, repeat('x', 101)), 'P0001', 'Tên bản vẽ tối đa 100 ký tự',
      '1', format('select create_deck_layout(%L, %L, 0, %L)', d2, 'X', 'x'), 'P0001',
      'Cách chia khối lượng không hợp lệ',
      '1', format('select create_deck_layout(%L, %L, 0, %L, true)', d2, 'X', 'area'), 'P0001',
      'Nhập khối lượng trần khi cho Giám sát tự vẽ ô',
      '1', format('select create_deck_layout(%L, %L)', gen_random_uuid(), 'X'), 'P0001', 'Không tìm thấy sàn',
      '1', format('select update_deck_layout(%L, %L, true, 30)', lg, 'G'), 'P0001',
      'Khối lượng trần nhỏ hơn tổng khối lượng các ô hiện có (45)',
      '1', format('select update_deck_layout(%L, %L, true, 50)', gen_random_uuid(), 'G'), 'P0001',
      'Không tìm thấy bản vẽ của sàn',
      '1', format('select set_deck_layout_image(%L, %L, 10, 10, null, null)', la, prj || '/' || d2 || '.png'),
      'P0001', 'Đường dẫn bản vẽ không hợp lệ',
      '1', format('select set_deck_layout_image(%L, %L, 0, 10, null, null)', la, prj || '/' || d2 || '/' || la || '.png'),
      'P0001', 'Kích thước bản vẽ không hợp lệ',
      '1', format('select reorder_deck_layouts(%L, %L::uuid[])', d2, array[la, lb]), 'P0001',
      'Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại',
      -- Deletes.
      '1', format('select delete_deck_layout(%L, %L)', la, 'Bản vẽ'), 'P0001', 'Gõ đúng tên bản vẽ để xác nhận xoá',
      '1', format('select delete_deck_layout(%L, null)', l3d), 'P0001', 'Sàn phải có ít nhất một bản vẽ',
      -- Weights.
      '1', format('select save_work_layout_weights(%L, %L, %L::jsonb)', wk, d2,
                  jsonb_build_array(jsonb_build_object('layout_id', la, 'weight', 0.5),
                                    jsonb_build_object('layout_id', lb, 'weight', 0.4),
                                    jsonb_build_object('layout_id', lg, 'weight', 0))),
      'P0001', 'Tổng tỷ trọng các bản vẽ phải bằng 100%',
      '1', format('select save_work_layout_weights(%L, %L, %L::jsonb)', wk, d2,
                  jsonb_build_array(jsonb_build_object('layout_id', la, 'weight', 1))),
      'P0001', 'Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại',
      '1', format('select save_work_layout_weights(%L, %L, %L::jsonb)', wk, d2,
                  jsonb_build_array(jsonb_build_object('layout_id', la, 'weight', 1.5),
                                    jsonb_build_object('layout_id', lb, 'weight', 0),
                                    jsonb_build_object('layout_id', lg, 'weight', 0))),
      'P0001', 'Tỷ trọng phải từ 0% đến 100%',
      '1', format('select save_work_layout_weights(%L, %L, %L::jsonb)', gen_random_uuid(), d2, '[]'), 'P0001',
      'Sàn không thuộc công việc này',
      -- Copies.
      '1', format('select gt_copy_deck_zones(p_drawing => %L, p_deck => %L)', gd, d2), 'P0001',
      'Sàn có nhiều bản vẽ, chọn bản vẽ cần sao chép',
      '1', format('select gt_copy_deck_zones(%L, %L, %L)', gd, d2, l1), 'P0001', 'Không tìm thấy bản vẽ của sàn',
      '1', format('select copy_gt_drawing_to_deck(%L, %L)', d3, gd), 'P0001', 'Bản vẽ gói thầu chưa có ảnh',
      '1', format('select copy_gt_drawing_to_deck(%L, %L)', d3, gen_random_uuid()), 'P0001',
      'Không tìm thấy bản vẽ gói thầu',
      '1', format('select duplicate_deck(%L, %L, %L)', gen_random_uuid(), 'Copy', '__0064_C'), 'P0001',
      'Không tìm thấy sàn'];
    for i in 1 .. cardinality(calls) by 4 loop
      who := calls[i]::int;
      perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[who]::text, true),
              set_config('role', 'authenticated', true);
      st := null;
      msg := null;
      begin
        execute calls[i + 1];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      perform set_config('role', me::text, true);
      if st is distinct from calls[i + 2] or msg is distinct from calls[i + 3] then
        raise exception '0064: caller % ran % and got % % (expected % %)',
          who, calls[i + 1], st, msg, calls[i + 2], calls[i + 3];
      end if;
    end loop;

    -- The successful admin paths, as the admin.
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true),
            set_config('role', 'authenticated', true);
    -- The 4.1.0 two-argument gt_copy_deck_zones on a one-layout deck.
    n := gt_copy_deck_zones(p_drawing => gd, p_deck => d3);
    -- Gói thầu drawing -> new layout of D3 (manual cells = zones).
    lc := copy_gt_drawing_to_deck(d3, gd);
    -- Renaming G without resending the ceiling keeps it.
    perform update_deck_layout(lg, 'Gx', true, null);
    perform set_config('role', me::text, true);
    if not exists (select 1 from deck_layouts l where l.id = lg and l.name = 'Gx' and l.gs_edit
                   and l.gs_ceiling_qty = 50) then
      raise exception '0064: renaming a GS layout without its ceiling did not keep the ceiling';
    end if;
    perform set_config('role', 'authenticated', true);
    -- GS drawing off on G: cells manual, mode manual, total = Σ cells.
    perform update_deck_layout(lg, ' G ', false, null);
    res := deck_layout_impact(lg);
    g := (delete_deck_layout(lg, ' G ') - 'image_path')::text;
    perform save_work_layout_weights(wk, d2, jsonb_build_array(jsonb_build_object('layout_id', la, 'weight', 0.6),
                                                              jsonb_build_object('layout_id', lb, 'weight', 0.4)));
    perform reorder_deck_layouts(d2, array[lb, la]);
    f := set_deck_layout_image(la, prj || '/' || d2 || '/' || la || '.png', 100, 50, ' plan.pdf ', 0);
    dc := duplicate_deck(d2, 'D2 copy', '__0064_D2C');
    perform set_config('role', me::text, true);

    if n <> 2
       or (select string_agg(z.code || ':' || z.area_m2, ',' order by z.code) from gt_zones z where z.drawing_id = gd)
          is distinct from 'R1C1:30.00,R1C2:20.00'
       or not exists (select 1 from gt_drawings dr where dr.id = gd and dr.image_path = k || '/' || gd || '.png'
                      and dr.image_w = 200 and dr.image_h = 100 and dr.drawing_name = 'd3.pdf' and dr.drawing_page = 2
                      and dr.source_deck_id = d3) then
      raise exception '0064: the two-argument gt_copy_deck_zones made % zones or not from the layout', n;
    end if;
    if not exists (select 1 from deck_layouts l where l.id = lc and l.deck_id = d3 and l.seq = 2 and l.name = 'GD'
                   and l.qty_mode = 'manual' and not l.gs_edit and l.total_qty = 50 and l.image_path is null
                   and l.image_w = 200 and l.drawing_page = 2)
       or (select string_agg(c.code || ':' || c.area_m2 || ':' || c.qty_manual::text, ',' order by c.code)
             from cells c where c.layout_id = lc) is distinct from 'R1C1:30.000:true,R1C2:20.000:true'
       or (select string_agg(wl.weight::text, ' ' order by l.seq) from work_layouts wl
             join deck_layouts l on l.id = wl.layout_id where wl.work_id = wk and wl.deck_id = d3)
          is distinct from '0.5000000000 0.5000000000'
       or (select total_area_m2 from decks where id = d3) <> 100 then
      raise exception '0064: copy_gt_drawing_to_deck did not make the layout, its cells or its weights';
    end if;
    if res is distinct from '{"cells": 3, "zones": 0, "work_hours": 0, "waste_hours": 0, "cells_with_progress": 1}'::jsonb
       or g is distinct from res::text
       or exists (select 1 from deck_layouts where id = lg) then
      raise exception '0064: deleting G reported % / % or did not delete it', res, g;
    end if;
    if (select string_agg(l.name || '=' || wl.weight, ' ' order by l.seq) from work_layouts wl
          join deck_layouts l on l.id = wl.layout_id where wl.work_id = wk and wl.deck_id = d2)
       is distinct from 'B=0.4000000000 Bản vẽ 1=0.6000000000'
       or (select total_area_m2 from decks where id = d2) <> 30
       or f is not null
       or not exists (select 1 from deck_layouts l where l.id = la and l.image_path = prj || '/' || d2 || '/' || la || '.png'
                      and l.drawing_name = 'plan.pdf' and l.drawing_page is null) then
      raise exception '0064: weights, reorder or image of D2 not as saved';
    end if;
    -- The copy: the seeded layout adopted as B, A appended, cells per
    -- layout, no image, no work.
    if (select string_agg(l.seq || ':' || l.name || ':' || l.total_qty || ':' || coalesce(l.image_path, '-') || ':'
                          || (select count(*) from cells c where c.layout_id = l.id), ',' order by l.seq)
          from deck_layouts l where l.deck_id = dc)
       is distinct from '1:B:0.000:-:2,2:Bản vẽ 1:30.000:-:2'
       or exists (select 1 from work_layouts where deck_id = dc)
       or (select total_area_m2 from decks where id = dc) <> 30 then
      raise exception '0064: duplicate_deck did not copy the layouts and cells of D2';
    end if;
    -- decks.total_area_m2 = round(Σ D_L, 2) on every probe deck, and the
    -- deferred checks (Σ weights, layout seq) hold on everything above.
    if exists (select 1 from decks d where d.project_id = prj
               and d.total_area_m2 <> (select round(coalesce(sum(layout_denominator(l.id)), 0), 2)
                                         from deck_layouts l where l.deck_id = d.id)) then
      raise exception '0064: a deck total is not the sum of its layout denominators';
    end if;
    set constraints all immediate;

    raise exception using errcode = 'SLPRB', message = '0064 probe rolled back';
  exception when sqlstate 'SLPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0064: the probe caller outlived its rollback';
  end if;
end $$;
