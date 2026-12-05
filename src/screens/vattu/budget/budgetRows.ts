import { computeVtAlerts, VT_ALERT_META, type VtAlert, type VtAlertKind } from '../../../domain/vattu/alerts'
import { calcRow, netUsed, sumFigures, type CalcRow } from '../../../domain/vattu/calc'
import { addDays, monthKeys } from '../../../domain/vattu/dates'
import { formatMoney, GROUP_LABEL } from '../../../domain/vattu/format'
import type {
  BudgetLine, DayKey, Material, MaterialGroup, ProjectFigures, ProjectPhase, Settings, VtProject,
} from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'

/**
 * The rows of Budget (VT-BUD-1) and the figures of its dashboard strip
 * (BUD-2), pure: §4's formulas come from `calc.ts`, the alerts from the
 * shared alert rules, nothing is read here.
 */

/** "Toàn xưởng" sums every project per material; "Theo dự án" is one row per project and material. */
export type BudgetView = 'workshop' | 'project'

export const VIEW_LABEL: Record<BudgetView, string> = { workshop: 'Toàn xưởng', project: 'Theo dự án' }

export interface BudgetFilters {
  view: BudgetView
  projectId: string | null
  phase: ProjectPhase | null
  group: MaterialGroup | null
  search: string
  /** The time filter: requests by request date, deliveries by delivery date, issues by issue date. */
  from: DayKey | null
  to: DayKey | null
  alertsOnly: boolean
}

export const DEFAULT_BUDGET_FILTERS: BudgetFilters = {
  view: 'workshop', projectId: null, phase: null, group: null, search: '', from: null, to: null, alertsOnly: false,
}

type Figures = Omit<ProjectFigures, 'projectId' | 'materialId'>

export interface BudgetRow {
  /** `projectId|materialId` (Theo dự án) or the material id (Toàn xưởng). */
  key: string
  /** Null in Toàn xưởng. */
  project: VtProject | null
  material: Material
  figures: Figures
  calc: CalcRow
  /** The project's live budget line of the material (Theo dự án); a removed line is none. */
  line: BudgetLine | null
  /** Tồn kho xưởng (Toàn xưởng); null in Theo dự án or when the stock could not be read. */
  workshopStock: number | null
  /** What the row warns of: its pairs' alerts, and in Toàn xưởng the material's own. */
  alerts: VtAlert[]
  /** The material's workshop-wide alerts (Toàn xưởng vượt dự kiến, Tồn kho dưới ngưỡng). */
  materialAlerts: VtAlert[]
  /** The `projectId|materialId` pairs summed into the row. */
  pairs: string[]
}

export const pairKey = (projectId: string, materialId: string): string => `${projectId}|${materialId}`

/** The alerts that belong to one project and one material. */
const PAIR_KINDS: ReadonlySet<VtAlertKind> = new Set<VtAlertKind>([
  'over_request', 'over_received', 'over_budget', 'project_end_short', 'no_request',
])

/**
 * The alerts a budget row can carry, from the all-time figures (alerts are
 * not bound to the time filter): the project-and-material ones (ALR-2, 3, 5,
 * 7, 8) and the material ones (ALR-6, ALR-11). Request lines and batches are
 * not read here, so their alerts (ALR-1, 4, 9, 10) never show. Without the
 * stock, nothing is below its threshold rather than everything.
 */
export function budgetAlerts(i: {
  today: DayKey
  settings: Settings
  projects: VtProject[]
  materials: Material[]
  figures: ProjectFigures[]
  stock: Map<string, number> | null
}): VtAlert[] {
  const alerts = computeVtAlerts({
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
    lines: [],
    batchStock: [],
    materialStock: [...(i.stock ?? new Map<string, number>())].map(([materialId, qty]) => ({ materialId, qty })),
  })
  return i.stock === null ? alerts.filter((a) => a.kind !== 'below_threshold') : alerts
}

function push<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key)
  if (list) list.push(item)
  else map.set(key, [item])
}

