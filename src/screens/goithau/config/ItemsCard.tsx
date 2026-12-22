import { App, Button } from 'antd'
import { useMemo, useRef, useState } from 'react'
import { ConsequenceModal, type ConsequenceItem } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { GT_MSG } from '../../../domain/goithau/messages'
import { treeProgress } from '../../../domain/goithau/progress'
import { flattenTree, itemFacts, siblingGroups, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtPackageData } from '../../../domain/goithau/types'
import { deleteItem, itemDeleteImpact, reorderItems, type ItemDeleteImpact } from '../../../lib/goithauApi/items'
import { formatHours, formatPercent } from '../../../lib/format'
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

/** Progress, manpower or issues: the delete needs the exact name (R9B-DEL). */
const hasData = (i: ItemDeleteImpact): boolean =>
  i.zonesWithProgress > 0 || i.progressEvents > 0 || i.manpowerRows > 0 || i.overtimeRows > 0 || i.issues > 0

/** The server's refusals of a delete that would take data without the right name. */
const DATA_REFUSALS: string[] = [GT_MSG.itemHasProgress, GT_MSG.itemHasManpower, GT_MSG.itemHasIssues]

/** One line per kind of data that goes with the item, none at zero. */
function lossesOf(i: ItemDeleteImpact): ConsequenceItem[] {
  const lines: [string, number, string?][] = [
    ['Hạng mục', i.items],
    ['Zone có tiến độ', i.zonesWithProgress],
    ['Lần cập nhật tiến độ', i.progressEvents],
    ['Dòng nhân lực', i.manpowerRows],
    ['Giờ công', i.manpowerHours, formatHours(i.manpowerHours)],
    ['Dòng tăng ca', i.overtimeRows],
    ['Dòng phiếu xuất vật tư', i.issues],
  ]
  return lines.filter(([, n]) => n > 0).map(([label, n, text]) => ({ label, meta: text ?? String(n) }))
}

/**
 * «Hạng mục» of Cấu hình (GT-CFG-2/3, GT-PKG-3): the item tree, with one
 * amber pill when a set of siblings does not weigh 100% (its InfoTip names
 * each set: «Cấp 1: 90,00%; 1.1: 95,00%»). The admin adds, edits, deletes
 * and reorders items here and, while the package has none, copies another
 * package's configuration. Everybody else reads the tree only. Deleting an
 * item that has data lists it and asks for the item's name (R9B-DEL).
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
  // By id: the dialog names the item as the last read has it.
  const [deleting, setDeleting] = useState<{ id: string; impact: ItemDeleteImpact } | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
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

  const target = deleting === null ? undefined : flattenTree(nodes).find((n) => n.item.id === deleting.id)
  const withData = deleting !== null && hasData(deleting.impact)

  const askDelete = async (node: GtItemNode) => {
    setDeleteError(null)
    try {
      setDeleting({ id: node.item.id, impact: await itemDeleteImpact(node.item.id) })
    } catch (e) {
      message.error((e as Error).message)
    }
  }

  /**
   * A refused delete. The item may have got data or another name since the
   * dialog opened, so both are read again and the dialog shows what is there
   * now; without that read it keeps the server's own words, to retry.
   */
  const deleteRefused = async (id: string, reason: string) => {
    if (reason === GT_MSG.itemNotFound) {
      message.error(reason)
      setDeleting(null)
      void reload()
      return
    }
    try {
      const impact = await itemDeleteImpact(id)
      await reload()
      setDeleting({ id, impact })
      setDeleteError(DATA_REFUSALS.includes(reason) ? GT_MSG.itemDataChanged : reason)
    } catch {
      setDeleteError(reason)
    }
  }

  const confirmDelete = async () => {
    if (target === undefined || deleteBusy) return
    const { id, name } = target.item
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      // The dialog armed only on the exact name, so the name on screen is what was typed.
      await (withData ? deleteItem(id, name) : deleteItem(id))
      message.success(`Đã xoá hạng mục ${name}`)
      setDeleting(null)
      void reload()
    } catch (e) {
      await deleteRefused(id, (e as Error).message)
    } finally {
      setDeleteBusy(false)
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
          onDelete={(node) => void askDelete(node)}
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
          open={target !== undefined}
          tone="danger"
          tag={withData ? 'Thao tác phá huỷ' : undefined}
          title={`Xoá hạng mục ${target?.stt ?? ''} ${target?.item.name ?? ''}${withData ? '' : '?'}`}
          description={withData ? 'Mất vĩnh viễn theo hạng mục:' : undefined}
          items={withData ? lossesOf(deleting.impact) : undefined}
          consequences={[
            ...(withData ? ['Không khôi phục được'] : []),
            'Xoá cả hạng mục con và các bước',
            'Zone của hạng mục trở thành chưa gán',
            ...(withData && deleting.impact.issues > 0 ? ['Tồn kho của gói tăng lại theo số vật tư đã xuất'] : []),
          ]}
          okText="Xoá hạng mục"
          confirmText={withData ? target?.item.name : undefined}
          placeholder="Gõ đúng tên hạng mục để xác nhận"
          confirmLoading={deleteBusy}
          error={deleteError}
          onOk={() => void confirmDelete()}
          onCancel={() => !deleteBusy && setDeleting(null)}
        />
      )}
    </SectionCard>
  )
}
