import { type VtAlert, type VtAlertInput, type VtAlertSeverity } from '../../../domain/vattu/alerts'
import type {
  Asset, Batch, LineProgress, Material, ProjectFigures, ProjectPhase, Request, RequestLine, Settings, StockRow, VtProject,
} from '../../../domain/vattu/types'
import { APP_BASE_PATH } from '../../../config'
import { compareVt } from '../components/vtCompare'

/**
 * The figures of Tổng quan (VT-DSH-1), pure: the stat cards, the value of
 * each project, the alerts grouped for the panel. Nothing is read here.
 */

/** Đang hoạt động (default), Ngưng, or every project. */
export type ProjectStatusFilter = 'active' | 'inactive' | 'all'

export interface OverviewFilters {
  status: ProjectStatusFilter
  phase: ProjectPhase | null
}

export const DEFAULT_OVERVIEW_FILTERS: OverviewFilters = { status: 'active', phase: null }

export function projectPasses(p: VtProject, f: OverviewFilters): boolean {
  if (f.status === 'active' && !p.active) return false
  if (f.status === 'inactive' && p.active) return false
  return f.phase === null || p.phase === f.phase
}

const round2 = (n: number): number => Math.round(n * 100) / 100

/**
 * The shared alert rules' input from the rows the screen read, built as the
 * digest builds it (`vt-digest/digest.ts`): a line's project from its
 * request, its delivered quantity from the line progress; batch stock = the
 * positive stock rows summed per batch × warehouse; material stock = stock
 * rows plus active in-stock assets.
 */
export function buildAlertInput(i: {
  today: string
  settings: Settings
  projects: VtProject[]
  materials: Material[]
  figures: ProjectFigures[]
  requests: Request[]
  lines: RequestLine[]
  progress: LineProgress[]
  stock: StockRow[]
  batches: Batch[]
  assets: Asset[]
}): VtAlertInput {
  const projectOf = new Map(i.requests.map((r) => [r.id, r.projectId]))
  const delivered = new Map(i.progress.map((p) => [p.lineId, p.delivered]))
  const expiry = new Map(i.batches.map((b) => [b.id, b.expiryDate]))

  const lines: VtAlertInput['lines'] = []
  for (const l of i.lines) {
    const projectId = projectOf.get(l.requestId)
    if (projectId === undefined) continue
    lines.push({
      id: l.id, projectId, materialId: l.materialId, qty: l.qty, delivered: delivered.get(l.id) ?? 0,
      needBy: l.needBy, closed: l.closed, cancelled: l.cancelled, ycxkNo: l.ycxkNo,
    })
  }

  const batchStock = new Map<string, VtAlertInput['batchStock'][number]>()
  const materialStock = new Map<string, number>()
  for (const s of i.stock) {
    materialStock.set(s.materialId, (materialStock.get(s.materialId) ?? 0) + s.qty)
    if (s.batchId === null || !(s.qty > 0)) continue
    const expiryDate = expiry.get(s.batchId)
    if (expiryDate === undefined) continue
    const key = `${s.batchId}|${s.warehouseId}`
    const row = batchStock.get(key)
    if (row) row.qty = round2(row.qty + s.qty)
    else batchStock.set(key, { batchId: s.batchId, materialId: s.materialId, warehouseId: s.warehouseId, expiryDate, qty: s.qty })
  }
  for (const a of i.assets) {
    if (a.materialId === null || !a.active || a.status !== 'in_stock') continue
    materialStock.set(a.materialId, (materialStock.get(a.materialId) ?? 0) + 1)
  }

  return {
    today: i.today,
    settings: {
      batchWarnDays: i.settings.batchWarnDays,
      shortageWarnDays: i.settings.shortageWarnDays,
      ycxkWarnDays: i.settings.ycxkWarnDays,
    },
    projects: i.projects.map((p) => ({ id: p.id, active: p.active, endDate: p.endDate })),
    materials: i.materials.map((m) => ({ id: m.id, active: m.active, warnThreshold: m.warnThreshold })),
    figures: i.figures.map((f) => ({
      projectId: f.projectId, materialId: f.materialId, budget: f.budget, requested: f.requested,
      delivered: f.delivered, issued: f.issued,
    })),
    lines,
    batchStock: [...batchStock.values()],
    materialStock: [...materialStock].map(([materialId, qty]) => ({ materialId, qty: round2(qty) })),
  }
}

export interface DistinctCount {
  /** Distinct materials (B39). */
  materials: number
  lines: number
}

