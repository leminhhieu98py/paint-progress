import {
  MIN_DRAWN_SIDE, SNAP_FRACTION, interiorPoint, nextDrawnCode, overlapBetween, refuseOverlap, shapeArea,
} from './shape'
import type { MeshCell } from './types'

export { MIN_DRAWN_SIDE, SNAP_FRACTION } from './shape'

/** Spec §3.4: the deck editor warns when cell areas diverge from the deck total by more than this. */
export const AREA_DIVERGENCE_THRESHOLD = 0.05

/**
 * Tolerance for comparing normalized (0..1) areas and coordinates, never
 * real-world m².
 *
 * Sized by the DATABASE, not by float accumulation. `cells.x/y/w/h` are
 * `numeric(8,6)` (0001_schema.sql:76-79), so every coordinate that has been
 * through Postgres is quantized to 1e-6 -- and x, y, w and h are each rounded
 * independently, so two cells that were exactly adjacent when the mesh was
 * generated come back with a gap or an overlap of up to 1e-6 between them. That
 * dominates float accumulation (around 1e-13 over hundreds of values) by five
 * orders of magnitude, and at 1e-9 it made `mergeCells` reject every pair of
 * adjacent cells on any deck that had been saved and reopened -- with advice
 * ("select more cells to fill the gap") that could not be followed.
 *
 * Do not tighten this back towards float scale without re-reading numeric(8,6)
 * above. 1e-5 still rejects a real gap by four orders of magnitude: a genuinely
 * missing cell is a whole bay (0.005 of the drawing or more), not a rounding
 * artefact.
 */
const EPSILON = 1e-5

/**
 * Collapses a selection into one cell spanning their bounding box.
 *
 * A selection is valid only if it tiles that bounding box completely. Three
 * things are checked, and all three are needed:
 *
 *   - no duplicate cells, by code;
 *   - no two cells overlap;
 *   - the summed area equals the bounding-box area.
 *
 * The area comparison alone is NOT sufficient. Overlap can mask a gap and
 * still balance the books: cells covering [0,0.4], [0.35,0.7], [0.7,0.9] and
 * [0.95,1.0] sum to exactly their bounding box while leaving a real hole at
 * (0.9,0.95). Cells from one detection pass never overlap, so the
 * area check would be enough for them — but MeshCell deliberately carries no
 * mesh provenance, so nothing here can verify that the caller respected it.
 * Checking overlap directly makes the guarantee hold for any input.
 */
export function mergeCells(selected: MeshCell[]): MeshCell {
  if (selected.length < 2) {
    throw new Error('Merge needs at least two cells')
  }

  // Before the other refusals: no other selection puts this one right.
  if (selected.some((c) => c.poly)) {
    throw new Error('Merge selection has a cell that is not a rectangle')
  }

  const codes = new Set(selected.map((c) => c.code))
  if (codes.size !== selected.length) {
    throw new Error('Merge selection contains the same cell more than once')
  }

  for (let i = 0; i < selected.length; i++) {
    for (let j = i + 1; j < selected.length; j++) {
      if (overlaps(selected[i], selected[j])) {
        throw new Error(
          `Merge selection has overlapping cells: ${selected[i].code} and ${selected[j].code}`,
        )
      }
    }
  }

  const minX = Math.min(...selected.map((c) => c.x))
  const minY = Math.min(...selected.map((c) => c.y))
  const maxX = Math.max(...selected.map((c) => c.x + c.w))
  const maxY = Math.max(...selected.map((c) => c.y + c.h))

  const bboxArea = (maxX - minX) * (maxY - minY)
  const covered = selected.reduce((sum, c) => sum + c.w * c.h, 0)

  if (Math.abs(bboxArea - covered) > EPSILON) {
    throw new Error('Selection must form a solid rectangle')
  }

  const topLeft = [...selected].sort((a, b) => a.y - b.y || a.x - b.x)[0]

  return {
    code: topLeft.code,
    x: minX,
    y: minY,
    w: maxX - minX,
    h: maxY - minY,
    areaM2: selected.reduce((sum, c) => sum + c.areaM2, 0),
  }
}

/**
 * Do two axis-aligned cells share interior area? Cells that merely touch along
 * an edge do not overlap — that is the normal case for adjacent mesh cells, so
 * the comparison is strict.
 */
function overlaps(a: MeshCell, b: MeshCell): boolean {
  return (
    a.x < b.x + b.w - EPSILON &&
    b.x < a.x + a.w - EPSILON &&
    a.y < b.y + b.h - EPSILON &&
    b.y < a.y + a.h - EPSILON
  )
}