/**
 * The table's rows under the filters. Project filters (dự án, giai đoạn)
 * choose the projects summed; material filters (nhóm, mã/tên, tone-
 * insensitive) the materials; "chỉ dòng có cảnh báo" keeps rows with any
 * alert. Theo dự án is ordered by project code then material code;
 * Toàn xưởng by material code. Figures of a project or material the masters
 * do not hold are left out.
 */
export function buildBudgetRows(i: {
  filters: BudgetFilters
  /** The figures of the time filter (`vt_project_material_between`). */
  figures: ProjectFigures[]
  lines: BudgetLine[]
  materials: Material[]
  projects: VtProject[]
  stock: Map<string, number> | null
  alerts: VtAlert[]
}): BudgetRow[] {
  const f = i.filters
  const projects = new Map(i.projects.map((p) => [p.id, p]))
  const materials = new Map(i.materials.map((m) => [m.id, m]))
  const liveLines = new Map(i.lines.filter((l) => l.removedAt === null).map((l) => [pairKey(l.projectId, l.materialId), l]))
  const pairAlerts = new Map<string, VtAlert[]>()
  const materialAlerts = new Map<string, VtAlert[]>()
  for (const a of i.alerts) {
    if (a.materialId === null) continue
    if (a.projectId !== null && PAIR_KINDS.has(a.kind)) push(pairAlerts, pairKey(a.projectId, a.materialId), a)
    else if (a.projectId === null) push(materialAlerts, a.materialId, a)
  }

  const kept = i.figures.filter((x) => {
    const p = projects.get(x.projectId)
    const m = materials.get(x.materialId)
    return p !== undefined && m !== undefined
      && (f.projectId === null || p.id === f.projectId)
      && (f.phase === null || p.phase === f.phase)
      && (f.group === null || m.grp === f.group)
      && matchesSearch(`${m.code} ${m.name}`, f.search)
  })

  let rows: BudgetRow[]
  if (f.view === 'project') {
    rows = kept.map((x) => {
      const key = pairKey(x.projectId, x.materialId)
      const { projectId: _p, materialId: _m, ...figures } = x
      return {
        key,
        project: projects.get(x.projectId) ?? null,
        material: materials.get(x.materialId) as Material,
        figures,
        calc: calcRow(figures),
        line: liveLines.get(key) ?? null,
        workshopStock: null,
        alerts: pairAlerts.get(key) ?? [],
        materialAlerts: materialAlerts.get(x.materialId) ?? [],
        pairs: [key],
      }
    })
    rows.sort((a, b) => compareVt(a.project?.code ?? '', b.project?.code ?? '') || compareVt(a.material.code, b.material.code))
  } else {
    const groups = new Map<string, ProjectFigures[]>()
    for (const x of kept) push(groups, x.materialId, x)
    rows = [...groups].map(([materialId, list]) => {
      const figures = sumFigures(list)
      const pairs = list.map((x) => pairKey(x.projectId, x.materialId))
      const own = materialAlerts.get(materialId) ?? []
      return {
        key: materialId,
        project: null,
        material: materials.get(materialId) as Material,
        figures,
        calc: calcRow(figures),
        line: null,
        workshopStock: i.stock === null ? null : (i.stock.get(materialId) ?? 0),
        alerts: [...pairs.flatMap((k) => pairAlerts.get(k) ?? []), ...own],
        materialAlerts: own,
        pairs,
      }
    })
    rows.sort((a, b) => compareVt(a.material.code, b.material.code))
  }
  return f.alertsOnly ? rows.filter((r) => r.alerts.length > 0) : rows
}

/** Values (VND) unless one material is shown: then its quantities, in its unit (R-UNITS). */
export type MeasureMode = 'value' | 'qty'

export function measureMode(rows: readonly BudgetRow[]): MeasureMode {
  return new Set(rows.map((r) => r.material.id)).size === 1 ? 'qty' : 'value'
}

/** A quantity as the mode measures it; an unpriced material counts nothing in value (B38). */
function measure(qty: number, m: Material, mode: MeasureMode): number {
  if (mode === 'qty') return qty
  return m.unitPrice === null ? 0 : qty * m.unitPrice
}

const round2 = (n: number): number => Math.round(n * 100) / 100

