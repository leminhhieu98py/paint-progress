import { describe, expect, it } from 'vitest'
import { material, project, warehouse } from '../../../domain/vattu/__fixtures__/context'
import { sortEvents } from '../../../domain/vattu/assetEvents'
import { vtDayCell } from '../../../lib/vattu/export'
import { asset, event, issued, location, ret } from './assetFixtures'
import {
  NO_ASSET_FILTERS, NO_RETURN_FILTERS, assetExportColumns, assetFilterCount, buildAssetRows,
  buildReturnRows, filterAssets, filterReturns, holderNames, returnExportColumns, returnSplit, statusCounts,
} from './assetRows'

const TODAY = '2026-12-05'
const MASTERS = {
  materials: [material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' }), material('TOI', 'Cái', 'MMTB', { name: 'Tời điện' })],
  projects: [project('LDV', { name: 'Lạc Đà Vàng' }), project('BB1', { name: 'Bình Bình', active: false })],
  warehouses: [warehouse('Kho A'), warehouse('Kho B')],
  locations: [location('Kệ 1', 'w:Kho A')],
}

const ASSETS = [
  asset('MQL-03', { materialId: 'm:KHOAN', locationId: 'l:Kệ 1', model: 'GSB 13', maker: 'Bosch' }),
  issued('MQL-01', 'Nguyễn Văn An', 'p:LDV', { materialId: 'm:TOI', returnDueOn: '2026-12-01' }),
  issued('MQL-02', 'Trần Bình', 'p:BB1', { returnDueOn: '2026-12-05' }),
  asset('MQL-04', { status: 'repair', warehouseId: 'w:Kho B', materialId: 'm:KHOAN' }),
  asset('MQL-05', { status: 'disposed', warehouseId: null }),
  asset('MQL-06', { active: false }),
]

const rows = () => buildAssetRows(ASSETS, MASTERS, TODAY)
const codes = (r: ReadonlyArray<{ asset: { mgmtCode: string } }>) => r.map((x) => x.asset.mgmtCode)

describe('buildAssetRows (AST-1)', () => {
  it('lists the active assets by Mã quản lý with their material, project, place and overdue days', () => {
    const r = rows()
    expect(codes(r)).toEqual(['MQL-01', 'MQL-02', 'MQL-03', 'MQL-04', 'MQL-05'])
    expect(r[0]).toMatchObject({ material: { code: 'TOI' }, projectLabel: 'Lạc Đà Vàng (LDV)', place: null, overdueDays: 4 })
    // Due today is not overdue yet.
    expect(r[1]).toMatchObject({ material: null, projectLabel: 'Bình Bình (BB1)', overdueDays: null })
    expect(r[2]).toMatchObject({ place: 'Kho A / Kệ 1', overdueDays: null })
    expect(r[3].place).toBe('Kho B')
  })

  it('counts each status', () => {
    expect(statusCounts(rows())).toEqual({ in_stock: 1, issued: 2, repair: 1, disposed: 1 })
  })
})

describe('filterAssets', () => {
  it('filters by status, material, holder, project, warehouse and search without tones', () => {
    const r = rows()
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, status: 'issued' }))).toEqual(['MQL-01', 'MQL-02'])
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, materialId: 'm:KHOAN' }))).toEqual(['MQL-03', 'MQL-04'])
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, holder: 'Trần Bình' }))).toEqual(['MQL-02'])
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, projectId: 'p:LDV' }))).toEqual(['MQL-01'])
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, warehouseId: 'w:Kho B' }))).toEqual(['MQL-04'])
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, search: 'bosch' }))).toEqual(['MQL-03'])
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, search: 'may khoan' }))).toEqual(['MQL-03', 'MQL-04'])
  })

  it('finds the overdue ones and those without a Mã VTTB (R-MMTBDUE, B8)', () => {
    const r = rows()
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, quick: 'overdue' }))).toEqual(['MQL-01'])
    expect(codes(filterAssets(r, { ...NO_ASSET_FILTERS, quick: 'noMaterial' }))).toEqual(['MQL-02', 'MQL-05'])
  })

  it('counts the filters off their defaults', () => {
    expect(assetFilterCount(NO_ASSET_FILTERS)).toBe(0)
    expect(assetFilterCount({ ...NO_ASSET_FILTERS, search: ' x ', status: 'repair', quick: 'overdue' })).toBe(3)
  })

  it('offers the holders by name', () => {
    expect(holderNames(rows())).toEqual(['Nguyễn Văn An', 'Trần Bình'])
  })
})

