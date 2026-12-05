import { describe, expect, it } from 'vitest'
import { DIM_MMTB } from '../__fixtures__/dimMmtb'
import { makeContext, material, person, project, warehouse } from '../__fixtures__/context'
import type { Asset } from '../types'
import type { CellValue } from './common'
import { parseAssets } from './assets'

const wb = (rows: CellValue[][] = DIM_MMTB.rows) => ({ sheets: [{ name: 'DIM_MMTB', rows }], images: [] })
const MATERIALS = [material('002.005.010.042', 'Cái', 'CCDC'), material('002.005.007.048', 'Cái', 'CCDC'), material('002.001.021.066', 'Cái', 'MMTB')]
const ctx = makeContext({
  materials: MATERIALS,
  warehouses: [warehouse('KXDVTH'), warehouse('Kho CAM 1')],
  projects: [project('BAL2'), project('FM1'), project('BB1_CPPTS')],
})

function asset(mgmtCode: string): Asset {
  return {
    id: `a:${mgmtCode}`, mgmtCode, materialId: null, name: 'x', fullName: null, model: null, maker: null, unit: null, team: null, dept: null,
    remark: null, status: 'in_stock', warehouseId: 'w:KXDVTH', locationId: null, holder: null, projectId: null, deliveryId: null, returnDueOn: null, active: true,
    createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
  }
}

