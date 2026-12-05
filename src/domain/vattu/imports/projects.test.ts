import { describe, expect, it } from 'vitest'
import { DIM_DUAN } from '../__fixtures__/dimDuAn'
import { makeContext, project } from '../__fixtures__/context'
import { diffProjects, parseProjects } from './projects'

const wb = (rows = DIM_DUAN.rows) => ({ sheets: [{ name: 'DIM_DuAN', rows }], images: [] })

describe('parseProjects', () => {
  it('reads every DIM_DuAN row with its dates', () => {
    const r = parseProjects(wb(), makeContext())
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.code)).toEqual(['LQJK', 'CPPJK', 'FM1', 'BAL2', 'LDV', 'F4', 'BB1_CPPTS', 'STTP2B'])
    expect(r.rows[3]).toEqual({
      row: 5,
      code: 'BAL2',
      name: 'BATICAL2',
      manager: 'NguyễnĐìnhPhương/HoàngAnhĐức',
      startDate: '2025-10-01',
      endDate: '2026-08-01',
    })
  })

  it('refuses a missing name or code, a bad date, end before start and a repeated code', () => {
    const rows = [
      DIM_DUAN.rows[0],
      ['A', 'X1', null, '01/05/2026', '01/04/2026'],
      [null, 'x1', null, 'sớm', null],
      ['B', null],
    ]
    const r = parseProjects(wb(rows), makeContext())
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([
      { row: 2, message: 'Ngày kết thúc phải sau ngày bắt đầu' },
      { row: 3, message: 'Thiếu Tên dự án' },
      { row: 3, message: 'Ngày bắt đầu: Ngày không hợp lệ: "sớm"' },
      { row: 3, message: 'Mã x1 lặp ở dòng 2, 3' },
      { row: 4, message: 'Thiếu Mã dự án' },
    ])
  })
})

describe('diffProjects', () => {
  it('updates manager and dates of a known code, keeps its name and says so (PRJ-4)', () => {
    const rows = parseProjects(wb(), makeContext()).rows
    const stored = [
      project('lqjk', { name: 'LQ Jacket cũ', manager: 'HàDuyThành', startDate: '2025-01-01', endDate: '2025-11-01' }),
      project('CPPJK', { name: 'CPP JACKET', manager: null, startDate: '2024-11-01', endDate: '2025-11-01' }),
    ]
    const d = diffProjects(rows, stored)
    expect(d.unchanged.map((x) => x.code)).toEqual(['LQJK'])
    expect(d.changed).toEqual([
      { row: rows[1], project: stored[1], fields: [{ field: 'Giám sát trưởng', from: null, to: 'VõAnhGiáp' }] },
    ])
    expect(d.added).toHaveLength(6)
    expect(d.warnings).toEqual([{ row: 2, message: 'Tên dự án giữ nguyên với mã đã có' }])
  })
})
