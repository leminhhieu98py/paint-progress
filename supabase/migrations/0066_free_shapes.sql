-- 0066: free cell shapes, and GS drawings that share a total by drawn area
-- (spec 2026-12-22-rv9b-feedback R9B-SHAPE "Data", "GS area split").
--
-- A bay (`cells`) and a Gói thầu zone (`gt_zones`) may be a polygon: `poly`,
-- null = the rectangle x, y, w, h. A drawing a GS draws may share one total
-- over its bays by drawn area (`deck_layouts.gs_area_split`).
--
-- Apply order for the 5.1.0 release:
--   0065 -> 0066 -> 0067 -> app 5.1.0. Off-shift, the app at once after.
-- 0066 needs 0001-0065 (it replaces functions of 0055, 0063, 0064 and 0065).
-- No existing row is rewritten: three columns with a null or constant default.
--
-- ---------------------------------------------------------------------------
-- Shapes
-- ---------------------------------------------------------------------------
--   * poly: 3 to 40 [x, y] pairs in 0..1, rounded to 6 decimals by the
--     server, not closed, no point repeated next to itself, no edge touching
--     or crossing another (shape_error). x, y, w, h of a polygon are its
--     bounding box, computed by the server: what a payload sends is ignored.
--   * Two shapes overlap when they share more than 0.000005 (5e-6) of the
--     drawing. A shared edge or corner is not an overlap, nor is the sliver
--     that rounding to 6 decimals leaves along one (at most about 1.5e-6).
--   * save_layout_cells and gt_save_zones refuse a new or reshaped shape that
--     overlaps any other of the drawing. Pairs where neither changed are not
--     looked at: a drawing with old overlaps stays savable. A bay that only
--     changes its code (its shape is one a stored bay gives up) is no change.
--   * A bay or zone with progress keeps its shape, polygon included, wherever
--     it had to keep its rectangle.
--
-- ---------------------------------------------------------------------------
-- GS area split (gs_area_split, only with gs_edit)
-- ---------------------------------------------------------------------------
--   * The quantity shared is gs_ceiling_qty. It is the drawing's denominator
--     (layout_denominator) from the start, with bays or without, so a % never
--     moves because the denominator does.
--   * A bay typed by the admin (qty_manual) keeps its quantity; the others
--     share the rest by drawn area, 3 decimals, the residue on the largest
--     (of equal ones, the lowest code in byte order):
--     the rule of splitLayoutQuantities (src/domain/layouts.ts). Computed on
--     every save, on a new total and when the mode is switched on.
--   * A GS types nothing: the quantities and flags a GS sends are ignored.
--   * Switched on over quantities that were all typed (a GS drawing, or mode
--     'manual') no bay is exempt: such a drawing never told the bays the
--     admin meant to keep from the others. From 'area' / 'even' the typed
--     bays stay typed.
--   * gs_edit switched off leaves mode 'area' with total = gs_ceiling_qty.
--     gs_area_split switched off alone leaves the quantities as they are.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed (5.0.0) app
-- ---------------------------------------------------------------------------
--   * create_deck_layout and update_deck_layout get one more parameter with a
--     default: the calls of 5.0.0 keep working and never set the mode.
--   * A payload without the key `poly` (5.0.0) saves as before on a drawing of
--     rectangles. It is refused on a drawing that holds a polygon (it would
--     flatten it) or shares by area (it would type every quantity), with a
--     «Tải lại trang» message.
--   * New: a drawn or reshaped cell or zone that overlaps another is refused.

