import { stagesOfLayout, stepOnLayout, type StepLists } from './layoutStages'
import { cellsOfLayout } from './layouts'
import { stageSeqOf } from './progress'
import type { Cell, DeckLayout, Stage } from './types'

/**
 * Two ways of colouring the same `cells.stage_id` (spec §8.5).
 *
 * The admin's progress screen puts them side by side because they answer
 * different questions on the same data: "how far has the paint got" and "is the
 * scaffolding still up". A bay at Coat 2 is well along the first and untouched
 * on the second, and reading one for the other is how a crane gets booked for a
 * deck nobody can reach yet.
 *
 * Both are keyed by cell CODE, which is what DrawingCanvas keys every per-cell
 * map on, and both are pure so a report can build the same colours offscreen.
 */

/**
 * A bay whose scaffolding has NOT come down.
 *
 * This started as the pie's "Chưa bắt đầu" grey, on the reasoning that a screen
 * carrying five stage colours should not grow a sixth meaning. Driving the real
 * deck killed that: #d9d9d9 sits beside Coat 2's #bfbfbf, so with a third of the
 * bays at Coat 2 the two canvases were the same picture at arm's length -- which
 * costs the second lens its entire reason for existing.
 *
 * A soft red instead, chosen for two reasons. It is far from every colour the
 * default template ships (the test measures it, so a future palette change that
 * collides fails rather than quietly degrades). And it puts the emphasis on the
 * bays that are still BLOCKED, which is the question this lens is asked: not
 * "what is finished" but "where can the crew not get to yet".
 *
 * Filled at 0.45 over the drawing, so the beams and grid labels stay readable.
 */
export const SCAFFOLD_PENDING_COLOR = '#ffa39e'

/** Stage colour per cell code. A cell with no stage, or one naming a stage this
 *  deck does not declare, is left OUT of the map rather than given a colour --
 *  DrawingCanvas renders an unlisted cell unfilled, so the drawing shows
 *  through, which is what a bay nobody has touched should look like. */
export function paintLensColors(cells: Cell[], stages: Stage[]): Record<string, string> {
  const colors: Record<string, string> = {}
  for (const cell of cells) {
    if (!cell.stageId) continue
    const stage = stages.find((s) => s.id === cell.stageId)
    if (stage) colors[cell.code] = stage.color
  }
  return colors
}

/**
 * Scaffolding removal as done or not done, per cell code.
 *
 * The last stage by seq IS scaffolding removal -- on this project's spec it is
 * literally named "Tháo giáo", and the schema has no separate flag for it. Read
 * by seq rather than by array position: `listLayoutStages` sorts, but a caller
 * assembling stages by hand need not, and the wrong element would put the
 * scaffolding answer on a coat.
 *
 * Every cell gets an entry, including the pending ones. Unlike the paint lens,
 * "no colour" is not a meaningful third state here -- the scaffold is up or it
 * is down -- and an unfilled bay would read as missing data.
 *
 * A deck with no stages reads as nothing removed. That is the safe direction:
 * the alternative reports a deck ready to strike when its stage list merely
 * failed to load.
 */
export function scaffoldLensColors(cells: Cell[], stages: Stage[]): Record<string, string> {
  const lastSeq = stages.reduce((max, s) => Math.max(max, s.seq), 0)
  const last = stages.find((s) => s.seq === lastSeq)
  const colors: Record<string, string> = {}
  for (const cell of cells) {
    const done = last !== undefined && stageSeqOf(stages, cell.stageId) >= lastSeq
    colors[cell.code] = done ? last.color : SCAFFOLD_PENDING_COLOR
  }
  return colors
}

/**
 * Colours for the zone lens, in the order they are handed out.
 *
 * Chosen to stay apart from each other at the 0.45 fill opacity the canvas
 * draws at -- these sit next to one another on a plan and the whole job of the
 * lens is telling one group from its neighbour. They deliberately do NOT avoid
 * the stage palette: this lens replaces the stage colouring rather than sitting
 * beside it, so there is nothing to be confused with.
 */
export const ZONE_PALETTE = [
  '#eb2f96', // magenta
  '#13c2c2', // cyan
  '#fa8c16', // orange
  '#2f54eb', // geekblue
  '#a0d911', // lime
  '#f5222d', // red
  '#722ed1', // purple
  '#faad14', // gold
  '#08979c', // teal
  '#c41d7f', // deep magenta
]

