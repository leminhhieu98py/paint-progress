import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { InfoTip } from '../../../components/InfoTip'
import { SectionCard } from '../../../components/SectionCard'
import { convertedByItem } from '../../../domain/goithau/convertedArea'
import { itemProductivity } from '../../../domain/goithau/productivity'
import { treeProgress, type LeafProgress } from '../../../domain/goithau/progress'
import { flattenTree, type GtItemNode } from '../../../domain/goithau/tree'
import { MISSING, formatAreaM2, formatMhrPerM2, formatPercent } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'
import type { GtLeafFigures } from '../productivity/productivityFigures'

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

/** One line per row (R8-OV-3): the table scrolls inside its card instead of wrapping. */
const NOWRAP = () => ({ style: { whiteSpace: 'nowrap' as const } })

/**
 * «Hạng mục» of Tổng quan (GT-VIEW-1, R8-OV-1): the item tree with each item's
 * weight, progress, m² tương ứng and giờ/m² as Năng suất reads it
 * (`itemProductivity` over `figures`; "-" without hours, or while the hours
 * are not read). Progress is the % only, no bar (CR-7, PRG-01). Every row on
 * one line, scrolling inside the card (R8-OV-3). Every group starts open;
 * read-only for every role.
 */
export function OverviewTreeTable({ nodes, leaves, figures }: {
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
  /** Each leaf's direct hours and m² to today (Năng suất's figures); null until read. */
  figures: GtLeafFigures[] | null
}) {
  const phone = useFieldPhone()
  const rows = useMemo(() => rowsOf(nodes), [nodes])
  const progress = useMemo(() => treeProgress(nodes, leaves), [nodes, leaves])
  const converted = useMemo(() => convertedByItem(nodes, leaves), [nodes, leaves])
  const ratios = useMemo(
    () => (figures === null ? null : itemProductivity(nodes, new Map(figures.map((f) => [f.node.item.id, f]))).byItem),
    [nodes, figures],
  )
  const parents = useMemo(() => flattenTree(nodes).filter((n) => n.children.length > 0), [nodes])
  // Groups the reader has closed; every other group is open.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const ratioText = (id: string) => {
    const ratio = ratios?.get(id)?.ratio ?? null
    return ratio === null ? MISSING : formatMhrPerM2(ratio)
  }

  const columns: ColumnsType<Row> = ([
    { title: 'STT', key: 'stt', fixed: phone ? 'left' : undefined, render: (_v, { node }) => node.stt },
    { title: 'Hạng mục', key: 'name', render: (_v, { node }) => node.item.name },
    { title: 'Tỉ trọng (%)', key: 'weight', align: 'center', render: (_v, { node }) => formatPercent(node.item.weight) },
    {
      title: 'Tiến độ (%)',
      key: 'progress',
      align: 'center',
      render: (_v, { node }) => formatPercent(progress.get(node.item.id) ?? 0),
    },
    {
      title: 'm² tương ứng',
      key: 'converted',
      align: 'center',
      render: (_v, { node }) => formatAreaM2(converted.get(node.item.id) ?? 0),
    },
    {
      title: <span>Năng suất (giờ/m²)<InfoTip text="Chỉ tính các hạng mục đã nhập giờ công trực tiếp" /></span>,
      key: 'ratio',
      align: 'center',
      render: (_v, { node }) => ratioText(node.item.id),
    },
  ] satisfies ColumnsType<Row>).map((c) => ({ ...c, onHeaderCell: NOWRAP, onCell: NOWRAP }))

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
