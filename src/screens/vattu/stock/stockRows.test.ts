import { describe, expect, it } from 'vitest'
import { vtDayCell } from '../../../lib/vattu/export'
import type { LineProgress, RequestLine } from '../../../domain/vattu/types'
import {
  DEFAULT_STOCK_FILTERS, buildCountRows, buildProjectStockRows,
  buildStockRows, filterCountRows, filterProjectStockRows, filterStockRows, countExportColumns, stockDetailExportColumns, stockDetailLines, stockFacts, stockFilterCount,
  type StockInput,
} from './stockRows'
import { asset, batch, figures, location, material, project, stockRow, warehouse } from './stockFixtures'

const STAMP = { createdAt: '', createdByName: null, updatedAt: '', updatedByName: null }
const line = (id: string, materialId: string, qty: number, extra: Partial<RequestLine> = {}): RequestLine => ({
  ...STAMP, id, requestId: 'r1', materialId, seq: 1, qty, qtyOnHand: null, needBy: null, purchaseStatus: 'requested',
  closed: false, closedAt: null, cancelled: false, ycxkNo: null, note: null, historical: false, ...extra,
})
const progress = (lineId: string, delivered: number): LineProgress =>
  ({ lineId, delivered, lastDeliveredOn: null, deliveryCount: 1, putAway: 0, places: null })

const PAINT = material('SON01', 'Lít', 'VTTH_SON', { unitPrice: 100000, warnThreshold: 20 })
const BOLT = material('VT01', 'Cái', 'VTTH', { warnThreshold: 2 })
const DRILL = material('KHOAN', 'Cái', 'CCDC', { unitPrice: 2000000 })
const OLD = material('VT09', 'Cái', 'VTTH', { active: false })
const IDLE = material('VT10', 'Cái', 'VTTH', { active: false })

function input(extra: Partial<StockInput> = {}): StockInput {
  return {
    today: '2026-12-05',
    batchWarnDays: 30,
    materials: [PAINT, BOLT, DRILL, OLD, IDLE],
    projects: [project('LDV'), project('FM1', { active: false })],
    warehouses: [warehouse('Kho A', { sort: 1 }), warehouse('Kho B', { sort: 2 })],
    locations: [location('Kho A', 'Kệ 1'), location('Kho A', 'Kệ 2', { sort: 2 })],
    batches: [
      batch('b-old', 'm:SON01', 'L-01', '2026-12-01', '2026-01-01'),
      batch('b-soon', 'm:SON01', 'L-02', '2026-12-20'),
      batch('b-late', 'm:SON01', 'L-03', '2027-06-01'),
    ],
    stock: [
      stockRow('m:SON01', 'w:Kho A', 4, { locationId: 'l:Kệ 1', batchId: 'b-soon' }),
      stockRow('m:SON01', 'w:Kho A', 2, { locationId: 'l:Kệ 1', batchId: 'b-old' }),
      stockRow('m:SON01', 'w:Kho B', 10, { batchId: 'b-late' }),
      stockRow('m:VT01', 'w:Kho B', 1.5),
      stockRow('m:VT09', 'w:Kho A', 3, { locationId: 'l:Kệ 2' }),
    ],
    assets: [
      asset('K1', 'm:KHOAN', 'in_stock', { locationId: 'l:Kệ 1' }),
      asset('K2', 'm:KHOAN', 'repair'),
      asset('K3', 'm:KHOAN', 'issued'),
      asset('K4', 'm:KHOAN', 'disposed'),
      asset('K5', 'm:KHOAN', 'in_stock', { active: false }),
      asset('X1', null, 'in_stock', { warehouseId: 'w:Kho B' }),
      asset('X2', null, 'repair', { warehouseId: 'w:Kho B' }),
    ],
    lines: [
      line('l1', 'm:VT01', 10, { purchaseStatus: 'buying' }),
      line('l2', 'm:VT01', 5),
      line('l3', 'm:VT01', 7, { purchaseStatus: 'shipping', closed: true }),
    ],
    progress: [progress('l1', 4)],
    figures: [
      figures('p:LDV', 'm:VT01', { budget: 20, delivered: 4, issued: 3 }),
      figures('p:FM1', 'm:VT01', { budget: 9, delivered: 0, issued: 2 }),
    ],
    ...extra,
  }
}

const byCode = (rows: ReturnType<typeof buildStockRows>) => new Map(rows.map((r) => [r.material?.code ?? '', r]))

