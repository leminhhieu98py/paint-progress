import { cellsOfLayout, layoutDenominator } from '../domain/layouts'
import { effectiveLayoutWeights, groupStages } from '../domain/layoutStages'
import { polyOfRow } from '../domain/shape'
import type {
  Cell, Deck, DeckLayout, LayoutQtyMode, Stage, Work, WorkDeckEntry, WorkKind, WorkModel,
} from '../domain/types'
import { DEFAULT_QUANTITY_LABEL, DEFAULT_UNIT } from '../domain/unit'

/**
 * From PostgREST rows to the domain's work model, in one place.
 *
 * Three loaders read the same tables in different shapes -- the project list
 * embeds everything in one query, the deck screen reads one deck's slice, the
 * GS tabs read a handful of decks -- and every one of them has to make the
 * same decisions: which bays belong to which work, which coats to which
 * (work, deck), which state row projects onto which bay. Making those
 * decisions here, on plain rows, means they are made once and tested once,
 * and the loaders only decide what to select.
 *
 * Numbers arrive as strings (PostgREST serialises `numeric` that way) and are
 * coerced here; a missing Number() somewhere downstream turns a sum into a
 * concatenation and renders as a plausible-looking figure.
 */

export interface WorkRow {
  id: string
  project_id: string
  seq: number
  name: string
  kind: string
  weight: string | number
  counts: boolean
  manual_progress: string | number
  /** 0036. Absent on a row selected without them; the defaults then apply. */
  quantity_label?: string
  unit?: string
}

export interface WorkDeckRow {
  work_id: string
  deck_id: string
  weight: string | number
  /** 0031. ISO date-only, or null/absent when no deadline is set. */
  deadline?: string | null
  /** 0063, embedded `work_layouts(layout_id, weight)`: this (work, deck)'s layout weights. */
  work_layouts?: { layout_id: string; weight: string | number }[]
}

export interface CellRowIn {
  id: string
  /** Present on a paged `cells` read (`withCells` groups by it). */
  deck_id?: string
  /** 0063. Absent on a row selected without it. */
  layout_id?: string | null
  qty_manual?: boolean | null
  code: string
  x?: string | number
  y?: string | number
  w?: string | number
  h?: string | number
  /** 0066, jsonb. Absent on a row selected without it. */
  poly?: unknown
  area_m2: string | number
}

export interface StageRowIn {
  id: string
  work_id: string
  deck_id?: string
  /** 0065: the drawing whose list the row is in. Absent on a row selected without it. */
  layout_id?: string | null
  seq: number
  name: string
  color: string
  weight: string | number
}

export interface DeckRowIn {
  id: string
  seq?: number
  code: string
  name: string
  total_area_m2: string | number
  image_path?: string | null
  image_w?: number | null
  image_h?: number | null
  area_source?: string | null
  /** 0035. Absent on a row selected without them; null is the system default. */
  kpi_plan_color?: string | null
  kpi_actual_color?: string | null
  cells?: CellRowIn[]
  deck_stages?: StageRowIn[]
  /** 0063, embedded `deck_layouts(LAYOUT_COLUMNS)`. */
  deck_layouts?: LayoutRowIn[]
}

/** A `deck_layouts` row (0063). */
export interface LayoutRowIn {
  id: string
  deck_id: string
  seq: number
  name: string
  image_path?: string | null
  image_w?: number | null
  image_h?: number | null
  drawing_name?: string | null
  drawing_page?: number | null
  total_qty: string | number
  qty_mode: string
  gs_edit: boolean
  gs_ceiling_qty?: string | number | null
  gs_area_split?: boolean | null
}

/** A `work_layouts` row (0063). */
export interface WorkLayoutRowIn {
  work_id: string
  deck_id: string
  layout_id: string
  weight: string | number
}

/** The `deck_layouts` columns every loader selects, in `mapLayout`'s order. */
export const LAYOUT_COLUMNS =
  'id, deck_id, seq, name, image_path, image_w, image_h, drawing_name, drawing_page, total_qty, qty_mode, gs_edit, gs_ceiling_qty,'
  + ' gs_area_split'

