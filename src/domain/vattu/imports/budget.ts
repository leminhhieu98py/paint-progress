import { codeKey } from '../text'
import type { BudgetLine } from '../types'
import {
  cellAt,
  checkMaterial,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  indexBy,
  nfcText,
  noteFirst,
  readQty,
  roundingNote,
  TOO_MANY_ROWS,
  VT_MAX_IMPORT_ROWS,
  type ImportIssue,
  type VtColumn,
  type VtImportContext,
  type VtParseResult,
} from './common'
import type { BudgetImportRow, FieldChange, VtWorkbook } from './types'

/**
 * Budget import (BUD-3): Linh's FACT_Budget. "Plan" replaces every line of
 * the projects in the file, "Update Plan" upserts and keeps the rest (Q16).
 * Every row must name a known project and code with the catalogue's unit
 * (Q6); budget has no "Mã dự án lạ" step.
 */

export type BudgetImportMode = 'replace' | 'update'

export const BUDGET_COLUMNS = {
  project: { label: 'Mã dự án', aliases: [], required: true },
  grp: { label: 'Phân loại', aliases: [] },
  code: { label: 'Mã vật tư', aliases: ['Mã VTTB'], required: true },
  name: { label: 'Mô tả', aliases: ['Tên TTTB'] },
  unit: { label: 'Đơn vị', aliases: [], required: true },
  qty: { label: 'Số lượng dự trù', aliases: [], required: true },
  note: { label: 'Ghi chú', aliases: [] },
} satisfies Record<string, VtColumn>

const C = BUDGET_COLUMNS

export function parseBudget(wb: VtWorkbook, ctx: VtImportContext, mode: BudgetImportMode): VtParseResult<BudgetImportRow> {
  const found = findHeader(wb.sheets, C, 'FACT_Budget')
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > VT_MAX_IMPORT_ROWS) return emptyResult(sheet.name, [TOO_MANY_ROWS], data.length)

  const projects = indexBy(ctx.projects, (p) => p.code)
  const materials = indexBy(ctx.materials, (m) => m.code)
  const errors: ImportIssue[] = []
  const warnings: ImportIssue[] = []
  const rows: BudgetImportRow[] = []
  const seen = new Map<string, number>()
  const rounding = new Set<number>()
  for (const { row, cells } of data) {
    const before = errors.length
    const projectCode = nfcText(cellAt(cells, index.project))
    const p = projectCode === null ? undefined : projects.get(codeKey(projectCode))
    if (projectCode === null) errors.push({ row, message: `Thiếu ${C.project.label}` })
    else if (!p) errors.push({ row, message: `Mã dự án ${projectCode} chưa có` })
    const code = nfcText(cellAt(cells, index.code))
    const unit = nfcText(cellAt(cells, index.unit))
    if (code === null) errors.push({ row, message: `Thiếu ${C.code.label}` })
    if (unit === null) errors.push({ row, message: `Thiếu ${C.unit.label}` })
    const m = code === null ? null : checkMaterial(code, unit, materials, row, errors)
    const qty = readQty(cellAt(cells, index.qty), C.qty.label, row, errors, rounding, false)
    if (qty === null && mode === 'update') {
      warnings.push({ row, message: `Không có ${C.qty.label}, bỏ qua` })
      continue
    }
    if (qty === null) errors.push({ row, message: `Thiếu ${C.qty.label}` })
    if (p && m) {
      const first = noteFirst(seen, `${p.id}|${m.id}`, row)
      if (first !== null) errors.push({ row, message: `Trùng dự án và mã vật tư với dòng ${first}` })
    }
    if (errors.length > before || !p || !m || unit === null || typeof qty !== 'number') continue
    rows.push({ row, projectId: p.id, materialId: m.id, unit, qty, note: nfcText(cellAt(cells, index.note)) })
  }
  return finishResult(sheet.name, rows, data.length, errors, warnings, roundingNote(rounding))
}

export interface BudgetDiff {
  added: BudgetImportRow[]
  changed: Array<{ row: BudgetImportRow; line: BudgetLine; fields: FieldChange[] }>
  unchanged: BudgetImportRow[]
  /** Plan only: live lines of the file's projects that the file does not have. */
  removed: BudgetLine[]
}

/**
 * The preview against the stored lines. A removed line (`removedAt` set) is
 * not live: a file row for it is "added" (the server clears `removed_at`).
 */
export function diffBudget(rows: BudgetImportRow[], lines: BudgetLine[], mode: BudgetImportMode): BudgetDiff {
  const key = (projectId: string, materialId: string) => `${projectId}|${materialId}`
  const live = new Map<string, BudgetLine>()
  for (const l of lines) if (l.removedAt === null) live.set(key(l.projectId, l.materialId), l)
  const out: BudgetDiff = { added: [], changed: [], unchanged: [], removed: [] }
  const inFile = new Set<string>()
  for (const row of rows) {
    const k = key(row.projectId, row.materialId)
    inFile.add(k)
    const l = live.get(k)
    if (!l) {
      out.added.push(row)
      continue
    }
    const fields: FieldChange[] = []
    if (row.qty !== l.qty) fields.push({ field: C.qty.label, from: l.qty, to: row.qty })
    if ((row.note ?? null) !== (l.note ?? null)) fields.push({ field: C.note.label, from: l.note, to: row.note })
    if (fields.length > 0) out.changed.push({ row, line: l, fields })
    else out.unchanged.push(row)
  }
  if (mode === 'replace') {
    const projects = new Set(rows.map((r) => r.projectId))
    for (const [k, l] of live) if (projects.has(l.projectId) && !inFile.has(k)) out.removed.push(l)
  }
  return out
}
