import {
  codeKey,
  requestNumberKey,
  requestPrefix,
  type DayKey,
  type LineProgress,
  type Material,
  type Request,
  type RequestLine,
} from './_contractTypes'
import {
  cellAt,
  checkMaterial,
  dataRows,
  findHeader,
  formatQtyText,
  indexBy,
  nfcText,
  noteFirst,
  parseDayCell,
  readDay,
  readQty,
  textCell,
  type ImportIssue,
  type SheetRows,
  type VtColumn,
  type VtImportContext,
} from './common'
import type { DocContent, PdxLine, PdxParseResult, RequestDiff } from './types'

/**
 * Đề xuất mua upload (PDX-2, PDX-3, B14, B15, B26, Q20-Q22): the text of a
 * purchase-request document (`lib/vattu/docx.ts`) into its number, date,
 * suggested project and lines. Files are always complete (Q20), so every
 * line must name a catalogue code with the catalogue's unit, else nothing is
 * imported. A re-upload of a number is shown as a diff per material.
 */

export const PDX_LINE_COLUMNS = {
  stt: { label: 'STT', aliases: ['TT'] },
  name: { label: 'Tên VTTB', aliases: ['Tên TTTB', 'Tên vật tư'] },
  code: { label: 'Mã VTTB', aliases: ['Mã vật tư'], required: true },
  unit: { label: 'Đơn vị', aliases: ['ĐVT', 'Đơn vị tính'] },
  qtyOnHand: { label: 'Số lượng hiện có', aliases: [] },
  qty: { label: 'Số lượng bổ sung', aliases: [], required: true },
  needBy: { label: 'Thời hạn cung cấp', aliases: [] },
} satisfies Record<string, VtColumn>

const C = PDX_LINE_COLUMNS

/** Every table cell, then every paragraph: where the header facts are looked for, in that order. */
function texts(doc: DocContent): string[] {
  return [...doc.tables.flatMap((t) => t.flatMap((r) => r)), ...doc.paragraphs]
}

/** "Số 2675-…" in a header cell, else the text after "Phiếu đề xuất số:" (up to " ngày …"). */
function findNumber(doc: DocContent): string | null {
  for (const cell of doc.tables.flatMap((t) => t.flatMap((r) => r))) {
    const m = /^Số\s*[:.]?\s*(\d.*)$/u.exec(cell.trim())
    if (m) return m[1].trim()
  }
  for (const text of texts(doc)) {
    const m = /Phiếu đề xuất số\s*:\s*(.+?)(?:\s+ngày\s.*)?$/iu.exec(text)
    if (m && m[1].trim() !== '') return m[1].trim()
  }
  return null
}

/** "ngày DD tháng MM năm YYYY" or "ngày DD/MM/YYYY". */
function findDate(doc: DocContent): DayKey | null {
  for (const text of texts(doc)) {
    const m = /ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(\d{4})/iu.exec(text)
      ?? /ngày\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/iu.exec(text)
    if (!m) continue
    const parsed = parseDayCell(`${m[1]}/${m[2]}/${m[3]}`)
    if (parsed && 'day' in parsed) return parsed.day
  }
  return null
}

/** The one project whose code starts with the token after "YCDX-" (BB1 → BB1_CPPTS), else null (Q21). */
function suggestProject(number: string, ctx: VtImportContext): string | null {
  const m = /YCDX-([\p{L}\p{N}_]+)/iu.exec(number)
  if (!m) return null
  const token = codeKey(m[1])
  const hits = ctx.projects.filter((p) => codeKey(p.code).startsWith(token))
  return hits.length === 1 ? hits[0].id : null
}