describe('buildStockRows (STK-6)', () => {
  it('lists materials in use and stopped ones still holding stock, by code, the assets without a code last (B8)', () => {
    const rows = buildStockRows(input())
    expect(rows.map((r) => r.material?.code ?? 'Chưa có mã VTTB')).toEqual(['KHOAN', 'SON01', 'VT01', 'VT09', 'Chưa có mã VTTB'])
  })

  it('counts Tồn xưởng from stock rows and in-stock assets, Chờ sửa apart (B7)', () => {
    const rows = byCode(buildStockRows(input()))
    expect(rows.get('SON01')?.stock).toBe(16)
    expect(rows.get('VT01')?.stock).toBe(1.5)
    expect(rows.get('KHOAN')).toMatchObject({ stock: 1, repair: 1, disposed: 1 })
    expect(rows.get('')).toMatchObject({ stock: 1, repair: 1 })
  })

  it('adds Đang chờ giao, Đã đặt mua (B37), Còn thiếu over active projects, Đã cấp phát (C7)', () => {
    const r = byCode(buildStockRows(input())).get('VT01')
    expect(r).toMatchObject({ pending: 11, ordered: 10, shortage: 16, issued: 5 })
  })

  it('flags Dưới ngưỡng as ALR-11 does, expired before expiring batches, and values priced stock', () => {
    const rows = byCode(buildStockRows(input()))
    expect(rows.get('VT01')?.below).toBe(true)
    expect(rows.get('SON01')?.below).toBe(true)
    expect(rows.get('KHOAN')?.below).toBe(false)
    expect(rows.get('SON01')?.batchFlag).toBe('expired')
    expect(rows.get('VT01')?.batchFlag).toBeNull()
    expect(rows.get('SON01')?.value).toBe(1600000)
    expect(rows.get('VT01')?.value).toBeNull()
  })

  it('expands into warehouse → location → batch with days left, and asset states per place', () => {
    const paint = byCode(buildStockRows(input())).get('SON01')
    expect(paint?.warehouses.map((w) => [w.name, w.qty])).toEqual([['Kho A', 6], ['Kho B', 10]])
    const shelf = paint?.warehouses[0].places[0]
    expect(shelf).toMatchObject({ label: 'Kệ 1', qty: 6 })
    expect(shelf?.batches.map((b) => [b.batch?.batchNo, b.qty, b.daysLeft, b.flag])).toEqual([
      ['L-01', 2, -4, 'expired'],
      ['L-02', 4, 15, 'expiring'],
    ])
    const drill = byCode(buildStockRows(input())).get('KHOAN')
    expect(drill?.warehouses[0].places.map((p) => [p.label, p.inStock, p.repair])).toEqual([
      ['(Không có vị trí)', 0, 1],
      ['Kệ 1', 1, 0],
    ])
  })
})

describe('stockDetailLines (final review M-4: the Tồn kho export detail sheet)', () => {
  const columns = stockDetailExportColumns(vtDayCell)
  const cells = (rows: ReturnType<typeof buildStockRows>) => stockDetailLines(rows).map((l) => columns.map((c) => c.value(l)))
  const day = (s: string) => new Date(`${s}T00:00:00.000Z`)

  it('writes kho → vị trí → lô (NSX, HSD, tồn) and the asset states of the rows shown', () => {
    expect(columns.map((c) => c.header)).toEqual([
      'Mã VTTB', 'Tên TTTB', 'Đơn vị', 'Kho', 'Vị trí', 'Lô / Tài sản', 'NSX', 'HSD', 'Tồn',
    ])
    const rows = buildStockRows(input())
    const paint = rows.filter((r) => r.material?.code === 'SON01' || r.material?.code === 'KHOAN')
    expect(cells(paint)).toEqual([
      ['KHOAN', 'Tên KHOAN', 'Cái', 'Kho A', '(Không có vị trí)', 'Tài sản Chờ sửa', null, null, 1],
      ['KHOAN', 'Tên KHOAN', 'Cái', 'Kho A', 'Kệ 1', 'Tài sản Trong kho', null, null, 1],
      ['SON01', 'Tên SON01', 'Lít', 'Kho A', 'Kệ 1', 'L-01', day('2026-01-01'), day('2026-12-01'), 2],
      ['SON01', 'Tên SON01', 'Lít', 'Kho A', 'Kệ 1', 'L-02', null, day('2026-12-20'), 4],
      ['SON01', 'Tên SON01', 'Lít', 'Kho B', '(Không có vị trí)', 'L-03', null, day('2027-06-01'), 10],
    ])
  })

  it('keeps a row without batch and the assets without a Mã VTTB; follows the warehouse filter', () => {
    const shown = filterStockRows(buildStockRows(input()), { ...DEFAULT_STOCK_FILTERS, warehouseId: 'w:Kho B' })
    expect(cells(shown).map((c) => [c[0], c[3], c[5], c[8]])).toEqual([
      ['SON01', 'Kho B', 'L-03', 10],
      ['VT01', 'Kho B', null, 1.5],
      ['Chưa có mã VTTB', 'Kho B', 'Tài sản Trong kho', 1],
      ['Chưa có mã VTTB', 'Kho B', 'Tài sản Chờ sửa', 1],
    ])
  })
})

