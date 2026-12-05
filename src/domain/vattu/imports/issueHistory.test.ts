import { describe, expect, it } from 'vitest'
import { FACT_CAP_PHAT } from '../__fixtures__/factCapPhat'
import { makeContext, material, person, project } from '../__fixtures__/context'
import type { CellValue } from './common'
import { parseIssueHistory, previewPeople } from './issueHistory'

const wb = (rows: CellValue[][] = FACT_CAP_PHAT.rows) => ({ sheets: [{ name: 'FACT_CapPhat', rows }], images: [] })
const MATERIALS = [
  material('010.009.016', 'Cái', 'BHLD'),
  material('003.010.003.096', 'Cuộn'),
  material('010.007.089', 'Đôi', 'BHLD'),
  material('003.009.009.098', 'Hộp'),
]
const ctx = makeContext({ materials: MATERIALS })
const H = FACT_CAP_PHAT.rows[0]

describe('parseIssueHistory', () => {
  it('makes one issue per (project, date, requester, issuer, receiver)', () => {
    const r = parseIssueHistory(wb(), ctx)
    expect(r.errors).toEqual([])
    expect(r.rowCount).toBe(6)
    expect(r.rows.map((i) => [i.issuedOn, i.lines.map((l) => l.row)])).toEqual([
      ['2025-04-08', [2, 3, 4]],
      ['2025-04-12', [5, 6, 7]],
    ])
    expect(r.rows[0]).toMatchObject({
      projectCode: 'BB1_CPPTS',
      requesterName: 'Phạm Văn Phi',
      issuerName: 'Nguyễn Nhật Tân',
      receiverName: 'Trần Thanh Sơn',
    })
    expect(r.rows[0].lines[0]).toEqual({ row: 2, materialId: 'm:010.009.016', unit: 'Cái', qty: 15 })
  })

  it('ignores a filled Số lượng hoàn trả with a warning', () => {
    expect(parseIssueHistory(wb(), ctx).warnings).toEqual([{ row: 4, message: 'Số lượng hoàn trả bị bỏ qua' }])
  })

  it('groups names case- and space-blind, and lists unknown project codes', () => {
    const rows = [H, ...FACT_CAP_PHAT.rows.slice(1, 3)]
    rows[2] = [...rows[2]]
    rows[2][10] = ' trần thanh sơn'
    const r = parseIssueHistory(wb(rows), ctx)
    expect(r.rows).toHaveLength(1)
    expect(r.unknownProjectCodes).toEqual(['BB1_CPPTS'])
    expect(parseIssueHistory(wb(), makeContext({ materials: MATERIALS, projects: [project('BB1_CPPTS')] })).unknownProjectCodes).toEqual([])
  })

  it('refuses an unknown code, a unit that differs from the catalogue, a missing date or quantity', () => {
    const r = parseIssueHistory(wb([
      H,
      ['BB1_CPPTS', '08/04/2025', '999.1', null, 'Cái', 1],
      ['BB1_CPPTS', '08/04/2025', '010.009.016', null, 'Tấm', 1],
      ['BB1_CPPTS', null, '010.009.016', null, 'Cái', null],
    ]), ctx)
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([
      { row: 2, message: 'Mã 999.1 chưa có trong danh mục' },
      { row: 3, message: 'đơn vị Tấm khác danh mục (Cái)' },
      { row: 4, message: 'Thiếu Ngaycapphat' },
      { row: 4, message: 'Thiếu Số lượng cấp phát' },
    ])
  })
})

describe('previewPeople', () => {
  it('splits names into employees (also "MC… - Name"), accounts, and employees to create', () => {
    const people = [
      person('employee', 'MC004541 - Trần Thanh Sơn'),
      person('account', 'Nguyễn Nhật Tân'),
      person('employee', 'Bùi Ngọc Tài'),
    ]
    const p = previewPeople(['Phạm Văn Phi', 'Nguyễn Nhật Tân', 'Trần Thanh Sơn', 'trần thanh sơn', 'MC9 - Bùi Ngọc Tài', '  ', 'phạm văn phi'], people)
    expect(p.matched).toEqual([
      { name: 'Trần Thanh Sơn', person: people[0] },
      { name: 'MC9 - Bùi Ngọc Tài', person: people[2] },
    ])
    expect(p.accounts).toEqual([{ name: 'Nguyễn Nhật Tân', person: people[1] }])
    expect(p.toCreate).toEqual(['Phạm Văn Phi'])
  })
})

describe('parseIssueHistory dates and people', () => {
  it('refuses an issue dated after today', () => {
    const rows = [H, [...FACT_CAP_PHAT.rows[1]]]
    rows[1][1] = '06/12/2026'
    expect(parseIssueHistory(wb(rows), ctx).errors).toEqual([
      { row: 2, message: 'Ngaycapphat: Không nhập được ngày trong tương lai (06/12/2026)' },
    ])
  })

  it('refuses a name that matches more than one person, as the server does', () => {
    const people = [person('employee', 'MC1 - Trần Thanh Sơn'), person('employee', 'MC2 - Trần Thanh Sơn')]
    const r = parseIssueHistory(wb([H, FACT_CAP_PHAT.rows[1]]), { ...ctx, people })
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([{ row: 2, message: 'tên "Trần Thanh Sơn" khớp nhiều người' }])
  })

  it('previews a "<code> - Name" as new when the only namesake carries another code (R-PERSONCODE)', () => {
    const people = [person('employee', 'MC1 - Trần Thanh Sơn')]
    expect(previewPeople(['MC2 - Trần Thanh Sơn'], people).toCreate).toEqual(['MC2 - Trần Thanh Sơn'])
  })
})
