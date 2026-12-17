import type { DayKey, GtIssue, GtReceipt, GtSlipLine, GtStockRow, GtStockSlice } from '../../domain/goithau/types'
import { listMaterials, listPaintSystems } from './materials'
import {
  ISSUE_COLUMNS, RECEIPT_COLUMNS, STOCK_COLUMNS, callRpc, issueFromRow, readTable, receiptFromRow, stockFromRow,
} from './shared'

/**
 * Receipts, issues and stock (GT-STK-1..6, contract-p23 §2.9). The server
 * blocks every write that would take a material's stock below 0 (R3-STOCK);
 * its messages reach the form as they are.
 */

export async function listStock(packageId: string): Promise<GtStockRow[]> {
  const rows = await readTable('gt_stock', STOCK_COLUMNS, ['material_id'], (q) => q.eq('package_id', packageId))
  return rows.map(stockFromRow)
}

export async function listReceipts(packageId: string): Promise<GtReceipt[]> {
  const rows = await readTable('gt_receipts', RECEIPT_COLUMNS, ['work_date', 'id'], (q) => q.eq('package_id', packageId))
  return rows.map(receiptFromRow)
}

export async function listIssues(packageId: string): Promise<GtIssue[]> {
  const rows = await readTable('gt_issues', ISSUE_COLUMNS, ['work_date', 'id'], (q) => q.eq('package_id', packageId))
  return rows.map(issueFromRow)
}

/** The Vật tư tab's slice: five reads in parallel. */
export async function loadStockSlice(packageId: string): Promise<GtStockSlice> {
  const [materials, systems, stock, receipts, issues] = await Promise.all([
    listMaterials(packageId), listPaintSystems(packageId), listStock(packageId), listReceipts(packageId), listIssues(packageId),
  ])
  return { materials, systems, stock, receipts, issues }
}

export async function saveReceipt(input: {
  id: string | null
  packageId: string
  workDate: DayKey
  materialId: string
  qty: number
  slipNo: string | null
  note: string
}): Promise<string> {
  return callRpc<string>('gt_save_receipt', {
    p_id: input.id,
    p_package: input.packageId,
    p_work_date: input.workDate,
    p_material: input.materialId,
    p_qty: input.qty,
    p_slip_no: input.slipNo,
    p_note: input.note,
  })
}

export async function deleteReceipt(id: string): Promise<void> {
  await callRpc('gt_delete_receipt', { p_id: id })
}

/** `itemId` null = «Chung cả gói»; `stepId` as GT-STK-3 resolved it (the server resolves it again). */
export async function saveIssue(input: {
  id: string | null
  packageId: string
  workDate: DayKey
  itemId: string | null
  stepId: string | null
  materialId: string
  qty: number
  note: string
}): Promise<string> {
  return callRpc<string>('gt_save_issue', {
    p_id: input.id,
    p_package: input.packageId,
    p_work_date: input.workDate,
    p_item: input.itemId,
    p_step: input.stepId,
    p_material: input.materialId,
    p_qty: input.qty,
    p_note: input.note,
  })
}

export async function deleteIssue(id: string): Promise<void> {
  await callRpc('gt_delete_issue', { p_id: id })
}

/** What a slip save returns: the slip id its lines share and their row ids, in line order. */
function slipResult(data: { slip_id: string; ids: string[] }): { slipId: string; ids: string[] } {
  return { slipId: data.slip_id, ids: data.ids ?? [] }
}

/**
 * R8-VT-4: a multi-line receipt slip, all or nothing; lines in screen order.
 * A line's refusal reads «Dòng n: …» and is shown as it is.
 */
export async function saveReceiptSlip(input: {
  packageId: string
  workDate: DayKey
  slipNo: string | null
  note: string
  lines: { materialId: string; qty: number }[]
}): Promise<{ slipId: string; ids: string[] }> {
  return slipResult(await callRpc<{ slip_id: string; ids: string[] }>('gt_save_receipt_slip', {
    p_package: input.packageId,
    p_work_date: input.workDate,
    p_slip_no: input.slipNo,
    p_note: input.note,
    p_lines: input.lines.map((l) => ({ material_id: l.materialId, qty: l.qty })),
  }))
}

/** R8-VT-4: a multi-line issue slip; `itemId` null = «Chung cả gói» for every line; stock checked line by line. */
export async function saveIssueSlip(input: {
  packageId: string
  workDate: DayKey
  slipNo: string | null
  itemId: string | null
  note: string
  lines: GtSlipLine[]
}): Promise<{ slipId: string; ids: string[] }> {
  return slipResult(await callRpc<{ slip_id: string; ids: string[] }>('gt_save_issue_slip', {
    p_package: input.packageId,
    p_work_date: input.workDate,
    p_slip_no: input.slipNo,
    p_item: input.itemId,
    p_note: input.note,
    p_lines: input.lines.map((l) => ({ material_id: l.materialId, step_id: l.stepId, qty: l.qty })),
  }))
}
