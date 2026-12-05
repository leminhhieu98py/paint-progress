import { codeKey, requestNumberKey, requestPrefix } from '../text'
import type { DayKey } from '../types'
import {
  addUnknownCode,
  cellAt,
  checkMaterial,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  indexBy,
  nfcText,
  readDay,
  readQty,
  refuseFuture,
  roundingNote,
  TOO_MANY_ROWS,
  VT_MAX_IMPORT_ROWS,
  type ImportIssue,
  type VtColumn,
  type VtImportContext,
  type VtParseResult,
} from './common'
import type { RequestHistoryLine, RequestHistoryRequest, VtWorkbook } from './types'

/**
 * Lịch sử đề xuất import (RCV-2, C19, B14, B15, CR-10): Linh's FACT_Request,
 * one row per (request, material, delivery). Rows of one request number
 * become one request; a material repeated in a request is merged with a
 * warning. "Số lượng còn lại" is ignored (recomputed). A request whose number
 * already exists is skipped whole, so re-running a file writes nothing new.
 */

export const REQUEST_HISTORY_COLUMNS = {
  project: { label: 'Mã dự án', aliases: [], required: true },
  number: { label: 'Phiếu đề xuất', aliases: [], required: true },
  requestDate: { label: 'Ngày lập phiếu đề xuất', aliases: [], required: true },
  code: { label: 'Mã VTTB', aliases: ['Mã vật tư'], required: true },
  name: { label: 'Tên TTTB', aliases: ['Tên VTTB'] },
  unit: { label: 'Đơn vị', aliases: ['ĐVT', 'Đơn vị tính'], required: true },
  qty: { label: 'Số lượng bổ sung', aliases: [], required: true },
  needBy: { label: 'Thời hạn cung cấp', aliases: [] },
  deliveredOn: { label: 'Ngày giao hàng thực tế', aliases: [] },
  deliveredQty: { label: 'Số lượng giao thực tế', aliases: [] },
  remaining: { label: 'Số lượng còn lại', aliases: [] },
  place: { label: 'Vị trí lưu trữ', aliases: [] },
  ycxk: { label: 'Phiếu YCXK', aliases: [] },
  note: { label: 'Ghi chú', aliases: [] },
} satisfies Record<string, VtColumn>

const C = REQUEST_HISTORY_COLUMNS

interface Group {
  request: RequestHistoryRequest
  firstRow: number
  projectKey: string
  lines: Map<string, RequestHistoryLine>
}

const earlier = (a: DayKey | null, b: DayKey | null) => (a === null ? b : b === null ? a : a <= b ? a : b)
const round2 = (n: number) => Math.round(n * 100) / 100

