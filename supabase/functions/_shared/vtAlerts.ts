/**
 * The Vật tư alert rules (spec 2026-12-05-vattu §5 VT-ALR, §21 C14/B36/B39/B41),
 * in one pure module shared by the app (`src/domain/vattu/alerts.ts`
 * re-exports it) and the `vt-digest` Edge Function, so the morning email and
 * the dashboard can never disagree.
 *
 * It imports nothing and uses no Node, Deno or browser API: Deno runs it in
 * the function and Vitest runs it under Node (tests in
 * `src/domain/vattu/alerts.test.ts`). Days are `YYYY-MM-DD` strings; "today"
 * is the caller's Vietnam calendar day.
 */

export type VtAlertKind =
  | 'late_delivery'
  | 'over_request'
  | 'over_received'
  | 'batch_expired'
  | 'over_budget'
  | 'workshop_over'
  | 'project_end_short'
  | 'no_request'
  | 'no_ycxk'
  | 'batch_expiring'
  | 'below_threshold'

/** đỏ / cam / vàng. */
export type VtAlertSeverity = 'red' | 'orange' | 'yellow'

export const VT_ALERT_META: Record<VtAlertKind, { code: string; severity: VtAlertSeverity; title: string }> = {
  late_delivery: { code: 'ALR-1', severity: 'red', title: 'Quá hạn giao hàng' },
  over_request: { code: 'ALR-2', severity: 'red', title: 'Vượt Budget' },
  over_received: { code: 'ALR-3', severity: 'red', title: 'Vượt số lượng mua' },
  batch_expired: { code: 'ALR-4', severity: 'red', title: 'Batch hết hạn' },
  over_budget: { code: 'ALR-5', severity: 'orange', title: 'Vượt dự trù' },
  workshop_over: { code: 'ALR-6', severity: 'orange', title: 'Toàn xưởng vượt dự kiến' },
  project_end_short: { code: 'ALR-7', severity: 'orange', title: 'Sắp kết thúc dự án nhưng chưa đủ vật tư' },
  no_request: { code: 'ALR-8', severity: 'orange', title: 'Chưa có phiếu đề xuất' },
  no_ycxk: { code: 'ALR-9', severity: 'orange', title: 'Chưa có YCXK' },
  batch_expiring: { code: 'ALR-10', severity: 'orange', title: 'Batch sắp hết hạn' },
  below_threshold: { code: 'ALR-11', severity: 'yellow', title: 'Tồn kho dưới ngưỡng' },
}

export interface VtAlertInput {
  today: string
  settings: { batchWarnDays: number; shortageWarnDays: number; ycxkWarnDays: number }
  projects: Array<{ id: string; active: boolean; endDate: string | null }>
  materials: Array<{ id: string; active: boolean; warnThreshold: number | null }>
  /** B, R, D, I per (project, material), as `vt_project_material` gives them. */
  figures: Array<{ projectId: string; materialId: string; budget: number | null; requested: number; delivered: number; issued: number }>
  lines: Array<{
    id: string; projectId: string; materialId: string; qty: number; delivered: number; needBy: string | null
    closed: boolean; cancelled: boolean; ycxkNo: string | null
  }>
  /** Good stock rows > 0 summed per batch × warehouse. */
  batchStock: Array<{ batchId: string; materialId: string; warehouseId: string; expiryDate: string; qty: number }>
  /** Physical stock per material (calc.stockByMaterial). */
  materialStock: Array<{ materialId: string; qty: number }>
}

/**
 * One alert. `days`: ALR-1 days late, ALR-4 days since expiry, ALR-10 days
 * left, ALR-7/8/9 days to the project's end (negative once past). `value`:
 * the excess for ALR-2/3/5/6, the shortage B − D for ALR-7, the stock for
 * ALR-11; null otherwise.
 */
