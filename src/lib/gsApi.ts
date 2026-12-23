import { REALTIME_SUBSCRIBE_STATES } from '@supabase/supabase-js'
import { polyOfRow } from '../domain/shape'
import {
  EMPTY_EFFORT, type Cell, type DeckLayout, type Effort, type Stage, type Work, type WorkLayout, type WorkModel,
} from '../domain/types'
import { readAll } from './pipingApi/shared'
import { listCellStates, listDeckCellRows } from './progressApi'
import {
  LAYOUT_COLUMNS, assembleProjectModel, layoutRowsOf, layoutsTotal, mapLayout, mapWork, resolveStages, weightRowsOf,
  withCells,
  type CellRowIn, type DeckRowIn, type LayoutRowIn, type StageRowIn, type WorkDeckRow, type WorkRow,
} from './workModel'
import { supabase } from './supabase'

/**
 * A deck as the GS screen needs it: the drawing, its pixel dimensions, and the
 * authoritative area every percentage divides by.
 *
 * Deliberately not decksApi's `DeckRow`, which also carries `projectId` and
 * `cellCount` -- the GS screen has the project id from the route and counts
 * nothing, and inventing two fields to satisfy a shared type would make the
 * payload lie about what was fetched.
 */
export interface GsDeck {
  id: string
  seq: number
  name: string
  code: string
  imagePath: string | null
  imageW: number | null
  imageH: number | null
  /** Authoritative deck area. The denominator for every percentage (spec §3.2). */
  totalAreaM2: number
  areaSource: 'guides' | 'prorated'
  /**
   * The deck's drawings in seq order (0063). `loadGsProject` always reads
   * them (every deck has at least one); absent only on a row read without
   * the embed, which the domain treats as the legacy single drawing.
   */
  layouts?: DeckLayout[]
}

/** A work with the decks it holds. A `manual` one holds none. */
export interface GsWork extends Work {
  deckIds: string[]
}

export interface GsProject {
  /** The decks of the works below, then in seq order also those in no work -- see `loadGsProject`. */
  decks: GsDeck[]
  /** Every work of the project this session may read, in seq order, manual and uncounted ones too (R9B-WORK). */
  works: GsWork[]
  /**
   * Whether the signed-in user may read this project at all.
   *
   * Fetched because RLS makes a refusal and an empty project indistinguishable
   * from the outside: `/gs/:projectId` gates on role alone, so a GS deep-linking
   * to a project they are not in gets zero stages and zero decks -- no error, no
   * empty payload to catch -- and the screen renders "Sàn này chưa có bản vẽ"
   * over "Tổng diện tích sàn: 0,00 m²". That is the exact shape of a project
   * whose drawings the admin has not uploaded yet. This project's rule, adopted
   * after a Phase 1 defect of the same class, is that a refusal must never
   * render as missing data.
   *
   * Read from `projects`, not `project_members`, since 0034: a viewer reads
   * every project and holds no membership row for any of them, so the row
   * `projects_member_read` lets through -- `my_projects()`, the same predicate
   * every other read on this screen goes through -- is the one fact that means
   * "this session may see this project" for a GS and a viewer alike. It cannot
   * tell "not yours" from "does not exist", and deliberately does not try: both
   * get the same message, so nothing leaks about which ids exist.
   */
  isMember: boolean
  /**
   * The project's name, from the same row `isMember` is read from; null when
   * that row is not readable. The field header shows it, so it needs no read
   * of its own (M-1).
   */
  name: string | null
  /**
   * The layout weights of every (work, deck) this session may read (0063
   * `work_layouts`, RLS: `my_works()`); `layoutWeightMap` picks one pair's.
   */
  layoutWeights: WorkLayout[]
}

export type GsRealtimeStatus = 'subscribed' | 'disconnected'

