import { App, Button } from 'antd'
import { useMemo, useRef, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { treeProgress } from '../../../domain/goithau/progress'
import { flattenTree, itemFacts, siblingGroups, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtPackageData } from '../../../domain/goithau/types'
import { deleteItem, reorderItems } from '../../../lib/goithauApi/items'
import { formatPercent } from '../../../lib/format'
import { space } from '../../../theme'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { CopyConfigModal } from './CopyConfigModal'
import { ItemModal } from './ItemModal'
import { ItemTreeTable } from './ItemTreeTable'

/** Steps that progress references (a state, a % row or an event): the server keeps them. */
function referencedSteps(data: GtPackageData): Set<string> {
  const ids = new Set<string>()
  for (const s of data.states) if (s.stepId !== null) ids.add(s.stepId)
  for (const p of data.pcts) ids.add(p.stepId)
  for (const e of data.zoneEvents) {
    if (e.fromStepId !== null) ids.add(e.fromStepId)
    if (e.toStepId !== null) ids.add(e.toStepId)
  }
  for (const e of data.pctEvents) ids.add(e.stepId)
  return ids
}

/**
 * «Hạng mục» of Cấu hình (GT-CFG-2/3, GT-PKG-3): the item tree, with one
 * amber pill when a set of siblings does not weigh 100% (its InfoTip names
 * each set: «Cấp 1: 90,00%; 1.1: 95,00%»). The admin adds, edits, deletes
 * and reorders items here and, while the package has none, copies another
 * package's configuration. Everybody else reads the tree only.
 */
export function ItemsCard() {
  const { message } = App.useApp()
  const { data, nodes, leaves, reload } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const editable = can('config')
  const facts = useMemo(() => itemFacts(data), [data])
  const progress = useMemo(() => treeProgress(nodes, leaves), [nodes, leaves])
  const locked = useMemo(() => referencedSteps(data), [data])
  // undefined: no dialog; parent null + initial null: a new level-1 item.
  const [editing, setEditing] = useState<{ parent: GtItemNode | null; initial: GtItemNode | null } | undefined>()
  const [deleting, setDeleting] = useState<GtItemNode | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [copying, setCopying] = useState(false)
  const reordering = useRef(false)
  const [reorderBusy, setReorderBusy] = useState(false)

  const unbalanced = useMemo(() => {
    const stt = new Map(flattenTree(nodes).map((n) => [n.item.id, n.stt]))
    return siblingGroups(data.items)
      .filter((g) => !g.balanced)
      .map((g) => `${g.parentId === null ? 'Cấp 1' : stt.get(g.parentId)}: ${formatPercent(g.sum)}`)
  }, [data.items, nodes])

  const reorder = async (parentId: string | null, ids: string[]) => {
    if (reordering.current) return
    reordering.current = true
    setReorderBusy(true)
    try {
      await reorderItems(data.pkg.id, parentId, ids)
    } catch (e) {
      message.error((e as Error).message)
    }
    try {
      // Saved or refused, the order on screen is the server's after this.
      await reload()
    } finally {
      reordering.current = false
      setReorderBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (deleting === null || deleteBusy) return
    const target = deleting
    setDeleteBusy(true)
    try {
      await deleteItem(target.item.id)
      message.success(`Đã xoá hạng mục ${target.item.name}`)
      void reload()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setDeleteBusy(false)
      setDeleting(null)
    }
  }

  const empty = data.items.length === 0

  return (
    <SectionCard
      title="Hạng mục"
      facts={[unbalanced.length > 0 && { value: 'Tỉ trọng chưa đủ 100%', tone: 'warning', info: unbalanced.join('; ') }]}
      bodyPadding={empty ? undefined : 0}
      extra={editable && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
          {empty && (
            <IconAction verb="copyConfig" label="Sao chép cấu hình từ gói khác" onClick={() => setCopying(true)} />
          )}
          <Button type="primary" onClick={() => setEditing({ parent: null, initial: null })}>Thêm hạng mục</Button>
        </span>
      )}
    >
      {empty ? <EmptyState title="Chưa có hạng mục nào" /> : (
        <ItemTreeTable
          nodes={nodes}
          facts={facts}
          progress={progress}
          leaves={leaves}
          drawings={data.drawings}
          editable={editable}
          busy={reorderBusy}
          onAdd={(parent) => setEditing({ parent, initial: null })}
          onEdit={(node) => setEditing({ parent: null, initial: node })}
          onDelete={setDeleting}
          onReorder={(parentId, ids) => void reorder(parentId, ids)}
        />
      )}

      {editable && editing !== undefined && (
        <ItemModal
          open
          packageId={data.pkg.id}
          parent={editing.parent}
          initial={editing.initial}
          drawings={data.drawings}
          facts={facts}
          steps={data.steps}
          lockedStepIds={locked}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined)
            void reload()
          }}
        />
      )}
      {editable && copying && (
        <CopyConfigModal
          open
          target={data.pkg}
          onClose={() => setCopying(false)}
          onCopied={() => {
            setCopying(false)
            void reload()
          }}
        />
      )}
      {editable && (
        <ConsequenceModal
          open={deleting !== null}
          tone="danger"
          title={`Xoá hạng mục ${deleting?.stt ?? ''} ${deleting?.item.name ?? ''}?`}
          consequences={['Xoá cả hạng mục con và các bước', 'Zone của hạng mục trở thành chưa gán']}
          okText="Xoá hạng mục"
          confirmLoading={deleteBusy}
          onOk={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </SectionCard>
  )
}
