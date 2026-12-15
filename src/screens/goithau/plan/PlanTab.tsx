import { App, Spin } from 'antd'
import { useMemo, useRef, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { GT_MSG } from '../../../domain/goithau/messages'
import { gtComputedPlanArea, planEndsAfterPackage, planTableRows } from '../../../domain/goithau/plan'
import { stepDayFigures } from '../../../domain/goithau/stepAreas'
import { leafNodes } from '../../../domain/goithau/tree'
import type { GtPlanZone } from '../../../domain/goithau/types'
import { clearPlanArea, loadPlanSlice, savePlan } from '../../../lib/goithauApi/plans'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { StagePlanTable, type StagePlanRow, type StagePlanTableCopy, type StagePlanWindow } from '../../kpi/StagePlanTable'
import { useGtSlice } from '../package/useGtSlice'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { PlanReadTable } from './PlanReadTable'
import { PlanZoneTable } from './PlanZoneTable'
import { SetActualModal } from './SetActualModal'

/**
 * StagePlanTable in Gói thầu words (R3-SEAMS). Every key a literal: a key
 * present with `undefined` would override the table's default.
 */
const PLAN_COPY: Partial<StagePlanTableCopy> = {
  title: 'Kế hoạch theo bước',
  scopeLabel: 'Hạng mục',
  stageLabel: 'Bước',
  countLabel: 'bước',
  emptyTitle: 'Gói chưa có bước nào',
  emptyDescription: 'Thêm hạng mục lá và các bước ở Cấu hình trước.',
  rules: [
    { id: 'GT-PLAN-R1', text: 'Kế hoạch chia đều cho mọi ngày từ ngày bắt đầu đến ngày kết thúc, kể cả chủ nhật và ngày lễ.' },
    { id: 'GT-PLAN-R2', text: 'Để trống diện tích kế hoạch thì hệ thống tự tính phần còn lại của bước từ ngày bắt đầu.' },
    { id: 'GT-PLAN-R3', text: 'Số anh gõ ghi đè diện tích tự tính cho tới khi bấm Tự động tính cạnh Lưu.' },
    { id: 'GT-PLAN-R4', text: 'Gõ 0 nghĩa là không có diện tích kế hoạch, khác với để trống.' },
  ],
}

/**
 * Kế hoạch (GT-PLAN-1..5, contract-p23 §5.4): one plan per (leaf, step) --
 * the admin types it in the main module's StagePlanTable, everybody else
 * reads the planned steps -- and the plan zones of the package's drawings.
 * The plans are the tab's own slice (R3-LOAD); the computed area of a plan
 * comes from the package's progress by work date.
 */
export function PlanTab() {
  const { message } = App.useApp()
  const phone = useFieldPhone()
  const { data, nodes, leaves, reload: reloadPackage } = useGtPackage()
  const { pkg } = data
  const { can } = useGtCan(pkg)
  const admin = can('plan')
  const { data: slice, error, reload } = useGtSlice(loadPlanSlice)
  const [saving, setSaving] = useState(false)
  // One write at a time: a second click before the first answers is dropped.
  const busy = useRef(false)
  const [raising, setRaising] = useState<GtPlanZone | null>(null)

  const rows = useMemo(
    () => (slice === null ? [] : planTableRows(nodes, data.steps, slice.plans, pkg.id)),
    [slice, nodes, data.steps, pkg.id],
  )
  const rowsByLeaf = useMemo(
    () => new Map(leafNodes(nodes).map((n) => [n.item.id, stepDayFigures(data, n.item)])),
    [nodes, data],
  )
  const computedArea = (row: StagePlanRow, start: string): number => gtComputedPlanArea(
    leaves.get(row.deckId)?.areaM2 ?? 0, rowsByLeaf.get(row.deckId) ?? [], row.stageId, start,
  )

  const save = async (row: StagePlanRow, window: StagePlanWindow) => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try {
      await savePlan({
        stepId: row.stageId, startDate: window.startDate, endDate: window.endDate, plannedAreaM2: window.plannedAreaM2,
      })
      message.success('Đã lưu kế hoạch')
      if (planEndsAfterPackage(window.endDate, pkg)) message.warning(GT_MSG.planEndsAfterPackage(pkg.endDate))
      await reload()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  /** «Tự động tính»: the server holds a typed area only on a stored plan; otherwise only the draft resets. */
  const clearArea = async (stepId: string) => {
    const stored = slice?.plans.find((p) => p.stepId === stepId)
    if (stored === undefined || stored.plannedAreaM2 === null || busy.current) return
    busy.current = true
    setSaving(true)
    try {
      await clearPlanArea(stepId)
      message.success('Đã chuyển về tự động tính')
      await reload()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  let plans
  if (error !== null) {
    plans = (
      <SectionCard title="Kế hoạch theo bước">
        <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
      </SectionCard>
    )
  } else if (slice === null) {
    plans = (
      <SectionCard title="Kế hoạch theo bước">
        <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
      </SectionCard>
    )
  } else if (admin) {
    plans = (
      <StagePlanTable
        rows={rows}
        computedAreaFor={(row, start) => (start === null ? 0 : computedArea(row, start))}
        onSave={save}
        onClearArea={clearArea}
        saving={saving}
        scopeKey={pkg.id}
        copy={PLAN_COPY}
        hideGroup
      />
    )
  } else {
    plans = <PlanReadTable rows={rows} computedAreaFor={computedArea} scopeKey={pkg.id} />
  }

  const raisingNode = raising === null ? undefined : leafNodes(nodes).find((n) => n.item.id === raising.itemId)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {plans}
      {slice !== null && (
        <PlanZoneTable
          planZones={slice.planZones}
          zones={data.zones}
          steps={data.steps}
          drawings={data.drawings}
          nodes={nodes}
          admin={admin}
          onSetActual={admin ? setRaising : undefined}
          onDelete={admin ? () => void reload() : undefined}
        />
      )}
      {admin && raising !== null && raisingNode !== undefined && (
        <SetActualModal
          key={raising.id}
          open
          planZone={raising}
          item={raisingNode.item}
          steps={data.steps}
          zones={data.zones}
          states={data.states}
          zoneEvents={data.zoneEvents}
          pkg={pkg}
          refresh={reloadPackage}
          onClose={() => setRaising(null)}
          onDone={() => void reloadPackage()}
        />
      )}
    </div>
  )
}
