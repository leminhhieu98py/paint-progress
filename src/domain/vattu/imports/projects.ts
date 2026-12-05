import { codeKey } from '../text'
import type { VtProject } from '../types'
import {
  cellAt,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  indexBy,
  nfcText,
  noteFirst,
  readDay,
  TOO_MANY_ROWS,
  VT_MAX_IMPORT_ROWS,
  type ImportIssue,
  type VtColumn,
  type VtImportContext,
  type VtParseResult,
} from './common'
import type { FieldChange, ProjectImportRow, VtWorkbook } from './types'

/**
 * Dự án import (PRJ-4): Linh's DIM_DuAN, upserted by code. A new code is
 * created Active; a known one gets its Giám sát trưởng and dates, and keeps
 * its name.
 */

export const PROJECT_COLUMNS = {
  name: { label: 'Tên dự án', aliases: [], required: true },
  code: { label: 'Mã dự án', aliases: [], required: true },
  manager: { label: 'Giám sát trưởng', aliases: [] },
  startDate: { label: 'Ngày bắt đầu', aliases: [] },
  endDate: { label: 'Ngày kết thúc', aliases: [] },
} satisfies Record<string, VtColumn>

const C = PROJECT_COLUMNS

export function parseProjects(wb: VtWorkbook, _ctx: VtImportContext): VtParseResult<ProjectImportRow> {
  const found = findHeader(wb.sheets, C, 'DIM_DuAN')
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > VT_MAX_IMPORT_ROWS) return emptyResult(sheet.name, [TOO_MANY_ROWS], data.length)

  const errors: ImportIssue[] = []
  const rows: ProjectImportRow[] = []
  const seen = new Map<string, number>()
  for (const { row, cells } of data) {
    const before = errors.length
    const name = nfcText(cellAt(cells, index.name))
    if (name === null) errors.push({ row, message: `Thiếu ${C.name.label}` })
    const startDate = readDay(cellAt(cells, index.startDate), C.startDate.label, row, errors)
    const endDate = readDay(cellAt(cells, index.endDate), C.endDate.label, row, errors)
    if (startDate && endDate && endDate < startDate) errors.push({ row, message: 'Ngày kết thúc phải sau ngày bắt đầu' })
    const code = nfcText(cellAt(cells, index.code))
    if (code === null) errors.push({ row, message: `Thiếu ${C.code.label}` })
    else {
      const first = noteFirst(seen, codeKey(code), row)
      if (first !== null) errors.push({ row, message: `Mã ${code} lặp ở dòng ${first}, ${row}` })
    }
    if (errors.length > before || name === null || code === null) continue
    rows.push({
      row,
      code,
      name,
      manager: nfcText(cellAt(cells, index.manager)),
      startDate: startDate ?? null,
      endDate: endDate ?? null,
    })
  }
  return finishResult(sheet.name, rows, data.length, errors, [], [])
}

export interface ProjectsDiff {
  added: ProjectImportRow[]
  changed: Array<{ row: ProjectImportRow; project: VtProject; fields: FieldChange[] }>
  unchanged: ProjectImportRow[]
  /** A known code whose file name differs: "Tên dự án giữ nguyên với mã đã có". */
  warnings: ImportIssue[]
}

/** The preview against the stored projects, by code (case-insensitive, B13). */
export function diffProjects(rows: ProjectImportRow[], projects: VtProject[]): ProjectsDiff {
  const stored = indexBy(projects, (p) => p.code)
  const out: ProjectsDiff = { added: [], changed: [], unchanged: [], warnings: [] }
  for (const row of rows) {
    const p = stored.get(codeKey(row.code))
    if (!p) {
      out.added.push(row)
      continue
    }
    if (row.name !== p.name.normalize('NFC')) out.warnings.push({ row: row.row, message: 'Tên dự án giữ nguyên với mã đã có' })
    const fields: FieldChange[] = []
    if ((row.manager ?? null) !== (p.manager?.normalize('NFC') ?? null)) fields.push({ field: C.manager.label, from: p.manager, to: row.manager })
    if (row.startDate !== p.startDate) fields.push({ field: C.startDate.label, from: p.startDate, to: row.startDate })
    if (row.endDate !== p.endDate) fields.push({ field: C.endDate.label, from: p.endDate, to: row.endDate })
    if (fields.length > 0) out.changed.push({ row, project: p, fields })
    else out.unchanged.push(row)
  }
  return out
}