-- db push runs the file in one extended-protocol transaction without a transaction block, where
-- SET LOCAL and LOCK TABLE are refused or ignored; inside a DO block both hold until commit.
do $$ begin perform set_config('lock_timeout', '10s', true); end $$;
-- The three tables altered below, at once or not at all (0065's loop): NOWAIT
-- never queues in front of the readers and never waits while holding.
do $$
declare
  v_try int := 0;
begin
  loop
    begin
      lock table deck_layouts, cells, gt_zones in access exclusive mode nowait;
      exit;
    exception when lock_not_available then
      v_try := v_try + 1;
      if v_try >= 100 then
        raise exception '0066: the Sàn and Gói thầu tables stayed busy for 20 s, nothing was changed: push again off-shift';
      end if;
      perform pg_sleep(0.2);
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
-- The checks only bound the size: the full rule (shape_error) is the two
-- saves', the only writers beside the copies of rows they wrote.
alter table cells add column poly jsonb
  constraint cells_poly_check check (case when jsonb_typeof(poly) = 'array'
                                          then jsonb_array_length(poly) between 3 and 40 else poly is null end);
alter table gt_zones add column poly jsonb
  constraint gt_zones_poly_check check (case when jsonb_typeof(poly) = 'array'
                                             then jsonb_array_length(poly) between 3 and 40 else poly is null end);
alter table deck_layouts add column gs_area_split boolean not null default false,
  add constraint deck_layouts_gs_area_split_check check (gs_edit or not gs_area_split);

comment on column cells.poly is
  'The bay''s polygon, [[x, y], ...] in 0..1, not closed; x, y, w, h are then its bounding box. Null = the rectangle.';
comment on column gt_zones.poly is
  'The zone''s polygon, [[x, y], ...] in 0..1, not closed; x, y, w, h are then its bounding box. Null = the rectangle.';
comment on column deck_layouts.gs_area_split is
  'Only with gs_edit: the bays share gs_ceiling_qty by drawn area, computed by the server.';

-- ---------------------------------------------------------------------------
-- 2. Shapes (internal, revoked from every client role)
-- ---------------------------------------------------------------------------
-- shape_error(p_poly) returns text: null when the polygon is valid (or null,
-- the rectangle), else 'format' (not a list of number pairs), 'few' (< 3
-- points), 'many' (> 40), 'range' (outside 0..1), 'repeat' (a point equal to
-- the next one, the last to the first included), 'crossing' (an edge crosses,
-- touches or folds back on another) or 'small' (a side of the bounding box
-- under 0.005, or an area under 0.000025). The rules and limits of shapeError
-- (src/domain/shape.ts), which drops repeated points before it sends. Judged
-- on the points rounded to 6 decimals, in whole millionths: exact, so never
-- stricter than the page at a limit.
create or replace function shape_error(p_poly jsonb)
returns text
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_n    int;
  v_e    jsonb;
  v_px   numeric;
  v_py   numeric;
  x      bigint[] := '{}';
  y      bigint[] := '{}';
  v_area bigint := 0;
  -- Edge i runs from point i to point k, edge j from point j to point m.
  i      int;
  j      int;
  k      int;
  m      int;
  -- Two neighbours share point s and end at p and q.
  s      int;
  p      int;
  q      int;
begin
  if p_poly is null then
    return null;
  end if;
  if jsonb_typeof(p_poly) <> 'array' then
    return 'format';
  end if;
  v_n := jsonb_array_length(p_poly);
  if v_n < 3 then
    return 'few';
  end if;
  if v_n > 40 then
    return 'many';
  end if;
  for v_e in select e.v from jsonb_array_elements(p_poly) with ordinality e(v, ord) order by e.ord loop
    if jsonb_typeof(v_e) <> 'array' then
      return 'format';
    end if;
    if jsonb_array_length(v_e) <> 2 or jsonb_typeof(v_e -> 0) <> 'number' or jsonb_typeof(v_e -> 1) <> 'number' then
      return 'format';
    end if;
    v_px := round((v_e ->> 0)::numeric, 6);
    v_py := round((v_e ->> 1)::numeric, 6);
    if v_px < 0 or v_px > 1 or v_py < 0 or v_py > 1 then
      return 'range';
    end if;
    x := array_append(x, (v_px * 1000000)::bigint);
    y := array_append(y, (v_py * 1000000)::bigint);
  end loop;
  for i in 1 .. v_n loop
    k := i % v_n + 1;
    if x[i] = x[k] and y[i] = y[k] then
      return 'repeat';
    end if;
    v_area := v_area + x[i] * y[k] - x[k] * y[i];
  end loop;
  for i in 1 .. v_n - 1 loop
    k := i + 1;
    for j in i + 1 .. v_n loop
      m := j % v_n + 1;
      if j = k or m = i then
        if j = k then
          s := k; p := i; q := m;
        else
          s := i; p := k; q := j;
        end if;
        if (x[p] - x[s]) * (y[q] - y[s]) = (y[p] - y[s]) * (x[q] - x[s])
           and (x[p] - x[s]) * (x[q] - x[s]) + (y[p] - y[s]) * (y[q] - y[s]) > 0 then
          return 'crossing';
        end if;
        continue;
      end if;
      continue when greatest(x[i], x[k]) < least(x[j], x[m]) or greatest(x[j], x[m]) < least(x[i], x[k])
                 or greatest(y[i], y[k]) < least(y[j], y[m]) or greatest(y[j], y[m]) < least(y[i], y[k]);
      -- The boxes meet: the edges meet when neither has both ends of the
      -- other strictly on one side.
      if sign(((x[k] - x[i]) * (y[j] - y[i]) - (y[k] - y[i]) * (x[j] - x[i]))::float8)
         * sign(((x[k] - x[i]) * (y[m] - y[i]) - (y[k] - y[i]) * (x[m] - x[i]))::float8) <= 0
         and sign(((x[m] - x[j]) * (y[i] - y[j]) - (y[m] - y[j]) * (x[i] - x[j]))::float8)
             * sign(((x[m] - x[j]) * (y[k] - y[j]) - (y[m] - y[j]) * (x[k] - x[j]))::float8) <= 0 then
        return 'crossing';
      end if;
    end loop;
  end loop;
  -- In millionths; v_area is twice the area.
  if abs(v_area) < 50000000
     or (select max(u.x) - min(u.x) < 5000 or max(u.y) - min(u.y) < 5000 from unnest(x, y) u(x, y)) then
    return 'small';
  end if;
  return null;
end;
$$;

-- shape_round(p_poly) returns jsonb: the polygon as stored, 6 decimals. Valid
-- polygons only.
create or replace function shape_round(p_poly jsonb)
returns jsonb
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_agg(jsonb_build_array(trim_scale(round((e.v ->> 0)::numeric, 6)),
                                     trim_scale(round((e.v ->> 1)::numeric, 6))) order by e.ord)
  from jsonb_array_elements(p_poly) with ordinality e(v, ord);
$$;

-- shape_area(p_poly) returns numeric: the area as a fraction of the drawing,
-- exact, whatever the direction it was drawn in; null for null. Valid
-- polygons only.
create or replace function shape_area(p_poly jsonb)
returns numeric
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select abs(sum(t.x * t.next_y - t.next_x * t.y)) / 2
  from (
    select p.x, p.y,
           coalesce(lead(p.x) over (order by p.ord), first_value(p.x) over (order by p.ord)) as next_x,
           coalesce(lead(p.y) over (order by p.ord), first_value(p.y) over (order by p.ord)) as next_y
    from (select (e.v ->> 0)::numeric as x, (e.v ->> 1)::numeric as y, e.ord
          from jsonb_array_elements(p_poly) with ordinality e(v, ord)) p
  ) t;
$$;

-- shape_edges(x, y, w, h, poly) returns float8[]: every edge that is not
-- vertical as five numbers, left x, left y, right x, right y and +1 / -1 (it
-- was drawn left to right / right to left).
create or replace function shape_edges(p_x numeric, p_y numeric, p_w numeric, p_h numeric, p_poly jsonb)
returns float8[]
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_n   int;
  v_out float8[] := '{}';
  x1    float8;
  y1    float8;
  x2    float8;
  y2    float8;
  i     int;
begin
  if p_poly is null then
    return array[p_x, p_y, p_x + p_w, p_y, -1, p_x, p_y + p_h, p_x + p_w, p_y + p_h, 1]::float8[];
  end if;
  v_n := jsonb_array_length(p_poly);
  x1 := (p_poly -> (v_n - 1) ->> 0)::float8;
  y1 := (p_poly -> (v_n - 1) ->> 1)::float8;
  for i in 0 .. v_n - 1 loop
    x2 := (p_poly -> i ->> 0)::float8;
    y2 := (p_poly -> i ->> 1)::float8;
    if x2 > x1 then
      v_out := v_out || array[x1, y1, x2, y2, 1]::float8[];
    elsif x2 < x1 then
      v_out := v_out || array[x2, y2, x1, y1, -1]::float8[];
    end if;
    x1 := x2;
    y1 := y2;
  end loop;
  return v_out;
end;
$$;

-- shape_common_area(p_a, p_b) returns float8: the area two shapes share, from
-- their shape_edges. A shape is the signed sum of the strips between each of
-- its edges and the axis, so what two shapes share is the signed sum, over
-- every pair of edges, of what their strips share: over the x both span, the
-- area under the lower of the two lines. The same number as clipping signed
-- fan triangles, for concave shapes too, in one step per pair.
create or replace function shape_common_area(p_a float8[], p_b float8[])
returns float8
language plpgsql
immutable
security invoker
cost 1000
set search_path = public, pg_temp
as $$
declare
  v_sum float8 := 0;
  a     float8;
  b     float8;
  l     float8;
  r     float8;
  ql    float8;
  qr    float8;
  dl    float8;
  dr    float8;
  lo    float8;
  hi    float8;
  i     int;
  j     int;
begin
  for i in 1 .. cardinality(p_a) by 5 loop
    a := (p_a[i + 3] - p_a[i + 1]) / (p_a[i + 2] - p_a[i]);
    for j in 1 .. cardinality(p_b) by 5 loop
      l := greatest(p_a[i], p_b[j]);
      r := least(p_a[i + 2], p_b[j + 2]);
      continue when r <= l;
      b := (p_b[j + 3] - p_b[j + 1]) / (p_b[j + 2] - p_b[j]);
      ql := p_b[j + 1] + b * (l - p_b[j]);
      qr := p_b[j + 1] + b * (r - p_b[j]);
      -- Line a minus line b at both ends; below b, a takes its part off.
      dl := p_a[i + 1] + a * (l - p_a[i]) - ql;
      dr := p_a[i + 1] + a * (r - p_a[i]) - qr;
      lo := least(dl, dr);
      hi := greatest(dl, dr);
      v_sum := v_sum + p_a[i + 4] * p_b[j + 4] * (r - l)
        * ((ql + qr) / 2 + case when lo >= 0 then 0::float8
                                when hi <= 0 then (lo + hi) / 2
                                else lo * lo / (lo - hi) / 2 end);
    end loop;
  end loop;
  return abs(v_sum);
end;
$$;

-- shapes_overlap(a, b) returns boolean: they share more than 5e-6 of the
-- drawing.
create or replace function shapes_overlap(ax numeric, ay numeric, aw numeric, ah numeric, apoly jsonb,
                                          bx numeric, "by" numeric, bw numeric, bh numeric, bpoly jsonb)
returns boolean
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select shape_common_area(shape_edges($1, $2, $3, $4, $5), shape_edges($6, $7, $8, $9, $10)) > 0.000005;
$$;

-- shapes_first_overlap(p_moved, x, y, w, h, poly) returns int[]: {the changed
-- shape, the shape it overlaps} as positions in the lists, the first such
-- pair, or null. Pairs where neither changed are left out; of two changed
-- shapes the later one is named first. The shared part of the bounding boxes
-- bounds the overlap, and is the overlap of two rectangles: only pairs with a
-- polygon that pass it are measured.
create or replace function shapes_first_overlap(p_moved boolean[], p_x numeric[], p_y numeric[], p_w numeric[],
                                                p_h numeric[], p_poly jsonb[])
returns int[]
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  with s as materialized (
    select u.i::int as i, u.m, u.p is null as rect, u.x::float8 as x1, u.y::float8 as y1,
           (u.x + u.w)::float8 as x2, (u.y + u.h)::float8 as y2
    from unnest(p_moved, p_x, p_y, p_w, p_h, p_poly) with ordinality u(m, x, y, w, h, p, i)
  )
  select array[a.i, b.i]
  from s a
  join s b on a.x1 < b.x2 and b.x1 < a.x2 and a.y1 < b.y2 and b.y1 < a.y2
          and a.i <> b.i and (b.i < a.i or not b.m)
  where a.m
    and case when (least(a.x2, b.x2) - greatest(a.x1, b.x1)) * (least(a.y2, b.y2) - greatest(a.y1, b.y1)) <= 0.000005
             then false
             when a.rect and b.rect then true
             else shapes_overlap(p_x[a.i], p_y[a.i], p_w[a.i], p_h[a.i], p_poly[a.i],
                                 p_x[b.i], p_y[b.i], p_w[b.i], p_h[b.i], p_poly[b.i]) end
  order by a.i, b.i
  limit 1;
$$;

-- layout_area_shares(p_total, p_areas, p_manual, p_qty, p_codes) returns
-- numeric[]: the quantities of a drawing's bays. A manual bay keeps its p_qty;
-- the others share p_total less those by drawn area (equally when none has
-- one), 3 decimals, the residue on the largest, as splitLayoutQuantities does.
-- Ties go to the lowest code, not to the first of the list: a save and
-- update_deck_layout list the bays in different orders. When rounding up
-- a tiny total over many bays would leave the largest below zero, the shares
-- are rounded down instead. The caller checks that the manual bays fit.
create or replace function layout_area_shares(p_total numeric, p_areas numeric[], p_manual boolean[], p_qty numeric[],
                                              p_codes text[])
returns numeric[]
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_areas numeric[] := p_areas;
  v_rest  numeric;
  v_whole numeric;
  v_best  int;
  v_down  boolean;
  v_out   numeric[];
begin
  select p_total - coalesce(sum(u.q) filter (where u.m), 0), sum(u.a) filter (where not u.m)
    into v_rest, v_whole
  from unnest(p_areas, p_manual, p_qty) u(a, m, q);
  if v_whole is null then
    return p_qty;
  end if;
  -- Rows older than 0064 may have no width or height.
  if v_whole = 0 then
    v_areas := array_fill(1::numeric, array[cardinality(p_areas)]);
    select count(*) into v_whole from unnest(p_manual) u(m) where not u.m;
  end if;
  select u.i into v_best
  from unnest(v_areas, p_manual, p_codes) with ordinality u(a, m, code, i)
  where not u.m
  order by u.a desc, u.code collate "C"
  limit 1;
  foreach v_down in array array[false, true] loop
    select array_agg(case when u.m then u.q
                          when v_down then trunc(v_rest * u.a / v_whole, 3)
                          else round(v_rest * u.a / v_whole, 3) end order by u.i)
      into v_out
    from unnest(v_areas, p_manual, p_qty) with ordinality u(a, m, q, i);
    v_out[v_best] := v_out[v_best] + p_total - (select sum(o.q) from unnest(v_out) o(q));
    exit when v_out[v_best] >= 0;
  end loop;
  return v_out;
end;
$$;

revoke all on function shape_error(jsonb) from public, anon, authenticated;
revoke all on function shape_round(jsonb) from public, anon, authenticated;
revoke all on function shape_area(jsonb) from public, anon, authenticated;
revoke all on function shape_edges(numeric, numeric, numeric, numeric, jsonb) from public, anon, authenticated;
revoke all on function shape_common_area(float8[], float8[]) from public, anon, authenticated;
revoke all on function shapes_overlap(numeric, numeric, numeric, numeric, jsonb,
                                      numeric, numeric, numeric, numeric, jsonb) from public, anon, authenticated;
revoke all on function shapes_first_overlap(boolean[], numeric[], numeric[], numeric[], numeric[], jsonb[])
  from public, anon, authenticated;
revoke all on function layout_area_shares(numeric, numeric[], boolean[], numeric[], text[]) from public, anon, authenticated;

-- layout_denominator: 0063's body; a drawing that shares by area is measured
-- against the quantity it shares. layout_weight_qty follows: the same number
-- with bays and with none.
create or replace function layout_denominator(p_layout uuid)
returns numeric
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select case when l.gs_area_split
              then l.gs_ceiling_qty
              when l.gs_edit
              then coalesce((select sum(c.area_m2) from cells c where c.layout_id = l.id), 0)
              else l.total_qty end
  from deck_layouts l
  where l.id = p_layout;
$$;

-- ---------------------------------------------------------------------------
-- 3. Drawings
-- ---------------------------------------------------------------------------
-- create_deck_layout: 0065's body plus p_gs_area_split (ignored without
-- p_gs_edit). The old signature goes, so a call by name finds one function.
drop function create_deck_layout(uuid, text, numeric, text, boolean, numeric);
create function create_deck_layout(p_deck uuid, p_name text, p_total_qty numeric default 0,
                                   p_qty_mode text default 'area', p_gs_edit boolean default false,
                                   p_gs_ceiling_qty numeric default null,
                                   p_gs_area_split boolean default false)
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
  insert into deck_layouts (deck_id, seq, name, total_qty, qty_mode, gs_edit, gs_ceiling_qty, gs_area_split)
  values (p_deck, (select coalesce(max(l.seq), 0) + 1 from deck_layouts l where l.deck_id = p_deck),
          v_name, v_total, v_mode, v_gs, p_gs_ceiling_qty, v_gs and coalesce(p_gs_area_split, false))
  returning id into v_id;
  perform layout_weights_add(p_deck, v_id);
  perform layout_stages_seed(p_deck, v_id);
  perform deck_sync_total(p_deck);
  return v_id;
