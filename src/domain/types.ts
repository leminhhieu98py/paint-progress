export interface Stage {
  id: string
  /** 1-based, ascending. Defines the sequence a cell advances through. */
  seq: number
  name: string
  /** Hex, e.g. '#1677ff'. */
  color: string
  /** 0..1. Across one DRAWING's stages these sum to 1, and so do a deck's grouped rows (`groupStages`). */
  weight: number
  /**
   * The drawing whose list this row belongs to (0065 `deck_stages.layout_id`).
   * Absent on a grouped deck-level row, whose `id` is only the first drawing's:
   * go through `stepOnLayout` before comparing it with a cell's `stageId`.
   */
  layoutId?: string
}

/** A point of the drawing, x then y, normalised 0..1. */
export type Point = readonly [number, number]

export interface Cell {
  id: string
  code: string
  /** Normalized 0..1 against the drawing image. */
  x: number
  y: number
  w: number
  h: number
  /** The corners of a bay drawn free (0066); x, y, w, h are then its bounding box. Null or absent: a rectangle. */
  poly?: Point[] | null
  areaM2: number
  /** null means not started. */
  stageId: string | null
  /**
   * What the foreman wrote when they last moved this bay's stage. Empty or
   * absent means none.
   *
   * Optional rather than required, deliberately. Every screen that draws a bay
   * builds one of these, and most of them -- the geometry editor, the report,
   * the pie -- have no business knowing about notes; making it required would
   * put an empty string in a hundred and sixty places to satisfy a field none
   * of them read. Treat undefined and '' as the same thing.
   */
  note?: string
  /**
   * The drawing (deck_layouts row, 0063) the bay is drawn on. Optional for
   * the same reason as `note`; absent on a deck with one layout means "that
   * layout" (the single-layout rule, `cellsOfLayout`).
   */
  layoutId?: string
  /** The quantity was typed by hand and survives every re-split (0063). Absent reads false. */
  qtyManual?: boolean
}

/** How a layout's total is divided over its bays (0063 `deck_layouts.qty_mode`). */
export type LayoutQtyMode = 'area' | 'even' | 'manual'

/** One drawing of a deck (0063 `deck_layouts`): a deck holds one or more, in `seq` order. */
export interface DeckLayout {
  id: string
  deckId: string
  seq: number
  name: string
  imagePath: string | null
  imageW: number | null
  imageH: number | null
  drawingName: string | null
  drawingPage: number | null
  /** The admin's total; the denominator unless `gsEdit` (`layoutDenominator`). */
  totalQty: number
  qtyMode: LayoutQtyMode
  /** The GS draws the bays of this layout (R8-SAN-5). */
  gsEdit: boolean
  gsCeilingQty: number | null
  /** With `gsEdit`: the bays share the ceiling by drawn area instead of being typed (0066). Absent reads false. */
  gsAreaSplit?: boolean
}

/** One (work, layout) weight (0063 `work_layouts`): across a (work, deck)'s layouts they sum to 1. */
export interface WorkLayout {
  workId: string
  deckId: string
  layoutId: string
  weight: number
}

export interface Deck {
  id: string
  code: string
  name: string
  /** Authoritative deck area. The denominator for every percentage. */
  totalAreaM2: number
  cells: Cell[]
  /**
   * The deck's drawings in seq order (5.0.0). Absent: the legacy single
   * drawing, and every percentage is the 4.1.0 maths byte for byte.
   */
  layouts?: DeckLayout[]
}

export interface StageProgress {
  stage: Stage
  /** A_i — area of every cell at or past this stage. */
  cumulativeAreaM2: number
  /** p_i = A_i / deck.totalAreaM2. */
  ratio: number
  /**
   * The quantity A_i is out of on a deck with several drawings: Σ D_L of those
   * that HAVE the step. Absent otherwise: the deck's own (`deckQuantityOf`).
   */
  totalM2?: number
}

/** One layout of a deck as `computeDeckProgress` reads it (contract §4.4). */
export interface LayoutProgress {
  layoutId: string
  /** D_L: `layoutDenominator`. */
  denominator: number
  /** w_L for the work the deck was computed in. */
  weight: number
  /** P_L, 0..1. */
  progress: number
  /** D_L × P_L: the weighted-equivalent quantity done (CR5-22). */
  doneQty: number
  stages: StageProgress[]
}

