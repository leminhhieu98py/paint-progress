import { App, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useRef, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { useTablePagination } from '../../../components/tablePagination'
import { MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import type { DayKey } from '../../../domain/vattu/types'
import { adjustStock } from '../../../lib/vattuApi'
import { VtLongText } from '../components/VtLongText'
import { VtQtyInput } from '../components/VtQtyInput'
import { VtTraceLink } from '../components/VtTraceLink'
import type { CountRow } from './stockRows'

const round2 = (n: number) => Math.round(n * 100) / 100
const signed = (n: number) => `${n > 0 ? '+' : ''}${formatQty(n)}`

/**
 * Kiểm kê (STK-4, admin): the counted quantity of a stock row on the day
 * chosen above; saving writes the difference as one adjustment (no reason,
 * Q30), nothing when it matches. Assets are counted in Tài sản.
 */
export function CountView({ rows, resetKey, day, onSaved }: {
  rows: readonly CountRow[]
  resetKey: string
  day: DayKey
  onSaved: () => Promise<void>
}) {
  const { message } = App.useApp()
  const [counted, setCounted] = useState<Record<string, number | null>>({})
  const [saving, setSaving] = useState<string | null>(null)
  /** Set synchronously: a double click writes once. */
  const running = useRef(false)
  const pagination = useTablePagination(rows.length, resetKey)

  const save = async (r: CountRow) => {
    const value = counted[r.key]
    if (value === null || value === undefined || running.current) return
    running.current = true
    setSaving(r.key)
    try {
      const id = await adjustStock({
        materialId: r.material.id,
        warehouseId: r.warehouseId,
        locationId: r.locationId,
        batchId: r.batch?.id ?? null,
        counted: value,
        occurredOn: day,
      })
      if (id === null) message.info('Số đếm khớp tồn, không ghi gì')
      else message.success(`Đã ghi kiểm kê ${r.material.code}: ${signed(round2(value - r.qty))} ${r.material.unit}`)
      setCounted((c) => {
        const next = { ...c }
        delete next[r.key]
        return next
      })
      await onSaved()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      running.current = false
      setSaving(null)
    }
  }

  const columns: ColumnsType<CountRow> = [
    { title: 'Mã', key: 'code', fixed: 'left', render: (_v, r) => <VtTraceLink to={{ code: r.material.code }}>{r.material.code}</VtTraceLink> },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.material.name} /> },
    { title: 'Kho / Vị trí', key: 'place', render: (_v, r) => r.place },
    {
      title: 'Lô', key: 'batch',
      render: (_v, r) => (r.batch === undefined ? MISSING
        : <VtTraceLink to={{ code: r.material.code, batch: r.batch.batchNo }}>{r.batch.batchNo}</VtTraceLink>),
    },
    { title: 'HSD', key: 'expiry', align: 'center', render: (_v, r) => formatDay(r.batch?.expiryDate ?? null) },
    { title: 'Tồn sổ sách', key: 'qty', align: 'center', render: (_v, r) => `${formatQty(r.qty)} ${r.material.unit}` },
    {
      title: 'Số đếm',
      key: 'counted',
      align: 'center',
      width: 140,
      render: (_v, r) => (
        <VtQtyInput
          ariaLabel={`Số đếm ${r.material.code} ${r.place}${r.batch ? ` ${r.batch.batchNo}` : ''}`}
          value={counted[r.key] ?? null}
          onChange={(v) => setCounted((c) => ({ ...c, [r.key]: v }))}
        />
      ),
    },
    {
      title: 'Chênh lệch',
      key: 'diff',
      align: 'center',
      render: (_v, r) => {
        const v = counted[r.key]
        return v === null || v === undefined ? MISSING : signed(round2(v - r.qty))
      },
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      width: 90,
      render: (_v, r) => (
        <IconAction
          verb="save"
          label="Lưu kiểm kê"
          loading={saving === r.key}
          disabled={(counted[r.key] ?? null) === null || (saving !== null && saving !== r.key)}
          onClick={() => void save(r)}
        />
      ),
    },
  ]

  return (
    <Table<CountRow>
      rowKey="key"
      dataSource={[...rows]}
      columns={columns}
      pagination={pagination}
      scroll={{ x: 'max-content' }}
      locale={{ emptyText: <EmptyState title="Không có dòng tồn nào" /> }}
    />
  )
}
