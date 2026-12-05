import { beforeAll, describe, expect, it } from 'vitest'
import YCDX_XML from '../__fixtures__/ycdx2675.xml?raw'
import { YCDX2675_CODES, YCDX2675_LINES } from '../__fixtures__/ycdx2675'
import { makeContext, material, project } from '../__fixtures__/context'
import { readRequestDocument } from '../../../lib/vattu/docx'
import type { LineProgress, Request, RequestLine } from '../types'
import { diffRequest, parseRequestDocument } from './pdx'
import type { DocContent, PdxParseResult } from './types'

const NUMBER = '2675-2026-YCDX-BB1 (CPP-TS DVTH)'
const MATERIALS = YCDX2675_LINES.map((l) => material(l.code, l.unit.trim()))
const PROJECTS = [project('BB1_CPPTS'), project('LDV'), project('FM1')]
const ctx = makeContext({ materials: MATERIALS, projects: PROJECTS })
let doc: DocContent

beforeAll(async () => {
  doc = await readRequestDocument(new Blob([YCDX_XML]))
})

const STAMP = { createdAt: '', createdByName: null, updatedAt: '', updatedByName: null }
const REQUEST: Request = { ...STAMP, id: 'r1', number: NUMBER, projectId: 'p:BB1_CPPTS', requestDate: '2026-04-24', approverName: null, note: null, sourceFile: null, historical: false }

/** The stored lines a first upload of `parsed` would have written. */
function storedLines(parsed: PdxParseResult): RequestLine[] {
  return parsed.lines.map((l) => ({
    ...STAMP, id: `l${l.seq}`, requestId: 'r1', materialId: l.materialId, seq: l.seq, qty: l.qty, qtyOnHand: l.qtyOnHand, needBy: l.needBy,
    purchaseStatus: 'requested', closed: false, closedAt: null, cancelled: false, ycxkNo: null, note: null, historical: false,
  }))
}

function progress(lineId: string, delivered: number): LineProgress {
  return { lineId, delivered, lastDeliveredOn: '2026-05-01', deliveryCount: delivered > 0 ? 1 : 0, putAway: 0, places: null }
}

/** The sample with its line table rows replaced. */
function withLines(edit: (rows: string[][]) => string[][]): DocContent {
  const tables = doc.tables.map((t) => t.map((r) => [...r]))
  tables[2] = [tables[2][0], ...edit(tables[2].slice(1))]
  return { ...doc, tables }
}

describe('parseRequestDocument (AC-5)', () => {
  it('reads Linh\'s sample: number, date, 29 lines with thousands quantities, project suggestion BB1 → BB1_CPPTS', () => {
    const r = parseRequestDocument(doc, ctx)
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
    expect(r.number).toBe(NUMBER)
    expect(r.requestDate).toBe('2026-04-24')
    expect(r.suggestedProjectId).toBe('p:BB1_CPPTS')
    expect(r.lines).toHaveLength(29)
    expect(r.lines.map((l) => l.code)).toEqual(YCDX2675_CODES)
    expect(r.lines[0]).toEqual({ row: 1, seq: 1, materialId: 'm:003.010.006.025', code: '003.010.006.025', unit: 'Cuộn', qty: 25, qtyOnHand: 0, needBy: '2026-05-15' })
    expect(r.lines[5].qty).toBe(1540)
    expect(r.lines[24].qty).toBe(10500)
    expect(r.lines.map((l) => l.seq)).toEqual(Array.from({ length: 29 }, (_, i) => i + 1))
  })

  it('takes the number after "Phiếu đề xuất số:" when no header cell has it, and "ngày DD/MM/YYYY"', () => {
    const r = parseRequestDocument({ ...doc, tables: doc.tables.slice(1) }, ctx)
    expect(r.number).toBe(NUMBER)
    expect(r.requestDate).toBe('2026-04-24')
  })

  it('suggests no project when the token matches none or several', () => {
    expect(parseRequestDocument(doc, makeContext({ materials: MATERIALS, projects: [project('LDV')] })).suggestedProjectId).toBeNull()
    const two = makeContext({ materials: MATERIALS, projects: [project('BB1_CPPTS'), project('bb1_x')] })
    expect(parseRequestDocument(doc, two).suggestedProjectId).toBeNull()
    const inactive = makeContext({ materials: MATERIALS, projects: [project('BB1_CPPTS'), project('BB1_OLD', { active: false })] })
    expect(parseRequestDocument(doc, inactive).suggestedProjectId).toBe('p:BB1_CPPTS')
    const onlyInactive = makeContext({ materials: MATERIALS, projects: [project('BB1_CPPTS', { active: false })] })
    expect(parseRequestDocument(doc, onlyInactive).suggestedProjectId).toBeNull()
  })

  it('refuses a repeated code, an unknown code and a unit that differs from the catalogue, writing nothing', () => {
    const dup = withLines((rows) => [...rows, ['30', 'x', '002.008.050 ', 'Cái', '0', '1', '15/05/2026']])
    expect(parseRequestDocument(dup, ctx).errors).toEqual([{ row: 30, message: 'Mã 002.008.050 lặp ở dòng 4, 30' }])
    const other = makeContext({ projects: PROJECTS, materials: MATERIALS.map((m) => (m.code === '003.010.022.088' ? { ...m, unit: 'Cái' } : m)).slice(1) })
    const r = parseRequestDocument(doc, other)
    expect(r.lines).toEqual([])
    expect(r.errors).toEqual([
      { row: 1, message: 'Mã 003.010.006.025 chưa có trong danh mục' },
      { row: 29, message: 'đơn vị Tấm khác danh mục (Cái)' },
    ])
  })

  it('warns about an inactive material (B26) and a number sharing its NNNN-YYYY-YCDX with another request (B15)', () => {
    const inactive = MATERIALS.map((m) => (m.code === '002.008.050' ? { ...m, active: false } : m))
    const twin = { ...REQUEST, id: 'r9', number: '2675-2026-YCDX-BB1_CPPTS (DVTH)' }
    const r = parseRequestDocument(doc, makeContext({ materials: inactive, projects: PROJECTS, requests: [twin, { ...REQUEST, number: ` ${NUMBER.toLowerCase()} ` }] }))
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([
      { row: 4, message: 'Vật tư 002.008.050 đã ngừng sử dụng' },
      { row: null, message: `Phiếu ${NUMBER} có cùng số đầu với phiếu đã có 2675-2026-YCDX-BB1_CPPTS (DVTH)` },
    ])
  })

  it('says what is missing when the document is not a request', () => {
    const r = parseRequestDocument({ paragraphs: ['Thư mời'], tables: [[['A', 'B']]] }, ctx)
    expect(r.errors).toEqual([
      { row: null, message: 'Không tìm thấy số phiếu đề xuất' },
      { row: null, message: 'Không tìm thấy ngày lập phiếu' },
      { row: null, message: 'Không tìm thấy bảng vật tư (cột Mã VTTB, Số lượng bổ sung)' },
    ])
  })
})

