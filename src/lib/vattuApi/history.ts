import type { DayKey } from '../../domain/vattu/types'
import { callRpc, vtImportResult, type VtImportResult } from './shared'

/**
 * The history imports (spec §21 R-HIST, contract §3.3): rows written
 * `historical`, no stock movement. Every unknown project code the preview
 * met is in `projects`: an existing project, or null for "Tạo dự án cũ (Ngưng)".
 */

export interface ProjectMapEntry {
  code: string
  projectId: string | null
}

const projectsJson = (projects: ProjectMapEntry[]) => projects.map((p) => ({ code: p.code, project_id: p.projectId }))

/** FACT_Request, merged per (number, project) by the parser (B14). */
export interface RequestHistoryPayload {
  projects: ProjectMapEntry[]
  closeLines: boolean
  requests: Array<{
    number: string
    projectCode: string
    requestDate: DayKey
    lines: Array<{
      row: number
      materialId: string
      unit: string
      qty: number
      needBy: DayKey | null
      ycxkNo: string | null
      note: string | null
      deliveries: Array<{ row: number; deliveredOn: DayKey; qty: number; warehouseId: string | null }>
    }>
  }>
}

/** FACT_CapPhat, grouped per (project, day, three names) by the parser (ISS-5). */
export interface IssueHistoryPayload {
  projects: ProjectMapEntry[]
  issues: Array<{
    projectCode: string
    issuedOn: DayKey
    requesterName: string | null
    issuerName: string | null
    receiverName: string | null
    lines: Array<{ row: number; materialId: string; unit: string; qty: number }>
  }>
}

/** DIM_MMTB, one row per Mã quản lý (AST-2). */
export interface AssetImportPayload {
  projects: ProjectMapEntry[]
  rows: Array<{
    row: number
    mgmtCode: string
    materialId: string | null
    name: string
    fullName: string | null
    model: string | null
    maker: string | null
    unit: string | null
    team: string | null
    dept: string | null
    remark: string | null
    projectCode: string | null
    kxWarehouseId: string | null
    receivedOn: DayKey | null
    returnedOn: DayKey | null
    /** "Hạn trả" of a still-issued asset (R-MMTBDUE). */
    returnDueOn: DayKey | null
    holderCode: string | null
    holderName: string | null
    placeWarehouseId: string | null
  }>
}

interface ImportArgs<P> {
  payload: P
  fileName: string
  summary: Record<string, unknown>
}

/** Admin only. */
export async function importRequestHistory(i: ImportArgs<RequestHistoryPayload>): Promise<VtImportResult> {
  const p = i.payload
  const data = await callRpc<unknown>('vt_import_request_history', {
    p: {
      projects: projectsJson(p.projects),
      close_lines: p.closeLines,
      requests: p.requests.map((r) => ({
        number: r.number,
        project_code: r.projectCode,
        request_date: r.requestDate,
        lines: r.lines.map((l) => ({
          row: l.row,
          material_id: l.materialId,
          unit: l.unit,
          qty: l.qty,
          need_by: l.needBy,
          ycxk_no: l.ycxkNo,
          note: l.note,
          deliveries: l.deliveries.map((d) => ({
            row: d.row, delivered_on: d.deliveredOn, qty: d.qty, warehouse_id: d.warehouseId,
          })),
        })),
      })),
    },
    p_file_name: i.fileName,
    p_summary: i.summary,
  })
  return vtImportResult(data)
}

/** Admin only. */
export async function importIssueHistory(i: ImportArgs<IssueHistoryPayload>): Promise<VtImportResult> {
  const p = i.payload
  const data = await callRpc<unknown>('vt_import_issue_history', {
    p: {
      projects: projectsJson(p.projects),
      issues: p.issues.map((s) => ({
        project_code: s.projectCode,
        issued_on: s.issuedOn,
        requester_name: s.requesterName,
        issuer_name: s.issuerName,
        receiver_name: s.receiverName,
        lines: s.lines.map((l) => ({ row: l.row, material_id: l.materialId, unit: l.unit, qty: l.qty })),
      })),
    },
    p_file_name: i.fileName,
    p_summary: i.summary,
  })
  return vtImportResult(data)
}

/** Admin, or Thủ kho for new assets only (C11, CR-8). */
export async function importAssets(i: ImportArgs<AssetImportPayload>): Promise<VtImportResult> {
  const p = i.payload
  const data = await callRpc<unknown>('vt_import_assets', {
    p: {
      projects: projectsJson(p.projects),
      rows: p.rows.map((r) => ({
        row: r.row,
        mgmt_code: r.mgmtCode,
        material_id: r.materialId,
        name: r.name,
        full_name: r.fullName,
        model: r.model,
        maker: r.maker,
        unit: r.unit,
        team: r.team,
        dept: r.dept,
        remark: r.remark,
        project_code: r.projectCode,
        kx_warehouse_id: r.kxWarehouseId,
        received_on: r.receivedOn,
        returned_on: r.returnedOn,
        return_due_on: r.returnDueOn,
        holder_code: r.holderCode,
        holder_name: r.holderName,
        place_warehouse_id: r.placeWarehouseId,
      })),
    },
    p_file_name: i.fileName,
    p_summary: i.summary,
  })
  return vtImportResult(data)
}
