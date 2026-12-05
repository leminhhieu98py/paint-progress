import { describe, expect, it } from 'vitest'
import { FACT_REQUEST } from '../__fixtures__/factRequest'
import { makeContext, material, project, warehouse } from '../__fixtures__/context'
import type { Request } from '../types'
import type { CellValue } from './common'
import { parseRequestHistory } from './requestHistory'

const wb = (rows: CellValue[][] = FACT_REQUEST.rows) => ({ sheets: [{ name: 'FACT_Request', rows }], images: [] })
const MATERIALS = [
  material('003.004.002.008', 'Cái'),
  material('003.004.002.001', 'Cái'),
  material('003.004.006.038', 'Cái'),
  material('010.010.049', 'Cái'),
  material('002.001.007.148', 'Hộp'),
]
const WAREHOUSES = ['Kho CAM 1', 'Kho CAM 2', 'Kho công ty', 'Kho GG'].map((n) => warehouse(n))
const ctx = makeContext({ materials: MATERIALS, warehouses: WAREHOUSES })
const N1210 = '1210-2024-YCDX-BB1_CPPTS (DVTH)'
const N1856 = '1856-2025-YCDX-BB1_CPPTS (CPP-TS DVTH)'

function request(number: string): Request {
  return {
    id: `r:${number}`, number, projectId: 'p:BB1_CPPTS', requestDate: '2024-08-01', approverName: null, note: null, sourceFile: null,
    historical: true, createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
  }
}

describe('parseRequestHistory', () => {
  it('groups FACT_Request rows into requests, reading text delivery dates and blank places', () => {
    const r = parseRequestHistory(wb(), ctx)
    expect(r.errors).toEqual([])
    expect(r.rowCount).toBe(6)
    expect(r.rows.map((q) => [q.number, q.projectCode, q.requestDate, q.lines.length])).toEqual([
      [N1210, 'BB1_CPPTS', '2024-08-01', 3],
      [N1856, 'BB1_CPPTS', '2024-08-01', 2],
    ])
    expect(r.rows[0].lines[0]).toEqual({
      row: 2,
      materialId: 'm:003.004.002.008',
      unit: 'Cái',
      qty: 13,
      needBy: '2024-09-25',
      ycxkNo: '3296/2025/YCXK-BB1-DVTH',
      note: null,
      deliveries: [{ row: 2, deliveredOn: '2024-09-28', qty: 11, warehouseId: 'w:Kho CAM 1' }],
    })
    expect(r.rows[1].lines[0].deliveries).toEqual([])
    expect(r.rows[1].lines[1].deliveries).toEqual([{ row: 6, deliveredOn: '2025-08-02', qty: 9, warehouseId: 'w:Kho CAM 2' }])
  })

  it('merges a repeated (phiếu, mã) with a warning: qty summed, earliest need-by, every delivery kept (B14)', () => {
    const r = parseRequestHistory(wb(), ctx)
    const merged = r.rows[0].lines[2]
    expect(merged).toMatchObject({ row: 4, qty: 24, needBy: '2024-09-21', ycxkNo: '3296/2025/YCXK-BB1-DVTH' })
    expect(merged.deliveries).toEqual([{ row: 4, deliveredOn: '2024-09-28', qty: 17, warehouseId: 'w:Kho GG' }])
    expect(r.warnings).toEqual([{ row: 7, message: `Mã 003.004.006.038 lặp trong phiếu ${N1210}, đã gộp (dòng 4, 7)` }])
  })

  it('lists unknown project codes for the "Mã dự án lạ" step instead of refusing them (C17)', () => {
    expect(parseRequestHistory(wb(), ctx).unknownProjectCodes).toEqual(['BB1_CPPTS'])
    const known = makeContext({ materials: MATERIALS, warehouses: WAREHOUSES, projects: [project('bb1_cppts')] })
    expect(parseRequestHistory(wb(), known).unknownProjectCodes).toEqual([])
  })

  it('lists unknown warehouse names once, as one error', () => {
    const extra = [...FACT_REQUEST.rows, ['BB1_CPPTS', 'X-1', '01/08/2024', '010.010.049', null, 'Cái', 1, null, '01/09/2024', 1, null, 'Kho CAM 2']]
    const r = parseRequestHistory(wb(extra), makeContext({ materials: MATERIALS, warehouses: WAREHOUSES.filter((w) => w.name !== 'Kho CAM 2') }))
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([{ row: null, message: 'Kho chưa có: Kho CAM 2' }])
  })

  it('refuses an unknown code, a unit that differs from the catalogue and a delivery without its date (C19)', () => {
    const H = FACT_REQUEST.rows[0]
    const r = parseRequestHistory(wb([
      H,
      ['BB1_CPPTS', 'X-1', '01/08/2024', '999.1', null, 'Cái', 1],
      ['BB1_CPPTS', 'X-1', '01/08/2024', '002.001.007.148', null, 'Cái', 1],
      ['BB1_CPPTS', 'X-1', '01/08/2024', '010.010.049', null, 'Cái', 1, null, null, 1],
      ['BB2', 'X-1', '02/08/2024', '003.004.002.001', null, 'Cái', 1],
    ]), ctx)
    expect(r.errors).toEqual([
      { row: 2, message: 'Mã 999.1 chưa có trong danh mục' },
      { row: 3, message: 'đơn vị Cái khác danh mục (Hộp)' },
      { row: 4, message: 'Thiếu Ngày giao hàng thực tế' },
      { row: 5, message: 'Phiếu X-1 có Mã dự án khác ở dòng 2' },
      { row: 5, message: 'Phiếu X-1 có Ngày lập phiếu đề xuất khác ở dòng 2' },
    ])
  })

  it('skips requests whose number exists (CR-10) and warns about a same-prefix number (B15)', () => {
    const r = parseRequestHistory(wb(), makeContext({
      materials: MATERIALS,
      warehouses: WAREHOUSES,
      requests: [request(' 1856-2025-ycdx-BB1_CPPTS  (CPP-TS DVTH)'), request('1210-2024-YCDX-BB1 (DVTH)')],
    }))
    expect(r.rows.map((q) => q.number)).toEqual([N1210])
    expect(r.notes).toEqual(['1 phiếu đã có, bỏ qua'])
    expect(r.warnings).toContainEqual({ row: 2, message: `Phiếu ${N1210} có cùng số đầu với phiếu đã có 1210-2024-YCDX-BB1 (DVTH)` })
  })

  it('refuses a request or delivery dated after today; a future Thời hạn cung cấp is fine', () => {
    const rows = FACT_REQUEST.rows.slice(0, 3).map((x) => [...x])
    rows[1][2] = '06/12/2026'
    rows[2][2] = '06/12/2026'
    rows[2][8] = '07/12/2026'
    rows[2][7] = '31/12/2027'
    const r = parseRequestHistory(wb(rows), ctx)
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([
      { row: 2, message: 'Ngày lập phiếu đề xuất: Không nhập được ngày trong tương lai (06/12/2026)' },
      { row: 3, message: 'Ngày lập phiếu đề xuất: Không nhập được ngày trong tương lai (06/12/2026)' },
      { row: 3, message: 'Ngày giao hàng thực tế: Không nhập được ngày trong tương lai (07/12/2026)' },
    ])
    const fine = FACT_REQUEST.rows.slice(0, 2).map((x) => [...x])
    fine[1][7] = '31/12/2027'
    expect(parseRequestHistory(wb(fine), ctx).errors).toEqual([])
  })
})
