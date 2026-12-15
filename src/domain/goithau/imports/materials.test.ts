import { describe, expect, it } from 'vitest'
import type { CellValue } from '../../vattu/imports/common'
import { RP_MATERIALS } from '../__fixtures__/dailyRp'
import { formatGtQty } from '../stock'
import {
  GT_MATERIAL_COLUMNS, materialGroupOf, parseGtMaterials, previewGtMaterials, type GtMaterialImportContext,
} from './materials'

const ctx: GtMaterialImportContext = { isAdmin: true, projects: [], materials: RP_MATERIALS }
const HEADER = ['Mã VT', 'Tên', 'ĐVT', 'Nhóm', 'Thinner dùng', 'Kế hoạch']
const wb = (rows: CellValue[][], header: CellValue[] = HEADER) => ({ sheets: [{ name: 'Vật tư', rows: [header, ...rows] }], images: [] })

describe('GT_MATERIAL_COLUMNS / materialGroupOf', () => {
  it('lists the template columns in order', () => {
    expect(Object.values(GT_MATERIAL_COLUMNS).map((c) => c.label)).toEqual(HEADER)
  })

  it('reads the four groups whatever the case and tones', () => {
    expect(['Sơn', 'son', 'SƠN', 'Thinner', 'dung môi', 'Dung moi', 'Khác', 'khac'].map(materialGroupOf))
      .toEqual(['paint', 'paint', 'paint', 'thinner', 'solvent', 'solvent', 'other', 'other'])
    expect(materialGroupOf('Paint')).toBeNull()
  })
})

