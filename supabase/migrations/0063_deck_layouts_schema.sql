-- 0063: Sàn -- many drawings (layouts) per deck, schema (spec
-- 2026-12-17-rv8-goithau-san R8-SAN-1..14, R8-RUL-1..4; contract-rel5
-- §1.1-§1.3, §1.5, §1.6, §2.3-§2.6, rulings CR5-3..CR5-7, CR5-18, CR5-19,
-- CR5-21).
--
-- A deck holds one or more drawings ("bản vẽ", `deck_layouts`) between the
-- deck and its cells: each with its own image, quantity, way of splitting
-- that quantity over its cells, and an optional right for the GS to draw
-- cells on it. Progress of a (work, deck) is the weighted sum of its
-- layouts' progress, with one weight per (work, layout) (`work_layouts`,
-- summing to 1 per (work, deck)). Cell codes are unique per layout. Plan
-- zones and KPI plan windows belong to one layout. Every existing deck gets
-- one layout holding its drawing, quantity and cells, at weight 1 for every
-- work containing it: every % reads exactly as before. The functions the
-- client writes through are NOT here: 0064.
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
-- 0063 needs 0001-0060 (decks, cells, zones, zone_cells, stage_plans of
-- 0033, work_decks of 0024, cell_states and cell_events, the `drawings`
-- bucket and its policies of 0009/0010) and 0061/0062 applied before it.
-- cells is published for realtime with REPLICA IDENTITY FULL (0015/0016):
-- the layout_id backfill writes one full-row WAL record per cell, once.
--
-- ---------------------------------------------------------------------------
-- Rules that live in the tables and triggers, whoever writes
-- ---------------------------------------------------------------------------
--   * Every deck has at least one layout: an inserted deck is seeded with
--     'Bản vẽ 1' (decks_seed_layout); 0064 refuses to delete the last one.
--   * A row of cells / zones / stage_plans written without layout_id (the
--     4.1.0 client) takes the deck's only layout; on a deck with two or
--     more layouts it is refused (fill_layout_id). The composite foreign
--     keys (layout_id, deck_id) prove a given layout is of the row's deck.
--   * A zone holds cells of its own layout only (zone_cells_assert_layout).
--   * A work joining a deck gets one weight per layout, the layouts'
--     quantity shares (work_decks_seed_layout_weights, CR5-19); the weights
--     of a (work, deck) sum to 1 within 0.00001, checked at commit
--     (work_layouts_assert_sum, CR5-21).
--   * The legacy drawing and area columns of decks are frozen for client
--     writes (decks_guard_layout_columns keys on current_user =
--     'authenticated': definer functions run as the owner and pass).
--     decks.total_area_m2 is kept = round(Σ layout denominators, 2) by 0064
--     (deck_sync_total), for legacy readers.
--   * deck_layouts and work_layouts are read-only for clients: written only
--     by the definer functions of 0064 and the definer triggers here.
--   * cells: cells_admin_all (0006) is kept for reads; client writes are
--     revoked (INSERT, UPDATE, DELETE from authenticated and anon). Cells
--     are written only by the 0064 definer functions (save_layout_cells,
--     delete_deck_layout, the copies, duplicate_deck) and by cascades.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed (4.1.0) app
-- ---------------------------------------------------------------------------
--   * Reads of decks, cells, zones, stage_plans are unchanged (one layout per
--     deck, its quantity = the old deck area).
--   * The cells upsert on (deck_id, code) fails with 42P10 (no such unique
--     any more) before the old syncCells reaches its delete: nothing lost.
--     Every other client write of cells is refused (42501, grants revoked).
--   * KPI plan windows refused: the stage_plans upsert on (stage_id) fails
--     with 42P10 (CR5-3). Clearing an override by stage still works; after
--     the deploy a stale 4.1.0 tab clears it for every layout of that stage
--     -- retype to recover.
--   * Updating a deck's drawing or area columns is refused with «Sàn đã
--     chuyển sang nhiều bản vẽ: tải lại trang để dùng bản mới».
--   * Uploading a drawing to '{projectId}/{deckId}.png' is refused by the
--     storage policies (a new image lives at
--     '{projectId}/{deckId}/{layoutId}.png'); the stored file is never
--     overwritten (CR5-6).
--   * Deck, zone, zone_cells and work_decks inserts keep working (seed and
--     fill triggers, CR5-7). GS progress (cell_states) is untouched.

-- db push runs the file in one extended-protocol transaction without a transaction block, where
-- SET LOCAL and LOCK TABLE are refused or ignored; inside a DO block both hold until commit.
do $$ begin perform set_config('lock_timeout', '10s', true); end $$;
-- No deck or work_decks row may appear or change between the snapshot and
-- the proof (a deck inserted meanwhile would have no layout).
do $$ begin lock table decks, work_decks in share row exclusive mode; end $$;

-- ---------------------------------------------------------------------------
-- 1. Tables (no triggers yet)
-- ---------------------------------------------------------------------------
create table deck_layouts (
  id             uuid primary key default gen_random_uuid(),
  deck_id        uuid not null references decks on delete cascade,
  seq            int  not null constraint deck_layouts_seq_check check (seq >= 1),
  name           text not null constraint deck_layouts_name_check
                   check (name = btrim(name) and name <> '' and length(name) <= 100),
  image_path     text,                 -- '{projectId}/{deckId}/{layoutId}.png'; migrated rows keep '{projectId}/{deckId}.png'
  image_w        int,
  image_h        int,
  drawing_name   text,
  drawing_page   int,
  total_qty      numeric(14,3) not null default 0
                   constraint deck_layouts_total_qty_check check (total_qty >= 0 and total_qty <= 999999999.999),
  qty_mode       text not null default 'area'
                   constraint deck_layouts_qty_mode_check check (qty_mode in ('area', 'even', 'manual')),
  gs_edit        boolean not null default false,
  gs_ceiling_qty numeric(14,3) constraint deck_layouts_gs_ceiling_check check (gs_ceiling_qty > 0 and gs_ceiling_qty <= 999999999.999),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint deck_layouts_gs_ceiling_needed check (not gs_edit or gs_ceiling_qty is not null),
  constraint deck_layouts_id_deck_key unique (id, deck_id),
  constraint deck_layouts_deck_seq_key unique (deck_id, seq) deferrable initially deferred
);
create unique index deck_layouts_name_key on deck_layouts (deck_id, lower(name));

