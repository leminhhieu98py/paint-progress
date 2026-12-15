import { Select, Spin } from 'antd'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { gtToday } from '../../../domain/goithau/dates'
import { stepDayFigures } from '../../../domain/goithau/stepAreas'
import { flattenTree, itemLabel, leafNodes } from '../../../domain/goithau/tree'
import { loadPlanSlice } from '../../../lib/goithauApi/plans'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { GT_HREF } from '../gtSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'
import { useGtCan } from '../useGtCan'
import { GtStepKpiCard } from './GtStepKpiCard'
import { GtWeightedKpiCard, KPI_CARD_TITLE } from './GtWeightedKpiCard'

const PACKAGE = '__package__'
const ALL_STEPS = '__all__'

/**
 * KPI (GT-KPI-1..3, R3-1, R3-ACTUAL): the plan against the actual for the
 * package, a group or a leaf -- weighted % above a leaf, m² on a leaf, one
 * step or all. Plans are this tab's own read (R3-LOAD, keyed by the package
 * only); the actual comes from the package's events by work date. Read-only
 * for every role: the admin's one extra is the way to Kế hoạch when a scope
 * has no plan.
 */
export function KpiTab() {
  const { data, nodes, leaves } = useGtPackage()
  const { isAdmin } = useGtCan(data.pkg)
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const { data: slice, error } = useGtSlice(loadPlanSlice)
  const [today] = useState(gtToday)
  const [scopeId, setScopeId] = useState<string>(PACKAGE)
  const [stepId, setStepId] = useState<string>(ALL_STEPS)

  const flat = useMemo(() => flattenTree(nodes), [nodes])
  const rowsByLeaf = useMemo(
    () => new Map(leafNodes(nodes).map((n) => [n.item.id, stepDayFigures(data, n.item)])),
    [data, nodes],
  )
  // An item gone since (a reload) reads as the package, a step gone as «Tất cả lớp».
  const node = flat.find((n) => n.item.id === scopeId)
  const leafSteps = useMemo(
    () => (node?.isLeaf ? data.steps.filter((s) => s.itemId === node.item.id).sort((a, b) => a.seq - b.seq) : []),
    [data.steps, node],
  )
  const step = leafSteps.find((s) => s.id === stepId)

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
          options={[{ value: ALL_STEPS, label: 'Tất cả lớp' }, ...leafSteps.map((s) => ({ value: s.id, label: s.name }))]}
          style={{ width: w(180) }}
        />
      )}
    </>
  )
  const scopeName = node === undefined ? 'Cả gói' : itemLabel(node)
  const summary = step === undefined ? scopeName : `${scopeName} - ${step.name}`
  const filterCount = (node === undefined ? 0 : 1) + (step === undefined ? 0 : 1)

  const emptyAction = isAdmin ? <Link to={`${GT_HREF}/${data.pkg.id}/ke-hoach`}>Mở Kế hoạch</Link> : undefined

  let body
  if (error !== null) {
    body = (
      <SectionCard title={KPI_CARD_TITLE}>
        <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
      </SectionCard>
    )
  } else if (slice === null) {
    body = (
      <SectionCard title={KPI_CARD_TITLE}>
        <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
      </SectionCard>
    )
  } else if (node?.isLeaf) {
    body = (
      <GtStepKpiCard
        node={node}
        steps={data.steps}
        plans={slice.plans}
        rows={rowsByLeaf.get(node.item.id) ?? []}
        leafAreaM2={leaves.get(node.item.id)?.areaM2 ?? 0}
        stepId={step?.id ?? null}
        today={today}
        emptyAction={emptyAction}
      />
    )
  } else {
    body = (
      <GtWeightedKpiCard
        pkg={data.pkg}
        nodes={nodes}
        leaves={leaves}
        steps={data.steps}
        plans={slice.plans}
        rowsByLeaf={rowsByLeaf}
        scopeId={node?.item.id ?? null}
        name={scopeName}
        today={today}
        emptyAction={emptyAction}
      />
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {phone
        ? <FilterSheet count={filterCount} summary={summary}>{controls}</FilterSheet>
        : <FilterBar>{controls}</FilterBar>}
      {body}
    </div>
  )
}
