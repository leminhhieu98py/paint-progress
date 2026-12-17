import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { missingDayCount } from '../../../domain/goithau/manpower'
import type { DayKey } from '../../../domain/goithau/types'
import { useFieldPhone } from '../../gs/fieldSections'

interface Row {
  day: DayKey
  itemId: string
}

/**
 * «Chưa nhập nhân lực» (GT-CALC-15, GT-MP-3), for writers: each day and leaf
 * with progress but no direct headcount or OT on any shift, newest first.
 * A day the caller may still enter opens the form on its day shift.
 */
export function MissingManpowerCard({ missing, labelOf, canOpen, onOpen, locked = false }: {
  missing: Row[]
  labelOf: (itemId: string) => string
  canOpen: (day: DayKey) => boolean
  /** Opens the form on that day for that leaf. */
  onOpen: (day: DayKey, itemId: string) => void
  /** The form is saving: the way in waits. */
  locked?: boolean
}) {
  const phone = useFieldPhone()
  const pagination = useTablePagination(missing.length, missing.length)

  const columns: ColumnsType<Row> = [
    {
      title: 'Ngày', key: 'day', align: 'center', fixed: phone ? 'left' : undefined,
      render: (_v, r) => formatDay(r.day),
    },
    { title: 'Hạng mục', key: 'item', render: (_v, r) => labelOf(r.itemId) },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      width: 110,
      render: (_v, r) => (canOpen(r.day)
        ? <IconAction verb="open" label="Nhập nhân lực" disabled={locked} onClick={() => onOpen(r.day, r.itemId)} />
        : null),
    },
  ]

  return (
    <SectionCard
      title="Chưa nhập nhân lực"
      facts={[{ value: missingDayCount(missing), label: 'ngày', tone: 'warning' }]}
      bodyPadding={0}
    >
      <Table<Row>
        rowKey={(r) => `${r.day}|${r.itemId}`}
        dataSource={missing}
        columns={columns}
        pagination={pagination}
        scroll={{ x: 'max-content' }}
      />
    </SectionCard>
  )
}
