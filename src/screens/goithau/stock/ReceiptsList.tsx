import { App, Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo, useState, type ReactNode } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { IconAction } from '../../../components/IconAction'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { GT_MSG } from '../../../domain/goithau/messages'
import { formatGtQty, ledgerTotals } from '../../../domain/goithau/stock'
import type { DayKey, GtMaterial, GtReceipt, GtStockRow } from '../../../domain/goithau/types'
import { deleteReceipt } from '../../../lib/goithauApi/stock'
import { MISSING } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { LedgerTotals } from './LedgerTotals'
import { inRange, materialSummary, newestFirst, type DayRange } from './stockCells'

/** «Khoảng ngày», applied as it changes. */
export function DayRangeFilter({ value, onChange, phone }: { value: DayRange; onChange: (r: DayRange) => void; phone: boolean }) {
  return (
    <PhoneRangePicker
      phone={phone}
      aria-label="Khoảng ngày"
      allowEmpty={[true, true]}
      format="DD/MM/YYYY"
      placeholder={['Từ ngày', 'Đến ngày']}
      inputReadOnly={phone}
      style={{ width: phone ? '100%' : 260 }}
      value={[value.from === null ? null : dayjs(value.from), value.to === null ? null : dayjs(value.to)]}
      onChange={(dates) => onChange({
        from: dates?.[0] ? dates[0].format('YYYY-MM-DD') : null,
        to: dates?.[1] ? dates[1].format('YYYY-MM-DD') : null,
      })}
    />
  )
}

/**
 * «Vật tư» of a list's filters (R8-VT-5): several materials of the package,
 * in order; none chosen = every one. One summary in the box, never a «+ N»
 * tag (RV8-7).
 */
export function MaterialFilter({ value, onChange, materials, phone }: {
  value: string[]
  onChange: (v: string[]) => void
  materials: GtMaterial[]
  phone: boolean
}) {
  const fullOptions = useFullOptionsProps()
  return (
    <Select<string[]>
      mode="multiple"
      aria-label="Vật tư"
      placeholder="Tất cả vật tư"
      {...searchSelectProps}
      {...fullOptions}
      maxTagCount={0}
      maxTagPlaceholder={() => materialSummary(value, materials)}
      value={value}
      onChange={onChange}
      options={materials.map((m) => ({ value: m.id, label: m.name }))}
      style={{ width: phone ? '100%' : 240 }}
    />
  )
}

/** A list's filter bar: the bar from 768 px, a one-row sheet below. */
export function ListFilters({ phone, count, summary, children }: {
  phone: boolean
  count: number
  summary: string
  children: ReactNode
}) {
  return phone ? <FilterSheet count={count} summary={summary}>{children}</FilterSheet> : <FilterBar>{children}</FilterBar>
}

/**
 * «Sổ nhận» (GT-STK-1, GT-STK-6, R8-VT-5): every receipt line of the package,
 * newest first, filtered by days and materials as the filters change, the
 * totals per material under it. A writer edits or deletes a line whose
 * stored day is still inside the window (`canEdit`; the admin always), a
 * delete after a confirmation. A delete that would take the stock below 0
 * is refused before asking; the server's own refusals are said as they are.
 */
