import { describe, expect, it } from 'vitest'
import { fefoCandidates, fefoDefault, isExpired, type FefoCandidate } from './fefo'
import type { Batch, StockRow } from './types'

const TODAY = '2026-12-05'

const cand = (o: Partial<FefoCandidate>): FefoCandidate => ({
  warehouseId: 'w1', locationId: null, batchId: 'b1', qty: 1, expiryDate: '2027-01-01', firstInOn: '2026-10-01', ...o,
})

describe('fefoCandidates', () => {
  it('keeps the rows of the material with stock, carrying the batch expiry', () => {
    const stock: StockRow[] = [
      { materialId: 'm1', warehouseId: 'w1', locationId: 'l1', batchId: 'b1', qty: 3, firstInOn: '2026-10-01' },
      { materialId: 'm1', warehouseId: 'w2', locationId: null, batchId: 'b2', qty: -1, firstInOn: null },
      { materialId: 'm2', warehouseId: 'w1', locationId: null, batchId: null, qty: 5, firstInOn: null },
      { materialId: 'm1', warehouseId: 'w1', locationId: null, batchId: null, qty: 2, firstInOn: '2026-09-01' },
    ]
    const batches = new Map<string, Batch>([['b1', { id: 'b1', materialId: 'm1', batchNo: 'L1', mfgDate: null, expiryDate: '2027-02-01' }]])
    expect(fefoCandidates('m1', stock, batches)).toEqual([
      { warehouseId: 'w1', locationId: 'l1', batchId: 'b1', qty: 3, expiryDate: '2027-02-01', firstInOn: '2026-10-01' },
      { warehouseId: 'w1', locationId: null, batchId: null, qty: 2, expiryDate: null, firstInOn: '2026-09-01' },
    ])
  })
})

describe('isExpired', () => {
  it('is before today only', () => {
    expect(isExpired('2026-12-04', TODAY)).toBe(true)
    expect(isExpired(TODAY, TODAY)).toBe(false)
    expect(isExpired(null, TODAY)).toBe(false)
  })
})

describe('fefoDefault (BAT-2, C21, B35)', () => {
  it('earliest expiry workshop-wide', () => {
    const c = [cand({ batchId: 'b1', expiryDate: '2027-03-01' }), cand({ warehouseId: 'w2', batchId: 'b2', expiryDate: '2027-01-01' })]
    expect(fefoDefault(c, TODAY)).toEqual({ pick: c[1], earlierElsewhere: null })
  })

  it('tie → earliest firstInOn, an unknown first-in last', () => {
    const c = [
      cand({ batchId: 'b1', firstInOn: null }),
      cand({ batchId: 'b2', firstInOn: '2026-11-01' }),
      cand({ batchId: 'b3', firstInOn: '2026-10-01' }),
    ]
    expect(fefoDefault(c, TODAY).pick?.batchId).toBe('b3')
    expect(fefoDefault([c[0], c[1]], TODAY).pick?.batchId).toBe('b2')
  })

  it('breaks a full tie by warehouse, location, batch', () => {
    const c = [cand({ warehouseId: 'w2', batchId: 'b1' }), cand({ warehouseId: 'w1', locationId: 'l2', batchId: 'b1' }), cand({ warehouseId: 'w1', locationId: 'l1', batchId: 'b2' })]
    expect(fefoDefault(c, TODAY).pick).toBe(c[2])
  })

  it('expired never default', () => {
    const c = [cand({ batchId: 'old', expiryDate: '2026-12-04' }), cand({ batchId: 'ok', expiryDate: '2027-06-01' })]
    expect(fefoDefault(c, TODAY).pick?.batchId).toBe('ok')
    expect(fefoDefault([c[0]], TODAY)).toEqual({ pick: null, earlierElsewhere: null })
  })

  it('chosen warehouse + earlierElsewhere', () => {
    const c = [
      cand({ warehouseId: 'w1', batchId: 'b1', expiryDate: '2027-03-01' }),
      cand({ warehouseId: 'w2', batchId: 'b2', expiryDate: '2027-01-01' }),
    ]
    expect(fefoDefault(c, TODAY, 'w1')).toEqual({ pick: c[0], earlierElsewhere: c[1] })
    expect(fefoDefault(c, TODAY, 'w2')).toEqual({ pick: c[1], earlierElsewhere: null })
    expect(fefoDefault(c, TODAY, 'w3')).toEqual({ pick: null, earlierElsewhere: c[1] })
  })

  it('no earlierElsewhere for the same expiry in another warehouse', () => {
    const c = [cand({ warehouseId: 'w2', batchId: 'b2', firstInOn: '2026-01-01' }), cand({ warehouseId: 'w1', batchId: 'b1' })]
    expect(fefoDefault(c, TODAY, 'w1')).toEqual({ pick: c[1], earlierElsewhere: null })
  })

  it('non-batch single row default / two rows null', () => {
    const one = [cand({ batchId: null, expiryDate: null })]
    expect(fefoDefault(one, TODAY)).toEqual({ pick: one[0], earlierElsewhere: null })
    const two = [cand({ batchId: null, expiryDate: null }), cand({ batchId: null, expiryDate: null, locationId: 'l2' })]
    expect(fefoDefault(two, TODAY)).toEqual({ pick: null, earlierElsewhere: null })
  })

  it('non-batch: the single row of the chosen warehouse', () => {
    const c = [cand({ batchId: null, expiryDate: null }), cand({ batchId: null, expiryDate: null, warehouseId: 'w2' })]
    expect(fefoDefault(c, TODAY, 'w2')).toEqual({ pick: c[1], earlierElsewhere: null })
    expect(fefoDefault([], TODAY)).toEqual({ pick: null, earlierElsewhere: null })
  })
})