end;
$$;

-- update_deck_layout(p_layout, p_name, p_gs_edit, p_gs_ceiling_qty,
--   p_gs_area_split) returns void: 0064's body plus the area split. Null
--   keeps it; it ends with gs_edit. While it is on, or as gs_edit is switched
--   off from it, the bays share the (new) total; the typed ones must fit.
drop function update_deck_layout(uuid, text, boolean, numeric);
create function update_deck_layout(p_layout uuid, p_name text, p_gs_edit boolean,
                                   p_gs_ceiling_qty numeric, p_gs_area_split boolean default null)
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
  v_split   boolean;
  v_free    boolean;
  v_ids     uuid[];
  v_codes   text[];
  v_areas   numeric[];
  v_man     boolean[];
  v_q       numeric[];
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
  v_split := v_gs and coalesce(p_gs_area_split, v_lay.gs_area_split);
  if v_split or (v_lay.gs_area_split and not v_gs) then
    -- Switched on over quantities that were all typed: no bay is exempt.
    v_free := not v_lay.gs_area_split and (v_lay.gs_edit or v_lay.qty_mode = 'manual');
    select coalesce(array_agg(c.id order by c.code, c.id), '{}'),
           coalesce(array_agg(c.code order by c.code, c.id), '{}'),
           coalesce(array_agg(case when c.poly is null then c.w * c.h else shape_area(c.poly) end
                              order by c.code, c.id), '{}'),
           coalesce(array_agg(c.qty_manual and not v_free order by c.code, c.id), '{}'),
           coalesce(array_agg(c.area_m2 order by c.code, c.id), '{}')
      into v_ids, v_codes, v_areas, v_man, v_q
    from cells c
    where c.layout_id = p_layout;
    select coalesce(sum(u.q), 0) into v_sum from unnest(v_q, v_man) u(q, m) where u.m;
    if v_sum > v_ceiling then
      raise exception using message = format('Tổng khối lượng nhập tay (%s) vượt tổng khối lượng bản vẽ (%s)',
                                             gt_fmt_qty(v_sum), gt_fmt_qty(v_ceiling));
    end if;
    v_q := layout_area_shares(v_ceiling, v_areas, v_man, v_q, v_codes);
    update cells c set area_m2 = u.q, qty_manual = u.m
    from unnest(v_ids, v_q, v_man) u(id, q, m)
    where c.id = u.id and (c.area_m2, c.qty_manual) is distinct from (u.q, u.m);
  end if;
  select coalesce(sum(c.area_m2), 0) into v_sum from cells c where c.layout_id = p_layout;
  if v_gs and v_ceiling < v_sum then
    raise exception using message = format('Khối lượng trần nhỏ hơn tổng khối lượng các ô hiện có (%s)',
                                           gt_fmt_qty(v_sum));
  end if;
  if v_lay.gs_area_split and not v_gs then
    update deck_layouts l
    set name = v_name, gs_edit = false, gs_area_split = false, gs_ceiling_qty = v_ceiling, qty_mode = 'area',
        total_qty = v_ceiling
    where l.id = p_layout;
  elsif v_lay.gs_edit and not v_gs then
    update cells c set qty_manual = true where c.layout_id = p_layout and not c.qty_manual;
    update deck_layouts l
    set name = v_name, gs_edit = false, gs_ceiling_qty = v_ceiling, qty_mode = 'manual', total_qty = v_sum
    where l.id = p_layout;
  else
    update deck_layouts l
    set name = v_name, gs_edit = v_gs, gs_ceiling_qty = v_ceiling, gs_area_split = v_split
    where l.id = p_layout
      and (l.name, l.gs_edit, l.gs_ceiling_qty, l.gs_area_split)
          is distinct from (v_name, v_gs, v_ceiling, v_split);
  end if;
  perform deck_sync_total(v_deck);
end;
$$;

revoke all on function create_deck_layout(uuid, text, numeric, text, boolean, numeric, boolean) from public, anon;
revoke all on function update_deck_layout(uuid, text, boolean, numeric, boolean) from public, anon;
grant execute on function create_deck_layout(uuid, text, numeric, text, boolean, numeric, boolean) to authenticated;
grant execute on function update_deck_layout(uuid, text, boolean, numeric, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The two saves
-- ---------------------------------------------------------------------------
-- save_layout_cells: 0064's body (same signature) plus the shapes and the
--   area split. An element is {code, x, y, w, h, qty, qty_manual, poly}; poly
--   null or absent = the rectangle; with a polygon x, y, w, h are not read.
--   On a drawing that shares by area `qty` is read only for a bay the admin
--   sends as manual; a GS's `qty` and `qty_manual` are never read there.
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
  v_poly    jsonb[] := '{}';
  v_p       jsonb;
  v_box     numeric[];
  v_moved   boolean[];
  v_fresh   boolean[];
  v_sman    boolean[];
  v_sqty    numeric[];
  v_areas   numeric[];
  v_pair    int[];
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
  -- A page older than the shapes sends no `poly`: it would flatten every
  -- polygon, or type every shared quantity.
  if exists (select 1 from jsonb_array_elements(p_cells) e(v)
             where jsonb_typeof(e.v) = 'object' and not (e.v ? 'poly')) then
    if exists (select 1 from cells c where c.layout_id = p_layout and c.poly is not null) then
      raise exception 'Bản vẽ có ô vẽ tự do. Tải lại trang rồi lưu lại.';
    end if;
    if v_lay.gs_area_split then
      raise exception 'Bản vẽ chia khối lượng theo diện tích. Tải lại trang rồi lưu lại.';
    end if;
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
    v_p := nullif(v_e -> 'poly', 'null'::jsonb);
    if v_p is not null then
      if shape_error(v_p) is not null then
        raise exception using message = format('Ô %s: hình vẽ không hợp lệ', v_codes[v_i]);
      end if;
      v_p := shape_round(v_p);
      select array[min((e.v ->> 0)::numeric), min((e.v ->> 1)::numeric),
                   max((e.v ->> 0)::numeric), max((e.v ->> 1)::numeric)]
        into v_box
      from jsonb_array_elements(v_p) e(v);
      v_e := v_e || jsonb_build_object('x', v_box[1], 'y', v_box[2], 'w', v_box[3] - v_box[1],
                                       'h', v_box[4] - v_box[2]);
    end if;
    v_poly[v_i] := v_p;
    v_x[v_i] := case when jsonb_typeof(v_e -> 'x') = 'number' then round((v_e ->> 'x')::numeric, 6) end;
    v_y[v_i] := case when jsonb_typeof(v_e -> 'y') = 'number' then round((v_e ->> 'y')::numeric, 6) end;
    v_w[v_i] := case when jsonb_typeof(v_e -> 'w') = 'number' then round((v_e ->> 'w')::numeric, 6) end;
    v_h[v_i] := case when jsonb_typeof(v_e -> 'h') = 'number' then round((v_e ->> 'h')::numeric, 6) end;
    if v_x[v_i] is null or v_y[v_i] is null or v_w[v_i] is null or v_h[v_i] is null
       or v_x[v_i] < 0 or v_x[v_i] > 1 or v_y[v_i] < 0 or v_y[v_i] > 1
       or v_w[v_i] <= 0 or v_w[v_i] > 1 or v_h[v_i] <= 0 or v_h[v_i] > 1
       or v_x[v_i] + v_w[v_i] > 1.000001 or v_y[v_i] + v_h[v_i] > 1.000001 then
      raise exception using message = format('Ô %s: vị trí không hợp lệ', v_codes[v_i]);
    end if;
    -- qty_manual: the payload's flag (§3.6); a missing or non-boolean key is
    -- false (jsonb_typeof of a missing key is null, hence the coalesce); a
    -- GS write is always manual (R8-RUL-2). Never null.
    v_man[v_i] := not v_admin
                  or coalesce(case when jsonb_typeof(v_e -> 'qty_manual') = 'boolean'
                                   then (v_e -> 'qty_manual')::boolean end, false);
    v_q[v_i] := case when v_lay.gs_area_split and not (v_admin and v_man[v_i]) then 0
                     when jsonb_typeof(v_e -> 'qty') = 'number' then (v_e ->> 'qty')::numeric end;
    if v_q[v_i] is null or deck_qty_invalid(v_q[v_i]) then
      raise exception using message = format('Ô %s: khối lượng không hợp lệ', v_codes[v_i]);
    end if;
  end loop;
  -- New or reshaped, beside what the stored bays hold.
  select coalesce(array_agg(c.id is null or abs(u.x - c.x) > 0.000001 or abs(u.y - c.y) > 0.000001
                            or abs(u.w - c.w) > 0.000001 or abs(u.h - c.h) > 0.000001
                            or u.p is distinct from c.poly order by u.i), '{}'),
         coalesce(array_agg(coalesce(c.qty_manual, false) order by u.i), '{}'),
         coalesce(array_agg(coalesce(c.area_m2, 0) order by u.i), '{}')
    into v_moved, v_sman, v_sqty
  from unnest(v_codes, v_x, v_y, v_w, v_h, v_poly) with ordinality u(c, x, y, w, h, p, i)
  left join cells c on c.layout_id = p_layout and c.code = u.c;
  if v_lay.gs_area_split then
    if not v_admin then
      v_man := v_sman;
      v_q := v_sqty;
    end if;
    select coalesce(sum(u.q), 0) into v_manual from unnest(v_q, v_man) u(q, m) where u.m;
    if v_manual > v_lay.gs_ceiling_qty then
      raise exception using message = format('Tổng khối lượng nhập tay (%s) vượt tổng khối lượng bản vẽ (%s)',
                                             gt_fmt_qty(v_manual), gt_fmt_qty(v_lay.gs_ceiling_qty));
    end if;
    select coalesce(array_agg(case when u.p is null then u.w * u.h else shape_area(u.p) end order by u.i), '{}')
      into v_areas
    from unnest(v_w, v_h, v_poly) with ordinality u(w, h, p, i);
    v_q := layout_area_shares(v_lay.gs_ceiling_qty, v_areas, v_man, v_q, v_codes);
  end if;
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
    for r in select c.code from cells c
             where c.layout_id = p_layout and cell_has_progress(c.id) order by c.code loop
      v_i := array_position(v_codes, r.code);
      if v_i is null then
        raise exception using message = format('Ô %s đã có tiến độ, không xoá được', r.code);
      end if;
      if v_moved[v_i] then
        raise exception using message = format('Ô %s đã có tiến độ, không sửa hình được', r.code);
      end if;
    end loop;
  end if;
  if true = any (v_moved) then
    -- A changed code is not a changed shape: a bay in the exact shape of a
    -- stored one that is gone or changed itself counts as unmoved, one for
    -- one, so a second bay drawn on top of a stored one does not.
    select array_agg(u.m and u.nth > coalesce(s.n, 0) order by u.i) into v_fresh
    from (select t.*, row_number() over (partition by t.m, t.x, t.y, t.w, t.h, t.p order by t.i) as nth
          from unnest(v_moved, v_x, v_y, v_w, v_h, v_poly) with ordinality t(m, x, y, w, h, p, i)) u
    left join (select c.x, c.y, c.w, c.h, c.poly, count(*) as n
               from cells c
               where c.layout_id = p_layout
                 and not exists (select 1 from unnest(v_codes, v_moved) k(code, m) where k.code = c.code and not k.m)
               group by c.x, c.y, c.w, c.h, c.poly) s
      on (s.x, s.y, s.w, s.h) = (u.x, u.y, u.w, u.h) and s.poly is not distinct from u.p;
    v_pair := shapes_first_overlap(v_fresh, v_x, v_y, v_w, v_h, v_poly);
    if v_pair is not null then
      raise exception using message = format('Ô %s chồng lên ô %s', v_codes[v_pair[1]], v_codes[v_pair[2]]);
    end if;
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
  insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual, poly)
  select v_lay.deck_id, p_layout, u.c, u.x, u.y, u.w, u.h, u.q, u.m, u.p
  from unnest(v_codes, v_x, v_y, v_w, v_h, v_q, v_man, v_poly) u(c, x, y, w, h, q, m, p)
  on conflict (layout_id, code) do update
    set x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h,
        area_m2 = excluded.area_m2, qty_manual = excluded.qty_manual, poly = excluded.poly
    where (cells.x, cells.y, cells.w, cells.h, cells.area_m2, cells.qty_manual, cells.poly)
          is distinct from (excluded.x, excluded.y, excluded.w, excluded.h, excluded.area_m2, excluded.qty_manual,
                            excluded.poly);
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

