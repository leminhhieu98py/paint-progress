import { monthKey } from '../../../domain/vattu/dates'
import { splitManagers } from '../../../domain/vattu/phase'
import type {
  DayKey, Material, MaterialGroup, Movement, ProjectFigures, ProjectPhase, StockRow, VtProject,
} from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import type { MonthlyFigures } from '../../../lib/vattuApi'
import { trendRange } from '../budget/budgetRows'
import { compareVt } from '../components/vtCompare'
import type { ProjectStatusFilter } from '../overview/overviewData'
import type { VtChartUnit } from './chartFormat'
import { monthLabel } from './chartFormat'

/**
 * The figures of Phân tích (VT-ANA-1), pure: the filters' scope, one point
 * per month for the trends, the per-project series, Budget vs Đề xuất vs
 * Cấp phát and the two tops. The month figures come from one read of
 * `vt_monthly_figures` (ruling R-MONTHLY); the stock over time from the
 * stock now and the movements since the range began, Nhập khác from the
 * same movements. Values in VND leave unpriced materials out
 * (B38); one material chosen, everything is its quantity (R-UNITS).
 */

export interface AnalyticsFilters {
  /** Khoảng thời gian: both ends always set. */
  from: DayKey
  to: DayKey
  projectId: string | null
  group: MaterialGroup | null
  materialId: string | null
  /** One person of the projects' Giám sát trưởng (B40). */
  manager: string | null
  status: ProjectStatusFilter
  phase: ProjectPhase | null
}

/** The last 12 months up to today, the whole workshop. */
export function defaultAnalyticsFilters(today: DayKey): AnalyticsFilters {
  const { from, to } = trendRange(null, null, today)
  return { from, to, projectId: null, group: null, materialId: null, manager: null, status: 'all', phase: null }
}

/** The people named in the projects' Giám sát trưởng, split (B40), distinct, in Vietnamese order. */
export function managerOptions(projects: readonly VtProject[]): string[] {
  return [...new Set(projects.flatMap((p) => splitManagers(p.manager)))].sort(compareVt)
}

export interface AnalyticsScope {
  projects: Set<string>
  materials: Map<string, Material>
  mode: VtChartUnit
  /** The one material's unit in `qty` mode. */
  unit: string | null
  /** Any project filter is set: what has no project (Nhập khác) is left out. */
  projectFiltered: boolean
}

export function analyticsScope(f: AnalyticsFilters, projects: readonly VtProject[], materials: readonly Material[]): AnalyticsScope {
  const kept = projects.filter((p) => (f.projectId === null || p.id === f.projectId)
    && (f.manager === null || splitManagers(p.manager).includes(f.manager))
    && (f.status === 'all' || p.active === (f.status === 'active'))
    && (f.phase === null || p.phase === f.phase))
  const mats = materials.filter((m) => (f.materialId === null || m.id === f.materialId) && (f.group === null || m.grp === f.group))
  const one = f.materialId === null ? undefined : mats[0]
  return {
    projects: new Set(kept.map((p) => p.id)),
    materials: new Map(mats.map((m) => [m.id, m])),
    mode: one === undefined ? 'value' : 'qty',
    unit: one?.unit ?? null,
    projectFiltered: f.projectId !== null || f.manager !== null || f.status !== 'all' || f.phase !== null,
  }
}

const round2 = (n: number): number => Math.round(n * 100) / 100

/** A quantity as the scope measures it; an unpriced material counts nothing in value (B38). */
function measure(qty: number, m: Material, mode: VtChartUnit): number {
  if (mode === 'qty') return qty
  return m.unitPrice === null ? 0 : qty * m.unitPrice
}

/** A month row in scope, with its material. */
function inScope(x: MonthlyFigures, s: AnalyticsScope): Material | undefined {
  return s.projects.has(x.projectId) ? s.materials.get(x.materialId) : undefined
}

/** One month of the trends. */
export interface MonthPoint {
  month: string
  /** Sử dụng (net) = issued − returned to good stock (C9). */
  used: number
  /** Cấp phát (gross, C9). */
  issued: number
  /** Hoàn trả: every return (B12). */
  returned: number
  /** Nhập kho: put-away, registered assets included. */
  putAway: number
  /** Nhập khác (no project); null when a project filter leaves it out. */
  otherIn: number | null
  /** Nhu cầu: requested by request month. */
  requested: number
  /** Tồn kho cuối tháng, the whole workshop's (assets by Mã quản lý not included). */
  stock: number
}

type Sums = Omit<MonthPoint, 'month' | 'stock' | 'otherIn'> & { otherIn: number }
const ZERO: Sums = { used: 0, issued: 0, returned: 0, putAway: 0, otherIn: 0, requested: 0 }

/**
 * One point per month of the range. Nhập khác is read from the movements
 * (`other_in`, not cancelled, in the range) and only without a project
 * filter. The month-end stock is the whole workshop's of the materials in
 * scope, measured as the scope measures: the stock now less every
 * non-cancelled movement dated after the month (ruling I-1 Fix B), so only
 * the movements since the range's first month are read -- the same figure
 * `calc.monthlyStockValue` rebuilds from the whole ledger.
 */