export interface OverviewStats {
  /** Tổng số mã vật tư: active codes. */
  activeCodes: number
  /** Tổng tồn kho (C8): codes with physical stock > 0. */
  stockedCodes: number
  /** Giá trị tồn kho of the codes in stock: priced ones valued, unpriced ones counted (B38). */
  stockValue: { value: number; unpriced: number; priced: number }
  /** Vật tư dưới ngưỡng (ALR-11). */
  belowThreshold: number
  /** Vật tư đang chờ mua: open lines (not closed, not cancelled) not delivered in full. */
  pending: DistinctCount
  /** Vật tư giao trễ (ALR-1). */
  late: DistinctCount
}

/**
 * The stat cards. The catalogue and stock ones are workshop-wide; waiting
 * and late lines count only the projects `keepProject` keeps (the page's
 * project filters).
 */
export function overviewStats(i: {
  materials: Material[]
  stock: Map<string, number>
  requests: Request[]
  lines: RequestLine[]
  progress: LineProgress[]
  alerts: VtAlert[]
  keepProject: (projectId: string) => boolean
}): OverviewStats {
  let value = 0
  let unpriced = 0
  let priced = 0
  let stockedCodes = 0
  for (const m of i.materials) {
    const qty = i.stock.get(m.id) ?? 0
    if (!(qty > 0)) continue
    stockedCodes += 1
    if (m.unitPrice === null) unpriced += 1
    else {
      priced += 1
      value += qty * m.unitPrice
    }
  }

  const projectOf = new Map(i.requests.map((r) => [r.id, r.projectId]))
  const delivered = new Map(i.progress.map((p) => [p.lineId, p.delivered]))
  const pendingLines = i.lines.filter((l) => {
    const projectId = projectOf.get(l.requestId)
    return projectId !== undefined && i.keepProject(projectId) && !l.closed && !l.cancelled
      && (delivered.get(l.id) ?? 0) < l.qty
  })
  const late = i.alerts.filter((a) => a.kind === 'late_delivery' && a.projectId !== null && i.keepProject(a.projectId))
  const below = new Set(i.alerts.filter((a) => a.kind === 'below_threshold').map((a) => a.materialId))

  return {
    activeCodes: i.materials.filter((m) => m.active).length,
    stockedCodes,
    stockValue: { value: round2(value), unpriced, priced },
    belowThreshold: below.size,
    pending: { materials: new Set(pendingLines.map((l) => l.materialId)).size, lines: pendingLines.length },
    late: { materials: new Set(late.map((a) => a.materialId)).size, lines: late.length },
  }
}

/** One row of the per-project table, every figure a value in VND (B38: unpriced materials left out). */
export interface ProjectValueRow {
  project: VtProject
  budget: number
  requested: number
  delivered: number
  issued: number
  /** Còn lại = Σ (B − R) over the pairs with a budget line; null without any. */
  left: number | null
  /** % sử dụng = issued / budget; null without a budget value. */
  pctUsed: number | null
}

export type ProjectValueTotals = Omit<ProjectValueRow, 'project'>

/** The value of each project kept that has any figure, ordered by project code. */
export function projectValueRows(i: {
  projects: VtProject[]
  materials: Material[]
  figures: ProjectFigures[]
  keepProject: (projectId: string) => boolean
}): ProjectValueRow[] {
  const price = new Map(i.materials.map((m) => [m.id, m.unitPrice]))
  const sums = new Map<string, { budget: number; requested: number; delivered: number; issued: number; left: number | null }>()
  for (const f of i.figures) {
    if (!i.keepProject(f.projectId) || !price.has(f.materialId)) continue
    const p = price.get(f.materialId) ?? null
    const s = sums.get(f.projectId) ?? { budget: 0, requested: 0, delivered: 0, issued: 0, left: null }
    if (p !== null) {
      s.budget += (f.budget ?? 0) * p
      s.requested += f.requested * p
      s.delivered += f.delivered * p
      s.issued += f.issued * p
      if (f.budget !== null) s.left = (s.left ?? 0) + (f.budget - f.requested) * p
    }
    sums.set(f.projectId, s)
  }
  const rows: ProjectValueRow[] = []
  for (const project of i.projects) {
    const s = sums.get(project.id)
    if (s === undefined) continue
    rows.push({
      project,
      budget: round2(s.budget),
      requested: round2(s.requested),
      delivered: round2(s.delivered),
      issued: round2(s.issued),
      left: s.left === null ? null : round2(s.left),
      pctUsed: s.budget > 0 ? s.issued / s.budget : null,
    })
  }
  return rows.sort((a, b) => compareVt(a.project.code, b.project.code))
}

