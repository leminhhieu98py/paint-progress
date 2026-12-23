import { Select, Spin } from 'antd'
import { useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { FilterSheet } from '../../../components/FilterSheet'
import { KeyFacts } from '../../../components/KeyFacts'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { gtKpiColors } from '../../../domain/goithau/colors'
import { gtToday } from '../../../domain/goithau/dates'
import { stepDayFigures } from '../../../domain/goithau/stepAreas'
import { flattenTree, itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { GtPlanSlice } from '../../../domain/goithau/types'
import { loadPlanSlice } from '../../../lib/goithauApi/plans'
import { formatPercent } from '../../../lib/format'
import { palette, space } from '../../../theme'
import { KPI_COLOR_DEFAULTS } from '../../../theme/kpiColors'
import { KpiComboChart } from '../../dashboard/charts'
import { useFieldNarrowPhone, useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'
import { stepKpiView, weightedKpiView } from './kpiCardView'

const TITLE = 'KPI kế hoạch so với thực hiện'
const PACKAGE = '__package__'
const ALL_STEPS = '__all__'
const percentBar = (v: number) => formatPercent(v / 100)

/**
 * The KPI card of a package (R8-KPI-1..4, GT-KPI-1..3): the plan against the
 * actual for the package, a group or a leaf -- weighted % above a leaf, m² on
 * a leaf, one step or all (kpiCardView) -- in the package's colours. Lazy:
 * Recharts lives in its chunk, the KPI tab and Tổng quan load it on demand.
 *
 * `scopeSelect` puts the scope select (and, on a leaf, the step select) in
 * the card's header, folded into «Bộ lọc» on a phone; without it the card
 * shows the package. One card whatever the scope, so the phone's open sheet
 * stays open across a change. The facts sit beside the title (two to a row
 * under it on a phone, MOB-02), the chart's name under its legend (RV7-6)
 * with what its actual counts (R3-ACTUAL: by work date). The plans are the
 * card's own read (R3-LOAD) unless the page hands them over (`plans`: the KPI
 * tab, which writes them in the table below and reads them once for both).
 */
export default function GtKpiChartCard({ scopeSelect, plans }: {
  scopeSelect: boolean
  /** The page's own plan slice; absent, the card reads it. */
  plans?: { data: GtPlanSlice | null; error: string | null }
}) {
  const { data, nodes, leaves } = useGtPackage()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const narrow = useFieldNarrowPhone()
  const fullOptions = useFullOptionsProps()
  const own = useGtSlice(loadPlanSlice, plans === undefined)
  const { data: slice, error } = plans ?? own
  const [today] = useState(gtToday)
  const [scopeId, setScopeId] = useState<string>(PACKAGE)
  const [stepId, setStepId] = useState<string>(ALL_STEPS)
  const colors = gtKpiColors(data.pkg, KPI_COLOR_DEFAULTS)

  const flat = useMemo(() => flattenTree(nodes), [nodes])
  const rowsByLeaf = useMemo(
    () => new Map(leafNodes(nodes).map((n) => [n.item.id, stepDayFigures(data, n.item)])),
    [data, nodes],
  )
  // An item gone since (a reload) reads as the package, a step gone as «Tất cả bước».
  const node = scopeSelect ? flat.find((n) => n.item.id === scopeId) : undefined
  const leafSteps = useMemo(
    () => (node?.isLeaf ? data.steps.filter((s) => s.itemId === node.item.id).sort((a, b) => a.seq - b.seq) : []),
    [data.steps, node],
  )
  const step = leafSteps.find((s) => s.id === stepId)
  const scopeName = node === undefined ? 'Cả gói' : itemLabel(node)

  const view = useMemo(() => {
    if (slice === null) return null
    if (node?.isLeaf) {
      return stepKpiView({
        pkg: data.pkg,
        node,
        steps: data.steps,
        plans: slice.plans,
        rows: rowsByLeaf.get(node.item.id) ?? [],
        leafAreaM2: leaves.get(node.item.id)?.areaM2 ?? 0,
        stepId: step?.id ?? null,
        today,
      })
    }
    return weightedKpiView({
      pkg: data.pkg,
      nodes,
      leaves,
      steps: data.steps,
      plans: slice.plans,
      rowsByLeaf,
      scopeId: node?.item.id ?? null,
      name: scopeName,
      today,
    })
  }, [slice, node, step, data.steps, data.pkg, nodes, leaves, rowsByLeaf, scopeName, today])

  const w = (px: number) => (phone ? '100%' : px)
  const controls = (
    <>
      <Select<string>
        aria-label="Phạm vi"
        {...searchSelectProps}
        {...fullOptions}
        value={node?.item.id ?? PACKAGE}
        onChange={(v) => {
          setScopeId(v)
          // A step belongs to one leaf: another scope starts from all of them.
          setStepId(ALL_STEPS)
        }}
        options={[{ value: PACKAGE, label: 'Cả gói' }, ...flat.map((n) => ({ value: n.item.id, label: itemLabel(n) }))]}
        style={{ width: w(260) }}
      />
      {node?.isLeaf && (
        <Select<string>
          aria-label="Bước"
          {...searchSelectProps}
          {...fullOptions}
          value={step?.id ?? ALL_STEPS}
          onChange={setStepId}
          options={[{ value: ALL_STEPS, label: 'Tất cả bước' }, ...leafSteps.map((s) => ({ value: s.id, label: s.name }))]}
          style={{ width: w(180) }}
        />
      )}
    </>
  )
  let extra
  if (scopeSelect) {
    const summary = step === undefined ? scopeName : `${scopeName} - ${step.name}`
    const count = (node === undefined ? 0 : 1) + (step === undefined ? 0 : 1)
    extra = phone
      ? <FilterSheet count={count} summary={summary}>{controls}</FilterSheet>
      : <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>{controls}</div>
  }

  const planned = view !== null && view.series.length > 0
  const facts = planned ? view.facts : []
  const centred = { margin: 0, color: palette.textSecondary, textAlign: 'center' as const }
  let body
  if (error !== null) {
    body = <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
  } else if (view === null) {
    body = <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
  } else if (!planned) {
    body = <EmptyState title="Chưa có kế hoạch trong phạm vi này" />
  } else {
    body = (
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
            {facts.map((f, i) => <KeyFacts key={i} facts={[f]} />)}
          </div>
        )}
        {view.percent
          ? <KpiComboChart key={view.chartKey} data={view.series} unit="%" barFormat={percentBar} colors={colors} />
          : <KpiComboChart key={view.chartKey} data={view.series} colors={colors} />}
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs }}>
          {/* RV7-6: under the chart, whose legend is its last row. */}
          <p data-testid="kpi-chart-title" style={{ ...type.bodyStrong, ...centred }}>{view.name}</p>
          <p style={{ ...type.caption, ...centred }}>Thực hiện theo ngày thi công</p>
        </div>
      </div>
    )
  }
  return (
    <SectionCard title={TITLE} facts={phone ? undefined : facts} extra={extra} extraFill={phone}>
      {body}
    </SectionCard>
  )
}
