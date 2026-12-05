import { describe, expect, it } from 'vitest'
import {
  calcRow, deliveryLateDays, lineLateDays, lineStatus, monthlyStockValue, netUsed, orderedOpen, outsideBudget,
  pendingDelivery, physicalStock, shortage, stockByMaterial, sumFigures, totalValue, valueOf, workshopRows,
  type LineStatus,
} from './calc'
import type { Asset, BudgetLine, Delivery, LineProgress, Material, Movement, ProjectFigures, RequestLine, StockRow } from './types'

const STAMPS = { createdAt: '2026-12-01T00:00:00Z', createdByName: null, updatedAt: '2026-12-01T00:00:00Z', updatedByName: null }

const figures = (o: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId: 'p1', materialId: 'm1', budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0,
  returned: 0, returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...o,
})

const reqLine = (o: Partial<RequestLine> = {}): RequestLine => ({
  ...STAMPS, id: 'l1', requestId: 'r1', materialId: 'm1', seq: 1, qty: 10, qtyOnHand: null, needBy: '2026-12-01',
  purchaseStatus: 'requested', closed: false, closedAt: null, cancelled: false, ycxkNo: null, note: null,
  historical: false, ...o,
})

const progress = (o: Partial<LineProgress> = {}): LineProgress => ({
  lineId: 'l1', delivered: 0, lastDeliveredOn: null, deliveryCount: 0, putAway: 0, places: null, ...o,
})

const asset = (o: Partial<Asset> = {}): Asset => ({
  ...STAMPS, id: 'a1', mgmtCode: 'MQ1', materialId: 'm1', name: 'Máy', fullName: null, model: null, maker: null,
  unit: null, team: null, dept: null, remark: null, status: 'in_stock', warehouseId: 'w1', locationId: null,
  holder: null, projectId: null, deliveryId: null, returnDueOn: null, active: true, ...o,
})

const stock = (o: Partial<StockRow> = {}): StockRow => ({
  materialId: 'm1', warehouseId: 'w1', locationId: null, batchId: null, qty: 1, firstInOn: '2026-11-01', ...o,
})

describe('calcRow (VT-CALC)', () => {
  it('derives the percentages, budget left, project stock and need to buy', () => {
    expect(calcRow(figures({ budget: 20, requested: 15, delivered: 12, undelivered: 3, issued: 10, returned: 2 }))).toEqual({
      budget: 20, requested: 15, pctRequested: 0.75, delivered: 12, undelivered: 3, issued: 10, returned: 2,
      pctUsed: 0.5, budgetLeft: 5, projectStock: 7, needToBuy: 5,
    })
  })

  it('B null → pct null, budgetLeft null, needToBuy uses 0', () => {
    const r = calcRow(figures({ budget: null, requested: 4, issued: 1 }))
    expect(r.pctRequested).toBeNull()
    expect(r.pctUsed).toBeNull()
    expect(r.budgetLeft).toBeNull()
    expect(r.needToBuy).toBe(0)
  })

  it('a zero budget has no percentages, a negative budget left and nothing to buy', () => {
    const r = calcRow(figures({ budget: 0, requested: 4 }))
    expect(r.pctRequested).toBeNull()
    expect(r.budgetLeft).toBe(-4)
    expect(r.needToBuy).toBe(0)
  })

  it('projectStock = R − I + T, may be negative', () => {
    expect(calcRow(figures({ requested: 5, issued: 8, returned: 1 })).projectStock).toBe(-2)
    expect(calcRow(figures({ requested: 0.3, issued: 0.1, returned: 0 })).projectStock).toBe(0.2)
  })
})

describe('sumFigures / workshopRows', () => {
  it('sums every figure, the budget only over lines that have one', () => {
    const s = sumFigures([figures({ budget: 2, requested: 1, issued: 1, returnedGood: 1 }), figures({ projectId: 'p2', budget: null, requested: 2 })])
    expect(s).toMatchObject({ budget: 2, requested: 3, issued: 1, returnedGood: 1 })
    expect(s).not.toHaveProperty('projectId')
  })

  it('has no budget when no row has one', () => {
    expect(sumFigures([figures(), figures()]).budget).toBeNull()
    expect(sumFigures([]).budget).toBeNull()
  })

  it('groups by material for Toàn xưởng', () => {
    const w = workshopRows([figures({ requested: 1 }), figures({ projectId: 'p2', requested: 2 }), figures({ materialId: 'm2', requested: 5 })])
    expect([...w.keys()]).toEqual(['m1', 'm2'])
    expect(w.get('m1')?.requested).toBe(3)
  })
})

