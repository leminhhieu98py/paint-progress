import type { BudgetHistoryEntry, BudgetLine, DayKey, ProjectFigures } from '../../domain/vattu/types'
import { supabase } from '../supabase'
import {
  STAMP_COLUMNS, callRpc, readAll, stampsOf, textOrNull, toNullableNumber, toNumber, vtImportResult, type VtImportResult,
} from './shared'

/** Budget (spec §8 VT-BUD, §4 VT-CALC; contract §2.5, §3.1). */

/** One parsed FACT_Budget row, resolved to ids. */
export interface BudgetRowPayload {
  row: number
  projectId: string
  materialId: string
  unit: string
  qty: number
  note: string | null
}

/** Every budget line, removed ones included (`removedAt` set). */
export async function listBudgetLines(): Promise<BudgetLine[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_budget_lines')
      .select(`id, project_id, material_id, qty, note, removed_at, ${STAMP_COLUMNS}`)
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.project_id as string,
    materialId: r.material_id as string,
    qty: toNumber(r.qty),
    note: textOrNull(r.note),
    removedAt: textOrNull(r.removed_at),
    ...stampsOf(r),
  }))
}

/** Every budget change, oldest first. */
export async function listBudgetHistory(): Promise<BudgetHistoryEntry[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_budget_history')
      .select('id, project_id, material_id, old_qty, new_qty, source, import_id, created_at, created_by_name')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.project_id as string,
    materialId: r.material_id as string,
    oldQty: toNullableNumber(r.old_qty),
    newQty: toNullableNumber(r.new_qty),
    source: r.source as BudgetHistoryEntry['source'],
    importId: textOrNull(r.import_id),
    createdAt: r.created_at as string,
    createdByName: textOrNull(r.created_by_name),
  }))
}

/**
 * B, R, D, U, stored, I, T per (project, material) for a day range (both
 * ends inclusive; none = all time), from `vt_project_material_between`.
 */
export async function listProjectFigures(range?: { from?: DayKey; to?: DayKey }): Promise<ProjectFigures[]> {
  const args = { p_from: range?.from ?? null, p_to: range?.to ?? null }
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .rpc('vt_project_material_between', args)
      .order('project_id', { ascending: true })
      .order('material_id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    projectId: r.project_id as string,
    materialId: r.material_id as string,
    budget: toNullableNumber(r.budget),
    requested: toNumber(r.requested ?? 0),
    delivered: toNumber(r.delivered ?? 0),
    undelivered: toNumber(r.undelivered ?? 0),
    stored: toNumber(r.stored ?? 0),
    issued: toNumber(r.issued ?? 0),
    returned: toNumber(r.returned ?? 0),
    returnedGood: toNumber(r.returned_good ?? 0),
    returnedRepair: toNumber(r.returned_repair ?? 0),
    returnedDisposed: toNumber(r.returned_disposed ?? 0),
  }))
}

/** Commits a budget import: Plan (`replace`) or Update Plan (`update`). Admin only. */
export async function importBudget(i: {
  rows: BudgetRowPayload[]
  mode: 'replace' | 'update'
  fileName: string
  summary: Record<string, unknown>
}): Promise<VtImportResult> {
  const data = await callRpc<unknown>('vt_import_budget', {
    p_rows: i.rows.map((r) => ({
      row: r.row, project_id: r.projectId, material_id: r.materialId, unit: r.unit, qty: r.qty, note: r.note,
    })),
    p_mode: i.mode,
    p_file_name: i.fileName,
    p_summary: i.summary,
  })
  return vtImportResult(data)
}

/** Sets one line (created when absent); a null qty removes it. Admin only. */
export async function updateBudgetLine(i: {
  projectId: string
  materialId: string
  qty: number | null
  note: string | null
}): Promise<void> {
  await callRpc<null>('vt_update_budget_line', {
    p_project: i.projectId, p_material: i.materialId, p_qty: i.qty, p_note: i.note,
  })
}