export function projectValueTotals(rows: readonly ProjectValueRow[]): ProjectValueTotals {
  const sum = (pick: (r: ProjectValueRow) => number) => round2(rows.reduce((s, r) => s + pick(r), 0))
  const withLeft = rows.filter((r) => r.left !== null)
  const budget = sum((r) => r.budget)
  const issued = sum((r) => r.issued)
  return {
    budget,
    requested: sum((r) => r.requested),
    delivered: sum((r) => r.delivered),
    issued,
    left: withLeft.length === 0 ? null : round2(withLeft.reduce((s, r) => s + (r.left ?? 0), 0)),
    pctUsed: budget > 0 ? issued / budget : null,
  }
}

export const SEVERITIES: readonly VtAlertSeverity[] = ['red', 'orange', 'yellow']

export const SEVERITY_LABEL: Record<VtAlertSeverity, string> = { red: 'Đỏ', orange: 'Cam', yellow: 'Vàng' }

export interface AlertProjectGroup {
  /** Null: the workshop's alerts (a material or a batch, no project). */
  projectId: string | null
  project: VtProject | null
  alerts: VtAlert[]
}

export interface AlertGroup {
  severity: VtAlertSeverity
  count: number
  projects: AlertProjectGroup[]
}

/** `ALR-10` after `ALR-9`. */
const ruleNo = (a: VtAlert) => Number(a.code.replace(/\D/g, ''))

/**
 * The Cảnh báo panel: by severity (đỏ, cam, vàng), inside by project (B42),
 * projects by code and the workshop's own alerts last; a project's alerts by
 * rule, then material code. Alerts of projects `keepProject` drops are left
 * out; the workshop's always stay. Empty severities are left out.
 */
export function groupAlerts(i: {
  alerts: VtAlert[]
  projects: VtProject[]
  materials: Material[]
  keepProject: (projectId: string) => boolean
}): AlertGroup[] {
  const projects = new Map(i.projects.map((p) => [p.id, p]))
  const codeOf = new Map(i.materials.map((m) => [m.id, m.code]))
  const materialCode = (a: VtAlert) => (a.materialId === null ? '' : codeOf.get(a.materialId) ?? '')
  const order = (a: VtAlert, b: VtAlert) => ruleNo(a) - ruleNo(b) || compareVt(materialCode(a), materialCode(b))
  const out: AlertGroup[] = []
  for (const severity of SEVERITIES) {
    const byProject = new Map<string | null, VtAlert[]>()
    for (const a of i.alerts) {
      if (a.severity !== severity) continue
      if (a.projectId !== null && !i.keepProject(a.projectId)) continue
      const list = byProject.get(a.projectId)
      if (list) list.push(a)
      else byProject.set(a.projectId, [a])
    }
    if (byProject.size === 0) continue
    const groups = [...byProject].map(([projectId, alerts]) => ({
      projectId,
      project: projectId === null ? null : projects.get(projectId) ?? null,
      alerts: alerts.sort(order),
    }))
    groups.sort((a, b) => {
      if (a.projectId === null || b.projectId === null) return a.projectId === null ? 1 : -1
      return compareVt(a.project?.code ?? a.projectId, b.project?.code ?? b.projectId)
    })
    out.push({ severity, count: groups.reduce((s, g) => s + g.alerts.length, 0), projects: groups })
  }
  return out
}

/** Each request line's request number, for the line alerts (ALR-1, ALR-9). */
export function lineRequestNumbers(lines: readonly RequestLine[], requests: readonly Request[]): Map<string, string> {
  const numbers = new Map(requests.map((r) => [r.id, r.number]))
  const out = new Map<string, string>()
  for (const l of lines) {
    const n = numbers.get(l.requestId)
    if (n !== undefined) out.set(l.id, n)
  }
  return out
}

/** The trace page with its query (contract §5.1). */
export function traceUrl(query: Record<string, string>): string {
  return `${APP_BASE_PATH}/vat-tu/truy-xuat?${new URLSearchParams(query).toString()}`
}

/**
 * Where an alert's item opens the trace: a batch's alert its batch (with
 * the material's code: batch numbers are unique per material), any other
 * its material's code, an alert without a material its project; null when
 * the alert names none of them.
 */
export function traceHref(
  a: VtAlert,
  materials: Map<string, Material>,
  batches: Map<string, Batch>,
  projects: Map<string, VtProject>,
): string | null {
  const m = a.materialId === null ? undefined : materials.get(a.materialId)
  if (m === undefined) {
    const p = a.projectId === null ? undefined : projects.get(a.projectId)
    return p === undefined ? null : traceUrl({ project: p.code })
  }
  const b = a.batchId === null ? undefined : batches.get(a.batchId)
  return traceUrl(b === undefined ? { code: m.code } : { code: m.code, batch: b.batchNo })
}