describe('physical stock', () => {
  it('sums the stock rows and the active in-stock assets of the material', () => {
    const rows = [stock({ qty: 2.5 }), stock({ warehouseId: 'w2', qty: 1 }), stock({ materialId: 'm2', qty: 9 })]
    const assets = [
      asset(), asset({ id: 'a2', status: 'repair' }), asset({ id: 'a3', active: false }), asset({ id: 'a4', status: 'issued' }),
      asset({ id: 'a5', materialId: null }),
    ]
    expect(physicalStock('m1', rows, assets)).toBe(4.5)
    expect(physicalStock('m3', rows, assets)).toBe(0)
    expect(stockByMaterial(rows, assets)).toEqual(new Map([['m1', 4.5], ['m2', 9]]))
  })
})

describe('value', () => {
  it('valueOf needs a price', () => {
    expect(valueOf(3, 1500)).toBe(4500)
    expect(valueOf(3, null)).toBeNull()
  })

  it('totalValue unpriced: excluded and counted (B38)', () => {
    expect(totalValue([{ qty: 2, unitPrice: 100 }, { qty: 5, unitPrice: null }, { qty: 1, unitPrice: 0 }])).toEqual({ value: 200, unpriced: 1 })
  })
})

describe('outsideBudget (B5/B6)', () => {
  const line = (o: Partial<BudgetLine> = {}): BudgetLine => ({
    ...STAMPS, id: 'b1', projectId: 'p1', materialId: 'm1', qty: 5, note: null, removedAt: null, ...o,
  })

  it('outsideBudget (none/removed/0)', () => {
    expect(outsideBudget(undefined)).toBe(true)
    expect(outsideBudget(line({ removedAt: '2026-12-01T00:00:00Z' }))).toBe(true)
    expect(outsideBudget(line({ qty: 0 }))).toBe(true)
    expect(outsideBudget(line())).toBe(false)
  })
})

describe('shortage / netUsed', () => {
  it('shortage = max(B − D, 0), B null as 0', () => {
    expect(shortage(figures({ budget: 10, delivered: 4 }))).toBe(6)
    expect(shortage(figures({ budget: 10, delivered: 12 }))).toBe(0)
    expect(shortage(figures({ budget: null, delivered: 0 }))).toBe(0)
  })

  it('netUsed = issued − returned to good stock (C9)', () => {
    expect(netUsed(figures({ issued: 5, returnedGood: 2, returnedRepair: 1 }))).toBe(3)
  })
})

describe('orderedOpen / pendingDelivery (B37)', () => {
  it('Đã đặt mua sums open buying/shipping lines; Đang chờ giao sums what open lines still wait for', () => {
    const lines = [
      reqLine({ id: 'a', purchaseStatus: 'buying', qty: 10 }),
      reqLine({ id: 'b', purchaseStatus: 'shipping', qty: 4 }),
      reqLine({ id: 'c', purchaseStatus: 'requested', qty: 7 }),
      reqLine({ id: 'd', purchaseStatus: 'buying', qty: 3, closed: true }),
      reqLine({ id: 'e', purchaseStatus: 'buying', qty: 3, cancelled: true }),
      reqLine({ id: 'f', materialId: 'm2', purchaseStatus: 'shipping', qty: 2 }),
    ]
    const p = new Map([['a', progress({ lineId: 'a', delivered: 6 })], ['b', progress({ lineId: 'b', delivered: 5 })]])
    expect(orderedOpen(lines, p)).toEqual(new Map([['m1', 14], ['m2', 2]]))
    expect(pendingDelivery(lines, p)).toEqual(new Map([['m1', 11], ['m2', 2]]))
  })
})