-- gt_save_zones: 0055's body (same signature) plus the shapes: an element also
-- carries poly, as above.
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
  z_polys   jsonb[] := '{}';
  v_p       jsonb;
  v_box     numeric[];
  v_moved   boolean[];
  v_pair    int[];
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
  -- A page older than the shapes sends no `poly`: it would flatten them.
  if exists (select 1 from jsonb_array_elements(p_zones) e(v)
             where jsonb_typeof(e.v) = 'object' and not (e.v ? 'poly'))
     and exists (select 1 from gt_zones z where z.drawing_id = p_drawing and z.poly is not null) then
    raise exception 'Bản vẽ có ô vẽ tự do. Tải lại trang rồi lưu lại.';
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
    v_p := nullif(v_e -> 'poly', 'null'::jsonb);
    if v_p is not null then
      if shape_error(v_p) is not null then
        raise exception 'Hình vẽ zone «%» không hợp lệ', v_code;
      end if;
      v_p := shape_round(v_p);
      select array[min((e.v ->> 0)::numeric), min((e.v ->> 1)::numeric),
                   max((e.v ->> 0)::numeric), max((e.v ->> 1)::numeric)]
        into v_box
      from jsonb_array_elements(v_p) e(v);
      v_e := v_e || jsonb_build_object('x', v_box[1], 'y', v_box[2], 'w', v_box[3] - v_box[1],
                                       'h', v_box[4] - v_box[2]);
    end if;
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
    z_polys := array_append(z_polys, v_p);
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
  left join unnest(z_ids, z_x, z_y, z_w, z_h, z_items, z_polys) as p(id, x, y, w, h, item_id, poly) on p.id = z.id
  where z.drawing_id = p_drawing and gt_zone_has_progress(z.id)
    and (p.id is null or z.x <> p.x or z.y <> p.y or z.w <> p.w or z.h <> p.h
         or z.poly is distinct from p.poly or z.item_id is distinct from p.item_id);
  if v_codes is not null then
    raise exception using message =
      'Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: ' || gt_code_list(v_codes);
  end if;

  select coalesce(array_agg(z.id is null or z.poly is distinct from p.poly
                            or (z.x, z.y, z.w, z.h) is distinct from (p.x, p.y, p.w, p.h) order by p.ord), '{}')
    into v_moved
  from unnest(z_ids, z_x, z_y, z_w, z_h, z_polys) with ordinality as p(id, x, y, w, h, poly, ord)
  left join gt_zones z on z.id = p.id;
  if true = any (v_moved) then
    v_pair := shapes_first_overlap(v_moved, z_x, z_y, z_w, z_h, z_polys);
    if v_pair is not null then
      raise exception using message = format('Zone %s chồng lên zone %s', z_codes[v_pair[1]], z_codes[v_pair[2]]);
    end if;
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
      item_id = p.item_id, poly = p.poly
  from unnest(z_ids, z_codes, z_x, z_y, z_w, z_h, z_areas, z_manuals, z_items, z_polys)
    as p(id, code, x, y, w, h, area, manual, item_id, poly)
  where z.id = p.id
    and (z.code, z.x, z.y, z.w, z.h, z.area_m2, z.area_manual, z.item_id, z.poly)
        is distinct from (p.code, p.x, p.y, p.w, p.h, p.area, p.manual, p.item_id, p.poly);
  get diagnostics v_upd = row_count;
  insert into gt_zones (package_id, drawing_id, code, x, y, w, h, area_m2, area_manual, item_id, poly)
  select v_draw.package_id, p_drawing, p.code, p.x, p.y, p.w, p.h, p.area, p.manual, p.item_id, p.poly
  from unnest(z_ids, z_codes, z_x, z_y, z_w, z_h, z_areas, z_manuals, z_items, z_polys)
    with ordinality as p(id, code, x, y, w, h, area, manual, item_id, poly, ord)
  where p.id is null
  order by p.ord;
  get diagnostics v_ins = row_count;
  update gt_items i set drawing_id = p_drawing where i.id = any (z_items) and i.drawing_id is null;
  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'deleted', v_del);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. The three copies carry the shapes (gt_copy_config copies no zone)
-- ---------------------------------------------------------------------------
-- copy_gt_drawing_to_deck: 0065's body plus poly.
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
  insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual, poly)
  select p_deck, v_id, z.code, z.x, z.y, z.w, z.h, z.area_m2, true, z.poly
  from gt_zones z
  where z.drawing_id = p_drawing
  order by z.code;
  perform layout_weights_add(p_deck, v_id);
  perform layout_stages_seed(p_deck, v_id);
  perform deck_sync_total(p_deck);
  return v_id;
end;
$$;

-- duplicate_deck: 0064's body plus poly and gs_area_split.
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
          gs_ceiling_qty = r.gs_ceiling_qty, gs_area_split = r.gs_area_split, image_path = null,
          image_w = r.image_w, image_h = r.image_h,
          drawing_name = r.drawing_name, drawing_page = r.drawing_page
      where l.id = v_seed;
      v_map := v_seed;
      v_first := false;
    else
      insert into deck_layouts (deck_id, seq, name, image_w, image_h, drawing_name, drawing_page, total_qty,
                                qty_mode, gs_edit, gs_ceiling_qty, gs_area_split)
      values (new_id, r.seq, r.name, r.image_w, r.image_h, r.drawing_name, r.drawing_page, r.total_qty,
              r.qty_mode, r.gs_edit, r.gs_ceiling_qty, r.gs_area_split)
      returning id into v_map;
    end if;
    insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual, poly)
    select new_id, v_map, c.code, c.x, c.y, c.w, c.h, c.area_m2, c.qty_manual, c.poly
    from cells c
    where c.layout_id = r.id;
  end loop;

  insert into deck_guides (deck_id, axis, pos, offset_mm, label)
  select new_id, g.axis, g.pos, g.offset_mm, g.label from deck_guides g where g.deck_id = src;

  perform deck_sync_total(new_id);
  return new_id;
end;
$$;

-- gt_copy_deck_zones: 0064's body plus poly.
create or replace function gt_copy_deck_zones(p_drawing uuid, p_deck uuid, p_layout uuid default null)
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
  insert into gt_zones (package_id, drawing_id, code, x, y, w, h, area_m2, area_manual, poly)
  select v_draw.package_id, p_drawing, btrim(normalize(c.code, NFC)), c.x, c.y, c.w, c.h, round(c.area_m2, 2), false,
         c.poly
  from cells c
  where c.layout_id = v_lay.id
  order by c.code;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Prove it
