import { App, Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { COMMON_TARGET_LABEL } from '../../../domain/goithau/format'
import { formatGtQty, ledgerTotals } from '../../../domain/goithau/stock'
import type { DayKey, GtIssue, GtMaterial } from '../../../domain/goithau/types'
import { deleteIssue } from '../../../lib/goithauApi/stock'
import { MISSING } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { LedgerTotals } from './LedgerTotals'
import { DayRangeFilter, ListFilters, MaterialFilter } from './ReceiptsList'
import { ALL, inRange, newestFirst, type DayRange } from './stockCells'

/** The «Chung cả gói» choice of «Hạng mục». */
const COMMON = '__common__'

/**
 * «Sổ xuất» (GT-STK-2, GT-STK-6, R8-VT-5): every issue line of the package,
 * newest first, with its slip number and hạng mục (a leaf or «Chung cả
 * gói»); filtered by days, materials and hạng mục as the filters change, the
 * totals per material under it. A writer edits or deletes a line whose
 * stored day is still inside the window (`canEdit`; the admin always), a
 * delete after a confirmation.
 */
export function IssuesList({ issues, materials, leaves, canEdit, onEdit, onChanged }: {
  issues: GtIssue[]
  materials: GtMaterial[]
  /** The package's leaves in tree order, with their «stt tên». */
  leaves: { id: string; label: string }[]
  canEdit: (workDate: DayKey) => boolean
  onEdit: (issue: GtIssue) => void
  onChanged: () => void
}) {
  const { message } = App.useApp()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const [range, setRange] = useState<DayRange>({ from: null, to: null })
  const [materialIds, setMaterialIds] = useState<string[]>([])
  const [target, setTarget] = useState(ALL)
  const [deleting, setDeleting] = useState<GtIssue | null>(null)
  const [busy, setBusy] = useState(false)

  const byId = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials])
  const leafLabel = useMemo(() => new Map(leaves.map((l) => [l.id, l.label])), [leaves])
  const rows = useMemo(() => issues
    .filter((i) => inRange(i.workDate, range)
      && (materialIds.length === 0 || materialIds.includes(i.materialId))
      && (target === ALL || (target === COMMON ? i.itemId === null : i.itemId === target)))
    .sort(newestFirst), [issues, range, materialIds, target])
  const totals = useMemo(() => ledgerTotals(rows, materials, materialIds), [rows, materials, materialIds])
  const pagination = useTablePagination(rows.length, `${range.from}|${range.to}|${materialIds.join(',')}|${target}`)
  const anyEditable = issues.some((i) => canEdit(i.workDate))

  const confirmDelete = async () => {
    if (deleting === null || busy) return
    setBusy(true)
    try {
      await deleteIssue(deleting.id)
      message.success('Đã xoá dòng phiếu xuất')
      onChanged()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setBusy(false)
      setDeleting(null)
    }
  }

  const columns: ColumnsType<GtIssue> = [
    {
      title: 'Ngày xuất', key: 'day', align: 'center', fixed: phone ? 'left' : undefined,
      render: (_v, i) => formatDay(i.workDate),
    },
    { title: 'Số phiếu', key: 'slip', render: (_v, i) => i.slipNo ?? MISSING },
    {
      title: 'Hạng mục', key: 'target',
      render: (_v, i) => (i.itemId === null ? COMMON_TARGET_LABEL : leafLabel.get(i.itemId) ?? MISSING),
    },
    { title: 'Vật tư', key: 'material', render: (_v, i) => byId.get(i.materialId)?.name ?? MISSING },
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_v, i) => formatGtQty(i.qty) },
    { title: 'ĐVT', key: 'unit', render: (_v, i) => byId.get(i.materialId)?.unit ?? MISSING },
    { title: 'Ghi chú', key: 'note', render: (_v, i) => (i.note.trim() === '' ? MISSING : i.note) },
    { title: 'Người nhập', key: 'who', render: (_v, i) => i.createdByName ?? MISSING },
    ...(anyEditable ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      // A phone fixes the date only (MOB-01): the actions scroll with the row.
      fixed: phone ? undefined : 'right' as const,
      width: 110,
      render: (_v: unknown, i: GtIssue) => canEdit(i.workDate) && (
        <span style={{ display: 'inline-flex', gap: space.sm }}>
          <IconAction verb="edit" label="Sửa dòng phiếu xuất" onClick={() => onEdit(i)} />
          <IconAction verb="delete" label="Xoá dòng phiếu xuất" danger onClick={() => setDeleting(i)} />
        </span>
      ),
    }] : []),
  ]

  const deleted = deleting === null ? undefined : byId.get(deleting.materialId)
  const filterCount = (materialIds.length === 0 ? 0 : 1) + (target === ALL ? 0 : 1)
    + (range.from !== null || range.to !== null ? 1 : 0)
  const targetText = target === ALL ? 'Tất cả hạng mục' : target === COMMON ? COMMON_TARGET_LABEL : leafLabel.get(target) ?? ''

  return (
    <>
      {issues.length > 0 && (
        <ListFilters phone={phone} count={filterCount} summary={targetText}>
          <DayRangeFilter value={range} onChange={setRange} phone={phone} />
          <MaterialFilter value={materialIds} onChange={setMaterialIds} materials={materials} phone={phone} />
          <Select<string>
            aria-label="Hạng mục"
            {...searchSelectProps}
            {...fullOptions}
            value={target}
            onChange={setTarget}
            options={[
              { value: ALL, label: 'Tất cả hạng mục' },
              { value: COMMON, label: COMMON_TARGET_LABEL },
              ...leaves.map((l) => ({ value: l.id, label: l.label })),
            ]}
            style={{ width: phone ? '100%' : 220 }}
          />
        </ListFilters>
      )}
      <SectionCard title="Sổ xuất" bodyPadding={issues.length === 0 ? undefined : 0}>
        {issues.length === 0
          ? <EmptyState title="Chưa có phiếu xuất nào" />
          : (
            <>
              <Table<GtIssue>
                rowKey="id"
                dataSource={rows}
                columns={columns}
                pagination={pagination}
                scroll={{ x: 'max-content' }}
                locale={{ emptyText: <EmptyState title="Không có phiếu xuất phù hợp bộ lọc" /> }}
              />
              <LedgerTotals rows={totals} />
            </>
          )}
      </SectionCard>
      <ConsequenceModal
        open={deleting !== null}
        tone="danger"
        title={`Xoá dòng phiếu xuất ngày ${formatDay(deleting?.workDate ?? null)}?`}
        consequences={[
          `${deleted?.name ?? MISSING}: ${formatGtQty(deleting?.qty ?? 0)} ${deleted?.unit ?? ''}`.trim(),
          'Không hoàn tác được',
        ]}
        okText="Xoá dòng phiếu xuất"
        confirmLoading={busy}
        onOk={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </>
  )
}
