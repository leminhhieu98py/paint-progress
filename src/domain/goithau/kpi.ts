import { dayRange, planDays, type ActualStageDay, type KpiDay, type KpiScopeStage } from '../kpi'
import { addDays, daysBetween } from './dates'
import { gtComputedPlanArea, stagePlanOf } from './plan'
import type { LeafProgress } from './progress'
import { cumulativeStepArea } from './stepAreas'
import { flattenTree, leafNodes, type GtItemNode } from './tree'
import type { DayKey, GtPackage, GtPlan, GtStep } from './types'

/**
 * KPI of a package (GT-CALC-10, GT-KPI-1..3, R3-1). A leaf × step reuses the
 * main KPI screen's series (`kpiSeries` over `stepKpiEntries`); the package
 * and its groups compare weighted % curves -- the same tree maths as the
 * progress (GT-CALC-3) with each step's area replaced by its plan curve PAᵢ
 * or its actual Aᵢ by work date (R3-ACTUAL).
 */

/** The leaf × step entries of the main KPI series: the leaf's planned steps, one or all («Tất cả lớp»). */
export function stepKpiEntries(input: {
  node: GtItemNode
  steps: GtStep[]
  plans: GtPlan[]
  rows: ActualStageDay[]
  leafAreaM2: number
  stepId: string | null
}): KpiScopeStage[] {
  const planOf = new Map(input.plans.map((p) => [p.stepId, p]))
  return input.steps
    .filter((s) => s.itemId === input.node.item.id && (input.stepId === null || s.id === input.stepId))
    .sort((a, b) => a.seq - b.seq)
    .flatMap((step) => {
      const plan = planOf.get(step.id)
      if (!plan) return []
      return [{
        plan: stagePlanOf(plan, input.node, step),
        computedAreaM2: gtComputedPlanArea(input.leafAreaM2, input.rows, step.id, plan.startDate),
        actual: input.rows.filter((r) => r.stageId === step.id),
      }]
    })
}

/** PAᵢ(d) from a step's cumulative actual `cumAt` (one formula for `planCurveArea` and the series). */
function curveAt(plan: GtPlan, leafAreaM2: number, cumAt: (day: DayKey) => number, day: DayKey): number {
  if (day < plan.startDate) return cumAt(day)
  const base = cumAt(addDays(plan.startDate, -1))
  const area = plan.plannedAreaM2 ?? leafAreaM2 - base
  const last = day < plan.endDate ? day : plan.endDate
  const n = daysBetween(plan.startDate, last) + 1
  return Math.min(leafAreaM2, base + (area / planDays(plan)) * n)
}

/**
 * The plan curve PAᵢ(d) of a planned step (CR3-7): the actual Aᵢ(d) before
 * the plan starts (no deviation before a plan exists), then the baseline
 * Aᵢ(start − 1) plus the flat rate of every plan day so far, clamped at the
 * leaf area. `plannedAreaM2` null spreads the remaining area (CR3-6).
 */
export function planCurveArea(plan: GtPlan, leafAreaM2: number, rows: ActualStageDay[], day: DayKey): number {
  return curveAt(plan, leafAreaM2, (d) => cumulativeStepArea(rows, plan.stepId, d), day)
}

const minDay = (a: DayKey, b: DayKey): DayKey => (b < a ? b : a)
const maxDay = (a: DayKey, b: DayKey): DayKey => (b > a ? b : a)

/** GT-KPI-2: from the earlier of the package start and the first plan start to the later of today and the last plan end. */
export function kpiRange(pkg: GtPackage, plans: GtPlan[], today: DayKey): { from: DayKey; to: DayKey } {
  let from = pkg.startDate
  let to = today
  for (const p of plans) {
    from = minDay(from, p.startDate)
    to = maxDay(to, p.endDate)
  }
  return { from, to: maxDay(to, from) }
}

/**
 * R8-KPI-3: the x-axis of a scope spans only the plans of its leaves (and
 * of `stepId` when one is chosen): from the first plan start to the later
 * of the last plan end and the last actual day up to today. Without a plan
 * in scope: the package start up to today.
 */
export function kpiRangeForScope(input: {
  pkg: GtPackage
  plans: GtPlan[]
  leafIds: ReadonlySet<string>
  stepId: string | null
  lastActualDay: DayKey | null
  today: DayKey
}): { from: DayKey; to: DayKey } {
  const scoped = input.plans.filter((p) => input.leafIds.has(p.itemId) && (input.stepId === null || p.stepId === input.stepId))
  if (scoped.length === 0) return { from: input.pkg.startDate, to: maxDay(input.today, input.pkg.startDate) }
  let from = scoped[0].startDate
  let to = scoped[0].endDate
  for (const p of scoped) {
    from = minDay(from, p.startDate)
    to = maxDay(to, p.endDate)
  }
  if (input.lastActualDay !== null && input.lastActualDay <= input.today) to = maxDay(to, input.lastActualDay)
  return { from, to }
}

/**
 * R8-KPI-2, a leaf's header facts: the plan and the actual m² summed over
 * the days up to today (null actual days skipped), each as a 0..1 share of
 * the leaf's total planned m² (null when that total is 0).
 */
