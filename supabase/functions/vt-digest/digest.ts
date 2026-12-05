/**
 * The pure parts of the `vt-digest` Edge Function (spec 2026-12-05-vattu §15
 * MAIL-1, contract §3.4): the rows it reads turned into the shared alert
 * input, and the morning email built from the alerts.
 *
 * It imports only the shared alert rules and uses no Node, Deno or browser
 * API, so Deno runs it in the function and Vitest runs it under Node (tests in
 * `src/lib/vtDigest.test.ts`).
 */
import { alertCounts, VT_ALERT_META, type VtAlert, type VtAlertInput, type VtAlertKind } from '../_shared/vtAlerts.ts'

const VN_OFFSET_MS = 7 * 60 * 60 * 1000

/** The Vietnam calendar day at `now` (the database's `vt_today()`). */
export function vnToday(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10)
}

type Num = number | string

/** PostgREST sends numeric as a JSON number, but a string is read the same way. */
const num = (v: Num): number => Number(v)
const numOrNull = (v: Num | null): number | null => (v === null ? null : Number(v))

/** What the function reads, as PostgREST returns it (snake_case). */
export interface DigestRows {
  today: string
  /** `vt_settings` id 1; null when the row is not there. */
  settings: { batch_warn_days: number; shortage_warn_days: number; ycxk_warn_days: number } | null
  projects: Array<{ id: string; active: boolean; end_date: string | null }>
  materials: Array<{ id: string; active: boolean; warn_threshold: Num | null }>
  /** `vt_project_material`. */
  figures: Array<{ project_id: string; material_id: string; budget: Num | null; requested: Num; delivered: Num; issued: Num }>
  requests: Array<{ id: string; project_id: string }>
  lines: Array<{
    id: string; request_id: string; material_id: string; qty: Num; need_by: string | null
    closed: boolean; cancelled: boolean; ycxk_no: string | null
  }>
  /** `vt_line_progress`. */
  progress: Array<{ line_id: string; delivered: Num }>
  /** `vt_stock`. */
  stock: Array<{ material_id: string; warehouse_id: string; batch_id: string | null; qty: Num }>
  batches: Array<{ id: string; expiry_date: string }>
  assets: Array<{ material_id: string | null; active: boolean; status: string }>
}

/** `vt_settings` column defaults (0045), used when the row is not visible. */
const DEFAULT_WARN_DAYS = { batchWarnDays: 100, shortageWarnDays: 30, ycxkWarnDays: 30 }

const round2 = (n: number): number => {
  const r = Math.round(n * 100) / 100
  return r === 0 ? 0 : r
}

/**
 * The shared alert input from the rows read, the way the app builds it:
 * batch stock = positive stock rows summed per batch × warehouse; material
 * stock = every stock row plus one per active in-stock asset
 * (`calc.stockByMaterial`).
 */
