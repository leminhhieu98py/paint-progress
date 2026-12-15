import { App, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { liveMembers } from '../../../domain/goithau/planZones'
import { flattenTree, itemLabel, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtDrawing, GtPlanZone, GtStep, GtZone } from '../../../domain/goithau/types'
import { zoneColorMap } from '../../../domain/lens'
import { deletePlanZone } from '../../../lib/goithauApi/plans'
import { MISSING, formatAreaM2 } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { GT_HREF } from '../gtSections'

interface Row {
  pz: GtPlanZone
  color: string
  item: string
  step: string
  drawing: string
  count: number
  areaM2: number
}

/**
 * «Zone kế hoạch» (GT-PLAN-3/5): the plan zones with their colour, item,
 * step, drawing, dates and live members (CR3-13), on the Kế hoạch tab and,
 * `compact` (no item, no drawing), beside the drawing in the editor. The
 * admin's row actions: open the drawing in its Kế hoạch mode (tab only),
 * edit (`onEdit`), raise its zones to the step (`onSetActual`) and delete
 * (`onDelete`, told after the delete landed). Everybody else reads.
 */
export function PlanZoneTable({
  planZones, zones, steps, drawings, nodes, admin, onEdit, onSetActual, onDelete, compact = false,
  title = 'Zone kế hoạch',
}: {
  planZones: GtPlanZone[]
  zones: GtZone[]
  steps: GtStep[]
  drawings: GtDrawing[]
  nodes: GtItemNode[]
  admin: boolean
  onEdit?: (pz: GtPlanZone) => void
  onSetActual?: (pz: GtPlanZone) => void
  /** After a plan zone was deleted: the caller reads the plan zones again. */
  onDelete?: (pz: GtPlanZone) => void
  compact?: boolean
  title?: string
}) {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const phone = useFieldPhone()
  const [deleting, setDeleting] = useState<GtPlanZone | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const rows = useMemo((): Row[] => {
    const flat = flattenTree(nodes)
    const order = new Map(flat.map((n, i) => [n.item.id, i]))
    const labelOf = new Map(flat.map((n) => [n.item.id, itemLabel(n)]))
    const stepOf = new Map(steps.map((s) => [s.id, s]))
    const drawingOf = new Map(drawings.map((d) => [d.id, d]))
    const areaOf = new Map(zones.map((z) => [z.id, z.areaM2]))
    // Coloured per drawing, as Tiến độ draws a drawing's plan zones: never a step colour of their items.
    const colors: Record<string, string> = {}
    for (const drawingId of new Set(planZones.map((pz) => pz.drawingId))) {
      const mine = planZones.filter((pz) => pz.drawingId === drawingId)
      const items = new Set(mine.map((pz) => pz.itemId))
      Object.assign(colors, zoneColorMap(mine, steps.filter((s) => items.has(s.itemId)).map((s) => s.color)))
    }
    return planZones
      .map((pz) => {
        const live = liveMembers(pz, zones)
        return {
          pz,
          color: colors[pz.id],
          item: labelOf.get(pz.itemId) ?? MISSING,
          step: stepOf.get(pz.stepId)?.name ?? MISSING,
          drawing: drawingOf.get(pz.drawingId)?.name ?? MISSING,
          count: live.length,
          areaM2: live.reduce((sum, id) => sum + (areaOf.get(id) ?? 0), 0),
        }
      })
      .sort((a, b) => (order.get(a.pz.itemId) ?? 0) - (order.get(b.pz.itemId) ?? 0)
        || (stepOf.get(a.pz.stepId)?.seq ?? 0) - (stepOf.get(b.pz.stepId)?.seq ?? 0)
        || a.pz.name.localeCompare(b.pz.name, 'vi'))
  }, [planZones, zones, steps, drawings, nodes])
  const pagination = useTablePagination(rows.length, title)

  const confirmDelete = async () => {
    if (deleting === null || deleteBusy) return
    const target = deleting
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deletePlanZone(target.id)
      message.success('Đã xoá zone kế hoạch')
      setDeleting(null)
      onDelete?.(target)
    } catch (e) {
      setDeleteError((e as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  const actions = admin && (!compact || onEdit !== undefined || onSetActual !== undefined || onDelete !== undefined)
  const columns: ColumnsType<Row> = [
    {
      title: 'Tên zone kế hoạch',
      key: 'name',
      fixed: phone ? 'left' : undefined,
      render: (_v, r) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
          <span
            aria-hidden
            data-testid="plan-zone-color"
            data-color={r.color}
            style={{ width: 12, height: 12, borderRadius: '50%', flex: 'none', background: r.color }}
          />
          {r.pz.name}
        </span>
      ),
    },
    ...(compact ? [] : [{ title: 'Hạng mục', key: 'item', render: (_v: unknown, r: Row) => r.item }]),
    { title: 'Bước', key: 'step', render: (_v, r) => r.step },
    ...(compact ? [] : [{ title: 'Bản vẽ', key: 'drawing', render: (_v: unknown, r: Row) => r.drawing }]),
    { title: 'Bắt đầu', key: 'start', align: 'center', render: (_v, r) => formatDay(r.pz.startDate) },
    { title: 'Kết thúc', key: 'end', align: 'center', render: (_v, r) => formatDay(r.pz.endDate) },
    { title: 'Số zone', key: 'count', align: 'center', render: (_v, r) => String(r.count) },
    { title: 'Diện tích (m²)', key: 'area', align: 'center', render: (_v, r) => formatAreaM2(r.areaM2) },
    ...(actions ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      render: (_v: unknown, r: Row) => (
        <span style={{ display: 'inline-flex', gap: space.sm }}>
          {!compact && (
            <IconAction
              verb="open"
              label="Mở bản vẽ"
              onClick={() => navigate(`${GT_HREF}/${r.pz.packageId}/cau-hinh/ban-ve/${r.pz.drawingId}?che-do=ke-hoach`)}
            />
          )}
          {onEdit && <IconAction verb="edit" label="Sửa zone kế hoạch" onClick={() => onEdit(r.pz)} />}
          {onSetActual && (
            <IconAction verb="setActual" label="Cập nhật cả zone kế hoạch lên lớp này" onClick={() => onSetActual(r.pz)} />
          )}
          {onDelete && (
            <IconAction
              verb="delete"
              label="Xoá zone kế hoạch"
              danger
              onClick={() => {
                setDeleteError(null)
                setDeleting(r.pz)
              }}
            />
          )}
        </span>
      ),
    }] : []),
  ]

  return (
    <SectionCard
      title={title}
      facts={[{ value: rows.length, label: 'zone kế hoạch' }]}
      bodyPadding={rows.length === 0 ? undefined : 0}
    >
      {rows.length === 0
        ? <EmptyState title="Chưa có zone kế hoạch" />
        : (
          <Table<Row>
            rowKey={(r) => r.pz.id}
            dataSource={rows}
            columns={columns}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
          />
        )}
      {admin && onDelete && (
        <ConsequenceModal
          open={deleting !== null}
          tone="danger"
          title={`Xoá zone kế hoạch «${deleting?.name ?? ''}»?`}
          consequences={['Tiến độ đã ghi của các zone không đổi', 'Không hoàn tác được']}
          okText="Xoá zone kế hoạch"
          confirmLoading={deleteBusy}
          error={deleteError}
          onOk={() => void confirmDelete()}
          onCancel={() => !deleteBusy && setDeleting(null)}
        />
      )}
    </SectionCard>
  )
}
