import { App, Button, Spin, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState, type CSSProperties } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { ACTIVE_LABEL, MATERIAL_GROUP_LABEL } from '../../../domain/goithau/format'
import type { GtMaterialImportContext } from '../../../domain/goithau/imports/materials'
import { computedPlans, materialPlans, type GtMaterialPlan } from '../../../domain/goithau/paint'
import { formatGtQty } from '../../../domain/goithau/stock'
import type { GtMaterial, GtMaterialsSlice } from '../../../domain/goithau/types'
import { deleteMaterial, reorderMaterials } from '../../../lib/goithauApi/materials'
import { MISSING } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { VtImportFlow } from '../../vattu/components/VtImportFlow'
import { moveRow, useRowDrag } from '../../vattu/config/ordering'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { gtMaterialImportSpec } from './materialImport'
import { MaterialModal } from './MaterialModal'

/** The package's materials and paint systems as Cấu hình reads them once for both cards (R3-LOAD). */
export interface GtMaterialsRead {
  data: GtMaterialsSlice | null
  error: string | null
  reload: () => Promise<void>
}

/** The one column fixed on a phone (MOB-01) stays under half the card; its full text is the tooltip. */
const PHONE_FIXED: CSSProperties = {
  display: 'inline-block', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle',
}

const qty = (n: number | null | undefined): string => (n === null || n === undefined ? MISSING : formatGtQty(n))

/** The admin's own figure of the split (AC-9): a computed material's override, any other material's plan. */
const typedPlan = (p: GtMaterialPlan | undefined): number | null =>
  p === undefined ? null : (p.computed ?? null) === null ? p.effective : (p.override ?? null)

/**
 * «Vật tư» of Cấu hình (GT-MAT-1, GT-MAT-5): the package's materials in
 * their order with code, unit, group, default thinner, plan and status.
 * Plan figures come from `materialPlans` only (AC-9): the admin reads the
 * figure the paint systems compute, the override typed over it and the
 * effective plan; every other role the effective plan («PMC dự kiến cấp»)
 * and nothing else. The admin adds, edits, deletes after a confirmation --
 * the server refuses a material with entries or in a paint system --, drags
 * a row to reorder (ORD-01) and imports an Excel list. A write that went
 * through reads the slice again and tells `onChanged` (the configuration log).
 */