/**
 * One colour per zone, per cell code -- the lens the admin gets after filtering
 * to a single coat.
 *
 * The question it answers is "which planned group is this bay in, and how does
 * it sit against its neighbours". The coat is already fixed by the filter, so
 * the stage's own colour would be one constant fill saying nothing.
 *
 * Zones are coloured by their position in the list, which is `listDeckZones`'
 * seq order -- the same order the zone table lists them in, so a row's swatch
 * and its bays on the drawing are always the same zone. The palette repeats
 * after ten; two zones that far apart in one coat's plan are not going to be
 * confused for each other, and a generated colour would be worse than a
 * repeated one.
 *
 * A bay in no zone is left OUT of the map, so the drawing shows through: on this
 * lens "not planned" is the common case and filling it would hide the plan.
 *
 * `zoneColors` (Feedback Rv2, item 6) overrides the positional palette with the
 * colours `zoneColorMap` settled on; without it the palette order stands.
 */
export function zoneLensColors(
  zones: { id: string; cellIds: string[] }[],
  cells: { id: string; code: string }[],
  zoneColors?: Record<string, string>,
): Record<string, string> {
  const codeById = new Map(cells.map((c) => [c.id, c.code]))
  const colors: Record<string, string> = {}
  zones.forEach((zone, i) => {
    const color = zoneColors?.[zone.id] ?? ZONE_PALETTE[i % ZONE_PALETTE.length]
    for (const cellId of zone.cellIds) {
      const code = codeById.get(cellId)
      if (code) colors[code] = color
    }
  })
  return colors
}

/**
 * The bays that have NOT yet reached `stageId`, by code.
 *
 * This is the second channel the drawing needs once bays are coloured by ZONE
 * rather than by coat. With a zone colour on every bay, "done" and "not done"
 * are the same fill, so the answer the panel exists to give disappears. The
 * codes returned here are drawn with a hatch over their colour: solid means the
 * bay has reached the coat being looked at, hatched means it has not.
 *
 * Cumulative, like every other progress reading in this app: a bay at Coat 3
 * has already been through Coat 2, so it is not pending for Coat 2.
 *
 * An unknown `stageId` yields NOTHING rather than everything. It is reachable
 * while an admin edits the stage list -- the filter still holds an id the deck
 * has just stopped declaring -- and hatching every bay for a fraction of a
 * second reads as a deck where no work has been done at all. A cell pointing at
 * a stage the deck does not declare goes the other way and counts as not
 * started, which is what `stageSeqOf` already returns for it.
 */
export function codesNotReaching(cells: Cell[], stages: Stage[], stageId: string): string[] {
  const target = stages.find((s) => s.id === stageId)
  if (!target) return []
  return cells
    .filter((cell) => stageSeqOf(stages, cell.stageId) < target.seq)
    .map((cell) => cell.code)
}

/**
 * Fill opacity for a bay that is PLANNED for the coat being looked at but has
 * not reached it. Faint enough that the drawing underneath still reads, dark
 * enough that four zones drawn on an untouched Topcoat are four visible
 * blocks rather than a white deck -- which is what Linh saw (Feedback Rv2,
 * item 5) and the reason this constant exists.
 */
export const PLANNED_FILL_OPACITY = 0.18

/**
 * The colour one zone is drawn in (Feedback Rv2, item 6).
 *
 * The admin's own choice wins. Otherwise the first palette entry not in
 * `taken`, which the caller fills with this deck's stage colours (and the
 * colours already handed to earlier zones): a zone that wears Coat 2's colour
 * reads as Coat 2 on the drawing, and that is the confusion Linh reported.
 * Everything taken, the palette entry at `index` -- a repeated colour beats no
 * colour, and ten zones on one coat is already more than the plans carry.
 *
 * Lower-cased throughout: antd's picker emits upper-case hex, the check
 * constraint on `zones.color` and the stage colours are lower-case, and a
 * comparison that misses on case would hand out the conflict it exists to
 * avoid.
 */
export function zoneColorOf(
  zone: { color?: string | null },
  index: number,
  taken: Iterable<string>,
): string {
  if (zone.color) return zone.color.toLowerCase()
  const used = new Set(Array.from(taken, (c) => c.toLowerCase()))
  return ZONE_PALETTE.find((c) => !used.has(c)) ?? ZONE_PALETTE[index % ZONE_PALETTE.length]
}

/**
 * Colour per zone id for one list of zones. Chosen colours are reserved first,
 * so an unset zone never lands on a colour a chosen zone already holds; then
 * each unset zone takes the next free entry and reserves it for the ones after.
 * Admin, GS and report all colour a zone through this, so the same zone is the
 * same colour on every screen.
 */
