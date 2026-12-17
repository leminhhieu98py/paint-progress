import { App, Button, Spin, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useRef, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { roleColorOf } from '../../../domain/goithau/colors'
import { ACTIVE_LABEL, ROLE_KIND_LABEL } from '../../../domain/goithau/format'
import type { GtRole } from '../../../domain/goithau/types'
import { deleteRole, listRoles, reorderRoles } from '../../../lib/goithauApi/roles'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { moveRow, useRowDrag } from '../../vattu/config/ordering'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'
import { useGtCan } from '../useGtCan'
import { RoleModal } from './RoleModal'

/** The server keeps at least one role per package (gt_delete_role); the last one offers no delete. */
const LAST_ROLE = 'Gói phải còn ít nhất một vai trò'

/**
 * «Vai trò nhân lực» of Cấu hình (GT-MP-1, R8-MP-4): the package's manpower
 * roles in their order, with colour, kind and status. The admin adds, edits
 * (rename, kind, deactivate, colour), deletes after a confirmation -- the
 * server refuses a role with headcounts and says so -- and drags a row to
 * reorder (saved on drop with the whole set, ORD-01). Everybody else reads
 * the list only. The roles are this card's own read (R3-LOAD), never the
 * package's core read.
 */
export function RolesCard() {
  const { message } = App.useApp()
  const phone = useFieldPhone()
  const { data } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const admin = can('config')
  const { data: roles, error, reload } = useGtSlice(listRoles)
  // A new package read may follow a write of the roles (a copied configuration): read them again.
  const seenSteps = useRef(data.steps)
  useEffect(() => {
    if (seenSteps.current === data.steps) return
    seenSteps.current = data.steps
    void reload()
  }, [data.steps, reload])
  const [editing, setEditing] = useState<{ role: GtRole | null } | null>(null)
  const [deleting, setDeleting] = useState<GtRole | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [reordering, setReordering] = useState(false)
  // A drop shows its order at once; the next read replaces it.
  const [dropped, setDropped] = useState<{ base: GtRole[]; rows: GtRole[] } | null>(null)
  const rows = roles === null ? [] : dropped !== null && dropped.base === roles ? dropped.rows : roles

  const drag = useRowDrag((from, to) => {
    // The helper only stops the drag start; a drop while it is off is ignored here.
    if (!admin || reordering || roles === null) return
    const next = moveRow(rows, from, to)
    setDropped({ base: roles, rows: next })
    setReordering(true)
    reorderRoles(data.pkg.id, next.map((r) => r.id))
      .catch((e: unknown) => {
        message.error((e as Error).message)
      })
      .finally(() => {
        // The stored order either way: the new one, or the one the refusal kept.
        void reload().finally(() => {
          setDropped(null)
          setReordering(false)
        })
      })
  }, admin && !reordering)

  const confirmDelete = async () => {
    if (deleting === null || deleteBusy) return
    const target = deleting
    setDeleteBusy(true)
    try {
      await deleteRole(target.id)
      message.success(`Đã xoá vai trò ${target.name}`)
      void reload()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setDeleteBusy(false)
      setDeleting(null)
    }
  }

  const columns: ColumnsType<GtRole> = [
    ...(admin ? [drag.handleColumn] : []),
    { title: 'Vai trò', key: 'name', fixed: phone ? 'left' : undefined, render: (_v, r) => r.name },
    {
      title: 'Màu',
      key: 'color',
      align: 'center',
      // A plain filled circle (CLR-01), the colour the manpower chart paints the role in.
      render: (_v, r) => (
        <span
          role="img"
          aria-label={`Màu của ${r.name}`}
          style={{ display: 'inline-block', width: 12, height: 12, borderRadius: '50%', background: roleColorOf(r) }}
        />
      ),
    },
    {
      title: 'Loại',
      key: 'kind',
      align: 'center',
      render: (_v, r) => (
        <CategoryBadge category="gtRoleKind" value={ROLE_KIND_LABEL[r.kind] as CategoryValue<'gtRoleKind'>} />
      ),
    },
    {
      title: 'Trạng thái',
      key: 'active',
      align: 'center',
      render: (_v, r) => <CategoryBadge category="gtActive" value={ACTIVE_LABEL(r.active) as CategoryValue<'gtActive'>} />,
    },
    ...(admin ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 110,
      render: (_v: unknown, r: GtRole) => (
        <span style={{ display: 'inline-flex', gap: space.sm }}>
          <IconAction verb="edit" label="Sửa vai trò" onClick={() => setEditing({ role: r })} />
          <IconAction
            verb="delete"
            label="Xoá vai trò"
            danger
            disabled={rows.length <= 1}
            tooltip={rows.length <= 1 ? LAST_ROLE : undefined}
            onClick={() => setDeleting(r)}
          />
        </span>
      ),
    }] : []),
  ]

  const body = error !== null
    ? <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
    : roles === null
      ? <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
      : rows.length === 0
        ? <EmptyState title="Chưa có vai trò nào" />
        : (
          <Table<GtRole>
            rowKey="id"
            dataSource={rows}
            columns={columns}
            pagination={false}
            scroll={{ x: 'max-content' }}
            onRow={admin ? drag.onRow : undefined}
          />
        )

  return (
    <SectionCard
      title="Vai trò nhân lực"
      facts={[roles !== null && { value: roles.length, label: 'vai trò' }]}
      bodyPadding={rows.length === 0 ? undefined : 0}
      // Only once the roles are read: a new role's default colour follows their highest seq.
      extra={admin && roles !== null && <Button type="primary" onClick={() => setEditing({ role: null })}>Thêm vai trò</Button>}
    >
      {body}

      {admin && editing !== null && (
        <RoleModal
          open
          packageId={data.pkg.id}
          role={editing.role}
          nextSeq={Math.max(0, ...(roles ?? []).map((r) => r.seq)) + 1}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void reload()
          }}
        />
      )}
      {admin && (
        <ConsequenceModal
          open={deleting !== null}
          tone="danger"
          title={`Xoá vai trò «${deleting?.name ?? ''}»?`}
          consequences={['Không hoàn tác được']}
          okText="Xoá vai trò"
          confirmLoading={deleteBusy}
          onOk={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </SectionCard>
  )
}
