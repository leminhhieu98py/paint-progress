import type { Cell, Deck, DeckEvent, DeckLayout, Effort, Stage, Work } from '../domain/types'
import { readAll } from './pipingApi/shared'
import { supabase } from './supabase'
import {
  LAYOUT_COLUMNS, assembleProjectModel, layoutRowsOf, mapCellGeometry, mapLayout, weightRowsOf, withCells,
  type CellRowIn, type DeckRowIn, type ProjectModel, type StateRowIn, type WorkDeckRow, type WorkRow,
} from './workModel'

export type { DeckEvent } from '../domain/types'
export type { DeckMeta, ProjectModel } from './workModel'

/**
 * One deck as `/admin/progress` needs it: the whole deck, its own paint spec,
 * and enough of the drawing to render it.
 *
 * Deliberately not `ProjectRow` from projectsApi, which carries one rolled-up
 * percentage per project and no geometry, and not `GsDeck` from gsApi, which
 * carries no stages and no cells. The progress screen draws two canvases over
 * the real bays and needs all of it in one shape.
 */
/** Who last moved a cell's stage, and when. Kept beside the deck rather than on
 *  `Cell`: the domain type is the geometry and the progress, and every screen
 *  that draws a bay would otherwise carry two fields it never reads. Only the
 *  per-deck report sheet wants them. */
export interface CellAudit {
  updatedAt: string | null
  updatedBy: string | null
}

export interface DeckProgressEntry {
  seq: number
  deck: Deck
  stages: Stage[]
  imagePath: string | null
  imageW: number | null
  imageH: number | null
  /** 'prorated' means the areas were divided out of the declared deck total
   *  rather than measured off guides -- spec §9 requires the report to say so. */
  areaSource: 'guides' | 'prorated'
  /** Keyed by cell id. */
  audit: Record<string, CellAudit>
  /** The deck's drawings in seq order (5.0.0); absent: the legacy single drawing above. */
  layouts?: DeckLayout[]
}

/**
 * The deck with its coats and its layouts (0063) -- not its bays, which
 * `listDeckCellRows` reads paged: an embed is one request, and PostgREST's
 * row cap would cut it silently (T7).
 */
const DECK_SELECT =
  'id, seq, code, name, total_area_m2, area_source, image_path, image_w, image_h,'
  + ' kpi_plan_color, kpi_actual_color,'
  + ' deck_stages(id, work_id, deck_id, layout_id, seq, name, color, weight),'
  + ` deck_layouts(${LAYOUT_COLUMNS})`
const WORK_SELECT = 'id, project_id, seq, name, kind, weight, counts, manual_progress, quantity_label, unit'
const STATE_SELECT = 'cell_id, work_id, deck_id, stage_id, note, updated_at, updated_by'
/** A (work, deck)'s layout weights, embedded in its work_decks row (0063). */
const WEIGHTS_EMBED = 'work_layouts(layout_id, weight)'

/** The bay columns every loader reads: geometry, quantity, layout (0063). */
export const CELL_SELECT = 'id, deck_id, layout_id, code, x, y, w, h, area_m2, qty_manual'
/** Rows per page of a bay read (PostgREST's db-max-rows). */
export const CELL_PAGE = 1000
/** Deck ids per `.in()` filter, so a project-wide read keeps its URL short. */
const DECK_ID_BATCH = 100

/**
 * Every bay of these decks, paged in CELL_PAGE rows ordered by (code, id) --
 * a total order, so two pages can neither overlap nor skip (contract §4.6,
 * T7). The deck ids go in batches of DECK_ID_BATCH. No ids, no request.
 */
export async function listDeckCellRows(deckIds: string[], columns: string = CELL_SELECT): Promise<CellRowIn[]> {
  const rows: CellRowIn[] = []
  for (let i = 0; i < deckIds.length; i += DECK_ID_BATCH) {
    const batch = deckIds.slice(i, i + DECK_ID_BATCH)
    rows.push(...await readAll<CellRowIn>((a, b) => supabase
      .from('cells')
      .select(columns)
      .in('deck_id', batch)
      .order('code', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b)))
  }
  return rows
}

