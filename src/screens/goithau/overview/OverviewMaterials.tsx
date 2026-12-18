import { Spin } from 'antd'
import { useMemo } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { loadStockSlice } from '../../../lib/goithauApi/stock'
import { space } from '../../../theme'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'
import { MaterialTable } from '../stock/MaterialTable'
import { materialRowsOf } from '../stock/materialRows'
import { useGtCan } from '../useGtCan'

const TITLE = 'Bảng vật tư'

/**
 * «Bảng vật tư» of Tổng quan (R8-OV-2): the Vật tư tab's table, read-only and
 * without filters, one line per row scrolling inside its card (R8-OV-3). The
 * stock is this card's own read (R3-LOAD); the plans come from the paint
 * systems over the leaves' current areas, as on Vật tư, with the admin's
 * computed / override split (seePlanSplit).
 */
export function OverviewMaterials() {
  const { data, leaves } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const split = can('seePlanSplit')
  const { data: slice, error } = useGtSlice(loadStockSlice)
  const rows = useMemo(() => (slice === null ? null : materialRowsOf({
    materials: slice.materials,
    systems: slice.systems,
    stock: slice.stock,
    leafArea: new Map([...leaves].map(([id, leaf]) => [id, leaf.areaM2])),
    packageNormPct: data.pkg.thinnerNormPct,
    isAdmin: split,
  })), [slice, leaves, data.pkg.thinnerNormPct, split])

  let body
  if (error !== null) {
    body = <SectionCard title={TITLE}><EmptyState tone="error" title="Không tải được dữ liệu" description={error} /></SectionCard>
  } else if (rows === null) {
    body = <SectionCard title={TITLE}><Spin style={{ display: 'block', margin: `${space.xl}px auto` }} /></SectionCard>
  } else {
    body = <MaterialTable rows={rows} isAdmin={split} readOnly />
  }
  return <div data-testid="gt-overview-materials" style={{ minWidth: 0 }}>{body}</div>
}
