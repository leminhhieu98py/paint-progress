import { describe, expect, it } from 'vitest'
import {
  LAYOUT_MSG, cellsOfLayout, defaultLayoutQty, defaultLayoutWeights, fillMsg, layoutCodeLabel, layoutDenominator,
  layoutWeightMap, rescaleWeightsOnAdd, rescaleWeightsOnDelete, splitLayoutQuantities, weightsSumOk,
  type LayoutWeight,
} from './layouts'
import type { Cell, Deck, DeckLayout } from './types'

const layout = (over: Partial<DeckLayout> = {}): DeckLayout => ({
  id: 'L1', deckId: 'd1', seq: 1, name: 'Bản vẽ 1',
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalQty: 100, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, ...over,
})

const cell = (id: string, areaM2: number, over: Partial<Cell> = {}): Cell => ({
  id, code: id, x: 0, y: 0, w: 0.1, h: 0.1, areaM2, stageId: null, ...over,
})

const byId = (ws: LayoutWeight[]) => Object.fromEntries(ws.map((w) => [w.layoutId, w.weight]))
const sum = (ws: LayoutWeight[]) => ws.reduce((s, w) => s + BigInt(Math.round(w.weight * 1e10)), 0n)

describe('layoutDenominator (contract §2.3 D_L, CR5-4)', () => {
  it('is the admin total for a layout the admin quantifies, whatever its cells add up to', () => {
    expect(layoutDenominator(layout({ totalQty: 1000 }), [cell('a', 10), cell('b', 20)])).toBe(1000)
  })

  it('is the sum of the cells for a layout the GS draws (R8-SAN-5)', () => {
    const gs = layout({ gsEdit: true, gsCeilingQty: 5000, totalQty: 0 })
    expect(layoutDenominator(gs, [cell('a', 10, { layoutId: 'L1' }), cell('b', 20.5, { layoutId: 'L1' })])).toBe(30.5)
  })

  it('is the ceiling for a GS layout that shares by area, with cells or without (R9B-SHAPE, 0066 layout_denominator)', () => {
    const split = layout({ gsEdit: true, gsAreaSplit: true, gsCeilingQty: 5000, totalQty: 0 })
    expect(layoutDenominator(split, [])).toBe(5000)
    expect(layoutDenominator(split, [cell('a', 10, { layoutId: 'L1' })])).toBe(5000)
    // The flag means nothing on a layout the admin draws.
    expect(layoutDenominator({ ...split, gsEdit: false, totalQty: 70 }, [])).toBe(70)
  })

  it('leaves out cells that name another layout', () => {
    const gs = layout({ gsEdit: true, gsCeilingQty: 5000 })
    expect(layoutDenominator(gs, [cell('a', 10, { layoutId: 'L1' }), cell('b', 99, { layoutId: 'L2' })])).toBe(10)
  })
})

describe('defaultLayoutQty (R8-RUL-2)', () => {
  it('is D_L, and the ceiling for a GS layout with no cells yet', () => {
    expect(defaultLayoutQty(layout({ totalQty: 70 }), [])).toBe(70)
    expect(defaultLayoutQty(layout({ gsEdit: true, gsCeilingQty: 400 }), [])).toBe(400)
    expect(defaultLayoutQty(layout({ gsEdit: true, gsCeilingQty: 400 }), [cell('a', 25)])).toBe(25)
  })
})

