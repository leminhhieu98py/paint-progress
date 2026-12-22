import type { MeshCell, Point } from './types'

export type { Point } from './types'

/**
 * Shapes on a drawing (R9B-SHAPE): an axis-aligned box x, y, w, h in 0..1 of
 * the drawing, or a polygon `poly` beside it, whose bounding box the box then
 * is. A rectangle keeps `poly` null.
 *
 * Pure. The validity and overlap rules are also in SQL (0066 `shape_error`,
 * `shapes_overlap`); `shape.test.ts` holds the cases both must agree on.
 */
export interface Shape {
  x: number
  y: number
  w: number
  h: number
  /** Corners in order, not closed; null or absent = the rectangle itself. */
  poly?: Point[] | null
}

/**
 * Two shapes overlap when they share more than this much of the drawing.
 * Corners are kept at 6 decimals, so two shapes along one slanted edge can
 * cover each other by up to about 1e-6 of the drawing without anybody having
 * drawn it so.
 */
export const OVERLAP_AREA = 5e-6
/** The most corners a shape may have. */
export const MAX_POINTS = 40

/** The shortest side a drawn bay may have, as a fraction of the drawing. */
export const MIN_DRAWN_SIDE = 0.005
/** The least area of a polygon: the smallest rectangle's. Above OVERLAP_AREA, so a second one on top is always seen. */
const MIN_DRAWN_AREA = MIN_DRAWN_SIDE * MIN_DRAWN_SIDE

/**
 * How near a drawn edge has to be to an existing bay's edge to be taken as
 * meaning it, as a fraction of the drawing. About 1.5% -- a centimetre of
 * finger on a tablet-sized drawing.
 */
export const SNAP_FRACTION = 0.015

/** The database's scale for coordinates (`numeric(8,6)`). */
const SCALE = 1e6
const round6 = (v: number): number => Math.round(v * SCALE) / SCALE

/** The corners as they are stored: inside the drawing, at 6 decimals, no repeated neighbour (first and last included). */
function storedPoints(points: readonly Point[]): Point[] {
  const at = (v: number) => round6(Math.min(1, Math.max(0, v)))
  const rounded = points.map(([x, y]): Point => [at(x), at(y)])
  return rounded.filter((p, i) => {
    const next = rounded[(i + 1) % rounded.length]
    return p[0] !== next[0] || p[1] !== next[1]
  })
}

/** The corners of any shape. */
const cornersOf = (s: Shape): readonly Point[] => s.poly ?? [
  [s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h],
]

/** Twice the signed area of the triangle a, b, c. */
const cross = (a: Point, b: Point, c: Point): number =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

function signedArea(points: readonly Point[]): number {
  let twice = 0
  for (let i = 2; i < points.length; i++) twice += cross(points[0], points[i - 1], points[i])
  return twice / 2
}

/** The shape's part of the drawing, 0..1: what «Theo diện tích vẽ» shares by. */
export function shapeArea(s: Pick<Shape, 'w' | 'h' | 'poly'>): number {
  return s.poly ? Math.abs(signedArea(s.poly)) : s.w * s.h
}

/**
 * Twice the shape's area in whole units of 1e-12 of the drawing, taken on the
 * coordinates as they are stored (6 decimals): exact, as SQL's numeric is, so
 * shares worked out from it have the server's digits.
 */
export function shapeUnits(s: Pick<Shape, 'w' | 'h' | 'poly'>): number {
  const unit = (v: number) => Math.round(v * SCALE)
  if (!s.poly) return 2 * unit(s.w) * unit(s.h)
  return Math.abs(2 * signedArea(s.poly.map(([x, y]): Point => [unit(x), unit(y)])))
}

/** Whether the closed segments ab and cd meet, an end on the other one included. Exact on integers. */
function segmentsMeet(a: Point, b: Point, c: Point, d: Point): boolean {
  const within = (p: Point, q: Point, r: Point) =>
    Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0])
    && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1])
  const c1 = Math.sign(cross(a, b, c))
  const d1 = Math.sign(cross(a, b, d))
  const a1 = Math.sign(cross(c, d, a))
  const b1 = Math.sign(cross(c, d, b))
  if (c1 !== d1 && a1 !== b1) return true
  return (c1 === 0 && within(a, b, c)) || (d1 === 0 && within(a, b, d))
    || (a1 === 0 && within(c, d, a)) || (b1 === 0 && within(c, d, b))
}

