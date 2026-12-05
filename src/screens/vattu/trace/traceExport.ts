import { CONDITION_LABEL, formatLate, formatQty } from '../../../domain/vattu/format'
import type { DayKey, Material } from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { projectLabel, type TraceLists } from './traceModel'

/**
 * The Excel export of a trace by code or by project (VT-XLS): its phiếu
 * lines, deliveries, issues and returns on one dated list, the newest
 * first, so the whole history of a code or a project reads as one sheet.
 */

export interface LedgerLine {
  key: string
  day: DayKey
  kind: 'Đề xuất' | 'Giao hàng' | 'Cấp phát' | 'Hoàn trả'
  project: string | null
  code: string | null
  name: string | null
  unit: string | null
  qty: number
  /** The phiếu, the batch or the asset. */
  ref: string | null
  place: string | null
  people: string | null
  detail: string | null
}

const join = (parts: Array<string | null | false>): string | null => {
  const shown = parts.filter((p): p is string => typeof p === 'string' && p !== '')
  return shown.length === 0 ? null : shown.join(' · ')
}

const people = (pairs: Array<[string, string | null]>): string | null => {
  const shown = pairs.filter(([, n]) => n !== null).map(([label, n]) => `${label}: ${n}`)
  return shown.length === 0 ? null : shown.join('; ')
}

const of = (m: Material | null) => ({ code: m?.code ?? null, name: m?.name ?? null, unit: m?.unit ?? null })

export function traceLedger(t: TraceLists): LedgerLine[] {
  const out: LedgerLine[] = []
  for (const r of t.requests.rows) {
    out.push({
      key: `r|${r.key}`, day: r.request.requestDate, kind: 'Đề xuất', project: projectLabel(r.project), ...of(r.material),
      qty: r.line.qty, ref: r.request.number, place: null, people: people([['Duyệt', r.request.approverName]]),
      detail: join([r.status, r.lateDays !== null && formatLate(r.lateDays)]),
    })
  }
  for (const r of t.deliveries.rows) {
    out.push({
      key: `d|${r.key}`, day: r.delivery.deliveredOn, kind: 'Giao hàng', project: projectLabel(r.project), ...of(r.material),
      qty: r.delivery.qty, ref: r.request?.number ?? null,
      place: join([r.warehouse, ...r.putAway.map((p) => `${p.place}${p.batchNo === null ? '' : ` · ${p.batchNo}`}: ${formatQty(p.qty)}`)]),
      people: null,
      detail: join([r.short === 0 ? 'Đủ' : `Thiếu ${formatQty(r.short)}`, r.lateDays !== null && formatLate(r.lateDays)]),
    })
  }
  for (const r of t.issues.rows) {
    out.push({
      key: `i|${r.key}`, day: r.issue.issuedOn, kind: 'Cấp phát', project: projectLabel(r.project), ...of(r.material),
      qty: r.line.qty, ref: r.asset?.mgmtCode ?? r.batch?.batchNo ?? null, place: r.place,
      people: people([['Đề nghị', r.requester], ['Cấp', r.issuer], ['Nhận', r.receiver]]), detail: r.usageLocation,
    })
  }
  for (const r of t.returns.rows) {
    out.push({
      key: `t|${r.key}`, day: r.ret.returnedOn, kind: 'Hoàn trả', project: projectLabel(r.project), ...of(r.material),
      qty: 1, ref: r.asset?.mgmtCode ?? null, place: r.place,
      people: people([['Trả', r.returner], ['Nhận', r.receiver]]), detail: CONDITION_LABEL[r.ret.condition],
    })
  }
  // Newest first; a stable sort keeps one day's lines in the order phiếu, delivery, issue, return.
  return out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
}

/** The ledger as an Excel workbook, its title naming the trace. */
export async function exportLedger(title: string, rows: LedgerLine[]): Promise<Blob> {
  const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
  const columns: VtExportColumn<LedgerLine>[] = [
    { header: 'Ngày', value: (r) => vtDayCell(r.day) },
    { header: 'Nghiệp vụ', value: (r) => r.kind },
    { header: 'Dự án', value: (r) => r.project, width: 30 },
    { header: 'Mã', value: (r) => r.code, width: 18 },
    { header: 'Tên', value: (r) => r.name, width: 36 },
    { header: 'ĐVT', value: (r) => r.unit },
    { header: 'Số lượng', value: (r) => r.qty },
    { header: 'Phiếu / Lô / Tài sản', value: (r) => r.ref, width: 30 },
    { header: 'Kho / Vị trí', value: (r) => r.place, width: 30 },
    { header: 'Người', value: (r) => r.people, width: 40 },
    { header: 'Chi tiết', value: (r) => r.detail, width: 30 },
  ]
  return buildVtTableXlsx({ sheetName: 'Truy xuất', title, columns, rows })
}