export interface StateRowIn {
  cell_id: string
  work_id: string
  deck_id?: string
  stage_id: string | null
  note?: string | null
  updated_at?: string | null
  updated_by?: string | null
}

/** A deck as the lists and the report want it: identity, drawing, size. */
export interface DeckMeta {
  id: string
  seq: number
  code: string
  name: string
  totalAreaM2: number
  imagePath: string | null
  imageW: number | null
  imageH: number | null
  areaSource: 'guides' | 'prorated'
  cellCount: number
  /**
   * The KPI chart's colours when its Sàn filter names this deck (RV6-29).
   * Null: the system default (RV6-30). Carried here rather than on `Deck`
   * because they colour a chart about the deck, not the deck's geometry.
   */
  kpiPlanColor: string | null
  kpiActualColor: string | null
  /** The deck's drawings in seq order (5.0.0), when the loader read them; `totalAreaM2` is then Σ D_L. */
  layouts?: DeckLayout[]
}

export interface StateAudit {
  updatedAt: string | null
  updatedBy: string | null
}

export interface ProjectModel {
  /** Every work, in seq order, each bays work carrying its decks in deck seq order. */
  models: WorkModel[]
  /** Every deck once, in seq order, whether or not any work covers it. */
  decks: DeckMeta[]
  /** Who last moved each bay, per work: audit[workId][cellId]. */
  audit: Record<string, Record<string, StateAudit>>
}

export function mapWork(row: WorkRow): Work {
  return {
    id: row.id,
    projectId: row.project_id,
    seq: row.seq,
    name: row.name,
    kind: row.kind as WorkKind,
    weight: Number(row.weight),
    counts: Boolean(row.counts),
    manualProgress: Number(row.manual_progress),
    quantityLabel: row.quantity_label ?? DEFAULT_QUANTITY_LABEL,
    unit: row.unit ?? DEFAULT_UNIT,
  }
}

export function mapStage(row: StageRowIn): Stage {
  return {
    id: row.id,
    seq: row.seq,
    name: row.name,
    color: row.color,
    weight: Number(row.weight),
    ...(row.layout_id ? { layoutId: row.layout_id } : {}),
  }
}

/**
 * One (work, deck)'s rows as the domain reads them (0065): on a deck with
 * several drawings each drawing's own list, plus the deck rows grouped over
 * them by w_L; with one drawing just its list. `layouts` are the deck's
 * drawings in seq order; one without steps stays in the map, empty. Rows
 * selected without `layout_id` are one list for the whole deck.
 */
export function resolveStages(
  rows: StageRowIn[], layouts: { id: string; weight: number }[],
): Pick<WorkDeckEntry, 'stages' | 'layoutStages'> {
  const stages = rows.map(mapStage).sort((a, b) => a.seq - b.seq)
  if (layouts.length <= 1 || !stages.some((s) => s.layoutId)) return { stages, layoutStages: undefined }
  const lists = layouts.map((l) => ({
    layoutId: l.id, weight: l.weight, stages: stages.filter((s) => s.layoutId === l.id),
  }))
  return { stages: groupStages(lists), layoutStages: new Map(lists.map((l) => [l.layoutId, l.stages])) }
}

export function mapLayout(row: LayoutRowIn): DeckLayout {
  const numOrNull = (v: string | number | null | undefined): number | null =>
    v === null || v === undefined ? null : Number(v)
  return {
    id: row.id,
    deckId: row.deck_id,
    seq: Number(row.seq),
    name: row.name,
    imagePath: row.image_path ?? null,
    imageW: numOrNull(row.image_w),
    imageH: numOrNull(row.image_h),
    drawingName: row.drawing_name ?? null,
    drawingPage: numOrNull(row.drawing_page),
    totalQty: Number(row.total_qty),
    qtyMode: row.qty_mode as LayoutQtyMode,
    gsEdit: Boolean(row.gs_edit),
    gsCeilingQty: numOrNull(row.gs_ceiling_qty),
    gsAreaSplit: Boolean(row.gs_area_split),
  }
}