/**
 * Signed fractional gap between the deck's authoritative area and the sum of
 * its cells. Positive means cells under-cover the deck, which is normal —
 * openings and the E-house are not cells. Compare against
 * AREA_DIVERGENCE_THRESHOLD to decide whether to warn.
 */
export function areaDivergence(
  totalAreaM2: number,
  cells: { areaM2: number }[],
): number {
  if (totalAreaM2 <= 0) return 0
  const sum = cells.reduce((acc, c) => acc + c.areaM2, 0)
  return (totalAreaM2 - sum) / totalAreaM2
}

/**
 * Whether the cells diverge from the deck's authoritative area by more than the
 * threshold, in EITHER direction.
 *
 * Prefer this to comparing areaDivergence directly: that value is signed, so
 * `divergence > AREA_DIVERGENCE_THRESHOLD` silently treats over-coverage as
 * within tolerance. Spec §3.4 warns on divergence in either direction.
 */
export function divergesBeyondThreshold(
  totalAreaM2: number,
  cells: { areaM2: number }[],
): boolean {
  return Math.abs(areaDivergence(totalAreaM2, cells)) > AREA_DIVERGENCE_THRESHOLD
}

/**
 * A deck with cells but no declared area. Distinct from "no divergence":
 * areaDivergence returns 0 here to avoid dividing by zero, which silently
 * disables the divergence banner in the one case where the deck's reported
 * progress is guaranteed wrong -- every ratio divides by total_area_m2, so a
 * zero total reports 0% no matter how much paint is on the deck.
 *
 * `decks.total_area_m2` is `not null default 0` and `createDeck` never sets it,
 * so this is the state every deck starts in, not an exotic one.
 *
 * Only `cells.length` is read; the element type matches areaDivergence and
 * divergesBeyondThreshold on purpose, so the three can be called on the same
 * value at the same call site without a cast.
 */
export function hasUndeclaredArea(
  totalAreaM2: number,
  cells: { areaM2: number }[],
): boolean {
  return totalAreaM2 <= 0 && cells.length > 0
}

/**
 * How far one cell's area may move, as a fraction of its old area, before the
 * move has to be disclosed to whoever is about to save it.
 *
 * Deliberately NOT AREA_DIVERGENCE_THRESHOLD, despite sharing its value today.
 * That one is a deck-level tolerance for cells under-covering a declared area,
 * which is normal and expected (openings and the E-house are not cells); this
 * one is a per-cell decision about whether a recorded stage has been carried
 * onto ground nobody inspected. Retuning the deck tolerance must not silently
 * change which reshapes get disclosed.
 */
export const CELL_RESHAPE_THRESHOLD = 0.05

/**
 * Whether a cell keeping its code -- and therefore its recorded stage -- has
 * moved onto a materially different extent.
 *
 * The old area is the denominator: the question is how far this cell moved from
 * what was signed off on, not how far the new extent is from the old one.
 *
 * An old area of zero is always disclosed rather than divided by. That case is
 * the worst one available, not an edge case to shrug at: a deck meshed before
 * its area was declared holds cells at 0 m², a GS can tick them anyway, and
 * re-meshing after the area is declared moves every one of them from 0 to
 * hundreds of m² with its stage intact. Any relative test returns "no change"
 * there, so the disclosure would be skipped in exactly its worst case.
 */
export function cellReshaped(fromAreaM2: number, toAreaM2: number): boolean {
  if (fromAreaM2 <= 0) return toAreaM2 > 0
  return Math.abs((fromAreaM2 - toAreaM2) / fromAreaM2) > CELL_RESHAPE_THRESHOLD
}

/**
 * Fallback for a drawing whose dimensions are unusable: split the deck's
 * authoritative area across cells by their normalized pixel area (the shape's
 * own, for a cell drawn free).
 *
 * The deck records `area_source: 'prorated'` when this is used, so a report can
 * disclose that its per-cell figures are estimates rather than measured spans.
 */
export function prorateCellAreas<T extends MeshCell>(totalAreaM2: number, cells: T[]): T[] {
  const totalPixelArea = cells.reduce((sum, c) => sum + shapeArea(c), 0)
  if (totalPixelArea <= 0) return cells.map((c) => ({ ...c, areaM2: 0 }))
  return cells.map((c) => ({
    ...c,
    areaM2: (totalAreaM2 * shapeArea(c)) / totalPixelArea,
  }))
}

