import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { ITEM_MODE_LABEL } from '../../../domain/goithau/format'
import { treeProgress, type LeafProgress } from '../../../domain/goithau/progress'
import { flattenTree, type GtItemNode } from '../../../domain/goithau/tree'
import { MISSING, formatAreaM2, formatPercent } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'

/** A node as antd's tree table reads it: no `children` on a node without any (no expand toggle). */
interface Row {
  key: string
  node: GtItemNode
  children?: Row[]
}

const rowsOf = (nodes: GtItemNode[]): Row[] => nodes.map((node) => ({
  key: node.item.id,
  node,
  children: node.children.length > 0 ? rowsOf(node.children) : undefined,
}))

/** m² quy đổi per item (GT-CALC-6): a leaf's own, a group's the sum of the leaves under it. */
function convertedByItem(nodes: GtItemNode[], leaves: Map<string, LeafProgress>): Map<string, number> {
  const out = new Map<string, number>()
  const visit = (node: GtItemNode): number => {
    const value = node.isLeaf
      ? (leaves.get(node.item.id)?.convertedM2 ?? 0)
      : node.children.reduce((sum, c) => sum + visit(c), 0)
    out.set(node.item.id, value)
    return value
  }
  nodes.forEach(visit)
  return out
}

/**
 * «Hạng mục» of Tổng quan (GT-VIEW-1, contract §6.9): the item tree with each
 * item's weight, a leaf's type, progress and m² quy đổi. Progress is the % only,
 * no bar (CR-7, PRG-01). Every group starts open; read-only for every role.
 */
export function OverviewTreeTable({ nodes, leaves }: {
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
}) {
  const phone = useFieldPhone()
  const rows = useMemo(() => rowsOf(nodes), [nodes])
  const progress = useMemo(() => treeProgress(nodes, leaves), [nodes, leaves])
  const converted = useMemo(() => convertedByItem(nodes, leaves), [nodes, leaves])
  const parents = useMemo(() => flattenTree(nodes).filter((n) => n.children.length > 0), [nodes])
  // Groups the reader has closed; every other group is open.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const columns: ColumnsType<Row> = [
    { title: 'STT', key: 'stt', fixed: phone ? 'left' : undefined, render: (_v, { node }) => node.stt },
    { title: 'Hạng mục', key: 'name', render: (_v, { node }) => node.item.name },
    { title: 'Tỉ trọng (%)', key: 'weight', align: 'center', render: (_v, { node }) => formatPercent(node.item.weight) },
    {
      title: 'Loại',
      key: 'mode',
      align: 'center',
      render: (_v, { node }) => (node.isLeaf && node.item.mode !== null ? (
        <CategoryBadge category="gtItemMode" value={ITEM_MODE_LABEL[node.item.mode] as CategoryValue<'gtItemMode'>} />
      ) : MISSING),
    },
    {
      title: 'Tiến độ (%)',
      key: 'progress',
      align: 'center',
      render: (_v, { node }) => formatPercent(progress.get(node.item.id) ?? 0),
    },
    {
      title: 'm² quy đổi',
      key: 'converted',
      align: 'center',
      render: (_v, { node }) => formatAreaM2(converted.get(node.item.id) ?? 0),
    },
  ]

  return (
    <div data-testid="gt-overview-tree">
      <SectionCard title="Hạng mục" bodyPadding={nodes.length === 0 ? undefined : 0}>
        {nodes.length === 0 ? <EmptyState title="Chưa có hạng mục nào" /> : (
          <Table<Row>
            dataSource={rows}
            columns={columns}
            pagination={false}
            scroll={{ x: 'max-content' }}
            expandable={{
              expandedRowKeys: parents.map((p) => p.item.id).filter((id) => !collapsed.has(id)),
              onExpand: (open, row) => setCollapsed((c) => {
                const next = new Set(c)
                if (open) next.delete(row.key)
                else next.add(row.key)
                return next
              }),
            }}
          />
        )}
      </SectionCard>
    </div>
  )
}