-- ---------------------------------------------------------------------------
-- Shape, geometry (the tables of src/domain/shape.test.ts, same numbers, then
-- cases of this file), then behaviour on probe rows rolled back (SLPRB). Probe
-- accounts: 1 admin / 2 gs (member of the probe project). Fixture rows are
-- written as the migration role with the admin's claims; every call runs as
-- `authenticated` with its caller's claims; checks read as the migration
-- role. Deck D in work W: A (typed), O (an old overlap), G (typed by the GS),
-- S (GS area split), E (the same, empty), P (2000 polygons), T (the split, three
-- equal bays), Z (the split, bays without an area). Package K has drawing GD.
do $$
declare
  n        int;
  f        text;
  g        text;
  msg      text;
  st       text;
  i        int;
  v        float8;
  t0       timestamptz;
  res      jsonb;
  me       name := current_user;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  roles    text[] := array['admin', 'gs'];
  ids      uuid[] := '{}';
  uid      uuid;
  prj      uuid;
  wk       uuid;
  d        uuid;
  dc       uuid;
  la       uuid;
  lo       uuid;
  lg       uuid;
  ls       uuid;
  le       uuid;
  lp       uuid;
  lt       uuid;
  lz       uuid;
  lb       uuid;
  k        uuid;
  gd       uuid := gen_random_uuid();
  gi       uuid;
  gs1      uuid;
  base_a   jsonb;
  base_o   jsonb;
  base_g   jsonb;
  base_s   jsonb;
  base_z   jsonb;
  calls    text[];
  stale    text := 'Bản vẽ có ô vẽ tự do. Tải lại trang rồi lưu lại.';
  bow      jsonb := '[[0.1,0.1],[0.5,0.5],[0.5,0.1],[0.1,0.5]]';
  p_l      text := '[[0.1,0.1],[0.5,0.1],[0.5,0.3],[0.3,0.3],[0.3,0.5],[0.1,0.5]]';
  p_u      text := '[[0.1,0.1],[0.2,0.1],[0.2,0.4],[0.4,0.4],[0.4,0.1],[0.5,0.1],[0.5,0.5],[0.1,0.5]]';
  p_tri    text := '[[0.1,0.1],[0.5,0.1],[0.1,0.5]]';
  p_lean   text := '[[0.1,0.1],[0.2,0.1],[0.7,0.8],[0.1,0.8]]';
  p_quad   text := '[[0.1,0.1],[0.5,0.1],[0.5,0.5],[0.1,0.45]]';
  p_s      text := '[[0,0],[0.5,0],[0.3,1],[0,1]]';
  -- {polygon, what shape_error says of it}
  shapes   text[] := array[
    -- ERROR_CASES; the 40 and 41 points of a circle are below.
    p_l, null,
    '[[0.1,0.5],[0.3,0.5],[0.3,0.3],[0.5,0.3],[0.5,0.1],[0.1,0.1]]', null,
    '[[0.1,0.1],[0.3,0.1],[0.5,0.1],[0.1,0.5]]', null,
    '[[0.1,0.1],[0.5,0.5]]', 'few',
    bow::text, 'crossing',
    '[[0.1,0.1],[0.3,0.3],[0.5,0.1],[0.5,0.5],[0.3,0.3],[0.1,0.5]]', 'crossing',
    '[[0.1,0.1],[0.5,0.1],[0.5,0.5],[0.3,0.1]]', 'crossing',
    '[[0.1,0.1],[0.5,0.1],[0.3,0.1],[0.3,0.4]]', 'crossing',
    '[[0.1,0.1],[0.5,0.1],[0.5,0.1001]]', 'small',
    -- At the limits of 'small': 0.005 x 0.005, then 1e-6 less, then half.
    '[[0,0],[0.005,0],[0.005,0.005],[0,0.005]]', null,
    '[[0,0],[0.004999,0],[0.004999,0.1],[0,0.1]]', 'small',
    '[[0,0],[0.005,0],[0,0.005]]', 'small',
    '[[0,0],[0.2,0.2],[0.4,0.4]]', 'crossing',
    -- What the page never sends.
    '[[0,0],[1.2,0],[0,0.4]]', 'range',
    '[[0,0],[0.4,-0.1],[0,0.4]]', 'range',
    '[[0,0],[0.4,0],[0.4,0],[0,0.4]]', 'repeat',
    '[[0,0],[0.4,0],[0.4000001,0],[0,0.4]]', 'repeat',
    '[[0,0],[0.4,0],[0,0.4],[0,0]]', 'repeat',
    '{"a": 1}', 'format',
    '[1,2,3]', 'format',
    '[[0,0],[0.4],[0,0.4]]', 'format',
    '[[0,0],["0.4",0],[0,0.4]]', 'format'];
  -- {what, shape, shape, area shared, overlap}; a shape is a polygon or
  -- [x, y, w, h].
  pairs    text[] := array[
    -- OVERLAP_CASES.
    'two boxes', '[0.1,0.1,0.4,0.4]', '[0.3,0.2,0.4,0.4]', '0.06', 'true',
    'boxes sharing an edge', '[0.1,0.1,0.4,0.4]', '[0.5,0.1,0.2,0.4]', '0', 'false',
    'L, box filling its notch', p_l, '[0.3,0.3,0.2,0.2]', '0', 'false',
    'L, box touching one corner', p_l, '[0.5,0.3,0.2,0.2]', '0', 'false',
    'L, box across its lower arm', p_l, '[0.2,0.4,0.2,0.2]', '0.01', 'true',
    'L, box inside it', p_l, '[0.15,0.15,0.1,0.1]', '0.01', 'true',
    'L, itself', p_l, p_l, '0.12', 'true',
    'L, a second L across it', p_l, '[[0.2,0.2],[0.6,0.2],[0.6,0.6],[0.4,0.6],[0.4,0.4],[0.2,0.4]]', '0.04', 'true',
    'U, box filling its slot', p_u, '[0.2,0.1,0.2,0.3]', '0', 'false',
    'U, box across an arm and the base', p_u, '[0.25,0.2,0.2,0.25]', '0.02', 'true',
    'triangle, box across its slope', p_tri, '[0.2,0.2,0.3,0.3]', '0.02', 'true',
    'slanted edge shared, extra corners rounded', p_lean,
    '[[0.2,0.1],[0.9,0.1],[0.9,0.8],[0.7,0.8],[0.533333,0.566667],[0.366667,0.333333]]', '0', 'false',
    'slanted edge shared, 1e-6 inside', '[[0.1,0.1],[0.8,0.1],[0.1,0.8]]',
    '[[0.799999,0.1],[0.8,0.1],[0.8,0.8],[0.1,0.8],[0.1,0.799999]]', '0.0000007', 'false',
    'strip of 4e-6', p_quad, '[0.49999,0.1,0.2,0.4]', '0.000004', 'false',
    'strip of 8e-6', p_quad, '[0.49998,0.1,0.2,0.4]', '0.000008', 'true',
    -- Of this file.
    'slanted edge crossed by 1e-6', p_s, '[[0.499999,0],[1,0],[1,1],[0.300001,1]]', '0.00000025', 'false',
    'slanted edge 1e-5 over', p_s, '[[0.49999,0],[1,0],[1,1],[0.29999,1]]', '0.00001', 'true',
    'a T seated in a U', '[[0,0],[0.6,0],[0.6,0.6],[0.4,0.6],[0.4,0.2],[0.2,0.2],[0.2,0.6],[0,0.6]]',
    '[[0.2,0.2],[0.4,0.2],[0.4,0.6],[0.8,0.6],[0.8,0.8],[0,0.8],[0,0.6],[0.2,0.6]]', '0', 'false',
    'polygons at one corner', '[[0,0],[0.4,0],[0.4,0.4]]', '[[0.4,0.4],[0.8,0.4],[0.8,0.8]]', '0', 'false',
    'boxes sharing 4.5e-6', '[0,0,0.5,0.5]', '[0.499991,0,0.5,0.5]', '0.0000045', 'false',
    'boxes sharing 5.5e-6', '[0,0,0.5,0.5]', '[0.499989,0,0.5,0.5]', '0.0000055', 'true'];
  -- {old code: new code} of O in turn, and what the save says: a rename, a
  -- swap of a stored code with a new one, a swap that puts all back.
  renames  text[] := array[
    '{"O1": "O9"}', '{"inserted": 1, "updated": 0, "deleted": 1}',
    '{"O9": "O2", "O2": "O1"}', '{"inserted": 1, "updated": 1, "deleted": 1}',
    '{"O1": "O2", "O2": "O1"}', '{"inserted": 0, "updated": 2, "deleted": 0}'];
  -- The bays of a drawing ($1) as a payload.
  q_cells  text := 'select jsonb_agg(jsonb_build_object(''code'', c.code, ''x'', c.x, ''y'', c.y, ''w'', c.w,
                      ''h'', c.h, ''qty'', c.area_m2, ''qty_manual'', c.qty_manual, ''poly'', c.poly) order by c.code)
    from cells c where c.layout_id = $1';
  -- Quantities and flags of a drawing ($1).
  q_qty    text := 'select string_agg(c.code || '':'' || c.area_m2 || '':'' || c.qty_manual, '','' order by c.code)
    from cells c where c.layout_id = $1';
  -- Everything the copy of a deck ($1) must carry.
  q_deck   text := 'select string_agg(concat_ws('':'', l.name, l.gs_area_split, c.code, c.x, c.y, c.w, c.h, c.area_m2,
                                                c.qty_manual, c.poly), '','' order by l.seq, c.code)
    from deck_layouts l left join cells c on c.layout_id = l.id where l.deck_id = $1';
  -- 50 x 40 six-point bays that tile: the side edges are bent by 0.003, to
  -- the other side ($1 = -1) in the first six rows.
  q_grid   text := 'select jsonb_agg(jsonb_build_object(
      ''code'', format(''P%s-%s'', a, b), ''qty'', 1, ''qty_manual'', true, ''poly'', jsonb_build_array(
        jsonb_build_array(0.01 + 0.019 * a, 0.01 + 0.024 * b),
        jsonb_build_array(0.01 + 0.019 * (a + 1), 0.01 + 0.024 * b),
        jsonb_build_array(0.01 + 0.019 * (a + 1) - s.bend, 0.022 + 0.024 * b),
        jsonb_build_array(0.01 + 0.019 * (a + 1), 0.01 + 0.024 * (b + 1)),
        jsonb_build_array(0.01 + 0.019 * a, 0.01 + 0.024 * (b + 1)),
        jsonb_build_array(0.01 + 0.019 * a + s.bend, 0.022 + 0.024 * b))) order by b, a)
    from generate_series(0, 49) a
    cross join generate_series(0, 39) b
    cross join lateral (select 0.003 * (case when (a + b) % 2 = 0 then 1 else -1 end)
                                     * (case when b < 6 then $1 else 1 end) as bend) s';