/** Whether a side touches or crosses another one anywhere but at the corner two neighbours share. */
function crossesItself(points: readonly Point[]): boolean {
  // In whole units of 1e-6 the products are exact in a double, as they are in SQL's numeric.
  const p = points.map(([x, y]): Point => [Math.round(x * SCALE), Math.round(y * SCALE)])
  const n = p.length
  for (let i = 0; i < n; i++) {
    const a = p[i]
    const b = p[(i + 1) % n]
    const next = p[(i + 2) % n]
    // Neighbours: folding back along the side just drawn.
    if (cross(a, b, next) === 0 && (b[0] - a[0]) * (next[0] - b[0]) + (b[1] - a[1]) * (next[1] - b[1]) < 0) return true
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (segmentsMeet(a, b, p[j], p[(j + 1) % n])) return true
    }
  }
  return false
}

/** Why these corners make no cell, or null. Judged as they would be stored. */
export function shapeError(points: Point[]): 'few' | 'many' | 'crossing' | 'small' | null {
  const p = storedPoints(points)
  if (p.length < 3) return 'few'
  if (p.length > MAX_POINTS) return 'many'
  if (crossesItself(p)) return 'crossing'
  const { w, h } = boxOf(p)
  return w < MIN_DRAWN_SIDE || h < MIN_DRAWN_SIDE || Math.abs(signedArea(p)) < MIN_DRAWN_AREA ? 'small' : null
}

function boxOf(points: readonly Point[]): { x: number; y: number; w: number; h: number } {
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: round6(Math.max(...xs) - x), h: round6(Math.max(...ys) - y) }
}

/**
 * The shape these corners draw, as it is stored: 6 decimals, its bounding box
 * beside it. Corners that fill their box ARE that rectangle and come back
 * without a polygon, so a rectangle drawn point by point merges like any other.
 */
export function shapeFromPoints(points: Point[]): Shape {
  const poly = storedPoints(points)
  const box = boxOf(poly)
  return { ...box, poly: Math.abs(Math.abs(signedArea(poly)) - box.w * box.h) < 1e-12 ? null : poly }
}

/** The area two triangles share: `subject` cut by each side of `clip`, which must run anticlockwise (area > 0). */
function triangleOverlap(subject: readonly Point[], clip: readonly Point[]): number {
  let kept = subject
  for (let i = 0; i < 3 && kept.length > 0; i++) {
    const a = clip[i]
    const b = clip[(i + 1) % 3]
    const next: Point[] = []
    for (let k = 0; k < kept.length; k++) {
      const p = kept[k]
      const q = kept[(k + 1) % kept.length]
      const sp = cross(a, b, p)
      const sq = cross(a, b, q)
      if (sp >= 0) next.push(p)
      if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) {
        const t = sp / (sp - sq)
        next.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])])
      }
    }
    kept = next
  }
  return Math.abs(signedArea(kept))
}

/**
 * The shape as a fan of triangles from its first corner, each anticlockwise
 * and with a sign: +1 where the fan runs with the outline, −1 where a concave
 * corner folds it back. Summed by sign they cover the shape exactly once.
 */
function fan(s: Shape): { tri: readonly Point[]; sign: number }[] {
  const p = cornersOf(s)
  const way = Math.sign(signedArea(p))
  const out: { tri: readonly Point[]; sign: number }[] = []
  for (let i = 2; i < p.length; i++) {
    const turn = Math.sign(cross(p[0], p[i - 1], p[i]))
    if (turn === 0) continue
    out.push({ tri: turn > 0 ? [p[0], p[i - 1], p[i]] : [p[0], p[i], p[i - 1]], sign: turn * way })
  }
  return out
}

/** The part of the drawing the two bounding boxes share. */
function boxOverlap(a: Shape, b: Shape): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** The part of the drawing two shapes share, concave ones included, whichever way round they were drawn. */
export function intersectionArea(a: Shape, b: Shape): number {
  const boxes = boxOverlap(a, b)
  if (boxes === 0 || (!a.poly && !b.poly)) return boxes
  const fanB = fan(b)
  let sum = 0
  for (const s of fan(a)) for (const t of fanB) sum += s.sign * t.sign * triangleOverlap(s.tri, t.tri)
  // The signed terms cancel to a rounding error, which may be a negative one.
  return Math.max(0, sum)
}