/**
 * The furthest a snap may carry an edge, as a fraction of the drawn bay's own
 * side. A snap is meant to close the gap between a bay and the one it meets,
 * so it may nudge an edge -- never relocate it.
 *
 * The admin drew the 5500 strip at the top-left of their deck against the
 * drawing's own lines and the top edge jumped onto the top of the bay BESIDE
 * it, which touches along a vertical edge and has no business saying where the
 * top is. It landed 45% of the drawn height away. The two snaps in that same
 * gesture that were right moved their edges 4% and 16%.
 */
export const MAX_SNAP_OF_SIDE = 0.25

/**
 * A bay the admin drew by hand, snapped to the bays around it.
 *
 * Detection leaves gaps that no rule reaches: a corner the drawing never closed,
 * a strip the beam grid has no line for. This is the way out of them -- and the
 * reason it is worth having is that every alternative is worse: re-detecting
 * costs the whole deck's curation, and hand-drawing every bay is what detection
 * exists to avoid.
 *
 * Snapping is not a convenience. A bay that misses its neighbour by a hair
 * leaves a sliver of deck belonging to nobody, and one that overlaps has that
 * ground counted twice in every percentage the deck reports. Edges with nothing
 * near them are left where they were drawn: a bay hanging off the deck has one
 * edge on open paper, and dragging it back to the nearest bay would be wrong.
 * A bay drawn free offers every corner it has, so a rectangle fits its notch;
 * `snap` 0 («Hút cạnh» off) moves nothing.
 *
 * Throws rather than returning a bad bay: both refusals are cases where no
 * answer the admin could give makes the result correct. An overlap is a
 * `CellOverlapError`, which names the bay.
 */
export function drawnCell(
  cells: MeshCell[],
  rect: { x: number; y: number; w: number; h: number },
  snap = SNAP_FRACTION,
): MeshCell {
  const snapTo = (at: number, edges: number[], side: number) => {
    let best = at
    // Two ceilings, and the tighter one wins: the absolute one keeps a snap
    // from reaching across a drawing, the relative one keeps a small bay from
    // being carried off by an edge that is near in absolute terms but nowhere
    // near it in its own.
    let nearest = Math.min(snap, MAX_SNAP_OF_SIDE * side)
    for (const edge of edges) {
      const gap = Math.abs(edge - at)
      if (gap < nearest) {
        nearest = gap
        best = edge
      }
    }
    return best
  }
  const verticals = cells.flatMap((c) => c.poly?.map((p) => p[0]) ?? [c.x, c.x + c.w])
  const horizontals = cells.flatMap((c) => c.poly?.map((p) => p[1]) ?? [c.y, c.y + c.h])
  // Measured against the drawn side, not the snapped one, so the first edge to
  // move cannot loosen or tighten the ceiling for the second.
  const x0 = snapTo(rect.x, verticals, rect.w)
  const x1 = snapTo(rect.x + rect.w, verticals, rect.w)
  const y0 = snapTo(rect.y, horizontals, rect.h)
  const y1 = snapTo(rect.y + rect.h, horizontals, rect.h)
  const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }

  if (box.w < MIN_DRAWN_SIDE || box.h < MIN_DRAWN_SIDE) {
    throw new Error('drawn cell is too small')
  }
  // Any overlap at all with a rectangle. A tolerance was tried and removed as
  // unreachable: an edge near a neighbour snaps onto its exact value and meets
  // it at zero width, and an edge with no neighbour near it has nothing to
  // overlap. Against a polygon the shared rule decides: a straight edge cannot
  // meet a slanted one exactly.
  refuseOverlap(cells, (cell) => {
    if (cell.poly) return overlapBetween(box, cell)
    const w = Math.min(box.x + box.w, cell.x + cell.w) - Math.max(box.x, cell.x)
    const h = Math.min(box.y + box.h, cell.y + cell.h) - Math.max(box.y, cell.y)
    return w > 0 && h > 0 ? w * h : 0
  })

  return { ...box, code: nextDrawnCode(cells), areaM2: 0 }
}

/**
 * The bays a rubber band picked out: every bay whose CENTRE the band covers,
 * or for a bay drawn free a point well inside it (`interiorPoint`).
 *
 * Centre-inside, not "touches". On a deck that tiles, a band drawn across a row
 * brushes the bays above and below it for a pixel or two at every step, and
 * touching would hand back a selection nobody drew -- which the next Delete
 * would then act on. Covering more than half of a bay is a thing the admin can
 * see themselves doing.
 */
export function cellsInBox(
  cells: MeshCell[],
  box: { x: number; y: number; w: number; h: number },
): string[] {
  return cells
    .filter((cell) => {
      const [cx, cy] = interiorPoint(cell)
      return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h
    })
    .map((cell) => cell.code)
}
