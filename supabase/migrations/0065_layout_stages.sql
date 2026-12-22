-- 0065: Sàn -- work steps per drawing (spec 2026-12-22-rv9b-feedback
-- R9B-STEP "Data").
--
-- Until 5.0.0 the steps (`deck_stages`) of a (work, deck) were shared by
-- every drawing of the deck. From here each drawing (`deck_layouts`) has its
-- own list per work: its own names, order, colours and weights. The deck's
-- first drawing (lowest seq) keeps the existing rows and ids; every other
-- drawing gets a copy with new ids, and the bay states, plan zones and KPI
-- plan windows of that drawing move to the copies. Nobody's position moves:
-- every % reads exactly as before (the proof, step 5).
--
-- Apply order for the 5.1.0 release:
--   0065 -> 0066 -> 0067 -> app 5.1.0. Off-shift, the app at once after.
-- 0065 needs 0001-0064 (deck_layouts and its unique (id, deck_id),
-- fill_layout_id of 0063; the functions of 0064 replaced here).
--
-- ---------------------------------------------------------------------------
-- Rules that live in the tables and triggers, whoever writes
-- ---------------------------------------------------------------------------
--   * A step belongs to one (work, drawing); seq is unique there, checked at
--     commit (a reorder swaps two seqs in one statement).
--   * A bay stands at, a plan zone is drawn for, and a KPI window plans, a
--     step of its OWN drawing (cell_states_assert_consistent,
--     zones_stage_layout, stage_plans_assert_consistent).
--   * A step written without layout_id takes the deck's only drawing; on a
--     deck with several it is refused (deck_stages_fill_layout, 0063's rule).
--   * Steps are read-only for clients: written only by save_layout_stages,
--     by the seed of a new drawing and by cascades.
--   * A new drawing starts with the steps of the deck's first other drawing
--     that has steps, per work.
--   * A deck joining a work has no steps on any drawing. The first save on
--     one of them also fills every other drawing that has no step in that
--     work (one save covered the whole deck in 5.0.0). A saved drawing always
--     has a step, so none means never configured; a drawing with steps is
--     never touched by another drawing's save.
--
-- ---------------------------------------------------------------------------
-- What changes for a deployed (5.0.0) app
-- ---------------------------------------------------------------------------
--   * Reads keep working. A deck with ONE drawing shows and takes progress as
--     before. A deck with several shows each step once per drawing and a
--     wrong % until the page runs 5.1.0.
--   * Saving steps is refused at its first write, whether the delete of the
--     removed rows or the upsert (42501 «permission denied for table
--     deck_stages»): nothing is deleted.
--   * On a drawing after the first, a tap, a zone or a KPI window that names
--     the first drawing's step is refused. The GS screen drops the server's
--     «tải lại trang» text for a tap and shows «Không lưu được tiến độ. Kiểm
--     tra kết nối rồi thử lại.»; an open tab also draws every moved bay as not
--     started until it reloads. Tell the GS to reload.
--   * cell_states is published for realtime with REPLICA IDENTITY FULL
--     (0024): open GS screens receive one UPDATE per bay state moved, i.e.
--     per state at a step on a drawing after the first. Decks with one
--     drawing send nothing.
--   * cell_events is untouched: an event written before 0065 on a drawing
--     after the first keeps the first drawing's step ids, with the names it
--     was written with. Read history by step name, as the app does.

-- db push runs the file in one extended-protocol transaction without a transaction block, where
-- SET LOCAL and LOCK TABLE are refused or ignored; inside a DO block both hold until commit.
do $$ begin perform set_config('lock_timeout', '10s', true); end $$;
-- Every table read or written below, at once or not at all. Field writes, the
-- 0064 functions and the cascades take these tables in different orders (a
-- bay state write holds cell_states and then reads deck_stages; a step delete
-- the reverse), so no waiting order is free of deadlocks. NOWAIT never waits
-- while holding: a failed attempt rolls its subtransaction back, which
-- releases what it got, and tries again for about 20 s. Only deck_stages
-- blocks readers (its ALTER TABLE needs that anyway).
do $$
declare
  v_try int := 0;
begin
  loop
    begin
      lock table decks, works, work_decks, deck_layouts, cells, cell_states, zones, stage_plans
        in share row exclusive mode nowait;
      lock table deck_stages in access exclusive mode nowait;
      exit;
    exception when lock_not_available then
      v_try := v_try + 1;
      if v_try >= 100 then
        raise exception '0065: the Sàn tables stayed busy for 20 s, nothing was changed: push again off-shift';
      end if;
      perform pg_sleep(0.2);
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Snapshot for the proof (step 5), before any row changes
-- ---------------------------------------------------------------------------
create temp table tmp_first_layout on commit drop as
select distinct on (l.deck_id) l.deck_id, l.id as layout_id
from deck_layouts l
order by l.deck_id, l.seq, l.id;

-- The lists each drawing must end up with: the deck's list, the ids kept on
-- the first drawing only.
create temp table tmp_steps_before on commit drop as
select s.work_id, s.deck_id, l.id as layout_id, s.seq, s.name, s.color, s.weight,
       case when l.id = f.layout_id then s.id end as kept_id
from deck_stages s
join deck_layouts l on l.deck_id = s.deck_id
join tmp_first_layout f on f.deck_id = s.deck_id;

-- Every row that names a step, with that step's seq and name and the whole
-- row but the step id (so updated_at, updated_by, note and hours too). Read
-- twice, before and after. A state at no step has a null seq and name.
create temp view tmp_step_rows as
select 'cell_states' as kind, c.deck_id, c.layout_id, cs.work_id, cs.cell_id::text as row_key,
       s.seq as step_seq, s.name as step_name, to_jsonb(cs) - 'stage_id' as body
from cell_states cs
join cells c on c.id = cs.cell_id
left join deck_stages s on s.id = cs.stage_id
union all
select 'zones', z.deck_id, z.layout_id, s.work_id, z.id::text, s.seq, s.name, to_jsonb(z) - 'stage_id'
from zones z
join deck_stages s on s.id = z.stage_id
union all
select 'stage_plans', sp.deck_id, sp.layout_id, sp.work_id, s.seq::text, s.seq, s.name, to_jsonb(sp) - 'stage_id'
from stage_plans sp
join deck_stages s on s.id = sp.stage_id;

create temp table tmp_rows_before on commit drop as select * from tmp_step_rows;
create temp table tmp_events_before on commit drop as
select count(*) as n, max(e.id) as last_id from cell_events e;

-- ---------------------------------------------------------------------------
-- 2. deck_stages: layout_id, the copies, the keys
-- ---------------------------------------------------------------------------
do $$
declare
  v_deck text;
begin
  select format('%s (%s, %s)', d.name, d.code, d.id) into v_deck
  from decks d
  where exists (select 1 from deck_stages s where s.deck_id = d.id)
    and not exists (select 1 from deck_layouts l where l.deck_id = d.id)
  limit 1;
  if v_deck is not null then
    raise exception '0065: deck % has steps and no drawing', v_deck;
  end if;
end $$;

alter table deck_stages add column layout_id uuid;
-- Before any row is written: the copies repeat the seqs of their originals,
-- and a deferred check left pending would refuse the ALTERs below.
alter table deck_stages drop constraint deck_stages_work_id_deck_id_seq_key;
update deck_stages s set layout_id = f.layout_id from tmp_first_layout f where f.deck_id = s.deck_id;

-- One copy per (step, drawing after the first). Steps of a work the deck has
-- since left (work_decks gone, the steps and states kept) are copied too, so
-- putting the deck back finds every drawing complete.
create temp table tmp_step_map on commit drop as
select s.id as old_id, l.id as layout_id, gen_random_uuid() as new_id
from deck_stages s
join deck_layouts l on l.deck_id = s.deck_id and l.id <> s.layout_id;

insert into deck_stages (id, work_id, deck_id, layout_id, seq, name, color, weight)
select m.new_id, s.work_id, s.deck_id, m.layout_id, s.seq, s.name, s.color, s.weight
from tmp_step_map m
join deck_stages s on s.id = m.old_id;

alter table deck_stages alter column layout_id set not null;
alter table deck_stages
  add constraint deck_stages_layout_fkey foreign key (layout_id, deck_id)
    references deck_layouts (id, deck_id) on delete cascade,
  add constraint deck_stages_work_id_layout_id_seq_key
    unique (work_id, layout_id, seq) deferrable initially deferred;
-- The cascade from deck_layouts looks deck_stages up by layout_id.
create index deck_stages_layout_id_idx on deck_stages (layout_id);

comment on table deck_stages is
  'Work steps (bước) of one (work, drawing), in seq order. Weights sum to 1 per (work, drawing). Written only by save_layout_stages, the seed of a new drawing (0065) and cascades.';
comment on column deck_stages.layout_id is
  'The drawing the step belongs to. deck_id stays (RLS, reads by deck) and is the drawing''s, by the composite foreign key.';

-- ---------------------------------------------------------------------------
-- 3. The rows that name a step move to their own drawing's copy
-- ---------------------------------------------------------------------------
-- A change of row identity, not of position. Held for it: every user trigger
-- of cell_states (an event per bay repeating its hours, new stamps, and the
-- GS write guard, which sees no admin here) and the updated_at stamp of
-- stage_plans. The foreign keys stay armed. zones has no trigger on stage_id
-- yet. A state at no step matches nothing and is left alone.
alter table cell_states disable trigger user;
update cell_states cs
set stage_id = m.new_id
from cells c, tmp_step_map m
where c.id = cs.cell_id and m.old_id = cs.stage_id and m.layout_id = c.layout_id;
alter table cell_states enable trigger user;

update zones z
set stage_id = m.new_id
from tmp_step_map m
where m.old_id = z.stage_id and m.layout_id = z.layout_id;

alter table stage_plans disable trigger stage_plans_set_updated_at;
update stage_plans sp
set stage_id = m.new_id
from tmp_step_map m
where m.old_id = sp.stage_id and m.layout_id = sp.layout_id;
alter table stage_plans enable trigger stage_plans_set_updated_at;

-- ---------------------------------------------------------------------------
-- 4. Client writes of steps end here
-- ---------------------------------------------------------------------------
-- deck_stages_admin_all (0018) is kept for reads, as cells_admin_all in 0063.
revoke insert, update, delete on deck_stages from authenticated, anon;

-- ---------------------------------------------------------------------------
-- 5. Proof: raises on the first difference, naming the deck
-- ---------------------------------------------------------------------------
-- Row by row, which implies the counts per (work, drawing, seq, name): each
-- drawing has the deck's old list (the first one with the old ids), and each
-- state, zone and plan is at the step of the same seq and name as before with
-- nothing else on the row changed. Same steps, same weights, same positions:
-- every % is identical.
do $$
declare
  r record;
begin
  select x.side, x.work_id, x.layout_id, x.seq, x.name, d.name as deck, d.code into r
  from (
    select 'missing' as side, a.*
    from (select * from tmp_steps_before
          except all
          select s.work_id, s.deck_id, s.layout_id, s.seq, s.name, s.color, s.weight,
                 case when s.layout_id = f.layout_id then s.id end
          from deck_stages s join tmp_first_layout f on f.deck_id = s.deck_id) a
    union all
    select 'unexpected', b.*
    from (select s.work_id, s.deck_id, s.layout_id, s.seq, s.name, s.color, s.weight,
                 case when s.layout_id = f.layout_id then s.id end
          from deck_stages s join tmp_first_layout f on f.deck_id = s.deck_id
          except all
          select * from tmp_steps_before) b
  ) x
  join decks d on d.id = x.deck_id
  limit 1;
  if found then
    raise exception '0065 proof: deck % (%), work %, drawing %: step % «%» is %',
      r.deck, r.code, r.work_id, r.layout_id, r.seq, r.name, r.side;
  end if;

  select x.side, x.kind, x.work_id, x.layout_id, x.row_key, x.step_seq, x.step_name, d.name as deck, d.code into r
  from (
    select 'before' as side, a.* from (select * from tmp_rows_before except all select * from tmp_step_rows) a
    union all
    select 'after', b.* from (select * from tmp_step_rows except all select * from tmp_rows_before) b
  ) x
  join decks d on d.id = x.deck_id
  limit 1;
  if found then
    raise exception '0065 proof: deck % (%), work %, drawing %: % row % is only there % the change (step % «%»)',
      r.deck, r.code, r.work_id, r.layout_id, r.kind, r.row_key, r.side, r.step_seq, r.step_name;
  end if;

  select x.kind, x.row_key, d.name as deck, d.code into r
  from (
    select 'cell_states' as kind, c.deck_id, cs.cell_id::text as row_key
    from cell_states cs join cells c on c.id = cs.cell_id join deck_stages s on s.id = cs.stage_id
    where s.layout_id <> c.layout_id
    union all
    select 'zones', z.deck_id, z.id::text
    from zones z join deck_stages s on s.id = z.stage_id
    where s.layout_id <> z.layout_id
    union all
    select 'stage_plans', sp.deck_id, sp.stage_id::text
    from stage_plans sp join deck_stages s on s.id = sp.stage_id
    where s.layout_id <> sp.layout_id
  ) x
  join decks d on d.id = x.deck_id
  limit 1;
  if found then
    raise exception '0065 proof: deck % (%): % row % is at a step of another drawing', r.deck, r.code, r.kind, r.row_key;
  end if;

  if exists (select 1 from tmp_events_before b
             where b.n <> (select count(*) from cell_events)
                or b.last_id is distinct from (select max(e.id) from cell_events e)) then
    raise exception '0065 proof: the change wrote or removed cell_events rows';
  end if;
end $$;

drop view tmp_step_rows;
drop table tmp_rows_before, tmp_steps_before, tmp_events_before, tmp_step_map, tmp_first_layout;

-- ---------------------------------------------------------------------------
-- 6. Triggers, created or replaced after the backfill
-- ---------------------------------------------------------------------------
-- 0024's body, plus: the step is one of the cell's drawing. And one way out:
-- deleting a drawing cascades to its cells and to its steps, and the step's
-- ON DELETE SET NULL can reach a state whose cell is already gone and whose
-- own delete is still queued (cascades run in the order of their triggers'
-- names, i.e. of oids as text). That row is going: nothing to assert.
create or replace function assert_cell_state_consistent()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  cell_deck uuid;
  cell_layout uuid;
  stage_work uuid;
  stage_deck uuid;
  stage_layout uuid;
begin
  select c.deck_id, c.layout_id into cell_deck, cell_layout from cells c where c.id = new.cell_id;
  if not found and tg_op = 'UPDATE' then
    if new.stage_id is null
       and (new.cell_id, new.work_id, new.deck_id) is not distinct from (old.cell_id, old.work_id, old.deck_id) then
      return new;
    end if;
  end if;
  if cell_deck is distinct from new.deck_id then
    raise exception 'cell_states.deck_id % does not match cell %''s deck %', new.deck_id, new.cell_id, cell_deck;
  end if;
  if not exists (select 1 from work_decks wd where wd.work_id = new.work_id and wd.deck_id = new.deck_id) then
    raise exception 'deck % is not part of work %', new.deck_id, new.work_id;
  end if;
  if new.stage_id is not null then
    select s.work_id, s.deck_id, s.layout_id into stage_work, stage_deck, stage_layout
    from deck_stages s where s.id = new.stage_id;
    if stage_work is distinct from new.work_id or stage_deck is distinct from new.deck_id then
      raise exception 'stage % does not belong to work % on deck %', new.stage_id, new.work_id, new.deck_id;
    end if;
    if stage_layout is distinct from cell_layout then
      raise exception 'Bước không thuộc bản vẽ của ô, tải lại trang rồi thử lại';
    end if;
  end if;
  return new;
end;
$$;

-- 0033's body, plus the drawing. A null layout_id is not refused here: this
-- trigger fires before stage_plans_fill_layout (names in order), which gives
-- the row the deck's only drawing -- the step's -- or refuses it.
create or replace function assert_stage_plan_consistent()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  stage_work uuid;
  stage_deck uuid;
  stage_layout uuid;
begin
  select s.work_id, s.deck_id, s.layout_id into stage_work, stage_deck, stage_layout
  from deck_stages s where s.id = new.stage_id;
  if stage_work is null then
    raise exception 'stage_plans.stage_id % is not a deck_stages row', new.stage_id;
  end if;
  if stage_work is distinct from new.work_id or stage_deck is distinct from new.deck_id then
    raise exception 'stage_plans (work %, deck %) does not match stage %''s (work %, deck %)',
      new.work_id, new.deck_id, new.stage_id, stage_work, stage_deck;
  end if;
  if new.layout_id is not null and stage_layout is distinct from new.layout_id then
    raise exception 'Bước không thuộc bản vẽ của kế hoạch, tải lại trang rồi thử lại';
  end if;
  return new;
end;
$$;

-- zones_stage_layout: a plan zone is drawn for a step of its own drawing.
-- Named to fire after zones_fill_layout, so layout_id is filled.
create or replace function assert_zone_stage_layout()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if (select s.layout_id from deck_stages s where s.id = new.stage_id) is distinct from new.layout_id then
    raise exception 'Bước không thuộc bản vẽ của zone, tải lại trang rồi thử lại';
  end if;
  return new;
end;
$$;

-- 0026's body, plus: silent when the drawing itself is going (its bays go in
-- the same statement, and an event on a deleted bay would break the delete).
create or replace function log_stage_deletion_on_cells()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into cell_events (cell_id, work_id, work_name,
                           from_stage_id, to_stage_id, from_stage_name, to_stage_name, by)
  select cs.cell_id, cs.work_id, (select name from works where id = cs.work_id),
         old.id, null, old.name, null, auth.uid()
  from cell_states cs
  where cs.stage_id = old.id
    and exists (select 1 from decks d where d.id = old.deck_id)
    and exists (select 1 from works w where w.id = old.work_id)
    and exists (select 1 from deck_layouts l where l.id = old.layout_id);
  return old;