describe('parseAssets', () => {
  it('reads DIM_MMTB: a KX… "Dự án" is a warehouse, other codes are projects', () => {
    const r = parseAssets(wb(), ctx)
    expect(r.errors).toEqual([])
    expect(r.rows).toHaveLength(6)
    expect(r.rows[0]).toEqual({
      row: 2,
      mgmtCode: 'MC-05-04-7260',
      materialId: 'm:002.005.010.042',
      name: 'Tời điện 0.3T',
      fullName: expect.stringContaining('Tời điện mini, model: KIO-300L'),
      model: 'KIO-300L',
      maker: 'KIO Winch',
      unit: 'Cái',
      team: 'CAM',
      dept: 'XDVTH',
      remark: '20/09/2022',
      projectCode: null,
      kxWarehouseId: 'w:KXDVTH',
      receivedOn: '2026-03-03',
      returnedOn: null,
      returnDueOn: '2027-03-31',
      holderCode: 'MC004541',
      holderName: 'Phạm Ngọc Trường',
      placeWarehouseId: null,
    })
    expect(r.rows.map((a) => a.projectCode)).toEqual([null, 'BAL2', 'SXC2026', 'BB', 'FEM1', 'BAL2'])
  })

  it('leaves a returned asset\'s place to the KXDVTH fallback unless it names a warehouse', () => {
    const r = parseAssets(wb(), ctx)
    expect(r.rows[4]).toMatchObject({ mgmtCode: 'MC-05-5-2758', returnedOn: '2026-08-31', returnDueOn: null, placeWarehouseId: null })
    const rows = DIM_MMTB.rows.map((x) => [...x])
    rows[5][24] = 'kho cam 1'
    expect(parseAssets(wb(rows), ctx).rows[4].placeWarehouseId).toBe('w:Kho CAM 1')
  })

  it('reads a Ngày trả after today as a due date: the asset stays issued (R-MMTBDUE); today counts as returned', () => {
    const r = parseAssets(wb(), ctx)
    expect(r.rows[1]).toMatchObject({ mgmtCode: 'MC-05-1-024', returnedOn: null, returnDueOn: '2027-03-31' })
    const rows = DIM_MMTB.rows.map((x) => [...x])
    rows[2][16] = '05/12/2026'
    expect(parseAssets(wb(rows), ctx).rows[1]).toMatchObject({ returnedOn: '2026-12-05', returnDueOn: null })
  })

  it('keeps the holder code and name of an issued asset, a blank Mã VTTB as no material, and a receipt time as its day', () => {
    const r = parseAssets(wb(), ctx)
    expect(r.rows[2]).toMatchObject({ mgmtCode: 'MC-03-02-0098', materialId: null, returnedOn: null, returnDueOn: null, holderCode: 'MC004541', holderName: 'Phạm Ngọc Trường' })
    expect(r.rows[3]).toMatchObject({ materialId: null, receivedOn: '2026-06-29' })
  })

  it('lists unknown project codes (FEM1 is not FM1) for the "Mã dự án lạ" step', () => {
    expect(parseAssets(wb(), ctx).unknownProjectCodes).toEqual(['SXC2026', 'BB', 'FEM1'])
  })

  it('refuses an unknown Mã VTTB, a missing name and a repeated Mã quản lý', () => {
    const rows = DIM_MMTB.rows.slice(0, 4).map((x) => [...x])
    rows[1][2] = '999.999'
    rows[2][4] = null
    rows[3][3] = 'mc-05-04-7260'
    const r = parseAssets(wb(rows), ctx)
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([
      { row: 2, message: 'Mã 999.999 chưa có trong danh mục' },
      { row: 3, message: 'Thiếu Tên vật tư' },
      { row: 4, message: 'Mã quản lý mc-05-04-7260 lặp ở dòng 2, 4' },
    ])
  })

  it('skips a Mã quản lý that exists, with a note (CR-10)', () => {
    const r = parseAssets(wb(), { ...ctx, assets: [asset('mc-05-1-024')] })
    expect(r.rows.map((a) => a.mgmtCode)).not.toContain('MC-05-1-024')
    expect(r.rows).toHaveLength(5)
    expect(r.notes).toEqual(['1 mã quản lý đã có, bỏ qua'])
  })

  it('for a storekeeper, an issued asset\'s holder must already be in Nhân lực (CR-8)', () => {
    const keeper = { ...ctx, isAdmin: false }
    const missing = 'người Phạm Ngọc Trường chưa có trong Nhân lực'
    // Rows 3, 5 and 7 carry a future Ngày trả: still issued, so their holder counts too.
    expect(parseAssets(wb(), keeper).errors).toEqual([3, 4, 5, 7].map((row) => ({ row, message: missing })))
    const byCode = { ...keeper, people: [person('employee', 'MC004541 - P. N. Trường')] }
    expect(parseAssets(wb(), byCode).errors).toEqual([])
    const byName = { ...keeper, people: [person('account', 'Phạm Ngọc Trường')] }
    expect(parseAssets(wb(), byName).errors).toEqual([])
  })

  it('refuses a Ngày nhận after today and a Ngày trả before Ngày nhận', () => {
    const rows = DIM_MMTB.rows.slice(0, 3).map((x) => [...x])
    rows[1][15] = '06/12/2026'
    rows[2][15] = '10/03/2026'
    rows[2][16] = '01/03/2026'
    expect(parseAssets(wb(rows), ctx).errors).toEqual([
      { row: 2, message: 'Ngày nhận: Không nhập được ngày trong tương lai (06/12/2026)' },
      { row: 3, message: 'Ngày trả trước ngày nhận' },
    ])
  })

  it('refuses a Mã VTTB that is not CCDC or MMTB', () => {
    const rows = DIM_MMTB.rows.slice(0, 2).map((x) => [...x])
    rows[1][2] = '010.009.016'
    const withVtth = { ...ctx, materials: [...MATERIALS, material('010.009.016', 'Cái', 'BHLD')] }
    expect(parseAssets(wb(rows), withVtth).errors).toEqual([{ row: 2, message: 'Mã VTTB 010.009.016 không phải CCDC/MMTB' }])
  })

  it('refuses a holder code or name that matches more than one person', () => {
    const rows = DIM_MMTB.rows.slice(0, 4).map((x) => [...x])
    const byCode = { ...ctx, people: [person('employee', 'MC004541 - A'), person('employee', 'MC004541 - B')] }
    expect(parseAssets(wb(rows), byCode).errors).toEqual([3, 4].map((row) => ({ row, message: 'mã nhân viên MC004541 khớp nhiều người' })))
    const byName = { ...ctx, people: [person('employee', 'Phạm Ngọc Trường'), { ...person('employee', 'Phạm Ngọc Trường'), id: 'e:2' }] }
    expect(parseAssets(wb(rows), byName).errors).toEqual([3, 4].map((row) => ({ row, message: 'tên "Phạm Ngọc Trường" khớp nhiều người' })))
  })

  it('for a storekeeper, a namesake kept under another Mã nhân viên is not the holder (R-PERSONCODE)', () => {
    const rows = DIM_MMTB.rows.slice(0, 4).map((x) => [...x])
    const keeper = { ...ctx, isAdmin: false, people: [person('employee', 'MC999 - Phạm Ngọc Trường')] }
    expect(parseAssets(wb(rows), keeper).errors).toEqual([3, 4].map((row) => ({ row, message: 'người Phạm Ngọc Trường chưa có trong Nhân lực' })))
  })

  it('refuses an issued asset with neither holder nor project, as the server does', () => {
    const rows = DIM_MMTB.rows.slice(0, 4).map((x) => [...x])
    for (const r of [rows[1], rows[3]]) {
      r[17] = null
      r[18] = null
    }
    rows[3][20] = null
    expect(parseAssets(wb(rows), ctx).errors).toEqual([{ row: 4, message: 'thiếu người nhận và dự án' }])
  })

  it('puts an in-stock asset only in a warehouse in use, KXDVTH by default, as the server does', () => {
    const rows = DIM_MMTB.rows.map((x) => [...x])
    const stoppedKx = { ...ctx, warehouses: [warehouse('KXDVTH', { active: false }), warehouse('Kho CAM 1')] }
    expect(parseAssets(wb(rows), stoppedKx).errors).toEqual([
      { row: 2, message: 'Kho đã ngưng sử dụng' },
      { row: 6, message: 'Kho đã ngưng sử dụng' },
    ])
    const noKx = { ...ctx, warehouses: [warehouse('Kho CAM 1')], projects: [...ctx.projects, project('KXDVTH')] }
    expect(parseAssets(wb(rows), noKx).errors).toEqual([{ row: 6, message: 'Không tìm thấy kho KXDVTH' }])
    rows[5][24] = 'Kho CAM 2'
    const stoppedPlace = { ...ctx, warehouses: [...ctx.warehouses, warehouse('Kho CAM 2', { active: false })] }
    expect(parseAssets(wb(rows), stoppedPlace).errors).toEqual([{ row: 6, message: 'Kho đã ngưng sử dụng' }])
  })

  it('does not fall back to an account when the only employee namesake carries another code (R-PERSONCODE)', () => {
    const rows = DIM_MMTB.rows.slice(0, 4).map((x) => [...x])
    for (const r of rows.slice(1)) {
      r[17] = 'MC2'
      r[18] = 'Nguyễn A'
    }
    const people = [person('employee', 'MC1 - Nguyễn A'), person('account', 'Nguyễn A')]
    expect(parseAssets(wb(rows), { ...ctx, isAdmin: false, people }).errors).toEqual(
      [3, 4].map((row) => ({ row, message: 'người Nguyễn A chưa có trong Nhân lực' })),
    )
    expect(parseAssets(wb(rows), { ...ctx, people }).errors).toEqual([])
  })
})