export function toAlertInput(rows: DigestRows): VtAlertInput {
  const projectOf = new Map(rows.requests.map((r) => [r.id, r.project_id]))
  const delivered = new Map(rows.progress.map((p) => [p.line_id, num(p.delivered)]))
  const expiry = new Map(rows.batches.map((b) => [b.id, b.expiry_date]))

  const lines: VtAlertInput['lines'] = []
  for (const l of rows.lines) {
    const projectId = projectOf.get(l.request_id)
    if (projectId === undefined) continue
    lines.push({
      id: l.id, projectId, materialId: l.material_id, qty: num(l.qty), delivered: delivered.get(l.id) ?? 0,
      needBy: l.need_by, closed: l.closed, cancelled: l.cancelled, ycxkNo: l.ycxk_no,
    })
  }

  const batchStock = new Map<string, VtAlertInput['batchStock'][number]>()
  const materialStock = new Map<string, number>()
  for (const s of rows.stock) {
    const qty = num(s.qty)
    materialStock.set(s.material_id, (materialStock.get(s.material_id) ?? 0) + qty)
    if (s.batch_id === null || !(qty > 0)) continue
    const expiryDate = expiry.get(s.batch_id)
    if (expiryDate === undefined) continue
    const key = `${s.batch_id}|${s.warehouse_id}`
    const row = batchStock.get(key)
    if (row) row.qty = round2(row.qty + qty)
    else batchStock.set(key, { batchId: s.batch_id, materialId: s.material_id, warehouseId: s.warehouse_id, expiryDate, qty })
  }
  for (const a of rows.assets) {
    if (a.material_id === null || !a.active || a.status !== 'in_stock') continue
    materialStock.set(a.material_id, (materialStock.get(a.material_id) ?? 0) + 1)
  }

  return {
    today: rows.today,
    settings: rows.settings === null
      ? { ...DEFAULT_WARN_DAYS }
      : {
          batchWarnDays: rows.settings.batch_warn_days,
          shortageWarnDays: rows.settings.shortage_warn_days,
          ycxkWarnDays: rows.settings.ycxk_warn_days,
        },
    projects: rows.projects.map((p) => ({ id: p.id, active: p.active, endDate: p.end_date })),
    materials: rows.materials.map((m) => ({ id: m.id, active: m.active, warnThreshold: numOrNull(m.warn_threshold) })),
    figures: rows.figures.map((f) => ({
      projectId: f.project_id, materialId: f.material_id, budget: numOrNull(f.budget),
      requested: num(f.requested), delivered: num(f.delivered), issued: num(f.issued),
    })),
    lines,
    batchStock: [...batchStock.values()],
    materialStock: [...materialStock].map(([materialId, qty]) => ({ materialId, qty: round2(qty) })),
  }
}

export interface DigestInput {
  today: string
  alerts: VtAlert[]
  materials: Array<{ id: string; code: string; name: string }>
  batches: Array<{ id: string; batchNo: string; expiryDate: string }>
  warehouses: Array<{ id: string; name: string }>
  /** The stock of each batch × warehouse (the alert input's `batchStock`): the "Tồn" column. */
  batchStock: Array<{ batchId: string; warehouseId: string; qty: number }>
  /** The app's address; the "Mở Vật tư" link is left out without it. */
  appUrl: string | null
}