describe('parseGtMaterials (GT-MAT-1)', () => {
  it('reads every row, thinners named by the file or the list, quantities in vi format', () => {
    const r = parseGtMaterials(wb([
      [null, 'GTA999', 'Lít', 'Thinner', null, null],
      [null, '  Sơn mới ', 'Lít', 'Sơn', 'gta999', '1.234,5'],
      ['003.009.001.006', 'acetone', 'Lít', 'dung moi', null, '3.000'],
      ['VT-9', 'Đá', 'Kg', 'KHÁC', null, 12],
      [null, 'Sơn cũ', 'Lít', 'Sơn', 'GTA220', null],
    ]), ctx)
    expect(r.errors).toEqual([])
    expect(r.sheetName).toBe('Vật tư')
    expect(r.unknownProjectCodes).toEqual([])
    expect(r.rows).toEqual([
      { row: 2, code: null, name: 'GTA999', unit: 'Lít', grp: 'thinner', thinner: null, planQty: null },
      { row: 3, code: null, name: 'Sơn mới', unit: 'Lít', grp: 'paint', thinner: 'gta999', planQty: 1234.5 },
      { row: 4, code: '003.009.001.006', name: 'acetone', unit: 'Lít', grp: 'solvent', thinner: null, planQty: 3000 },
      { row: 5, code: 'VT-9', name: 'Đá', unit: 'Kg', grp: 'other', thinner: null, planQty: 12 },
      { row: 6, code: null, name: 'Sơn cũ', unit: 'Lít', grp: 'paint', thinner: 'GTA220', planQty: null },
    ])
  })

  it('keeps up to 3 decimals and refuses more (numeric(14,3), AM3-6)', () => {
    const r = parseGtMaterials(wb([
      [null, 'A', 'Lít', 'Khác', null, 1.235],
      [null, 'B', 'Lít', 'Khác', null, '0,125'],
      [null, 'C', 'Lít', 'Khác', null, '1.234,567'],
    ]), ctx)
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.planQty)).toEqual([1.235, 0.125, 1234.567])
    expect(parseGtMaterials(wb([[null, 'A', 'Lít', 'Khác', null, 12.3456]]), ctx).errors)
      .toEqual([{ row: 2, message: 'Kế hoạch không hợp lệ' }])
    expect(parseGtMaterials(wb([[null, 'A', 'Lít', 'Khác', null, '0,0005']]), ctx).errors)
      .toEqual([{ row: 2, message: 'Kế hoạch không hợp lệ' }])
  })

  it('reads text quantities strictly as vi-VN, the inverse of formatGtQty (AM3-9)', () => {
    const plan = (v: CellValue) => parseGtMaterials(wb([[null, 'A', 'Lít', 'Khác', null, v]]), ctx)
    expect(plan('2,125').rows[0].planQty).toBe(2.125)
    expect(plan('1.540').rows[0].planQty).toBe(1540)
    expect(plan('1,540').rows[0].planQty).toBe(1.54)
    expect(plan('1.234,567').rows[0].planQty).toBe(1234.567)
    expect(plan(' 12 ').rows[0].planQty).toBe(12)
    expect(plan(2125).rows[0].planQty).toBe(2125)
    for (const n of [2.125, 1540, 1234.567, 1234567.891, 0.5, 32, 99999999999.999]) {
      expect(plan(formatGtQty(n)).rows[0].planQty).toBe(n)
    }
    for (const bad of ['1.5', '1,2,3', '12.34', '1.2345', '2,1255', '-1', 'abc']) {
      expect(plan(bad).errors).toEqual([{ row: 2, message: 'Kế hoạch không hợp lệ' }])
    }
  })

  it('checks the plan before the thinner (server §2.7 order, AM3-6)', () => {
    expect(parseGtMaterials(wb([[null, 'Chì', 'Kg', 'Khác', 'GTA220', -1]]), ctx).errors)
      .toEqual([{ row: 2, message: 'Kế hoạch không hợp lệ' }])
    expect(parseGtMaterials(wb([[null, 'Sơn X', 'Lít', 'Sơn', 'GTA999', 'nhiều']]), ctx).errors)
      .toEqual([{ row: 2, message: 'Kế hoạch không hợp lệ' }])
  })

  it('finds the columns by their aliases', () => {
    const r = parseGtMaterials(wb([['X1', 'Đá', 'Kg', 'Khác', null, 5]], ['Mã vật tư', 'Vật tư', 'Đơn vị tính', 'Loại', 'Thinner', 'PMC dự kiến cấp']), ctx)
    expect(r.rows).toEqual([{ row: 2, code: 'X1', name: 'Đá', unit: 'Kg', grp: 'other', thinner: null, planQty: 5 }])
  })

  it('refuses the whole file on any row error, with the server’s texts (no «Dòng N: » prefix)', () => {
    const r = parseGtMaterials(wb([
      [null, null, 'Lít', 'Sơn', null, null],
      [null, 'Đá', 'Kg', 'Khác', null, null],
      [null, ' đá ', 'Kg', 'Khác', null, null],
      [null, 'Cát', null, 'Khác', null, null],
      [null, 'Sỏi', 'Kg', 'Gạch', null, null],
      ['x'.repeat(51), 'Gỗ', 'Kg', 'Khác', null, null],
      ['003.009.002.625', 'Thép', 'Kg', 'Khác', null, null],
      ['C1', 'Nhôm', 'Kg', 'Khác', null, null],
      ['c1', 'Đồng', 'Kg', 'Khác', null, null],
      [null, 'x'.repeat(201), 'Kg', 'Khác', null, null],
      [null, 'Kẽm', 'x'.repeat(21), 'Khác', null, null],
      [null, 'Chì', 'Kg', 'Khác', 'GTA220', null],
      [null, 'Sơn X', 'Lít', 'Sơn', 'GTA999', null],
      [null, 'Sơn Y', 'Lít', 'Sơn', 'Interzinc 52E, Grey', null],
      [null, 'Sơn Z', 'Lít', 'Sơn', null, -5],
      [null, 'Sơn W', 'Lít', 'Sơn', null, 'nhiều'],
      [null, 'Interbond 2340UPC, Pink', 'Lít', 'Sơn', null, 60],
    ]), ctx)
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([
      { row: 2, message: 'Thiếu tên vật tư' },
      { row: 4, message: 'Tên vật tư «đá» bị trùng trong file' },
      { row: 5, message: 'Thiếu đơn vị tính' },
      { row: 6, message: 'Nhóm phải là Sơn, Thinner, Dung môi hoặc Khác' },
      { row: 7, message: 'Mã vật tư tối đa 50 ký tự' },
      { row: 8, message: 'Mã vật tư «003.009.002.625» đã có' },
      { row: 10, message: 'Mã vật tư «c1» đã có' },
      { row: 11, message: 'Tên vật tư tối đa 200 ký tự' },
      { row: 12, message: 'Đơn vị tính tối đa 20 ký tự' },
      { row: 13, message: 'Chỉ sơn mới có thinner đi kèm' },
      { row: 14, message: 'Thinner «GTA999» không có trong danh sách thinner' },
      { row: 15, message: 'Thinner «Interzinc 52E, Grey» không có trong danh sách thinner' },
      { row: 16, message: 'Kế hoạch không hợp lệ' },
      { row: 17, message: 'Kế hoạch không hợp lệ' },
    ])
  })

  it('keeps a stored thinner that paints name, and does not take one the file turns into another group', () => {
    const r = parseGtMaterials(wb([
      [null, 'GTA220', 'Lít', 'Dung môi', null, null],
      [null, 'Sơn X', 'Lít', 'Sơn', 'GTA220', null],
    ]), ctx)
    expect(r.errors).toEqual([
      { row: 2, message: 'Vật tư đang là thinner của vật tư khác, không đổi nhóm được' },
      { row: 3, message: 'Thinner «GTA220» không có trong danh sách thinner' },
    ])
  })

  it('refuses a file without the header or above 2000 rows', () => {
    expect(parseGtMaterials(wb([], ['A', 'B']), ctx).errors).toEqual([
      { row: null, message: 'Không tìm thấy dòng tiêu đề có các cột: Tên, ĐVT, Nhóm' },
    ])
    const many = Array.from({ length: 2001 }, (_, i): CellValue[] => [null, `VT ${i}`, 'Kg', 'Khác', null, null])
    expect(parseGtMaterials(wb(many), ctx)).toMatchObject({ rows: [], rowCount: 2001, errors: [{ row: null, message: 'Tối đa 2000 vật tư một lần' }] })
  })
})

