import type { KeyFact } from '../../../components/KeyFacts'
import { addDays } from '../../../domain/goithau/dates'
import { formatPoints } from '../../../domain/goithau/format'
import {
  gtLeafKpiFacts, gtWeightedKpiSeries, kpiFacts, kpiRangeForScope, scopeHasPlan, stepKpiEntries,
} from '../../../domain/goithau/kpi'
import type { LeafProgress } from '../../../domain/goithau/progress'
import { flattenTree, itemLabel, leafNodes, type GtItemNode } from '../../../domain/goithau/tree'
import type { DayKey, GtPackage, GtPlan, GtStep } from '../../../domain/goithau/types'
import { kpiSeries, plannedAreaM2, type ActualStageDay, type KpiDay } from '../../../domain/kpi'
import { MISSING, formatAreaM2, formatPercent } from '../../../lib/format'

/**
 * What the KPI card shows for one scope: its facts, the series (empty = no
 * plan in scope: the empty state, no facts), the chart's name under the
 * legend (RV7-6), its key (RV6-10: another scope is another chart, its Brush
 * state does not carry over) and whether it plots weighted % or m².
 */
export interface KpiCardView {
  facts: KeyFact[]
  series: KpiDay[]
  name: string
  chartKey: string
  percent: boolean
}

/** The scope's last day with work up to today, over `rows`: an actual after the last plan end widens the axis. */
function lastActualDayOf(rows: ActualStageDay[], today: DayKey): DayKey | null {
  let last: DayKey | null = null
  for (const r of rows) if (r.day <= today && (last === null || r.day > last)) last = r.day
  return last
}

/**
 * The package (`scopeId` null) or one group (GT-KPI-2, R3-1): the plan and
 * actual cumulative weighted % by day, the same tree maths as the progress,
 * over the plans of the scope's leaves only, stretched to a later actual
 * (R8-KPI-3). The bars are the day's change in percentage points. Facts are
 * the figures of today and their gap in points -- no «Chậm / Đạt» verdict.
 */
export function weightedKpiView(input: {
  pkg: GtPackage
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
  steps: GtStep[]
  plans: GtPlan[]
  rowsByLeaf: Map<string, ActualStageDay[]>
  scopeId: string | null
  /** «Cả gói» or the item's label. */
  name: string
  today: DayKey
}): KpiCardView {
  const { pkg, nodes, plans, rowsByLeaf, scopeId, today } = input
  let series: KpiDay[] = []
  if (scopeHasPlan(nodes, plans, scopeId)) {
    const scope = scopeId === null ? nodes : flattenTree(nodes).filter((n) => n.item.id === scopeId)
    const leafIds = new Set(leafNodes(scope).map((n) => n.item.id))
    const lastActualDay = lastActualDayOf([...leafIds].flatMap((id) => rowsByLeaf.get(id) ?? []), today)
    const range = kpiRangeForScope({ pkg, plans, leafIds, stepId: null, lastActualDay, today })
    series = gtWeightedKpiSeries({ ...input, ...range })
  }
  const { planPct, actualPct, gapPoints } = kpiFacts(series, today)
  return {
    facts: [
      { prefix: 'kế hoạch đến hôm nay', value: planPct === null ? MISSING : formatPercent(planPct) },
      { prefix: 'thực hiện', value: actualPct === null ? MISSING : formatPercent(actualPct) },
      { prefix: 'chênh lệch', value: gapPoints === null ? MISSING : formatPoints(gapPoints) },
    ],
    series,
    name: input.name,
    chartKey: scopeId ?? '',
    percent: true,
  }
}

/** «12.785,09 m² · 51,61%»: the m², then its share of the planned m² («-» without one). */
const m2AndShare = (m2: number, share: number | null) =>
  `${formatAreaM2(m2)} m² · ${share === null ? MISSING : formatPercent(share)}`

/**
 * One leaf (GT-KPI-3, R3-1): the main KPI screen's series in m² -- plan and
 * actual m² a day, cumulative curves -- over the leaf's planned steps, one or
 * all («Tất cả bước», summed as the main screen sums its coats). Its axis is
 * the scope's (R8-KPI-3, kpiRangeForScope): those plans, stretched to the
 * last actual of the leaf (or of the chosen step) up to today -- a step
 * without a plan included, whose days carry the curves on. Facts (R8-KPI-2):
 * the plan and the actual m² up to today, each with its share of the planned
 * m².
 */
export function stepKpiView(input: {
  pkg: GtPackage
  node: GtItemNode
  steps: GtStep[]
  plans: GtPlan[]
  /** The leaf's actual by work date (`stepDayFigures`). */
  rows: ActualStageDay[]
  leafAreaM2: number
  /** Null is «Tất cả bước». */
  stepId: string | null
  today: DayKey
}): KpiCardView {
  const { pkg, node, steps, plans, rows, stepId, today } = input
  const entries = stepKpiEntries(input)
  const series = kpiSeries(entries, today)
  const last = series.at(-1)
  if (last !== undefined) {
    const lastActualDay = lastActualDayOf(stepId === null ? rows : rows.filter((r) => r.stageId === stepId), today)
    const { to } = kpiRangeForScope({ pkg, plans, leafIds: new Set([node.item.id]), stepId, lastActualDay, today })
    for (let day = addDays(last.day, 1); day <= to; day = addDays(day, 1)) {
      const future = day > today
      series.push({
        day,
        planM2: 0,
        actualM2: future ? null : 0,
        planCumShare: last.planCumShare,
        actualCumShare: future ? null : last.actualCumShare,
      })
    }
  }
  const totalPlanned = entries.reduce((sum, e) => sum + plannedAreaM2(e.plan, e.computedAreaM2), 0)
  const { planM2, planPct, actualM2, actualPct } = gtLeafKpiFacts(series, totalPlanned, today)
  const step = stepId === null ? undefined : steps.find((s) => s.id === stepId)
  return {
    facts: [
      { prefix: 'kế hoạch đến hôm nay', value: m2AndShare(planM2, planPct) },
      { prefix: 'thực hiện', value: m2AndShare(actualM2, actualPct) },
    ],
    series,
    name: step === undefined ? itemLabel(node) : `${itemLabel(node)} - ${step.name}`,
    chartKey: `${node.item.id}|${stepId ?? ''}`,
    percent: false,
  }
}
