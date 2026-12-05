import { describe, expect, it } from 'vitest'
import { makeContext, material, SETTINGS, warehouse } from '../__fixtures__/context'
import type { CellValue } from './common'
import { parseOpening } from './opening'

const HEADER = ['Mã VTTB', 'Kho', 'Vị trí', 'Batch No', 'NSX', 'HSD', 'Số lượng']
const wb = (rows: CellValue[][]) => ({ sheets: [{ name: 'Tồn đầu', rows: [HEADER, ...rows] }], images: [] })
const ctx = makeContext({
  materials: [material('S1', 'Lít', 'VTTH_SON'), material('V1', 'Cái'), material('C1', 'Bộ', 'CCDC'), material('M1', 'Máy', 'MMTB')],
  warehouses: [warehouse('Kho CAM 1'), warehouse('Kho GG')],
  locations: [{ id: 'l:A', warehouseId: 'w:Kho CAM 1', name: 'Kệ A', active: true, sort: 1 }],
  batches: [{ id: 'b:L01', materialId: 'm:S1', batchNo: 'L01', mfgDate: '2026-01-01', expiryDate: '2027-01-01' }],
})

describe('parseOpening', () => {
  it('reads material, warehouse, location and batch by name; an existing batch may leave NSX blank', () => {
    const r = parseOpening(wb([
      ['S1', 'kho cam 1', 'kệ a', 'L01', null, '01/01/2027', '12,5'],
      ['V1 ', 'Kho GG', null, null, null, null, 3],
    ]), ctx)
    expect(r.errors).toEqual([])
    expect(r.rows).toEqual([
      { row: 2, materialId: 'm:S1', warehouseId: 'w:Kho CAM 1', locationId: 'l:A', batch: { batchNo: 'L01', mfgDate: null, expiryDate: '2027-01-01' }, qty: 12.5 },
      { row: 3, materialId: 'm:V1', warehouseId: 'w:Kho GG', locationId: null, batch: null, qty: 3 },
    ])
  })

  it('refuses CCDC/MMTB codes (B9)', () => {
    const r = parseOpening(wb([['C1', 'Kho GG', null, null, null, null, 1], ['M1', 'Kho GG', null, null, null, null, 1]]), ctx)
    expect(r.errors).toEqual([
      { row: 2, message: 'Dùng Import tài sản cho CCDC/MMTB' },
      { row: 3, message: 'Dùng Import tài sản cho CCDC/MMTB' },
    ])
  })

  it('applies the batch rules: HSD required, no batch for other materials, stored dates must match, NSX before HSD', () => {
    const r = parseOpening(wb([
      ['S1', 'Kho GG', null, 'L09', null, null, 1],
      ['V1', 'Kho GG', null, 'L09', null, '01/01/2027', 1],
      ['S1', 'Kho GG', null, 'l01', '02/01/2026', '01/01/2027', 1],
      ['S1', 'Kho GG', null, 'L02', '02/01/2027', '01/01/2027', 1],
      ['S1', 'Kho GG', null, 'L03', null, '01/01/2027', 1],
      ['S1', 'Kho CAM 1', null, 'L03', null, '01/02/2027', 1],
      ['S1', 'Kho CAM 1', 'Kệ A', 'L03', '01/06/2026', '01/01/2027', 1],
    ]), ctx)
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([
      { row: 2, message: 'Vật tư quản lý theo batch: cần Batch No và HSD' },
      { row: 3, message: 'Vật tư không quản lý theo batch' },
      { row: 4, message: 'Batch l01 đã có NSX/HSD khác (NSX 01/01/2026, HSD 01/01/2027)' },
      { row: 5, message: 'NSX phải trước HSD' },
      { row: 7, message: 'Batch L03 có NSX/HSD khác ở dòng 6' },
      { row: 8, message: 'Batch L03 có NSX/HSD khác ở dòng 6' },
    ])
  })

  it('refuses unknown names, a zero quantity and a repeated stock row', () => {
    const r = parseOpening(wb([
      ['X9', 'Kho GG', null, null, null, null, 1],
      ['V1', 'Kho Z', null, null, null, null, 1],
      ['V1', 'Kho GG', 'Kệ A', null, null, null, 1],
      ['V1', 'Kho GG', null, null, null, null, 0],
      ['V1', 'Kho CAM 1', 'Kệ A', null, null, null, 1],
      ['v1', 'Kho CAM 1', 'Kệ A', null, null, null, 2],
    ]), ctx)
    expect(r.errors).toEqual([
      { row: 2, message: 'Mã X9 chưa có trong danh mục' },
      { row: 3, message: 'Kho Kho Z chưa có' },
      { row: 4, message: 'Vị trí Kệ A chưa có ở Kho GG' },
      { row: 5, message: 'Số lượng phải > 0' },
      { row: 7, message: 'Trùng vật tư, kho, vị trí và batch với dòng 6' },
    ])
  })

  it('needs Ngày tồn đầu first', () => {
    const none = { ...ctx, settings: { ...SETTINGS, openingDate: null } }
    expect(parseOpening(wb([['V1', 'Kho GG', null, null, null, null, 1]]), none).errors)
      .toEqual([{ row: null, message: 'Chưa đặt Ngày tồn đầu ở Cấu hình' }])
  })

  it('refuses a stopped warehouse or location, as the server does', () => {
    const stopped = {
      ...ctx,
      warehouses: [warehouse('Kho CAM 1'), warehouse('Kho GG', { active: false })],
      locations: [{ id: 'l:A', warehouseId: 'w:Kho CAM 1', name: 'Kệ A', active: false, sort: 1 }],
    }
    expect(parseOpening(wb([['V1', 'Kho GG', null, null, null, null, 1], ['V1', 'Kho CAM 1', 'Kệ A', null, null, null, 1]]), stopped).errors).toEqual([
      { row: 2, message: 'Kho đã ngưng sử dụng' },
      { row: 3, message: 'Vị trí đã ngưng sử dụng' },
    ])
  })
})