create table work_layouts (
  work_id   uuid not null,
  deck_id   uuid not null,
  layout_id uuid not null,
  weight    numeric(12,10) not null constraint work_layouts_weight_check check (weight >= 0 and weight <= 1),
  primary key (work_id, layout_id),
  constraint work_layouts_work_deck_fkey foreign key (work_id, deck_id) references work_decks (work_id, deck_id) on delete cascade,
  constraint work_layouts_layout_fkey foreign key (layout_id, deck_id) references deck_layouts (id, deck_id) on delete cascade
);
create index work_layouts_layout_id_idx on work_layouts (layout_id);
create index work_layouts_deck_id_idx on work_layouts (work_id, deck_id);

comment on table deck_layouts is
  'One drawing (bản vẽ) of a deck: image, quantity (total_qty), how it splits over its cells (qty_mode) and whether a GS may draw cells on it (gs_edit, under gs_ceiling_qty). Denominator: gs_edit -> Σ cells.area_m2 of the layout, else total_qty. Written only by the 0064 functions and the 0063 triggers.';
comment on table work_layouts is
  'Weight of a layout in the progress of a (work, deck); the weights of a (work, deck) sum to 1 (checked at commit). Written only by the 0064 functions and the 0063 triggers.';

-- ---------------------------------------------------------------------------
-- 2. Backfill: one layout per deck (§2.5 steps 1-2)
-- ---------------------------------------------------------------------------
-- The snapshot the proof (step 5) compares against, taken before any row
-- changes.
create temp table tmp_deck_before on commit drop as
select d.id as deck_id,
       (select count(*) from cells c where c.deck_id = d.id)::int as cells,
       (select coalesce(sum(c.area_m2), 0) from cells c where c.deck_id = d.id) as area,
       d.total_area_m2 as total,
       (select count(*) from zones z where z.deck_id = d.id)::int as zones,
       (select count(*) from stage_plans sp where sp.deck_id = d.id)::int as plans
from decks d;

-- A deck area the layout quantity cannot hold (decks.total_area_m2 has no
-- range check of its own) stops the migration naming the decks, rather
-- than as a bare check violation on deck_layouts.
do $$
declare
  v_bad text;
begin
  select string_agg(format('%s (%s): %s', d.name, d.code, d.total_area_m2), '; ' order by d.name, d.id)
    into v_bad
  from decks d
  where d.total_area_m2 < 0 or d.total_area_m2 > 999999999.999;
  if v_bad is not null then
    raise exception '0063: deck area outside 0..999999999.999, fix it before migrating: %', v_bad;
  end if;
end $$;

insert into deck_layouts (deck_id, seq, name, image_path, image_w, image_h, drawing_name, drawing_page, total_qty,
                          qty_mode, gs_edit)
select d.id, 1, btrim(left(coalesce(nullif(btrim(d.drawing_name), ''), 'Bản vẽ 1'), 100)),
       d.image_path, d.image_w, d.image_h, d.drawing_name, d.drawing_page, d.total_area_m2, 'area', false
from decks d;

-- ---------------------------------------------------------------------------
-- 3. cells, zones, stage_plans: layout_id, backfilled, then constrained
-- ---------------------------------------------------------------------------
-- No id, code, geometry or area_m2 changes. cells and zones carry no
-- trigger at this point; stage_plans_assert_consistent re-checks unchanged
-- columns and passes; stage_plans_set_updated_at is held so updated_at stays
-- the admin's.
alter table cells add column layout_id uuid, add column qty_manual boolean not null default false;
update cells c set layout_id = l.id from deck_layouts l where l.deck_id = c.deck_id;
alter table cells alter column layout_id set not null,
  add constraint cells_layout_fkey foreign key (layout_id, deck_id) references deck_layouts (id, deck_id) on delete cascade;

-- The unique (deck_id, code) of 0001 (default name cells_deck_id_code_key),
-- found by its columns rather than trusted by name.
do $$
declare
  v_name text;
begin
  select c.conname into v_name
  from pg_constraint c
  where c.conrelid = 'public.cells'::regclass and c.contype = 'u'
    and (select array_agg(a.attname::text order by k.ord)
           from unnest(c.conkey) with ordinality k(attnum, ord)
           join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum)
        = array['deck_id', 'code'];
  if v_name is null then
    raise exception '0063: cells has no unique (deck_id, code) to replace';
  end if;
  execute format('alter table cells drop constraint %I', v_name);
end $$;
alter table cells add constraint cells_layout_id_code_key unique (layout_id, code);

alter table zones add column layout_id uuid;
update zones z set layout_id = l.id from deck_layouts l where l.deck_id = z.deck_id;
alter table zones alter column layout_id set not null;
alter table zones add constraint zones_layout_fkey foreign key (layout_id, deck_id) references deck_layouts (id, deck_id) on delete cascade;
create index zones_layout_id_idx on zones (layout_id);

alter table stage_plans add column layout_id uuid;
alter table stage_plans disable trigger stage_plans_set_updated_at;
update stage_plans sp set layout_id = l.id from deck_layouts l where l.deck_id = sp.deck_id;
alter table stage_plans enable trigger stage_plans_set_updated_at;
alter table stage_plans alter column layout_id set not null;
alter table stage_plans drop constraint stage_plans_pkey;
alter table stage_plans
  add constraint stage_plans_pkey primary key (stage_id, layout_id),
  add constraint stage_plans_layout_fkey foreign key (layout_id, deck_id) references deck_layouts (id, deck_id) on delete cascade;