export interface BudgetTotals {
  mode: MeasureMode
  /** The one material's unit in `qty` mode. */
  unit: string | null
  budget: number
  budgetLeft: number
  requested: number
  delivered: number
  undelivered: number
  issued: number
  stock: number
  needToBuy: number
  /** Materials shown without a price, left out of the values (B38); 0 in `qty` mode. */
  unpriced: number
  /** Vượt budget = ALR-2 (B36): distinct materials, and the project lines behind them (B39). */
  overBudget: { materials: number; lines: number }
  /** Tồn kho dưới ngưỡng (ALR-11): distinct materials. */
  belowThreshold: number
}

/** The dashboard strip's figures (BUD-2) over the rows shown. */
export function budgetTotals(rows: readonly BudgetRow[]): BudgetTotals {
  const mode = measureMode(rows)
  const sum = (pick: (r: BudgetRow) => number) => round2(rows.reduce((s, r) => s + measure(pick(r), r.material, mode), 0))
  const overLines = new Set<string>()
  const overMaterials = new Set<string>()
  const below = new Set<string>()
  for (const r of rows) {
    for (const a of r.alerts) {
      if (a.kind === 'over_request' && a.projectId !== null && a.materialId !== null) {
        overLines.add(pairKey(a.projectId, a.materialId))
        overMaterials.add(a.materialId)
      }
    }
    if (r.materialAlerts.some((a) => a.kind === 'below_threshold')) below.add(r.material.id)
  }
  return {
    mode,
    unit: mode === 'qty' ? rows[0].material.unit : null,
    budget: sum((r) => r.calc.budget ?? 0),
    budgetLeft: sum((r) => r.calc.budgetLeft ?? 0),
    requested: sum((r) => r.calc.requested),
    delivered: sum((r) => r.calc.delivered),
    undelivered: sum((r) => r.calc.undelivered),
    issued: sum((r) => r.calc.issued),
    stock: sum((r) => r.calc.projectStock),
    needToBuy: sum((r) => r.calc.needToBuy),
    unpriced: mode === 'qty' ? 0 : new Set(rows.filter((r) => r.material.unitPrice === null).map((r) => r.material.id)).size,
    overBudget: { materials: overMaterials.size, lines: overLines.size },
    belowThreshold: below.size,
  }
}

/** One bar of "Top vật tư sử dụng nhiều": the material's code, its name in the title. */
export interface TopItem {
  key: string
  label: string
  title: string
  value: number
}

/**
 * "Top vật tư sử dụng nhiều" (BUD-2, C9): net use -- issued less returned to
 * good stock -- per material over the rows shown, as the mode measures it,
 * largest first (ties by code), above 0 only.
 */
export function topUsed(rows: readonly BudgetRow[], n = 10): TopItem[] {
  const mode = measureMode(rows)
  const byMaterial = new Map<string, { m: Material; value: number }>()
  for (const r of rows) {
    const used = netUsed({ ...r.figures, projectId: '', materialId: r.material.id })
    const e = byMaterial.get(r.material.id) ?? { m: r.material, value: 0 }
    e.value += measure(used, r.material, mode)
    byMaterial.set(r.material.id, e)
  }
  return [...byMaterial.values()]
    .map(({ m, value }) => ({ key: m.id, label: m.code, title: `${m.code} · ${m.name}`, value: round2(value) }))
    .filter((t) => t.value > 0)
    .sort((a, b) => b.value - a.value || compareVt(a.label, b.label))
    .slice(0, n)
}

/** One month of the trends: its key and the days of the time filter it covers. */
export interface TrendMonth {
  month: string
  from: DayKey
  to: DayKey
}

/** The last day of `YYYY-MM`. */
function monthEnd(month: string): DayKey {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  return addDays(next, -1)
}

/**
 * The months the trends show: those of the time filter, its first and last
 * clipped to its days; without an end, up to today; without a start, the
 * twelve months up to the end.
 */
