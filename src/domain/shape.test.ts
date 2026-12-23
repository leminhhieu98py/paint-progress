import { describe, expect, it } from 'vitest'
import {
  CellOverlapError, MAX_POINTS, OVERLAP_AREA, drawnShape, interiorPoint, intersectionArea, labelBox, movedGround, polyFromRow,
  shapeArea, shapeError, shapeFromPoints, shapeUnits, shapesOverlap, snapPoint, widthAtArea, type Point, type Shape,
} from './shape'
import type { MeshCell } from './types'

/** Test shapes by corner list; the box is the bounding box, as the server computes it. */
const L: Point[] = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.3], [0.3, 0.3], [0.3, 0.5], [0.1, 0.5]]
/** `L` turned by 180° and moved: overlaps it in an L-shaped region. */
const L2: Point[] = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.4, 0.6], [0.4, 0.4], [0.2, 0.4]]
const U: Point[] = [[0.1, 0.1], [0.2, 0.1], [0.2, 0.4], [0.4, 0.4], [0.4, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]]
const TRIANGLE: Point[] = [[0.1, 0.1], [0.5, 0.1], [0.1, 0.5]]
/** Its right side leans from (0.2, 0.1) to (0.7, 0.8). */
const LEAN: Point[] = [[0.1, 0.1], [0.2, 0.1], [0.7, 0.8], [0.1, 0.8]]
/** On the other side of that edge, with two more corners on it at 1/3 and 2/3, rounded to 6 decimals. */
const LEAN_NEXT: Point[] = [
  [0.2, 0.1], [0.9, 0.1], [0.9, 0.8], [0.7, 0.8], [0.533333, 0.566667], [0.366667, 0.333333],
]
const HALF: Point[] = [[0.1, 0.1], [0.8, 0.1], [0.1, 0.8]]
/** The other half, its shared edge 1e-6 inside `HALF`. */
const HALF_NEXT: Point[] = [[0.799999, 0.1], [0.8, 0.1], [0.8, 0.8], [0.1, 0.8], [0.1, 0.799999]]
/** One slanted side, and a vertical right side at x = 0.5 from 0.1 to 0.5. */
const QUAD: Point[] = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.45]]

type Box = readonly [x: number, y: number, w: number, h: number]
interface OverlapCase { name: string; a: Point[] | Box; b: Point[] | Box; area: number; overlap: boolean }

/**
 * The overlap cases shared with the SQL probes of 0066 (`shapes_overlap`): a
 * polygon as its corners, a rectangle as x, y, w, h. `area` is worked out by
 * hand; the two shared edges only have to stay under the tolerance.
 */
export const OVERLAP_CASES: OverlapCase[] = [
  { name: 'two boxes', a: [0.1, 0.1, 0.4, 0.4], b: [0.3, 0.2, 0.4, 0.4], area: 0.06, overlap: true },
  { name: 'boxes sharing an edge', a: [0.1, 0.1, 0.4, 0.4], b: [0.5, 0.1, 0.2, 0.4], area: 0, overlap: false },
  { name: 'L, box filling its notch', a: L, b: [0.3, 0.3, 0.2, 0.2], area: 0, overlap: false },
  { name: 'L, box touching one corner', a: L, b: [0.5, 0.3, 0.2, 0.2], area: 0, overlap: false },
  { name: 'L, box across its lower arm', a: L, b: [0.2, 0.4, 0.2, 0.2], area: 0.01, overlap: true },
  { name: 'L, box inside it', a: L, b: [0.15, 0.15, 0.1, 0.1], area: 0.01, overlap: true },
  { name: 'L, itself', a: L, b: L, area: 0.12, overlap: true },
  { name: 'L, a second L across it', a: L, b: L2, area: 0.04, overlap: true },
  { name: 'U, box filling its slot', a: U, b: [0.2, 0.1, 0.2, 0.3], area: 0, overlap: false },
  { name: 'U, box across an arm and the base', a: U, b: [0.25, 0.2, 0.2, 0.25], area: 0.02, overlap: true },
  { name: 'triangle, box across its slope', a: TRIANGLE, b: [0.2, 0.2, 0.3, 0.3], area: 0.02, overlap: true },
  { name: 'slanted edge shared, extra corners rounded', a: LEAN, b: LEAN_NEXT, area: 0, overlap: false },
  { name: 'slanted edge shared, 1e-6 inside', a: HALF, b: HALF_NEXT, area: 0.0000007, overlap: false },
  { name: 'strip of 4e-6', a: QUAD, b: [0.49999, 0.1, 0.2, 0.4], area: 0.000004, overlap: false },
  { name: 'strip of 8e-6', a: QUAD, b: [0.49998, 0.1, 0.2, 0.4], area: 0.000008, overlap: true },
]