-- The cascade from deck_layouts looks stage_plans up by layout_id.
create index stage_plans_layout_id_idx on stage_plans (layout_id);

comment on column cells.layout_id is
  'The layout (drawing) the cell is drawn on; codes are unique per layout. deck_id stays (RLS, realtime filter, cell_states).';
comment on column cells.qty_manual is
  'Quantity typed by hand: kept in every qty_mode; the other cells share the rest. GS-drawn cells are always manual.';
comment on column zones.layout_id is 'The layout a plan zone is drawn on; it holds cells of that layout only.';
comment on column stage_plans.layout_id is 'KPI plan windows are per (coat, layout); the deck figure sums its layouts.';

-- ---------------------------------------------------------------------------
-- 4. work_layouts: weight 1 for the only layout of every (work, deck)
-- ---------------------------------------------------------------------------
insert into work_layouts (work_id, deck_id, layout_id, weight)
select wd.work_id, wd.deck_id, l.id, 1
from work_decks wd
join deck_layouts l on l.deck_id = wd.deck_id;

-- ---------------------------------------------------------------------------
-- 5. Proof (§2.5): raises on the first failure, naming the deck
-- ---------------------------------------------------------------------------
-- With one layout of quantity = the old deck area and weight 1, P_wd = 1 x
-- computeDeckProgress(all cells, old denominator): every % is identical.
do $$
declare
  v_deck text;
  v_n    int;
  r      record;
begin
  if (select count(*) from tmp_deck_before) <> (select count(*) from decks) then
    raise exception '0063 proof: % decks before, % after', (select count(*) from tmp_deck_before),
      (select count(*) from decks);
  end if;

  select format('%s (%s, %s): %s layouts', d.name, d.code, d.id, count(l.id)) into v_deck
  from decks d left join deck_layouts l on l.deck_id = d.id
  group by d.id, d.name, d.code
  having count(l.id) <> 1
  limit 1;
  if v_deck is not null then
    raise exception '0063 proof: deck % (need exactly 1)', v_deck;
  end if;

  select format('%s (%s, %s)', d.name, d.code, d.id) into v_deck
  from decks d join deck_layouts l on l.deck_id = d.id
  where l.seq <> 1 or l.total_qty <> d.total_area_m2 or l.qty_mode <> 'area' or l.gs_edit
     or l.image_path is distinct from d.image_path or l.image_w is distinct from d.image_w
     or l.image_h is distinct from d.image_h or l.drawing_name is distinct from d.drawing_name
     or l.drawing_page is distinct from d.drawing_page
  limit 1;
  if v_deck is not null then
    raise exception '0063 proof: the layout of deck % does not carry the deck''s seq 1, area, mode or drawing', v_deck;
  end if;

  for r in
    select d.id, d.name, d.code, b.cells, b.area, b.total, b.zones, b.plans,
           (select count(*) from cells c where c.deck_id = d.id)::int as cells_now,
           (select coalesce(sum(c.area_m2), 0) from cells c where c.deck_id = d.id) as area_now,
           d.total_area_m2 as total_now,
           (select count(*) from zones z where z.deck_id = d.id)::int as zones_now,
           (select count(*) from stage_plans sp where sp.deck_id = d.id)::int as plans_now
    from decks d join tmp_deck_before b on b.deck_id = d.id
  loop
    if r.cells_now <> r.cells or r.area_now <> r.area or r.total_now <> r.total
       or r.zones_now <> r.zones or r.plans_now <> r.plans then
      raise exception '0063 proof: deck % (%, %) changed: cells % -> %, area % -> %, total % -> %, zones % -> %, plans % -> %',
        r.name, r.code, r.id, r.cells, r.cells_now, r.area, r.area_now, r.total, r.total_now,
        r.zones, r.zones_now, r.plans, r.plans_now;
    end if;
  end loop;

  select (select count(*) from cells where layout_id is null)
       + (select count(*) from zones where layout_id is null)
       + (select count(*) from stage_plans where layout_id is null)
    into v_n;
  if v_n <> 0 then
    raise exception '0063 proof: % cells / zones / stage_plans rows without a layout', v_n;
  end if;

  select format('work %s on deck %s', wd.work_id, wd.deck_id) into v_deck
  from work_decks wd
  where (select count(*) from work_layouts wl where wl.work_id = wd.work_id and wl.deck_id = wd.deck_id) <> 1
     or exists (select 1 from work_layouts wl where wl.work_id = wd.work_id and wl.deck_id = wd.deck_id
                and wl.weight <> 1)
  limit 1;
  if v_deck is not null then
    raise exception '0063 proof: % does not have exactly one layout weight of 1', v_deck;
  end if;
  if (select count(*) from work_layouts) <> (select count(*) from work_decks) then
    raise exception '0063 proof: % work_layouts rows for % work_decks rows', (select count(*) from work_layouts),
      (select count(*) from work_decks);
  end if;

  -- Information only: codes are matched exactly as stored (0064), so a code
  -- with surrounding blanks is kept as it is.
  for r in
    select d.name, d.code, string_agg(quote_literal(c.code), ', ' order by c.code) as codes
    from cells c join decks d on d.id = c.deck_id
    where c.code <> btrim(c.code)
    group by d.id, d.name, d.code
    order by d.name, d.code
  loop
    raise notice '0063: deck % (%) has cell codes with surrounding blanks, kept as stored: %', r.name, r.code, r.codes;
  end loop;
end $$;

drop table tmp_deck_before;

-- ---------------------------------------------------------------------------
-- 6. Helpers and triggers (§2.4), created after the backfill
-- ---------------------------------------------------------------------------
-- layout_denominator(p_layout) returns numeric: D_L, the quantity a
-- layout's progress is a share of. gs_edit -> Σ of its cells' quantities
-- (GS-entered, R8-SAN-5); else total_qty (CR5-4).
create or replace function layout_denominator(p_layout uuid)
returns numeric
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select case when l.gs_edit
              then coalesce((select sum(c.area_m2) from cells c where c.layout_id = l.id), 0)
              else l.total_qty end
  from deck_layouts l
  where l.id = p_layout;
