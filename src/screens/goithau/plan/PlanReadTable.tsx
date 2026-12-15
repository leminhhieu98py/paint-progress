import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { planDays } from '../../../domain/kpi'
import { formatAreaM2 } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'
import type { StagePlanRow } from '../../kpi/StagePlanTable'

/** A row that has a plan. */
type PlannedRow = StagePlanRow & { plan: NonNullable<StagePlanRow['plan']> }

/**
 * «Kế hoạch theo bước» for everyone but the admin (GT-PLAN-1): the steps that
 * have a plan, in tree × seq order, with the window and the planned m². A plan
 * with no typed area spreads what remains of its step at the start
 * (CR3-6), said as «Còn lại (N m²)».
 */
export function PlanReadTable({ rows, computedAreaFor, scopeKey }: {
  /** Every (leaf, step) row, planned or not (planTableRows). */
  rows: StagePlanRow[]
  /** The remaining area of the row's step at the start of `startDate`. */
  computedAreaFor: (row: StagePlanRow, startDate: string) => number
  scopeKey: string
}) {
  const phone = useFieldPhone()
  const planned = rows.filter((r): r is PlannedRow => r.plan !== null)
  const pagination = useTablePagination(planned.length, scopeKey)
  const columns: ColumnsType<PlannedRow> = [
    { title: 'Hạng mục', key: 'item', fixed: phone ? 'left' : undefined, render: (_v, r) => r.deckName },
    { title: 'Bước', key: 'step', render: (_v, r) => r.stageName },
    { title: 'Bắt đầu', key: 'start', align: 'center', render: (_v, r) => formatDay(r.plan.startDate) },
    { title: 'Kết thúc', key: 'end', align: 'center', render: (_v, r) => formatDay(r.plan.endDate) },
    { title: 'Số ngày', key: 'days', align: 'center', render: (_v, r) => String(planDays(r.plan)) },
    {
      title: 'Diện tích kế hoạch (m²)',
      key: 'area',
      align: 'center',
      render: (_v, r) => (r.plan.plannedAreaM2 === null
        ? `Còn lại (${formatAreaM2(computedAreaFor(r, r.plan.startDate))} m²)`
        : formatAreaM2(r.plan.plannedAreaM2)),
    },
  ]
  return (
    <SectionCard
      title="Kế hoạch theo bước"
      facts={[{ value: planned.length, label: 'bước có kế hoạch' }]}
      bodyPadding={planned.length === 0 ? undefined : 0}
    >
      {planned.length === 0
        ? <EmptyState title="Chưa có kế hoạch" />
        : (
          <Table<PlannedRow>
            rowKey="stageId"
            dataSource={planned}
            columns={columns}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
          />
        )}
    </SectionCard>
  )
}