export interface VtAlert {
  kind: VtAlertKind
  code: string
  severity: VtAlertSeverity
  projectId: string | null
  materialId: string | null
  lineId: string | null
  batchId: string | null
  warehouseId: string | null
  days: number | null
  value: number | null
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Noon UTC of a day: whole-day arithmetic that no clock change can tip. */
function utcNoon(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return Date.UTC(y, m - 1, d, 12)
}

/** `to − from` in whole days. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcNoon(to) - utcNoon(from)) / MS_PER_DAY)
}

/**
 * Quantities are `numeric(14,2)`; a sum computed here in binary floating point
 * can land a hair off (0.1 + 0.2), so every comparison is made on a
 * difference rounded to the cent.
 */
const round2 = (n: number): number => {
  const r = Math.round(n * 100) / 100
  return r === 0 ? 0 : r
}

/** The project window of ALR-7/8/9 (C14): active, with an end date at most `n` days away, past ends included. */
export function inProjectWindow(p: { active: boolean; endDate: string | null }, today: string, n: number): boolean {
  return p.active && p.endDate !== null && daysBetween(today, p.endDate) <= n
}

const SEVERITY_ORDER: Record<VtAlertSeverity, number> = { red: 0, orange: 1, yellow: 2 }

const codeNumber = (code: string): number => Number(code.slice(code.indexOf('-') + 1))

function cmpKey(a: string | null, b: string | null): number {
  const x = a ?? ''
  const y = b ?? ''
  return x < y ? -1 : x > y ? 1 : 0
}

function compareAlerts(a: VtAlert, b: VtAlert): number {
  return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    || codeNumber(a.code) - codeNumber(b.code)
    || cmpKey(a.projectId, b.projectId)
    || cmpKey(a.materialId, b.materialId)
    || cmpKey(a.lineId, b.lineId)
    || cmpKey(a.batchId, b.batchId)
    || cmpKey(a.warehouseId, b.warehouseId)
}

function alert(kind: VtAlertKind, at: Partial<Omit<VtAlert, 'kind' | 'code' | 'severity'>>): VtAlert {
  const { code, severity } = VT_ALERT_META[kind]
  return {
    kind, code, severity,
    projectId: at.projectId ?? null,
    materialId: at.materialId ?? null,
    lineId: at.lineId ?? null,
    batchId: at.batchId ?? null,
    warehouseId: at.warehouseId ?? null,
    days: at.days ?? null,
    value: at.value ?? null,
  }
}

/** Every alert of the day, sorted by severity, code, project, material, line, batch. */
export function computeVtAlerts(input: VtAlertInput): VtAlert[] {
  const { today, settings } = input
  const out: VtAlert[] = []
  // A project the list does not hold is treated as inactive.
  const projects = new Map(input.projects.map((p) => [p.id, p]))
  const windowDays = (projectId: string, n: number): number | null => {
    const p = projects.get(projectId)
    return p && inProjectWindow(p, today, n) ? daysBetween(today, p.endDate as string) : null
  }

  for (const l of input.lines) {
    // ALR-1: open, not cancelled, not fully delivered, past its need-by day.
    if (!l.cancelled && !l.closed && round2(l.qty - l.delivered) > 0 && l.needBy !== null && today > l.needBy) {
      out.push(alert('late_delivery', {
        projectId: l.projectId, materialId: l.materialId, lineId: l.id, days: daysBetween(l.needBy, today),
      }))
    }
    // ALR-9: every non-cancelled line, closed ones included, with no YCXK number.
    if (!l.cancelled && (l.ycxkNo ?? '').trim() === '') {
      const days = windowDays(l.projectId, settings.ycxkWarnDays)
      if (days !== null) {
        out.push(alert('no_ycxk', { projectId: l.projectId, materialId: l.materialId, lineId: l.id, days }))
      }
    }
  }

  const workshop = new Map<string, { budget: number; issued: number }>()
  for (const f of input.figures) {
    const at = { projectId: f.projectId, materialId: f.materialId }
    const overRequest = round2(f.issued - f.requested)
    if (overRequest > 0) out.push(alert('over_request', { ...at, value: overRequest }))
    const overReceived = round2(f.issued - f.delivered)
    if (overReceived > 0) out.push(alert('over_received', { ...at, value: overReceived }))
    if (f.budget !== null && f.budget > 0) {
      const overBudget = round2(f.issued - f.budget)
      if (overBudget > 0) out.push(alert('over_budget', { ...at, value: overBudget }))
    }
    const short = round2((f.budget ?? 0) - f.delivered)
    if (short > 0) {
      const days = windowDays(f.projectId, settings.shortageWarnDays)
      if (days !== null) out.push(alert('project_end_short', { ...at, days, value: short }))
    }
    if (f.budget !== null && f.budget > 0 && f.requested === 0) {
      const days = windowDays(f.projectId, settings.ycxkWarnDays)
      if (days !== null) out.push(alert('no_request', { ...at, days }))
    }
    const w = workshop.get(f.materialId) ?? { budget: 0, issued: 0 }
    w.budget += f.budget ?? 0
    w.issued += f.issued
    workshop.set(f.materialId, w)
  }
  for (const [materialId, w] of workshop) {
    const over = round2(w.issued - w.budget)
    if (round2(w.budget) > 0 && over > 0) out.push(alert('workshop_over', { materialId, value: over }))
  }

  for (const b of input.batchStock) {
    if (!(b.qty > 0)) continue
    const at = { batchId: b.batchId, materialId: b.materialId, warehouseId: b.warehouseId }
    const left = daysBetween(today, b.expiryDate)
    if (left < 0) out.push(alert('batch_expired', { ...at, days: -left }))
    else if (left <= settings.batchWarnDays) out.push(alert('batch_expiring', { ...at, days: left }))
  }

  const stock = new Map<string, number>()
  for (const s of input.materialStock) stock.set(s.materialId, (stock.get(s.materialId) ?? 0) + s.qty)
  for (const m of input.materials) {
    if (!m.active || m.warnThreshold === null) continue
    const qty = round2(stock.get(m.id) ?? 0)
    if (qty <= m.warnThreshold) out.push(alert('below_threshold', { materialId: m.id, value: qty }))
  }

  return out.sort(compareAlerts)
}

/** Active projects that have a budget but no end date: listed once as "Dự án chưa có ngày kết thúc" (C14). */
export function projectsWithoutEndDate(input: VtAlertInput): string[] {
  const budgeted = new Set(input.figures.filter((f) => f.budget !== null && f.budget > 0).map((f) => f.projectId))
  return input.projects.filter((p) => p.active && p.endDate === null && budgeted.has(p.id)).map((p) => p.id)
}

/** Per kind: the number of alerts and of distinct materials (B39: the dashboard counts materials). */
export function alertCounts(alerts: VtAlert[]): Record<VtAlertKind, { alerts: number; materials: number }> {
  const materials = new Map<VtAlertKind, Set<string>>()
  const counts = {} as Record<VtAlertKind, { alerts: number; materials: number }>
  for (const kind of Object.keys(VT_ALERT_META) as VtAlertKind[]) {
    counts[kind] = { alerts: 0, materials: 0 }
    materials.set(kind, new Set())
  }
  for (const a of alerts) {
    counts[a.kind].alerts += 1
    if (a.materialId !== null) materials.get(a.kind)?.add(a.materialId)
  }
  for (const [kind, set] of materials) counts[kind].materials = set.size
  return counts
}