export function MaterialsCard({ slice, onChanged }: { slice: GtMaterialsRead; onChanged?: () => void }) {
  const { message } = App.useApp()
  const phone = useFieldPhone()
  const { data, leaves } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const admin = can('materialsConfig')
  const split = can('seePlanSplit')
  const { data: read, error, reload } = slice
  const materials = read?.materials ?? null
  const [editing, setEditing] = useState<{ material: GtMaterial | null } | null>(null)
  const [deleting, setDeleting] = useState<GtMaterial | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [reordering, setReordering] = useState(false)
  // A drop shows its order at once; the next read replaces it.
  const [dropped, setDropped] = useState<{ base: GtMaterial[]; rows: GtMaterial[] } | null>(null)
  const rows = materials === null ? [] : dropped !== null && dropped.base === materials ? dropped.rows : materials

  const plans = useMemo(() => {
    if (read === null) return new Map<string, GtMaterialPlan>()
    const computed = computedPlans({
      systems: read.systems,
      materials: read.materials,
      leafArea: new Map([...leaves].map(([id, leaf]) => [id, leaf.areaM2])),
      packageNormPct: data.pkg.thinnerNormPct,
    })
    return materialPlans(read.materials, computed, split)
  }, [read, leaves, data.pkg.thinnerNormPct, split])
  const names = useMemo(() => new Map((materials ?? []).map((m) => [m.id, m.name])), [materials])
  const spec = useMemo(() => gtMaterialImportSpec(data.pkg.id), [data.pkg.id])
  const importCtx = useMemo<GtMaterialImportContext>(
    () => ({ isAdmin: true, projects: [], materials: materials ?? [] }),
    [materials],
  )

  const changed = () => {
    onChanged?.()
    void reload()
  }

  const drag = useRowDrag((from, to) => {
    // The helper only stops the drag start; a drop while it is off is ignored here.
    if (!admin || reordering || materials === null) return
    const next = moveRow(rows, from, to)
    setDropped({ base: materials, rows: next })
    setReordering(true)
    reorderMaterials(data.pkg.id, next.map((m) => m.id))
      .then(() => onChanged?.())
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
      await deleteMaterial(target.id)
      message.success(`Đã xoá vật tư ${target.name}`)
      changed()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setDeleteBusy(false)
      setDeleting(null)
    }
  }

  const planColumn = (title: string, key: keyof GtMaterialPlan) => ({
    title,
    key,
    align: 'center' as const,
    render: (_v: unknown, m: GtMaterial) => qty(plans.get(m.id)?.[key]),
  })

  const columns: ColumnsType<GtMaterial> = [
    ...(admin ? [drag.handleColumn] : []),
    { title: 'Mã VT', key: 'code', render: (_v, m) => m.code ?? MISSING },
    {
      title: 'Tên vật tư',
      key: 'name',
      fixed: phone ? 'left' : undefined,
      render: (_v, m) => (phone ? <span title={m.name} style={PHONE_FIXED}>{m.name}</span> : m.name),
    },
    { title: 'ĐVT', key: 'unit', render: (_v, m) => m.unit },
    {
      title: 'Nhóm',
      key: 'grp',
      align: 'center',
      render: (_v, m) => (
        <CategoryBadge category="gtMaterialGroup" value={MATERIAL_GROUP_LABEL[m.grp] as CategoryValue<'gtMaterialGroup'>} />
      ),
    },
    {
      title: 'Thinner đi kèm',
      key: 'thinner',
      render: (_v, m) => (m.thinnerId === null ? MISSING : names.get(m.thinnerId) ?? MISSING),
    },
    ...(split ? [planColumn('Tính theo định mức', 'computed'), planColumn('PMC chốt', 'override')] : []),
    planColumn('PMC dự kiến cấp', 'effective'),
    {
      title: 'Trạng thái',
      key: 'active',
      align: 'center',
      render: (_v, m) => <CategoryBadge category="gtActive" value={ACTIVE_LABEL(m.active) as CategoryValue<'gtActive'>} />,
    },
    ...(admin ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 110,
      render: (_v: unknown, m: GtMaterial) => (
        <span style={{ display: 'inline-flex', gap: space.sm }}>
          <IconAction verb="edit" label="Sửa vật tư" onClick={() => setEditing({ material: m })} />
          <IconAction verb="delete" label="Xoá vật tư" danger onClick={() => setDeleting(m)} />
        </span>
      ),
    }] : []),
  ]

  const body = error !== null
    ? <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
    : materials === null
      ? <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
      : rows.length === 0
        ? <EmptyState title="Chưa có vật tư nào" />
        : (
          <Table<GtMaterial>
            rowKey="id"
            dataSource={rows}
            columns={columns}
            pagination={false}
            scroll={{ x: 'max-content' }}
            onRow={admin ? drag.onRow : undefined}
          />
        )

  const editedPlan = editing?.material ? plans.get(editing.material.id) : undefined

  return (
    <SectionCard
      title="Vật tư"
      facts={[materials !== null && { value: materials.length, label: 'vật tư' }]}
      bodyPadding={rows.length === 0 ? undefined : 0}
      // Both need the list: the import matches by name against it, a new material's thinners come from it.
      extra={admin && materials !== null && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
          <VtImportFlow spec={spec} ctx={importCtx} primary={false} onDone={changed} />
          <Button type="primary" onClick={() => setEditing({ material: null })}>Thêm vật tư</Button>
        </span>
      )}
    >
      {body}

      {admin && editing !== null && (
        <MaterialModal
          open
          packageId={data.pkg.id}
          material={editing.material}
          materials={materials ?? []}
          plan={typedPlan(editedPlan)}
          computed={editedPlan?.computed ?? null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            changed()
          }}
        />
      )}
      {admin && (
        <ConsequenceModal
          open={deleting !== null}
          tone="danger"
          title={`Xoá vật tư «${deleting?.name ?? ''}»?`}
          consequences={['Không hoàn tác được']}
          okText="Xoá vật tư"
          confirmLoading={deleteBusy}
          onOk={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </SectionCard>
  )
}
