import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { InfoTip } from '../../../components/InfoTip'
import { SectionCard } from '../../../components/SectionCard'
import { useTypeScale } from '../../../components/typeScale'
import { itemProductivity } from '../../../domain/goithau/productivity'
import { flattenTree, type GtItemNode } from '../../../domain/goithau/tree'
import { MISSING, formatAreaM2, formatHours, formatMhrPerM2 } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'
import type { GtLeafFigures } from './productivityFigures'

export const TREE_CARD_TITLE = 'Năng suất theo hạng mục'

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

type Sums = { totalHours: number; convertedM2: number; ratio: number | null }

const ratioText = (ratio: number | null) => (ratio === null ? MISSING : formatMhrPerM2(ratio))

/** Each item's sum of a per-leaf figure over all its leaves (a leaf absent reads 0), and the package's. */
function sumOverLeaves(nodes: GtItemNode[], own: Map<string, number>): { byItem: Map<string, number>; total: number } {
  const out = new Map<string, number>()
  const visit = (node: GtItemNode): number => {
    const value = node.isLeaf ? (own.get(node.item.id) ?? 0) : node.children.reduce((sum, c) => sum + visit(c), 0)
    out.set(node.item.id, value)
    return value
  }
  const total = nodes.reduce((sum, n) => sum + visit(n), 0)
  return { byItem: out, total }
}

/**
 * «Năng suất theo hạng mục» (GT-PROD-1, GT-CALC-13): each item's direct hours,
 * m² tương ứng and giờ/m² to today, the package last. A leaf its own figures; a
 * group and the package: m² over ALL their leaves, as Tổng quan (AM3-16), but
 * hours and giờ/m² over their leaves with hours only (AM3-1). «Giờ hao phí»
 * (R8-WASTE-3): each leaf's live waste to today (`waste`, by leaf), a group
 * and the package the sum of their leaves; giờ/m² leaves it out. Every group
 * starts open; no pager (a tree).
 */
export function ProductivityTreeTable({ nodes, figures, waste }: {
  nodes: GtItemNode[]
  figures: GtLeafFigures[]
  /** Live waste hours to today by leaf id (`wasteByLeaf`); a leaf absent has none. */
  waste: Map<string, number>
}) {
  const phone = useFieldPhone()
  const type = useTypeScale()
  const rows = useMemo(() => rowsOf(nodes), [nodes])
  const sums = useMemo(
    () => itemProductivity(nodes, new Map(figures.map((f) => [f.node.item.id, f]))),
    [nodes, figures],
  )
  const allM2 = useMemo(() => sumOverLeaves(nodes, new Map(figures.map((f) => [f.node.item.id, f.convertedM2]))), [nodes, figures])
  const allWaste = useMemo(() => sumOverLeaves(nodes, waste), [nodes, waste])
  const parents = useMemo(() => flattenTree(nodes).filter((n) => n.children.length > 0), [nodes])
  // Groups the reader has closed; every other group is open.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const of = (node: GtItemNode): Sums => sums.byItem.get(node.item.id) ?? { totalHours: 0, convertedM2: 0, ratio: null }
  const columns: ColumnsType<Row> = [
    { title: 'STT', key: 'stt', fixed: phone ? 'left' : undefined, render: (_v, { node }) => node.stt },
    { title: 'Hạng mục', key: 'name', render: (_v, { node }) => node.item.name },
    {
      title: 'Giờ công trực tiếp', key: 'hours', align: 'center',
      render: (_v, { node }) => formatHours(of(node).totalHours),
    },
    {
      title: 'm² tương ứng', key: 'converted', align: 'center',
      render: (_v, { node }) => formatAreaM2(allM2.byItem.get(node.item.id) ?? 0),
    },
    {
      title: <>Giờ/m²<InfoTip text="Chỉ tính các hạng mục đã nhập giờ công trực tiếp" /></>,
      key: 'ratio',
      align: 'center',
      render: (_v, { node }) => ratioText(of(node).ratio),
    },
    {
      title: 'Giờ hao phí', key: 'waste', align: 'center',
      render: (_v, { node }) => formatHours(allWaste.byItem.get(node.item.id) ?? 0),
    },
  ]
  const strong = (text: string) => <span style={type.bodyStrong}>{text}</span>

  return (
    <SectionCard title={TREE_CARD_TITLE} bodyPadding={nodes.length === 0 ? undefined : 0}>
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
          summary={() => (
            <Table.Summary.Row data-testid="productivity-total">
              <Table.Summary.Cell index={0} />
              <Table.Summary.Cell index={1}>{strong('Cả gói')}</Table.Summary.Cell>
              <Table.Summary.Cell index={2} align="center">{strong(formatHours(sums.package.totalHours))}</Table.Summary.Cell>
              <Table.Summary.Cell index={3} align="center">{strong(formatAreaM2(allM2.total))}</Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="center">{strong(ratioText(sums.package.ratio))}</Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="center">{strong(formatHours(allWaste.total))}</Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
      )}
    </SectionCard>
  )
}