/** Every `deck_layouts` row embedded in these deck rows, flat. */
export function layoutRowsOf(decks: DeckRowIn[]): LayoutRowIn[] {
  return decks.flatMap((d) => d.deck_layouts ?? [])
}

/** Every `work_layouts` row embedded in these work_decks rows, flat, keyed by their (work, deck). */
export function weightRowsOf(workDecks: WorkDeckRow[]): WorkLayoutRowIn[] {
  return workDecks.flatMap((wd) => (wd.work_layouts ?? []).map((wl) => ({
    work_id: wd.work_id, deck_id: wd.deck_id, layout_id: wl.layout_id, weight: wl.weight,
  })))
}

/**
 * The deck rows with their bays from a separate, paged `cells` read (T7:
 * an embed is one unpaged request) in place of any embed, grouped by
 * `deck_id`, in the read's order.
 */
export function withCells<D extends DeckRowIn>(decks: D[], cells: CellRowIn[]): D[] {
  const byDeck = new Map<string, CellRowIn[]>()
  for (const c of cells) {
    if (!c.deck_id) continue
    const list = byDeck.get(c.deck_id) ?? []
    list.push(c)
    byDeck.set(c.deck_id, list)
  }
  return decks.map((d) => ({ ...d, cells: byDeck.get(d.id) ?? [] }))
}

/** The bay as the domain reads it, geometry only; the layout fields only when the row carries them. */
export function mapCellGeometry(c: CellRowIn): Omit<Cell, 'stageId' | 'note'> {
  return {
    id: c.id,
    code: c.code,
    x: Number(c.x ?? 0),
    y: Number(c.y ?? 0),
    w: Number(c.w ?? 0),
    h: Number(c.h ?? 0),
    ...polyOfRow(c.poly),
    areaM2: Number(c.area_m2),
    ...(c.layout_id ? { layoutId: c.layout_id } : {}),
    ...(c.qty_manual === undefined || c.qty_manual === null ? {} : { qtyManual: Boolean(c.qty_manual) }),
  }
}

/**
 * Σ D_L over a deck's layouts, its bays sorted onto them by the single-layout
 * rule, at 3 decimals (the scale of `total_qty` and `cells.area_m2`), so a
 * floating sum never shows as 0,30000000000000004.
 */
export function layoutsTotal(layouts: DeckLayout[], cells: Pick<Cell, 'areaM2' | 'layoutId'>[]): number {
  const total = layouts.reduce((sum, l) => sum + layoutDenominator(l, cellsOfLayout({ cells, layouts }, l.id)), 0)
  return Math.round(total * 1000) / 1000
}

export function mapDeckMeta(row: DeckRowIn, layouts?: DeckLayout[]): DeckMeta {
  return {
    id: row.id,
    seq: row.seq ?? 0,
    code: row.code,
    name: row.name,
    totalAreaM2: layouts
      ? layoutsTotal(layouts, (row.cells ?? []).map(mapCellGeometry))
      : Number(row.total_area_m2),
    imagePath: row.image_path ?? null,
    imageW: row.image_w ?? null,
    imageH: row.image_h ?? null,
    areaSource: (row.area_source ?? 'guides') as 'guides' | 'prorated',
    cellCount: (row.cells ?? []).length,
    kpiPlanColor: row.kpi_plan_color ?? null,
    kpiActualColor: row.kpi_actual_color ?? null,
    ...(layouts ? { layouts } : {}),
  }
}

/**
 * Projects a deck's geometry for one work: every bay carries the stage and
 * note its state row for that work holds, or not-started when there is none.
 */
function projectDeck(row: DeckRowIn, states: Map<string, StateRowIn>, layouts?: DeckLayout[]): Deck {
  const cells = (row.cells ?? []).map((c): Cell => {
    const st = states.get(c.id)
    return { ...mapCellGeometry(c), stageId: st?.stage_id ?? null, note: st?.note ?? '' }
  })
  if (!layouts) {
    return { id: row.id, code: row.code, name: row.name, totalAreaM2: Number(row.total_area_m2), cells }
  }
  return { id: row.id, code: row.code, name: row.name, totalAreaM2: layoutsTotal(layouts, cells), cells, layouts }
}