describe('cellsOfLayout — the single-layout rule', () => {
  const deck = (layouts: DeckLayout[] | undefined, cells: Cell[]): Deck => ({
    id: 'd1', code: 'MD', name: 'Main', totalAreaM2: 100, cells, layouts,
  })

  it('gives the only layout every cell, even one without a layoutId', () => {
    const cells = [cell('a', 1), cell('b', 2, { layoutId: 'L1' }), cell('c', 3, { layoutId: 'Lx' })]
    expect(cellsOfLayout(deck([layout()], cells), 'L1').map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })

  it('splits a multi-layout deck by layoutId', () => {
    const cells = [cell('a', 1, { layoutId: 'L1' }), cell('b', 2, { layoutId: 'L2' }), cell('c', 3)]
    const d = deck([layout(), layout({ id: 'L2', seq: 2, name: 'Bản vẽ 2' })], cells)
    expect(cellsOfLayout(d, 'L1').map((c) => c.id)).toEqual(['a'])
    expect(cellsOfLayout(d, 'L2').map((c) => c.id)).toEqual(['b'])
  })
})

describe('layoutCodeLabel (R8-SAN-7)', () => {
  it('prefixes the layout name only when the deck has several layouts', () => {
    expect(layoutCodeLabel('Mặt trên', 'R1C1', true)).toBe('Mặt trên · R1C1')
    expect(layoutCodeLabel('Mặt trên', 'R1C1', false)).toBe('R1C1')
  })
})

describe('splitLayoutQuantities (contract §4.5)', () => {
  const c = (code: string, w: number, h: number, qtyManual = false, areaM2 = 0) => ({ code, w, h, qtyManual, areaM2 })

  it('splits evenly with the residue on the first of the tied largest shares: 33,334 / 33,333 / 33,333', () => {
    const { cells, error } = splitLayoutQuantities('even', 100, [c('A', 0.1, 0.1), c('B', 0.5, 0.5), c('C', 0.2, 0.2)])
    expect(error).toBeNull()
    expect(cells.map((x) => x.areaM2)).toEqual([33.334, 33.333, 33.333])
  })

  it('splits by drawn area what the manual cells leave: total 100, A 0,2, B 0,1, C manual 10 → 60 / 30 / 10', () => {
    const { cells, error } = splitLayoutQuantities('area', 100, [
      c('A', 0.4, 0.5), c('B', 0.2, 0.5), c('C', 0.3, 0.3, true, 10),
    ])
    expect(error).toBeNull()
    expect(cells.map((x) => [x.code, x.areaM2])).toEqual([['A', 60], ['B', 30], ['C', 10]])
  })

  it('splits by the area of the shape, not of its box (R9B-SHAPE)', () => {
    const l = { ...c('L', 0.4, 0.4), poly: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.3], [0.3, 0.3], [0.3, 0.5], [0.1, 0.5]] as [number, number][] }
    // 0,12 of the drawing against 0,04.
    expect(splitLayoutQuantities('area', 100, [l, c('B', 0.2, 0.2)]).cells.map((x) => x.areaM2)).toEqual([75, 25])
  })

  it('keeps every other field of the cells it is given', () => {
    const { cells } = splitLayoutQuantities('even', 10, [{ ...c('A', 0.1, 0.1), id: 'x1', extra: true }])
    expect(cells[0]).toMatchObject({ id: 'x1', extra: true, code: 'A', areaM2: 10 })
  })

  it('puts the area residue on the largest share', () => {
    // 100 over w·h 1:1:1:... in thirds -> 33,333 x3 = 99,999 -> +0,001 on the largest, first when tied.
    const { cells } = splitLayoutQuantities('area', 100, [c('A', 0.1, 0.1), c('B', 0.2, 0.1), c('C', 0.1, 0.1)])
    // B holds half: 50; A and C a quarter each: 25.
    expect(cells.map((x) => x.areaM2)).toEqual([25, 50, 25])
    const thirds = splitLayoutQuantities('area', 100, [c('A', 0.1, 0.1), c('B', 0.1, 0.1), c('C', 0.1, 0.1)]).cells
    expect(thirds.map((x) => x.areaM2)).toEqual([33.334, 33.333, 33.333])
  })

  it('keeps every value in manual mode', () => {
    const { cells, error } = splitLayoutQuantities('manual', 5, [c('A', 0.1, 0.1, false, 7), c('B', 0.1, 0.1, true, 9)])
    expect(error).toBeNull()
    expect(cells.map((x) => x.areaM2)).toEqual([7, 9])
  })

  it('refuses manual cells that add up to more than the total, with the server text', () => {
    const { cells, error } = splitLayoutQuantities('area', 100, [c('A', 0.1, 0.1), c('B', 0.1, 0.1, true, 1234.5)])
    expect(error).toBe('Tổng khối lượng nhập tay (1.234,5) vượt tổng khối lượng bản vẽ (100)')
    expect(cells.map((x) => x.areaM2)).toEqual([0, 1234.5])
  })

  it('puts the residue of a tie on the lowest code, wherever it stands in the list', () => {
    const { cells } = splitLayoutQuantities('area', 100, [c('X2', 0.1, 0.1), c('R1C2', 0.1, 0.1), c('R1C10', 0.1, 0.1)])
    // Byte order, as collate "C": R1C10 before R1C2.
    expect(cells.map((x) => [x.code, x.areaM2])).toEqual([['X2', 33.333], ['R1C2', 33.333], ['R1C10', 33.334]])
    const even = splitLayoutQuantities('even', 100, [c('b', 0.1, 0.1), c('a', 0.2, 0.1), c('B', 0.3, 0.1)]).cells
    expect(even.map((x) => x.areaM2)).toEqual([33.333, 33.333, 33.334])
  })

  /** What 0066 `layout_area_shares` gives for the same input, worked by hand. */
  it('gives the digits of layout_area_shares: exact halves up, on the coordinates as they are stored', () => {
    // 0,001 over two halves: 0,0005 rounds up for both, the residue −0,001 lands on the first.
    expect(splitLayoutQuantities('area', 0.001, [c('A', 0.1, 0.1), c('B', 0.1, 0.1)]).cells.map((x) => x.areaM2)).toEqual([0, 0.001])
    // Widths a drag leaves at 0,30000000000000004 and 0,29999999999999993 are both stored as 0,3: a tie.
    const tied = [c('A', 0.29999999999999993, 0.1), c('B', 0.30000000000000004, 0.1), c('C', 0.3, 0.1)]
    expect(splitLayoutQuantities('area', 100, tied).cells.map((x) => x.areaM2)).toEqual([33.334, 33.333, 33.333])
  })

  it('rounds down when rounding up would leave the largest share below zero, as the server does', () => {
    // 0,002 over four: 0,0005 each rounds up to 0,004 in all; the first would be 0,001 − 0,002 < 0.
    const four = ['A', 'B', 'C', 'D'].map((code) => c(code, 0.1, 0.1))
    for (const mode of ['area', 'even'] as const) {
      expect(splitLayoutQuantities(mode, 0.002, four).cells.map((x) => x.areaM2)).toEqual([0.002, 0, 0, 0])
    }
  })

  it('gives nothing to split when every cell is manual', () => {
    const { cells, error } = splitLayoutQuantities('even', 100, [c('A', 0.1, 0.1, true, 40)])
    expect(error).toBeNull()
    expect(cells.map((x) => x.areaM2)).toEqual([40])
  })
})

