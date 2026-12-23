import { describe, expect, it } from 'vitest'
import { drawnCell, mergeCells, prorateCellAreas } from '../domain/geometry'
import type { MeshCell } from '../domain/types'
import { fromBays, mergeSelection, toggleSelection, withDrawn, withDrawnShape, withoutCodes } from './meshOps'

/** Two rows of two, tiling the drawing; areas deliberately not a pixel share. */
const CELLS: MeshCell[] = [
  { code: 'R1C1', x: 0, y: 0, w: 0.4, h: 0.5, areaM2: 10 },
  { code: 'R1C2', x: 0.4, y: 0, w: 0.4, h: 0.5, areaM2: 20 },
  { code: 'R2C1', x: 0, y: 0.5, w: 0.4, h: 0.5, areaM2: 30 },
  { code: 'R2C2', x: 0.4, y: 0.5, w: 0.4, h: 0.5, areaM2: 40 },
]

/** What DeckEditor passes: every edit re-shares the deck's declared area. */
const TOTAL = 1000
const deckReshare = (c: MeshCell[]) => prorateCellAreas(TOTAL, c)
const same = (c: MeshCell) => c
const keepCells = (c: MeshCell[]) => c

/** A Gói thầu zone: the same geometry plus the item it belongs to. */
type Zone = MeshCell & { itemId: string }
const ZONES: Zone[] = CELLS.map((c, i) => ({ ...c, itemId: i < 2 ? 'i1' : 'i2' }))
const keep = (c: Zone[]) => c

describe('toggleSelection', () => {
  it('selects only the clicked bay on a plain click', () => {
    expect(toggleSelection(['R1C1', 'R1C2'], 'R2C1', false)).toEqual(['R2C1'])
  })

  it('clears a lone selection when its own bay is clicked again', () => {
    expect(toggleSelection(['R1C1'], 'R1C1', false)).toEqual([])
  })

  it('narrows a wider selection to the clicked bay, even one already in it', () => {
    expect(toggleSelection(['R1C1', 'R1C2'], 'R1C1', false)).toEqual(['R1C1'])
  })

  it('adds a bay with the modifier held, and takes it out again', () => {
    expect(toggleSelection(['R1C1'], 'R1C2', true)).toEqual(['R1C1', 'R1C2'])
    expect(toggleSelection(['R1C1', 'R1C2'], 'R1C1', true)).toEqual(['R1C2'])
  })
})

describe('withoutCodes', () => {
  it('gives the deck what its inline delete gave: the rest, re-shared', () => {
    const old = prorateCellAreas(TOTAL, CELLS.filter((c) => !['R1C1'].includes(c.code)))
    expect(withoutCodes(CELLS, ['R1C1'], deckReshare)).toEqual(old)
  })

  it('keeps a zone\'s own fields and leaves areas to the caller\'s rule', () => {
    const out = withoutCodes(ZONES, ['R1C2', 'R2C2'], keep)
    expect(out).toEqual([ZONES[0], ZONES[2]])
  })
})

describe('withDrawn', () => {
  const GAP: MeshCell[] = [CELLS[0], CELLS[1]]
  const RECT = { x: 0.1, y: 0.6, w: 0.3, h: 0.3 }

  it('gives the deck what its inline draw gave: the new bay appended, all re-shared', () => {
    const old = prorateCellAreas(TOTAL, [...GAP, drawnCell(GAP, RECT)])
    expect(withDrawn(GAP, RECT, deckReshare, same)).toEqual(old)
  })

  it('lets the caller dress the drawn bay, and keeps every zone\'s own fields', () => {
    const zones = ZONES.slice(0, 2)
    const out = withDrawn(zones, RECT, keep, (c) => ({ ...c, itemId: 'i9' }))
    expect(out.slice(0, 2)).toEqual(zones)
    expect(out[2]).toMatchObject({ code: 'X1', itemId: 'i9', areaM2: 0 })
  })

  it('refuses a bay drawn over one that is already there, as drawnCell does', () => {
    expect(() => withDrawn(CELLS, { x: 0.05, y: 0.05, w: 0.2, h: 0.2 }, deckReshare, same))
      .toThrow('drawn cell overlaps cells that are already there')
  })
})