/**
 * One mapper for both read paths.
 *
 * decksApi.listLayoutCells maps the same `cells` columns, and mapCellRow is a
 * deliberate near-duplicate rather than a call into it: the realtime payload is
 * not a PostgREST select result, and having the socket and the query disagree
 * about how a row becomes a Cell is exactly the divergence that would put two
 * different area values on one screen.
 *
 * Every numeric column is coerced. PostgREST returns `numeric` as a string, and
 * Realtime's own conversion has changed across versions; an uncoerced area_m2
 * makes `sum + cell.areaM2` concatenate, which renders as a plausible-looking
 * number rather than throwing.
 */
function mapCellRow(row: Record<string, unknown>): Cell {
  return {
    id: row.id as string,
    code: row.code as string,
    x: Number(row.x),
    y: Number(row.y),
    w: Number(row.w),
    h: Number(row.h),
    ...polyOfRow(row.poly),
    areaM2: Number(row.area_m2),
    stageId: (row.stage_id as string | null) ?? null,
    note: (row.note as string | null) ?? '',
    // 0063; only when the row carries them (a select or payload without the columns leaves them out).
    ...(row.layout_id ? { layoutId: row.layout_id as string } : {}),
    ...(row.qty_manual === undefined || row.qty_manual === null ? {} : { qtyManual: Boolean(row.qty_manual) }),
  }
}

/** A deck_layouts row embedded with this session's weights of it. */
type GsLayoutRow = LayoutRowIn & { work_layouts?: { work_id: string; weight: string | number }[] }

/**
 * The project's decks and whether the caller is a member of it at all -- in one
 * parallel batch.
 *
 * Stages are not here: they belong to a deck, so the screen fetches the active
 * deck's own set once the foreman has picked one.
 *
 * The membership read rides along here rather than being a second call from the
 * screen so that the two cannot land in different render passes: a screen that
 * learned "no decks" before "not a member" would flash the empty-project state
 * at somebody it is about to refuse.
 *
 * `seesEveryWork`: the role reads every work of the project (a viewer, 0034).
 * A GS does when their membership says `all_works`. Only then is a deck that no
 * work here holds known to be in none; for a GS of some works it may be in one
 * RLS hides, so it is left out, as before.
 */
