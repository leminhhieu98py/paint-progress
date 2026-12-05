import type {
  DayKey, Delivery, LineProgress, PurchaseStatus, Request, RequestLine,
} from '../../domain/vattu/types'
import { supabase } from '../supabase'
import { STAMP_COLUMNS, callRpc, readAll, stampsOf, textOrNull, toNullableNumber, toNumber } from './shared'

/** Đề xuất mua and Nhận hàng (spec §9 VT-PDX/VT-RCV, contract §3.2). */

/** One line of an uploaded or typed request; a null need-by takes request date + lead days. */
export interface SaveRequestLineInput {
  seq: number
  materialId: string
  unit: string
  qty: number
  qtyOnHand: number | null
  needBy: DayKey | null
}

export interface SaveRequestInput {
  number: string
  projectId: string
  requestDate: DayKey
  approverName: string | null
  note: string | null
  sourceFile: string | null
  lines: SaveRequestLineInput[]
}

/** What `vt_save_request` did to the document (a re-upload diffs by material). */
export interface SaveRequestResult {
  requestId: string
  logId: string
  added: number
  changed: number
  cancelled: number
  unchanged: number
}

/** The writable fields of a delivery (Nhận hàng); an edit sends the same without the line. */
export interface DeliveryInput {
  deliveredOn: DayKey
  qty: number
  warehouseId: string | null
  note: string | null
}

export async function listRequests(): Promise<Request[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_requests')
      .select(`id, number, project_id, request_date, approver_name, note, source_file, historical, ${STAMP_COLUMNS}`)
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    number: r.number as string,
    projectId: r.project_id as string,
    requestDate: r.request_date as string,
    approverName: textOrNull(r.approver_name),
    note: textOrNull(r.note),
    sourceFile: textOrNull(r.source_file),
    historical: Boolean(r.historical),
    ...stampsOf(r),
  }))
}

export async function listRequestLines(): Promise<RequestLine[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_request_lines')
      .select(
        'id, request_id, material_id, seq, qty, qty_on_hand, need_by, purchase_status, closed, closed_at, cancelled,'
        + ` ycxk_no, note, historical, ${STAMP_COLUMNS}`,
      )
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    requestId: r.request_id as string,
    materialId: r.material_id as string,
    seq: Number(r.seq),
    qty: toNumber(r.qty),
    qtyOnHand: toNullableNumber(r.qty_on_hand),
    needBy: textOrNull(r.need_by),
    purchaseStatus: r.purchase_status as PurchaseStatus,
    closed: Boolean(r.closed),
    closedAt: textOrNull(r.closed_at),
    cancelled: Boolean(r.cancelled),
    ycxkNo: textOrNull(r.ycxk_no),
    note: textOrNull(r.note),
    historical: Boolean(r.historical),
    ...stampsOf(r),
  }))
}

/** Delivered and put-away per line (`vt_line_progress`). */
export async function listLineProgress(): Promise<LineProgress[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_line_progress')
      .select('line_id, delivered, last_delivered_on, delivery_count, put_away, places')
      .order('line_id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    lineId: r.line_id as string,
    delivered: toNumber(r.delivered ?? 0),
    lastDeliveredOn: textOrNull(r.last_delivered_on),
    deliveryCount: Number(r.delivery_count ?? 0),
    putAway: toNumber(r.put_away ?? 0),
    places: textOrNull(r.places),
  }))
}

export async function listDeliveries(): Promise<Delivery[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_deliveries')
      .select(`id, line_id, delivered_on, qty, warehouse_id, note, historical, cancelled, replaced_by, ${STAMP_COLUMNS}`)
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    lineId: r.line_id as string,
    deliveredOn: r.delivered_on as string,
    qty: toNumber(r.qty),
    warehouseId: textOrNull(r.warehouse_id),
    note: textOrNull(r.note),
    historical: Boolean(r.historical),
    cancelled: Boolean(r.cancelled),
    replacedBy: textOrNull(r.replaced_by),
    ...stampsOf(r),
  }))
}

/** Creates a request, or re-applies a re-uploaded one by its number (B32). Admin or Thủ kho. */
export async function saveRequest(i: SaveRequestInput): Promise<SaveRequestResult> {
  const data = await callRpc<Record<string, unknown>>('vt_save_request', {
    p: {
      number: i.number,
      project_id: i.projectId,
      request_date: i.requestDate,
      approver_name: i.approverName,
      note: i.note,
      source_file: i.sourceFile,
      lines: i.lines.map((l) => ({
        seq: l.seq, material_id: l.materialId, unit: l.unit, qty: l.qty, qty_on_hand: l.qtyOnHand, need_by: l.needBy,
      })),
    },
  })
  return {
    requestId: String(data.request_id),
    logId: String(data.log_id ?? ''),
    added: Number(data.added ?? 0),
    changed: Number(data.changed ?? 0),
    cancelled: Number(data.cancelled ?? 0),
    unchanged: Number(data.unchanged ?? 0),
  }
}

/** Approver and note of a request. Admin or Thủ kho. */
export async function updateRequest(id: string, i: { approverName: string | null; note: string | null }): Promise<void> {
  await callRpc<null>('vt_update_request', { p_request: id, p: { approver_name: i.approverName, note: i.note } })
}

/** Patch of the request-line fields a writer edits in bulk (PDX-4, B33). */
export interface RequestLinePatch {
  purchaseStatus?: PurchaseStatus
  ycxkNo?: string | null
  needBy?: DayKey
  note?: string | null
  closed?: boolean
}

const LINE_PATCH_COLUMN: Record<keyof RequestLinePatch, string> = {
  purchaseStatus: 'purchase_status',
  ycxkNo: 'ycxk_no',
  needBy: 'need_by',
  note: 'note',
  closed: 'closed',
}

/** Applies the keys given to every line; returns the rows changed. Admin or Thủ kho. */
export async function updateRequestLines(ids: string[], patch: RequestLinePatch): Promise<number> {
  const p: Record<string, unknown> = {}
  for (const key of Object.keys(LINE_PATCH_COLUMN) as Array<keyof RequestLinePatch>) {
    if (patch[key] !== undefined) p[LINE_PATCH_COLUMN[key]] = patch[key]
  }
  return callRpc<number>('vt_update_request_lines', { p_line_ids: ids, p })
}

/** Cancels a line that has no delivery. Admin or Thủ kho. */
export async function cancelRequestLine(id: string): Promise<void> {
  await callRpc<null>('vt_cancel_request_line', { p_line: id })
}

const deliveryJson = (i: DeliveryInput) => ({
  delivered_on: i.deliveredOn, qty: i.qty, warehouse_id: i.warehouseId, note: i.note,
})

/** Records a delivery of a line (Nhận hàng); returns its id. Admin or Thủ kho. */
export async function addDelivery(i: DeliveryInput & { lineId: string }): Promise<string> {
  return callRpc<string>('vt_add_delivery', { p: { line_id: i.lineId, ...deliveryJson(i) } })
}

/** Replaces a delivery (CR-12); returns the new row's id. Admin only. */
export async function editDelivery(id: string, i: DeliveryInput): Promise<string> {
  return callRpc<string>('vt_edit_delivery', { p_delivery: id, p: deliveryJson(i) })
}

/** Cancels a delivery nothing was put away from. Admin only. */
export async function cancelDelivery(id: string): Promise<void> {
  await callRpc<null>('vt_cancel_delivery', { p_delivery: id })
}
