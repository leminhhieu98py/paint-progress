import type { PersonRef, Stamped } from '../../domain/vattu/types'

/**
 * What every Vật tư API module shares (contract §4.4). The error mapping,
 * the pager and the RPC call are Piping's (`pipingApi/shared.ts`): the
 * 0046–0048 functions raise in the same style -- P0001 Vietnamese shown as
 * is, 42501 caller checks.
 */
export {
  NO_PERMISSION, NOT_SAVED, toError, readAll, callRpc, requireRows, toNumber, type DbError,
} from '../pipingApi/shared'

/** What a confirmed import returns: the log row and the counts the function wrote. */
export interface VtImportResult {
  logId: string
  summary: Record<string, unknown>
}

/** The import functions return their counts plus "log_id". */
export function vtImportResult(data: unknown): VtImportResult {
  const { log_id: logId, ...summary } = (data ?? {}) as Record<string, unknown>
  return { logId: String(logId ?? ''), summary }
}

/** A nullable `numeric` column: PostgREST sends a JSON number or a numeric string. */
export const toNullableNumber = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

/** A nullable text, date or uuid column. */
export const textOrNull = (v: unknown): string | null => (v as string | null | undefined) ?? null

/** The `PersonJson` of the RPCs: the two ids; the name snapshot is read server-side (§2.3 vt_resolve_person). */
export function personJson(p: PersonRef | null): { employee_id: string | null; profile_id: string | null } | null {
  return p === null ? null : { employee_id: p.employeeId, profile_id: p.profileId }
}

/** The `<prefix>_employee_id / _profile_id / _name` triple of a row (CR-4); null when all three are null. */
export function personFromRow(row: Record<string, unknown>, prefix: string): PersonRef | null {
  const employeeId = textOrNull(row[`${prefix}_employee_id`])
  const profileId = textOrNull(row[`${prefix}_profile_id`])
  const name = textOrNull(row[`${prefix}_name`])
  if (employeeId === null && profileId === null && name === null) return null
  return { employeeId, profileId, name: name ?? '' }
}

/** The person columns to select for each prefix. */
export const personColumns = (...prefixes: string[]): string =>
  prefixes.map((p) => `${p}_employee_id, ${p}_profile_id, ${p}_name`).join(', ')

/** The stamp columns every editable vt_ table carries. */
export const STAMP_COLUMNS = 'created_at, created_by_name, updated_at, updated_by_name'

export function stampsOf(r: Record<string, unknown>): Stamped {
  return {
    createdAt: r.created_at as string,
    createdByName: textOrNull(r.created_by_name),
    updatedAt: r.updated_at as string,
    updatedByName: textOrNull(r.updated_by_name),
  }
}
