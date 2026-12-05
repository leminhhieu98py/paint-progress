import { describe, expect, it } from 'vitest'
import {
  buildIssueRows, currentLines, filterCount, filterIssueRows, NO_FILTERS, personNames, type IssueData,
} from './issueRows'
import {
  asset, batch, issue, issueLine, location, masters, material, project, warehouse,
} from './issueFixtures'

const SON = material('SON01', 'Lít', 'VTTH_SON', { name: 'Sơn lót' })
const KHOAN = material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' })
const M = masters({
  materials: [SON, KHOAN],
  projects: [project('LDV', 'Lạc Đà Vàng'), project('BB1', 'Bến Bè')],
  warehouses: [warehouse('Kho A')],
  locations: [location('w:Kho A', 'Kệ 1')],
})
const KH1 = asset('KH-01', KHOAN.id, { status: 'issued' })
const LOOSE = asset('MQL-9', null, { name: 'Máy mài cũ', unit: 'Bộ', status: 'issued' })
const AN = { employeeId: 'e1', profileId: null, name: 'An' }
const BINH = { employeeId: 'e2', profileId: null, name: 'Bình' }

const DATA: IssueData = {
  issues: [
    issue('i1', 'p:LDV', '2026-12-01', { requester: AN, receiver: BINH, usageLocationName: 'Xưởng 1', usageLocationId: 'u1' }),
    issue('i2', 'p:BB1', '2026-12-03', { receiver: AN, editedAt: '2026-12-04T00:00:00Z' }),
    issue('i3', 'p:LDV', '2026-12-02', {
      cancelled: true, cancelReason: 'Nhập nhầm', createdAt: '2026-12-02T00:00:00.5+00:00',
      editedAt: '2026-12-02T05:00:00.123456+00:00',
    }),
  ],
  lines: [
    issueLine('x1', 'i1', 1, SON.id, 2.5, { warehouseId: 'w:Kho A', locationId: 'l:Kệ 1', batchId: 'b1', stockBefore: 10, stockAfter: 7.5, outsideBudget: true }),
    issueLine('x2', 'i1', 2, KHOAN.id, 1, { warehouseId: 'w:Kho A', assetId: KH1.id }),
    // An edit cancelled x3 and wrote x4 (C12).
    issueLine('x3', 'i2', 1, SON.id, 9, { cancelled: true, replacedBy: 'x4' }),
    issueLine('x4', 'i2', 1, SON.id, 4, { createdAt: '2026-12-04T00:00:00Z' }),
    issueLine('x5', 'i2', 2, null, 1, { assetId: LOOSE.id, createdAt: '2026-12-04T00:00:00Z' }),
    // A cancelled issue: the lines its last edit wrote (stamped with its edited_at, to the microsecond) stay in,
    // the ones that edit replaced -- and one a microsecond off -- stay out.
    issueLine('x6', 'i3', 1, SON.id, 1, { cancelled: true, createdAt: '2026-12-02T00:00:00.5+00:00' }),
    issueLine('x7', 'i3', 1, SON.id, 3, { cancelled: true, createdAt: '2026-12-02T05:00:00.123456+00:00' }),
    issueLine('x8', 'i3', 2, SON.id, 1, { cancelled: true, createdAt: '2026-12-02T05:00:00.123457+00:00' }),
  ],
  batches: [batch('b1', SON.id, 'L-01', '2027-03-31')],
  assets: [KH1, LOOSE],
}

describe('buildIssueRows (ISS-5: one row per line)', () => {
  const rows = buildIssueRows(DATA, M)

  it('lists the lines each issue holds now, newest issue first', () => {
    expect(rows.map((r) => r.key)).toEqual(['x4', 'x5', 'x7', 'x1', 'x2'])
  })

  it('says where a line came from, its batch or Mã quản lý, and what it is', () => {
    const [x4, x5, x7, x1, x2] = rows
    expect(x1).toMatchObject({ code: 'SON01', name: 'Sơn lót', unit: 'Lít', place: 'Kho A / Kệ 1', lot: 'L-01 · HSD 31/03/2027', status: null })
    expect(x2).toMatchObject({ code: 'KHOAN', name: 'Máy khoan', lot: 'KH-01', place: 'Kho A' })
    expect(x5).toMatchObject({ code: null, name: 'Máy mài cũ', unit: 'Bộ', lot: 'MQL-9', place: null })
    expect(x4.status).toBe('Đã sửa')
    expect(x7.status).toBe('Đã huỷ')
    expect(x1.projectLabel).toBe('Lạc Đà Vàng (LDV)')
  })
})

describe('currentLines (M-3)', () => {
  it('keeps the lines of a cancelled issue never edited: those stamped with its created_at', () => {
    const i = issue('i9', 'p:LDV', '2026-12-02', { cancelled: true, createdAt: '2026-12-02T01:02:03.000001+00:00' })
    const lines = [
      issueLine('y1', 'i9', 1, SON.id, 1, { cancelled: true, createdAt: '2026-12-02T01:02:03.000001+00:00' }),
      issueLine('y2', 'i9', 2, SON.id, 1, { cancelled: true, createdAt: '2026-12-02T01:02:03.000002+00:00' }),
    ]
    expect(currentLines(i, lines).map((l) => l.id)).toEqual(['y1'])
  })
})

describe('filterIssueRows', () => {
  const rows = buildIssueRows(DATA, M)
  const keys = (f: Partial<typeof NO_FILTERS>) => filterIssueRows(rows, { ...NO_FILTERS, ...f }).map((r) => r.key)

  it('filters by project, code / name / Mã quản lý, day range, group and usage location', () => {
    expect(keys({ projectId: 'p:BB1' })).toEqual(['x4', 'x5'])
    expect(keys({ search: 'son lot' })).toEqual(['x4', 'x7', 'x1'])
    expect(keys({ search: 'mql-9' })).toEqual(['x5'])
    expect(keys({ from: '2026-12-02', to: '2026-12-02' })).toEqual(['x7'])
    expect(keys({ group: 'CCDC' })).toEqual(['x2'])
    expect(keys({ usageLocationId: 'u1' })).toEqual(['x1', 'x2'])
  })

  it('filters by Người đề nghị, Người cấp, Người nhận by name', () => {
    expect(keys({ requester: 'An' })).toEqual(['x1', 'x2'])
    expect(keys({ receiver: 'An' })).toEqual(['x4', 'x5'])
    expect(keys({ issuer: 'An' })).toEqual([])
  })

  it('counts the filters set', () => {
    expect(filterCount(NO_FILTERS)).toBe(0)
    expect(filterCount({ ...NO_FILTERS, projectId: 'p', from: '2026-12-01', receiver: 'An' })).toBe(3)
  })
})

describe('personNames', () => {
  it('lists each stored name once, in order', () => {
    expect(personNames(DATA.issues, 'receiver')).toEqual(['An', 'Bình'])
    expect(personNames(DATA.issues, 'issuer')).toEqual([])
  })
})