/** 41 corners of a circle: one more than allowed. */
const MANY: Point[] = Array.from({ length: 41 }, (_, i) => [
  0.5 + 0.3 * Math.cos((2 * Math.PI * i) / 41), 0.5 + 0.3 * Math.sin((2 * Math.PI * i) / 41),
])

/** The validity cases shared with the SQL probes of 0066 (`shape_error`); null = valid. */
export const ERROR_CASES: { name: string; points: Point[]; error: ReturnType<typeof shapeError> }[] = [
  { name: 'L', points: L, error: null },
  { name: 'L, other way round', points: [...L].reverse(), error: null },
  { name: 'a corner in the middle of a side', points: [[0.1, 0.1], [0.3, 0.1], [0.5, 0.1], [0.1, 0.5]], error: null },
  { name: '2 points', points: [[0.1, 0.1], [0.5, 0.5]], error: 'few' },
  { name: '41 points', points: MANY, error: 'many' },
  { name: '40 points', points: MANY.slice(0, 40), error: null },
  { name: 'bow-tie', points: [[0.1, 0.1], [0.5, 0.5], [0.5, 0.1], [0.1, 0.5]], error: 'crossing' },
  {
    name: 'touches itself at a corner',
    points: [[0.1, 0.1], [0.3, 0.3], [0.5, 0.1], [0.5, 0.5], [0.3, 0.3], [0.1, 0.5]],
    error: 'crossing',
  },
  { name: 'a corner on another side', points: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.3, 0.1]], error: 'crossing' },
  { name: 'folds back on a side', points: [[0.1, 0.1], [0.5, 0.1], [0.3, 0.1], [0.3, 0.4]], error: 'crossing' },
  { name: 'sliver of 2e-5', points: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.1001]], error: 'small' },
]

const isBox = (s: Point[] | Box): s is Box => typeof s[0] === 'number'
const boxed = (points: Point[]): Shape => {
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, poly: points }
}
const shape = (s: Point[] | Box): Shape => (isBox(s) ? { x: s[0], y: s[1], w: s[2], h: s[3] } : boxed(s))
const reversed = (s: Point[] | Box): Point[] | Box => (isBox(s) ? s : [...s].reverse())
/** The same rectangle, spelled as four corners. */
const cornersOf = (s: Point[] | Box): Point[] | Box => (isBox(s)
  ? [[s[0], s[1]], [s[0] + s[2], s[1]], [s[0] + s[2], s[1] + s[3]], [s[0], s[1] + s[3]]]
  : s)

/** Even-odd test, independent of the code under test. */
const inside = ([px, py]: Point, points: Point[]) => {
  let odd = false
  points.forEach(([x1, y1], i) => {
    const [x2, y2] = points[(i + 1) % points.length]
    if ((y1 > py) !== (y2 > py) && px < x1 + ((py - y1) / (y2 - y1)) * (x2 - x1)) odd = !odd
  })
  return odd
}

describe('shapeArea', () => {
  it('is w·h for a rectangle and the polygon\'s own area otherwise, either way round', () => {
    expect(shapeArea({ w: 0.4, h: 0.5 })).toBe(0.4 * 0.5)
    expect(shapeArea({ w: 0.4, h: 0.5, poly: null })).toBe(0.4 * 0.5)
    expect(shapeArea(boxed(L))).toBeCloseTo(0.12, 12)
    expect(shapeArea(boxed([...L].reverse()))).toBeCloseTo(0.12, 12)
    expect(shapeArea(boxed(U))).toBeCloseTo(0.1, 12)
    expect(shapeArea(boxed(TRIANGLE))).toBeCloseTo(0.08, 12)
    expect(shapeArea(boxed(LEAN))).toBeCloseTo(0.245, 12)
  })
})

