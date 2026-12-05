import { describe, expect, it } from 'vitest'
import { FACT_BUDGET } from '../__fixtures__/factBudget'
import { makeContext, material, project } from '../__fixtures__/context'
import type { BudgetLine } from './_contractTypes'
import { diffBudget, parseBudget } from './budget'

const wb = (rows = FACT_BUDGET.rows) => ({ sheets: [{ name: 'FACT_Budget', rows }], images: [] })
const HEADER = FACT_BUDGET.rows[0]
const MATERIALS = [
  material('003.001.004.105', 'Viên'),
  material('003.010.018.077', 'Cuộn'),
  material('003.010.018.022', 'Cuộn'),
  material('003.010.018.030', 'Cuộn'),
  material('003.010.018.068', 'Cuộn'),
]
const ctx = makeContext({ projects: [project('BB1_CPPTS'), project('LDV')], materials: MATERIALS })

function line(projectCode: string, code: string, qty: number, extra: Partial<BudgetLine> = {}): BudgetLine {
  return {
    id: `b:${projectCode}:${code}`, projectId: `p:${projectCode}`, materialId: `m:${code}`, qty, note: null, removedAt: null,
    createdAt: '', createdByName: null, updatedAt: '', updatedByName: null, ...extra,
  }
}

describe('parseBudget', () => {
  it('reads the FACT_Budget fixture, rounding to 2 decimals with a note', () => {
    const r = parseBudget(wb(), ctx, 'replace')
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.qty)).toEqual([309.4, 41.25, 206.27, 206.27, 113.45])
    expect(r.rows[1]).toEqual({ row: 3, projectId: 'p:BB1_CPPTS', materialId: 'm:003.010.018.077', unit: 'Cuộn', qty: 41.25, note: null })
    expect(r.notes).toEqual(['4 dòng làm tròn 2 chữ số'])
  })

  it('refuses a unit that differs from the catalogue (Q6)', () => {
    const other = makeContext({ projects: [project('BB1_CPPTS')], materials: [material('003.001.004.105', 'Cái'), ...MATERIALS.slice(1)] })
    const r = parseBudget(wb(), other, 'replace')
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([{ row: 2, message: 'đơn vị Viên khác danh mục (Cái)' }])
  })

  it('refuses an unknown project, an unknown code, a negative qty and a repeated (project, code)', () => {
    const rows = [
      HEADER,
      ['XYZ', 'VTTH', '003.001.004.105', null, 'Viên', 1],
      ['BB1_CPPTS', 'VTTH', '999.999', null, 'Cái', 1],
      ['BB1_CPPTS', 'VTTH', '003.010.018.077', null, 'Cuộn', -2],
      ['bb1_cppts', 'VTTH', '003.010.018.022', null, 'Cuộn', 3],
      ['BB1_CPPTS ', 'VTTH', '003.010.018.022', null, 'cuộn', '4'],
    ]
    const r = parseBudget(wb(rows), ctx, 'replace')
    expect(r.errors).toEqual([
      { row: 2, message: 'Mã dự án XYZ chưa có' },
      { row: 3, message: 'Mã 999.999 chưa có trong danh mục' },
      { row: 4, message: 'Số lượng dự trù phải ≥ 0' },
      { row: 6, message: 'Trùng dự án và mã vật tư với dòng 5' },
    ])
  })

  it('needs a quantity in Plan, skips a blank one in Update Plan', () => {
    const rows = [HEADER, ['BB1_CPPTS', 'VTTH', '003.010.018.022', null, 'Cuộn', null], ['LDV', 'VTTH', '003.010.018.022', null, 'Cuộn', 0, 'dự phòng']]
    expect(parseBudget(wb(rows), ctx, 'replace').errors).toEqual([{ row: 2, message: 'Thiếu Số lượng dự trù' }])
    const u = parseBudget(wb(rows), ctx, 'update')
    expect(u.errors).toEqual([])
    expect(u.warnings).toEqual([{ row: 2, message: 'Không có Số lượng dự trù, bỏ qua' }])
    expect(u.rows).toEqual([{ row: 3, projectId: 'p:LDV', materialId: 'm:003.010.018.022', unit: 'Cuộn', qty: 0, note: 'dự phòng' }])
  })
})

describe('diffBudget', () => {
  const rows = parseBudget(wb(), ctx, 'replace').rows
  const lines = [
    line('BB1_CPPTS', '003.001.004.105', 309.4),
    line('BB1_CPPTS', '003.010.018.077', 40),
    line('BB1_CPPTS', '003.010.018.022', 1, { removedAt: '2026-11-01T00:00:00Z' }),
    line('BB1_CPPTS', '003.999', 5),
    line('LDV', '003.999', 7),
  ]

  it('Plan: lines of the file\'s projects that the file lacks are removed; a removed line comes back as added', () => {
    const d = diffBudget(rows, lines, 'replace')
    expect(d.unchanged.map((x) => x.row)).toEqual([2])
    expect(d.changed).toEqual([{ row: rows[1], line: lines[1], fields: [{ field: 'Số lượng dự trù', from: 40, to: 41.25 }] }])
    expect(d.added.map((x) => x.row)).toEqual([4, 5, 6])
    expect(d.removed).toEqual([lines[3]])
  })

  it('Update Plan removes nothing', () => {
    expect(diffBudget(rows, lines, 'update').removed).toEqual([])
  })
})