/**
 * PostgREST answers at most 1000 rows per request (the project's `db-max-rows`)
 * and reports no error -- the same cap the event pager further down works
 * around.
 *
 * `cell_states` holds one row per (bay, work), so the row count is bays times
 * works, not bays. The eleven-deck project in Feedback Rv5 (185-241 bays each)
 * crossed the cap several times over: an unpaged read came back with the first
 * 1000 rows, the decks whose rows fell past it assembled with no states at all,
 * and the rollup printed 0,00% for decks that had been worked for weeks.
 * Nothing errored, and which decks lost depended on the order Postgres happened
 * to return -- which is why one screenshot showed a deck at 31,48% and the next
 * at 0,00%.
 *
 * Ordered by `cell_id` THEN `work_id`, which is the whole primary key: the
 * window is then total and two pages can neither overlap nor skip. `cell_id`
 * alone leaves the rows of one bay in an arbitrary order across a boundary.
 *
 * Every `cell_states` read in the app goes through here, one deck or eleven --
 * so RV5-03's "assert a short read" case does not arise, because no read is
 * left unpaged. A single deck is not exempt: 241 bays in five works is already
 * 1205 rows. Paging costs nothing when the deck is small, since a short first
 * page ends the loop -- exactly the one request the unpaged version made.
 */
export const STATE_PAGE = 1000

export async function listCellStates(columns: string, deckIds: string[]): Promise<StateRowIn[]> {
  const rows: StateRowIn[] = []
  for (let from = 0; ; from += STATE_PAGE) {
    const { data, error } = await supabase
      .from('cell_states')
      .select(columns)
      .in('deck_id', deckIds)
      .order('cell_id', { ascending: true })
      .order('work_id', { ascending: true })
      .range(from, from + STATE_PAGE - 1)
    if (error) throw new Error(error.message)
    const page = (data ?? []) as unknown as StateRowIn[]
    rows.push(...page)
    if (page.length < STATE_PAGE) break
  }
  return rows
}

/**
 * The whole project as the work model: every work with its decks, each deck's
 * bays projected for that work, plus the deck list and the per-work audit.
 *
 * Works (with their deck weights), decks (with geometry and coats) and states,
 * assembled by `assembleProjectModel`, which is where the decisions live and
 * are tested. The states arrive through `listCellStates`, so they are as many
 * reads as the project needs rather than one truncated one. The state read is
 * skipped when there are no decks: `.in('deck_id', [])` is a round trip for
 * nothing.
 */
export async function loadProjectModel(projectId: string): Promise<ProjectModel> {
  const worksQuery = await supabase
    .from('works')
    .select(`${WORK_SELECT}, work_decks(deck_id, weight, deadline, ${WEIGHTS_EMBED})`)
    .eq('project_id', projectId)
    .order('seq')
  if (worksQuery.error) throw new Error(worksQuery.error.message)
  const decksQuery = await supabase
    .from('decks')
    .select(DECK_SELECT)
    .eq('project_id', projectId)
    .order('seq')
  if (decksQuery.error) throw new Error(decksQuery.error.message)

  const works = (worksQuery.data ?? []) as unknown as (WorkRow & { work_decks?: WorkDeckRow[] })[]
  const deckRows = (decksQuery.data ?? []) as unknown as DeckRowIn[]
  const deckIds = deckRows.map((d) => d.id)

  let states: StateRowIn[] = []
  let cells: CellRowIn[] = []
  if (deckIds.length > 0) {
    cells = await listDeckCellRows(deckIds)
    states = await listCellStates(STATE_SELECT, deckIds)
  }

  const workDecks = works.flatMap((w) => (w.work_decks ?? []).map((wd) => ({ ...wd, work_id: w.id })))
  return assembleProjectModel({
    works,
    workDecks,
    decks: withCells(deckRows, cells),
    states,
    layouts: layoutRowsOf(deckRows),
    layoutWeights: weightRowsOf(workDecks),
  })
}