describe('fromBays', () => {
  const NAMED = [
    { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1 },
    { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1 },
  ]

  it('gives the deck what its inline detection gave: areas from the deck total', () => {
    const old = prorateCellAreas(TOTAL, NAMED.map(({ code, x, y, w, h }) => ({ code, x, y, w, h, areaM2: 0 })))
    expect(fromBays(NAMED, deckReshare, same)).toEqual(old)
  })

  it('starts every bay at 0 m², dressed by the caller, before the caller re-shares', () => {
    const out = fromBays<Zone>(NAMED, keep, (c) => ({ ...c, itemId: 'i1' }))
    expect(out).toEqual([
      { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 0, itemId: 'i1' },
      { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 0, itemId: 'i1' },
    ])
  })

  it('drops anything a detector attached beyond the geometry', () => {
    const detected = [{ ...NAMED[0], row: 1, col: 1 }]
    const out = fromBays(detected, (c: MeshCell[]) => c, same)
    expect(out).toEqual([{ code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 0 }])
  })
})

describe('mergeSelection', () => {
  it('gives the deck what its inline merge gave: the rest, then the merged bay', () => {
    const chosen = CELLS.filter((c) => ['R1C1', 'R1C2'].includes(c.code))
    const merged = mergeCells(chosen)
    const out = mergeSelection(CELLS, ['R1C1', 'R1C2'], same)
    expect(out.next).toEqual([...CELLS.filter((c) => !['R1C1', 'R1C2'].includes(c.code)), merged])
    expect(out.merged).toEqual(merged)
    expect(out.inheritFrom).toEqual({ R1C1: ['R1C1', 'R1C2'] })
    expect(out.survivor).toBe('R1C1')
  })

  it('names the sources in mesh order, whatever order they were selected in', () => {
    const out = mergeSelection(CELLS, ['R2C1', 'R1C1'], same)
    expect(out.inheritFrom).toEqual({ R1C1: ['R1C1', 'R2C1'] })
    expect(out.merged).toMatchObject({ code: 'R1C1', x: 0, y: 0, w: 0.4, h: 1, areaM2: 40 })
  })

  it('hands the caller the merged bay and its sources, and keeps what it returns', () => {
    const out = mergeSelection(ZONES, ['R1C1', 'R1C2'], (m, sources) => ({
      ...m, itemId: sources[0].itemId,
    }))
    expect(out.merged).toMatchObject({ code: 'R1C1', itemId: 'i1', areaM2: 30 })
    expect(out.next).toEqual([ZONES[2], ZONES[3], out.merged])
  })

  it('refuses a selection that is not a rectangle, as mergeCells does', () => {
    expect(() => mergeSelection(CELLS, ['R1C1', 'R1C2', 'R2C1'], same))
      .toThrow('Selection must form a solid rectangle')
  })

  it('refuses a selection of one bay, as mergeCells does', () => {
    expect(() => mergeSelection(CELLS, ['R1C1'], same)).toThrow('Merge needs at least two cells')
  })
})

describe('withDrawnShape', () => {
  const TRIANGLE: [number, number][] = [[0.1, 0.6], [0.4, 0.6], [0.1, 0.9]]

  it('appends the bay drawn point by point, dressed and re-shared as a dragged one', () => {
    const out = withDrawnShape(CELLS.slice(0, 2), TRIANGLE, deckReshare, same)
    expect(out[2]).toMatchObject({ code: 'X1', x: 0.1, y: 0.6, w: 0.3, h: 0.3, poly: TRIANGLE })
    // 0,045 of the drawing beside two bays of 0,2.
    expect(out[2].areaM2).toBeCloseTo((TOTAL * 0.045) / 0.445, 9)
    expect(withDrawnShape(ZONES.slice(0, 2), TRIANGLE, keep, (c) => ({ ...c, itemId: 'i9' }))[2]).toMatchObject({ itemId: 'i9', areaM2: 0 })
  })

  it('refuses what drawnShape refuses', () => {
    expect(() => withDrawnShape(CELLS, TRIANGLE, deckReshare, same)).toThrow('drawn cell overlaps cells that are already there')
  })
})

describe('withDrawn without snapping', () => {
  it('leaves the edges where they were drawn', () => {
    const out = withDrawn(CELLS.slice(0, 2), { x: 0.1, y: 0.51, w: 0.3, h: 0.3 }, keepCells, same, 0)
    expect(out[2].y).toBe(0.51)
  })
})