describe('filterStockRows', () => {
  const rows = buildStockRows(input())
  const codes = (f: Partial<typeof DEFAULT_STOCK_FILTERS>) =>
    filterStockRows(rows, { ...DEFAULT_STOCK_FILTERS, ...f }).map((r) => r.material?.code ?? '-')

  it('narrows to a warehouse, its quantities only', () => {
    expect(codes({ warehouseId: 'w:Kho B' })).toEqual(['SON01', 'VT01', '-'])
    const paint = filterStockRows(rows, { ...DEFAULT_STOCK_FILTERS, warehouseId: 'w:Kho B' }).find((r) => r.material?.code === 'SON01')
    expect(paint?.stock).toBe(10)
    expect(paint?.warehouses.map((w) => w.name)).toEqual(['Kho B'])
  })

  it('judges the batch flag on the chosen warehouse only, Dưới ngưỡng on the workshop', () => {
    // SON01's expired and expiring batches lie in Kho A; Kho B holds a batch far from its HSD.
    expect(codes({ warehouseId: 'w:Kho B', alert: 'expiring' })).toEqual([])
    const paint = filterStockRows(rows, { ...DEFAULT_STOCK_FILTERS, warehouseId: 'w:Kho B' }).find((r) => r.material?.code === 'SON01')
    expect(paint?.batchFlag).toBeNull()
    expect(codes({ warehouseId: 'w:Kho B', alert: 'below' })).toEqual(['SON01', 'VT01'])
  })

  it('filters by group, code or name, below threshold, expiring batches', () => {
    expect(codes({ group: 'CCDC' })).toEqual(['KHOAN'])
    expect(codes({ search: 'son' })).toEqual(['SON01'])
    expect(codes({ alert: 'below' })).toEqual(['SON01', 'VT01'])
    expect(codes({ alert: 'expiring' })).toEqual(['SON01'])
  })
})

describe('stockFilterCount', () => {
  const set = { warehouseId: 'w1', group: 'VTTH' as const, alert: 'below' as const, projectId: 'p1', search: 'x' }

  it('counts only the filters the view shows', () => {
    expect(stockFilterCount('material', set)).toBe(4)
    expect(stockFilterCount('project', set)).toBe(3)
    expect(stockFilterCount('lookup', set)).toBe(2)
    expect(stockFilterCount('count', set)).toBe(3)
    expect(stockFilterCount('material', { warehouseId: null, group: null, alert: 'all', projectId: null, search: ' ' })).toBe(0)
  })
})

describe('stockFacts (C8, B38)', () => {
  it('counts codes with stock, sums the priced value, counts unpriced codes with stock', () => {
    expect(stockFacts(buildStockRows(input()))).toEqual({ codes: 4, value: 1600000 + 2000000, unpriced: 2 })
  })
})

describe('buildProjectStockRows (Q14/Q15)', () => {
  it('gives R − I + T per project and material', () => {
    const rows = buildProjectStockRows(
      [figures('p:LDV', 'm:KHOAN', { requested: 3, issued: 2, returned: 1 }), figures('p:LDV', 'm:VT01')],
      [DRILL, BOLT],
      [project('LDV', { name: 'Lạc Đà Vàng' })],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ project: 'Lạc Đà Vàng (LDV)', projectStock: 2, requested: 3, issued: 2, returned: 1 })
    expect(filterProjectStockRows(rows, { projectId: 'p:X', group: null, search: '' })).toHaveLength(0)
    expect(filterProjectStockRows(rows, { projectId: null, group: 'CCDC', search: 'khoan' })).toHaveLength(1)
  })
})

describe('buildCountRows (STK-4)', () => {
  it('lists quantity stock rows by code and place, never assets', () => {
    const i = input()
    const rows = buildCountRows(i)
    expect(rows.map((r) => `${r.material.code} ${r.place} ${r.batch?.batchNo ?? '-'} ${r.qty}`)).toEqual([
      'SON01 Kho A / Kệ 1 L-01 2',
      'SON01 Kho A / Kệ 1 L-02 4',
      'SON01 Kho B L-03 10',
      'VT01 Kho B - 1.5',
      'VT09 Kho A / Kệ 2 - 3',
    ])
    expect(filterCountRows(rows, { warehouseId: 'w:Kho B', group: null, search: 'vt' }).map((r) => r.material.code)).toEqual(['VT01'])
  })

  it('exports the count rows shown with their book quantity (final review I-2)', () => {
    const columns = countExportColumns(vtDayCell)
    expect(columns.map((c) => c.header)).toEqual(['Mã VTTB', 'Tên TTTB', 'Kho / Vị trí', 'Lô', 'HSD', 'Tồn sổ sách', 'Đơn vị'])
    const [first, , , bolt] = buildCountRows(input())
    expect(columns.map((c) => c.value(first))).toEqual([
      'SON01', 'Tên SON01', 'Kho A / Kệ 1', 'L-01', new Date('2026-12-01T00:00:00.000Z'), 2, 'Lít',
    ])
    expect(columns.map((c) => c.value(bolt))).toEqual(['VT01', 'Tên VT01', 'Kho B', null, null, 1.5, 'Cái'])
  })
})