export function parseRequestHistory(wb: VtWorkbook, ctx: VtImportContext): VtParseResult<RequestHistoryRequest> {
  const found = findHeader(wb.sheets, C, 'FACT_Request')
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > VT_MAX_IMPORT_ROWS) return emptyResult(sheet.name, [TOO_MANY_ROWS], data.length)

  const materials = indexBy(ctx.materials, (m) => m.code)
  const warehouses = indexBy(ctx.warehouses, (w) => w.name)
  const existing = new Set((ctx.requests ?? []).map((r) => requestNumberKey(r.number)))
  const errors: ImportIssue[] = []
  const warnings: ImportIssue[] = []
  const groups = new Map<string, Group>()
  const heads = new Map<string, { row: number; projectCode: string | null; requestDate: DayKey | null }>()
  const skipped = new Set<string>()
  const unknownWarehouses: string[] = []
  const unknownWarehouseKeys = new Set<string>()
  const rounding = new Set<number>()
  for (const { row, cells } of data) {
    const at = (col: number) => cellAt(cells, col)
    const before = errors.length
    const number = nfcText(at(index.number))
    if (number === null) errors.push({ row, message: `Thiếu ${C.number.label}` })
    else if (existing.has(requestNumberKey(number))) {
      skipped.add(requestNumberKey(number))
      continue
    }
    const projectCode = nfcText(at(index.project))
    if (projectCode === null) errors.push({ row, message: `Thiếu ${C.project.label}` })
    const requestDate = readDay(at(index.requestDate), C.requestDate.label, row, errors)
    if (requestDate === null) errors.push({ row, message: `Thiếu ${C.requestDate.label}` })
    refuseFuture(requestDate, C.requestDate.label, ctx.today, row, errors)
    const code = nfcText(at(index.code))
    const unit = nfcText(at(index.unit))
    if (code === null) errors.push({ row, message: `Thiếu ${C.code.label}` })
    if (unit === null) errors.push({ row, message: `Thiếu ${C.unit.label}` })
    const m = code === null ? null : checkMaterial(code, unit, materials, row, errors)
    const qty = readQty(at(index.qty), C.qty.label, row, errors, rounding, true)
    if (qty === null) errors.push({ row, message: `Thiếu ${C.qty.label}` })
    const needBy = readDay(at(index.needBy), C.needBy.label, row, errors)
    const deliveredOn = readDay(at(index.deliveredOn), C.deliveredOn.label, row, errors)
    refuseFuture(deliveredOn, C.deliveredOn.label, ctx.today, row, errors)
    const deliveredQty = readQty(at(index.deliveredQty), C.deliveredQty.label, row, errors, rounding, false)
    if (deliveredOn && deliveredQty === null) errors.push({ row, message: `Thiếu ${C.deliveredQty.label}` })
    if (typeof deliveredQty === 'number' && deliveredQty > 0 && deliveredOn === null) {
      errors.push({ row, message: `Thiếu ${C.deliveredOn.label}` })
    }
    const place = nfcText(at(index.place))
    const wh = place === null ? null : (warehouses.get(codeKey(place)) ?? null)
    if (place !== null && wh === null && !unknownWarehouseKeys.has(codeKey(place))) {
      unknownWarehouseKeys.add(codeKey(place))
      unknownWarehouses.push(place)
    }

    // Every row of a request number must repeat its project and date, valid row or not.
    const head = number === null ? undefined : heads.get(requestNumberKey(number))
    if (number !== null && !head) heads.set(requestNumberKey(number), { row, projectCode, requestDate: requestDate ?? null })
    if (head && projectCode !== null && head.projectCode !== null && codeKey(projectCode) !== codeKey(head.projectCode)) {
      errors.push({ row, message: `Phiếu ${number} có ${C.project.label} khác ở dòng ${head.row}` })
    }
    if (head && requestDate && head.requestDate !== null && requestDate !== head.requestDate) {
      errors.push({ row, message: `Phiếu ${number} có ${C.requestDate.label} khác ở dòng ${head.row}` })
    }
    if (errors.length > before || number === null || projectCode === null || !requestDate || !m || unit === null || typeof qty !== 'number') continue
    if (needBy === undefined || deliveredOn === undefined || deliveredQty === undefined) continue

    let g = groups.get(requestNumberKey(number))
    if (!g) {
      g = { request: { number, projectCode, requestDate, lines: [] }, firstRow: row, projectKey: codeKey(projectCode), lines: new Map() }
      groups.set(requestNumberKey(number), g)
    }
    const deliveries = typeof deliveredQty === 'number' && deliveredQty > 0 && deliveredOn
      ? [{ row, deliveredOn, qty: deliveredQty, warehouseId: wh?.id ?? null }]
      : []
    const same = g.lines.get(m.id)
    if (same) {
      warnings.push({ row, message: `Mã ${m.code} lặp trong phiếu ${g.request.number}, đã gộp (dòng ${same.row}, ${row})` })
      same.qty = round2(same.qty + qty)
      same.needBy = earlier(same.needBy, needBy)
      same.ycxkNo ??= nfcText(at(index.ycxk))
      same.note ??= nfcText(at(index.note))
      same.deliveries.push(...deliveries)
      continue
    }
    const line: RequestHistoryLine = {
      row,
      materialId: m.id,
      unit,
      qty,
      needBy,
      ycxkNo: nfcText(at(index.ycxk)),
      note: nfcText(at(index.note)),
      deliveries,
    }
    g.lines.set(m.id, line)
    g.request.lines.push(line)
  }
  if (unknownWarehouses.length > 0) errors.push({ row: null, message: `Kho chưa có: ${unknownWarehouses.join(', ')}` })

  const stored = ctx.requests ?? []
  const unknownProjectCodes: string[] = []
  const unknownSeen = new Set<string>()
  const known = new Set(ctx.projects.map((p) => codeKey(p.code)))
  for (const g of groups.values()) {
    if (!known.has(g.projectKey)) addUnknownCode(unknownProjectCodes, unknownSeen, g.request.projectCode)
    const prefix = requestPrefix(g.request.number)
    const twin = prefix === null ? undefined
      : stored.find((r) => requestPrefix(r.number) === prefix && requestNumberKey(r.number) !== requestNumberKey(g.request.number))
    if (twin) warnings.push({ row: g.firstRow, message: `Phiếu ${g.request.number} có cùng số đầu với phiếu đã có ${twin.number}` })
  }
  const notes = [...(skipped.size > 0 ? [`${skipped.size} phiếu đã có, bỏ qua`] : []), ...roundingNote(rounding)]
  const rows = [...groups.values()].map((g) => g.request)
  return finishResult(sheet.name, rows, data.length, errors, warnings, notes, unknownProjectCodes)
}
