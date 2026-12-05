import type { DayKey, Issue, IssueLine, PersonRef } from '../../domain/vattu/types'
import { supabase } from '../supabase'
import {
  STAMP_COLUMNS, callRpc, personColumns, personFromRow, personJson, readAll, stampsOf, textOrNull, toNullableNumber,
  toNumber,
} from './shared'

/** Cấp phát (spec §11 VT-ISS, contract §3.2 IssuePayload). */

/** One line: a stock row of a material, or (asset line) one asset by id with qty 1. */
export interface IssueLineInput {
  materialId: string | null
  qty: number
  warehouseId: string | null
  locationId: string | null
  batchId: string | null
  assetId: string | null
  expiredConfirmed: boolean
  /** An asset line's own Hạn trả (R-MMTBDUE); null takes the header's. */
  returnDueOn: DayKey | null
}

export interface IssueInput {
  projectId: string
  issuedOn: DayKey
  requester: PersonRef | null
  issuer: PersonRef | null
  receiver: PersonRef | null
  usageLocationId: string | null
  note: string | null
  /** Hạn trả of the issued assets (R-MMTBDUE); quantity lines ignore it. */
  returnDueOn: DayKey | null
  lines: IssueLineInput[]
}

/** What the save wrote per line, for the warnings repeated after it (C15). */
export interface IssueResult {
  issueId: string
  lines: Array<{ lineId: string; seq: number; stockBefore: number | null; stockAfter: number | null; outsideBudget: boolean }>
}

export async function listIssues(): Promise<Issue[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_issues')
      .select(
        `id, project_id, issued_on, ${personColumns('requester', 'issuer', 'receiver')}, usage_location_id,`
        + ` usage_location_name, note, historical, cancelled, cancel_reason, edited_at, edited_by_name, ${STAMP_COLUMNS}`,
      )
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.project_id as string,
    issuedOn: r.issued_on as string,
    requester: personFromRow(r, 'requester'),
    issuer: personFromRow(r, 'issuer'),
    receiver: personFromRow(r, 'receiver'),
    usageLocationId: textOrNull(r.usage_location_id),
    usageLocationName: textOrNull(r.usage_location_name),
    note: textOrNull(r.note),
    historical: Boolean(r.historical),
    cancelled: Boolean(r.cancelled),
    cancelReason: textOrNull(r.cancel_reason),
    editedAt: textOrNull(r.edited_at),
    editedByName: textOrNull(r.edited_by_name),
    ...stampsOf(r),
  }))
}

export async function listIssueLines(): Promise<IssueLine[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_issue_lines')
      .select(
        'id, issue_id, seq, material_id, qty, warehouse_id, location_id, batch_id, asset_id, stock_before, stock_after,'
        + ` expired_confirmed, outside_budget, historical, cancelled, replaced_by, ${STAMP_COLUMNS}`,
      )
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    issueId: r.issue_id as string,
    seq: Number(r.seq),
    materialId: textOrNull(r.material_id),
    qty: toNumber(r.qty),
    warehouseId: textOrNull(r.warehouse_id),
    locationId: textOrNull(r.location_id),
    batchId: textOrNull(r.batch_id),
    assetId: textOrNull(r.asset_id),
    stockBefore: toNullableNumber(r.stock_before),
    stockAfter: toNullableNumber(r.stock_after),
    expiredConfirmed: Boolean(r.expired_confirmed),
    outsideBudget: Boolean(r.outside_budget),
    historical: Boolean(r.historical),
    cancelled: Boolean(r.cancelled),
    replacedBy: textOrNull(r.replaced_by),
    ...stampsOf(r),
  }))
}

/** `IssuePayload`: people as ids only -- the name snapshots are read server-side. */
function issuePayload(i: IssueInput): Record<string, unknown> {
  return {
    project_id: i.projectId,
    issued_on: i.issuedOn,
    requester: personJson(i.requester),
    issuer: personJson(i.issuer),
    receiver: personJson(i.receiver),
    usage_location_id: i.usageLocationId,
    note: i.note,
    return_due_on: i.returnDueOn,
    lines: i.lines.map((l) => ({
      material_id: l.materialId,
      qty: l.qty,
      warehouse_id: l.warehouseId,
      location_id: l.locationId,
      batch_id: l.batchId,
      asset_id: l.assetId,
      expired_confirmed: l.expiredConfirmed,
      return_due_on: l.returnDueOn,
    })),
  }
}

function issueResult(data: unknown): IssueResult {
  const r = (data ?? {}) as { issue_id?: unknown; lines?: unknown }
  const lines = Array.isArray(r.lines) ? (r.lines as Array<Record<string, unknown>>) : []
  return {
    issueId: String(r.issue_id ?? ''),
    lines: lines.map((l) => ({
      lineId: String(l.line_id),
      seq: Number(l.seq),
      stockBefore: toNullableNumber(l.stock_before),
      stockAfter: toNullableNumber(l.stock_after),
      outsideBudget: Boolean(l.outside_budget),
    })),
  }
}

/** Saves an issue, lines in order (B24). Admin or Thủ kho. */
export async function createIssue(i: IssueInput): Promise<IssueResult> {
  return issueResult(await callRpc<unknown>('vt_create_issue', { p: issuePayload(i) }))
}

/** Replaces an issue's header and lines (B19/B20). Admin only. */
export async function editIssue(id: string, i: IssueInput): Promise<IssueResult> {
  return issueResult(await callRpc<unknown>('vt_edit_issue', { p_issue: id, p: issuePayload(i) }))
}

/** Cancels an issue with its reason; stock and assets come back. Admin only. */
export async function cancelIssue(id: string, reason: string): Promise<void> {
  await callRpc<null>('vt_cancel_issue', { p_issue: id, p_reason: reason })
}