export async function loadGsProject(projectId: string, seesEveryWork = false): Promise<GsProject> {
  const [decksResult, membershipResult, worksResult] = await Promise.all([
    // The layouts ride on the deck read, each with the weights RLS lets this
    // session see (0063: work_layouts_member_read, my_works()).
    supabase
      .from('decks')
      .select('id, seq, name, code, image_path, image_w, image_h, total_area_m2, area_source,'
        + ` deck_layouts(${LAYOUT_COLUMNS}, work_layouts(work_id, weight))`)
      .eq('project_id', projectId)
      .order('seq'),
    supabase
      .from('projects')
      // The caller's own membership only (project_members_self_read).
      .select('id, name, project_members(all_works)')
      .eq('id', projectId)
      .limit(1),
    // The works, and by them the decks this session may actually work on (Feedback Rv4).
    //
    // 0028 narrows works, work_decks, deck_stages and cell_states to
    // `my_works()`, but NOT decks -- a deck belongs to the project, not to a
    // work, and the admin's screens need them all. On the foreman's screen
    // that left a tab for every deck of the project, and opening one he had no
    // work on showed only "Sàn này chưa được gán công việc nào" (Linh: "vẫn
    // thấy các tab tương ứng, gây rối và khó sử dụng").
    //
    // `works` and `work_decks` ARE narrowed, so the rows that come back here are exactly
    // the decks this account is entitled to. An admin reads every row and sees
    // every deck, which is what the admin should see.
    supabase
      .from('works')
      .select('id, project_id, seq, name, kind, weight, counts, manual_progress, quantity_label, unit, work_decks(deck_id)')
      .eq('project_id', projectId)
      .order('seq'),
  ])
  if (decksResult.error) throw new Error(decksResult.error.message)
  // Thrown, not treated as "not a member": a failed membership read is a network
  // or policy fault, and reporting it as a refusal would tell a foreman with a
  // dropped tether to go and find the administrator.
  if (membershipResult.error) throw new Error(membershipResult.error.message)
  if (worksResult.error) throw new Error(worksResult.error.message)

  const works: GsWork[] = ((worksResult.data ?? []) as unknown as (WorkRow & { work_decks?: { deck_id: string }[] })[])
    // A bays work switched to «Nhập tay» keeps its rows; it holds no deck, as in assembleProjectModel.
    .map((row) => ({ ...mapWork(row), deckIds: row.kind === 'bays' ? (row.work_decks ?? []).map((d) => d.deck_id) : [] }))
  const covered = new Set(works.flatMap((w) => w.deckIds))

  const projectRow = ((membershipResult.data ?? []) as {
    id: string; name: string; project_members?: { all_works: boolean }[]
  }[])[0]
  const everyWork = seesEveryWork || (projectRow?.project_members ?? []).some((m) => m.all_works)
  const deckRows = ((decksResult.data ?? []) as unknown as Record<string, unknown>[])
    .filter((d) => everyWork || covered.has(d.id as string))
  const layoutsOf = (d: Record<string, unknown>): DeckLayout[] | undefined => {
    const rows = d.deck_layouts as GsLayoutRow[] | undefined
    return rows ? rows.map(mapLayout).sort((a, b) => a.seq - b.seq) : undefined
  }
  // A GS-drawn layout's denominator is the sum of its bays (R8-SAN-5): those
  // bays' quantities, paged; nothing to read when no layout is GS-drawn.
  const gsLayoutIds = deckRows.flatMap((d) => (layoutsOf(d) ?? []).filter((l) => l.gsEdit).map((l) => l.id))
  // Layout ids in batches of 100 per `.in()`, so the URL stays short.
  const gsCells: CellRowIn[] = []
  for (let i = 0; i < gsLayoutIds.length; i += 100) {
    const batch = gsLayoutIds.slice(i, i + 100)
    gsCells.push(...await readAll<CellRowIn>((a, b) => supabase
      .from('cells')
      .select('id, deck_id, layout_id, area_m2')
      .in('layout_id', batch)
      .order('code', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b)))
  }
  const layoutWeights: WorkLayout[] = deckRows.flatMap((d) => ((d.deck_layouts ?? []) as GsLayoutRow[])
    .flatMap((l) => (l.work_layouts ?? []).map((w) => ({
      workId: w.work_id, deckId: l.deck_id, layoutId: l.id, weight: Number(w.weight),
    }))))
  return {
    isMember: projectRow !== undefined,
    name: projectRow?.name ?? null,
    works,
    decks: deckRows.map((d) => {
      const layouts = layoutsOf(d)
      const cells = gsCells.filter((c) => c.deck_id === d.id)
        .map((c) => ({ areaM2: Number(c.area_m2), ...(c.layout_id ? { layoutId: c.layout_id } : {}) }))
      return {
        id: d.id as string,
        seq: d.seq as number,
        name: d.name as string,
        code: d.code as string,
        imagePath: (d.image_path as string | null) ?? null,
        imageW: (d.image_w as number | null) ?? null,
        imageH: (d.image_h as number | null) ?? null,
        // Σ D_L at 3 decimals, as the other loaders; the stored total is a 2-decimal legacy copy.
        totalAreaM2: layouts ? layoutsTotal(layouts, cells) : Number(d.total_area_m2),
        areaSource: d.area_source as 'guides' | 'prorated',
        ...(layouts ? { layouts } : {}),
      }
    }),
    layoutWeights,
  }
}

/**
 * A deck's bays, geometry only, every layout's, with the layout each is drawn
 * on. Since 0024 a bay's position lives in cell_states, one row per work; the
 * screen lays the selected work's states (listDeckStates) over these, so every
 * bay comes back not started here. Paged by (code, id) -- codes repeat across
 * layouts since 0063, and a deck can pass PostgREST's 1000-row cap (T7).
 */
export async function listDeckCells(deckId: string): Promise<Cell[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) => supabase
    .from('cells')
    .select('id, code, x, y, w, h, poly, area_m2, layout_id, qty_manual')
    .eq('deck_id', deckId)
    .order('code')
    .order('id')
    .range(a, b))
  return rows.map(mapCellRow)
}