export interface DeckProgress {
  deckId: string
  stages: StageProgress[]
  /** Σ wᵢ·pᵢ */
  progress: number
  /** Per layout, in seq order; absent for a legacy deck (no `layouts`). */
  layouts?: LayoutProgress[]
}

export type WeightedDeckProgress = DeckProgress & {
  /** deck.totalAreaM2 / Σ totalAreaM2 across the project. */
  weight: number
}

/** The pre-work-items rollup: decks weighted by their share of the project's
 *  declared area. Kept for the screens that have not moved to works yet. */
export interface AreaWeightedProjectProgress {
  decks: WeightedDeckProgress[]
  progress: number
}

/**
 * A work item (Công việc): one discipline the project is paid for -- sơn, tháo
 * giáo, dọn dẹp, marking. Linh's workbook puts these above the decks, each
 * with its own weight, and some of them outside the project total.
 */
export type WorkKind = 'bays' | 'manual'

export interface Work {
  id: string
  projectId: string
  /** 1-based, ascending; the order the screens and the report list works in. */
  seq: number
  name: string
  /** 'bays' is tracked bay by bay on the drawings; 'manual' is a percentage
   *  the admin types (no bays, no coats). */
  kind: WorkKind
  /** W_w, 0..1. Across the works that count, these sum to 1. */
  weight: number
  /** Tính vào tổng: whether W_w enters the project total. */
  counts: boolean
  /** 0..1; read only for kind 'manual'. */
  manualProgress: number
  /**
   * What this work's numbers measure and in what unit -- `Diện tích` / `m²`
   * by default (0036, RV6-32). Free text the admin types, 1–30 characters.
   * Every deck in the work shares them; the `*M2` numeric fields on decks,
   * cells and plans hold the quantity in THIS unit, whatever their names say
   * (RV6-38). Labels are built from these in `domain/unit.ts`.
   */
  quantityLabel: string
  unit: string
}

/** One deck's part in one bays work. */
export interface WorkDeckEntry {
  /** The deck with its cells PROJECTED FOR THIS WORK: `stageId` and `note`
   *  come from cell_states for (cell, work), not from the cell itself. */
  deck: Deck
  /**
   * This (work, deck)'s step rows; weights sum to 1. With one drawing, that
   * drawing's list; with several, the rows grouped by step name
   * (`groupStages`). A bay's own steps are `stagesOfLayout`. A grouped row's
   * seq orders the grouped rows and nothing else: with A,B on one drawing and
   * A,C on the other, C is row 3 while a bay at C is at seq 2 of its own list.
   * «At or past» is therefore asked in the bay's own list (`stepOnLayout`).
   */
  stages: Stage[]
  /** Each drawing's own list in drawing order (0065). Only on a deck with several drawings. */
  layoutStages: ReadonlyMap<string, Stage[]> | undefined
  /** D_wd, 0..1. Across the decks in one work these sum to 1. */
  weight: number
  /**
   * Hạn hoàn thành for this (work, deck) as an ISO date-only string (0031).
   * Date-only for the same reason `Zone.startDate` is: a Date would carry a
   * timezone this value does not have.
   *
   * Optional, like `Cell.note`: the screens that build a work model to compute
   * a percentage -- the pie, the report's overview, the deck tabs -- have no
   * business knowing about deadlines, and requiring it would put a null in
   * twenty places to satisfy a field none of them read. Treat undefined and
   * null as the same thing: no deadline set.
   */
  deadline?: string | null
  /**
   * w_L of this work for each layout of the deck (layoutId → weight, Σ 1).
   * Absent: the default quantity shares (`defaultLayoutWeights`).
   */
  layoutWeights?: ReadonlyMap<string, number>
}

export interface WorkModel {
  work: Work
  /** Empty for a manual work. */
  decks: WorkDeckEntry[]
}

export interface WorkProgress {
  work: Work
  /** P_w: Σ D·P_wd for a bays work, manualProgress for a manual one. */
  progress: number
  decks: WeightedDeckProgress[]
}

