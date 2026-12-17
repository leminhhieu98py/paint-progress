import { loadPlanSlice } from '../../../lib/goithauApi/plans'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtSlice } from '../package/useGtSlice'
import { PlanStepsCard } from '../plan/PlanStepsCard'
import GtKpiChartCard from './GtKpiChartCard'

/**
 * KPI (R8-KPI-1, the former Kế hoạch merged in): the KPI card on top, its
 * scope and step selects in its header, then the plans by step -- the admin
 * types them there, everyone else reads them. One plan read for both (R3-LOAD,
 * keyed by the package only): a saved plan is read again and the chart
 * follows. The plan zones live with Tiến độ (R8-PROG-2).
 */
export function KpiTab() {
  const phone = useFieldPhone()
  const { data, error, reload } = useGtSlice(loadPlanSlice)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      <GtKpiChartCard scopeSelect plans={{ data, error }} />
      <PlanStepsCard slice={data} error={error} reload={reload} />
    </div>
  )
}