export function ReceiptsList({ receipts, materials, stock, canEdit, onEdit, onChanged }: {
  receipts: GtReceipt[]
  materials: GtMaterial[]
  /** Received / issued per material: a delete that would leave less than was issued is refused before asking. */
  stock: GtStockRow[]
  /** Whether the caller may edit or delete an entry of that stored day; false for a read-only role. */
  canEdit: (workDate: DayKey) => boolean
  onEdit: (receipt: GtReceipt) => void
  onChanged: () => void
}) {
  const { message } = App.useApp()
  const phone = useFieldPhone()
  const [range, setRange] = useState<DayRange>({ from: null, to: null })
  const [materialIds, setMaterialIds] = useState<string[]>([])
  const [deleting, setDeleting] = useState<GtReceipt | null>(null)
  const [busy, setBusy] = useState(false)

  const byId = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials])
  const rows = useMemo(() => receipts
    .filter((r) => inRange(r.workDate, range) && (materialIds.length === 0 || materialIds.includes(r.materialId)))
    .sort(newestFirst), [receipts, range, materialIds])
  const totals = useMemo(() => ledgerTotals(rows, materials, materialIds), [rows, materials, materialIds])
  const pagination = useTablePagination(rows.length, `${range.from}|${range.to}|${materialIds.join(',')}`)
  const anyEditable = receipts.some((r) => canEdit(r.workDate))

  /** GT-STK-5 as gt_delete_receipt checks it (totals, R3-STOCK): received − this receipt − issued ≥ 0. */
  const askDelete = (r: GtReceipt) => {
    const row = stock.find((s) => s.materialId === r.materialId)
    if ((row?.received ?? 0) - r.qty - (row?.issued ?? 0) < -1e-9) {
      message.error(GT_MSG.receiptNegative)
      return
    }
    setDeleting(r)
  }

  const confirmDelete = async () => {
    if (deleting === null || busy) return
    setBusy(true)
    try {
      await deleteReceipt(deleting.id)
      message.success('Đã xoá dòng phiếu nhận')
      onChanged()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setBusy(false)
      setDeleting(null)
    }
  }

  const columns: ColumnsType<GtReceipt> = [
    {
      title: 'Ngày nhận', key: 'day', align: 'center', fixed: phone ? 'left' : undefined,
      render: (_v, r) => formatDay(r.workDate),
    },
    { title: 'Số phiếu', key: 'slip', render: (_v, r) => r.slipNo ?? MISSING },
    { title: 'Vật tư', key: 'material', render: (_v, r) => byId.get(r.materialId)?.name ?? MISSING },
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_v, r) => formatGtQty(r.qty) },
    { title: 'ĐVT', key: 'unit', render: (_v, r) => byId.get(r.materialId)?.unit ?? MISSING },
    { title: 'Ghi chú', key: 'note', render: (_v, r) => (r.note.trim() === '' ? MISSING : r.note) },
    { title: 'Người nhập', key: 'who', render: (_v, r) => r.createdByName ?? MISSING },
    ...(anyEditable ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      // A phone fixes the date only (MOB-01): the actions scroll with the row.
      fixed: phone ? undefined : 'right' as const,
      width: 110,
      render: (_v: unknown, r: GtReceipt) => canEdit(r.workDate) && (
        <span style={{ display: 'inline-flex', gap: space.sm }}>
          <IconAction verb="edit" label="Sửa dòng phiếu nhận" onClick={() => onEdit(r)} />
          <IconAction verb="delete" label="Xoá dòng phiếu nhận" danger onClick={() => askDelete(r)} />
        </span>
      ),
    }] : []),
  ]

  const deleted = deleting === null ? undefined : byId.get(deleting.materialId)
  const filterCount = (materialIds.length === 0 ? 0 : 1) + (range.from !== null || range.to !== null ? 1 : 0)

  return (
    <>
      {receipts.length > 0 && (
        <ListFilters
          phone={phone}
          count={filterCount}
          summary={materialSummary(materialIds, materials)}
        >
          <DayRangeFilter value={range} onChange={setRange} phone={phone} />
          <MaterialFilter value={materialIds} onChange={setMaterialIds} materials={materials} phone={phone} />
        </ListFilters>
      )}
      <SectionCard title="Sổ nhận" bodyPadding={receipts.length === 0 ? undefined : 0}>
        {receipts.length === 0
          ? <EmptyState title="Chưa có phiếu nhận nào" />
          : (
            <>
              <Table<GtReceipt>
                rowKey="id"
                dataSource={rows}
                columns={columns}
                pagination={pagination}
                scroll={{ x: 'max-content' }}
                locale={{ emptyText: <EmptyState title="Không có phiếu nhận phù hợp bộ lọc" /> }}
              />
              <LedgerTotals rows={totals} />
            </>
          )}
      </SectionCard>
      <ConsequenceModal
        open={deleting !== null}
        tone="danger"
        title={`Xoá dòng phiếu nhận ngày ${formatDay(deleting?.workDate ?? null)}?`}
        consequences={[
          `${deleted?.name ?? MISSING}: ${formatGtQty(deleting?.qty ?? 0)} ${deleted?.unit ?? ''}`.trim(),
          'Không hoàn tác được',
        ]}
        okText="Xoá dòng phiếu nhận"
        confirmLoading={busy}
        onOk={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </>
  )
}
