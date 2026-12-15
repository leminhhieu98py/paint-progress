import { App, Spin, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState, type CSSProperties } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { effectiveThinnerId, requiredPaintL } from '../../../domain/goithau/paint'
import { formatGtQty } from '../../../domain/goithau/stock'
import { itemLabel, leafNodes, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtPaintSystem, GtStep } from '../../../domain/goithau/types'
import { deletePaintSystem } from '../../../lib/goithauApi/materials'
import { MISSING } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import type { GtMaterialsRead } from './MaterialsCard'
import { PaintSystemModal } from './PaintSystemModal'

/** The one column fixed on a phone (MOB-01) stays under half the card; its full text is the tooltip. */
const PHONE_FIXED: CSSProperties = {
  display: 'inline-block', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle',
}

interface Row {
  node: GtItemNode
  step: GtStep
  system: GtPaintSystem | null
}

/**
 * «Hệ sơn» of Cấu hình (GT-PS-1): one row per leaf × step, in tree and step
 * order, with its paint system -- paint, thinner (its own or the paint's),
 * NDFT, VS, LF, coefficient, thinner norm (its own or the package's) -- and
 * the paint the leaf's current area needs (GT-CALC-P1). A step without a
 * system shows "-": it has no paint check. The admin declares, edits and,
 * after a confirmation, deletes a system; the server refuses a paint or a
 * delete that issues already use. Everybody else reads.
 */
export function PaintSystemsCard({ slice, onChanged }: { slice: GtMaterialsRead; onChanged?: () => void }) {
  const { message } = App.useApp()
  const phone = useFieldPhone()
  const { data, nodes, leaves } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const admin = can('materialsConfig')
  const { data: read, error, reload } = slice
  const [editing, setEditing] = useState<Row | null>(null)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const rows = useMemo<Row[]>(() => {
    const byStep = new Map((read?.systems ?? []).map((s) => [s.stepId, s]))
    return leafNodes(nodes).flatMap((node) => data.steps
      .filter((s) => s.itemId === node.item.id)
      .sort((a, b) => a.seq - b.seq)
      .map((step) => ({ node, step, system: byStep.get(step.id) ?? null })))
  }, [nodes, data.steps, read])
  const materials = useMemo(() => new Map((read?.materials ?? []).map((m) => [m.id, m])), [read])
  const pagination = useTablePagination(rows.length, data.pkg.id)
  const normText = `Theo gói (${formatGtQty(data.pkg.thinnerNormPct)})`

  const confirmDelete = async () => {
    if (deleting === null || deleteBusy) return
    const target = deleting
    setDeleteBusy(true)
    try {
      await deletePaintSystem(target.step.id)
      message.success('Đã xoá hệ sơn')
      onChanged?.()
      void reload()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setDeleteBusy(false)
      setDeleting(null)
    }
  }

  /** A figure of the system, "-" without one. */
  const figure = (title: string, key: string, value: (s: GtPaintSystem) => string) => ({
    title,
    key,
    align: 'center' as const,
    render: (_v: unknown, r: Row) => (r.system === null ? MISSING : value(r.system)),
  })

  const columns: ColumnsType<Row> = [
    {
      title: 'Hạng mục',
      key: 'item',
      fixed: phone ? 'left' : undefined,
      render: (_v, r) => (phone ? <span title={itemLabel(r.node)} style={PHONE_FIXED}>{itemLabel(r.node)}</span> : itemLabel(r.node)),
    },
    { title: 'Bước', key: 'step', render: (_v, r) => r.step.name },
    {
      title: 'Sơn',
      key: 'paint',
      render: (_v, r) => (r.system === null ? MISSING : materials.get(r.system.paintId)?.name ?? MISSING),
    },
    {
      title: 'Thinner',
      key: 'thinner',
      render: (_v, r) => {
        const id = r.system === null ? null : effectiveThinnerId(r.system, materials)
        return id === null ? MISSING : materials.get(id)?.name ?? MISSING
      },
    },
    figure('NDFT (µm)', 'ndft', (s) => formatGtQty(s.ndftUm)),
    figure('VS (%)', 'vs', (s) => formatGtQty(s.vsPct)),
    figure('LF (%)', 'lf', (s) => formatGtQty(s.lfPct)),
    figure('Hệ số (%)', 'coef', (s) => formatGtQty(s.coefPct)),
    figure('Định mức thinner (%)', 'norm', (s) => (s.thinnerNormPct === null ? normText : formatGtQty(s.thinnerNormPct))),
    figure('Lượng cần (L)', 'required', (s) => formatGtQty(
      requiredPaintL(leaves.get(s.itemId)?.areaM2 ?? 0, s.coefPct, s.ndftUm, s.vsPct, s.lfPct),
    )),
    ...(admin ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 110,
      render: (_v: unknown, r: Row) => (
        <span style={{ display: 'inline-flex', gap: space.sm }}>
          <IconAction verb="edit" label={r.system === null ? 'Khai báo hệ sơn' : 'Sửa hệ sơn'} onClick={() => setEditing(r)} />
          {r.system !== null && <IconAction verb="delete" label="Xoá hệ sơn" danger onClick={() => setDeleting(r)} />}
        </span>
      ),
    }] : []),
  ]

  const body = error !== null
    ? <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
    : read === null
      ? <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
      : rows.length === 0
        ? <EmptyState title="Gói chưa có bước nào" />
        : (
          <Table<Row>
            rowKey={(r) => r.step.id}
            dataSource={rows}
            columns={columns}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
          />
        )

  return (
    <SectionCard
      title="Hệ sơn"
      facts={[read !== null && { value: rows.filter((r) => r.system !== null).length, label: 'lớp có hệ sơn' }]}
      bodyPadding={rows.length === 0 || read === null ? undefined : 0}
    >
      {body}

      {admin && editing !== null && read !== null && (
        <PaintSystemModal
          open
          node={editing.node}
          step={editing.step}
          system={editing.system}
          materials={read.materials}
          packageNormPct={data.pkg.thinnerNormPct}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            onChanged?.()
            void reload()
          }}
        />
      )}
      {admin && (
        <ConsequenceModal
          open={deleting !== null}
          tone="danger"
          title={`Xoá hệ sơn của ${deleting?.step.name ?? ''}?`}
          consequences={['Không hoàn tác được']}
          okText="Xoá hệ sơn"
          confirmLoading={deleteBusy}
          onOk={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </SectionCard>
  )
}