describe('intersectionArea / shapesOverlap: the rule shared with 0066', () => {
  it.each(OVERLAP_CASES)('$name', ({ a, b, area, overlap }) => {
    // Every way round and in both orders: the direction a shape was clicked in says nothing.
    for (const [p, q] of [[a, b], [reversed(a), b], [a, reversed(b)], [reversed(a), reversed(b)], [cornersOf(a), cornersOf(b)]]) {
      for (const [s, t] of [[shape(p), shape(q)], [shape(q), shape(p)]]) {
        expect(Math.abs(intersectionArea(s, t) - area)).toBeLessThan(overlap || area > 0 ? 1e-9 : 1e-6)
        expect(shapesOverlap(s, t)).toBe(overlap)
      }
    }
  })

  it('does not depend on the corner a concave shape starts from', () => {
    for (let i = 0; i < L.length; i++) {
      const turned = shape([...L.slice(i), ...L.slice(0, i)])
      expect(intersectionArea(turned, shape(L2))).toBeCloseTo(0.04, 12)
      expect(intersectionArea(turned, shape([0.3, 0.3, 0.2, 0.2]))).toBeCloseTo(0, 12)
    }
  })

  it('takes more than 5e-6 of the drawing for an overlap', () => {
    expect(OVERLAP_AREA).toBe(5e-6)
  })

  it('answers for 5000 cells against one shape without clipping the far ones', () => {
    const grid: Shape[] = Array.from({ length: 5000 }, (_, i) => {
      const x = (i % 100) / 100
      const y = Math.floor(i / 100) / 50
      return boxed([[x, y], [x + 0.01, y], [x + 0.01, y + 0.02], [x + 0.004, y + 0.015], [x, y + 0.02]])
    })
    const drawn = shape([0.501, 0.501, 0.005, 0.005])
    // Clipping needs the corners: a cell whose corners were never asked for was not clipped.
    let measured = 0
    const watched = grid.map(({ poly, ...box }): Shape => ({ ...box, get poly() { measured += 1; return poly } }))
    expect(watched.filter((c) => shapesOverlap(c, drawn))).toHaveLength(1)
    const reads = measured
    measured = 0
    shapesOverlap(watched[grid.findIndex((c) => shapesOverlap(c, drawn))], drawn)
    expect(reads).toBe(measured)
  })
})

describe('shapeError: the rule shared with 0066', () => {
  it.each(ERROR_CASES)('$name', ({ points, error }) => {
    expect(shapeError(points)).toBe(error)
  })

  it('allows 40 corners', () => {
    expect(MAX_POINTS).toBe(40)
  })

  it('counts corners that round to one point once: a double-click is not a shape', () => {
    expect(shapeError([[0.1, 0.1], [0.5, 0.1], [0.5000001, 0.1]])).toBe('few')
  })
})

describe('shapeFromPoints', () => {
  it('rounds to 6 decimals and takes the bounding box', () => {
    expect(shapeFromPoints([[0.10000049, 0.1], [0.5000001, 0.1], [0.3333333, 0.7000004]])).toEqual({
      x: 0.1, y: 0.1, w: 0.4, h: 0.6, poly: [[0.1, 0.1], [0.5, 0.1], [0.333333, 0.7]],
    })
  })

  it('drops repeated neighbours, the closing point included, and holds points inside the drawing', () => {
    expect(shapeFromPoints([[-0.01, 0], [0.5, 0], [0.5, 0], [0.2, 1.02], [0, 0]]).poly).toEqual([[0, 0], [0.5, 0], [0.2, 1]])
  })

  it('gives a rectangle as a rectangle: no polygon, so it still merges', () => {
    expect(shapeFromPoints([[0.1, 0.2], [0.4, 0.2], [0.4, 0.6], [0.1, 0.6]])).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4, poly: null })
    // A corner in the middle of a side changes nothing about the shape.
    expect(shapeFromPoints([[0.1, 0.2], [0.2, 0.2], [0.4, 0.2], [0.4, 0.6], [0.1, 0.6]]).poly).toBeNull()
    expect(shapeFromPoints([[0.1, 0.2], [0.4, 0.2], [0.4, 0.6], [0.100001, 0.6]]).poly).not.toBeNull()
  })
})

