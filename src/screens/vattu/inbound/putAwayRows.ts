import { MISSING } from '../../../domain/vattu/format'
import type { DayKey, Location, Material, PendingPutAway, Request, VtProject, Warehouse } from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'

/** One "Chờ nhập kho" card (STK-1): the delivery and what names it. */
export interface PendingRow {
  pending: PendingPutAway
  material: Material | undefined
  requestNumber: string | null
  /** "Name (CODE)". */
  project: string | null
  warehouse: string | null
}

/** "Kho / Vị trí" of a movement or stock row. */
export function placeLabel(
  warehouseId: string | null,
  locationId: string | null,
  m: { warehouses: Warehouse[]; locations: Location[] },
): string {
  const warehouse = m.warehouses.find((w) => w.id === warehouseId)?.name ?? MISSING
  const location = locationId === null ? null : m.locations.find((l) => l.id === locationId)?.name ?? null
  return location === null ? warehouse : `${warehouse} / ${location}`
}

export const projectName = (p: VtProject | undefined) => (p === undefined ? null : `${p.name} (${p.code})`)

/** The deliveries waiting to be put away, oldest delivery first, then by code. */
export function buildPendingRows(
  pending: readonly PendingPutAway[],
  m: { materials: Material[]; requests: Request[]; projects: VtProject[]; warehouses: Warehouse[] },
): PendingRow[] {
  const materials = new Map(m.materials.map((x) => [x.id, x]))
  const requests = new Map(m.requests.map((x) => [x.id, x]))
  const projects = new Map(m.projects.map((x) => [x.id, x]))
  const warehouses = new Map(m.warehouses.map((x) => [x.id, x]))
  return pending
    .map((p) => ({
      pending: p,
      material: materials.get(p.materialId),
      requestNumber: requests.get(p.requestId)?.number ?? null,
      project: projectName(projects.get(p.projectId)),
      warehouse: warehouses.get(p.warehouseId)?.name ?? null,
    }))
    .sort((a, b) => a.pending.deliveredOn.localeCompare(b.pending.deliveredOn)
      || compareVt(a.material?.code ?? '', b.material?.code ?? '')
      || a.pending.deliveryId.localeCompare(b.pending.deliveryId))
}

/** Search on phiếu, code and name, tone-insensitive. */
export function filterPending(rows: readonly PendingRow[], search: string): PendingRow[] {
  return rows.filter((r) => matchesSearch(`${r.requestNumber ?? ''} ${r.material?.code ?? ''} ${r.material?.name ?? ''}`, search))
}

/** The export of the filtered "Chờ nhập kho" list; `dayCell` is the export module's (loaded on export only). */
export const pendingExportColumns = (dayCell: (d: DayKey | null) => Date | null): VtExportColumn<PendingRow>[] => [
  { header: 'Phiếu đề xuất', value: (r) => r.requestNumber, width: 28 },
  { header: 'Dự án', value: (r) => r.project, width: 28 },
  { header: 'Mã VTTB', value: (r) => r.material?.code ?? null, width: 18 },
  { header: 'Tên TTTB', value: (r) => r.material?.name ?? null, width: 40 },
  { header: 'Đơn vị', value: (r) => r.material?.unit ?? null },
  { header: 'Ngày giao', value: (r) => dayCell(r.pending.deliveredOn) },
  { header: 'Kho nhận', value: (r) => r.warehouse, width: 18 },
  { header: 'Số lượng giao', value: (r) => r.pending.qty },
  { header: 'Đã nhập kho', value: (r) => r.pending.putAway },
  { header: 'Chờ nhập kho', value: (r) => r.pending.remaining },
]
