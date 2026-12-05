import { describe, expect, it } from 'vitest'
import type { PdxLine, PdxParseResult } from '../../../domain/vattu/imports/types'
import { line, material, progress, project, request } from './requestFixtures'
import { findRequest, initialProjectId, projectConflict, projectWarning, reviewRequest } from './pdxReview'

const NUMBER = '2675-2026-YCDX-BB1 (CPP-TS DVTH)'
const MATERIALS = [material('VT01', 'Cái'), material('VT02', 'Lít'), material('VT03', 'Bộ')]
const PROJECTS = [project('BB1_CPPTS', 'BlockB1'), project('LDV', 'Lạc Đà Vàng')]

const pdxLine = (seq: number, code: string, unit: string, qty: number, needBy: string | null = '2026-05-15'): PdxLine => ({
  row: seq, seq, materialId: `m:${code}`, code, unit, qty, qtyOnHand: 0, needBy,
})

const PARSED: PdxParseResult = {
  number: NUMBER,
  requestDate: '2026-04-24',
  suggestedProjectId: 'p:BB1_CPPTS',
  lines: [pdxLine(1, 'VT01', 'Cái', 25), pdxLine(2, 'VT02', 'Lít', 1540)],
  errors: [],
  warnings: [],
}

const STORED = request('r1', NUMBER, 'p:BB1_CPPTS', '2026-04-24')
const storedLines = () => PARSED.lines.map((l) => line(`l${l.seq}`, 'r1', l.materialId, l.seq, l.qty, {
  qtyOnHand: l.qtyOnHand, needBy: l.needBy,
}))

describe('findRequest (B15)', () => {
  it('matches a stored number trimmed, spaces collapsed and case-folded', () => {
    expect(findRequest(' 2675-2026-ycdx-BB1  (CPP-TS DVTH) ', [STORED])).toBe(STORED)
    expect(findRequest('2676-2026-YCDX-BB1', [STORED])).toBeNull()
  })
})

describe('initialProjectId (C5)', () => {
  it('keeps the project chosen before the file', () => {
    expect(initialProjectId('p:LDV', PARSED, null)).toBe('p:LDV')
  })

  it('fills an empty choice with the stored request\'s project, else the suggestion', () => {
    expect(initialProjectId(null, PARSED, request('r9', NUMBER, 'p:LDV', '2026-04-24'))).toBe('p:LDV')
    expect(initialProjectId(null, PARSED, null)).toBe('p:BB1_CPPTS')
    expect(initialProjectId(null, { ...PARSED, suggestedProjectId: null }, null)).toBeNull()
  })
})

describe('projectWarning (C5)', () => {
  it('warns when the number\'s project token does not start the chosen project\'s code', () => {
    expect(projectWarning(NUMBER, PROJECTS[1])).toBe('Số phiếu mang mã BB1, không khớp dự án đã chọn Lạc Đà Vàng (LDV)')
  })

  it('is quiet when it matches, when nothing is chosen, or when the number has no token', () => {
    expect(projectWarning(NUMBER, PROJECTS[0])).toBeNull()
    expect(projectWarning(NUMBER, null)).toBeNull()
    expect(projectWarning('PDX-15', PROJECTS[1])).toBeNull()
  })
})

describe('projectConflict (B32)', () => {
  it('refuses a stored number of another project, naming it', () => {
    expect(projectConflict(STORED, 'p:LDV', PROJECTS)).toBe(`Phiếu ${NUMBER} đã thuộc dự án khác (BlockB1 (BB1_CPPTS))`)
  })

  it('accepts the same project, a new number, or no choice yet', () => {
    expect(projectConflict(STORED, 'p:BB1_CPPTS', PROJECTS)).toBeNull()
    expect(projectConflict(null, 'p:LDV', PROJECTS)).toBeNull()
    expect(projectConflict(STORED, null, PROJECTS)).toBeNull()
  })
})

describe('reviewRequest (PDX-3)', () => {
  const ctx = (lines = storedLines(), progressList = [progress('l1', 0)]) => ({
    requests: [STORED], lines, progress: progressList, materials: MATERIALS,
  })

  it('adds every line of a new number', () => {
    const r = reviewRequest(PARSED, { requests: [], lines: [], progress: [], materials: MATERIALS })
    expect(r.existing).toBeNull()
    expect(r.unchanged).toBe(false)
    expect(r.errors).toEqual([])
    expect(r.preview.counts).toEqual([{ label: 'thêm', value: 2 }])
    expect(r.preview.lines.map((l) => [l.change, l.label, l.from, l.to])).toEqual([
      ['added', 'VT01 · Tên VT01', null, '25 Cái · cần 15/05/2026'],
      ['added', 'VT02 · Tên VT02', null, '1.540 Lít · cần 15/05/2026'],
    ])
    expect(r.preview.consequences).toEqual([`Tạo phiếu ${NUMBER} với 2 dòng`])
  })

  it('says "không đổi" for a re-upload of the same file (AC-5)', () => {
    const r = reviewRequest(PARSED, ctx())
    expect(r.existing).toBe(STORED)
    expect(r.unchanged).toBe(true)
    expect(r.preview.counts).toEqual([
      { label: 'thêm', value: 0 }, { label: 'sửa', value: 0 }, { label: 'huỷ', value: 0, tone: 'warn' },
      { label: 'không đổi', value: 2 },
    ])
    expect(r.preview.lines).toEqual([])
    expect(r.preview.notes).toEqual([`Phiếu ${NUMBER} không đổi`])
  })

  it('lists added, changed and cancelled lines of a re-upload', () => {
    const parsed = { ...PARSED, lines: [pdxLine(1, 'VT01', 'Cái', 30), pdxLine(2, 'VT03', 'Bộ', 2, null)] }
    const r = reviewRequest(parsed, ctx())
    expect(r.unchanged).toBe(false)
    expect(r.errors).toEqual([])
    expect(r.preview.counts.map((c) => c.value)).toEqual([1, 1, 1, 0])
    expect(r.preview.lines.map((l) => [l.change, l.label, l.from, l.to])).toEqual([
      ['added', 'VT03 · Tên VT03', null, '2 Bộ'],
      ['changed', 'VT01 · Tên VT01', '25 Cái · cần 15/05/2026', '30 Cái · cần 15/05/2026'],
      ['cancelled', 'VT02 · Tên VT02', '1.540 Lít · cần 15/05/2026', 'Huỷ dòng'],
    ])
    expect(r.preview.consequences).toEqual([`Cập nhật phiếu ${NUMBER}`, '1 dòng không còn trong file sẽ bị huỷ'])
  })

  it('blocks removing a line with deliveries and a quantity below the delivered one', () => {
    const parsed = { ...PARSED, lines: [pdxLine(1, 'VT01', 'Cái', 3)] }
    const r = reviewRequest(parsed, ctx(storedLines(), [progress('l1', 5), progress('l2', 2)]))
    expect(r.errors.map((e) => e.message)).toEqual([
      'Số lượng không được nhỏ hơn số đã giao (5)',
      'Dòng VT02 đã giao hàng, không bỏ được',
    ])
  })
})