export function monthlyPoints(i: {
  monthly: readonly MonthlyFigures[]
  /** Every movement from the first day of the range's first month on (later than `to` included). */
  movements: readonly Movement[]
  /** The stock now (`vt_stock`). */
  stock: readonly StockRow[]
  months: readonly string[]
  scope: AnalyticsScope
  from: DayKey
  to: DayKey
}): MonthPoint[] {
  const { scope } = i
  const sums = new Map(i.months.map((m) => [m, { ...ZERO }]))
  for (const x of i.monthly) {
    const m = inScope(x, scope)
    const sum = sums.get(monthKey(x.month))
    if (m === undefined || sum === undefined) continue
    sum.used += measure(x.issued - x.returnedGood, m, scope.mode)
    sum.issued += measure(x.issued, m, scope.mode)
    sum.returned += measure(x.returned, m, scope.mode)
    sum.putAway += measure(x.putAway, m, scope.mode)
    sum.requested += measure(x.requested, m, scope.mode)
  }
  const moves = i.movements.filter((mv) => scope.materials.has(mv.materialId))
  if (!scope.projectFiltered) {
    for (const mv of moves) {
      if (mv.kind !== 'other_in' || mv.cancelled || mv.occurredOn < i.from || mv.occurredOn > i.to) continue
      const sum = sums.get(monthKey(mv.occurredOn))
      const m = scope.materials.get(mv.materialId)
      if (sum !== undefined && m !== undefined) sum.otherIn += measure(mv.qty, m, scope.mode)
    }
  }
  let now = 0
  for (const r of i.stock) {
    const m = scope.materials.get(r.materialId)
    if (m !== undefined) now += measure(r.qty, m, scope.mode)
  }
  const after = new Map<string, number>()
  for (const mv of moves) {
    const m = scope.materials.get(mv.materialId)
    if (mv.cancelled || m === undefined) continue
    const k = monthKey(mv.occurredOn)
    after.set(k, (after.get(k) ?? 0) + measure(mv.qty, m, scope.mode))
  }
  const later = [...after]
  return i.months.map((month) => {
    const s = sums.get(month) ?? ZERO
    return {
      month,
      used: round2(s.used),
      issued: round2(s.issued),
      returned: round2(s.returned),
      putAway: round2(s.putAway),
      otherIn: scope.projectFiltered ? null : round2(s.otherIn),
      requested: round2(s.requested),
      stock: round2(later.reduce((v, [k, q]) => (k > month ? v - q : v), now)),
    }
  })
}

export interface PickSeries {
  key: string
  name: string
}

/**
 * Sử dụng theo dự án: net use per month of the `top` projects using most
 * over the range (non-zero), largest first, the others summed as "Khác".
 */
export function projectSeries(i: {
  monthly: readonly MonthlyFigures[]
  months: readonly string[]
  scope: AnalyticsScope
  projects: readonly VtProject[]
  top?: number
}): { series: PickSeries[]; data: Array<Record<string, string | number>> } {
  const { scope } = i
  const byProject = new Map<string, Map<string, number>>()
  for (const x of i.monthly) {
    const m = inScope(x, scope)
    if (m === undefined) continue
    const months = byProject.get(x.projectId) ?? new Map<string, number>()
    const k = monthKey(x.month)
    months.set(k, (months.get(k) ?? 0) + measure(x.issued - x.returnedGood, m, scope.mode))
    byProject.set(x.projectId, months)
  }
  const total = (id: string) => [...(byProject.get(id)?.values() ?? [])].reduce((s, v) => s + v, 0)
  const ranked = i.projects
    .filter((p) => byProject.has(p.id) && round2(total(p.id)) !== 0)
    .sort((a, b) => total(b.id) - total(a.id) || compareVt(a.code, b.code))
  const top = ranked.slice(0, i.top ?? 5)
  const rest = ranked.slice(i.top ?? 5)
  const series: PickSeries[] = top.map((p, n) => ({ key: `s${n}`, name: `${p.name} (${p.code})` }))
  if (rest.length > 0) series.push({ key: 'other', name: 'Khác' })
  const data = i.months.map((month) => {
    const point: Record<string, string | number> = { month }
    top.forEach((p, n) => { point[`s${n}`] = round2(byProject.get(p.id)?.get(month) ?? 0) })
    if (rest.length > 0) point.other = round2(rest.reduce((s, p) => s + (byProject.get(p.id)?.get(month) ?? 0), 0))
    return point
  })
  return { series, data }
}

export interface BudgetVsPoint {
  code: string
  name: string
  budget: number
  requested: number
  issued: number
}

/**
 * Budget vs Đề xuất vs Cấp phát by project, from the all-time figures (the
 * budget is not time-bound): the projects kept with any figure, largest
 * budget first, at most `limit`; `total` = how many there were.
 */