describe('interiorPoint / labelBox', () => {
  it('is the centre of a rectangle', () => {
    expect(interiorPoint({ x: 0.2, y: 0.4, w: 0.2, h: 0.1 })).toEqual([0.2 + 0.2 / 2, 0.4 + 0.1 / 2])
    expect(labelBox({ x: 0.2, y: 0.4, w: 0.2, h: 0.1 })).toEqual({ x: 0.2, y: 0.4, w: 0.2, h: 0.1 })
  })

  it.each([['L', L], ['L2', L2], ['U', U], ['triangle', TRIANGLE], ['lean', LEAN], ['next to lean', LEAN_NEXT]])(
    'is inside the shape: %s', (_name, points) => {
      const s = boxed(points)
      expect(inside(interiorPoint(s), points)).toBe(true)
      const box = labelBox(s)
      expect(box.w).toBeGreaterThan(0)
      expect(box.h).toBeGreaterThan(0)
      // Centred on that point, and its middle lines stay in the shape.
      expect(box.x + box.w / 2).toBeCloseTo(interiorPoint(s)[0], 12)
      expect(box.y + box.h / 2).toBeCloseTo(interiorPoint(s)[1], 12)
      const e = 1e-9
      expect(inside([box.x + e, box.y + box.h / 2], points)).toBe(true)
      expect(inside([box.x + box.w - e, box.y + box.h / 2], points)).toBe(true)
      expect(inside([box.x + box.w / 2, box.y + e], points)).toBe(true)
      expect(inside([box.x + box.w / 2, box.y + box.h - e], points)).toBe(true)
    },
  )
})

describe('snapPoint', () => {
  const cells: Shape[] = [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, boxed(LEAN.map(([x, y]): Point => [x + 0.25, y]))]

  it('takes the nearest corner first, a polygon\'s included', () => {
    expect(snapPoint([0.302, 0.295], cells)).toEqual([0.1 + 0.2, 0.1 + 0.2])
    expect(snapPoint([0.94, 0.79], cells)).toEqual([0.95, 0.8])
  })

  it('else the nearest edge, where it is nearest', () => {
    expect(snapPoint([0.2, 0.09], cells)).toEqual([0.2, 0.1])
    // On the slope from (0.45, 0.1) to (0.95, 0.8).
    const [x, y] = snapPoint([0.71, 0.45], cells)
    expect((x - 0.45) / 0.5).toBeCloseTo((y - 0.1) / 0.7, 5)
  })

  it('leaves a point with nothing near it, and every point when snapping is off', () => {
    expect(snapPoint([0.2, 0.2], cells)).toEqual([0.2, 0.2])
    expect(snapPoint([0.301, 0.299], cells, 0)).toEqual([0.301, 0.299])
  })

  it('lets a shape follow a slanted neighbour without overlapping it', () => {
    const near = [[0.203, 0.104], [0.36, 0.33], [0.54, 0.57], [0.698, 0.797]].map((p) => snapPoint(p as unknown as Point, [boxed(LEAN)]))
    const next = shapeFromPoints([...near, [0.9, 0.8], [0.9, 0.1]])
    expect(shapesOverlap(boxed(LEAN), next)).toBe(false)
  })
})

describe('drawnShape', () => {
  const cells: MeshCell[] = [
    { code: 'R1C1', x: 0.3, y: 0.3, w: 0.2, h: 0.2, areaM2: 10 },
    { code: 'X4', ...boxed(U.map(([x, y]): Point => [x + 0.5, y + 0.4])), areaM2: 5 },
  ]

  it('gives the next X code at 0 m², its points rounded', () => {
    expect(drawnShape(cells, L)).toEqual({ code: 'X5', x: 0.1, y: 0.1, w: 0.4, h: 0.4, poly: L, areaM2: 0 })
  })

  it('refuses an overlap in drawnCell\'s words and names the cell it overlaps most', () => {
    const attempt = () => drawnShape(cells, TRIANGLE.map(([x, y]): Point => [x + 0.15, y + 0.15]))
    expect(attempt).toThrow('drawn cell overlaps cells that are already there')
    expect(attempt).toThrow(CellOverlapError)
    try {
      attempt()
    } catch (e) {
      expect((e as CellOverlapError).code).toBe('R1C1')
    }
  })

  it('refuses a shape that crosses itself, has too few or too many points, or is too small', () => {
    expect(() => drawnShape([], [[0.1, 0.1], [0.5, 0.5], [0.5, 0.1], [0.1, 0.5]])).toThrow('drawn cell crosses itself')
    expect(() => drawnShape([], [[0.1, 0.1], [0.5, 0.5]])).toThrow('drawn cell needs at least three points')
    expect(() => drawnShape([], MANY)).toThrow('drawn cell has too many points')
    expect(() => drawnShape([], [[0.1, 0.1], [0.5, 0.1], [0.5, 0.1001]])).toThrow('drawn cell is too small')
  })
})

