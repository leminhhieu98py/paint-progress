import { Spin, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { SHIFT_LABEL } from '../../../domain/goithau/format'
import { draftOf, sheetTotals } from '../../../domain/goithau/manpower'
import { formatGtQty } from '../../../domain/goithau/stock'
import { itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtManpowerDay, GtRole, GtShift } from '../../../domain/goithau/types'
import { loadManpowerSheet } from '../../../lib/goithauApi/manpower'
import { MISSING, formatHours } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'

/** The list's filters, set in the card header; null = no bound, 'all' = both shifts. */
export interface ManpowerListFilter {
  from: DayKey | null
  to: DayKey | null
  shift: GtShift | 'all'
}

const keyOf = (d: Pick<GtManpowerDay, 'workDate' | 'shift'>) => `${d.workDate}|${d.shift}`
const SHIFT_ORDER: Record<GtShift, number> = { day: 0, night: 1 }

interface LeafLine {
  itemId: string
  label: string
  people: number
  hours: number
  otHours: number
}

/** One sheet's direct people, hours and OT per leaf (tree order), read when its row is opened. */
function SheetDetail({ day, roles }: { day: GtManpowerDay; roles: GtRole[] }) {
  const { data, nodes } = useGtPackage()
  const { pkg } = data
  const [read, setRead] = useState<{ lines: LeafLine[] | null; error: string | null }>({ lines: null, error: null })

  useEffect(() => {
    let live = true
    loadManpowerSheet(pkg.id, day.workDate, day.shift).then(
      (sheet) => {
        if (!live) return
        const byLeaf = sheetTotals(draftOf(sheet), roles, pkg.hoursPerShift).byLeaf
        const lines = leafNodes(nodes).flatMap((n) => {
          const t = byLeaf.get(n.item.id)
          return t && (t.people > 0 || t.otHours > 0)
            ? [{ itemId: n.item.id, label: itemLabel(n), people: t.people, hours: t.hours, otHours: t.otHours }]
            : []
        })
        setRead({ lines, error: null })
      },
      (e: unknown) => {
        if (live) setRead({ lines: null, error: (e as Error).message })
      },
    )
    return () => {
      live = false
    }
  }, [pkg.id, pkg.hoursPerShift, day.workDate, day.shift, roles, nodes])

  if (read.error !== null) return <EmptyState tone="error" title="Không tải được dữ liệu" description={read.error} />
  if (read.lines === null) return <Spin style={{ display: 'block', margin: `${space.md}px auto` }} />
  const columns: ColumnsType<LeafLine> = [
    { title: 'Hạng mục', key: 'item', render: (_v, r) => r.label },
    { title: 'Người', key: 'people', align: 'center', render: (_v, r) => formatGtQty(r.people) },
    { title: 'Giờ', key: 'hours', align: 'center', render: (_v, r) => formatHours(r.hours) },
    { title: 'Tăng ca', key: 'ot', align: 'center', render: (_v, r) => formatHours(r.otHours) },
  ]
  return (
    <div data-testid="mp-detail">
      <Table<LeafLine>
        rowKey="itemId"
        dataSource={read.lines}
        columns={columns}
        pagination={false}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: <EmptyState title="Không có nhân lực trực tiếp" /> }}
      />
    </div>
  )
}

/**
 * «Nhật ký nhân lực» (GT-MP-3): one row per saved (day, shift), newest day
 * first and the day shift before the night shift, with indirect and direct
 * people and hours, OT and the total. A row opens to its sheet's figures per
 * leaf; a writer edits a sheet still inside the window (`canEdit`) in the
 * entry form.
 */
export function ManpowerList({ days, filter, roles, canEdit, onEdit, locked = false, extra }: {
  days: GtManpowerDay[]
  filter: ManpowerListFilter
  roles: GtRole[]
  canEdit: (workDate: DayKey) => boolean
  onEdit: (workDate: DayKey, shift: GtShift) => void
  /** The form is saving: «Sửa nhân lực» waits. */
  locked?: boolean
  /** The card header's controls: the tab's filters of this list. */
  extra?: ReactNode
}) {
  const phone = useFieldPhone()
  const [expanded, setExpanded] = useState<string[]>([])
  const rows = useMemo(() => days
    .filter((d) => (filter.from === null || d.workDate >= filter.from)
      && (filter.to === null || d.workDate <= filter.to)
      && (filter.shift === 'all' || d.shift === filter.shift))
    .sort((a, b) => (a.workDate < b.workDate ? 1 : a.workDate > b.workDate ? -1 : 0)
      || SHIFT_ORDER[a.shift] - SHIFT_ORDER[b.shift]), [days, filter])
  const pagination = useTablePagination(rows.length, JSON.stringify(filter))

  const toggle = (k: string) => setExpanded((list) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]))

  const columns: ColumnsType<GtManpowerDay> = [
    {
      title: 'Ngày', key: 'day', align: 'center', fixed: phone ? 'left' : undefined,
      render: (_v, r) => formatDay(r.workDate),
    },
    {
      title: 'Ca',
      key: 'shift',
      align: 'center',
      render: (_v, r) => <CategoryBadge category="gtShift" value={SHIFT_LABEL[r.shift] as CategoryValue<'gtShift'>} />,
    },
    { title: 'Gián tiếp (người)', key: 'ip', align: 'center', render: (_v, r) => formatGtQty(r.indirectPeople) },
    { title: 'Giờ gián tiếp', key: 'ih', align: 'center', render: (_v, r) => formatHours(r.indirectHours) },
    { title: 'Trực tiếp (người)', key: 'dp', align: 'center', render: (_v, r) => formatGtQty(r.directPeople) },
    { title: 'Giờ trực tiếp', key: 'dh', align: 'center', render: (_v, r) => formatHours(r.directHours) },
    { title: 'Tăng ca (giờ)', key: 'ot', align: 'center', render: (_v, r) => formatHours(r.otHours) },
    {
      title: 'Tổng giờ', key: 'total', align: 'center',
      render: (_v, r) => formatHours(r.indirectHours + r.directHours + r.otHours),
    },
    { title: 'Người cập nhật', key: 'who', render: (_v, r) => r.updatedByName ?? MISSING },
    { title: 'Ghi chú', key: 'note', render: (_v, r) => (r.note.trim() === '' ? MISSING : r.note) },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      width: 110,
      render: (_v, r) => (
        <span style={{ display: 'inline-flex', gap: space.sm }}>
          <IconAction
            verb="open"
            label="Xem chi tiết"
            aria-pressed={expanded.includes(keyOf(r))}
            onClick={() => toggle(keyOf(r))}
          />
          {canEdit(r.workDate) && (
            <IconAction verb="edit" label="Sửa nhân lực" disabled={locked} onClick={() => onEdit(r.workDate, r.shift)} />
          )}
        </span>
      ),
    },
  ]

  return (
    <SectionCard
      title="Nhật ký nhân lực"
      extra={extra}
      extraFill={phone && extra !== undefined}
      bodyPadding={days.length === 0 ? undefined : 0}
    >
      {days.length === 0
        ? <EmptyState title="Chưa có ngày nào được nhập nhân lực" />
        : (
          <Table<GtManpowerDay>
            rowKey={keyOf}
            dataSource={rows}
            columns={columns}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
            expandable={{
              expandedRowKeys: expanded,
              showExpandColumn: false,
              expandedRowRender: (r) => <SheetDetail day={r} roles={roles} />,
            }}
            locale={{ emptyText: <EmptyState title="Không có ngày phù hợp bộ lọc" /> }}
          />
        )}
    </SectionCard>
  )
}
