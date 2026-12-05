import { addDays } from '../../domain/vattu/dates'
import type { AuditEntry, DayKey, ImportLogEntry, ImportLogKind } from '../../domain/vattu/types'
import { supabase } from '../supabase'
import { readAll, textOrNull } from './shared'

/**
 * Lịch sử import and Nhật ký thay đổi (spec §18 VT-AUD, B4). RLS gives
 * these two tables to the admin only; anyone else reads an empty list.
 */

/** Every confirmed import, newest first. */
export async function listImportLog(): Promise<ImportLogEntry[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_import_log')
      .select('id, kind, file_name, row_count, summary, created_at, created_by_name')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    kind: r.kind as ImportLogKind,
    fileName: textOrNull(r.file_name) ?? '',
    rowCount: Number(r.row_count),
    summary: r.summary && typeof r.summary === 'object' ? (r.summary as Record<string, unknown>) : {},
    createdAt: r.created_at as string,
    createdByName: textOrNull(r.created_by_name),
  }))
}

/** Midnight in Vietnam (UTC+7) of a day, as `timestamptz` text. */
const vnMidnight = (day: DayKey): string => `${day}T00:00:00+07:00`

/**
 * The audit trail, newest first, filtered in the database: by table, by
 * actor, and by Vietnam calendar days (`to` inclusive).
 */
export async function listAuditLog(f: { table?: string; actorId?: string; from?: DayKey; to?: DayKey }): Promise<AuditEntry[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) => {
    let q = supabase
      .from('vt_audit_log')
      .select('id, table_name, row_id, op, old_row, new_row, actor_id, actor_name, at')
    if (f.table) q = q.eq('table_name', f.table)
    if (f.actorId) q = q.eq('actor_id', f.actorId)
    if (f.from) q = q.gte('at', vnMidnight(f.from))
    if (f.to) q = q.lt('at', vnMidnight(addDays(f.to, 1)))
    return q.order('at', { ascending: false }).order('id', { ascending: true }).range(a, b)
  })
  const json = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)
  return rows.map((r) => ({
    id: r.id as string,
    tableName: r.table_name as string,
    rowId: r.row_id as string,
    op: r.op as AuditEntry['op'],
    oldRow: json(r.old_row),
    newRow: json(r.new_row),
    actorId: textOrNull(r.actor_id),
    actorName: textOrNull(r.actor_name),
    at: r.at as string,
  }))
}