const MISSING = '-'
const QTY = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** `YYYY-MM-DD` → `DD/MM/YYYY`. */
const formatDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`

const CELL = 'border:1px solid #d9d9d9;padding:4px 8px;text-align:left'
const NUM_CELL = 'border:1px solid #d9d9d9;padding:4px 8px;text-align:center'
const HEAD = 'background:#fafafa;font-weight:600'

function table(id: string, head: string[], body: string[][], numeric: number[]): string {
  const style = (i: number) => (numeric.includes(i) ? NUM_CELL : CELL)
  const th = head.map((h, i) => `<th style="${style(i)};${HEAD}">${escapeHtml(h)}</th>`).join('')
  const trs = body.map((r) => `<tr>${r.map((c, i) => `<td style="${style(i)}">${escapeHtml(c)}</td>`).join('')}</tr>`)
  return `<table id="${id}" style="border-collapse:collapse;font-size:13px;margin:0 0 16px">`
    + `<tr>${th}</tr>${trs.join('')}</table>`
}

const BATCH_HEAD = ['Mã vật tư', 'Tên vật tư', 'Batch', 'HSD', 'Số ngày', 'Tồn', 'Kho']

/**
 * One Vietnamese HTML email (MAIL-1): the expired and the expiring batches
 * (code, name, batch, HSD, days, stock, warehouse), then how many alerts of
 * every other kind there are, then a link to /vat-tu when the app's address
 * is known. `hasContent` is false when there is no alert at all: the daily
 * run sends nothing then, "Gửi thử" still sends the "Không có cảnh báo" body.
 */
export function buildDigest(input: DigestInput): { subject: string; html: string; hasContent: boolean } {
  const subject = `Cảnh báo vật tư ${formatDay(input.today)}`
  const materials = new Map(input.materials.map((m) => [m.id, m]))
  const batches = new Map(input.batches.map((b) => [b.id, b]))
  const warehouses = new Map(input.warehouses.map((w) => [w.id, w.name]))
  const stock = new Map<string, number>()
  for (const s of input.batchStock) {
    const key = `${s.batchId}|${s.warehouseId}`
    stock.set(key, (stock.get(key) ?? 0) + s.qty)
  }

  const batchRows = (kind: 'batch_expired' | 'batch_expiring'): string[][] =>
    input.alerts
      .filter((a) => a.kind === kind)
      .map((a) => {
        const m = a.materialId === null ? undefined : materials.get(a.materialId)
        const b = a.batchId === null ? undefined : batches.get(a.batchId)
        const qty = stock.get(`${a.batchId}|${a.warehouseId}`)
        return {
          expiry: b?.expiryDate ?? '',
          cells: [
            m?.code ?? MISSING,
            m?.name ?? MISSING,
            b?.batchNo ?? MISSING,
            b ? formatDay(b.expiryDate) : MISSING,
            kind === 'batch_expired' ? `quá hạn ${a.days ?? 0} ngày` : `còn ${a.days ?? 0} ngày`,
            qty === undefined ? MISSING : QTY.format(qty),
            (a.warehouseId === null ? undefined : warehouses.get(a.warehouseId)) ?? MISSING,
          ],
        }
      })
      // Oldest HSD first, then by code and warehouse.
      .sort((x, y) => (x.expiry < y.expiry ? -1 : x.expiry > y.expiry ? 1 : 0)
        || x.cells[0].localeCompare(y.cells[0], 'vi')
        || x.cells[6].localeCompare(y.cells[6], 'vi'))
      .map((r) => r.cells)

  const parts: string[] = [`<h2 style="font-size:18px;margin:0 0 16px">${escapeHtml(subject)}</h2>`]
  const expiredRows = batchRows('batch_expired')
  const expiringRows = batchRows('batch_expiring')
  if (expiredRows.length > 0) {
    parts.push(`<h3 style="font-size:15px;margin:0 0 8px">Batch hết hạn (${expiredRows.length})</h3>`)
    parts.push(table('vt-expired', BATCH_HEAD, expiredRows, [3, 4, 5]))
  }
  if (expiringRows.length > 0) {
    parts.push(`<h3 style="font-size:15px;margin:0 0 8px">Batch sắp hết hạn (${expiringRows.length})</h3>`)
    parts.push(table('vt-expiring', BATCH_HEAD, expiringRows, [3, 4, 5]))
  }

  const counts = alertCounts(input.alerts)
  // VT_ALERT_META lists the kinds in ALR order.
  const others = (Object.keys(VT_ALERT_META) as VtAlertKind[])
    .filter((k) => k !== 'batch_expired' && k !== 'batch_expiring' && counts[k].alerts > 0)
  if (others.length > 0) {
    parts.push('<h3 style="font-size:15px;margin:0 0 8px">Cảnh báo khác</h3>')
    parts.push(table(
      'vt-counts',
      ['Cảnh báo', 'Số cảnh báo', 'Số mã vật tư'],
      others.map((k) => [VT_ALERT_META[k].title, String(counts[k].alerts), String(counts[k].materials)]),
      [1, 2],
    ))
  }

  const hasContent = input.alerts.length > 0
  if (!hasContent) parts.push('<p style="margin:0 0 16px">Không có cảnh báo.</p>')
  if (input.appUrl !== null && input.appUrl.trim() !== '') {
    const href = `${input.appUrl.trim().replace(/\/+$/, '')}/vat-tu`
    parts.push(`<p style="margin:0 0 16px"><a href="${escapeHtml(href)}">Mở Vật tư</a></p>`)
  }

  const html = '<!doctype html><html lang="vi"><head><meta charset="utf-8"></head>'
    + `<body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f1f1f">${parts.join('')}</body></html>`
  return { subject, html, hasContent }
}
