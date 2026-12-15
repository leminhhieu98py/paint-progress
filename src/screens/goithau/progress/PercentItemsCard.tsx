import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import type { DayKey } from '../../../domain/goithau/types'
import { MISSING, formatAreaM2, formatPercent } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'

export interface PercentItemRow {
  itemId: string
  /** The item as the tree numbers it, "1.2 Floor CD". */
  label: string
  areaM2: number | null
  /** The leaf's progress, 0..1. */
  progress: number
  /** The work date of the item's latest live update. */
  lastDay: DayKey | null
}

/**
 * «Hạng mục theo %» (contract §6.7): every percent leaf of the package, with
 * or without zones on a drawing, so one that has none is still reachable.
 * The row's action opens GtPercentModal: «Nhập %» for a writer, «Xem» for a
 * reader (AC-2).
 */
export function PercentItemsCard({ rows, writer, onOpen }: {
  rows: PercentItemRow[]
  writer: boolean
  onOpen: (itemId: string) => void
}) {
  const phone = useFieldPhone()
  const pagination = useTablePagination(rows.length, 'percent-items')
  if (rows.length === 0) return null
  const columns: ColumnsType<PercentItemRow> = [
    { title: 'Hạng mục', key: 'item', fixed: phone ? 'left' : undefined, render: (_v, r) => r.label },
    {
      title: 'Diện tích (m²)',
      key: 'area',
      align: 'center',
      render: (_v, r) => (r.areaM2 === null ? MISSING : formatAreaM2(r.areaM2)),
    },
    { title: 'Tiến độ (%)', key: 'progress', align: 'center', render: (_v, r) => formatPercent(r.progress) },
    { title: 'Cập nhật gần nhất', key: 'last', align: 'center', render: (_v, r) => formatDay(r.lastDay) },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      width: 110,
      render: (_v, r) => (writer
        ? <IconAction verb="edit" label="Nhập %" onClick={() => onOpen(r.itemId)} />
        : <IconAction verb="open" label="Xem" onClick={() => onOpen(r.itemId)} />),
    },
  ]
  return (
    <div data-testid="gt-percent-items">
      <SectionCard title="Hạng mục theo %" bodyPadding={0}>
        <Table<PercentItemRow>
          rowKey={(r) => r.itemId}
          dataSource={rows}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
        />
      </SectionCard>
    </div>
  )
}
