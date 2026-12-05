/*
  vt-digest: the Vật tư morning alert email (spec 2026-12-05-vattu §15
  MAIL-1/2, §21 B41/B44; contract §3.4).

  Callers:
    * pg_cron, daily at 00:00 UTC (07:00 in Vietnam), through
      `vt_digest_call()` (0049) and pg_net, with header `x-vt-digest-secret`
      equal to the function secret VT_DIGEST_SECRET;
    * Cấu hình > Email cảnh báo, with the signed-in user's JWT: `status`
      and "Gửi thử" (`test`), active admins only.
  `verify_jwt = false` (config.toml) because pg_cron has no JWT; this
  function checks every call itself, and anything else gets 403.

  Not configured (RESEND_API_KEY, VT_DIGEST_FROM or VT_DIGEST_SECRET unset)
  is a normal answer, never an error: the app keeps working without email.

  supabase-js pinned to the exact version admin-users uses; see the comment
  there for why it is never `@2`.
*/
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.3'
import { computeVtAlerts } from '../_shared/vtAlerts.ts'
import { buildDigest, toAlertInput, vnToday, type DigestRows } from './digest.ts'

function requireEnv(name: string): string {
  const value = Deno.env.get(name)
  if (!value) {
    throw new Error(`vt-digest: missing required environment variable ${name}`)
  }
  return value
}

const SUPABASE_URL = requireEnv('SUPABASE_URL')
const SERVICE_ROLE_KEY = requireEnv('SUPABASE_SERVICE_ROLE_KEY')

/** The secrets without which nothing is sent, in the order the status lists them. */
const SEND_SECRETS = ['RESEND_API_KEY', 'VT_DIGEST_FROM', 'VT_DIGEST_SECRET'] as const

const env = (name: string): string | null => {
  const v = Deno.env.get(name)?.trim()
  return v ? v : null
}

// Same CORS as admin-users: only the app's origin, preflight included.
const ALLOWED_ORIGIN = Deno.env.get('ADMIN_APP_ORIGIN') ?? 'http://localhost:5173'

const CORS = {
  'access-control-allow-origin': ALLOWED_ORIGIN,
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS },
  })

/** service_role client — bypasses RLS. Never returned to the caller. */
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
})

/** Equal strings in time that does not depend on where they differ. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** The pg_cron caller: the shared secret, and only when one is set. */
function isCron(req: Request): boolean {
  const expected = env('VT_DIGEST_SECRET')
  const sent = req.headers.get('x-vt-digest-secret')?.trim()
  return expected !== null && !!sent && sameSecret(sent, expected)
}

/** Resolves the bearer token to an active admin profile (same check as admin-users). */
async function isActiveAdmin(req: Request): Promise<boolean> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer /, '')
  if (!token) return false

  const { data: userData } = await admin.auth.getUser(token)
  const uid = userData.user?.id
  if (!uid) return false

  const { data: profile } = await admin
    .from('profiles')
    .select('id, role, active')
    .eq('id', uid)
    .maybeSingle()

  return profile?.role === 'admin' && profile.active === true
}

const PAGE = 1000

type Page<T> = PromiseLike<{ data: T[] | null; error: unknown }>

/** Every row, a page at a time (PostgREST caps a response at 1000 rows). */
async function readAll<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error('read failed')
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

async function readSettings() {
  const { data, error } = await admin
    .from('vt_settings')
    .select('batch_warn_days, shortage_warn_days, ycxk_warn_days, digest_enabled')
    .eq('id', 1)
    .maybeSingle()
  if (error) throw new Error('read failed')
  return data as { batch_warn_days: number; shortage_warn_days: number; ycxk_warn_days: number; digest_enabled: boolean } | null
}

async function readRecipients(): Promise<string[]> {
  const rows = await readAll<{ email: string }>((a, b) =>
    admin.from('vt_alert_recipients').select('id, email').eq('active', true).order('id').range(a, b))
  return rows.map((r) => r.email)
}

