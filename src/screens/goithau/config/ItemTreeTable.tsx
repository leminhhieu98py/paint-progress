import { HolderOutlined } from '@ant-design/icons'
import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useRef, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { IconAction } from '../../../components/IconAction'
import { ITEM_MODE_LABEL } from '../../../domain/goithau/format'
import type { LeafProgress } from '../../../domain/goithau/progress'
import { canAddChild, flattenTree, type GtItemFacts, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtDrawing } from '../../../domain/goithau/types'
import { MISSING, formatAreaM2, formatPercent } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'
import { palette, visuallyHidden } from '../../../theme'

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

/**
 * The item tree of a package (GT-CFG-2, contract §6.5): STT, name, weight,
 * and for a leaf its mode, drawing, area and zone count; progress for every
 * item. Every group starts open. With `editable` (the admin): a drag handle
 * -- an item moves among its siblings only (CR-11), saved on drop -- and per
 * row «Thêm hạng mục con» where the server allows a child, «Sửa hạng mục»
 * and «Xoá hạng mục». No pagination: the tree is reorderable.
 */
export function ItemTreeTable({
  nodes, facts, progress, leaves, drawings, editable, busy = false, readingId = null, onAdd, onEdit, onDelete, onReorder,
}: {
  nodes: GtItemNode[]
  facts: Map<string, GtItemFacts>
  /** Progress 0..1 per item id (treeProgress). */
  progress: Map<string, number>
  /** Each leaf's progress figures, for its area. */
  leaves: Map<string, LeafProgress>
  drawings: GtDrawing[]
  editable: boolean
  /** A new order is being saved: nothing can be dragged until it is (as DecksScreen). */
  busy?: boolean
  /** The item whose delete impact is being read: its bin shows it, the others wait. */
  readingId?: string | null
  onAdd: (parent: GtItemNode | null) => void
  onEdit: (node: GtItemNode) => void
  onDelete: (node: GtItemNode) => void
  onReorder: (parentId: string | null, ids: string[]) => void
}) {
  const phone = useFieldPhone()
  const rows = useMemo(() => rowsOf(nodes), [nodes])
  const parents = useMemo(() => flattenTree(nodes).filter((n) => n.children.length > 0), [nodes])
  // Groups the reader has closed; every other group is open, a new one included.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const dragging = useRef<GtItemNode | null>(null)
  const drawingName = useMemo(() => new Map(drawings.map((d) => [d.id, d.name])), [drawings])

  /** The dragged item put where `target` is, when both share a parent. */
  const drop = (target: GtItemNode) => {
    const moved = dragging.current
    dragging.current = null
    if (!editable || busy || moved === null || moved.item.id === target.item.id) return
    if (moved.item.parentId !== target.item.parentId) return
    const siblings = (moved.item.parentId === null
      ? nodes
      : parents.find((p) => p.item.id === moved.item.parentId)?.children ?? []).map((n) => n.item.id)
    const from = siblings.indexOf(moved.item.id)
    const to = siblings.indexOf(target.item.id)
    if (from < 0 || to < 0) return
    const ids = [...siblings]
    ids.splice(from, 1)
    ids.splice(to, 0, moved.item.id)
    onReorder(moved.item.parentId, ids)
  }

  const leafOnly = (node: GtItemNode, value: () => string) => (node.isLeaf ? value() : MISSING)

  const columns: ColumnsType<Row> = [
    ...(editable ? [{
      title: <span style={visuallyHidden}>Kéo để sắp xếp</span>,
      key: 'handle',
      align: 'center' as const,
      width: 34,
      render: () => <HolderOutlined style={{ color: palette.iconMuted, cursor: busy ? 'not-allowed' : 'grab' }} />,
    }] : []),
    {
      title: 'STT',
      key: 'stt',
      fixed: phone ? 'left' : undefined,
      render: (_v, { node }) => node.stt,
    },
    { title: 'Tên hạng mục', key: 'name', render: (_v, { node }) => node.item.name },
    { title: 'Tỉ trọng (%)', key: 'weight', align: 'center', render: (_v, { node }) => formatPercent(node.item.weight) },
    {
      title: 'Loại',
      key: 'mode',
      align: 'center',
      render: (_v, { node }) => (node.isLeaf && node.item.mode !== null ? (
        <CategoryBadge
          category="gtItemMode"
          value={ITEM_MODE_LABEL[node.item.mode] as CategoryValue<'gtItemMode'>}
        />
      ) : MISSING),
    },
    {
      title: 'Bản vẽ',
      key: 'drawing',
      render: (_v, { node }) => leafOnly(node, () => drawingName.get(node.item.drawingId ?? '') ?? MISSING),
    },
    {
      title: 'Diện tích (m²)',
      key: 'area',
      align: 'center',
      render: (_v, { node }) => leafOnly(node, () => {
        const area = leaves.get(node.item.id)?.areaM2
        return area === undefined ? MISSING : formatAreaM2(area)
      }),
    },
    {
      title: 'Số zone',
      key: 'zones',
      align: 'center',
      render: (_v, { node }) => leafOnly(node, () => String(facts.get(node.item.id)?.zoneCount ?? 0)),
    },
    {
      title: 'Tiến độ (%)',
      key: 'progress',
      align: 'center',
      // % only, no bar (PRG-01, CR-7).
      render: (_v, { node }) => {
        const value = progress.get(node.item.id)
        return value === undefined ? MISSING : formatPercent(value)
      },
    },
    ...(editable ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 150,
      render: (_v: unknown, { node }: Row) => (
        <span style={{ display: 'inline-flex', gap: 8 }}>
          {!node.isLeaf && canAddChild(node.item, facts) && (
            <IconAction verb="addChild" label="Thêm hạng mục con" onClick={() => onAdd(node)} />
          )}
          <IconAction verb="edit" label="Sửa hạng mục" onClick={() => onEdit(node)} />
          <IconAction
            verb="delete"
            label="Xoá hạng mục"
            danger
            loading={readingId === node.item.id}
            disabled={readingId !== null && readingId !== node.item.id}
            onClick={() => onDelete(node)}
          />
        </span>
      ),
    }] : []),
  ]

  return (
    <Table<Row>
      dataSource={rows}
      columns={columns}
      pagination={false}
      scroll={{ x: 'max-content' }}
      expandable={{
        // The tree's indent and toggle sit in STT, not in the drag handle's column.
        expandIconColumnIndex: editable ? 1 : 0,
        expandedRowKeys: parents.map((p) => p.item.id).filter((id) => !collapsed.has(id)),
        onExpand: (open, row) => setCollapsed((c) => {
          const next = new Set(c)
          if (open) next.delete(row.key)
          else next.add(row.key)
          return next
        }),
      }}
      onRow={({ node }) => ({
        draggable: editable && !busy,
        onDragStart: () => { dragging.current = editable && !busy ? node : null },
        // Without preventDefault the browser refuses the drop.
        onDragOver: (e: { preventDefault: () => void }) => e.preventDefault(),
        onDrop: () => drop(node),
      })}
    />
  )
}
