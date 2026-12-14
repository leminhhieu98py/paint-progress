import type { GtAuditRow } from '../../domain/goithau/types'
import { supabase } from '../supabase'
import { readAll, textOrNull } from './shared'

/** A package's configuration log (GT-AUD, CR-13), newest first. Admin only (RLS). */
export async function listAuditLog(packageId: string): Promise<GtAuditRow[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('gt_audit_log')
      .select('id, package_id, table_name, row_id, op, old_row, new_row, actor_name, at')
      .eq('package_id', packageId)
      .order('at', { ascending: false })
      .order('id', { ascending: false })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: Number(r.id),
    packageId: textOrNull(r.package_id),
    tableName: r.table_name as string,
    rowId: r.row_id as string,
    op: r.op as GtAuditRow['op'],
    oldRow: (r.old_row as Record<string, unknown> | null) ?? null,
    newRow: (r.new_row as Record<string, unknown> | null) ?? null,
    actorName: textOrNull(r.actor_name),
    at: r.at as string,
  }))
}
