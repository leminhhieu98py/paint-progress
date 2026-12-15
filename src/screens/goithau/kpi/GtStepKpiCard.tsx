import { useMemo, type ReactNode } from 'react'
import type { KeyFact } from '../../../components/KeyFacts'
import { stepKpiEntries } from '../../../domain/goithau/kpi'
import { itemLabel, type GtItemNode } from '../../../domain/goithau/tree'
import type { DayKey, GtPlan, GtStep } from '../../../domain/goithau/types'
import { kpiSeries, plannedAreaM2, type ActualStageDay } from '../../../domain/kpi'
import { formatAreaM2 } from '../../../lib/format'
import { KpiComboChart } from '../../dashboard/charts'
import { KpiCardShell } from './GtWeightedKpiCard'

/**
 * KPI of one leaf (GT-KPI-3, R3-1): the main KPI screen's series in m² --
 * plan and actual m² a day, cumulative curves -- over the leaf's planned
 * steps, one or all («Tất cả lớp», summed as the main screen sums its coats).
 * The actual is booked by work date (R3-ACTUAL). Facts as the main screen's:
 * planned steps, planned m², actual m².
 */
export function GtStepKpiCard({
  node,
  steps,
  plans,
  rows,
  leafAreaM2,
  stepId,
  today,
  emptyAction,
}: {
  node: GtItemNode
  steps: GtStep[]
  plans: GtPlan[]
  /** The leaf's actual by work date (`stepDayFigures`). */
  rows: ActualStageDay[]
  leafAreaM2: number
  /** Null is «Tất cả lớp». */
  stepId: string | null
  today: DayKey
  emptyAction?: ReactNode
}) {
  const entries = useMemo(
    () => stepKpiEntries({ node, steps, plans, rows, leafAreaM2, stepId }),
    [node, steps, plans, rows, leafAreaM2, stepId],
  )
  const series = useMemo(() => kpiSeries(entries, today), [entries, today])
  const totalPlanned = entries.reduce((sum, e) => sum + plannedAreaM2(e.plan, e.computedAreaM2), 0)
  // A day after today has no actual yet (null), never a zero.
  const totalActual = series.reduce((sum, d) => sum + (d.actualM2 ?? 0), 0)
  const facts: KeyFact[] = [
    { value: entries.length, label: 'bước' },
    { prefix: 'kế hoạch', value: formatAreaM2(totalPlanned), label: 'm²' },
    { prefix: 'thực hiện', value: formatAreaM2(totalActual), label: 'm²' },
  ]
  const step = stepId === null ? undefined : steps.find((s) => s.id === stepId)
  const name = step === undefined ? itemLabel(node) : `${itemLabel(node)} - ${step.name}`
  return (
    <KpiCardShell
      facts={facts}
      name={name}
      emptyAction={emptyAction}
      chart={series.length === 0 ? null : (
        // Keyed by leaf and step (RV6-10): another scope is another chart.
        <KpiComboChart key={`${node.item.id}|${stepId ?? ''}`} data={series} />
      )}
    />
  )
}