end;
$$;

create trigger deck_stages_fill_layout
  before insert or update of layout_id, deck_id on deck_stages
  for each row execute function fill_layout_id();
create trigger zones_stage_layout
  before insert or update of stage_id, layout_id on zones
  for each row execute function assert_zone_stage_layout();

revoke all on function assert_zone_stage_layout() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Functions (0064's conventions: definer, admin check first, the deck row
--    FOR NO KEY UPDATE and then the drawing's)
-- ---------------------------------------------------------------------------
-- layout_stages_seed(p_deck, p_layout): a new drawing gets, for every work
-- with steps on the deck, a copy (new ids) of the list of the deck's first
-- other drawing that has steps for that work. A work already on the drawing
-- is left alone. The caller holds the deck row.
create or replace function layout_stages_seed(p_deck uuid, p_layout uuid)
returns void
language sql
volatile
security invoker
set search_path = public, pg_temp
as $$
  insert into deck_stages (work_id, deck_id, layout_id, seq, name, color, weight)
  select s.work_id, p_deck, p_layout, s.seq, s.name, s.color, s.weight
  from (select distinct on (x.work_id) x.work_id, x.layout_id
        from deck_stages x
        join deck_layouts l on l.id = x.layout_id
        where x.deck_id = p_deck and x.layout_id <> p_layout
        order by x.work_id, l.seq, l.id) src
  join deck_stages s on s.work_id = src.work_id and s.layout_id = src.layout_id
  where not exists (select 1 from deck_stages own
                    where own.work_id = src.work_id and own.layout_id = p_layout);
$$;

-- save_layout_stages(p_work, p_layout, p_stages) returns void: p_stages =
--   the COMPLETE list of one (work, drawing), [{id, seq, name, color,
--   weight}], keyed by id (a surviving id keeps its bays, zones and plans; a
--   new step carries an id the client made). Missing rows are deleted: their
--   bays go back to not started, one event each, and their zones and plans go
--   (cascades). Names trimmed + NFC, but a stored name that differs from the
--   sent one only by that keeps its bytes: the history is matched by exact
--   name. Two names equal but for case, outer spaces and Unicode form are
--   refused, the panel's rule (duplicateStageFields). Weights rounded to the
--   stored 5 decimals, summing to 1 within 0.00001. Every other drawing of the deck
--   with no step at all in this work gets a copy of the stored list (new
--   ids); a drawing with steps is never touched, nor is another work.
create or replace function save_layout_stages(p_work uuid, p_layout uuid, p_stages jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deck   uuid;
  v_e      jsonb;
  v_seq    numeric;
  v_name   text;
  v_color  text;
  v_weight numeric;
  v_ids    uuid[] := '{}';
  v_seqs   int[] := '{}';
  v_names  text[] := '{}';
  v_keys   text[] := '{}';
  v_colors text[] := '{}';
  v_ws     numeric[] := '{}';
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
  -- Every drawing of the deck: the empty ones are written too.
  perform 1 from deck_layouts l where l.deck_id = v_deck order by l.id for no key update;
  if not exists (select 1 from deck_layouts l where l.id = p_layout and l.deck_id = v_deck) then
    raise exception 'Không tìm thấy bản vẽ của sàn';
  end if;
  if not exists (select 1 from work_decks wd where wd.work_id = p_work and wd.deck_id = v_deck) then
    raise exception 'Sàn không thuộc công việc này';
  end if;

  if p_stages is null or jsonb_typeof(p_stages) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (stages)';
  end if;
  if jsonb_array_length(p_stages) = 0 then
    raise exception 'Bản vẽ cần ít nhất một bước';
  end if;
  for v_e in select x from jsonb_array_elements(p_stages) x loop
    if jsonb_typeof(v_e) <> 'object' or jsonb_typeof(v_e -> 'id') is distinct from 'string'
       or (v_e ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_e -> 'seq') is distinct from 'number' then
      raise exception 'Dữ liệu không hợp lệ (stages)';
    end if;
    v_seq := (v_e ->> 'seq')::numeric;
    if v_seq < 1 or v_seq > 2147483647 or v_seq <> trunc(v_seq) then
      raise exception 'Dữ liệu không hợp lệ (stages)';
    end if;
    v_name := case when jsonb_typeof(v_e -> 'name') = 'string' then btrim(normalize(v_e ->> 'name', NFC)) end;
    if v_name is null or v_name = '' then
      raise exception 'Nhập tên bước';
    end if;
    if lower(v_name) = any (v_keys) then
      raise exception 'Tên bước «%» bị trùng', v_name;
    end if;
    v_keys := array_append(v_keys, lower(v_name));
    v_color := case when jsonb_typeof(v_e -> 'color') = 'string' then v_e ->> 'color' end;
    if v_color is null or v_color !~ '^#[0-9A-Fa-f]{6}$' then
      raise exception 'Màu của bước «%» không hợp lệ', v_name;
    end if;
    v_weight := case when jsonb_typeof(v_e -> 'weight') = 'number' then (v_e ->> 'weight')::numeric end;
    if v_weight is null or v_weight < 0 or v_weight > 1 then
      raise exception 'Trọng số bước «%» phải từ 0 đến 1', v_name;
    end if;
    v_ids := array_append(v_ids, (v_e ->> 'id')::uuid);
    v_seqs := array_append(v_seqs, v_seq::int);
    v_names := array_append(v_names, v_name);
    v_colors := array_append(v_colors, v_color);
    v_ws := array_append(v_ws, round(v_weight, 5));
  end loop;
  if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids)
     or (select count(distinct x) from unnest(v_seqs) x) <> cardinality(v_seqs) then
    raise exception 'Dữ liệu không hợp lệ (stages)';
  end if;
  if abs((select sum(x) from unnest(v_ws) x) - 1) > 0.00001 then
    raise exception 'Tổng trọng số các bước phải bằng 1';
  end if;
  if exists (select 1 from deck_stages s
             where s.id = any (v_ids) and (s.work_id, s.layout_id) is distinct from (p_work, p_layout)) then
    raise exception 'Danh sách bước đã thay đổi, tải lại rồi thử lại';
  end if;

  delete from deck_stages s where s.work_id = p_work and s.layout_id = p_layout and s.id <> all (v_ids);
  insert into deck_stages (id, work_id, deck_id, layout_id, seq, name, color, weight)
  select u.id, p_work, v_deck, p_layout, u.seq, u.name, u.color, u.weight
  from unnest(v_ids, v_seqs, v_names, v_colors, v_ws) u(id, seq, name, color, weight)
  on conflict (id) do update
    set seq = excluded.seq, color = excluded.color, weight = excluded.weight,
        name = case when btrim(normalize(deck_stages.name, NFC)) = excluded.name then deck_stages.name
                    else excluded.name end
    where (deck_stages.seq, btrim(normalize(deck_stages.name, NFC)), deck_stages.color, deck_stages.weight)
          is distinct from (excluded.seq, excluded.name, excluded.color, excluded.weight);
  insert into deck_stages (work_id, deck_id, layout_id, seq, name, color, weight)
  select p_work, v_deck, l.id, src.seq, src.name, src.color, src.weight
  from deck_layouts l
  join deck_stages src on src.work_id = p_work and src.layout_id = p_layout
  where l.deck_id = v_deck and l.id <> p_layout
    and not exists (select 1 from deck_stages s where s.work_id = p_work and s.layout_id = l.id);
end;
$$;

-- create_deck_layout: 0064's body, plus the steps of the new drawing.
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
  perform layout_stages_seed(p_deck, v_id);
  perform deck_sync_total(p_deck);
  return v_id;
end;
$$;

-- copy_gt_drawing_to_deck: 0064's body, plus the steps of the new drawing.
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
  perform layout_stages_seed(p_deck, v_id);
  perform deck_sync_total(p_deck);
  return v_id;
end;
$$;

revoke all on function layout_stages_seed(uuid, uuid) from public, anon, authenticated;
revoke all on function save_layout_stages(uuid, uuid, jsonb) from public, anon;
grant execute on function save_layout_stages(uuid, uuid, jsonb) to authenticated;

comment on function save_layout_stages(uuid, uuid, jsonb) is
  'Admin-only: the complete step list of ONE (work, drawing), keyed by id; missing steps are deleted with their zones and plans. Drawings of the deck with no step in this work get a copy; a drawing with steps is never touched.';

-- ---------------------------------------------------------------------------
-- 8. Prove it
-- ---------------------------------------------------------------------------
-- Shape, then behaviour on probe rows rolled back (SLPRB). Probe accounts:
-- 1 admin / 2 gs (member of the probe project) / 3 viewer; caller 0 is anon.
-- Fixture rows are written as the migration role with the admin's claims;
-- every call runs as `authenticated` (anon for 0) with its caller's claims;
-- checks read as the migration role. Project P has deck D in works W1 and W2,
-- and work W3, which D joins late. D's drawings: A (seeded), then B, C and GD.
do $$
declare
  n        int;
  f        text;
  st       text;
  msg      text;
  i        int;
  who      int;
  me       name := current_user;
  suffix   text := replace(gen_random_uuid()::text, '-', '');
  no_cfg   text := 'Chỉ admin được cấu hình sàn';
  bad      text := 'Dữ liệu không hợp lệ (stages)';
  no_table text := 'permission denied for table deck_stages';
  one      text := format('[{"id": "%s", "seq": 1, "name": "X", "color": "#111111", "weight": 1}]', gen_random_uuid());
  roles    text[] := array['admin', 'gs', 'viewer'];
  ids      uuid[] := '{}';
  uid      uuid;
  prj      uuid;
  d        uuid;
  w1       uuid;
  w2       uuid;
  w3       uuid;
  la       uuid;
  lb       uuid;
  lc       uuid;
  lg       uuid;
  s1       uuid := gen_random_uuid();
  s2       uuid := gen_random_uuid();
  t1       uuid := gen_random_uuid();
  b1       uuid;
  b2       uuid;
  b3       uuid := gen_random_uuid();
  ca       uuid;
  cb1      uuid;
  cb2      uuid;
  k        uuid;
  gd       uuid := gen_random_uuid();
  snap     text[];
  now_a    text[];
  calls    text[];
  -- Everything of one drawing ($1) in one work ($2), rows whole.
  q_all    text := 'select array[
    (select string_agg(s::text, '','' order by s.id) from deck_stages s where s.layout_id = $1 and s.work_id = $2),
    (select string_agg(cs::text, '','' order by cs.cell_id) from cell_states cs join cells c on c.id = cs.cell_id
      where c.layout_id = $1 and cs.work_id = $2),
    (select string_agg(z::text, '','' order by z.id) from zones z where z.layout_id = $1),
    (select string_agg(sp::text, '','' order by sp.stage_id) from stage_plans sp
      where sp.layout_id = $1 and sp.work_id = $2),
    (select string_agg(e::text, '','' order by e.id) from cell_events e join cells c on c.id = e.cell_id
      where c.layout_id = $1)]';
  -- The steps of one drawing ($1), every work.
  q_steps  text := 'select string_agg(format(''%s:%s:%s:%s:%s'', w.name, s.seq, s.name, s.color, s.weight), '',''
                                        order by w.seq, s.seq)
    from deck_stages s join works w on w.id = s.work_id where s.layout_id = $1';