/** One deck seen through one bays work: its coats and its bays' states for that work. */
export interface DeckWorkView {
  work: Work
  /** D_wd. */
  weight: number
  /** Hạn hoàn thành of this (work, deck), ISO date-only, or null (0031). */
  deadline: string | null
  /** As `WorkDeckEntry.stages`: grouped rows on a deck with several drawings. */
  stages: Stage[]
  /** Each drawing's own steps (0065); only on a deck with several drawings. */
  layoutStages?: ReadonlyMap<string, Stage[]>
  /** The deck's bays projected for this work. */
  cells: Cell[]
  /** Keyed by cell id. */
  audit: Record<string, CellAudit>
  /** w_L of this work per layout (0063); absent: the default shares. */
  layoutWeights?: ReadonlyMap<string, number>
}

/** A deck with one view per bays work it is part of. */
export interface DeckWorks {
  seq: number
  /** Geometry; every bay reads not-started here. The views carry the states. */
  deck: Deck
  imagePath: string | null
  imageW: number | null
  imageH: number | null
  areaSource: 'guides' | 'prorated'
  works: DeckWorkView[]
  /** The deck's drawings in seq order (0063); also on `deck.layouts`. */
  layouts?: DeckLayout[]
}

/**
 * One deck for its own screen: geometry once, and a view per bays work the
 * deck is part of. Reads the deck, its work memberships (with each work
 * embedded), and its states; assembles through the same function the project
 * loader uses, so the two screens cannot disagree about a bay.
 */
export async function loadDeckWorks(deckId: string): Promise<DeckWorks | null> {
  const deckQuery = await supabase.from('decks').select(DECK_SELECT).eq('id', deckId)
  if (deckQuery.error) throw new Error(deckQuery.error.message)
  const deckRow = ((deckQuery.data ?? []) as unknown as DeckRowIn[])[0]
  if (!deckRow) return null

  const membershipQuery = await supabase
    .from('work_decks')
    .select(`work_id, deck_id, weight, deadline, works!inner(${WORK_SELECT}), ${WEIGHTS_EMBED}`)
    .eq('deck_id', deckId)
  if (membershipQuery.error) throw new Error(membershipQuery.error.message)
  const cells = await listDeckCellRows([deckId])
  const states = await listCellStates(STATE_SELECT, [deckId])

  const memberships = (membershipQuery.data ?? []) as unknown as (WorkDeckRow & { works: WorkRow })[]
  const [row] = withCells([deckRow], cells)
  const model = assembleProjectModel({
    works: memberships.map((m) => m.works),
    workDecks: memberships,
    decks: [row],
    states,
    layouts: layoutRowsOf([deckRow]),
    layoutWeights: weightRowsOf(memberships),
  })

  const meta = model.decks[0]
  const layouts = (deckRow.deck_layouts ?? []).map(mapLayout).sort((a, b) => a.seq - b.seq)
  return {
    seq: meta.seq,
    deck: {
      id: meta.id,
      code: meta.code,
      name: meta.name,
      totalAreaM2: meta.totalAreaM2,
      cells: (row.cells ?? []).map((c): Cell => ({ ...mapCellGeometry(c), stageId: null, note: '' })),
      ...(layouts.length > 0 ? { layouts } : {}),
    },
    imagePath: meta.imagePath,
    imageW: meta.imageW,
    imageH: meta.imageH,
    areaSource: meta.areaSource,
    ...(layouts.length > 0 ? { layouts } : {}),
    works: model.models
      .filter((m) => m.work.kind === 'bays' && m.decks.length > 0)
      .map((m) => ({
        work: m.work,
        weight: m.decks[0].weight,
        deadline: m.decks[0].deadline ?? null,
        stages: m.decks[0].stages,
        ...(m.decks[0].layoutStages ? { layoutStages: m.decks[0].layoutStages } : {}),
        cells: m.decks[0].deck.cells,
        audit: model.audit[m.work.id] ?? {},
        ...(m.decks[0].layoutWeights ? { layoutWeights: m.decks[0].layoutWeights } : {}),
      })),
  }
}

/** The most recent stage change anyone made, anywhere the reader can see. */
export interface ProgressEvent {
  /** ISO timestamp, as `timestamptz` comes back from PostgREST. */
  at: string
  cellCode: string
  /** The bay's layout (R8-SAN); null when the embed came back empty. */
  layoutName: string | null
  /** The bay's deck has more than one layout: the code reads «layout · code». */
  multiLayout: boolean
  /** null is a bay sent back to "not started", which is a real thing a GS does. */
  toStageName: string | null
  byName: string | null
  byUsername: string | null
}

