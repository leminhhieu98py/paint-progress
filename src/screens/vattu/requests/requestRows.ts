import type { StatusTone } from '../../../components/StatusPill'
import { lineLateDays, lineStatus, type LineStatus } from '../../../domain/vattu/calc'
import type {
  DayKey, Delivery, LineProgress, Material, Request, RequestLine, VtProject, Warehouse,
} from '../../../domain/vattu/types'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'

/**
 * The rows of the Đề xuất mua table (PDX-4): one per request line, with its
 * request, project, material, the derived status (C6), what is delivered and
 * still to come, how late it is (ALR-1), where it was received (Vị trí lưu
 * kho, C4) and put away (Kho đã nhập). Pure, so the table, its filters and
 * the export read the same numbers.
 */

export interface RequestData {
  requests: Request[]
  lines: RequestLine[]
  progress: LineProgress[]
  deliveries: Delivery[]
}

export interface LineRow {
  key: string
  line: RequestLine
  request: Request
  project: VtProject | null
  material: Material | null
  status: LineStatus
  lateDays: number | null
  delivered: number
  /** What is still to be delivered; nothing for a cancelled line. */
  remaining: number
  lastDeliveredOn: DayKey | null
  /** The live deliveries, oldest first. */
  deliveries: Delivery[]
  /** The Kho nhận of the live deliveries, by name. */
  receiveWarehouses: string | null
  /** Where the put-away went and where its assets are now. */
  places: string | null
}

/** The status filter's order: the way a line moves, then the two ends. */
export const LINE_STATUSES: readonly LineStatus[] = [
  'Đã đề xuất', 'Đang mua', 'Đang giao', 'Nhận một phần', 'Đã nhận đủ', 'Đã nhập kho một phần', 'Đã nhập kho',
  'Giao thiếu (đóng)', 'Huỷ',
]

export const LINE_STATUS_TONE: Record<LineStatus, StatusTone> = {
  'Đã đề xuất': 'slate',
  'Đang mua': 'info',
  'Đang giao': 'accent',
  'Nhận một phần': 'gold',
  'Đã nhận đủ': 'ok',
  'Đã nhập kho một phần': 'gold',
  'Đã nhập kho': 'ok',
  'Giao thiếu (đóng)': 'warn',
  Huỷ: 'off',
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function projectLabel(p: VtProject | null): string | null {
  return p === null ? null : `${p.name} (${p.code})`
}

export function buildLineRows(
  data: RequestData,
  m: { materials: Material[]; projects: VtProject[]; warehouses: Warehouse[] },
  today: DayKey,
): LineRow[] {
  const requests = new Map(data.requests.map((r) => [r.id, r]))
  const projects = new Map(m.projects.map((p) => [p.id, p]))
  const materials = new Map(m.materials.map((x) => [x.id, x]))
  const warehouses = new Map(m.warehouses.map((w) => [w.id, w.name]))
  const progress = new Map(data.progress.map((p) => [p.lineId, p]))
  const deliveries = new Map<string, Delivery[]>()
  for (const d of data.deliveries) {
    if (d.cancelled) continue
    const list = deliveries.get(d.lineId)
    if (list) list.push(d)
    else deliveries.set(d.lineId, [d])
  }
  const rows: LineRow[] = []
  for (const line of data.lines) {
    const request = requests.get(line.requestId)
    if (!request) continue
    const p = progress.get(line.id)
    const delivered = p?.delivered ?? 0
    const live = [...(deliveries.get(line.id) ?? [])]
      .sort((a, b) => a.deliveredOn.localeCompare(b.deliveredOn) || a.createdAt.localeCompare(b.createdAt))
    const names = [...new Set(live.flatMap((d) => (d.warehouseId === null ? [] : [warehouses.get(d.warehouseId) ?? ''])))]
      .filter((n) => n !== '')
      .sort(compareVt)
    rows.push({
      key: line.id,
      line,
      request,
      project: projects.get(request.projectId) ?? null,
      material: materials.get(line.materialId) ?? null,
      status: lineStatus(line, p),
      lateDays: lineLateDays(line, p, today),
      delivered,
      remaining: line.cancelled ? 0 : Math.max(round2(line.qty - delivered), 0),
      lastDeliveredOn: p?.lastDeliveredOn ?? null,
      deliveries: live,
      receiveWarehouses: names.length === 0 ? null : names.join(', '),
      places: p?.places ?? null,
    })
  }
  return rows.sort((a, b) => b.request.requestDate.localeCompare(a.request.requestDate)
    || compareVt(a.request.number, b.request.number)
    || a.line.seq - b.line.seq)
}

export interface LineFilters {
  projectId: string | null
  requestId: string | null
  status: LineStatus | null
  lateOnly: boolean
  /** Mã or tên vật tư, typed without tones. */
  search: string
  /** The request date range, both ends included. */
  from: DayKey | null
  to: DayKey | null
}

export const NO_FILTERS: LineFilters = {
  projectId: null, requestId: null, status: null, lateOnly: false, search: '', from: null, to: null,
}

export function filterLineRows(rows: LineRow[], f: LineFilters): LineRow[] {
  return rows.filter((r) => (f.projectId === null || r.request.projectId === f.projectId)
    && (f.requestId === null || r.request.id === f.requestId)
    && (f.status === null || r.status === f.status)
    && (!f.lateOnly || r.lateDays !== null)
    && (f.from === null || r.request.requestDate >= f.from)
    && (f.to === null || r.request.requestDate <= f.to)
    && (f.search.trim() === '' || matchesSearch(`${r.material?.code ?? ''} ${r.material?.name ?? ''}`, f.search)))
}

/** How many filters are off their defaults (the phone's `Bộ lọc` badge); a date range counts once. */
export function filterCount(f: LineFilters): number {
  return [
    f.projectId !== null, f.requestId !== null, f.status !== null, f.lateOnly, f.search.trim() !== '',
    f.from !== null || f.to !== null,
  ].filter(Boolean).length
}

export interface RequestGroup {
  key: string
  request: Request
  project: VtProject | null
  rows: LineRow[]
  lateCount: number
}

/** The rows by request, in the rows' order (group by phiếu). */
export function groupByRequest(rows: LineRow[]): RequestGroup[] {
  const groups = new Map<string, RequestGroup>()
  for (const r of rows) {
    let g = groups.get(r.request.id)
    if (!g) {
      g = { key: `r:${r.request.id}`, request: r.request, project: r.project, rows: [], lateCount: 0 }
      groups.set(r.request.id, g)
    }
    g.rows.push(r)
    if (r.lateDays !== null) g.lateCount += 1
  }
  return [...groups.values()]
}
