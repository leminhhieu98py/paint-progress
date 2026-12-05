import { FunctionsHttpError } from '@supabase/supabase-js'
import type { Settings } from '../../domain/vattu/types'
import { supabase } from '../supabase'
import { NO_PERMISSION, callRpc, readAll, textOrNull, toError } from './shared'

/** Cấu hình (spec §16, §15, contract §3.1/§3.4): Thông số, the alert emails, and the digest function. */

/** The table's defaults (0045), shown when the single row is not visible. */
const DEFAULT_SETTINGS: Settings = {
  defaultLeadDays: 50,
  batchWarnDays: 100,
  shortageWarnDays: 30,
  ycxkWarnDays: 30,
  digestEnabled: false,
  openingDate: null,
  historyNote: null,
}

/** The one `vt_settings` row; every active profile reads it (B4). */
export async function getSettings(): Promise<Settings> {
  const { data, error } = await supabase
    .from('vt_settings')
    .select('default_lead_days, batch_warn_days, shortage_warn_days, ycxk_warn_days, digest_enabled, opening_date, history_note')
    .eq('id', 1)
    .maybeSingle()
  if (error) throw toError(error)
  if (!data) return { ...DEFAULT_SETTINGS }
  const r = data as unknown as Record<string, unknown>
  return {
    defaultLeadDays: Number(r.default_lead_days),
    batchWarnDays: Number(r.batch_warn_days),
    shortageWarnDays: Number(r.shortage_warn_days),
    ycxkWarnDays: Number(r.ycxk_warn_days),
    digestEnabled: Boolean(r.digest_enabled),
    openingDate: textOrNull(r.opening_date),
    historyNote: textOrNull(r.history_note),
  }
}

const SETTINGS_COLUMN: Record<keyof Settings, string> = {
  defaultLeadDays: 'default_lead_days',
  batchWarnDays: 'batch_warn_days',
  shortageWarnDays: 'shortage_warn_days',
  ycxkWarnDays: 'ycxk_warn_days',
  digestEnabled: 'digest_enabled',
  openingDate: 'opening_date',
  historyNote: 'history_note',
}

/** Writes the keys given, and only those (`vt_save_settings`: absent keys are kept). Admin only. */
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const p: Record<string, unknown> = {}
  for (const key of Object.keys(SETTINGS_COLUMN) as Array<keyof Settings>) {
    if (patch[key] !== undefined) p[SETTINGS_COLUMN[key]] = patch[key]
  }
  await callRpc<null>('vt_save_settings', { p })
}

/** The active recipients of the morning digest. Admin only (RLS gives others none). */
export async function listAlertRecipients(): Promise<string[]> {
  const rows = await readAll<{ email: string }>((a, b) =>
    supabase
      .from('vt_alert_recipients')
      .select('id, email')
      .eq('active', true)
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => r.email)
}

/** Replaces the active list (missing ones are deactivated, never deleted). Admin only. */
export async function setAlertRecipients(emails: string[]): Promise<void> {
  await callRpc<null>('vt_set_alert_recipients', { p_emails: emails })
}

/** `vt-digest` `status` (contract §3.4). */
export interface DigestStatus {
  configured: boolean
  /** The secrets not set, by name. */
  missing: string[]
  digestEnabled: boolean
  recipients: number
}

/** `vt-digest` `send` / `test`. */
export interface DigestSendResult {
  sent: boolean
  reason: 'not_configured' | 'disabled' | 'no_recipients' | 'nothing' | null
  recipients: number
}

/**
 * Calls the digest function. supabase-js turns a non-2xx answer into a
 * FunctionsHttpError whose body is only on `.context` (as `adminApi`
 * explains); a 403 is the caller's right, anything with Vietnamese in it is
 * shown as is, the rest generically.
 */
async function invokeDigest<T>(action: 'status' | 'test'): Promise<T> {
  const { data, error } = await supabase.functions.invoke('vt-digest', { body: { action } })
  if (error) {
    let message = String((error as { message?: unknown }).message ?? '')
    if (error instanceof FunctionsHttpError) {
      const res = error.context as Response
      if (res.status === 403) throw new Error(NO_PERMISSION)
      try {
        const body: unknown = await res.json()
        if (body && typeof body === 'object' && 'error' in body) message = String((body as { error: unknown }).error)
      } catch {
        // Not JSON: keep the generic message.
      }
    }
    if (message.startsWith('Failed to send a request')) throw new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.')
    throw new Error(/[^\x20-\x7E\s]/.test(message) ? message : 'Máy chủ từ chối thao tác này. Thử lại sau.')
  }
  return data as T
}

/** Whether the digest can send (secrets, switch, recipients). Admin only. */
export async function getDigestStatus(): Promise<DigestStatus> {
  return invokeDigest<DigestStatus>('status')
}

/** "Gửi thử": sends now, ignoring the switch and the "nothing to report" rule. Admin only. */
export async function sendDigest(action: 'test'): Promise<DigestSendResult> {
  return invokeDigest<DigestSendResult>(action)
}