/**
 * The work model from plain rows. With `layouts` (5.0.0) every deck that has
 * any carries them in seq order and `totalAreaM2 = Σ D_L`; with
 * `layoutWeights` every (work, deck) that has rows carries them as
 * `layoutWeights` (none: the default shares). Without either, the 4.1.0 model.
 * Steps are per drawing (`resolveStages`).
 */
export function assembleProjectModel(input: {
  works: WorkRow[]
  workDecks: WorkDeckRow[]
  decks: DeckRowIn[]
  states: StateRowIn[]
  layouts?: LayoutRowIn[]
  layoutWeights?: WorkLayoutRowIn[]
}): ProjectModel {
  const deckRows = [...input.decks].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
  const layoutsByDeck = new Map<string, DeckLayout[]>()
  for (const row of input.layouts ?? []) {
    const list = layoutsByDeck.get(row.deck_id) ?? []
    list.push(mapLayout(row))
    layoutsByDeck.set(row.deck_id, list)
  }
  for (const list of layoutsByDeck.values()) list.sort((a, b) => a.seq - b.seq)
  const weightsByPair = new Map<string, Map<string, number>>()
  for (const row of input.layoutWeights ?? []) {
    const key = `${row.work_id}|${row.deck_id}`
    const map = weightsByPair.get(key) ?? new Map<string, number>()
    map.set(row.layout_id, Number(row.weight))
    weightsByPair.set(key, map)
  }
  const deckById = new Map(deckRows.map((d) => [d.id, d]))
  const deckOrder = new Map(deckRows.map((d, i) => [d.id, i]))

  // states[workId] -> cellId -> row
  const statesByWork = new Map<string, Map<string, StateRowIn>>()
  const audit: ProjectModel['audit'] = {}
  for (const st of input.states) {
    let byCell = statesByWork.get(st.work_id)
    if (!byCell) {
      byCell = new Map()
      statesByWork.set(st.work_id, byCell)
    }
    byCell.set(st.cell_id, st)
    ;(audit[st.work_id] ??= {})[st.cell_id] = {
      updatedAt: st.updated_at ?? null,
      updatedBy: st.updated_by ?? null,
    }
  }

  const models: WorkModel[] = [...input.works]
    .sort((a, b) => a.seq - b.seq)
    .map((row) => {
      const work = mapWork(row)
      if (work.kind !== 'bays') return { work, decks: [] }
      const states = statesByWork.get(work.id) ?? new Map<string, StateRowIn>()
      const decks = input.workDecks
        .filter((wd) => wd.work_id === work.id && deckById.has(wd.deck_id))
        .sort((a, b) => (deckOrder.get(a.deck_id) ?? 0) - (deckOrder.get(b.deck_id) ?? 0))
        .map((wd) => {
          const deckRow = deckById.get(wd.deck_id)!
          const layoutWeights = weightsByPair.get(`${work.id}|${deckRow.id}`)
          const layouts = layoutsByDeck.get(deckRow.id) ?? []
          const deck = projectDeck(deckRow, states, layoutsByDeck.get(deckRow.id))
          const shares = effectiveLayoutWeights(layouts, deck.cells, layoutWeights)
          return {
            deck,
            ...resolveStages(
              (deckRow.deck_stages ?? [])
                .filter((s) => s.work_id === work.id && (s.deck_id === undefined || s.deck_id === deckRow.id)),
              layouts.map((l) => ({ id: l.id, weight: shares.get(l.id) ?? 0 })),
            ),
            weight: Number(wd.weight),
            deadline: wd.deadline ?? null,
            ...(layoutWeights ? { layoutWeights } : {}),
          }
        })
      return { work, decks }
    })

  return { models, decks: deckRows.map((d) => mapDeckMeta(d, layoutsByDeck.get(d.id))), audit }
}
