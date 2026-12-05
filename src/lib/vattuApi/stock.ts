import type { Batch, DayKey, Movement, MovementKind, PendingPutAway, StockRow } from '../../domain/vattu/types'
import { supabase } from '../supabase'
import {
  STAMP_COLUMNS, callRpc, readAll, stampsOf, textOrNull, toNumber, vtImportResult, type VtImportResult,
} from './shared'

/** Kho, tồn, batch (spec §10 VT-STK/VT-BAT, contract §2.5, §3.1, §3.2). */

/** A batch as the forms send it (`BatchJson`): an existing (material, batch no) must carry its stored dates. */
export interface BatchInput {
  batchNo: string
  mfgDate: DayKey | null
  expiryDate: DayKey
}

/** One quantity part of a put-away or Nhập khác: batch-tracked materials split by batch. */
export interface StockPartInput {
  qty: number
  batch: BatchInput | null
}

/** STK-1: what a delivery puts away, as quantity parts or (CCDC/MMTB) one Mã quản lý per unit. */
export interface PutAwayInput {
  deliveryId: string
  warehouseId: string
  locationId: string | null
  occurredOn: DayKey
  parts: StockPartInput[]
  assets: Array<{ mgmtCode: string }>
}

/** STK-2 Nhập khác: like a put-away with no delivery and a mandatory reason. */
export interface OtherInInput {
  materialId: string
  warehouseId: string
  locationId: string | null
  occurredOn: DayKey
  reason: string
  parts: StockPartInput[]
  assets: Array<{ mgmtCode: string }>
}

/** STK-3 Tồn đầu: one opening quantity per material × warehouse × location × batch. */
export interface OpeningInput {
  materialId: string
  warehouseId: string
  locationId: string | null
  batch: BatchInput | null
  qty: number
}

export interface OpeningRowPayload extends OpeningInput {
  row: number
}

/** STK-5 Chuyển kho/vị trí of a quantity stock row. */
export interface TransferInput {
  materialId: string
  fromWarehouseId: string
  fromLocationId: string | null
  batchId: string | null
  toWarehouseId: string
  toLocationId: string | null
  qty: number
  occurredOn: DayKey
}

/** What a put-away or Nhập khác created. */
export interface StockInResult {
  movementIds: string[]
  assetIds: string[]
}

const batchJson = (b: BatchInput | null) =>
  b === null ? null : { batch_no: b.batchNo, mfg_date: b.mfgDate, expiry_date: b.expiryDate }

const partsJson = (parts: StockPartInput[]) => parts.map((p) => ({ qty: p.qty, batch: batchJson(p.batch) }))

const assetsJson = (assets: Array<{ mgmtCode: string }>) => assets.map((a) => ({ mgmt_code: a.mgmtCode }))

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

function stockInResult(data: unknown): StockInResult {
  const r = (data ?? {}) as Record<string, unknown>
  return { movementIds: ids(r.movement_ids), assetIds: ids(r.asset_ids) }
}

/** Quantity stock per (material, warehouse, location, batch), rows ≠ 0 (`vt_stock`). */
export async function listStock(): Promise<StockRow[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_stock')
      .select('material_id, warehouse_id, location_id, batch_id, qty, first_in_on')
      .order('material_id', { ascending: true })
      .order('warehouse_id', { ascending: true })
      .order('location_id', { ascending: true })
      .order('batch_id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    materialId: r.material_id as string,
    warehouseId: r.warehouse_id as string,
    locationId: textOrNull(r.location_id),
    batchId: textOrNull(r.batch_id),
    qty: toNumber(r.qty),
    firstInOn: textOrNull(r.first_in_on),
  }))
}

export async function listBatches(): Promise<Batch[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_batches')
      .select('id, material_id, batch_no, mfg_date, expiry_date')
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    materialId: r.material_id as string,
    batchNo: r.batch_no as string,
    mfgDate: textOrNull(r.mfg_date),
    expiryDate: r.expiry_date as string,
  }))
}

/** The stock ledger, optionally limited to movements dated within `range` (both ends inclusive). */
export async function listMovements(range?: { from?: DayKey; to?: DayKey }): Promise<Movement[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) => {
    let q = supabase
      .from('vt_movements')
      .select(
        'id, kind, material_id, warehouse_id, location_id, batch_id, qty, occurred_on, project_id, delivery_id,'
        + ` issue_line_id, pair_id, reason, cancelled, ${STAMP_COLUMNS}`,
      )
    if (range?.from) q = q.gte('occurred_on', range.from)
    if (range?.to) q = q.lte('occurred_on', range.to)
    return q.order('id', { ascending: true }).range(a, b)
  })
  return rows.map((r) => ({
    id: r.id as string,
    kind: r.kind as MovementKind,
    materialId: r.material_id as string,
    warehouseId: r.warehouse_id as string,
    locationId: textOrNull(r.location_id),
    batchId: textOrNull(r.batch_id),
    qty: toNumber(r.qty),
    occurredOn: r.occurred_on as string,
    projectId: textOrNull(r.project_id),
    deliveryId: textOrNull(r.delivery_id),
    issueLineId: textOrNull(r.issue_line_id),
    pairId: textOrNull(r.pair_id),
    reason: textOrNull(r.reason),
    cancelled: Boolean(r.cancelled),
    ...stampsOf(r),
  }))
}