begin
  -- Column, keys, index.
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'deck_stages' and column_name = 'layout_id'
                   and is_nullable = 'NO')
     or not exists (select 1 from pg_constraint where conrelid = 'public.deck_stages'::regclass
                    and conname = 'deck_stages_layout_fkey' and contype = 'f' and confdeltype = 'c' and convalidated
                    and confrelid = 'public.deck_layouts'::regclass and cardinality(conkey) = 2)
     or not exists (select 1 from pg_constraint where conrelid = 'public.deck_stages'::regclass
                    and conname = 'deck_stages_work_id_layout_id_seq_key'
                    and pg_get_constraintdef(oid) = 'UNIQUE (work_id, layout_id, seq) DEFERRABLE INITIALLY DEFERRED')
     or (select count(*) from pg_constraint where conrelid = 'public.deck_stages'::regclass and contype = 'u') <> 1
     or to_regclass('public.deck_stages_layout_id_idx') is null then
    raise exception '0065: deck_stages does not carry layout_id with its foreign key, unique key and index';
  end if;
  -- Read-only for clients, still readable, the two policies kept.
  if has_table_privilege('authenticated', 'public.deck_stages', 'insert, update, delete')
     or has_table_privilege('anon', 'public.deck_stages', 'insert, update, delete')
     or not has_table_privilege('authenticated', 'public.deck_stages', 'select')
     or (select count(*) from pg_policies where schemaname = 'public' and tablename = 'deck_stages'
           and policyname in ('deck_stages_admin_all', 'deck_stages_member_read')) <> 2 then
    raise exception '0065: deck_stages is not read-only for authenticated / anon, or lost a read policy';
  end if;
  -- Every user trigger of the four tables, enabled (the held ones are back).
  select string_agg(c.relname || '.' || t.tgname, ',' order by (c.relname || '.' || t.tgname) collate "C") into f
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and t.tgenabled = 'O' and c.relnamespace = 'public'::regnamespace
    and c.relname in ('cell_states', 'deck_stages', 'stage_plans', 'zones');
  if string_to_array(f, ',') is distinct from array[
       'cell_states.cell_states_assert_consistent', 'cell_states.cell_states_assert_gs_write',
       'cell_states.cell_states_log_stage_change', 'cell_states.cell_states_set_audit_columns',
       'deck_stages.deck_stages_fill_layout', 'deck_stages.deck_stages_log_deletion',
       'stage_plans.stage_plans_assert_consistent', 'stage_plans.stage_plans_fill_layout',
       'stage_plans.stage_plans_set_updated_at', 'zones.zones_fill_layout', 'zones.zones_stage_layout'] then
    raise exception '0065: the enabled triggers of cell_states, deck_stages, stage_plans and zones are %', f;
  end if;
  if (select relreplident from pg_class where oid = 'public.cell_states'::regclass) <> 'f' then
    raise exception '0065: cell_states lost REPLICA IDENTITY FULL';
  end if;
  -- Functions: pinned, one overload, definer and grants as intended.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proconfig @> array['search_path=public, pg_temp']
    and ((proname in ('save_layout_stages', 'create_deck_layout', 'copy_gt_drawing_to_deck')
          and prosecdef and has_function_privilege('authenticated', oid, 'execute')
          and not has_function_privilege('anon', oid, 'execute'))
      or (proname in ('layout_stages_seed', 'assert_zone_stage_layout')
          and not prosecdef and not has_function_privilege('authenticated', oid, 'execute')
          and not has_function_privilege('anon', oid, 'execute'))
      or (proname in ('assert_cell_state_consistent', 'assert_stage_plan_consistent') and not prosecdef)
      or (proname = 'log_stage_deletion_on_cells' and prosecdef));
  if n <> 8 or (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
                  and proname in ('save_layout_stages', 'create_deck_layout', 'copy_gt_drawing_to_deck',
                                  'layout_stages_seed', 'assert_zone_stage_layout', 'assert_cell_state_consistent',
                                  'assert_stage_plan_consistent', 'log_stage_deletion_on_cells')) <> 8 then
    raise exception '0065: % of the 8 functions are pinned, single and granted as intended', n;
  end if;

  begin
    for i in 1 .. 3 loop
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0065_probe_' || i || '_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (uid, '__0065_probe_' || i || '_' || suffix, '0065 probe ' || i || ' ' || suffix, roles[i], true);
      ids := ids || uid;
    end loop;

    -- The fixture, as the admin.
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true);
    insert into projects (name, code) values ('0065 probe', '__0065_probe_' || suffix) returning id into prj;
    insert into project_members (project_id, user_id) values (prj, ids[2]);
    insert into works (project_id, seq, name, kind, weight, counts)
    values (prj, 1, 'W1', 'bays', 1, true) returning id into w1;
    insert into works (project_id, seq, name, kind, weight, counts)
    values (prj, 2, 'W2', 'bays', 0, false) returning id into w2;
    insert into works (project_id, seq, name, kind, weight, counts)
    values (prj, 3, 'W3', 'bays', 0, false) returning id into w3;
    insert into decks (project_id, seq, name, code, total_area_m2) values (prj, 1, 'D', '__0065_D', 100)
    returning id into d;
    insert into work_decks (work_id, deck_id, weight) values (w1, d, 1), (w2, d, 1);
    select l.id into la from deck_layouts l where l.deck_id = d;
    -- A step written without its drawing (verify_schema, the fixtures) takes
    -- the deck's only one.
    insert into deck_stages (work_id, deck_id, seq, name, color, weight) values (w1, d, 1, 'Y', '#111111', 1)
    returning layout_id into uid;
    if uid is distinct from la then
      raise exception '0065: a step written without layout_id did not get the deck''s only drawing';
    end if;
    delete from deck_stages where layout_id = la;

    -- Steps of A (names trimmed), then a new drawing B: A's steps for every
    -- work, with ids of its own.
    perform set_config('role', 'authenticated', true);
    perform save_layout_stages(w1, la, jsonb_build_array(
      jsonb_build_object('id', s1, 'seq', 1, 'name', '  S1 ', 'color', '#fadb14', 'weight', 0.6),
      jsonb_build_object('id', s2, 'seq', 2, 'name', 'S2', 'color', '#bfbfbf', 'weight', 0.4)));
    perform save_layout_stages(w2, la, jsonb_build_array(
      jsonb_build_object('id', t1, 'seq', 1, 'name', 'T1', 'color', '#1677ff', 'weight', 1)));
    lb := create_deck_layout(d, 'B', 0);
    perform save_layout_cells(la, '[{"code": "A1", "x": 0, "y": 0, "w": 0.5, "h": 1, "qty": 50},
                                    {"code": "A2", "x": 0.5, "y": 0, "w": 0.5, "h": 1, "qty": 50}]'::jsonb);
    perform save_layout_cells(lb, '[{"code": "B1", "x": 0, "y": 0, "w": 0.5, "h": 1, "qty": 5},
                                    {"code": "B2", "x": 0.5, "y": 0, "w": 0.5, "h": 1, "qty": 5}]'::jsonb);
    perform set_config('role', me::text, true);
    execute q_steps into f using lb;
    if f is distinct from 'W1:1:S1:#fadb14:0.60000,W1:2:S2:#bfbfbf:0.40000,W2:1:T1:#1677ff:1.00000'
       or (select count(*) from deck_stages s where s.layout_id = la and s.id in (s1, s2, t1)) <> 3 then
      raise exception '0065: the new drawing B started with %', f;
    end if;
    select s.id into b1 from deck_stages s where s.layout_id = lb and s.work_id = w1 and s.seq = 1;
    select s.id into b2 from deck_stages s where s.layout_id = lb and s.work_id = w1 and s.seq = 2;
    select c.id into ca from cells c where c.layout_id = la and c.code = 'A1';
    select c.id into cb1 from cells c where c.layout_id = lb and c.code = 'B1';
    select c.id into cb2 from cells c where c.layout_id = lb and c.code = 'B2';

    -- The GS records a bay on each drawing, at that drawing's step; the
    -- admin plans a zone and a KPI window on each.
    perform set_config('request.jwt.claims', json_build_object('sub', ids[2], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[2]::text, true),
            set_config('role', 'authenticated', true);
    insert into cell_states (cell_id, work_id, deck_id, stage_id) values (ca, w1, d, s1), (cb1, w1, d, b1);
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true);
    insert into zones (deck_id, layout_id, seq, name, stage_id) values (d, la, 1, 'ZA', s1), (d, lb, 1, 'ZB', b1);
    insert into stage_plans (stage_id, work_id, deck_id, layout_id, start_date, end_date)
    values (s1, w1, d, la, current_date, current_date), (b1, w1, d, lb, current_date, current_date);
    perform set_config('role', me::text, true);
    execute q_all into snap using la, w1;
    if array_position(snap, null) is not null then
      raise exception '0065: the fixture of drawing A is incomplete: %', snap;
    end if;

    -- AC-2: B's steps renamed, reweighted and swapped in one call. A does not
    -- move, B1 stays on its step, no event is written.
    perform set_config('role', 'authenticated', true);
    perform save_layout_stages(w1, lb, jsonb_build_array(
      jsonb_build_object('id', b1, 'seq', 2, 'name', 'B-S1', 'color', '#111111', 'weight', 0.3),
      jsonb_build_object('id', b2, 'seq', 1, 'name', 'S2', 'color', '#bfbfbf', 'weight', 0.7)));
    perform set_config('role', me::text, true);
    set constraints all immediate;
    set constraints all deferred;
    execute q_steps into f using lb;
    execute q_all into now_a using la, w1;
    if f is distinct from 'W1:1:S2:#bfbfbf:0.70000,W1:2:B-S1:#111111:0.30000,W2:1:T1:#1677ff:1.00000'
       or now_a is distinct from snap
       or (select stage_id from cell_states where cell_id = cb1 and work_id = w1) is distinct from b1
       or (select count(*) from cell_events where cell_id = cb1) <> 1 then
      raise exception '0065: editing the steps of B gave %, or moved A, B1 or the history', f;
    end if;

    -- B-S1 removed, S3 added: B1 goes back to not started with one event that
    -- names the step, its zone and window go, A does not move.
    perform set_config('role', 'authenticated', true);
    perform save_layout_stages(w1, lb, jsonb_build_array(
      jsonb_build_object('id', b2, 'seq', 1, 'name', 'S2', 'color', '#bfbfbf', 'weight', 0.5),
      jsonb_build_object('id', b3, 'seq', 2, 'name', 'S3', 'color', '#222222', 'weight', 0.5)));
    perform set_config('role', me::text, true);
    execute q_all into now_a using la, w1;
    select string_agg(coalesce(e.from_stage_name, '-') || '>' || coalesce(e.to_stage_name, '-') || ':'
                      || (e.by = ids[1])::text, ',' order by e.id) into f
    from cell_events e where e.cell_id = cb1;
    if f is distinct from '->S1:false,B-S1>-:true' or now_a is distinct from snap
       or not exists (select 1 from cell_states where cell_id = cb1 and work_id = w1 and stage_id is null)
       or exists (select 1 from zones where layout_id = lb)
       or exists (select 1 from stage_plans where layout_id = lb) then
      raise exception '0065: removing a step of B logged %, or left its zone / window, or moved A', f;
    end if;

    -- Refusals: {caller, statement, sqlstate, message}; none changes anything.
    calls := array[
      -- Callers.
      '0', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, one), '42501',
      'permission denied for function save_layout_stages',
      '2', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, one), '42501', no_cfg,
      '3', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, one), '42501', no_cfg,
      -- The 5.0.0 step save (delete, then upsert) and a plain update.
      '1', format('delete from deck_stages where id = %L', b2), '42501', no_table,
      '1', format('insert into deck_stages (id, work_id, deck_id, seq, name, color, weight) '
                  'values (%L, %L, %L, 1, %L, %L, 1) on conflict (id) do update set seq = excluded.seq',
                  b2, w1, d, 'X', '#111111'), '42501', no_table,
      '1', format('update deck_stages set weight = 1 where id = %L', b2), '42501', no_table,
      '2', format('update deck_stages set weight = 1 where id = %L', b2), '42501', no_table,
      -- Targets.
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, gen_random_uuid(), one), 'P0001',
      'Không tìm thấy bản vẽ của sàn',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w3, lb, one), 'P0001',
      'Sàn không thuộc công việc này',
      -- An id of another drawing, and of another work on the same drawing.
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, jsonb_build_array(
                    jsonb_build_object('id', s1, 'seq', 1, 'name', 'X', 'color', '#111111', 'weight', 1))), 'P0001',
      'Danh sách bước đã thay đổi, tải lại rồi thử lại',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, la, jsonb_build_array(
                    jsonb_build_object('id', t1, 'seq', 1, 'name', 'X', 'color', '#111111', 'weight', 1))), 'P0001',
      'Danh sách bước đã thay đổi, tải lại rồi thử lại',
      -- Payloads.
      '1', format('select save_layout_stages(%L, %L, null)', w1, lb), 'P0001', bad,
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, '{}'), 'P0001', bad,
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, '[]'), 'P0001', 'Bản vẽ cần ít nhất một bước',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, replace(one, '"id"', '"x"')), 'P0001', bad,
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, replace(one, '"seq": 1', '"seq": 1.5')),
      'P0001', bad,
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, jsonb_build_array(
                    jsonb_build_object('id', b2, 'seq', 1, 'name', 'X', 'color', '#111111', 'weight', 0.5),
                    jsonb_build_object('id', b2, 'seq', 2, 'name', 'Y', 'color', '#222222', 'weight', 0.5))), 'P0001', bad,
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, jsonb_build_array(
                    jsonb_build_object('id', b2, 'seq', 1, 'name', 'X', 'color', '#111111', 'weight', 0.5),
                    jsonb_build_object('id', b3, 'seq', 1, 'name', 'Y', 'color', '#222222', 'weight', 0.5))), 'P0001', bad,
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, replace(one, '"X"', '"  "')), 'P0001',
      'Nhập tên bước',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, jsonb_build_array(
                    jsonb_build_object('id', b2, 'seq', 1, 'name', 'X', 'color', '#111111', 'weight', 0.5),
                    jsonb_build_object('id', b3, 'seq', 2, 'name', ' x ', 'color', '#222222', 'weight', 0.5))), 'P0001',
      'Tên bước «x» bị trùng',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, jsonb_build_array(
                    jsonb_build_object('id', b2, 'seq', 1, 'name', 'Lớp 2', 'color', '#111111', 'weight', 0.5),
                    jsonb_build_object('id', b3, 'seq', 2, 'name', normalize('lớp 2', NFD), 'color', '#222222',
                                       'weight', 0.5))), 'P0001', 'Tên bước «lớp 2» bị trùng',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, replace(one, '#111111', 'red')), 'P0001',
      'Màu của bước «X» không hợp lệ',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, replace(one, '"weight": 1', '"weight": 1.5')),
      'P0001', 'Trọng số bước «X» phải từ 0 đến 1',
      '1', format('select save_layout_stages(%L, %L, %L::jsonb)', w1, lb, replace(one, '"weight": 1', '"weight": 0.9')),
      'P0001', 'Tổng trọng số các bước phải bằng 1',
      -- A bay, a zone and a window of B at a step of A (a 5.0.0 tab), and a
      -- zone without its drawing on a deck with several.
      '2', format('insert into cell_states (cell_id, work_id, deck_id, stage_id) values (%L, %L, %L, %L) '
                  'on conflict (cell_id, work_id) do update set stage_id = excluded.stage_id', cb1, w1, d, s1), 'P0001',
      'Bước không thuộc bản vẽ của ô, tải lại trang rồi thử lại',
      '1', format('insert into zones (deck_id, layout_id, seq, name, stage_id) values (%L, %L, 2, %L, %L)',
                  d, lb, 'Z', s1), 'P0001', 'Bước không thuộc bản vẽ của zone, tải lại trang rồi thử lại',
      '1', format('insert into stage_plans (stage_id, work_id, deck_id, layout_id, start_date, end_date) '
                  'values (%L, %L, %L, %L, %L, %L)', s1, w1, d, lb, current_date, current_date), 'P0001',
      'Bước không thuộc bản vẽ của kế hoạch, tải lại trang rồi thử lại',
      '1', format('insert into zones (deck_id, seq, name, stage_id) values (%L, 2, %L, %L)', d, 'Z', s1), 'P0001',
      'Sàn có nhiều bản vẽ: tải lại trang để dùng bản mới'];
    for i in 1 .. cardinality(calls) by 4 loop
      who := calls[i]::int;
      f := case when who = 0 then 'anon' else 'authenticated' end;
      perform set_config('request.jwt.claims', json_build_object('sub', ids[who], 'role', f)::text, true),
              set_config('request.jwt.claim.sub', coalesce(ids[who]::text, ''), true),
              set_config('role', f, true);
      st := null;
      msg := null;
      begin
        execute calls[i + 1];
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      perform set_config('role', me::text, true);
      if st is distinct from calls[i + 2] or msg is distinct from calls[i + 3] then
        raise exception '0065: caller % ran % and got % % (expected % %)',
          who, calls[i + 1], st, msg, calls[i + 2], calls[i + 3];
      end if;
    end loop;
    execute q_steps into f using lb;
    execute q_all into now_a using la, w1;
    if f is distinct from 'W1:1:S2:#bfbfbf:0.50000,W1:2:S3:#222222:0.50000,W2:1:T1:#1677ff:1.00000'
       or now_a is distinct from snap then
      raise exception '0065: a refused write changed the steps of B (%) or drawing A', f;
    end if;

    -- The 5.0.0 read of steps still answers a GS and a viewer.
    for i in 2 .. 3 loop
      perform set_config('request.jwt.claims', json_build_object('sub', ids[i], 'role', 'authenticated')::text, true),
              set_config('request.jwt.claim.sub', ids[i]::text, true),
              set_config('role', 'authenticated', true);
      select count(*) into n from deck_stages s where s.deck_id = d;
      perform set_config('role', me::text, true);
      if n <> 6 then
        raise exception '0065: a % reads % of the 6 steps of the probe deck', roles[i], n;
      end if;
    end loop;

    -- W2 loses its steps on A: a new drawing takes W1 from A and W2 from B,
    -- the first drawing that has steps. Both ways of making a drawing.
    perform set_config('request.jwt.claims', json_build_object('sub', ids[1], 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', ids[1]::text, true);
    delete from deck_stages where id = t1;
    insert into gt_contractors (name) values ('0065 probe C ' || suffix) returning id into uid;
    insert into gt_packages (project_id, contractor_id, code, name, start_date, end_date)
    values (prj, uid, '__0065_K_' || suffix, '0065 probe K', current_date, current_date + 30) returning id into k;
    insert into gt_drawings (id, package_id, seq, name, image_path, image_w, image_h)
    values (gd, k, 1, 'GD', k || '/' || gd || '.png', 200, 100);
    insert into gt_zones (package_id, drawing_id, code, x, y, w, h, area_m2) values (k, gd, 'Z1', 0, 0, 1, 1, 10);
    perform set_config('role', 'authenticated', true);
    lc := create_deck_layout(d, 'C', 0);
    lg := copy_gt_drawing_to_deck(d, gd);
    perform set_config('role', me::text, true);
    foreach uid in array array[lc, lg] loop
      execute q_steps into f using uid;
      if f is distinct from 'W1:1:S1:#fadb14:0.60000,W1:2:S2:#bfbfbf:0.40000,W2:1:T1:#1677ff:1.00000' then
        raise exception '0065: a drawing made after W2 left A started with %', f;
      end if;
    end loop;

    -- D joins W3: no drawing has steps there. The first save, on C, fills all
    -- four; A stays without steps in W2. The next, on B, changes B only.
    insert into work_decks (work_id, deck_id, weight) values (w3, d, 1);
    if exists (select 1 from deck_stages where work_id = w3) then
      raise exception '0065: a deck joining a work got steps before any save';
    end if;
    perform set_config('role', 'authenticated', true);
    perform save_layout_stages(w3, lc, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'seq', 1, 'name', 'U1', 'color', '#333333', 'weight', 0.6),
      jsonb_build_object('id', gen_random_uuid(), 'seq', 2, 'name', 'U2', 'color', '#444444', 'weight', 0.4)));
    perform set_config('role', me::text, true);
    select string_agg(x.steps, ' | ' order by x.seq) into f
    from (select l.seq, string_agg(format('%s:%s:%s:%s', s.seq, s.name, s.color, s.weight), ',' order by s.seq) as steps
          from deck_layouts l left join deck_stages s on s.layout_id = l.id and s.work_id = w3
          where l.deck_id = d group by l.id, l.seq) x;
    if f is distinct from array_to_string(array_fill('1:U1:#333333:0.60000,2:U2:#444444:0.40000'::text, array[4]), ' | ')
       or exists (select 1 from deck_stages where work_id = w2 and layout_id = la) then
      raise exception '0065: the first save in W3 left the drawings with %, or seeded W2 on A', f;
    end if;
    select array_agg(s::text order by s.id) into now_a
    from deck_stages s where s.deck_id = d and not (s.work_id = w3 and s.layout_id = lb);
    perform set_config('role', 'authenticated', true);
    perform save_layout_stages(w3, lb, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'seq', 1, 'name', 'V1', 'color', '#555555', 'weight', 1)));
    perform set_config('role', me::text, true);
    if now_a is distinct from (select array_agg(s::text order by s.id) from deck_stages s
                               where s.deck_id = d and not (s.work_id = w3 and s.layout_id = lb))
       or (select string_agg(s.name, ',') from deck_stages s where s.work_id = w3 and s.layout_id = lb)
          is distinct from 'V1' then
      raise exception '0065: a save on B in W3 changed another drawing or work, or did not land';
    end if;

    -- Names stored before 0065 with a trailing space, or NFD: new weights keep
    -- their bytes, a rename is stored trimmed + NFC, and C, emptied, is
    -- filled with the stored names.
    delete from deck_stages where work_id = w3 and layout_id in (lb, lc);
    insert into deck_stages (work_id, deck_id, layout_id, seq, name, color, weight)
    values (w3, d, lb, 1, 'Lớp 1 ', '#111111', 0.4), (w3, d, lb, 2, normalize('Lớp 2', NFD), '#222222', 0.3),
           (w3, d, lb, 3, 'Lớp 3', '#333333', 0.3);
    perform set_config('role', 'authenticated', true);
    perform save_layout_stages(w3, lb, (
      select jsonb_agg(jsonb_build_object('id', s.id, 'seq', s.seq, 'color', s.color,
               'weight', case s.seq when 1 then 0.5 when 2 then 0.3 else 0.2 end,
               'name', case when s.seq = 3 then normalize(' Lớp 4 ', NFD) else s.name end))
      from deck_stages s where s.work_id = w3 and s.layout_id = lb));
    perform set_config('role', me::text, true);
    foreach uid in array array[lb, lc] loop
      select string_agg(s.name || ':' || s.weight, '|' order by s.seq) into f
      from deck_stages s where s.work_id = w3 and s.layout_id = uid;
      if f is distinct from 'Lớp 1 :0.50000|' || normalize('Lớp 2', NFD) || ':0.30000|Lớp 4:0.20000' then
        raise exception '0065: new weights and one rename left the names as «%»', f;
      end if;
    end loop;

    -- Drawing B deleted with a bay at a step: its steps go, and the only
    -- events left are those of A's bays, unchanged.
    insert into cell_states (cell_id, work_id, deck_id, stage_id) values (cb2, w1, d, b2);
    perform set_config('role', 'authenticated', true);
    perform delete_deck_layout(lb, 'B');
    perform set_config('role', me::text, true);
    execute q_all into now_a using la, w1;
    if now_a is distinct from snap
       or exists (select 1 from deck_stages where layout_id = lb)
       or exists (select 1 from cell_states where cell_id in (cb1, cb2))
       or exists (select 1 from cell_events where cell_id in (cb1, cb2) or from_stage_id = b2) then
      raise exception '0065: deleting drawing B left rows behind or moved drawing A';
    end if;

    -- A work, then the deck, with a bay at a step: the cascades still pass.
    perform set_config('role', 'authenticated', true);
    delete from works where id = w1;
    perform set_config('role', me::text, true);
    if exists (select 1 from deck_stages where work_id = w1) or exists (select 1 from cell_states where work_id = w1) then
      raise exception '0065: deleting a work left its steps or states';
    end if;
    select s.id into t1 from deck_stages s where s.layout_id = lc and s.work_id = w2;
    insert into cells (deck_id, layout_id, code, x, y, w, h, area_m2) values (d, lc, 'C1', 0, 0, 1, 1, 1)
    returning id into uid;
    insert into cell_states (cell_id, work_id, deck_id, stage_id) values (uid, w2, d, t1);
    set constraints all immediate;
    set constraints all deferred;
    perform set_config('role', 'authenticated', true);
    delete from decks where id = d;
    perform set_config('role', me::text, true);
    if exists (select 1 from deck_stages where deck_id = d) or exists (select 1 from cell_states where deck_id = d) then
      raise exception '0065: deleting a deck left its steps or states';
    end if;
    set constraints all immediate;

    raise exception using errcode = 'SLPRB', message = '0065 probe rolled back';
  exception when sqlstate 'SLPRB' then
    null;
  end;
  if auth.uid() is not null or current_user <> me then
    raise exception '0065: the probe caller outlived its rollback';
  end if;
end $$;