export function budgetVsProjects(i: {
  figures: readonly ProjectFigures[]
  scope: AnalyticsScope
  projects: readonly VtProject[]
  limit?: number
}): { data: BudgetVsPoint[]; total: number } {
  const { scope } = i
  const sums = new Map<string, { budget: number; requested: number; issued: number }>()
  for (const f of i.figures) {
    const m = scope.projects.has(f.projectId) ? scope.materials.get(f.materialId) : undefined
    if (m === undefined) continue
    const s = sums.get(f.projectId) ?? { budget: 0, requested: 0, issued: 0 }
    s.budget += measure(f.budget ?? 0, m, scope.mode)
    s.requested += measure(f.requested, m, scope.mode)
    s.issued += measure(f.issued, m, scope.mode)
    sums.set(f.projectId, s)
  }
  const all = i.projects.flatMap((p) => {
    const s = sums.get(p.id)
    if (s === undefined || (s.budget === 0 && s.requested === 0 && s.issued === 0)) return []
    return [{ code: p.code, name: p.name, budget: round2(s.budget), requested: round2(s.requested), issued: round2(s.issued) }]
  }).sort((a, b) => b.budget - a.budget || b.requested - a.requested || compareVt(a.code, b.code))
  return { data: all.slice(0, i.limit ?? 10), total: all.length }
}

/** One bar of a top list (`VtTopChart`). */
export interface TopPoint {
  key: string
  label: string
  title: string
  value: number
}

function topList(values: Map<string, number>, scope: AnalyticsScope, n: number): TopPoint[] {
  return [...values].flatMap(([id, value]) => {
    const m = scope.materials.get(id)
    return m === undefined || !(round2(value) > 0)
      ? []
      : [{ key: id, label: m.code, title: `${m.code} · ${m.name}`, value: round2(value) }]
  }).sort((a, b) => b.value - a.value || compareVt(a.label, b.label)).slice(0, n)
}

/** Top vật tư sử dụng nhiều: net use (C9) over the range, per material. */
export function topUsedInRange(i: { monthly: readonly MonthlyFigures[]; scope: AnalyticsScope; n?: number }): TopPoint[] {
  const values = new Map<string, number>()
  for (const x of i.monthly) {
    const m = inScope(x, i.scope)
    if (m !== undefined) values.set(m.id, (values.get(m.id) ?? 0) + measure(x.issued - x.returnedGood, m, i.scope.mode))
  }
  return topList(values, i.scope, i.n ?? 10)
}

/**
 * Top vật tư vượt dự kiến: Σ issued − Σ budget over the projects kept, for
 * the materials with a budget (as ALR-6 reads "vượt dự kiến"), all-time.
 */
export function topOver(i: { figures: readonly ProjectFigures[]; scope: AnalyticsScope; n?: number }): TopPoint[] {
  const sums = new Map<string, { budget: number; issued: number }>()
  for (const f of i.figures) {
    if (!i.scope.projects.has(f.projectId) || !i.scope.materials.has(f.materialId)) continue
    const s = sums.get(f.materialId) ?? { budget: 0, issued: 0 }
    s.budget += f.budget ?? 0
    s.issued += f.issued
    sums.set(f.materialId, s)
  }
  const values = new Map<string, number>()
  for (const [id, s] of sums) {
    const m = i.scope.materials.get(id)
    if (m !== undefined && s.budget > 0) values.set(id, measure(s.issued - s.budget, m, i.scope.mode))
  }
  return topList(values, i.scope, i.n ?? 10)
}

/**
 * The materials in scope valued as 0 for want of a price (B38) that have a
 * figure in the range or all-time; 0 in quantities.
 */
export function unpricedCount(i: {
  monthly: readonly MonthlyFigures[]
  figures: readonly ProjectFigures[]
  scope: AnalyticsScope
}): number {
  if (i.scope.mode === 'qty') return 0
  const ids = new Set<string>()
  for (const x of [...i.monthly, ...i.figures]) {
    const m = i.scope.projects.has(x.projectId) ? i.scope.materials.get(x.materialId) : undefined
    if (m !== undefined && m.unitPrice === null) ids.add(m.id)
  }
  return ids.size
}

/** The monthly table and its export ("Số liệu theo tháng"). */
export function monthlyExportColumns(): VtExportColumn<MonthPoint>[] {
  return [
    { header: 'Tháng', value: (p) => monthLabel(p.month) },
    { header: 'Sử dụng (net)', value: (p) => p.used, width: 16 },
    { header: 'Cấp phát', value: (p) => p.issued, width: 16 },
    { header: 'Hoàn trả', value: (p) => p.returned, width: 16 },
    { header: 'Nhập kho', value: (p) => p.putAway, width: 16 },
    { header: 'Nhập khác', value: (p) => p.otherIn, width: 16 },
    { header: 'Nhu cầu', value: (p) => p.requested, width: 16 },
    { header: 'Tồn kho cuối tháng', value: (p) => p.stock, width: 20 },
  ]
}