describe('diffRequest (PDX-3)', () => {
  it('a new number: every line is added', () => {
    const parsed = parseRequestDocument(doc, ctx)
    const d = diffRequest(parsed, { request: null, lines: [], progress: new Map() })
    expect(d.added).toHaveLength(29)
    expect(d.changed.length + d.removed.length + d.unchanged.length + d.errors.length).toBe(0)
  })

  it('re-uploading the same file changes nothing (AC-5 "không đổi")', () => {
    const parsed = parseRequestDocument(doc, ctx)
    const d = diffRequest(parsed, { request: REQUEST, lines: storedLines(parsed), progress: new Map() })
    expect(d.unchanged).toHaveLength(29)
    expect(d.added.length + d.changed.length + d.removed.length + d.errors.length).toBe(0)
  })

  it('reports qty / need-by changes, refuses qty below delivered, and blocks removing a delivered line', () => {
    const parsed = parseRequestDocument(doc, ctx)
    const stored = storedLines(parsed)
    const edited = parseRequestDocument(withLines((rows) => {
      const out = rows.slice(0, 27)
      out[0][5] = '30'
      out[1][6] = '20/05/2026'
      out[2][5] = '150'
      return out
    }), ctx)
    const d = diffRequest(edited, {
      request: REQUEST,
      lines: stored,
      progress: new Map([['l3', progress('l3', 180)], ['l28', progress('l28', 5)]]),
      materials: MATERIALS,
    })
    expect(d.changed.map((c) => [c.lineId, c.to.qty, c.to.needBy])).toEqual([
      ['l1', 30, '2026-05-15'],
      ['l2', 7, '2026-05-20'],
      ['l3', 150, '2026-05-15'],
    ])
    expect(d.removed).toEqual([{ lineId: 'l28', blocked: true }, { lineId: 'l29', blocked: false }])
    expect(d.errors).toEqual([
      { row: 3, message: 'Số lượng không được nhỏ hơn số đã giao (180)' },
      { row: null, message: 'Dòng 003.010.023.122 đã giao hàng, không bỏ được' },
    ])
  })

  it('a cancelled stored line of a material in the file comes back as added', () => {
    const parsed = parseRequestDocument(doc, ctx)
    const stored = storedLines(parsed).map((l) => (l.id === 'l1' ? { ...l, cancelled: true } : l))
    const d = diffRequest(parsed, { request: REQUEST, lines: stored, progress: new Map() })
    expect(d.added.map((l) => l.code)).toEqual(['003.010.006.025'])
    expect(d.unchanged).toHaveLength(28)
  })
})