$$;

-- layout_weight_qty(p_layout) returns numeric: q_L, the quantity a
-- layout's default weight share is taken from: D_L, except that a gs_edit
-- layout with no cells yet stands in with its ceiling (R8-RUL-2).
create or replace function layout_weight_qty(p_layout uuid)
returns numeric
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select case when l.gs_edit and not exists (select 1 from cells c where c.layout_id = l.id)
              then coalesce(l.gs_ceiling_qty, 0)
              else layout_denominator(l.id) end
  from deck_layouts l
  where l.id = p_layout;
$$;

-- layout_default_weights(p_deck) returns table(layout_id, weight): the
-- quantity shares of the deck's layouts (§3.5 "Default shares"):
-- round(q_i / Σ q, 10), equal 1/n when Σ q = 0; the residue 1 - Σ goes to
-- the largest weight (ties: lowest seq), so the weights sum to 1 exactly.
create or replace function layout_default_weights(p_deck uuid)
returns table (layout_id uuid, weight numeric)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_ids  uuid[];
  v_q    numeric[];
  v_w    numeric[] := '{}';
  v_sum  numeric;
  v_n    int;
  v_best int := 1;
  i      int;
begin
  select coalesce(array_agg(l.id order by l.seq, l.id), '{}'),
         coalesce(array_agg(layout_weight_qty(l.id) order by l.seq, l.id), '{}')
    into v_ids, v_q
  from deck_layouts l
  where l.deck_id = p_deck;
  v_n := cardinality(v_ids);
  if v_n = 0 then
    return;
  end if;
  select coalesce(sum(q), 0) into v_sum from unnest(v_q) q;
  for i in 1 .. v_n loop
    v_w[i] := case when v_sum > 0 then round(v_q[i] / v_sum, 10) else round(1::numeric / v_n, 10) end;
    if v_w[i] > v_w[v_best] then
      v_best := i;
    end if;
  end loop;
  v_w[v_best] := v_w[v_best] + (1 - (select sum(x) from unnest(v_w) x));
  return query select v_ids[k], v_w[k] from generate_subscripts(v_ids, 1) k;
end;
$$;