/** One note a foreman left on a bay, with the coat it was recorded against. */
export interface CellNote {
  /** cell_events.id -- stable, and the only key a list of notes can use: two
   *  notes on one bay can share a coat, a person and even a minute. */
  id: number
  at: string
  /** The coat the bay moved TO. Null for a move back to "not started". */
  stageName: string | null
  note: string
  byName: string | null
  byUsername: string | null
  /** The work the note's stage change belongs to (0024). */
  workName: string | null
  /** cell_events.by. Present even when `profiles` refuses the join: a tablet
   *  cannot read other people's profiles and resolves the name elsewhere. */
  byId: string | null
  /** The admin's version for the XLSX (0023). Null: print `note` as written. */
  reportNote: string | null
  /** True keeps the note out of the XLSX. The screens still show it. */
  reportHidden: boolean
  reportEditedByName: string | null
  reportEditedAt: string | null
}

/**
 * Every note ever left on one bay, newest first.
 *
 * `cells.note` holds only the latest one -- it is overwritten by each stage
 * change, because the drawing needs one flag per bay and the tablet writes the
 * note in the same statement as the coat. The history is in `cell_events`,
 * where 0019 copies each note as it was written, so a bay that went Blast →
 * Coat 2 → Coat 3 with a remark at each step has all three here and one on
 * `cells`.
 *
 * That is the whole reason this exists: the admin was reading a single line and
 * had no way to know it was the third of three, or what the first two said
 * about the bay they are being asked to pay for.
 *
 * Newest first, unlike a chat thread. Each note belongs to a different coat and
 * the current one is the one being acted on; making the reader scroll a
 * five-coat history to reach it would be the wrong way round.
 *
 * Events with no note are dropped rather than rendered blank: a stage change
 * without a remark is not a message, and 184 empty rows would bury the ones
 * that are.
 *
 * Two joins onto `profiles` -- the author and, since 0023, whoever last
 * touched the report copy -- so each names its foreign key; PostgREST cannot
 * pick between two paths to one table on its own. The raw `by` id travels
 * beside the author embed because the embed is behind profiles' RLS: on a
 * tablet it comes back null, and the GS screen resolves the name through
 * `coworker_names()` instead.
 */
export async function listCellNotes(cellId: string): Promise<CellNote[]> {
  const { data, error } = await supabase
    .from('cell_events')
    .select(
      'id, at, to_stage_name, work_name, note, by, author:profiles!cell_events_by_fkey(username, full_name),'
      + ' report_note, report_hidden, report_edited_at,'
      + ' report_editor:profiles!cell_events_report_edited_by_fkey(full_name)',
    )
    .eq('cell_id', cellId)
    .order('at', { ascending: false })
  if (error) throw new Error(error.message)

  return (data ?? [])
    .map((r) => {
      const row = r as unknown as Record<string, unknown>
      const author = row.author as { username?: string; full_name?: string } | null
      const editor = row.report_editor as { full_name?: string } | null
      return {
        id: Number(row.id),
        at: row.at as string,
        stageName: (row.to_stage_name as string | null) ?? null,
        workName: (row.work_name as string | null) ?? null,
        // Null on events recorded before 0019, empty on a change with no
        // remark. Both mean "nothing was written".
        note: ((row.note as string | null) ?? '').trim(),
        byName: author?.full_name ?? null,
        byUsername: author?.username ?? null,
        byId: (row.by as string | null) ?? null,
        reportNote: (row.report_note as string | null) ?? null,
        reportHidden: Boolean(row.report_hidden),
        reportEditedByName: editor?.full_name ?? null,
        reportEditedAt: (row.report_edited_at as string | null) ?? null,
      }
    })
    .filter((n) => n.note !== '')
}

/**
 * The admin's report-facing decision about one note (0023).
 *
 * Through the definer function, never the table: 0008 revoked every client
 * write on `cell_events` and nothing here re-grants one. The function checks
 * `is_admin()` itself and stamps who and when.
 *
 * Whitespace is sent as null. The dialog prefills the box with the current
 * text, so "clear it and save" is how the admin says "print the original
 * again" -- storing '' would print an empty cell instead.
 */