export function parseRequestDocument(doc: DocContent, ctx: VtImportContext): PdxParseResult {
  const errors: ImportIssue[] = []
  const warnings: ImportIssue[] = []
  const number = findNumber(doc)
  if (number === null) errors.push({ row: null, message: 'Không tìm thấy số phiếu đề xuất' })
  const requestDate = findDate(doc)
  if (requestDate === null) errors.push({ row: null, message: 'Không tìm thấy ngày lập phiếu' })
  const tables: SheetRows[] = doc.tables.map((rows, i) => ({ name: `Bảng ${i + 1}`, rows }))
  const found = findHeader(tables, C)
  const lines: PdxLine[] = []
  if ('error' in found) {
    errors.push({ row: null, message: `Không tìm thấy bảng vật tư (cột ${C.code.label}, ${C.qty.label})` })
  } else {
    const { sheet, headerRow, index } = found
    const materials = indexBy(ctx.materials, (m) => m.code)
    const seen = new Map<string, number>()
    const rounding = new Set<number>()
    for (const { row: tableRow, cells } of dataRows(sheet, headerRow, index)) {
      const at = (col: number) => cellAt(cells, col)
      // A line is named by its STT, as the user reads the document.
      const stt = Number(textCell(at(index.stt)))
      const row = Number.isInteger(stt) && stt > 0 ? stt : tableRow - headerRow
      const before = errors.length
      const code = nfcText(at(index.code))
      const unit = nfcText(at(index.unit))
      if (code === null) errors.push({ row, message: `Thiếu ${C.code.label}` })
      if (unit === null) errors.push({ row, message: `Thiếu ${C.unit.label}` })
      const m = code === null ? null : checkMaterial(code, unit, materials, row, errors)
      const qty = readQty(at(index.qty), C.qty.label, row, errors, rounding, true)
      if (qty === null) errors.push({ row, message: `Thiếu ${C.qty.label}` })
      const qtyOnHand = readQty(at(index.qtyOnHand), C.qtyOnHand.label, row, errors, rounding, false)
      const needBy = readDay(at(index.needBy), C.needBy.label, row, errors)
      if (code !== null) {
        const first = noteFirst(seen, codeKey(code), row)
        if (first !== null) errors.push({ row, message: `Mã ${code} lặp ở dòng ${first}, ${row}` })
      }
      if (errors.length > before || !m || unit === null || typeof qty !== 'number' || qtyOnHand === undefined || needBy === undefined) continue
      if (!m.active) warnings.push({ row, message: `Vật tư ${m.code} đã ngừng sử dụng` })
      lines.push({ row, seq: lines.length + 1, materialId: m.id, code: m.code, unit, qty, qtyOnHand, needBy })
    }
    if (rounding.size > 0) warnings.push({ row: null, message: `${rounding.size} dòng làm tròn 2 chữ số` })
  }
  if (number !== null) {
    const prefix = requestPrefix(number)
    const twin = prefix === null ? undefined
      : (ctx.requests ?? []).find((r) => requestPrefix(r.number) === prefix && requestNumberKey(r.number) !== requestNumberKey(number))
    if (twin) warnings.push({ row: null, message: `Phiếu ${number} có cùng số đầu với phiếu đã có ${twin.number}` })
  }
  return {
    number,
    requestDate,
    suggestedProjectId: number === null ? null : suggestProject(number, ctx),
    lines: errors.length > 0 ? [] : lines,
    errors,
    warnings,
  }
}

/**
 * A parsed document against the stored request of the same number (PDX-3,
 * B32), by material: new materials (or a cancelled stored line of one) are
 * added; qty, need-by (when the file has one), qty on hand or order changes
 * are changed; stored lines the file lacks are removed -- blocked, and an
 * error, when they have deliveries. A quantity below what was delivered is an
 * error. `materials` names a blocked line by its code (else its order).
 */
export function diffRequest(
  parsed: PdxParseResult,
  existing: { request: Request | null; lines: RequestLine[]; progress: Map<string, LineProgress>; materials?: Material[] },
): RequestDiff {
  const out: RequestDiff = { added: [], changed: [], removed: [], unchanged: [], errors: [] }
  if (existing.request === null) {
    out.added = [...parsed.lines]
    return out
  }
  const live = new Map<string, RequestLine>()
  for (const l of existing.lines) if (!l.cancelled && l.requestId === existing.request.id) live.set(l.materialId, l)
  const delivered = (lineId: string) => existing.progress.get(lineId)
  for (const line of parsed.lines) {
    const stored = live.get(line.materialId)
    if (!stored) {
      out.added.push(line)
      continue
    }
    const done = delivered(stored.id)?.delivered ?? 0
    if (line.qty < done) out.errors.push({ row: line.row, message: `Số lượng không được nhỏ hơn số đã giao (${formatQtyText(done)})` })
    const changed = line.qty !== stored.qty
      || (line.needBy !== null && line.needBy !== stored.needBy)
      || line.qtyOnHand !== stored.qtyOnHand
      || line.seq !== stored.seq
    if (changed) out.changed.push({ lineId: stored.id, from: stored, to: line })
    else out.unchanged.push(line)
  }
  const inFile = new Set(parsed.lines.map((l) => l.materialId))
  const codes = new Map((existing.materials ?? []).map((m) => [m.id, m.code]))
  for (const stored of live.values()) {
    if (inFile.has(stored.materialId)) continue
    const p = delivered(stored.id)
    const blocked = (p?.delivered ?? 0) > 0 || (p?.deliveryCount ?? 0) > 0
    out.removed.push({ lineId: stored.id, blocked })
    if (blocked) out.errors.push({ row: null, message: `Dòng ${codes.get(stored.materialId) ?? stored.seq} đã giao hàng, không bỏ được` })
  }
  return out
}