describe('layout weights (R8-RUL-4, contract §3.5) — Review Focus 5', () => {
  it('reproduces the worked example: add L2, add L3 at 1/3, delete L2', () => {
    let ws: LayoutWeight[] = [{ layoutId: 'L1', seq: 1, weight: 1 }]
    ws = rescaleWeightsOnAdd(ws, { layoutId: 'L2', seq: 2 }, 0.5)
    expect(byId(ws)).toEqual({ L1: 0.5, L2: 0.5 })
    ws = rescaleWeightsOnAdd(ws, { layoutId: 'L3', seq: 3 }, 1 / 3)
    expect(byId(ws)).toEqual({ L1: 0.3333333333, L2: 0.3333333334, L3: 0.3333333333 })
    expect(sum(ws)).toBe(10_000_000_000n)
    expect(weightsSumOk(ws)).toBe(true)

    const q = [{ layoutId: 'L1', seq: 1, qty: 10 }, { layoutId: 'L3', seq: 3, qty: 10 }]
    ws = rescaleWeightsOnDelete(ws, 'L2', q)
    expect(byId(ws)).toEqual({ L1: 0.5, L3: 0.5 })
    expect(sum(ws)).toBe(10_000_000_000n)
  })

  it('leaves the others unchanged and gives the new layout 0 when its share is 0', () => {
    const ws = rescaleWeightsOnAdd([{ layoutId: 'L1', seq: 1, weight: 0.6 }, { layoutId: 'L2', seq: 2, weight: 0.4 }],
      { layoutId: 'L3', seq: 3 }, 0)
    expect(byId(ws)).toEqual({ L1: 0.6, L2: 0.4, L3: 0 })
  })

  it('falls back to the quantity shares when the remaining weights are all 0', () => {
    const ws = rescaleWeightsOnDelete(
      [{ layoutId: 'L1', seq: 1, weight: 0 }, { layoutId: 'L2', seq: 2, weight: 1 }, { layoutId: 'L3', seq: 3, weight: 0 }],
      'L2',
      [{ layoutId: 'L1', seq: 1, qty: 300 }, { layoutId: 'L3', seq: 3, qty: 100 }],
    )
    expect(byId(ws)).toEqual({ L1: 0.75, L3: 0.25 })
  })

  it('falls back to equal shares when every remaining quantity is 0', () => {
    const ws = rescaleWeightsOnDelete(
      [{ layoutId: 'L1', seq: 1, weight: 0 }, { layoutId: 'L2', seq: 2, weight: 1 }, { layoutId: 'L3', seq: 3, weight: 0 },
        { layoutId: 'L4', seq: 4, weight: 0 }],
      'L2',
      [{ layoutId: 'L1', seq: 1, qty: 0 }, { layoutId: 'L3', seq: 3, qty: 0 }, { layoutId: 'L4', seq: 4, qty: 0 }],
    )
    expect(byId(ws)).toEqual({ L1: 0.3333333334, L3: 0.3333333333, L4: 0.3333333333 })
    expect(sum(ws)).toBe(10_000_000_000n)
  })

  it('seeds default shares from the quantities, the residue on the largest (ties: lowest seq)', () => {
    const ws = defaultLayoutWeights([
      { layoutId: 'L2', seq: 2, qty: 1 }, { layoutId: 'L1', seq: 1, qty: 1 }, { layoutId: 'L3', seq: 3, qty: 1 },
    ])
    expect(byId(ws)).toEqual({ L1: 0.3333333334, L2: 0.3333333333, L3: 0.3333333333 })
    expect(byId(defaultLayoutWeights([{ layoutId: 'L1', seq: 1, qty: 600 }, { layoutId: 'L2', seq: 2, qty: 400 }])))
      .toEqual({ L1: 0.6, L2: 0.4 })
    expect(byId(defaultLayoutWeights([{ layoutId: 'L1', seq: 1, qty: 0 }, { layoutId: 'L2', seq: 2, qty: 0 }])))
      .toEqual({ L1: 0.5, L2: 0.5 })
    expect(defaultLayoutWeights([])).toEqual([])
  })

  it('accepts a sum within 1e-5 of 1, as the server does', () => {
    expect(weightsSumOk([{ weight: 0.333333 }, { weight: 0.333333 }, { weight: 0.333334 }])).toBe(true)
    expect(weightsSumOk(new Map([['a', 0.5], ['b', 0.49999]]))).toBe(true)
    expect(weightsSumOk([{ weight: 0.5 }, { weight: 0.4 }])).toBe(false)
  })

  it('maps one (work, deck)\'s weight rows by layout', () => {
    const rows = [
      { workId: 'w1', deckId: 'd1', layoutId: 'L1', weight: 0.6 },
      { workId: 'w1', deckId: 'd1', layoutId: 'L2', weight: 0.4 },
      { workId: 'w2', deckId: 'd1', layoutId: 'L1', weight: 1 },
    ]
    expect([...(layoutWeightMap(rows, 'w1', 'd1') ?? [])]).toEqual([['L1', 0.6], ['L2', 0.4]])
    expect(layoutWeightMap(rows, 'w9', 'd1')).toBeUndefined()
  })
})

describe('LAYOUT_MSG', () => {
  it('fills each %s in order', () => {
    expect(fillMsg(LAYOUT_MSG.overCeiling, '1.200', '1.000'))
      .toBe('Tổng khối lượng các ô (1.200) vượt khối lượng trần (1.000)')
    expect(fillMsg(LAYOUT_MSG.nameDuplicate, 'Mặt dưới')).toBe('Bản vẽ «Mặt dưới» đã có trong sàn')
  })
})