export async function setReportNote(
  eventId: number,
  reportNote: string | null,
  hidden: boolean,
): Promise<void> {
  const trimmed = (reportNote ?? '').trim()
  const { error } = await supabase.rpc('set_report_note', {
    p_event_id: eventId,
    p_report_note: trimmed === '' ? null : trimmed,
    p_hidden: hidden,
  })
  if (error) throw new Error(error.message)
}

/**
 * Every stage change on one deck, oldest first.
 *
 * The report's per-deck sheet lists these one per row -- the client asked for
 * the history of what was done, not a snapshot of where each bay stands
 * (Feedback Rv1: "100 ô, full 4 lớp = 400 hàng").
 *
 * `cell_events` carries no deck id; the deck is reached through the cell.
 * `!inner` matters: without it PostgREST treats the embedded filter as a
 * condition on the EMBED and returns every event on every deck with `cells`
 * nulled where it did not match -- a report of the whole project under one
 * deck's name.
 *
 * Unlike `listCellNotes`, events with no note are KEPT. There the note is the
 * point; here the change is, and a coat recorded without a remark is still a
 * coat recorded.
 */
const EVENT_SELECT =
  'id, at, to_stage_name, work_name, by, note, report_note, report_hidden,'
  + ' lead_name, painter_name, work_hours, waste_hours, waste_reason, waste_order, effort_edited_at,'
  + ' effort_editor:profiles!cell_events_effort_edited_by_fkey(full_name),'
  + ' cells!inner(deck_id, layout_id, code, area_m2, decks!inner(name, project_id))'

const numberOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

/** One `cell_events` row with the embeds EVENT_SELECT asks for. */
function mapEventRow(r: unknown): DeckEvent {
  const row = r as Record<string, unknown>
  // A many-to-one embed: PostgREST returns one object, whatever supabase-js
  // infers without a generated Database type (see adminApi.listGsUsers).
  const cell = row.cells as unknown as {
    code: string; layout_id?: string | null; area_m2: string | number; decks: { name: string }
  }
  const editor = row.effort_editor as { full_name?: string } | null
  return {
    id: Number(row.id),
    deckName: cell.decks?.name ?? '',
    cellCode: cell.code,
    // Codes repeat across a deck's layouts (R8-SAN-7): the bay is (layout, code).
    ...(cell.layout_id ? { layoutId: cell.layout_id } : {}),
    cellAreaM2: Number(cell.area_m2),
    workName: (row.work_name as string | null) ?? null,
    toStageName: (row.to_stage_name as string | null) ?? null,
    at: row.at as string,
    byId: (row.by as string | null) ?? null,
    note: ((row.note as string | null) ?? '').trim(),
    reportNote: (row.report_note as string | null) ?? null,
    reportHidden: Boolean(row.report_hidden),
    // Rows before 0030 hold null in every effort column; the domain reads ''
    // and null, never undefined, so the blanks are normalised here.
    effort: {
      leadName: (row.lead_name as string | null) ?? '',
      painterName: (row.painter_name as string | null) ?? '',
      workHours: numberOrNull(row.work_hours),
      wasteHours: numberOrNull(row.waste_hours),
      wasteReason: (row.waste_reason as string | null) ?? '',
      wasteOrder: (row.waste_order as string | null) ?? '',
    },
    effortEditedAt: (row.effort_edited_at as string | null) ?? null,
    effortEditedByName: editor?.full_name ?? null,
  }
}

/**
 * PostgREST answers at most 1000 rows per request (the project's
 * `db-max-rows`), silently. Main Deck on dev already holds 1194 events, so a
 * single read printed 1000 rows on the report and called it the history.
 * Every event read pages through in steps of EVENT_PAGE until a short page
 * comes back. Ordered by `at` THEN `id`: the 0024 backfill stamped hundreds
 * of rows with one timestamp, and without the tiebreak two pages could
 * overlap or skip.
 */
export const EVENT_PAGE = 1000