describe('lineStatus', () => {
  const cases: Array<[string, Partial<RequestLine>, Partial<LineProgress> | undefined, LineStatus]> = [
    ['cancelled wins over everything', { cancelled: true, closed: true }, { delivered: 10, putAway: 10 }, 'Huỷ'],
    ['closed short', { closed: true }, { delivered: 4, putAway: 4 }, 'Giao thiếu (đóng)'],
    ['closed in full falls through', { closed: true }, { delivered: 10, putAway: 10 }, 'Đã nhập kho'],
    ['put away in full', {}, { delivered: 10, putAway: 10 }, 'Đã nhập kho'],
    ['put away in part', {}, { delivered: 10, putAway: 3 }, 'Đã nhập kho một phần'],
    ['received in full', {}, { delivered: 10 }, 'Đã nhận đủ'],
    ['received in part', { purchaseStatus: 'shipping' }, { delivered: 1 }, 'Nhận một phần'],
    ['shipping', { purchaseStatus: 'shipping' }, undefined, 'Đang giao'],
    ['buying', { purchaseStatus: 'buying' }, { delivered: 0 }, 'Đang mua'],
    ['requested', {}, undefined, 'Đã đề xuất'],
  ]

  it.each(cases)('lineStatus precedence table: %s', (_name, l, p, expected) => {
    expect(lineStatus(reqLine(l), p === undefined ? undefined : progress(p))).toBe(expected)
  })
})

describe('lateness', () => {
  const TODAY = '2026-12-05'

  it('lineLateDays: open, not cancelled, not fully delivered, after need-by', () => {
    expect(lineLateDays(reqLine({ needBy: '2026-12-01' }), undefined, TODAY)).toBe(4)
    expect(lineLateDays(reqLine({ needBy: TODAY }), undefined, TODAY)).toBeNull()
    expect(lineLateDays(reqLine(), progress({ delivered: 10 }), TODAY)).toBeNull()
    expect(lineLateDays(reqLine(), progress({ delivered: 9 }), TODAY)).toBe(4)
    expect(lineLateDays(reqLine({ closed: true }), undefined, TODAY)).toBeNull()
    expect(lineLateDays(reqLine({ cancelled: true }), undefined, TODAY)).toBeNull()
    expect(lineLateDays(reqLine({ needBy: null }), undefined, TODAY)).toBeNull()
  })

  it('deliveryLateDays: delivered after need-by', () => {
    const d = (deliveredOn: string): Delivery => ({
      ...STAMPS, id: 'd1', lineId: 'l1', deliveredOn, qty: 1, warehouseId: 'w1', note: null, historical: false,
      cancelled: false, replacedBy: null,
    })
    expect(deliveryLateDays(d('2026-12-03'), reqLine())).toBe(2)
    expect(deliveryLateDays(d('2026-12-01'), reqLine())).toBeNull()
    expect(deliveryLateDays(d('2026-11-20'), reqLine())).toBeNull()
    expect(deliveryLateDays(d('2026-12-03'), reqLine({ needBy: null }))).toBeNull()
  })
})

describe('monthlyStockValue', () => {
  const mv = (o: Partial<Movement>): Movement => ({
    ...STAMPS, id: 'x', kind: 'putaway', materialId: 'm1', warehouseId: 'w1', locationId: null, batchId: null, qty: 1,
    occurredOn: '2026-10-15', projectId: null, deliveryId: null, issueLineId: null, pairId: null, reason: null,
    cancelled: false, ...o,
  })
  const mat = (id: string, unitPrice: number | null): Material => ({
    ...STAMPS, id, code: id, name: id, grp: 'VTTH', unit: 'cái', spec: null, imagePath: null, unitPrice,
    warnThreshold: null, batchTracked: false, active: true, inUse: true, openingQty: 0,
  })

  it('monthlyStockValue ignores cancelled; values the stock held at each month end', () => {
    const movements = [
      mv({ qty: 10, occurredOn: '2026-09-30' }),
      mv({ kind: 'issue', qty: -4, occurredOn: '2026-10-31' }),
      mv({ qty: 100, occurredOn: '2026-10-02', cancelled: true }),
      mv({ materialId: 'm2', qty: 5, occurredOn: '2026-11-01' }),
      mv({ materialId: 'm3', qty: 5, occurredOn: '2026-09-01' }),
      mv({ qty: 1, occurredOn: '2026-12-01' }),
    ]
    expect(monthlyStockValue(movements, [mat('m1', 1000), mat('m2', 10), mat('m3', null)], ['2026-09', '2026-10', '2026-11'])).toEqual([
      { month: '2026-09', value: 10000 },
      { month: '2026-10', value: 6000 },
      { month: '2026-11', value: 6050 },
    ])
  })
})
