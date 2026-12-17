import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { treeProgress, type LeafProgress } from '../../../domain/goithau/progress'
import { flattenTree, itemLabel, type GtItemNode } from '../../../domain/goithau/tree'
import { formatPercent } from '../../../lib/format'

interface Row {
  id: string
  label: string
  progress: number
}

/**
 * «Tiến độ theo hạng mục» (R8-PROG-1 a): the rail's compact read of the item
 * tree -- every item by its tree label, its progress as a % only (PRG-01).
 */
export function ItemProgressCard({ nodes, leaves }: { nodes: GtItemNode[]; leaves: Map<string, LeafProgress> }) {
  const rows = useMemo((): Row[] => {
    const progress = treeProgress(nodes, leaves)
    return flattenTree(nodes).map((n) => ({ id: n.item.id, label: itemLabel(n), progress: progress.get(n.item.id) ?? 0 }))
  }, [nodes, leaves])
  const pagination = useTablePagination(rows.length, 'item-progress')
  const columns: ColumnsType<Row> = [
    { title: 'Hạng mục', key: 'item', render: (_v, r) => r.label },
    { title: 'Tiến độ', key: 'progress', align: 'center', render: (_v, r) => formatPercent(r.progress) },
  ]
  return (
    <div data-testid="gt-item-progress">
      <SectionCard title="Tiến độ theo hạng mục" bodyPadding={rows.length === 0 ? undefined : 0}>
        {rows.length === 0
          ? <EmptyState title="Chưa có hạng mục nào" />
          : (
            <Table<Row>
              rowKey={(r) => r.id}
              dataSource={rows}
              columns={columns}
              pagination={pagination}
              scroll={{ x: 'max-content' }}
            />
          )}
      </SectionCard>
    </div>
  )
}