export interface ProjectProgress {
  /** Every work, counted or not, so the screens can show all of them. */
  works: WorkProgress[]
  /** P = Σ over counted works of W·P_w. */
  progress: number
}

/**
 * One deck's "tổng hợp" figure: its per-work progress averaged by the weight
 * each (work, deck) carries in the project total, W·D, or by D alone when the
 * deck carries nothing there. A convenience for the deck header, the GS tab
 * and the deck list -- the billed number is P, above.
 */
export interface DeckSummary {
  deckId: string
  progress: number
  /** Σ over counted bays works containing the deck of W·D -- what the deck
   *  weighs in P. */
  effectiveWeight: number
  perWork: Array<{ work: Work; weight: number; progress: number }>
}

export interface MeshCell {
  code: string
  x: number
  y: number
  w: number
  h: number
  /** As `Cell.poly`. */
  poly?: Point[] | null
  areaM2: number
}

/**
 * A named group of cells carrying a planned date range for one stage — the
 * `Kế hoạch tháo GG` sheet, and the dated annotations on the source PDFs.
 *
 * `startDate` / `finishDate` are ISO date-only strings ('2026-08-13') as
 * PostgREST returns a `date` column, never Date objects: a Date would carry a
 * timezone this value does not have, and formatting it locally shifts the day.
 */
export interface Zone {
  id: string
  name: string
  stageId: string
  startDate: string | null
  finishDate: string | null
  /** Admin-chosen '#rrggbb' (0027), or null for the palette colour by position. */
  color: string | null
  /** cells.id, not code. */
  cellIds: string[]
  /** The layout the zone is drawn on (0063). Absent when the read did not select it. */
  layoutId?: string
}

/**
 * The effort recorded with one bay update (Feedback Rv2, item 11; 0030): who
 * led, who painted, the man-hours spent and the man-hours lost. Every field is
 * optional for the foreman -- Linh: "nếu có" -- so the names are '' and the
 * hours null when not given. Hours are Mhr (man-hours), as the customer's
 * workbook counts them.
 */
export interface Effort {
  leadName: string
  painterName: string
  /** Mhr spent on the bay in this update. Null: not recorded. */
  workHours: number | null
  /** Mhr lost on the bay in this update. Null: not recorded. Never enters Mhr/m². */
  wasteHours: number | null
  /** Why the hours were lost, as `"2.1 Vật tư về trễ…"`. Empty unless wasteHours > 0. */
  wasteReason: string
  /** Lệnh sản xuất the lost hours are booked against (Rv4). Empty unless wasteHours > 0. */
  wasteOrder: string
}

export const EMPTY_EFFORT: Effort = {
  leadName: '', painterName: '', workHours: null, wasteHours: null, wasteReason: '', wasteOrder: '',
}

/**
 * One stage change on one bay, as `cell_events` records it and as the XLSX
 * deck sheet lists it -- one row per update (Feedback Rv1, item 8).
 */
export interface DeckEvent {
  id: number
  /** The deck the bay belongs to, named so a project-wide list can group by it. */
  deckName: string
  cellCode: string
  /**
   * The bay's layout (0063 `cells.layout_id`): codes are unique per layout
   * only (R8-SAN-7), so a bay is (layoutId, cellCode). Absent on rows read
   * without it, which match by code alone.
   */
  layoutId?: string
  cellAreaM2: number
  /** The work the change belongs to, denormalised on the event (0024). Null on
   *  rows older than the work model whose cell is gone. */
  workName: string | null
  /** The coat the bay moved TO. Null for a move back to "not started". */
  toStageName: string | null
  at: string
  byId: string | null
  /** Empty when the foreman wrote nothing. */
  note: string
  /** The admin's version for the XLSX (0023). Null: print `note` as written. */
  reportNote: string | null
  /** True keeps the note out of the XLSX. */
  reportHidden: boolean
  /** As recorded with the change, or as the admin backfilled it (0030). */
  effort: Effort
  /** Stamp of the admin backfill, null when the effort is as the GS wrote it. */
  effortEditedAt: string | null
  effortEditedByName: string | null
}