describe('previewGtMaterials', () => {
  it('counts new, changed and unchanged rows by normalised name', () => {
    const { rows } = parseGtMaterials(wb([
      [null, 'GTA220', 'Lít', 'Thinner', null, null],
      [null, 'Interzinc 52E, Grey', 'Lít', 'Sơn', 'gta220', null],
      [null, 'ACETONE', 'Lít', 'Dung môi', null, 3500],
      [null, 'Sơn mới', 'Lít', 'Sơn', null, 10],
    ]), ctx)
    const p = previewGtMaterials(rows, ctx)
    expect(p.counts).toEqual([{ label: 'thêm', value: 1 }, { label: 'sửa', value: 1 }, { label: 'không đổi', value: 2 }])
    expect(p.lines).toEqual([
      { key: 'skip:m-14', change: 'skipped', label: 'GTA220', from: null, to: null },
      { key: 'skip:m-01', change: 'skipped', label: 'Interzinc 52E, Grey', from: null, to: null },
      { key: 'chg:m-13', change: 'changed', label: 'ACETONE', from: 'Lít · Dung môi · 3.000', to: 'Lít · Dung môi · 3.500' },
      { key: 'add:5', change: 'added', label: 'Sơn mới', from: null, to: 'Lít · Sơn · 10' },
    ])
    expect(p.warnings).toEqual([])
    expect(p.notes).toEqual([])
  })

  it('keeps the stored value for a blank optional cell and sees another thinner or unit as a change', () => {
    const { rows } = parseGtMaterials(wb([
      ['003.009.001.006', 'Acetone', 'Lít', 'Dung môi', null, null],
      [null, 'Interzinc 52E, Grey', 'Lít', 'Sơn', 'GTA007', null],
      [null, 'GTA713', 'Can', 'Thinner', null, null],
    ]), ctx)
    expect(previewGtMaterials(rows, ctx).lines.map((l) => [l.key, l.change])).toEqual([
      ['skip:m-13', 'skipped'], ['chg:m-01', 'changed'], ['chg:m-16', 'changed'],
    ])
  })
})