export function trendMonths(from: DayKey | null, to: DayKey | null, today: DayKey): TrendMonth[] {
  const end = to ?? today
  let start = from
  if (start === null) {
    const [y, m] = end.split('-').map(Number)
    const back = y * 12 + (m - 1) - 11
    start = `${Math.floor(back / 12)}-${String((back % 12) + 1).padStart(2, '0')}-01`
  }
  return monthKeys(start, end).map((month) => {
    const first = `${month}-01`
    const last = monthEnd(month)
    return { month, from: first < start ? start : first, to: last > end ? end : last }
  })
}

/** One month of "Trend sử dụng" (net, C9) and "Trend nhu cầu mua" (requested by request date). */
export interface TrendPoint {
  month: string
  used: number
  requested: number
}

/**
 * The trends of the rows shown: each month's figures summed over the
 * project-and-material pairs behind those rows, measured like the strip.
 */
export function trendPoints(months: ReadonlyArray<{ month: string; figures: ProjectFigures[] }>, rows: readonly BudgetRow[]): TrendPoint[] {
  const mode = measureMode(rows)
  const keep = new Set(rows.flatMap((r) => r.pairs))
  const materials = new Map(rows.map((r) => [r.material.id, r.material]))
  return months.map(({ month, figures }) => {
    let used = 0
    let requested = 0
    for (const x of figures) {
      const m = materials.get(x.materialId)
      if (m === undefined || !keep.has(pairKey(x.projectId, x.materialId))) continue
      used += measure(netUsed(x), m, mode)
      requested += measure(x.requested, m, mode)
    }
    return { month, used: round2(used), requested: round2(requested) }
  })
}

/** The distinct alert titles of a row, for its export cell. */
export function alertText(r: BudgetRow): string | null {
  const kinds = [...new Set(r.alerts.map((a) => a.kind))]
  return kinds.length === 0 ? null : kinds.map((k) => VT_ALERT_META[k].title).join(', ')
}

/** The export of the rows shown (BUD-5): the view's columns, quantities as numbers. */
export function budgetExportColumns(view: BudgetView): VtExportColumn<BudgetRow>[] {
  return [
    ...(view === 'project'
      ? [{ header: 'Mã dự án', value: (r: BudgetRow) => r.project?.code ?? null, width: 16 }]
      : []),
    { header: 'Mã vật tư', value: (r) => r.material.code, width: 18 },
    { header: 'Tên', value: (r) => r.material.name, width: 36 },
    { header: 'Nhóm', value: (r) => GROUP_LABEL[r.material.grp] },
    { header: 'ĐVT', value: (r) => r.material.unit },
    { header: 'Dự trù', value: (r) => r.calc.budget },
    { header: 'Đã đề xuất', value: (r) => r.calc.requested },
    { header: '% đề xuất', value: (r) => r.calc.pctRequested, numFmt: '0.0%' },
    { header: 'Đã giao', value: (r) => r.calc.delivered },
    { header: 'Chưa giao', value: (r) => r.calc.undelivered },
    { header: 'Đã cấp phát', value: (r) => r.calc.issued },
    { header: '% sử dụng', value: (r) => r.calc.pctUsed, numFmt: '0.0%' },
    { header: 'Budget còn lại', value: (r) => r.calc.budgetLeft },
    { header: 'Tồn kho (dự án)', value: (r) => r.calc.projectStock },
    { header: 'Nhu cầu mua thêm', value: (r) => r.calc.needToBuy },
    ...(view === 'workshop'
      ? [{ header: 'Tồn kho xưởng', value: (r: BudgetRow) => r.workshopStock }]
      : [{ header: 'Ghi chú', value: (r: BudgetRow) => r.line?.note ?? null, width: 30 }]),
    { header: 'Cảnh báo', value: alertText, width: 30 },
  ]
}

const SHORT = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

/**
 * A value short enough for a stat card (owner 2026-09-30: shortened to fit,
 * never shrunk): "1,23 tỷ", "456,7 triệu"; under a million in full. The card
 * says the whole figure on its line below.
 */
export function shortMoney(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1e9) return `${SHORT.format(Math.round(n / 1e7) / 100)} tỷ`
  if (abs >= 1e6) return `${SHORT.format(Math.round(n / 1e5) / 10)} triệu`
  return formatMoney(n)
}
