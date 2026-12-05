import { Descriptions, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTablePagination } from '../../../components/tablePagination'
import { useFieldPhone } from '../../gs/fieldSections'

/** A code, batch, Mã quản lý, project or phiếu that opens its own trace (or Đề xuất mua). */
export function TraceLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to}>{children}</Link>
}

/**
 * A trace's table: pages of 10 (UI-05), wide tables scroll sideways with
 * the first column held on a phone (MOB-01), the empty text saying what
 * is missing.
 */
export function TraceTable<T extends { key: string }>({ rows, columns, empty, scope, summary }: {
  rows: T[]
  columns: ColumnsType<T>
  empty: string
  /** A totals row under the rows (bodyStrong, TYP-02). */
  summary?: ReactNode
  /** What the rows are of: the pager goes back to page 1 when it changes. */
  scope: string
}) {
  const phone = useFieldPhone()
  const pagination = useTablePagination(rows.length, scope)
  const cols = phone && columns.length > 0 ? [{ ...columns[0], fixed: 'left' as const }, ...columns.slice(1)] : columns
  return (
    <Table<T>
      rowKey="key"
      dataSource={rows}
      columns={cols}
      pagination={pagination}
      scroll={{ x: 'max-content' }}
      locale={{ emptyText: empty }}
      summary={summary ? () => summary : undefined}
    />
  )
}

/** The facts of the thing traced (its catalogue row, the project, the batch, the asset), label beside value. */
export function TraceFacts({ items }: { items: Array<{ key: string; label: string; value: ReactNode }> }) {
  const phone = useFieldPhone()
  return (
    <Descriptions
      bordered
      column={phone ? 1 : 3}
      items={items.map((i) => ({ key: i.key, label: i.label, children: i.value }))}
    />
  )
}
