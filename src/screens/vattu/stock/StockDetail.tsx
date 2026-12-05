import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { ReactNode } from 'react'
import { StatusPill } from '../../../components/StatusPill'
import { ASSET_STATUS_LABEL, MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import { VtTraceLink } from '../components/VtTraceLink'
import type { BatchFlag, StockMaterialRow } from './stockRows'

/** One line of the expanded tree: a warehouse, a place in it, a batch or an asset state there. */
interface DetailRow {
  key: string
  label: ReactNode
  mfg?: string | null
  expiry?: string | null
  daysLeft?: number | null
  flag?: BatchFlag
  qty: number
  state?: 'in_stock' | 'repair'
  children?: DetailRow[]
}

function detailRows(row: StockMaterialRow): DetailRow[] {
  return row.warehouses.map((w) => ({
    key: w.warehouseId,
    label: w.name,
    qty: w.qty,
    children: w.places.map((p) => {
      const children: DetailRow[] = [
        ...p.batches.filter((b) => b.batchId !== null).map((b) => ({
          key: b.key,
          label: !b.batch ? `Lô ${MISSING}` : (
            <>
              {'Lô '}
              {row.material === null
                ? b.batch.batchNo
                : <VtTraceLink to={{ code: row.material.code, batch: b.batch.batchNo }}>{b.batch.batchNo}</VtTraceLink>}
            </>
          ),
          mfg: b.batch?.mfgDate ?? null,
          expiry: b.batch?.expiryDate ?? null,
          daysLeft: b.daysLeft,
          flag: b.flag,
          qty: b.qty,
        })),
        ...(p.inStock > 0 ? [{ key: `${p.key}|in_stock`, label: ASSET_STATUS_LABEL.in_stock, qty: p.inStock, state: 'in_stock' as const }] : []),
        ...(p.repair > 0 ? [{ key: `${p.key}|repair`, label: ASSET_STATUS_LABEL.repair, qty: p.repair, state: 'repair' as const }] : []),
      ]
      return { key: p.key, label: p.label, qty: p.qty, ...(children.length > 0 ? { children } : {}) }
    }),
  }))
}

/** "Còn" of a batch: days to its HSD, or the expired tag (B35: expired stock still counts, flagged). */
export function DaysLeft({ days, flag }: { days: number | null | undefined; flag: BatchFlag | undefined }) {
  if (days === null || days === undefined) return <>{MISSING}</>
  if (flag === 'expired') return <StatusPill tone="danger">Hết hạn</StatusPill>
  const text = `${days} ngày`
  return flag === 'expiring' ? <StatusPill tone="warn">{text}</StatusPill> : <>{text}</>
}

/**
 * A material's stock opened up (STK-6): warehouse → location → batch
 * (NSX, HSD, days left, quantity), and its assets by state -- Trong kho,
 * Chờ sửa (B7) -- where it has assets.
 */
export function StockDetail({ row }: { row: StockMaterialRow }) {
  const unit = row.material?.unit ?? ''
  const columns: ColumnsType<DetailRow> = [
    { title: 'Kho / Vị trí / Lô', key: 'label', render: (_v, r) => r.label },
    { title: 'NSX', key: 'mfg', align: 'center', render: (_v, r) => (r.expiry === undefined ? '' : formatDay(r.mfg ?? null)) },
    { title: 'HSD', key: 'expiry', align: 'center', render: (_v, r) => (r.expiry === undefined ? '' : formatDay(r.expiry ?? null)) },
    { title: 'Còn', key: 'days', align: 'center', render: (_v, r) => (r.expiry === undefined ? '' : <DaysLeft days={r.daysLeft} flag={r.flag} />) },
    {
      title: 'Tồn',
      key: 'qty',
      align: 'center',
      render: (_v, r) => (r.state === 'repair'
        ? <StatusPill tone="warn">{`${formatQty(r.qty)} ${unit}`.trim()}</StatusPill>
        : `${formatQty(r.qty)} ${unit}`.trim()),
    },
  ]
  return (
    <Table<DetailRow>
      rowKey="key"
      pagination={false}
      dataSource={detailRows(row)}
      columns={columns}
      expandable={{ defaultExpandAllRows: true }}
      scroll={{ x: 'max-content' }}
    />
  )
}