/** The one overlap rule (0066 `shapes_overlap`): more than OVERLAP_AREA in common. An edge or a corner is not. */
export function shapesOverlap(a: Shape, b: Shape): boolean {
  // The boxes bound the answer, and rule out nearly every pair of a full drawing.
  return boxOverlap(a, b) > OVERLAP_AREA && intersectionArea(a, b) > OVERLAP_AREA
}

/** The part of the larger of two shapes that must be common ground for them to be one place, as CELL_RESHAPE_THRESHOLD is for areas. */
const SAME_GROUND = 0.95

/** Whether a cell drawn as `b` now covers noticeably other ground than it did as `a`. */
export function movedGround(a: Shape, b: Shape): boolean {
  return intersectionArea(a, b) < SAME_GROUND * Math.max(shapeArea(a), shapeArea(b))
}

/** Where the outline crosses the line `axis` = `at` (0: x, 1: y), in order; the shape lies between each pair. */
function crossings(points: readonly Point[], axis: 0 | 1, at: number): number[] {
  const along = axis === 0 ? 1 : 0
  const out: number[] = []
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    if ((p[axis] > at) !== (q[axis] > at)) {
      out.push(p[along] + ((at - p[axis]) / (q[axis] - p[axis])) * (q[along] - p[along]))
    }
  })
  return out.sort((a, b) => a - b)
}

/**
 * How far across the shape's box, 0..1, `part` of its area is reached, left to
 * right: where a band standing for a share of the shape ends. On a rectangle
 * that is `part` itself.
 */
export function widthAtArea(s: Shape, part: number): number {
  if (part <= 0) return 0
  if (part >= 1) return 1
  if (!s.poly) return part
  const target = part * shapeArea(s)
  const levels = [...new Set(s.poly.map((p) => p[0]))].sort((a, b) => a - b)
  let sum = 0
  for (let i = 1; i < levels.length; i++) {
    const from = levels[i - 1]
    const wide = levels[i] - from
    // Between two corners the height runs straight, so two readings give it.
    const heightAt = (t: number) => crossings(s.poly!, 0, from + t * wide).reduce((h, at, k) => h + (k % 2 === 1 ? at : -at), 0)
    const [near, far] = [heightAt(0.25), heightAt(0.75)]
    const slope = 2 * (far - near)
    const start = near - slope / 4
    const area = ((near + far) / 2) * wide
    if (sum + area >= target) {
      // start·t + slope·t²/2 = what is still missing, by the form that also holds for slope 0.
      const missing = (target - sum) / wide
      const t = (2 * missing) / (start + Math.sqrt(Math.max(0, start * start + 2 * slope * missing)))
      return Math.min(1, (from + t * wide - s.x) / s.w)
    }
    sum += area
  }
  return 1
}

/** The point of the segment pq nearest to `at`. */
function nearestOn(p: Point, q: Point, at: Point): Point {
  const dx = q[0] - p[0]
  const dy = q[1] - p[1]
  const length2 = dx * dx + dy * dy
  const t = length2 === 0 ? 0 : Math.min(1, Math.max(0, ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / length2))
  return [p[0] + t * dx, p[1] + t * dy]
}

const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1])

/**
 * A point well inside the shape: a rectangle's centre; for a polygon, whose
 * box's centre may lie outside it, the point furthest from its outline among
 * the middles of its spans halfway between corners.
 */
export function interiorPoint(s: Shape): Point {
  if (!s.poly) return [s.x + s.w / 2, s.y + s.h / 2]
  const poly = s.poly
  let best: Point = poly[0]
  let clearance = -1
  for (const axis of [1, 0] as const) {
    const levels = [...new Set(poly.map((p) => p[axis]))].sort((a, b) => a - b)
    for (let i = 1; i < levels.length; i++) {
      const at = (levels[i - 1] + levels[i]) / 2
      const cuts = crossings(poly, axis, at)
      for (let k = 1; k < cuts.length; k += 2) {
        const middle = (cuts[k - 1] + cuts[k]) / 2
        const point: Point = axis === 1 ? [middle, at] : [at, middle]
        const gap = Math.min(...poly.map((p, j) => distance(point, nearestOn(p, poly[(j + 1) % poly.length], point))))
        if (gap > clearance) {
          clearance = gap
          best = point
        }
      }
    }
  }
  return best
}