async function listEvents(filter: (q: EventQuery) => EventQuery): Promise<DeckEvent[]> {
  const rows: unknown[] = []
  for (let from = 0; ; from += EVENT_PAGE) {
    const { data, error } = await filter(supabase.from('cell_events').select(EVENT_SELECT))
      .order('at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + EVENT_PAGE - 1)
    if (error) throw new Error(error.message)
    const page = data ?? []
    rows.push(...page)
    if (page.length < EVENT_PAGE) break
  }
  return rows.map(mapEventRow)
}

type EventQuery = ReturnType<ReturnType<typeof supabase.from>['select']>

export async function listDeckEvents(deckId: string): Promise<DeckEvent[]> {
  return listEvents((q) => q.eq('cells.deck_id', deckId))
}

/**
 * Every stage change in one project, oldest first, for the productivity
 * dashboard (Feedback Rv2, item 12). Reached through cell -> deck, both
 * `!inner` so the project filter filters rows. RLS scopes a GS or viewer to
 * the works they hold (`my_works()`, 0028), so the same call serves every role.
 */
export async function listProjectEvents(projectId: string): Promise<DeckEvent[]> {
  return listEvents((q) => q.eq('cells.decks.project_id', projectId))
}

/**
 * Admin backfill of the effort on one event (0030): Linh's answer to the rows
 * written before hours existed. Like `setReportNote`, a definer function that
 * checks `is_admin()` itself and stamps who and when; nothing here re-grants a
 * write on `cell_events`. Names are trimmed here and again in the function,
 * so whitespace never reaches the dashboard as a "lead".
 */
export async function setCellEventEffort(eventId: number, effort: Effort): Promise<void> {
  const { error } = await supabase.rpc('set_cell_event_effort', {
    p_event_id: eventId,
    p_lead_name: effort.leadName.trim(),
    p_painter_name: effort.painterName.trim(),
    p_work_hours: effort.workHours,
    p_waste_hours: effort.wasteHours,
    p_waste_reason: effort.wasteReason.trim(),
    p_waste_order: effort.wasteOrder.trim(),
  })
  if (error) throw new Error(error.message)
}

/**
 * The single newest row of `cell_events`.
 *
 * Answers the one question the projects header cannot answer from the rollup:
 * is anything still happening? A percentage that has not moved in a week looks
 * exactly like one that moved five minutes ago.
 *
 * Read from `cell_events` rather than from `cells.updated_at` because the
 * event carries the stage NAME the bay moved to. 0005 denormalised those names
 * onto the event precisely so this read needs no join to `project_stages` --
 * and so the record survives the stage row being deleted afterwards.
 *
 * Scoped by RLS, not by an argument: `cell_events_admin_read` gives an admin
 * every row and `cell_events_member_read` gives a GS only their own projects'.
 * Passing a project id here would be a filter the database already applies.
 */
export async function latestProgressEvent(): Promise<ProgressEvent | null> {
  const { data, error } = await supabase
    .from('cell_events')
    // The constraint hint is load-bearing: cell_events has had two foreign
    // keys onto profiles since 0023 (by, report_edited_by), and an unhinted
    // embed is refused as ambiguous -- which this screen swallowed as "no
    // event yet".
    // The deck's layout ids, counted here: `deck_layouts(count)` needs the
    // aggregate switch PostgREST ships off.
    .select('at, to_stage_name, cells(code, layout:deck_layouts!cells_layout_fkey(name), decks(deck_layouts(id))), by:profiles!cell_events_by_fkey(username, full_name)')
    .order('at', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)

  const row = (data ?? [])[0] as Record<string, unknown> | undefined
  if (!row) return null

  const cell = row.cells as {
    code?: string
    layout?: { name?: string } | null
    decks?: { deck_layouts?: { id: string }[] } | null
  } | null
  const by = row.by as { username?: string; full_name?: string } | null
  const layoutName = cell?.layout?.name ?? null
  return {
    at: row.at as string,
    cellCode: cell?.code ?? '',
    layoutName,
    multiLayout: layoutName !== null && (cell?.decks?.deck_layouts?.length ?? 0) > 1,
    toStageName: (row.to_stage_name as string | null) ?? null,
    byName: by?.full_name ?? null,
    byUsername: by?.username ?? null,
  }
}