export function gtLeafKpiFacts(
  series: KpiDay[],
  totalPlannedM2: number,
  today: DayKey,
): { planM2: number; planPct: number | null; actualM2: number; actualPct: number | null } {
  let planM2 = 0
  let actualM2 = 0
  for (const d of series) {
    if (d.day > today) continue
    planM2 += d.planM2
    if (d.actualM2 !== null) actualM2 += d.actualM2
  }
  const share = (m2: number) => (totalPlannedM2 > 0 ? m2 / totalPlannedM2 : null)
  return { planM2, planPct: share(planM2), actualM2, actualPct: share(actualM2) }
}

/** Aᵢ on every day of `days` (ascending), one walk over the step's rows. */
function cumulativeOn(rows: ActualStageDay[], days: DayKey[]): Map<DayKey, number> {
  const sorted = [...rows].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  const out = new Map<DayKey, number>()
  let i = 0
  let sum = 0
  for (const day of days) {
    while (i < sorted.length && sorted[i].day <= day) sum += sorted[i++].areaM2
    out.set(day, sum)
  }
  return out
}

/**
 * The weighted % curves of the package (`scopeId` null) or one item, one row
 * per day of [from, to] in the main `KpiDay` shape: `planCumShare` /
 * `actualCumShare` are the 0..1 values, `planM2` / `actualM2` their change
 * since the day before in percentage POINTS. A leaf's value is
 * Σ wᵢ × Xᵢ(d) / area (a step without a plan adds 0 to the plan; area 0 → 0);
 * a group Σ child weight × child; the package Σ level-1 weight × value. The
 * actual stops at `today` (null after, as the main series).
 */
export function gtWeightedKpiSeries(input: {
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
  steps: GtStep[]
  plans: GtPlan[]
  rowsByLeaf: Map<string, ActualStageDay[]>
  scopeId: string | null
  from: DayKey
  to: DayKey
  today: DayKey
}): KpiDay[] {
  const days = dayRange(addDays(input.from, -1), input.to)
  const planOf = new Map(input.plans.map((p) => [p.stepId, p]))

  // One value per day for each leaf: [plan, actual].
  const leafValues = new Map<string, { plan: number[]; actual: number[] }>()
  for (const node of leafNodes(input.nodes)) {
    const area = input.leaves.get(node.item.id)?.areaM2 ?? 0
    const plan = days.map(() => 0)
    const actual = days.map(() => 0)
    if (area > 0) {
      const rows = input.rowsByLeaf.get(node.item.id) ?? []
      for (const step of input.steps.filter((s) => s.itemId === node.item.id)) {
        const own = rows.filter((r) => r.stageId === step.id)
        const stepPlan = planOf.get(step.id)
        // The plan's baseline day can precede the range: read it from the rows then.
        const cum = cumulativeOn(own, days)
        const cumAt = (d: DayKey) => cum.get(d) ?? cumulativeStepArea(own, step.id, d)
        days.forEach((d, k) => {
          actual[k] += (step.weight * (cum.get(d) ?? 0)) / area
          if (stepPlan) plan[k] += (step.weight * curveAt(stepPlan, area, cumAt, d)) / area
        })
      }
    }
    leafValues.set(node.item.id, { plan, actual })
  }

  const zero = { plan: days.map(() => 0), actual: days.map(() => 0) }
  const valueOf = (node: GtItemNode): { plan: number[]; actual: number[] } => {
    if (node.isLeaf) return leafValues.get(node.item.id) ?? zero
    const out = { plan: days.map(() => 0), actual: days.map(() => 0) }
    for (const child of node.children) {
      const v = valueOf(child)
      days.forEach((_, k) => {
        out.plan[k] += child.item.weight * v.plan[k]
        out.actual[k] += child.item.weight * v.actual[k]
      })
    }
    return out
  }

  let scope: { plan: number[]; actual: number[] }
  if (input.scopeId === null) {
    scope = { plan: days.map(() => 0), actual: days.map(() => 0) }
    for (const root of input.nodes) {
      const v = valueOf(root)
      days.forEach((_, k) => {
        scope.plan[k] += root.item.weight * v.plan[k]
        scope.actual[k] += root.item.weight * v.actual[k]
      })
    }
  } else {
    const node = flattenTree(input.nodes).find((n) => n.item.id === input.scopeId)
    scope = node ? valueOf(node) : zero
  }

  return days.slice(1).map((day, i) => {
    const k = i + 1
    const future = day > input.today
    return {
      day,
      planM2: 100 * (scope.plan[k] - scope.plan[k - 1]),
      actualM2: future ? null : 100 * (scope.actual[k] - scope.actual[k - 1]),
      planCumShare: scope.plan[k],
      actualCumShare: future ? null : scope.actual[k],
    }
  })
}

/** The facts beside the chart: the values of the last day up to today, and actual − plan in points. */
export function kpiFacts(
  series: KpiDay[],
  today: DayKey,
): { planPct: number | null; actualPct: number | null; gapPoints: number | null } {
  const last = [...series].reverse().find((d) => d.day <= today)
  if (!last) return { planPct: null, actualPct: null, gapPoints: null }
  const actual = last.actualCumShare
  return {
    planPct: last.planCumShare,
    actualPct: actual,
    gapPoints: actual === null ? null : (actual - last.planCumShare) * 100,
  }
}

/** Whether any leaf under the scope (null = the package) has a plan: the KPI's empty state otherwise. */
export function scopeHasPlan(nodes: GtItemNode[], plans: GtPlan[], scopeId: string | null): boolean {
  const scope = scopeId === null ? nodes : flattenTree(nodes).filter((n) => n.item.id === scopeId)
  const ids = new Set(leafNodes(scope).map((n) => n.item.id))
  return plans.some((p) => ids.has(p.itemId))
}