-- deck_sync_total(p_deck): decks.total_area_m2 := round(Σ_L D_L, 2), the
-- figure legacy readers divide by. Above what numeric(12,2) holds ->
-- «Tổng khối lượng của sàn quá lớn» (never a raw 22003). Called last by
-- every 0064 writer; runs as their owner, so the deck guard lets it pass.
create or replace function deck_sync_total(p_deck uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_total numeric;
begin
  select round(coalesce(sum(layout_denominator(l.id)), 0), 2) into v_total
  from deck_layouts l
  where l.deck_id = p_deck;
  if v_total > 9999999999.99 then
    raise exception 'Tổng khối lượng của sàn quá lớn';
  end if;
  update decks d set total_area_m2 = v_total
  where d.id = p_deck and d.total_area_m2 is distinct from v_total;
end;
$$;

-- cell_has_progress(p_cell) returns boolean: a stage reached in any work,
-- or any history (which carries the logged hours).
create or replace function cell_has_progress(p_cell uuid)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select exists (select 1 from cell_states s where s.cell_id = p_cell and s.stage_id is not null)
      or exists (select 1 from cell_events e where e.cell_id = p_cell);
$$;

-- decks_seed_layout: every inserted deck gets its first layout (CR5-7).
-- Definer: deck_layouts has no client write grant. duplicate_deck (0064)
-- adopts this row instead of adding another.
create or replace function decks_seed_layout()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into deck_layouts (deck_id, seq, name, total_qty, qty_mode, gs_edit)
  values (new.id, 1, 'Bản vẽ 1', least(new.total_area_m2, 999999999.999), 'area', false);
  return null;
end;
$$;

-- decks_guard_layout_columns: the legacy drawing / area columns are frozen
-- for client writes (the 4.1.0 upload and area save). Invoker on purpose:
-- current_user is 'authenticated' for a client statement and the owner
-- inside a definer function (deck_sync_total, area_source in 0064).
create or replace function decks_guard_layout_columns()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if current_user = 'authenticated'
     and (new.image_path is distinct from old.image_path
          or new.image_w is distinct from old.image_w
          or new.image_h is distinct from old.image_h
          or new.drawing_name is distinct from old.drawing_name
          or new.drawing_page is distinct from old.drawing_page
          or new.total_area_m2 is distinct from old.total_area_m2
          or new.area_source is distinct from old.area_source) then
    raise exception 'Sàn đã chuyển sang nhiều bản vẽ: tải lại trang để dùng bản mới';
  end if;
  return new;
end;
$$;

-- fill_layout_id (cells_fill_layout, zones_fill_layout,
-- stage_plans_fill_layout): a row written without layout_id takes the
-- deck's only layout; two or more -> refused. A given layout_id is proved
-- to be of the row's deck by the composite foreign key.
create or replace function fill_layout_id()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ids uuid[];
begin
  if new.layout_id is null then
    select array_agg(l.id) into v_ids from deck_layouts l where l.deck_id = new.deck_id;
    if cardinality(v_ids) >= 2 then
      raise exception 'Sàn có nhiều bản vẽ: tải lại trang để dùng bản mới';
    end if;
    new.layout_id := v_ids[1];   -- null for a deck without a layout: refused by not null
  end if;
  return new;
end;
$$;

-- zone_cells_assert_layout: a zone holds cells of its own layout only.
create or replace function zone_cells_assert_layout()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_cell uuid;
  v_zone uuid;
begin
  select c.layout_id into v_cell from cells c where c.id = new.cell_id;
  select z.layout_id into v_zone from zones z where z.id = new.zone_id;
  if v_cell is not null and v_zone is not null and v_cell <> v_zone then
    raise exception 'Ô không thuộc bản vẽ của zone';
  end if;
  return new;
end;
$$;

-- work_decks_seed_layout_weights: a work joining a deck gets one weight per
-- layout, the default quantity shares (CR5-19). Definer: work_layouts has
-- no client write grant.
create or replace function work_decks_seed_layout_weights()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into work_layouts (work_id, deck_id, layout_id, weight)
  select new.work_id, new.deck_id, w.layout_id, w.weight
  from layout_default_weights(new.deck_id) w;
  return null;
end;
$$;

-- work_layouts_assert_sum: at commit, the weights of the row's (work, deck)
-- sum to 1 within 0.00001. A group whose work_decks row or every layout is
-- gone (a work, deck or project delete) is skipped (CR5-21).
create or replace function work_layouts_assert_sum()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_work uuid;
  v_deck uuid;
  v_sum  numeric;
begin
  if tg_op = 'DELETE' then
    v_work := old.work_id;
    v_deck := old.deck_id;
  else
    v_work := new.work_id;
    v_deck := new.deck_id;
  end if;
  if not exists (select 1 from work_decks wd where wd.work_id = v_work and wd.deck_id = v_deck)
     or not exists (select 1 from deck_layouts l where l.deck_id = v_deck) then
    return null;
  end if;
  select coalesce(sum(wl.weight), 0) into v_sum
  from work_layouts wl
  where wl.work_id = v_work and wl.deck_id = v_deck;
  if abs(v_sum - 1) > 0.00001 then
    raise exception using message = 'Tổng tỷ trọng các bản vẽ phải bằng 100%';
  end if;
  return null;
end;
$$;

-- deck_layouts_touch: updated_at on every update.
create or replace function deck_layouts_touch()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger decks_seed_layout
  after insert on decks
  for each row execute function decks_seed_layout();
create trigger decks_guard_layout_columns
  before update of image_path, image_w, image_h, drawing_name, drawing_page, total_area_m2, area_source on decks
  for each row execute function decks_guard_layout_columns();
create trigger cells_fill_layout
  before insert or update of layout_id, deck_id on cells
  for each row execute function fill_layout_id();
create trigger zones_fill_layout
  before insert or update of layout_id, deck_id on zones
  for each row execute function fill_layout_id();
create trigger stage_plans_fill_layout
  before insert or update of layout_id, deck_id on stage_plans
  for each row execute function fill_layout_id();
create trigger zone_cells_assert_layout
  before insert or update on zone_cells
  for each row execute function zone_cells_assert_layout();
create trigger work_decks_seed_layout_weights
  after insert on work_decks
  for each row execute function work_decks_seed_layout_weights();
create constraint trigger work_layouts_assert_sum
  after insert or update or delete on work_layouts
  deferrable initially deferred
  for each row execute function work_layouts_assert_sum();
create trigger deck_layouts_touch
  before update on deck_layouts
  for each row execute function deck_layouts_touch();

-- ---------------------------------------------------------------------------
-- 7. RLS and grants
-- ---------------------------------------------------------------------------
alter table deck_layouts enable row level security;
alter table work_layouts enable row level security;
create policy deck_layouts_member_read on deck_layouts for select using (
  is_admin() or deck_id in (select id from decks where project_id in (select my_projects())));   -- as cells_member_read 0006
create policy work_layouts_member_read on work_layouts for select using (
  is_admin() or work_id in (select my_works()));                                                 -- as work_decks_member_read 0028
revoke all on deck_layouts, work_layouts from anon;
revoke insert, update, delete, truncate, references, trigger on deck_layouts, work_layouts from authenticated;
grant select on deck_layouts, work_layouts to authenticated;
-- Cells are written only through the 0064 definer functions; the read
-- grant and cells_member_read / cells_admin_all stay for reads.
revoke insert, update, delete on cells from authenticated, anon;

revoke all on function layout_denominator(uuid) from public, anon, authenticated;
revoke all on function layout_weight_qty(uuid) from public, anon, authenticated;
revoke all on function layout_default_weights(uuid) from public, anon, authenticated;
revoke all on function deck_sync_total(uuid) from public, anon, authenticated;
revoke all on function cell_has_progress(uuid) from public, anon, authenticated;
revoke all on function decks_seed_layout() from public, anon, authenticated;
revoke all on function decks_guard_layout_columns() from public, anon, authenticated;
revoke all on function fill_layout_id() from public, anon, authenticated;
revoke all on function zone_cells_assert_layout() from public, anon, authenticated;
revoke all on function work_decks_seed_layout_weights() from public, anon, authenticated;
revoke all on function work_layouts_assert_sum() from public, anon, authenticated;
revoke all on function deck_layouts_touch() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Storage (§2.6, CR5-6)
-- ---------------------------------------------------------------------------
-- drawings_admin_all splits in four: the admin reads and deletes anything in
-- the bucket, and writes only '{projectId}/{deckId}/{layoutId}.png' (two
-- folders). The legacy '{projectId}/{deckId}.png' can be neither uploaded
-- nor overwritten; a replaced image of a migrated layout moves to the new
-- path and the client removes the old file. drawings_member_read (0010) is
-- unchanged. anon and authenticated hold stock write grants on
-- storage.objects (0010's note): these policies are the only boundary.
drop policy drawings_admin_all on storage.objects;
create policy drawings_admin_read on storage.objects
  for select using (bucket_id = 'drawings' and is_admin());
create policy drawings_admin_delete on storage.objects
  for delete using (bucket_id = 'drawings' and is_admin());
create policy drawings_admin_insert on storage.objects
  for insert with check (
    bucket_id = 'drawings' and is_admin() and array_length(storage.foldername(name), 1) = 2);
create policy drawings_admin_update on storage.objects
  for update
  using (bucket_id = 'drawings' and is_admin() and array_length(storage.foldername(name), 1) = 2)
  with check (bucket_id = 'drawings' and is_admin() and array_length(storage.foldername(name), 1) = 2);

-- ---------------------------------------------------------------------------
-- 9. Prove it
-- ---------------------------------------------------------------------------
-- Shape first, then behaviour on probe rows rolled back (SLPRB). One probe
-- account, an admin. Fixture rows are written as the migration role with
-- the admin's claims; the 4.1.0 client writes run as `authenticated` (SET
-- LOCAL ROLE) with the admin's claims -- the deck guard keys on
-- current_user, so claims alone would not trigger it.
do $$
declare
  n        int;
  f        text;
  st       text;
  msg      text;
  i        int;
  me       name := current_user;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  admin_id uuid := gen_random_uuid();
  prj      uuid;
  d1       uuid;
  d2       uuid;
  l1       uuid;
  l2       uuid;
  w1       uuid;
  w2       uuid;
  s1       uuid;
  c1       uuid;
  c2       uuid;
  z1       uuid;
  storage_ok boolean := false;
  calls    text[];
begin
  -- Tables: RLS on, one SELECT policy each, authenticated reads only.
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relname in ('deck_layouts', 'work_layouts') and relrowsecurity;
  if n <> 2 then
    raise exception '0063: RLS is not on for deck_layouts and work_layouts';
  end if;
  select count(*) into n from pg_policies
  where schemaname = 'public' and tablename in ('deck_layouts', 'work_layouts');
  if n <> 2 or (select count(*) from pg_policies
                where schemaname = 'public' and cmd = 'SELECT'
                  and ((tablename = 'deck_layouts' and policyname = 'deck_layouts_member_read')
                    or (tablename = 'work_layouts' and policyname = 'work_layouts_member_read'))) <> 2 then
    raise exception '0063: deck_layouts / work_layouts do not carry exactly their member_read SELECT policy';
  end if;
  if has_table_privilege('anon', 'public.deck_layouts', 'select, insert, update, delete, truncate, references, trigger')
     or has_table_privilege('anon', 'public.work_layouts', 'select, insert, update, delete, truncate, references, trigger')
     or has_table_privilege('authenticated', 'public.deck_layouts', 'insert, update, delete, truncate')
     or has_table_privilege('authenticated', 'public.work_layouts', 'insert, update, delete, truncate')
     or not has_table_privilege('authenticated', 'public.deck_layouts', 'select')
     or not has_table_privilege('authenticated', 'public.work_layouts', 'select') then
    raise exception '0063: deck_layouts / work_layouts grants are not SELECT-only for authenticated, none for anon';
  end if;
  if has_table_privilege('authenticated', 'public.cells', 'insert, update, delete')
     or has_table_privilege('anon', 'public.cells', 'insert, update, delete')
     or not has_table_privilege('authenticated', 'public.cells', 'select') then
    raise exception '0063: cells is not read-only for authenticated / anon';
  end if;
  -- Columns and keys.
  select count(*) into n from information_schema.columns
  where table_schema = 'public' and column_name = 'layout_id' and is_nullable = 'NO'
    and table_name in ('cells', 'zones', 'stage_plans');
  if n <> 3 then
    raise exception '0063: layout_id is missing or nullable on % of cells / zones / stage_plans', 3 - n;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.cells'::regclass
                 and conname = 'cells_layout_id_code_key' and pg_get_constraintdef(oid) = 'UNIQUE (layout_id, code)')
     or exists (select 1 from pg_index x where x.indrelid = 'public.cells'::regclass and x.indisunique
                and (select array_agg(a.attname::text order by k.ord)
                       from unnest(x.indkey) with ordinality k(attnum, ord)
                       join pg_attribute a on a.attrelid = x.indrelid and a.attnum = k.attnum)
                    = array['deck_id', 'code']) then
    raise exception '0063: cells is not unique on (layout_id, code) only';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.stage_plans'::regclass
                 and conname = 'stage_plans_pkey' and pg_get_constraintdef(oid) = 'PRIMARY KEY (stage_id, layout_id)') then
    raise exception '0063: stage_plans_pkey is not (stage_id, layout_id)';
  end if;
  -- The nine triggers, enabled; their functions pinned, definer only for
  -- the two seeds; helpers and trigger functions revoked.
  select count(*) into n from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and t.tgenabled = 'O' and c.relnamespace = 'public'::regnamespace
    and (c.relname, t.tgname) in (('decks', 'decks_seed_layout'), ('decks', 'decks_guard_layout_columns'),
                                  ('cells', 'cells_fill_layout'), ('zones', 'zones_fill_layout'),
                                  ('stage_plans', 'stage_plans_fill_layout'),
                                  ('zone_cells', 'zone_cells_assert_layout'),
                                  ('work_decks', 'work_decks_seed_layout_weights'),
                                  ('work_layouts', 'work_layouts_assert_sum'),
                                  ('deck_layouts', 'deck_layouts_touch'));
  if n <> 9 then
    raise exception '0063: % of the 9 layout triggers are in place and enabled', n;
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.cells'::regclass and not tgisinternal) <> 1 then
    raise exception '0063: cells carries another trigger beside cells_fill_layout';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.work_layouts'::regclass
                 and tgname = 'work_layouts_assert_sum' and tgdeferrable and tginitdeferred) then
    raise exception '0063: work_layouts_assert_sum is not deferred to commit';
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname in ('layout_denominator', 'layout_weight_qty', 'layout_default_weights', 'deck_sync_total',
                    'cell_has_progress', 'decks_seed_layout', 'decks_guard_layout_columns', 'fill_layout_id',
                    'zone_cells_assert_layout', 'work_decks_seed_layout_weights', 'work_layouts_assert_sum',
                    'deck_layouts_touch')
    and proconfig @> array['search_path=public, pg_temp']
    and prosecdef = (proname in ('decks_seed_layout', 'work_decks_seed_layout_weights'))
    and not has_function_privilege('authenticated', oid, 'execute')
    and not has_function_privilege('anon', oid, 'execute');
  if n <> 12 then
    raise exception '0063: % of the 12 helper / trigger functions are pinned, revoked and definer only where needed', n;
  end if;
  -- Storage.
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'drawings\_%';
  if n <> 5 or exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                       and policyname = 'drawings_admin_all') then
    raise exception '0063: storage.objects carries % drawings_ policies (need 5, without drawings_admin_all)', n;
  end if;
  select count(*) into n from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and ((policyname = 'drawings_admin_read' and cmd = 'SELECT' and qual like '%drawings%' and qual like '%is_admin()%')
      or (policyname = 'drawings_admin_delete' and cmd = 'DELETE' and qual like '%drawings%' and qual like '%is_admin()%')
      or (policyname = 'drawings_admin_insert' and cmd = 'INSERT' and with_check like '%is_admin()%'
          and with_check like '%array_length(storage.foldername(name), 1) = 2%')
      or (policyname = 'drawings_admin_update' and cmd = 'UPDATE'
          and qual like '%array_length(storage.foldername(name), 1) = 2%'
          and with_check like '%array_length(storage.foldername(name), 1) = 2%')
      or (policyname = 'drawings_member_read' and cmd = 'SELECT' and qual like '%my_projects()%'));
  if n <> 5 then
    raise exception '0063: % of the 5 drawings policies have their command and predicate', n;
  end if;

  begin
    insert into auth.users (id, instance_id, aud, role, email)
    values (admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            '__0063_probe_' || suffix || '@app.local');
    insert into profiles (id, username, full_name, role, active)
    values (admin_id, '__0063_probe_' || suffix, '0063 probe ' || suffix, 'admin', true);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', admin_id::text, true);
    insert into projects (name, code) values ('0063 probe', '__0063_probe_' || suffix) returning id into prj;

    -- A new deck is seeded with its layout.
    insert into decks (project_id, seq, name, code, total_area_m2)
    values (prj, 1, '0063 D1', '__0063_D1', 120.5) returning id into d1;
    select string_agg(format('%s:%s:%s:%s:%s', l.seq, l.name, l.total_qty, l.qty_mode, l.gs_edit::text), ','), min(l.id::text)::uuid
      into f, l1
    from deck_layouts l where l.deck_id = d1;
    if f is distinct from '1:Bản vẽ 1:120.500:area:false' then
      raise exception '0063: an inserted deck was seeded with % (expected one layout 1:Bản vẽ 1:120.500:area:false)', f;
    end if;

    -- A work joining the deck gets weight 1; a 4.1.0-style cell, zone and
    -- plan insert (no layout_id) gets the only layout.
    insert into works (project_id, seq, name, kind, weight, counts)
    values (prj, 1, 'W1', 'bays', 1, true) returning id into w1;
    insert into work_decks (work_id, deck_id, weight) values (w1, d1, 1);
    if (select string_agg(wl.layout_id || '=' || wl.weight, ',') from work_layouts wl where wl.work_id = w1)
       is distinct from l1 || '=1.0000000000' then
      raise exception '0063: a work joining a one-layout deck did not get weight 1';
    end if;
    insert into deck_stages (work_id, deck_id, seq, name, color, weight)
    values (w1, d1, 1, 'S1', '#fadb14', 1) returning id into s1;
    insert into cells (deck_id, code, x, y, w, h, area_m2) values (d1, 'R1C1', 0, 0, 0.5, 1, 60) returning id into c1;
    insert into zones (deck_id, seq, name, stage_id) values (d1, 1, 'Z1', s1) returning id into z1;
    insert into stage_plans (stage_id, work_id, deck_id, start_date, end_date)
    values (s1, w1, d1, current_date, current_date);
    insert into zone_cells (zone_id, cell_id) values (z1, c1);
    if (select layout_id from cells where id = c1) is distinct from l1
       or (select layout_id from zones where id = z1) is distinct from l1
       or (select layout_id from stage_plans where stage_id = s1) is distinct from l1 then
      raise exception '0063: a cell / zone / plan written without layout_id did not get the deck''s only layout';
    end if;

    -- A second layout (the 0064 functions do this; the owner here).
    insert into deck_layouts (deck_id, seq, name, total_qty) values (d1, 2, 'Mặt dưới', 0) returning id into l2;
    update work_layouts set weight = 0.5 where work_id = w1 and layout_id = l1;
    insert into work_layouts (work_id, deck_id, layout_id, weight) values (w1, d1, l2, 0.5);
    insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2) values (d1, l2, 'R1C1', 0, 0, 1, 1, 10)
    returning id into c2;
    -- A second work: default shares of q (120.5 and 0).
    insert into works (project_id, seq, name, kind, weight, counts)
    values (prj, 2, 'W2', 'bays', 0, true) returning id into w2;
    insert into work_decks (work_id, deck_id, weight) values (w2, d1, 1);
    if (select string_agg(wl.weight::text, ',' order by l.seq) from work_layouts wl
          join deck_layouts l on l.id = wl.layout_id where wl.work_id = w2)
       is distinct from '1.0000000000,0.0000000000' then
      raise exception '0063: a work joining a two-layout deck did not get the quantity shares 1 / 0';
    end if;

    -- Refusals as the owner: no layout on a two-layout deck, a cell of
    -- another layout in a zone, Σ weight 0,9 at commit.
    calls := array[
      format('insert into cells (deck_id, code, x, y, w, h, area_m2) values (%L, %L, 0, 0, 1, 1, 1)', d1, 'R9'),
      'Sàn có nhiều bản vẽ: tải lại trang để dùng bản mới',
      format('insert into zones (deck_id, seq, name, stage_id) values (%L, 2, %L, %L)', d1, 'Z2', s1),
      'Sàn có nhiều bản vẽ: tải lại trang để dùng bản mới',
      format('insert into zone_cells (zone_id, cell_id) values (%L, %L)', z1, c2),
      'Ô không thuộc bản vẽ của zone'];
    for i in 1 .. cardinality(calls) by 2 loop
      st := null;
      msg := null;
      begin
        execute calls[i];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      if msg is distinct from calls[i + 1] then
        raise exception '0063: % gave % % (expected %)', calls[i], st, msg, calls[i + 1];
      end if;
    end loop;
    -- Σ 0,9: the deferred check, brought forward to now, refuses it (the
    -- same check runs at commit).
    msg := null;
    begin
      update work_layouts set weight = 0.4 where work_id = w1 and layout_id = l1;
      set constraints work_layouts_assert_sum immediate;
    exception when others then
      get stacked diagnostics msg = message_text;
    end;
    set constraints work_layouts_assert_sum deferred;
    if msg is distinct from 'Tổng tỷ trọng các bản vẽ phải bằng 100%' then
      raise exception '0063: weights summing to 0,9 gave % (expected the 100%% refusal)', coalesce(msg, 'no error');
    end if;

    -- The 4.1.0 admin client, as `authenticated` with the admin's claims:
    -- the drawing upload and the area save are refused, the cells upsert on
    -- (deck_id, code) fails before syncCells would delete anything, a deck
    -- rename still works.
    calls := array[
      format('update decks set image_path = %L, image_w = 10, image_h = 10 where id = %L', prj || '/' || d1 || '.png', d1),
      'P0001', 'Sàn đã chuyển sang nhiều bản vẽ: tải lại trang để dùng bản mới',
      format('update decks set total_area_m2 = 5, area_source = %L where id = %L', 'prorated', d1),
      'P0001', 'Sàn đã chuyển sang nhiều bản vẽ: tải lại trang để dùng bản mới',
      format('update decks set drawing_name = %L where id = %L', 'x.pdf', d1),
      'P0001', 'Sàn đã chuyển sang nhiều bản vẽ: tải lại trang để dùng bản mới',
      format('insert into cells (deck_id, code, x, y, w, h, area_m2) values (%L, %L, 0, 0, 1, 1, 1) '
             'on conflict (deck_id, code) do update set x = excluded.x', d1, 'R1C1'),
      '42P10|42501', null,
      format('delete from cells where id = %L', c1), '42501', null,
      format('insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2) values (%L, %L, %L, 0, 0, 1, 1, 1)',
             d1, l1, 'R8'), '42501', null,
      format('update cells set area_m2 = 1 where id = %L', c1), '42501', null,
      format('insert into stage_plans (stage_id, work_id, deck_id, start_date, end_date) values (%L, %L, %L, %L, %L) '
             'on conflict (stage_id) do update set end_date = excluded.end_date', s1, w1, d1, current_date, current_date),
      '42P10', null,
      format('update decks set name = %L where id = %L', '0063 D1 renamed', d1),
      null, null];
    for i in 1 .. cardinality(calls) by 3 loop
      st := null;
      msg := null;
      set local role authenticated;
      begin
        execute calls[i];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      perform set_config('role', me::text, true);
      if not (coalesce(st, '') = any (coalesce(string_to_array(calls[i + 1], '|'), array[''])))
         or (calls[i + 2] is not null and msg is distinct from calls[i + 2]) then
        raise exception '0063: authenticated admin ran % and got % % (expected % %)',
          calls[i], st, msg, calls[i + 1], calls[i + 2];
      end if;
    end loop;
    if (select name from decks where id = d1) <> '0063 D1 renamed'
       or (select count(*) from cells where deck_id = d1) <> 2
       or (select area_m2 from cells where id = c1) <> 60
       or (select image_path from decks where id = d1) is not null
       or (select total_area_m2 from decks where id = d1) <> 120.5 then
      raise exception '0063: the authenticated deck writes did not land as expected';
    end if;
    -- The owner (a definer function) passes the guard.
    update decks set total_area_m2 = 130.5 where id = d1;

    -- Storage: the admin uploads to a layout path, not to the legacy deck
    -- path. Skipped with a notice where storage.objects is not writable.
    perform set_config('role', 'authenticated', true);
    begin
      insert into storage.objects (bucket_id, name) values ('drawings', prj || '/' || d1 || '/' || l1 || '.png');
      storage_ok := true;
    exception when others then
      perform set_config('role', me::text, true);
      if sqlstate = '42501' then
        raise exception '0063: the admin''s upload to a layout path was refused by RLS (% %)', sqlstate, sqlerrm;
      end if;
      raise notice '0063: storage policy probe skipped, storage.objects not writable here (% %)', sqlstate, sqlerrm;
    end;
    if storage_ok then
      st := null;
      begin
        insert into storage.objects (bucket_id, name) values ('drawings', prj || '/' || d1 || '.png');
      exception when others then
        get stacked diagnostics st = returned_sqlstate;
      end;
      perform set_config('role', me::text, true);
      if st is distinct from '42501' then
        raise exception '0063: an upload to the legacy deck path was not refused by RLS (%)', coalesce(st, 'accepted');
      end if;
    end if;
    perform set_config('role', me::text, true);

    -- The deferred Σ check skips a group whose work_decks row is gone (W2
    -- leaves D1) and every group of a deleted deck (D1).
    msg := null;
    begin
      delete from work_decks where work_id = w2 and deck_id = d1;
      set constraints work_layouts_assert_sum immediate;
      set constraints work_layouts_assert_sum deferred;
      delete from decks where id = d1;
      set constraints work_layouts_assert_sum immediate;
    exception when others then
      get stacked diagnostics msg = message_text;
    end;
    set constraints work_layouts_assert_sum deferred;
    if msg is not null or exists (select 1 from work_layouts where deck_id = d1) then
      raise exception '0063: deleting a work_decks row / a deck tripped the weight check: %', coalesce(msg, 'rows left');
    end if;

    raise exception using errcode = 'SLPRB', message = '0063 probe rolled back';
  exception when sqlstate 'SLPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0063: the probe caller outlived its rollback';
  end if;
end $$;