/**
 * Who a tablet may name: every admin, and everyone sharing a project with the
 * signed-in GS. Keyed by user id.
 *
 * `profiles` is admin-plus-self behind RLS, so a GS asking it directly learns
 * nobody's name but their own -- and the note thread would print "Không rõ
 * người ghi" on every remark. `coworker_names()` (0022) is a definer function
 * that decides the audience itself and returns two columns, which is the
 * narrowest window that answers the question.
 *
 * Throws on failure rather than returning `{}`: an empty map and a failed
 * read render identically, and it is the screen's decision to carry on with
 * anonymous notes, not this function's.
 */
export async function listCoworkerNames(): Promise<Record<string, string>> {
  const { data, error } = await supabase.rpc('coworker_names')
  if (error) throw new Error(error.message)
  const names: Record<string, string> = {}
  for (const r of (data ?? []) as { id: string; full_name: string }[]) names[r.id] = r.full_name
  return names
}

/**
 * The project's code and name, for the export a tablet makes of the deck tab
 * it has open (Feedback Rv1, item 6): the file is named `tien-do-<code>-<deck>`
 * and the workbook is headed with both.
 *
 * Its own read, made at export time, rather than a third query inside
 * loadGsProject: the screen never shows either field, and an export is a rare
 * action. RLS (`projects_member_read`) answers a non-member with zero rows,
 * which is refused here rather than turned into a file called
 * `tien-do--CD-...`: a nameless report is not a report.
 */
export async function loadGsProjectIdentity(
  projectId: string,
): Promise<{ code: string; name: string }> {
  const { data, error } = await supabase
    .from('projects')
    .select('code, name')
    .eq('id', projectId)
  if (error) throw new Error(error.message)
  const row = (data ?? [])[0] as { code: string; name: string } | undefined
  if (!row) throw new Error('Không đọc được dự án để đặt tên báo cáo.')
  return { code: row.code, name: row.name }
}

/** One bay's position in one work, as the tablet keeps it in memory. */
export interface CellStateView {
  stageId: string | null
  note: string
}

/**
 * A deck's bay states, indexed by work then by bay: states[workId][cellId].
 * A bay with no row for a work is simply absent, and reads as not started.
 *
 * Through `listCellStates` rather than a read of its own: `cell_states` is one
 * row per (bay, work), so even one deck can pass PostgREST's 1000-row cap, and
 * a truncated read here would blank bays the foreman had already ticked.
 */
export async function listDeckStates(
  deckId: string,
): Promise<Record<string, Record<string, CellStateView>>> {
  const rows = await listCellStates('cell_id, work_id, stage_id, note', [deckId])
  const index: Record<string, Record<string, CellStateView>> = {}
  for (const r of rows) {
    ;(index[r.work_id] ??= {})[r.cell_id] = { stageId: r.stage_id ?? null, note: r.note ?? '' }
  }
  return index
}

/** One bays work as the deck screen sees it: the work, its weight for this deck, its coats here. */
export interface DeckWork {
  work: Work
  /** D_wd. */
  weight: number
  /** As `WorkDeckEntry.stages`: grouped rows on a deck with several drawings. */
  stages: Stage[]
  /** Each drawing's own steps, in drawing order (0065); only on a deck with several drawings. */
  layoutStages: ReadonlyMap<string, Stage[]> | undefined
}

/**
 * The bays works a deck is part of, in seq order, each with its coats for
 * this deck: per drawing, and grouped by the work's drawing weights. What the
 * work selector above the drawing lists.
 *
 * `work_layouts` (0063: one row per drawing of the deck) says which drawings
 * there are, in what order and at what weight, so no third read is needed.
 */
