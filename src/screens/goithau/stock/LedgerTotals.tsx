import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { formatGtQty } from '../../../domain/goithau/stock'
import { palette, space } from '../../../theme'

export interface LedgerTotalRow {
  materialId: string
  name: string
  unit: string
  total: number
}

const columns: ColumnsType<LedgerTotalRow> = [
  { title: 'Vật tư', key: 'name', render: (_v, r) => r.name },
  { title: 'Tổng', key: 'total', align: 'center', render: (_v, r) => formatGtQty(r.total) },
  { title: 'ĐVT', key: 'unit', render: (_v, r) => r.unit },
]

/**
 * The totals under a ledger (R8-VT-5): one row per chosen material -- or
 * per material listed when none is chosen -- with its total over the lines
 * the filters keep (`ledgerTotals`). Title-less and bordered, set apart from
 * the ledger by space and a hairline (RLP-01); nothing when there is no row.
 */
export function LedgerTotals({ rows }: { rows: LedgerTotalRow[] }) {
  if (rows.length === 0) return null
  return (
    <div
      role="region"
      aria-label="Tổng theo vật tư"
      style={{ marginTop: space.lg, paddingTop: space.lg, borderTop: `1px solid ${palette.borderSplit}` }}
    >
      <Table<LedgerTotalRow>
        rowKey="materialId"
        bordered
        dataSource={rows}
        columns={columns}
        pagination={false}
        scroll={{ x: 'max-content' }}
      />
    </div>
  )
}