/** Everything the alert rules and the email need, besides settings and recipients. */
async function readDigestData(today: string, settings: DigestRows['settings']) {
  const [projects, materials, figures, requests, lines, progress, stock, batches, assets, warehouses] = await Promise.all([
    readAll<DigestRows['projects'][number]>((a, b) =>
      admin.from('projects').select('id, active, end_date').order('id').range(a, b)),
    readAll<DigestRows['materials'][number] & { code: string; name: string }>((a, b) =>
      admin.from('vt_materials').select('id, code, name, active, warn_threshold').order('id').range(a, b)),
    readAll<DigestRows['figures'][number]>((a, b) =>
      admin.from('vt_project_material')
        .select('project_id, material_id, budget, requested, delivered, issued')
        .order('project_id').order('material_id').range(a, b)),
    readAll<DigestRows['requests'][number]>((a, b) =>
      admin.from('vt_requests').select('id, project_id').order('id').range(a, b)),
    readAll<DigestRows['lines'][number]>((a, b) =>
      admin.from('vt_request_lines')
        .select('id, request_id, material_id, qty, need_by, closed, cancelled, ycxk_no')
        .order('id').range(a, b)),
    readAll<DigestRows['progress'][number]>((a, b) =>
      admin.from('vt_line_progress').select('line_id, delivered').order('line_id').range(a, b)),
    readAll<DigestRows['stock'][number]>((a, b) =>
      admin.from('vt_stock')
        .select('material_id, warehouse_id, location_id, batch_id, qty')
        .order('material_id').order('warehouse_id').order('location_id').order('batch_id').range(a, b)),
    readAll<DigestRows['batches'][number] & { batch_no: string }>((a, b) =>
      admin.from('vt_batches').select('id, batch_no, expiry_date').order('id').range(a, b)),
    readAll<DigestRows['assets'][number]>((a, b) =>
      admin.from('vt_assets')
        .select('id, material_id, active, status')
        .eq('active', true).eq('status', 'in_stock')
        .order('id').range(a, b)),
    readAll<{ id: string; name: string }>((a, b) =>
      admin.from('vt_warehouses').select('id, name').order('id').range(a, b)),
  ])
  const rows: DigestRows = { today, settings, projects, materials, figures, requests, lines, progress, stock, batches, assets }
  return { rows, materials, batches, warehouses }
}

type SendReason = 'not_configured' | 'disabled' | 'no_recipients' | 'nothing' | null

const sendResult = (sent: boolean, reason: SendReason, recipients: number) => json({ sent, reason, recipients })

async function sendEmail(to: string[], subject: string, html: string): Promise<boolean> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${env('RESEND_API_KEY')}`,
    },
    body: JSON.stringify({ from: env('VT_DIGEST_FROM'), to, subject, html }),
  })
  // The body may echo request details; it is drained, never forwarded or
  // logged. The status alone goes to the function logs.
  await res.body?.cancel()
  if (!res.ok) console.error('vt-digest: Resend', res.status)
  return res.ok
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  if (!isCron(req) && !(await isActiveAdmin(req))) return json({ error: 'Forbidden' }, 403)

  let body: { action?: unknown }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }
  if (!body || typeof body !== 'object') return json({ error: 'Invalid JSON' }, 400)
  const action = body.action
  if (action !== 'status' && action !== 'send' && action !== 'test') {
    return json({ error: `Unknown action: ${String(action)}` }, 400)
  }

  try {
    const missing = SEND_SECRETS.filter((name) => env(name) === null)
    const settings = await readSettings()
    const recipients = await readRecipients()
    const digestEnabled = settings?.digest_enabled === true

    if (action === 'status') {
      return json({ configured: missing.length === 0, missing, digestEnabled, recipients: recipients.length })
    }

    // `send` is the daily run: it respects the switch and sends nothing on
    // a quiet day. `test` ("Gửi thử") ignores both, to prove the setup.
    if (missing.length > 0) return sendResult(false, 'not_configured', recipients.length)
    if (action === 'send' && !digestEnabled) return sendResult(false, 'disabled', recipients.length)
    if (recipients.length === 0) return sendResult(false, 'no_recipients', 0)

    const today = vnToday(new Date())
    const settingsRow = settings === null ? null : {
      batch_warn_days: settings.batch_warn_days,
      shortage_warn_days: settings.shortage_warn_days,
      ycxk_warn_days: settings.ycxk_warn_days,
    }
    const data = await readDigestData(today, settingsRow)
    const input = toAlertInput(data.rows)
    const digest = buildDigest({
      today,
      alerts: computeVtAlerts(input),
      materials: data.materials.map((m) => ({ id: m.id, code: m.code, name: m.name })),
      batches: data.batches.map((b) => ({ id: b.id, batchNo: b.batch_no, expiryDate: b.expiry_date })),
      warehouses: data.warehouses,
      batchStock: input.batchStock,
      appUrl: env('VT_APP_URL'),
    })
    if (action === 'send' && !digest.hasContent) return sendResult(false, 'nothing', recipients.length)

    if (!(await sendEmail(recipients, digest.subject, digest.html))) {
      return json({ error: 'Không gửi được email. Kiểm tra RESEND_API_KEY và địa chỉ gửi VT_DIGEST_FROM.' }, 502)
    }
    return sendResult(true, null, recipients.length)
  } catch {
    // A fixed message: nothing read or thrown here may carry a secret out.
    return json({ error: 'Internal error' }, 500)
  }
})