export async function listDeckWorks(deckId: string): Promise<DeckWork[]> {
  const membershipQuery = await supabase
    .from('work_decks')
    .select('work_id, weight, works!inner(id, project_id, seq, name, kind, weight, counts, manual_progress, quantity_label, unit),'
      + ' work_layouts(layout_id, weight, deck_layouts(seq))')
    .eq('deck_id', deckId)
  if (membershipQuery.error) throw new Error(membershipQuery.error.message)
  const stagesQuery = await supabase
    .from('deck_stages')
    .select('id, work_id, layout_id, seq, name, color, weight')
    .eq('deck_id', deckId)
    .order('seq')
  if (stagesQuery.error) throw new Error(stagesQuery.error.message)

  const stageRows = (stagesQuery.data ?? []) as unknown as StageRowIn[]
  return ((membershipQuery.data ?? []) as unknown as {
    work_id: string
    weight: string | number
    works: WorkRow
    work_layouts?: { layout_id: string; weight: string | number; deck_layouts: { seq: number } | null }[]
  }[])
    .map((m) => ({
      work: mapWork(m.works),
      weight: Number(m.weight),
      ...resolveStages(
        stageRows.filter((s) => s.work_id === m.work_id),
        [...(m.work_layouts ?? [])]
          .sort((a, b) => (a.deck_layouts?.seq ?? 0) - (b.deck_layouts?.seq ?? 0))
          .map((l) => ({ id: l.layout_id, weight: Number(l.weight) })),
      ),
    }))
    .filter((m) => m.work.kind === 'bays')
    .sort((a, b) => a.work.seq - b.work.seq)
}

/**
 * The work models the deck tabs need: for each requested deck, every work of
 * the project with that deck alone inside it, so `summariseDeck` reads the
 * right weight and the right bays. Works (with weights), decks (with bays and
 * coats) and states, for any number of decks -- the states through
 * `listCellStates`, so a project past 1000 bay states pages instead of
 * labelling the truncated decks 0% (Feedback Rv5, item 2).
 *
 * Every requested deck gets an entry, including one in no work at all; the
 * caller divides by these, and a missing key would throw on the tab rather
 * than read 0%.
 */
export async function listProjectIndex(
  projectId: string,
  deckIds: string[],
): Promise<Record<string, WorkModel[]>> {
  if (deckIds.length === 0) return {}
  const worksQuery = await supabase
    .from('works')
    .select('id, project_id, seq, name, kind, weight, counts, manual_progress, quantity_label, unit,'
      + ' work_decks(deck_id, weight, work_layouts(layout_id, weight))')
    .eq('project_id', projectId)
    .order('seq')
  if (worksQuery.error) throw new Error(worksQuery.error.message)
  const decksQuery = await supabase
    .from('decks')
    .select('id, seq, code, name, total_area_m2, deck_stages(id, work_id, deck_id, layout_id, seq, name, color, weight),'
      + ` deck_layouts(${LAYOUT_COLUMNS})`)
    .in('id', deckIds)
  if (decksQuery.error) throw new Error(decksQuery.error.message)
  const cells: CellRowIn[] = await listDeckCellRows(deckIds, 'id, deck_id, layout_id, code, area_m2')
  const states = await listCellStates('cell_id, work_id, deck_id, stage_id, note', deckIds)

  const works = (worksQuery.data ?? []) as unknown as (WorkRow & { work_decks?: WorkDeckRow[] })[]
  const deckRows = (decksQuery.data ?? []) as unknown as DeckRowIn[]
  const workDecks = works.flatMap((w) => (w.work_decks ?? []).map((wd) => ({ ...wd, work_id: w.id })))
  const { models } = assembleProjectModel({
    works,
    workDecks,
    decks: withCells(deckRows, cells),
    states,
    layouts: layoutRowsOf(deckRows),
    layoutWeights: weightRowsOf(workDecks),
  })
  const index: Record<string, WorkModel[]> = {}
  for (const id of deckIds) {
    index[id] = models.map((m) => ({ ...m, decks: m.decks.filter((d) => d.deck.id === id) }))
  }
  return index
}

/**
 * The foreman's write: where this bay stands in this work, with the note that
 * goes with the change. An upsert on (cell, work) -- the first tick on a bay
 * for a work creates the row -- carrying exactly the columns a non-admin may
 * set plus deck_id, which the RLS policies and the realtime filter read;
 * cell_states_assert_gs_write rejects the whole write if anything else differs.
 *
 * `.select('cell_id')` is load-bearing: PostgREST answers a write RLS filtered
 * out with 204 and no rows, and without asking for them back this function
 * would report success for a write that never happened -- a bay deleted under
 * the tablet, or a project the foreman has just been removed from.
 */