/** "Chờ nhập kho" (STK-1): deliveries with something left to put away, historical ones never (B30). */
export async function listPendingPutAway(): Promise<PendingPutAway[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_pending_putaway')
      .select('delivery_id, line_id, request_id, project_id, material_id, warehouse_id, delivered_on, qty, put_away, remaining')
      .order('delivery_id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    deliveryId: r.delivery_id as string,
    lineId: r.line_id as string,
    requestId: r.request_id as string,
    projectId: r.project_id as string,
    materialId: r.material_id as string,
    warehouseId: r.warehouse_id as string,
    deliveredOn: r.delivered_on as string,
    qty: toNumber(r.qty),
    putAway: toNumber(r.put_away),
    remaining: toNumber(r.remaining),
  }))
}

/** Puts (part of) a delivery away. Admin or Thủ kho. */
export async function putAway(i: PutAwayInput): Promise<StockInResult> {
  const data = await callRpc<unknown>('vt_put_away', {
    p: {
      delivery_id: i.deliveryId,
      warehouse_id: i.warehouseId,
      location_id: i.locationId,
      occurred_on: i.occurredOn,
      parts: partsJson(i.parts),
      assets: assetsJson(i.assets),
    },
  })
  return stockInResult(data)
}

/** Nhập khác. Admin or Thủ kho. */
export async function otherIn(i: OtherInInput): Promise<StockInResult> {
  const data = await callRpc<unknown>('vt_other_in', {
    p: {
      material_id: i.materialId,
      warehouse_id: i.warehouseId,
      location_id: i.locationId,
      occurred_on: i.occurredOn,
      reason: i.reason,
      parts: partsJson(i.parts),
      assets: assetsJson(i.assets),
    },
  })
  return stockInResult(data)
}

const openingJson = (i: OpeningInput) => ({
  material_id: i.materialId, warehouse_id: i.warehouseId, location_id: i.locationId, batch: batchJson(i.batch), qty: i.qty,
})

/** Creates an opening row (id null) or edits its quantity; returns the movement id. Admin only. */
export async function saveOpening(id: string | null, i: OpeningInput): Promise<string> {
  return callRpc<string>('vt_save_opening', { p_id: id, p: openingJson(i) })
}

/** Commits a Tồn đầu import. Admin only. */
export async function importOpening(i: {
  rows: OpeningRowPayload[]
  fileName: string
  summary: Record<string, unknown>
}): Promise<VtImportResult> {
  const data = await callRpc<unknown>('vt_import_opening', {
    p_rows: i.rows.map((r) => ({ row: r.row, ...openingJson(r) })),
    p_file_name: i.fileName,
    p_summary: i.summary,
  })
  return vtImportResult(data)
}

/** Kiểm kê: records the counted quantity; null when it matched and nothing was written. Admin only. */
export async function adjustStock(i: {
  materialId: string
  warehouseId: string
  locationId: string | null
  batchId: string | null
  counted: number
  occurredOn: DayKey
}): Promise<string | null> {
  const data = await callRpc<string | null>('vt_adjust_stock', {
    p: {
      material_id: i.materialId,
      warehouse_id: i.warehouseId,
      location_id: i.locationId,
      batch_id: i.batchId,
      counted: i.counted,
      occurred_on: i.occurredOn,
    },
  })
  return data ?? null
}

/** Moves quantity between stock rows; returns the pair id. Admin or Thủ kho. */
export async function transferStock(i: TransferInput): Promise<string> {
  return callRpc<string>('vt_transfer', {
    p: {
      material_id: i.materialId,
      from_warehouse_id: i.fromWarehouseId,
      from_location_id: i.fromLocationId,
      batch_id: i.batchId,
      to_warehouse_id: i.toWarehouseId,
      to_location_id: i.toLocationId,
      qty: i.qty,
      occurred_on: i.occurredOn,
    },
  })
}

/** Cancels a non-issue movement (both halves of a transfer). Admin only. */
export async function cancelMovement(id: string): Promise<void> {
  await callRpc<null>('vt_cancel_movement', { p_movement: id })
}

/** Corrects a batch's NSX/HSD (B16). Admin only. */
export async function saveBatchDates(id: string, mfg: DayKey | null, expiry: DayKey): Promise<void> {
  await callRpc<null>('vt_save_batch_dates', { p_batch: id, p_mfg: mfg, p_expiry: expiry })
}