describe('sortEvents (newest first)', () => {
  const ids = (events: Parameters<typeof sortEvents>[0]) => sortEvents(events).map((e) => e.id)

  it('keeps an import and a return with its Thanh lý in the order they happened', () => {
    const imported = '2026-12-01T00:00:00Z'
    const at = '2026-12-03T03:00:00Z'
    expect(ids([
      event('e3', 'a', 'return', '2026-12-03', { createdAt: at }),
      event('i2', 'a', 'issue', '2026-11-02', { createdAt: imported, historical: true }),
      event('e4', 'a', 'dispose', '2026-12-03', { createdAt: at }),
      event('i3', 'a', 'return', '2026-11-20', { createdAt: imported, historical: true }),
      event('i1', 'a', 'register', '2026-11-02', { createdAt: imported, historical: true }),
    ])).toEqual(['e4', 'e3', 'i3', 'i2', 'i1'])
  })

  it('puts the new issue of an admin edit above the cancel it replaces, whatever their days', () => {
    const edit = '2026-12-05T08:00:00Z'
    expect(ids([
      event('old', 'a', 'issue', '2026-12-01', { createdAt: '2026-12-01T03:00:00Z' }),
      event('new', 'a', 'issue', '2026-11-30', { createdAt: edit }),
      event('cancel', 'a', 'issue_cancel', '2026-12-05', { createdAt: edit }),
    ])).toEqual(['new', 'cancel', 'old'])
  })

  it('puts a return recorded again with a past day above the cancel of the first one', () => {
    expect(ids([
      event('r1', 'a', 'return', '2026-12-03', { createdAt: '2026-12-03T03:00:00Z' }),
      event('c1', 'a', 'return_cancel', '2026-12-05', { createdAt: '2026-12-05T02:00:00Z' }),
      event('r2', 'a', 'return', '2026-12-02', { createdAt: '2026-12-05T03:00:00Z' }),
    ])).toEqual(['r2', 'c1', 'r1'])
  })
})

describe('returns (RET-1, B12)', () => {
  const RETURNS = [
    ret('r1', 'a:MQL-03', '2026-12-02', 'good', { projectId: 'p:LDV' }),
    ret('r2', 'a:MQL-04', '2026-12-03', 'damaged', { repairSlipNo: 'SC-9', damageNote: 'Gãy chổi than', warehouseId: 'w:Kho B' }),
    ret('r3', 'a:MQL-05', '2026-12-04', 'disposed'),
    ret('r4', 'a:MQL-03', '2026-11-20', 'used', { cancelled: true }),
    ret('r5', 'a:MQL-03', '2026-11-21', 'new'),
  ]
  const returnRows = () => buildReturnRows(RETURNS, ASSETS, MASTERS)

  it('lists the newest first, with the asset and the place', () => {
    const r = returnRows()
    expect(r.map((x) => x.ret.id)).toEqual(['r3', 'r2', 'r1', 'r5', 'r4'])
    expect(r[1]).toMatchObject({ asset: { mgmtCode: 'MQL-04' }, place: 'Kho B' })
  })

  it('keeps the cancelled ones out by default; filters by condition, project and search', () => {
    const r = returnRows()
    expect(filterReturns(r, NO_RETURN_FILTERS).map((x) => x.ret.id)).toEqual(['r3', 'r2', 'r1', 'r5'])
    expect(filterReturns(r, { ...NO_RETURN_FILTERS, state: 'cancelled' }).map((x) => x.ret.id)).toEqual(['r4'])
    expect(filterReturns(r, { ...NO_RETURN_FILTERS, condition: 'damaged' }).map((x) => x.ret.id)).toEqual(['r2'])
    expect(filterReturns(r, { ...NO_RETURN_FILTERS, projectId: 'p:LDV' }).map((x) => x.ret.id)).toEqual(['r1'])
    expect(filterReturns(r, { ...NO_RETURN_FILTERS, search: 'sc-9' }).map((x) => x.ret.id)).toEqual(['r2'])
  })

  it('splits the returns into Tốt, Chờ sửa and Thanh lý, cancelled ones left out (B12)', () => {
    expect(returnSplit(returnRows())).toEqual({ good: 2, repair: 1, disposed: 1 })
  })
})

describe('exports', () => {
  it('writes an asset row as the table shows it', () => {
    const r = rows()[0]
    const out = Object.fromEntries(assetExportColumns(vtDayCell).map((c) => [c.header, c.value(r)]))
    expect(out).toMatchObject({
      'Mã quản lý': 'MQL-01', 'Mã VTTB': 'TOI', 'Trạng thái': 'Đang cấp', 'Người giữ': 'Nguyễn Văn An',
      'Dự án': 'Lạc Đà Vàng (LDV)', 'Kho / Vị trí': null, 'Quá hạn (ngày)': 4,
    })
    expect(out['Hạn trả']).toEqual(new Date(Date.UTC(2026, 11, 1)))
  })

  it('writes a return row with its condition and repair slip', () => {
    const r = buildReturnRows([ret('r2', 'a:MQL-04', '2026-12-03', 'damaged', { repairSlipNo: 'SC-9', repairFilePath: 'repairs/r2.pdf' })], ASSETS, MASTERS)[0]
    const out = Object.fromEntries(returnExportColumns(vtDayCell).map((c) => [c.header, c.value(r)]))
    expect(out).toMatchObject({
      'Mã quản lý': 'MQL-04', 'Tình trạng': 'Hư hỏng – cần sửa chữa', 'Số phiếu sửa chữa': 'SC-9', 'Có file': 'Có',
      'Đã huỷ': 'Không',
    })
  })
})
