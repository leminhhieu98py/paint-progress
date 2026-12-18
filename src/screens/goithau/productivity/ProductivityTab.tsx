import { Select, Spin } from 'antd'
import { useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { gtToday } from '../../../domain/goithau/dates'
import { flattenTree, itemLabel, leafNodes } from '../../../domain/goithau/tree'
import { wasteByLeaf } from '../../../domain/goithau/waste'
import { loadProductivitySlice } from '../../../lib/goithauApi/manpower'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'
import { ForecastCard } from './ForecastCard'
import { ProductivityChartsCard } from './ProductivityChartsCard'
import { leafFigures } from './productivityFigures'
import { ProductivityTreeTable, TREE_CARD_TITLE } from './ProductivityTreeTable'

const PACKAGE = '__package__'

/**
 * Năng suất (GT-PROD-1, GT-FC-1): giờ/m² tương ứng and waste hours per item
 * (R8-WASTE-3), the daily chart of the package or one item, and the finish
 * forecast. Direct hours and plans
 * are this tab's own read (R3-LOAD, keyed by the package only); the m² come
 * from the package's events by work date. Read-only for every role; the
 * filter narrows the chart only.
 */
export function ProductivityTab() {
  const { data, nodes, leaves } = useGtPackage()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const { data: slice, error } = useGtSlice(loadProductivitySlice)
  const [today] = useState(gtToday)
  const [scopeId, setScopeId] = useState<string>(PACKAGE)

  const flat = useMemo(() => flattenTree(nodes), [nodes])
  const figures = useMemo(
    () => (slice === null ? [] : leafFigures(data, nodes, leaves, slice, today)),
    [slice, data, nodes, leaves, today],
  )
  // An item gone since (a reload) reads as the package.
  const node = flat.find((n) => n.item.id === scopeId)
  const scopeFigures = useMemo(() => {
    if (node === undefined) return figures
    const ids = new Set(leafNodes([node]).map((n) => n.item.id))
    return figures.filter((f) => ids.has(f.node.item.id))
  }, [figures, node])
  const scopeName = node === undefined ? 'Cả gói' : itemLabel(node)
  const waste = useMemo(() => wasteByLeaf(data, today), [data, today])

  const controls = (
    <Select<string>
      aria-label="Hạng mục"
      {...searchSelectProps}
      {...fullOptions}
      value={node?.item.id ?? PACKAGE}
      onChange={setScopeId}
      options={[{ value: PACKAGE, label: 'Cả gói' }, ...flat.map((n) => ({ value: n.item.id, label: itemLabel(n) }))]}
      style={{ width: phone ? '100%' : 260 }}
    />
  )

  let body
  if (error !== null) {
    body = (
      <SectionCard title={TREE_CARD_TITLE}>
        <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
      </SectionCard>
    )
  } else if (slice === null) {
    body = (
      <SectionCard title={TREE_CARD_TITLE}>
        <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
      </SectionCard>
    )
  } else {
    body = (
      <>
        <ProductivityTreeTable nodes={nodes} figures={figures} waste={waste} />
        <ProductivityChartsCard data={data} figures={scopeFigures} name={scopeName} today={today} />
        <ForecastCard figures={figures} endDate={data.pkg.endDate} />
      </>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {phone
        ? <FilterSheet count={node === undefined ? 0 : 1} summary={scopeName}>{controls}</FilterSheet>
        : <FilterBar>{controls}</FilterBar>}
      {body}
    </div>
  )
}
