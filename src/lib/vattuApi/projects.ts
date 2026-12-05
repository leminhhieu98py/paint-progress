import type { DayKey } from '../../domain/vattu/types'
import { callRpc, vtImportResult, type VtImportResult } from './shared'

/** Dự án (spec §7 VT-PRJ, contract §3.1). The list is `masters.listVtProjects`. */

/** One parsed DIM_DuAn row. */
export interface ProjectRowPayload {
  row: number
  code: string
  name: string
  manager: string | null
  startDate: DayKey | null
  endDate: DayKey | null
}

/** Creates an active project; returns its id. Admin only. */
export async function createVtProject(i: {
  name: string
  code: string
  manager: string | null
  startDate: DayKey | null
  endDate: DayKey | null
}): Promise<string> {
  return callRpc<string>(
    'vt_create_project',
    { p: { name: i.name, code: i.code, manager: i.manager, start_date: i.startDate, end_date: i.endDate } },
    { unique: 'Mã dự án đã tồn tại' },
  )
}

/** Writes the four Vật tư fields (never name or code). Admin only. */
export async function updateVtProject(
  id: string,
  i: { manager: string | null; startDate: DayKey | null; endDate: DayKey | null; active: boolean },
): Promise<void> {
  await callRpc<null>('vt_update_project', {
    p_project: id,
    p: { manager: i.manager, start_date: i.startDate, end_date: i.endDate, active: i.active },
  })
}

/** Commits a project import (upsert by code, names kept). Admin only. */
export async function importProjects(i: {
  rows: ProjectRowPayload[]
  fileName: string
  summary: Record<string, unknown>
}): Promise<VtImportResult> {
  const data = await callRpc<unknown>('vt_import_projects', {
    p_rows: i.rows.map((r) => ({
      row: r.row, code: r.code, name: r.name, manager: r.manager, start_date: r.startDate, end_date: r.endDate,
    })),
    p_file_name: i.fileName,
    p_summary: i.summary,
  })
  return vtImportResult(data)
}
