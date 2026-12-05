import type {
  Asset, AssetEvent, AssetEventKind, AssetStatus, DayKey, PersonRef, Return, ReturnCondition,
} from '../../domain/vattu/types'
import { supabase } from '../supabase'
import { STAMP_COLUMNS, callRpc, personColumns, personFromRow, personJson, readAll, stampsOf, textOrNull } from './shared'

/** Tài sản & Hoàn trả (spec §12 VT-AST/VT-RET, contract §3.2). */

/** The asset form: no id registers a new asset in stock; an edit never moves it (use transferAsset). */
export interface AssetInput {
  id?: string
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
  warehouseId: string | null
  locationId: string | null
}

/** Hoàn trả of one or more issued assets, one return row each. */
export interface ReturnInput {
  assetIds: string[]
  returnedOn: DayKey
  /** Null: each asset's own project. */
  projectId: string | null
  returner: PersonRef | null
  receiver: PersonRef | null
  condition: ReturnCondition
  warehouseId: string | null
  locationId: string | null
  damageNote: string | null
  repairSlipNo: string | null
}

export async function listAssets(): Promise<Asset[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_assets')
      .select(
        'id, mgmt_code, material_id, name, full_name, model, maker, unit, team, dept, remark, status, warehouse_id,'
        + ` location_id, ${personColumns('holder')}, project_id, delivery_id, return_due_on, active, ${STAMP_COLUMNS}`,
      )
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    mgmtCode: r.mgmt_code as string,
    materialId: textOrNull(r.material_id),
    name: r.name as string,
    fullName: textOrNull(r.full_name),
    model: textOrNull(r.model),
    maker: textOrNull(r.maker),
    unit: textOrNull(r.unit),
    team: textOrNull(r.team),
    dept: textOrNull(r.dept),
    remark: textOrNull(r.remark),
    status: r.status as AssetStatus,
    warehouseId: textOrNull(r.warehouse_id),
    locationId: textOrNull(r.location_id),
    holder: personFromRow(r, 'holder'),
    projectId: textOrNull(r.project_id),
    deliveryId: textOrNull(r.delivery_id),
    returnDueOn: textOrNull(r.return_due_on),
    active: Boolean(r.active),
    ...stampsOf(r),
  }))
}

export async function listAssetEvents(): Promise<AssetEvent[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_asset_events')
      .select(
        'id, asset_id, kind, event_on, project_id, person_name, warehouse_id, location_id, ref_issue_line_id,'
        + ' ref_return_id, note, historical, created_at, created_by_name',
      )
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    assetId: r.asset_id as string,
    kind: r.kind as AssetEventKind,
    eventOn: r.event_on as string,
    projectId: textOrNull(r.project_id),
    personName: textOrNull(r.person_name),
    warehouseId: textOrNull(r.warehouse_id),
    locationId: textOrNull(r.location_id),
    refIssueLineId: textOrNull(r.ref_issue_line_id),
    refReturnId: textOrNull(r.ref_return_id),
    note: textOrNull(r.note),
    historical: Boolean(r.historical),
    createdAt: r.created_at as string,
    createdByName: textOrNull(r.created_by_name),
  }))
}

export async function listReturns(): Promise<Return[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_returns')
      .select(
        `id, asset_id, issue_line_id, project_id, returned_on, ${personColumns('returner', 'receiver')}, condition,`
        + ` warehouse_id, location_id, damage_note, repair_slip_no, repair_file_path, historical, cancelled, ${STAMP_COLUMNS}`,
      )
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    assetId: r.asset_id as string,
    issueLineId: textOrNull(r.issue_line_id),
    projectId: textOrNull(r.project_id),
    returnedOn: r.returned_on as string,
    returner: personFromRow(r, 'returner'),
    receiver: personFromRow(r, 'receiver'),
    condition: r.condition as ReturnCondition,
    warehouseId: textOrNull(r.warehouse_id),
    locationId: textOrNull(r.location_id),
    damageNote: textOrNull(r.damage_note),
    repairSlipNo: textOrNull(r.repair_slip_no),
    repairFilePath: textOrNull(r.repair_file_path),
    historical: Boolean(r.historical),
    cancelled: Boolean(r.cancelled),
    ...stampsOf(r),
  }))
}

/** Registers or edits an asset; returns its id. Admin or Thủ kho. */
export async function saveAsset(i: AssetInput): Promise<string> {
  const p: Record<string, unknown> = {}
  if (i.id !== undefined) p.id = i.id
  Object.assign(p, {
    mgmt_code: i.mgmtCode, material_id: i.materialId, name: i.name, full_name: i.fullName, model: i.model,
    maker: i.maker, unit: i.unit, team: i.team, dept: i.dept, remark: i.remark, warehouse_id: i.warehouseId,
    location_id: i.locationId,
  })
  return callRpc<string>('vt_save_asset', { p })
}

/** Undoes a mistaken registration (CR-11: active=false, never deleted). Admin only. */
export async function deactivateAsset(id: string): Promise<void> {
  await callRpc<null>('vt_deactivate_asset', { p_asset: id })
}

/** Moves an in-stock or under-repair asset. Admin or Thủ kho. */
export async function transferAsset(i: { assetId: string; warehouseId: string; locationId: string | null; on: DayKey }): Promise<void> {
  await callRpc<null>('vt_transfer_asset', { p_asset: i.assetId, p_warehouse: i.warehouseId, p_location: i.locationId, p_on: i.on })
}

/** Records the return of issued assets; the return ids in input order. Admin or Thủ kho. */
export async function createReturn(i: ReturnInput): Promise<string[]> {
  const data = await callRpc<unknown>('vt_create_return', {
    p: {
      asset_ids: i.assetIds,
      returned_on: i.returnedOn,
      project_id: i.projectId,
      returner: personJson(i.returner),
      receiver: personJson(i.receiver),
      condition: i.condition,
      warehouse_id: i.warehouseId,
      location_id: i.locationId,
      damage_note: i.damageNote,
      repair_slip_no: i.repairSlipNo,
    },
  })
  return Array.isArray(data) ? data.map(String) : []
}

/** Records the uploaded repair slip (`repairs/<returnId>.<ext>`). Admin or Thủ kho. */
export async function setReturnFile(returnId: string, path: string): Promise<void> {
  await callRpc<null>('vt_set_return_file', { p_return: returnId, p_path: path })
}

/** Back from repair into stock. Admin or Thủ kho. */
export async function repairDone(i: { assetId: string; warehouseId: string; locationId: string | null; on: DayKey }): Promise<void> {
  await callRpc<null>('vt_repair_done', { p_asset: i.assetId, p_warehouse: i.warehouseId, p_location: i.locationId, p_on: i.on })
}

/** Thanh lý (also a lost asset, B28). Admin or Thủ kho. */
export async function disposeAsset(i: { assetId: string; on: DayKey; note: string | null }): Promise<void> {
  await callRpc<null>('vt_dispose_asset', { p_asset: i.assetId, p_on: i.on, p_note: i.note })
}

/** Cancels a return the asset has not moved since (B21). Admin only. */
export async function cancelReturn(id: string): Promise<void> {
  await callRpc<null>('vt_cancel_return', { p_return: id })
}
