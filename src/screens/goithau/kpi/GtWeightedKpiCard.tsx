import { useMemo, type ReactNode } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { KeyFacts, type KeyFact } from '../../../components/KeyFacts'
import { SectionCard } from '../../../components/SectionCard'
import { useTypeScale } from '../../../components/typeScale'
import { formatPoints } from '../../../domain/goithau/format'
import { gtWeightedKpiSeries, kpiFacts, kpiRange, scopeHasPlan } from '../../../domain/goithau/kpi'
import type { LeafProgress } from '../../../domain/goithau/progress'
import type { GtItemNode } from '../../../domain/goithau/tree'
import type { DayKey, GtPackage, GtPlan, GtStep } from '../../../domain/goithau/types'
import type { ActualStageDay } from '../../../domain/kpi'
import { MISSING, formatPercent } from '../../../lib/format'
import { palette, space } from '../../../theme'
import { KpiComboChart } from '../../dashboard/charts'
import { useFieldNarrowPhone, useFieldPhone } from '../../gs/fieldSections'

export const KPI_CARD_TITLE = 'KPI kế hoạch so với thực hiện'

/**
 * The one card of the KPI tab, whatever its scope: the facts beside the
 * title (two to a row under it on a phone, MOB-02), the chart, its name under
 * the legend (RV7-6) and what its actual counts (R3-ACTUAL: by work date, not
 * by record time as the main module). `chart` null is a scope without a plan:
 * no facts then, the empty state and, for the admin, its way to the plans.
 */
export function KpiCardShell({
  facts,
  chart,
  name,
  emptyAction,
}: {
  facts: KeyFact[]
  chart: ReactNode | null
  name: string
  emptyAction?: ReactNode
}) {
  const type = useTypeScale()
  const phone = useFieldPhone()
  const narrow = useFieldNarrowPhone()
  const shown = chart === null ? [] : facts
  const centred = { margin: 0, color: palette.textSecondary, textAlign: 'center' as const }
  return (
    <SectionCard title={KPI_CARD_TITLE} facts={phone ? undefined : shown}>
      {chart === null ? (
        <EmptyState title="Chưa có kế hoạch trong phạm vi này" action={emptyAction} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {phone && (
            <div
              data-testid="gt-kpi-facts"
              style={{
                display: 'grid',
                gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))',
                gap: space.sm,
              }}
            >
              {shown.map((f, i) => <KeyFacts key={i} facts={[f]} />)}
            </div>
          )}
          {chart}
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs }}>
            {/* RV7-6: under the chart, whose legend is its last row. */}
            <p data-testid="kpi-chart-title" style={{ ...type.bodyStrong, ...centred }}>{name}</p>
            <p style={{ ...type.caption, ...centred }}>Thực tế theo ngày thi công</p>
          </div>
        </div>
      )}
    </SectionCard>
  )
}

/**
 * KPI of the package or one group (GT-KPI-2, R3-1): the plan and actual
 * cumulative weighted % by day, the same tree maths as the progress, from the
 * first plan or package start to the later of today and the last plan end.
 * The bars are the day's change in percentage points. Facts are the figures
 * of today and their gap in points -- no «Chậm / Đạt» verdict.
 */
export function GtWeightedKpiCard({
  pkg,
  nodes,
  leaves,
  steps,
  plans,
  rowsByLeaf,
  scopeId,
  name,
  today,
  emptyAction,
}: {
  pkg: GtPackage
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
  steps: GtStep[]
  plans: GtPlan[]
  rowsByLeaf: Map<string, ActualStageDay[]>
  /** Null is the package («Cả gói»). */
  scopeId: string | null
  /** «Cả gói» or the item's label: the chart's name. */
  name: string
  today: DayKey
  emptyAction?: ReactNode
}) {
  const planned = scopeHasPlan(nodes, plans, scopeId)
  const series = useMemo(
    () => (planned
      ? gtWeightedKpiSeries({ nodes, leaves, steps, plans, rowsByLeaf, scopeId, ...kpiRange(pkg, plans, today), today })
      : []),
    [planned, nodes, leaves, steps, plans, rowsByLeaf, scopeId, pkg, today],
  )
  const { planPct, actualPct, gapPoints } = kpiFacts(series, today)
  const facts: KeyFact[] = [
    { prefix: 'kế hoạch đến hôm nay', value: planPct === null ? MISSING : formatPercent(planPct) },
    { prefix: 'thực tế', value: actualPct === null ? MISSING : formatPercent(actualPct) },
    { prefix: 'chênh lệch', value: gapPoints === null ? MISSING : formatPoints(gapPoints) },
  ]
  return (
    <KpiCardShell
      facts={facts}
      name={name}
      emptyAction={emptyAction}
      chart={planned ? (
        // Keyed by scope (RV6-10): another scope is another chart, its Brush state does not carry over.
        <KpiComboChart key={scopeId ?? ''} data={series} unit="%" barFormat={(v) => formatPercent(v / 100)} />
      ) : null}
    />
  )
}