/** The box a label is centred in and sized by: a rectangle itself; for a polygon, as far as it reaches both ways from `interiorPoint`. */
export function labelBox(s: Shape): { x: number; y: number; w: number; h: number } {
  if (!s.poly) return { x: s.x, y: s.y, w: s.w, h: s.h }
  const [cx, cy] = interiorPoint(s)
  const reach = (cuts: number[], at: number) => Math.min(...cuts.map((c) => Math.abs(c - at)))
  const halfW = reach(crossings(s.poly, 1, cy), cx)
  const halfH = reach(crossings(s.poly, 0, cx), cy)
  return { x: cx - halfW, y: cy - halfH, w: 2 * halfW, h: 2 * halfH }
}

/** `p` on the nearest corner within `snap` of it, else on the nearest edge, else where it is. `snap` 0 moves nothing. */
export function snapPoint(p: Point, cells: readonly Shape[], snap = SNAP_FRACTION): Point {
  const near = cells.filter((c) =>
    p[0] > c.x - snap && p[0] < c.x + c.w + snap && p[1] > c.y - snap && p[1] < c.y + c.h + snap)
  const nearest = (candidates: Point[]): Point | null => {
    let best: Point | null = null
    let gap = snap
    for (const c of candidates) {
      const d = distance(p, c)
      if (d < gap) {
        gap = d
        best = c
      }
    }
    return best
  }
  return nearest(near.flatMap((c) => [...cornersOf(c)]))
    ?? nearest(near.flatMap((c) => cornersOf(c).map((a, i, all) => nearestOn(a, all[(i + 1) % all.length], p))))
    ?? p
}

/** A drawn cell refused for the ground it shares; `code` is the cell it overlaps most, for the screens to name. */
export class CellOverlapError extends Error {
  readonly code: string

  constructor(code: string) {
    super('drawn cell overlaps cells that are already there')
    this.name = 'CellOverlapError'
    this.code = code
  }
}

/** Throws a CellOverlapError for the cell with the largest `shared` area, if any has one. */
export function refuseOverlap(cells: readonly MeshCell[], shared: (cell: MeshCell) => number): void {
  let most = 0
  let code: string | null = null
  for (const cell of cells) {
    const area = shared(cell)
    if (area > most) {
      most = area
      code = cell.code
    }
  }
  if (code !== null) throw new CellOverlapError(code)
}

/** What two shapes share, 0 when that is not an overlap. */
export const overlapBetween = (a: Shape, b: Shape): number => (shapesOverlap(a, b) ? intersectionArea(a, b) : 0)

/**
 * The next free code of a hand-drawn bay. X, so it can never take a grid bay's
 * R1C1 -- and codes ARE the identity here: zone membership and recorded
 * progress are matched on them.
 */
export function nextDrawnCode(cells: readonly MeshCell[]): string {
  const taken = cells
    .map((c) => /^X(\d+)$/.exec(c.code))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]))
  return `X${(taken.length > 0 ? Math.max(...taken) : 0) + 1}`
}

const SHAPE_REFUSED = {
  few: 'drawn cell needs at least three points',
  many: 'drawn cell has too many points',
  crossing: 'drawn cell crosses itself',
  small: 'drawn cell is too small',
} as const

/**
 * A bay the admin drew point by point (`drawnCell` is the same for a dragged
 * rectangle). The points are taken as they are: each was snapped, or not, as
 * it was placed (`snapPoint`).
 */
export function drawnShape(cells: MeshCell[], points: Point[]): MeshCell {
  const refused = shapeError(points)
  if (refused) throw new Error(SHAPE_REFUSED[refused])
  const shape = shapeFromPoints(points)
  refuseOverlap(cells, (cell) => overlapBetween(shape, cell))
  return { ...shape, code: nextDrawnCode(cells), areaM2: 0 }
}

/**
 * The `poly` column (jsonb) as corners; null, or anything that is no polygon,
 * is a rectangle. Parsed when it arrives as text, which PostgREST never sends
 * but a realtime payload may.
 */
export function polyFromRow(value: unknown): Point[] | null {
  let raw = value
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!Array.isArray(raw) || raw.length < 3) return null
  const points = raw.map((p): Point => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [NaN, NaN]))
  return points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)) ? points : null
}

/** `poly` of a row, for a mapper to spread: absent when the row was read without the column. */
export const polyOfRow = (value: unknown): { poly?: Point[] | null } => (value === undefined ? {} : { poly: polyFromRow(value) })

/** `poly` for a copy of a shape to spread: every place that copies x, y, w, h by name needs it. Absent on a rectangle. */
export const polyOf = (s: Pick<Shape, 'poly'>): { poly?: Point[] } => (s.poly ? { poly: s.poly } : {})
