import { codeKey } from '../text'
import type { Person } from '../types'
import {
  addUnknownCode,
  cellAt,
  checkMaterial,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  indexBy,
  findPerson,
  nfcText,
  readDay,
  readQty,
  refuseFuture,
  roundingNote,
  textCell,
  TOO_MANY_ROWS,
  VT_MAX_IMPORT_ROWS,
  type ImportIssue,
  type VtColumn,
  type VtImportContext,
  type VtParseResult,
} from './common'
import type { IssueHistoryIssue, PeoplePreview, VtWorkbook } from './types'

/**
 * Lịch sử cấp phát import (ISS-5, CR-10): Linh's FACT_CapPhat. Rows with the
 * same project, date and three people (names compared case- and space-blind)
 * become one historical issue. CCDC/MMTB rows are quantity lines like any
 * other (history only). Returns are not imported: a filled "Số lượng hoàn
 * trả" is ignored with a warning.
 */

export const ISSUE_HISTORY_COLUMNS = {
  project: { label: 'Maduan', aliases: ['Mã dự án'], required: true },
  issuedOn: { label: 'Ngaycapphat', aliases: ['Ngày cấp phát'], required: true },
  code: { label: 'Mã VTTB', aliases: ['Mã vật tư'], required: true },
  name: { label: 'Tên TTTB', aliases: ['Tên VTTB'] },
  unit: { label: 'Đơn vị tính', aliases: ['Đơn vị', 'ĐVT'], required: true },
  qty: { label: 'Số lượng cấp phát', aliases: [], required: true },
  returnedQty: { label: 'Số lượng hoàn trả', aliases: [] },
  returnState: { label: 'Tình trạng hoàn trả', aliases: [] },
  requester: { label: 'Người đề xuất', aliases: ['Người đề nghị'] },
  issuer: { label: 'Người cấp', aliases: [] },
  receiver: { label: 'Người nhận', aliases: [] },
} satisfies Record<string, VtColumn>

const C = ISSUE_HISTORY_COLUMNS

export function parseIssueHistory(wb: VtWorkbook, ctx: VtImportContext): VtParseResult<IssueHistoryIssue> {
  const found = findHeader(wb.sheets, C, 'FACT_CapPhat')
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > VT_MAX_IMPORT_ROWS) return emptyResult(sheet.name, [TOO_MANY_ROWS], data.length)

  const materials = indexBy(ctx.materials, (m) => m.code)
  const known = new Set(ctx.projects.map((p) => codeKey(p.code)))
  const errors: ImportIssue[] = []
  const warnings: ImportIssue[] = []
  const groups = new Map<string, IssueHistoryIssue>()
  const unknownProjectCodes: string[] = []
  const unknownSeen = new Set<string>()
  const rounding = new Set<number>()
  for (const { row, cells } of data) {
    const at = (col: number) => cellAt(cells, col)
    const before = errors.length
    const projectCode = nfcText(at(index.project))
    if (projectCode === null) errors.push({ row, message: `Thiếu ${C.project.label}` })
    const issuedOn = readDay(at(index.issuedOn), C.issuedOn.label, row, errors)
    if (issuedOn === null) errors.push({ row, message: `Thiếu ${C.issuedOn.label}` })
    refuseFuture(issuedOn, C.issuedOn.label, ctx.today, row, errors)
    const code = nfcText(at(index.code))
    const unit = nfcText(at(index.unit))
    if (code === null) errors.push({ row, message: `Thiếu ${C.code.label}` })
    if (unit === null) errors.push({ row, message: `Thiếu ${C.unit.label}` })
    const m = code === null ? null : checkMaterial(code, unit, materials, row, errors)
    const qty = readQty(at(index.qty), C.qty.label, row, errors, rounding, true)
    if (qty === null) errors.push({ row, message: `Thiếu ${C.qty.label}` })
    if (textCell(at(index.returnedQty)) !== null) warnings.push({ row, message: 'Số lượng hoàn trả bị bỏ qua' })
    const requesterName = nfcText(at(index.requester))
    const issuerName = nfcText(at(index.issuer))
    const receiverName = nfcText(at(index.receiver))
    // The server refuses a name it cannot tell apart; so does the file, once per name of the row.
    for (const name of new Set([requesterName, issuerName, receiverName])) {
      const found = name === null ? null : findPerson(name, ctx.people)
      if (found !== null && 'ambiguous' in found) errors.push({ row, message: `tên "${name}" khớp nhiều người` })
    }
    if (errors.length > before || projectCode === null || !issuedOn || !m || unit === null || typeof qty !== 'number') continue

    if (!known.has(codeKey(projectCode))) addUnknownCode(unknownProjectCodes, unknownSeen, projectCode)
    const key = [projectCode, issuedOn, requesterName ?? '', issuerName ?? '', receiverName ?? ''].map(codeKey).join('|')
    let issue = groups.get(key)
    if (!issue) {
      issue = { projectCode, issuedOn, requesterName, issuerName, receiverName, lines: [] }
      groups.set(key, issue)
    }
    issue.lines.push({ row, materialId: m.id, unit, qty })
  }
  return finishResult(sheet.name, [...groups.values()], data.length, errors, warnings, roundingNote(rounding), unknownProjectCodes)
}

/**
 * The people step of a history import (B2/B3, ISS-5): each distinct name
 * (case- and space-blind, first spelling kept) is an employee, an account
 * ("khớp tài khoản"), or an employee the import creates.
 */
export function previewPeople(names: string[], people: Person[]): PeoplePreview {
  const out: PeoplePreview = { matched: [], accounts: [], toCreate: [] }
  const seen = new Set<string>()
  for (const raw of names) {
    const name = raw.normalize('NFC').trim()
    if (name === '' || seen.has(codeKey(name))) continue
    seen.add(codeKey(name))
    const found = findPerson(name, people)
    // A name of several people never reaches a preview: the parser refuses its rows.
    if (found !== null && 'ambiguous' in found) continue
    if (found === null) out.toCreate.push(name)
    else if (found.person.kind === 'employee') out.matched.push({ name, person: found.person })
    else out.accounts.push({ name, person: found.person })
  }
  return out
}