export async function setCellState(
  cellId: string,
  workId: string,
  deckId: string,
  stageId: string | null,
  note = '',
  effort: Effort = EMPTY_EFFORT,
): Promise<void> {
  // The effort (0030) travels in the same statement as the stage, like the
  // note: the guard refuses either moving on its own, and the audit trigger
  // copies both onto the event this write produces.
  const { data, error } = await supabase
    .from('cell_states')
    .upsert(
      {
        cell_id: cellId, work_id: workId, deck_id: deckId, stage_id: stageId, note,
        lead_name: effort.leadName, painter_name: effort.painterName,
        work_hours: effort.workHours, waste_hours: effort.wasteHours,
        waste_reason: effort.wasteReason, waste_order: effort.wasteOrder,
      },
      { onConflict: 'cell_id,work_id' },
    )
    .select('cell_id')
  if (error) throw new Error(error.message)
  if (!data || data.length === 0) {
    throw new Error(`Cell ${cellId} was not updated: it no longer exists, or is no longer writable`)
  }
}

/** A state change as delivered by realtime. */
export interface CellStateChange {
  cellId: string
  workId: string
  stageId: string | null
  note: string
}

/**
 * Keep every tablet on this deck converged on bay states, and on bay deletions.
 *
 * States come from `cell_states` (published with REPLICA IDENTITY FULL by 0024,
 * filtered server side by deck_id). The mesh under them still comes from
 * `cells`: a merge in the deck editor reshapes the survivor (UPDATE) and removes
 * the absorbed bays (DELETE) -- their states go with them by cascade, and the
 * cell DELETE is the one event that names the bay -- and a new bay (INSERT) has
 * to be on the tablet before its first state can land on it.
 *
 * Each call opens a channel under a topic of its own. `supabase.channel(topic)`
 * returns the channel it still holds for a topic, and `removeChannel` completes
 * asynchronously, so an effect that re-subscribes the same deck (a dependency
 * change, or StrictMode's double mount) would otherwise get the old channel back
 * and bind callbacks after `subscribe()`, which throws.
 */
let deckChannelSeq = 0

export function subscribeDeckStates(
  deckId: string,
  handlers: {
    onStateChange: (change: CellStateChange) => void
    /** A bay added or reshaped in the deck editor: geometry only, no state. */
    onCellChange: (cell: Cell) => void
    onCellDelete: (cellId: string) => void
    onStatus: (status: GsRealtimeStatus) => void
  },
): () => void {
  const toChange = (row: Record<string, unknown>): CellStateChange => ({
    cellId: row.cell_id as string,
    workId: row.work_id as string,
    stageId: (row.stage_id as string | null) ?? null,
    note: (row.note as string | null) ?? '',
  })
  const channel = supabase
    .channel(`gs-states-${deckId}-${++deckChannelSeq}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'cell_states', filter: `deck_id=eq.${deckId}` },
      (payload) => handlers.onStateChange(toChange(payload.new as Record<string, unknown>)),
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'cell_states', filter: `deck_id=eq.${deckId}` },
      (payload) => handlers.onStateChange(toChange(payload.new as Record<string, unknown>)),
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'cells', filter: `deck_id=eq.${deckId}` },
      (payload) => handlers.onCellChange(mapCellRow(payload.new as Record<string, unknown>)),
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'cells', filter: `deck_id=eq.${deckId}` },
      (payload) => handlers.onCellChange(mapCellRow(payload.new as Record<string, unknown>)),
    )
    .on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'cells', filter: `deck_id=eq.${deckId}` },
      (payload) => handlers.onCellDelete((payload.old as { id: string }).id),
    )
    .subscribe((status) => {
      handlers.onStatus(
        status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED ? 'subscribed' : 'disconnected',
      )
    })

  return () => {
    void supabase.removeChannel(channel)
  }
}