describe('polyFromRow', () => {
  it('reads the jsonb column, numbers coerced; null, or anything that is not a polygon, is a rectangle', () => {
    expect(polyFromRow([[0.1, 0.2], ['0.3', '0.4'], [0.5, 0.6]])).toEqual([[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]])
    // A realtime payload that carries the jsonb as text.
    expect(polyFromRow('[[0.1,0.2],[0.3,0.4],[0.5,0.6]]')).toEqual([[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]])
    for (const bad of [null, undefined, [], 'x', [[0.1, 0.2]], [[0.1], [0.2], [0.3]], { a: 1 }]) expect(polyFromRow(bad)).toBeNull()
  })
})

describe('widthAtArea: where a part of the area ends, left to right', () => {
  const TRIANGLE: Shape = { x: 0.2, y: 0.1, w: 0.4, h: 0.4, poly: [[0.2, 0.1], [0.6, 0.1], [0.2, 0.5]] }

  it('is the part itself on a rectangle', () => {
    expect(widthAtArea({ x: 0.1, y: 0.1, w: 0.4, h: 0.2 }, 0.3)).toBe(0.3)
  })

  it('cuts a right triangle by its area, not by the width of its box', () => {
    // Half of it lies left of 1 − √½ of the width; half of the width holds 75 %.
    expect(widthAtArea(TRIANGLE, 0.5)).toBeCloseTo(1 - Math.SQRT1_2, 9)
    expect(widthAtArea(TRIANGLE, 0.75)).toBeCloseTo(0.5, 9)
  })

  it('counts every span of a concave shape, and does not depend on how it was drawn', () => {
    // A U: two legs of 0,1 × 0,4 and a foot of 0,6 × 0,2 (area 0,2); the left leg with its foot holds 0,06.
    const u: Point[] = [[0, 0], [0.1, 0], [0.1, 0.4], [0.5, 0.4], [0.5, 0], [0.6, 0], [0.6, 0.6], [0, 0.6]]
    for (const poly of [u, [...u].reverse()]) {
      const s: Shape = { x: 0, y: 0, w: 0.6, h: 0.6, poly }
      expect(widthAtArea(s, 0.3)).toBeCloseTo(0.1 / 0.6, 9)
      expect(widthAtArea(s, 0.5)).toBeCloseTo(0.5, 9)
    }
  })

  it('starts and ends at the box', () => {
    expect(widthAtArea(TRIANGLE, 0)).toBe(0)
    expect(widthAtArea(TRIANGLE, 1)).toBe(1)
    expect(widthAtArea(TRIANGLE, 1.2)).toBe(1)
  })
})

describe('movedGround: a cell that no longer covers where it was', () => {
  const at: Shape = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }

  it('sees another place, another shape and another size; not a hair', () => {
    expect(movedGround(at, at)).toBe(false)
    expect(movedGround(at, { ...at, x: 0.105 })).toBe(false)
    expect(movedGround(at, { ...at, x: 0.5 })).toBe(true)
    expect(movedGround(at, { ...at, poly: [[0.1, 0.1], [0.3, 0.1], [0.1, 0.3]] })).toBe(true)
    expect(movedGround(at, { ...at, w: 0.3 })).toBe(true)
    expect(movedGround({ ...at, w: 0.3 }, at)).toBe(true)
  })
})

describe('shapeUnits: twice the area, exactly, as stored', () => {
  it('rounds to 6 decimals first and counts in 1e-12', () => {
    expect(shapeUnits({ w: 0.1 + 0.2, h: 0.1 })).toBe(60_000_000_000)
    expect(shapeUnits(shape(TRIANGLE))).toBe(160_000_000_000)
    expect(shapeUnits(shape(reversed(TRIANGLE)))).toBe(160_000_000_000)
  })
})