begin
  -- Columns and checks.
  if (select count(*) from information_schema.columns
      where table_schema = 'public' and column_name = 'poly' and table_name in ('cells', 'gt_zones')
        and data_type = 'jsonb' and is_nullable = 'YES') <> 2
     or not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'deck_layouts' and column_name = 'gs_area_split'
                      and is_nullable = 'NO' and column_default = 'false')
     or (select count(*) from pg_constraint where contype = 'c' and convalidated
           and conname in ('cells_poly_check', 'gt_zones_poly_check', 'deck_layouts_gs_area_split_check')) <> 3 then
    raise exception '0066: the columns poly / gs_area_split or their checks are missing';
  end if;
  if not has_column_privilege('authenticated', 'public.cells', 'poly', 'select')
     or not has_column_privilege('authenticated', 'public.gt_zones', 'poly', 'select')
     or not has_column_privilege('authenticated', 'public.deck_layouts', 'gs_area_split', 'select')
     or has_column_privilege('authenticated', 'public.cells', 'poly', 'insert, update')
     or has_column_privilege('authenticated', 'public.gt_zones', 'poly', 'insert, update')
     or has_column_privilege('authenticated', 'public.deck_layouts', 'gs_area_split', 'insert, update') then
    raise exception '0066: the new columns are not read-only for authenticated';
  end if;
  -- Functions: pinned, one overload, definer and grants as intended; the
  -- defaults a 5.0.0 call relies on.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proconfig @> array['search_path=public, pg_temp']
    and ((proname in ('create_deck_layout', 'update_deck_layout', 'save_layout_cells', 'gt_save_zones',
                      'copy_gt_drawing_to_deck', 'duplicate_deck', 'gt_copy_deck_zones')
          and prosecdef and has_function_privilege('authenticated', oid, 'execute')
          and not has_function_privilege('anon', oid, 'execute'))
      or (proname in ('shape_error', 'shape_round', 'shape_area', 'shape_edges', 'shape_common_area', 'shapes_overlap',
                      'shapes_first_overlap', 'layout_area_shares', 'layout_denominator')
          and not prosecdef and not has_function_privilege('authenticated', oid, 'execute')
          and not has_function_privilege('anon', oid, 'execute')));
  if n <> 16 or (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
                   and proname in ('create_deck_layout', 'update_deck_layout', 'save_layout_cells', 'gt_save_zones',
                                   'copy_gt_drawing_to_deck', 'duplicate_deck', 'gt_copy_deck_zones', 'shape_error',
                                   'shape_round', 'shape_area', 'shape_edges', 'shape_common_area', 'shapes_overlap',
                                   'shapes_first_overlap', 'layout_area_shares', 'layout_denominator')) <> 16 then
    raise exception '0066: % of the 16 functions are pinned, single and granted as intended', n;
  end if;
  if (select pronargdefaults from pg_proc
      where oid = 'public.create_deck_layout(uuid, text, numeric, text, boolean, numeric, boolean)'::regprocedure) <> 5
     or (select pronargdefaults from pg_proc
         where oid = 'public.update_deck_layout(uuid, text, boolean, numeric, boolean)'::regprocedure) <> 1 then
    raise exception '0066: a drawing function lost its defaults';
  end if;

  -- Geometry.
  for i in 1 .. cardinality(shapes) by 2 loop
    f := shape_error(shapes[i]::jsonb);
    if f is distinct from shapes[i + 1] then
      raise exception '0066: shape_error of % is % (expected %)', shapes[i], f, shapes[i + 1];
    end if;
  end loop;
  select jsonb_agg(jsonb_build_array(0.5 + 0.3 * cos(2 * pi() * a / 41), 0.5 + 0.3 * sin(2 * pi() * a / 41)) order by a)
    into res
  from generate_series(0, 40) a;
  if shape_error(null) is not null or shape_error(res) is distinct from 'many' or shape_error(res - 40) is not null then
    raise exception '0066: shape_error of null, 41 and 40 points is %, % and %',
      shape_error(null), shape_error(res), shape_error(res - 40);
  end if;
  if shape_area(p_l::jsonb) is distinct from 0.12 or shape_area(p_u::jsonb) is distinct from 0.1
     or shape_area(p_tri::jsonb) is distinct from 0.08 or shape_area(p_lean::jsonb) is distinct from 0.245
     or shape_area('[[0.1,0.5],[0.3,0.5],[0.3,0.3],[0.5,0.3],[0.5,0.1],[0.1,0.1]]') is distinct from 0.12
     or shape_area(null) is not null
     or shape_round('[[0.10000049,0.1],[0.5000001,0.1],[0.3333333,0.7000004]]')
        is distinct from '[[0.1,0.1],[0.5,0.1],[0.333333,0.7]]'::jsonb then
    raise exception '0066: shape_area gives % for the L and % for the U, or shape_round is off',
      shape_area(p_l::jsonb), shape_area(p_u::jsonb);
  end if;
  for i in 1 .. cardinality(pairs) by 5 loop
    -- In both orders, every polygon both ways round, a box also as its four
    -- corners: none of it may matter.
    with given as (
      select s.side, pairs[i + s.side]::jsonb as j from (values (1), (2)) s(side)
    ), drawn as (
      select b.side, b.box,
             case when b.box is null then b.j else jsonb_build_array(
               jsonb_build_array(b.x, b.y), jsonb_build_array(b.x + b.w, b.y),
               jsonb_build_array(b.x + b.w, b.y + b.h), jsonb_build_array(b.x, b.y + b.h)) end as corners
      from (select a.side, a.j, a.box, (a.box ->> 0)::numeric as x, (a.box ->> 1)::numeric as y,
                   (a.box ->> 2)::numeric as w, (a.box ->> 3)::numeric as h
            from (select j.side, j.j, case when jsonb_typeof(j.j -> 0) = 'number' then j.j end as box from given j) a) b
    ), forms as (
      select w.side, (m.box ->> 0)::numeric as x, (m.box ->> 1)::numeric as y, (m.box ->> 2)::numeric as w,
             (m.box ->> 3)::numeric as h, m.poly
      from drawn w
      cross join lateral (
        select w.box as box, null::jsonb as poly where w.box is not null
        union all
        select null::jsonb, w.corners
        union all
        select null::jsonb, (select jsonb_agg(e.v order by e.ord desc)
                             from jsonb_array_elements(w.corners) with ordinality e(v, ord))
      ) m
    )
    select count(*) filter (where shapes_overlap(a.x, a.y, a.w, a.h, a.poly, b.x, b.y, b.w, b.h, b.poly)
                                  is distinct from pairs[i + 4]::boolean),
           max(abs(shape_common_area(shape_edges(a.x, a.y, a.w, a.h, a.poly), shape_edges(b.x, b.y, b.w, b.h, b.poly))
                   - pairs[i + 3]::float8))
      into n, v
    from forms a join forms b on b.side <> a.side;
    if n is distinct from 0 or v is null or v > (case when pairs[i + 3] = '0' then 1e-6 else 1e-9 end) then
      raise exception '0066: «%»: % ways round do not answer %, the shared area is off by up to %',
        pairs[i], n, pairs[i + 4], v;
    end if;
  end loop;
  -- Shares: the residue on the largest, of equal ones on the lowest code in
  -- byte order; equal shares when no bay has an area; a tiny total over many
  -- bays never leaves one below zero.
  if layout_area_shares(100, array[1, 1, 1], array[false, false, false], array[0, 0, 0], array['a', 'B', 'C'])
       is distinct from array[33.333, 33.334, 33.333]
     or layout_area_shares(100, array[1, 1, 2], array[true, false, false], array[40, 0, 0], array['a', 'b', 'c'])
        is distinct from array[40, 20, 40]::numeric[]
     or layout_area_shares(100, array[1], array[true], array[40], array['a']) is distinct from array[40]::numeric[]
     or layout_area_shares(100, array[0, 0, 0, 0], array[false, true, false, false], array[0, 0, 0, 0],
                           array['d', 'a', 'c', 'b']) is distinct from array[33.333, 0, 33.333, 33.334]
     or (select sum(o.q) <> 1 or min(o.q) < 0
         from unnest(layout_area_shares(1, array_fill(1::numeric, array[1500]), array_fill(false, array[1500]),
                                        array_fill(0::numeric, array[1500]),
                                        array(select a::text from generate_series(1, 1500) a))) o(q)) then
    raise exception '0066: layout_area_shares does not follow the split rule';
  end if;

  begin
    for i in 1 .. 2 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0066_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0066_probe_' || i || '_' || suffix, '0066 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;

    -- The fixture, as the admin.
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true);
    insert into projects (name, code) values ('0066 probe', '__0066_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, ids[2]);
    insert into works (project_id, seq, name, kind, weight, counts)
    values (prj, 1, 'W', 'bays', 1, true) returning id into wk;
    insert into decks (project_id, seq, name, code, total_area_m2) values (prj, 1, 'D', '__0066_D', 100)
    returning id into d;
    insert into work_decks (work_id, deck_id, weight) values (wk, d, 1);
    select l.id into la from deck_layouts l where l.deck_id = d;
    insert into deck_stages (work_id, deck_id, seq, name, color, weight) values (wk, d, 1, 'S1', '#fadb14', 1);

    -- A: a 5.0.0 payload (no `poly`), then an L and a bay in its notch. The
    -- box is the server's, whatever is sent; points are rounded.
    perform set_config('role', 'authenticated', true);
    perform save_layout_cells(la, '[{"code": "R1", "x": 0.5, "y": 0, "w": 0.5, "h": 0.5, "qty": 10},
                                    {"code": "R2", "x": 0.5, "y": 0.5, "w": 0.5, "h": 0.5, "qty": 10}]'::jsonb,
                              '{}'::jsonb, null, 'manual');
    res := save_layout_cells(la, jsonb_build_array(
      jsonb_build_object('code', 'R1', 'x', 0.5, 'y', 0, 'w', 0.5, 'h', 0.5, 'qty', 10, 'poly', null),
      jsonb_build_object('code', 'R2', 'x', 0.5, 'y', 0.5, 'w', 0.5, 'h', 0.5, 'qty', 10, 'poly', null),
      jsonb_build_object('code', 'L1', 'x', 9, 'w', -1, 'qty', 12,
                         'poly', jsonb_set(p_l::jsonb, '{1,0}', '0.5000001')),
      jsonb_build_object('code', 'N1', 'x', 0.3, 'y', 0.3, 'w', 0.2, 'h', 0.2, 'qty', 4, 'poly', null)));
    perform set_config('role', me::text, true);
    if res is distinct from '{"inserted": 2, "updated": 0, "deleted": 0}'::jsonb
       or not exists (select 1 from cells c where c.layout_id = la and c.code = 'L1' and c.poly = p_l::jsonb
                      and (c.x, c.y, c.w, c.h) = (0.1, 0.1, 0.4, 0.4))
       or (select count(*) from cells c where c.layout_id = la and c.poly is null) <> 3
       or layout_denominator(la) <> 36 then
      raise exception '0066: saving an L and a bay in its notch gave %, or the L is not stored as drawn', res;
    end if;

    -- O: two bays that already overlap keep saving, with a new shape beside.
    perform set_config('role', 'authenticated', true);
    lo := create_deck_layout(d, 'O', 0, 'manual');
    perform set_config('role', me::text, true);
    insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual)
    values (d, lo, 'O1', 0, 0, 0.5, 0.5, 1, true), (d, lo, 'O2', 0.4, 0.4, 0.5, 0.5, 1, true);
    perform set_config('role', 'authenticated', true);
    res := save_layout_cells(lo, '[{"code": "O1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 2, "poly": null},
      {"code": "O2", "x": 0.4, "y": 0.4, "w": 0.5, "h": 0.5, "qty": 2, "poly": null},
      {"code": "O3", "qty": 2, "poly": [[0.6, 0], [1, 0], [1, 0.3]]}]'::jsonb);
    perform set_config('role', me::text, true);
    if res is distinct from '{"inserted": 1, "updated": 2, "deleted": 0}'::jsonb then
      raise exception '0066: a drawing with an old overlap saved as %', res;
    end if;
    -- Codes that change over it, the shapes staying where they are.
    execute q_cells into base_o using lo;
    for i in 1 .. cardinality(renames) by 2 loop
      execute q_cells into res using lo;
      select jsonb_agg(e || jsonb_build_object('code', coalesce(renames[i]::jsonb ->> (e ->> 'code'), e ->> 'code')))
        into res
      from jsonb_array_elements(res) e;
      perform set_config('role', 'authenticated', true);
      res := save_layout_cells(lo, res);
      perform set_config('role', me::text, true);
      if res is distinct from renames[i + 1]::jsonb then
        raise exception '0066: the codes % over an old overlap saved as %', renames[i], res;
      end if;
    end loop;
    execute q_cells into res using lo;
    if res is distinct from base_o then
      raise exception '0066: O holds % after its codes came back (expected %)', res, base_o;
    end if;

    -- G: the GS types quantities; G1, a triangle, gets progress.
    perform set_config('role', 'authenticated', true);
    lg := create_deck_layout(d, 'G', 0, 'area', true, 50);
    ls := create_deck_layout(d, 'S', 0, 'area', true, 100, true);
    le := create_deck_layout(d, 'E', 0, 'area', true, 10, true);
    lp := create_deck_layout(d, 'P', 0, 'manual', false, null, true);
    perform set_config('role', me::text, true);
    if (select string_agg(l.name || ':' || l.gs_area_split, ',' order by l.seq) from deck_layouts l
        where l.id in (lg, ls, le, lp)) is distinct from 'G:false,S:true,E:true,P:false'
       or layout_denominator(le) <> 10 or layout_weight_qty(le) <> 10 or layout_denominator(lg) <> 0 then
      raise exception '0066: a new drawing got the wrong area split, or an empty one is not measured by its total';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', ids[2], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[2]::text, true),
            set_config('role', 'authenticated', true);
    perform save_layout_cells(lg, '[{"code": "G1", "qty": 20, "poly": [[0, 0], [0.4, 0], [0, 0.4]]},
      {"code": "G2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.5, "qty": 10, "poly": null}]'::jsonb);
    -- S: what the GS sends as quantities is ignored.
    perform save_layout_cells(ls, '[
      {"code": "S1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 999, "qty_manual": true, "poly": null},
      {"code": "S2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.25, "poly": null}]'::jsonb);
    insert into cell_states (cell_id, work_id, deck_id, stage_id)
    select c.id, wk, d, t.id
    from cells c join deck_stages t on t.layout_id = c.layout_id and t.work_id = wk
    where (c.layout_id, c.code) in ((lg, 'G1'), (ls, 'S1'));
    get diagnostics n = row_count;
    perform set_config('role', me::text, true);
    execute q_qty into f using lg;
    execute q_qty into g using ls;
    if n <> 2 or f is distinct from 'G1:20.000:true,G2:10.000:true'
       or g is distinct from 'S1:66.667:false,S2:33.333:false' then
      raise exception '0066: % states written; the GS drawings hold % and %', n, f, g;
    end if;

    -- The admin types S1; then the GS adds a triangle, sending other numbers:
    -- S1 keeps its 40 and its progress, the others share the rest.
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true),
            set_config('role', 'authenticated', true);
    perform save_layout_cells(ls, '[
      {"code": "S1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 40, "qty_manual": true, "poly": null},
      {"code": "S2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.25, "qty": 7, "qty_manual": false, "poly": null}]'::jsonb);
    perform set_config('role', me::text, true);
    execute q_qty into f using ls;
    perform set_config('request.jwt.claims', json_build_object('sub', ids[2], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[2]::text, true),
            set_config('role', 'authenticated', true);
    perform save_layout_cells(ls, '[
      {"code": "S1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 5, "qty_manual": false, "poly": null},
      {"code": "S2", "x": 0.5, "y": 0, "w": 0.5, "h": 0.25, "qty": 5, "qty_manual": true, "poly": null},
      {"code": "S3", "qty": 5, "poly": [[0, 0.5], [0.5, 0.5], [0, 1]]}]'::jsonb);
    perform set_config('role', me::text, true);
    execute q_qty into g using ls;
    if f is distinct from 'S1:40.000:true,S2:60.000:false'
       or g is distinct from 'S1:40.000:true,S2:30.000:false,S3:30.000:false'
       or layout_denominator(ls) <> 100
       or not exists (select 1 from cell_states cs join cells c on c.id = cs.cell_id
                      where c.layout_id = ls and c.code = 'S1' and cs.stage_id is not null) then
      raise exception '0066: the area split gave % after the admin and % after the GS, or S1 lost its progress', f, g;
    end if;

    -- A new total, by the call of 5.0.0 (four names): the split stays.
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true),
            set_config('role', 'authenticated', true);
    perform update_deck_layout(p_layout => ls, p_name => 'S', p_gs_edit => true, p_gs_ceiling_qty => 70);
    perform set_config('role', me::text, true);
    execute q_qty into f using ls;
    if f is distinct from 'S1:40.000:true,S2:15.000:false,S3:15.000:false'
       or not (select l.gs_area_split from deck_layouts l where l.id = ls) then
      raise exception '0066: a total of 70 gave %, or the split went off', f;
    end if;

    -- T: the residue stays on the lowest code, whatever the order of the
    -- payload; saving again and a new name write no bay (ctid).
    perform set_config('role', 'authenticated', true);
    lt := create_deck_layout(d, 'T', 0, 'area', true, 100, true);
    res := '[{"code": "a1", "x": 0, "y": 0, "w": 0.3, "h": 0.3, "poly": null},
             {"code": "C1", "x": 0.3, "y": 0, "w": 0.3, "h": 0.3, "poly": null},
             {"code": "B1", "x": 0.6, "y": 0, "w": 0.3, "h": 0.3, "poly": null}]';
    perform save_layout_cells(lt, res);
    perform set_config('role', me::text, true);
    select string_agg(c.code || ':' || c.area_m2 || ':' || c.ctid, ',' order by c.id) into f
    from cells c where c.layout_id = lt;
    perform set_config('role', 'authenticated', true);
    res := save_layout_cells(lt, jsonb_build_array(res -> 1, res -> 2, res -> 0));
    perform update_deck_layout(p_layout => lt, p_name => 'T2', p_gs_edit => true, p_gs_ceiling_qty => null);
    perform set_config('role', me::text, true);
    select string_agg(c.code || ':' || c.area_m2 || ':' || c.ctid, ',' order by c.id) into g
    from cells c where c.layout_id = lt;
    if res is distinct from '{"inserted": 0, "updated": 0, "deleted": 0}'::jsonb or g is distinct from f
       or (select count(*) from cells c where c.layout_id = lt
             and c.area_m2 = case when c.code = 'B1' then 33.334 else 33.333 end) <> 3 then
      raise exception '0066: three equal bays hold %, then % after another order (%) and a new name', f, g, res;
    end if;

    -- Z: bays without an area, as rows older than 0064 may be.
    perform set_config('role', 'authenticated', true);
    lz := create_deck_layout(d, 'Z', 0, 'area', true, 10, true);
    perform set_config('role', me::text, true);
    insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2)
    values (d, lz, 'Z1', 0, 0, 0, 0.1, 0), (d, lz, 'Z2', 0, 0, 0.1, 0, 0);
    perform set_config('role', 'authenticated', true);
    perform update_deck_layout(p_layout => lz, p_name => 'Z', p_gs_edit => true, p_gs_ceiling_qty => 11);
    perform set_config('role', me::text, true);
    execute q_qty into f using lz;
    if f is distinct from 'Z1:5.500:false,Z2:5.500:false' then
      raise exception '0066: two bays without an area share 11 as %', f;
    end if;

    -- A package drawing that takes A's shapes, one zone with progress.
    update deck_layouts set image_path = prj || '/' || d || '/' || la || '.png', image_w = 200, image_h = 100
    where id = la;
    insert into gt_contractors (name) values ('0066 probe C ' || suffix) returning id into uid;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, uid, '__0066_K_' || suffix, '0066 probe K', current_date, current_date + 30) returning id into k;
    insert into gt_drawings (id, package_id, seq, name) values (gd, k, 1, 'GD');
    perform set_config('role', 'authenticated', true);
    n := gt_copy_deck_zones(gd, d, la);
    lb := copy_gt_drawing_to_deck(d, gd, 'Back');
    perform set_config('role', me::text, true);
    select string_agg(concat_ws(':', c.code, c.x, c.y, c.w, c.h, c.poly), ',' order by c.code) into msg
    from cells c where c.layout_id = la;
    select string_agg(concat_ws(':', z.code, z.x, z.y, z.w, z.h, z.poly), ',' order by z.code) into f
    from gt_zones z where z.drawing_id = gd;
    select string_agg(concat_ws(':', c.code, c.x, c.y, c.w, c.h, c.poly), ',' order by c.code) into g
    from cells c where c.layout_id = lb;
    if n <> 4 or f is distinct from msg or g is distinct from msg then
      raise exception '0066: A holds %, its copy in the package % and the copy back %', msg, f, g;
    end if;
    insert into gt_items (package_id, parent_id, seq, name, weight, mode, drawing_id)
    values (k, null, 1, 'I', 1, 'zones', gd) returning id into gi;
    insert into gt_steps (package_id, item_id, seq, name, weight, color) values (k, gi, 1, 'S1', 1, '#FF0000')
    returning id into gs1;
    update gt_zones z set item_id = gi where z.drawing_id = gd and z.code = 'L1';
    insert into gt_zone_events (package_id, zone_id, zone_code, item_id, batch_id, to_step_id, to_step_name, from_seq,
                                to_seq, area_m2, work_date)
    select k, z.id, z.code, gi, gen_random_uuid(), gs1, 'S1', 0, 1, z.area_m2, current_date
    from gt_zones z where z.drawing_id = gd and z.code = 'L1';

    -- Refusals: {caller, statement, message}, all P0001; none changes
    -- anything.
    execute q_cells into base_a using la;
    execute q_cells into base_o using lo;
    execute q_cells into base_g using lg;
    execute q_cells into base_s using ls;
    select jsonb_agg(jsonb_build_object('id', z.id, 'code', z.code, 'x', z.x, 'y', z.y, 'w', z.w, 'h', z.h,
                                        'area_m2', z.area_m2, 'area_manual', z.area_manual, 'item_id', z.item_id,
                                        'poly', z.poly) order by z.code) into base_z
    from gt_zones z where z.drawing_id = gd;
    calls := array[
      -- A page older than the shapes.
      '1', format('select save_layout_cells(%L, %L::jsonb)', la,
                  (select jsonb_agg(e - 'poly') from jsonb_array_elements(base_a) e)), stale,
      '2', format('select save_layout_cells(%L, %L::jsonb)', lg,
                  (select jsonb_agg(e - 'poly') from jsonb_array_elements(base_g) e)), stale,
      '1', format('select save_layout_cells(%L, %L::jsonb)', le,
                  '[{"code": "E1", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "qty": 5, "qty_manual": true}]'),
      'Bản vẽ chia khối lượng theo diện tích. Tải lại trang rồi lưu lại.',
      '1', format('select gt_save_zones(%L, %L::jsonb)', gd,
                  (select jsonb_agg(e - 'poly') from jsonb_array_elements(base_z) e)), stale,
      -- Shapes that are none.
      '1', format('select save_layout_cells(%L, %L::jsonb)', lo,
                  base_o || jsonb_build_object('code', 'X1', 'qty', 1, 'poly', bow)), 'Ô X1: hình vẽ không hợp lệ',
      '1', format('select save_layout_cells(%L, %L::jsonb)', lo,
                  base_o || jsonb_build_object('code', 'X1', 'qty', 1, 'poly', 'x')), 'Ô X1: hình vẽ không hợp lệ',
      '1', format('select gt_save_zones(%L, %L::jsonb)', gd,
                  base_z || jsonb_build_object('code', 'X1', 'area_m2', 1, 'poly', bow)),
      'Hình vẽ zone «X1» không hợp lệ',
      -- Overlaps: a new bay, a reshaped one, two new ones, a zone.
      '1', format('select save_layout_cells(%L, %L::jsonb)', la, base_a || jsonb_build_object(
                    'code', 'X1', 'x', 0.2, 'y', 0.2, 'w', 0.05, 'h', 0.05, 'qty', 1, 'poly', null)),
      'Ô X1 chồng lên ô L1',
      -- A second bay exactly on a stored one is new, not renamed.
      '1', format('select save_layout_cells(%L, %L::jsonb)', lo,
                  base_o || jsonb_build_array((base_o -> 0) || '{"code": "X1"}'::jsonb)), 'Ô X1 chồng lên ô O1',
      '1', format('select save_layout_cells(%L, %L::jsonb)', lo,
                  (select jsonb_agg(case when e ->> 'code' = 'O1' then e || '{"w": 0.51}'::jsonb else e end)
                   from jsonb_array_elements(base_o) e)), 'Ô O1 chồng lên ô O2',
      '1', format('select save_layout_cells(%L, %L::jsonb)', lo, base_o
                    || jsonb_build_object('code', 'X1', 'qty', 1, 'poly', '[[0, 0.6], [0.3, 0.6], [0, 1]]'::jsonb)
                    || jsonb_build_object('code', 'X2', 'qty', 1, 'poly', '[[0, 1], [0.3, 1], [0, 0.6]]'::jsonb)),
      'Ô X2 chồng lên ô X1',
      '1', format('select gt_save_zones(%L, %L::jsonb)', gd, base_z || jsonb_build_object(
                    'code', 'X1', 'area_m2', 1, 'poly', '[[0.2, 0.2], [0.4, 0.2], [0.2, 0.4]]'::jsonb)),
      'Zone X1 chồng lên zone L1',
      -- Progress keeps the shape, inside the same box too.
      '2', format('select save_layout_cells(%L, %L::jsonb)', lg,
                  (select jsonb_agg(case when e ->> 'code' = 'G1'
                                         then e || '{"poly": [[0, 0], [0.4, 0], [0.4, 0.4]]}'::jsonb else e end)
                   from jsonb_array_elements(base_g) e)), 'Ô G1 đã có tiến độ, không sửa hình được',
      '2', format('select save_layout_cells(%L, %L::jsonb)', lg,
                  (select jsonb_agg(case when e ->> 'code' = 'G1' then e || '{"poly": null}'::jsonb else e end)
                   from jsonb_array_elements(base_g) e)), 'Ô G1 đã có tiến độ, không sửa hình được',
      -- The code of a bay with progress does not go to another shape.
      '2', format('select save_layout_cells(%L, %L::jsonb)', lg,
                  (select jsonb_agg(e || jsonb_build_object('code', case e ->> 'code' when 'G1' then 'G2' else 'G1' end))
                   from jsonb_array_elements(base_g) e)), 'Ô G1 đã có tiến độ, không sửa hình được',
      '1', format('select gt_save_zones(%L, %L::jsonb)', gd,
                  (select jsonb_agg(case when e ->> 'code' = 'L1'
                                         then e || '{"poly": [[0.1, 0.1], [0.5, 0.1], [0.1, 0.5]]}'::jsonb else e end)
                   from jsonb_array_elements(base_z) e)),
      'Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: L1',
      -- Typed bays that do not fit the shared total.
      '1', format('select save_layout_cells(%L, %L::jsonb)', ls,
                  (select jsonb_agg(case when e ->> 'code' = 'S1' then e || '{"qty": 80}'::jsonb else e end)
                   from jsonb_array_elements(base_s) e)),
      'Tổng khối lượng nhập tay (80) vượt tổng khối lượng bản vẽ (70)',
      '1', format('select update_deck_layout(%L, %L, true, 30)', ls, 'S'),
      'Tổng khối lượng nhập tay (40) vượt tổng khối lượng bản vẽ (30)'];
    for i in 1 .. cardinality(calls) by 3 loop
      uid := ids[calls[i]::int];
      perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', uid::text, true),
              set_config('role', 'authenticated', true);
      st := null;
      msg := null;
      begin
        execute calls[i + 1];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      perform set_config('role', me::text, true);
      if st is distinct from 'P0001' or msg is distinct from calls[i + 2] then
        raise exception '0066: caller % ran % and got % % (expected %)', calls[i], calls[i + 1], st, msg, calls[i + 2];
      end if;
    end loop;

    -- The unchanged zones save (progress included), with a new triangle.
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true),
            set_config('role', 'authenticated', true);
    res := gt_save_zones(gd, base_z || jsonb_build_object('code', 'T1', 'area_m2', 3,
                                                          'poly', '[[0, 0.5], [0.4, 0.5], [0, 1]]'::jsonb));
    -- S leaves the GS: mode 'area', total = the shared one, S1 still typed.
    -- G starts sharing: its bays were all typed, so none is exempt.
    perform update_deck_layout(ls, 'S', false, null);
    perform update_deck_layout(lg, 'G', true, null, true);
    perform set_config('role', me::text, true);
    if res is distinct from '{"inserted": 1, "updated": 0, "deleted": 0}'::jsonb
       or not exists (select 1 from gt_zones z where z.drawing_id = gd and z.code = 'T1'
                      and (z.x, z.y, z.w, z.h) = (0, 0.5, 0.4, 0.5)
                      and z.poly = '[[0, 0.5], [0.4, 0.5], [0, 1]]'::jsonb) then
      raise exception '0066: saving the zones with a new triangle gave %', res;
    end if;
    execute q_qty into f using ls;
    execute q_qty into g using lg;
    if f is distinct from 'S1:40.000:true,S2:15.000:false,S3:15.000:false'
       or g is distinct from 'G1:12.121:false,G2:37.879:false'
       or (select concat_ws(':', l.gs_edit, l.gs_area_split, l.qty_mode, l.total_qty)
           from deck_layouts l where l.id = ls) is distinct from 'f:f:area:70.000'
       or layout_denominator(ls) <> 70 or layout_denominator(lg) <> 50 then
      raise exception '0066: S left the GS with % and G started sharing with %', f, g;
    end if;

    -- A copy of the deck: every shape, quantity and split.
    perform set_config('role', 'authenticated', true);
    dc := duplicate_deck(d, 'DC', '__0066_DC');
    perform set_config('role', me::text, true);
    execute q_deck into f using d;
    execute q_deck into g using dc;
    if f is null or g is distinct from f then
      raise exception '0066: the deck holds % and its copy %', f, g;
    end if;

    -- 300 reshaped polygons on a drawing of 2000, within 5 s.
    execute q_grid into res using 1;
    perform set_config('role', 'authenticated', true);
    perform save_layout_cells(lp, res);
    perform set_config('role', me::text, true);
    execute q_grid into res using -1;
    perform set_config('role', 'authenticated', true);
    t0 := clock_timestamp();
    res := save_layout_cells(lp, res);
    v := extract(epoch from clock_timestamp() - t0);
    perform set_config('role', me::text, true);
    if res is distinct from '{"inserted": 0, "updated": 300, "deleted": 0}'::jsonb or v > 5 then
      raise exception '0066: 300 reshaped bays of 2000 saved as % in % s', res, v;
    end if;
    set constraints all immediate;

    raise exception using errcode = 'SLPRB', message = '0066 probe rolled back';
  exception when sqlstate 'SLPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0066: the probe caller outlived its rollback';
  end if;
end $$;
