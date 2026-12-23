import { describe, expect, it } from 'vitest'
import type { DeckLayout, WorkLayout } from '../../../domain/types'
import {
  deckRowQuantity, layoutQtyOf, previewAddWeights, previewDeleteWeights, type LayoutCellSums,
} from './weightPreview'

const layout = (id: string, seq: number, over: Partial<DeckLayout> = {}): DeckLayout => ({
  id, deckId: 'd1', seq, name: `Bản vẽ ${seq}`,
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalQty: 100, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  ...over,
})
const weight = (workId: string, layoutId: string, w: number): WorkLayout => ({ workId, deckId: 'd1', layoutId, weight: w })
const NO_CELLS: LayoutCellSums = new Map()
const WORKS = [{ id: 'w1', name: 'Sơn' }, { id: 'w2', name: 'Tháo giáo' }]

describe('layoutQtyOf (R8-RUL-2 default-share quantity)', () => {
  it('is the admin total for an admin layout', () => {
    expect(layoutQtyOf(layout('L1', 1, { totalQty: 250 }), NO_CELLS)).toBe(250)
  })

  it('is the ceiling for a GS layout with no bays yet, then the sum of its bays', () => {
    const gs = layout('L1', 1, { gsEdit: true, gsCeilingQty: 400, totalQty: 0 })
    expect(layoutQtyOf(gs, NO_CELLS)).toBe(400)
    expect(layoutQtyOf(gs, new Map([['L1', { qty: 120, count: 3 }]]))).toBe(120)
  })
})

describe('a GS layout that shares by area (R9B-SHAPE)', () => {
  it('weighs its ceiling, whatever its bays add up to', () => {
    const split = layout('L1', 1, { gsEdit: true, gsAreaSplit: true, gsCeilingQty: 400, totalQty: 0 })
    const sums: LayoutCellSums = new Map([['L1', { qty: 120, count: 3 }]])
    expect(layoutQtyOf(split, sums)).toBe(400)
    expect(deckRowQuantity({ totalAreaM2: 1, layouts: [split] }, sums)).toBe(400)
    // No bays needed to say so.
    expect(deckRowQuantity({ totalAreaM2: 1, layouts: [split] })).toBe(400)
  })
})

describe('previewAddWeights (contract §3.5 worked example)', () => {
  it('gives a second equal layout half, and keeps every other work apart', () => {
    const preview = previewAddWeights({
      layouts: [layout('L1', 1)],
      weights: [weight('w1', 'L1', 1), weight('w2', 'L1', 1)],
      works: WORKS,
      cellSums: NO_CELLS,
      newLayout: { name: 'Mặt dưới', qty: 100 },
    })
    expect(preview).toEqual([
      { workId: 'w1', workName: 'Sơn', rows: [
        { layoutId: 'L1', name: 'Bản vẽ 1', from: 1, to: 0.5 },
        { layoutId: null, name: 'Mặt dưới', from: null, to: 0.5 },
      ] },
      { workId: 'w2', workName: 'Tháo giáo', rows: [
        { layoutId: 'L1', name: 'Bản vẽ 1', from: 1, to: 0.5 },
        { layoutId: null, name: 'Mặt dưới', from: null, to: 0.5 },
      ] },
    ])
  })

  it('rounds a third equal layout to Σ = 100 % exactly, residue on the lowest seq', () => {
    const [w1] = previewAddWeights({
      layouts: [layout('L1', 1), layout('L2', 2)],
      weights: [weight('w1', 'L1', 0.5), weight('w1', 'L2', 0.5)],
      works: WORKS,
      cellSums: NO_CELLS,
      newLayout: { name: 'Bản vẽ 3', qty: 100 },
    })
    expect(w1.rows.map((r) => r.to)).toEqual([0.3333333333, 0.3333333334, 0.3333333333])
  })

  it('gives a layout with no quantity weight 0 and leaves the others as they are', () => {
    const [w1] = previewAddWeights({
      layouts: [layout('L1', 1)],
      weights: [weight('w1', 'L1', 1)],
      works: WORKS,
      cellSums: NO_CELLS,
      newLayout: { name: 'Trống', qty: 0 },
    })
    expect(w1.rows.map((r) => r.to)).toEqual([1, 0])
  })

  it('lists no work for a deck in no work', () => {
    expect(previewAddWeights({
      layouts: [layout('L1', 1)], weights: [], works: [], cellSums: NO_CELLS, newLayout: { name: 'X', qty: 5 },
    })).toEqual([])
  })
})

describe('previewDeleteWeights', () => {
  it('rescales the remaining weights to 100 % (worked example: delete L2)', () => {
    const [w1] = previewDeleteWeights({
      layouts: [layout('L1', 1), layout('L2', 2), layout('L3', 3)],
      weights: [weight('w1', 'L1', 0.3333333333), weight('w1', 'L2', 0.3333333334), weight('w1', 'L3', 0.3333333333)],
      works: WORKS,
      cellSums: NO_CELLS,
      layoutId: 'L2',
    })
    expect(w1.rows).toEqual([
      { layoutId: 'L1', name: 'Bản vẽ 1', from: 0.3333333333, to: 0.5 },
      { layoutId: 'L3', name: 'Bản vẽ 3', from: 0.3333333333, to: 0.5 },
    ])
  })

  it('falls back to quantity shares when the remaining layouts held nothing', () => {
    const [w1] = previewDeleteWeights({
      layouts: [layout('L1', 1, { totalQty: 300 }), layout('L2', 2), layout('L3', 3, { totalQty: 100 })],
      weights: [weight('w1', 'L1', 0), weight('w1', 'L2', 1), weight('w1', 'L3', 0)],
      works: WORKS,
      cellSums: NO_CELLS,
      layoutId: 'L2',
    })
    expect(w1.rows.map((r) => r.to)).toEqual([0.75, 0.25])
  })
})

describe('deckRowQuantity (deck total = Σ layouts)', () => {
  it('adds the admin totals of the layouts', () => {
    expect(deckRowQuantity({ totalAreaM2: 1, layouts: [layout('L1', 1, { totalQty: 1000 }), layout('L2', 2, { totalQty: 234.5 })] }))
      .toBe(1234.5)
  })

  it('takes the sum of the bays for a GS layout', () => {
    const layouts = [layout('L1', 1, { totalQty: 1000 }), layout('L2', 2, { gsEdit: true, gsCeilingQty: 900, totalQty: 0 })]
    expect(deckRowQuantity({ totalAreaM2: 1, layouts }, new Map([['L2', { qty: 80.25, count: 2 }]]))).toBe(1080.25)
  })

  it('keeps the stored total when a GS layout\'s bays are not known, or no layout is', () => {
    const layouts = [layout('L1', 1, { totalQty: 1000 }), layout('L2', 2, { gsEdit: true, gsCeilingQty: 900 })]
    expect(deckRowQuantity({ totalAreaM2: 1080.25, layouts })).toBe(1080.25)
    expect(deckRowQuantity({ totalAreaM2: 5258.5 })).toBe(5258.5)
  })
})