export function zoneColorMap(
  zones: { id: string; color?: string | null }[],
  taken: Iterable<string>,
): Record<string, string> {
  const used = new Set(Array.from(taken, (c) => c.toLowerCase()))
  for (const z of zones) if (z.color) used.add(z.color.toLowerCase())
  const colors: Record<string, string> = {}
  zones.forEach((z, i) => {
    const color = zoneColorOf(z, i, used)
    colors[z.id] = color
    used.add(color)
  })
  return colors
}

export interface ZoneLensLayers {
  /** Fill per cell code. Absent = the drawing shows through. */
  colors: Record<string, string>
  /** Fill opacity overrides per code; only planned-not-reached bays appear. */
  opacities: Record<string, number>
  /** Dashed outline colour per code; only planned-not-reached bays appear. */
  outlines: Record<string, string>
  /** Codes at or past `stage`, for the area the panel sums. */
  reachedCodes: string[]
}

/**
 * One coat, seen through its plan (Feedback Rv2, items 5 and 6).
 *
 *   reached, in a zone      -> zone colour, solid
 *   reached, no zone        -> the coat's own colour, solid
 *   not reached, in a zone  -> zone colour, faint, dashed outline
 *   not reached, no zone    -> nothing
 *
 * The third row is the one that was missing. A planned bay that had not
 * reached the coat drew nothing, so a plan drawn before the work started was
 * invisible on the very screen it was drawn on. The faint fill says "this bay
 * belongs to that zone"; the solid fill still says "and it is done", so the
 * two states cannot be confused at a glance.
 *
 * `zones` must already be filtered to this coat. `zoneColors` comes from
 * `zoneColorMap`, so the row in the zone table and the bays on the drawing
 * are the same colour.
 */
export function zoneLensLayers(
  cells: Cell[],
  stages: Stage[],
  stage: Stage,
  zones: { id: string; cellIds: string[] }[],
  zoneColors: Record<string, string>,
): ZoneLensLayers {
  const pending = new Set(codesNotReaching(cells, stages, stage.id))
  const zoned = zoneLensColors(zones, cells, zoneColors)
  const layers: ZoneLensLayers = { colors: {}, opacities: {}, outlines: {}, reachedCodes: [] }
  for (const cell of cells) {
    const zoneColor = zoned[cell.code]
    if (!pending.has(cell.code)) {
      layers.colors[cell.code] = zoneColor ?? stage.color
      layers.reachedCodes.push(cell.code)
    } else if (zoneColor) {
      layers.colors[cell.code] = zoneColor
      layers.opacities[cell.code] = PLANNED_FILL_OPACITY
      layers.outlines[cell.code] = zoneColor
    }
  }
  return layers
}

/**
 * The zones drawn on one layout (R8-SAN-8: a plan zone belongs to one
 * layout). `null` is a deck with one layout, or none recorded: every zone is
 * its own. Once a layout is named, a zone naming no layout belongs to none
 * of them -- on a deck with several faces there is no telling which.
 */
export function zonesOnLayout<Z extends { layoutId?: string }>(zones: readonly Z[], layoutId: string | null): Z[] {
  return layoutId === null ? [...zones] : zones.filter((z) => z.layoutId === layoutId)
}

/**
 * `zoneLensLayers` once per layout, keyed by layout id: each over its own
 * bays and its own zones. Per layout because the layers are keyed by bay
 * code, and codes repeat across layouts (R8-SAN-7) -- one map over the whole
 * deck would paint the top face's R1C1 onto the bottom face's. A deck with
 * one layout gives it every bay and every zone, which is `zoneLensLayers`
 * over the deck exactly.
 *
 * Each layout is measured in its OWN step list (0065): `stage` may be a grouped
 * row or another layout's step, and its seq means nothing here. A layout that
 * lacks the step gets no layers at all.
 */
export function zoneLensLayersByLayout(
  layouts: readonly DeckLayout[],
  cells: Cell[],
  steps: StepLists,
  stage: Stage,
  zones: readonly { id: string; cellIds: string[]; layoutId?: string }[],
  zoneColors: Record<string, string>,
): Record<string, ZoneLensLayers> {
  const multi = layouts.length > 1
  const deck = { cells, layouts: [...layouts] }
  const out: Record<string, ZoneLensLayers> = {}
  for (const layout of layouts) {
    const own = stepOnLayout(steps, stage.id, layout.id)
    out[layout.id] = own === null
      ? { colors: {}, opacities: {}, outlines: {}, reachedCodes: [] }
      : zoneLensLayers(
          cellsOfLayout(deck, layout.id), stagesOfLayout(steps, layout.id), own,
          zonesOnLayout(zones, multi ? layout.id : null), zoneColors,
        )
  }
  return out
}
