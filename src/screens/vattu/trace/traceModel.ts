import { computeVtAlerts, daysBetween, type VtAlert } from '../../../domain/vattu/alerts'
import {
  calcRow, deliveryLateDays, lineLateDays, lineStatus, pendingDelivery, physicalStock, stockByMaterial,
  type CalcRow, type LineStatus,
} from '../../../domain/vattu/calc'
import type {
  Asset, AssetEvent, AssetEventKind, AssetStatus, Batch, BudgetLine, DayKey, Delivery, Issue, IssueLine, LineProgress,
  Material, Movement, ProjectFigures, Request, RequestLine, Return, ReturnCondition, StockRow, VtProject,
} from '../../../domain/vattu/types'
import { compareVt } from '../components/vtCompare'
import type { VtMasters } from '../vtMasters'

/**
 * Truy xuất (VT-TRC), pure: what the trace of a material code (TRC-1, the
 * seven blocks of request §10), a project (TRC-2), a batch (TRC-3) and an
 * asset (TRC-4) shows, built from the lists the screen reads once. Every
 * number comes from `calc.ts` and the alerts from the shared rules, so the
 * trace never disagrees with Budget, Đề xuất mua or the digest. Lists are
 * the newest first.
 */

/** Every list a trace is built from, as the API wrappers read them. */
export interface TraceData {
  requests: Request[]
  lines: RequestLine[]
  progress: LineProgress[]
  deliveries: Delivery[]
  budgetLines: BudgetLine[]
  figures: ProjectFigures[]
  stock: StockRow[]
  batches: Batch[]
  movements: Movement[]
  issues: Issue[]
  issueLines: IssueLine[]
  assets: Asset[]
  assetEvents: AssetEvent[]
  returns: Return[]
}

export type TraceMasters = Pick<VtMasters, 'settings' | 'materials' | 'projects' | 'warehouses' | 'locations' | 'usageLocations'>

/** The lists keyed for lookups, and the day's alerts: built once per load. */
export interface TraceIndex {
  data: TraceData
  masters: TraceMasters
  today: DayKey
  material: Map<string, Material>
  project: Map<string, VtProject>
  request: Map<string, Request>
  line: Map<string, RequestLine>
  progress: Map<string, LineProgress>
  batch: Map<string, Batch>
  asset: Map<string, Asset>
  issue: Map<string, Issue>
  ret: Map<string, Return>
  delivery: Map<string, Delivery>
  warehouse: Map<string, string>
  location: Map<string, string>
  usageLocation: Map<string, string>
  alerts: VtAlert[]
}

const round2 = (n: number): number => {
  const r = Math.round(n * 100) / 100
  return r === 0 ? 0 : r
}

const byId = <T extends { id: string }>(list: readonly T[]): Map<string, T> => new Map(list.map((x) => [x.id, x]))

/** The lists keyed, and every alert of the day computed once from the same lists Budget and the digest use. */
export function buildTraceIndex(data: TraceData, masters: TraceMasters, today: DayKey): TraceIndex {
  const request = byId(data.requests)
  const progress = new Map(data.progress.map((p) => [p.lineId, p]))
  const batch = byId(data.batches)
  return {
    data,
    masters,
    today,
    material: byId(masters.materials),
    project: byId(masters.projects),
    request,
    line: byId(data.lines),
    progress,
    batch,
    asset: byId(data.assets),
    issue: byId(data.issues),
    ret: byId(data.returns),
    delivery: byId(data.deliveries),
    warehouse: new Map(masters.warehouses.map((w) => [w.id, w.name])),
    location: new Map(masters.locations.map((l) => [l.id, l.name])),
    usageLocation: new Map(masters.usageLocations.map((u) => [u.id, u.name])),
    alerts: dayAlerts(data, masters, today, request, progress, batch),
  }
}

/** ALR-1..11 over everything; the trace then keeps those touching its code, project or batch. */
function dayAlerts(
  data: TraceData, masters: TraceMasters, today: DayKey, request: Map<string, Request>,
  progress: Map<string, LineProgress>, batch: Map<string, Batch>,
): VtAlert[] {
  const batchStock = new Map<string, { batchId: string; materialId: string; warehouseId: string; expiryDate: string; qty: number }>()
  for (const s of data.stock) {
    const b = s.batchId === null ? undefined : batch.get(s.batchId)
    if (b === undefined) continue
    const key = `${b.id}|${s.warehouseId}`
    const row = batchStock.get(key) ?? { batchId: b.id, materialId: s.materialId, warehouseId: s.warehouseId, expiryDate: b.expiryDate, qty: 0 }
    row.qty = round2(row.qty + s.qty)
    batchStock.set(key, row)
  }
  const { settings } = masters
  return computeVtAlerts({
    today,
    settings: {
      batchWarnDays: settings.batchWarnDays, shortageWarnDays: settings.shortageWarnDays, ycxkWarnDays: settings.ycxkWarnDays,
    },
    projects: masters.projects.map((p) => ({ id: p.id, active: p.active, endDate: p.endDate })),
    materials: masters.materials.map((m) => ({ id: m.id, active: m.active, warnThreshold: m.warnThreshold })),
    figures: data.figures.map((f) => ({
      projectId: f.projectId, materialId: f.materialId, budget: f.budget, requested: f.requested, delivered: f.delivered,
      issued: f.issued,
    })),
    lines: data.lines.flatMap((l) => {
      const r = request.get(l.requestId)
      return r === undefined ? [] : [{
        id: l.id, projectId: r.projectId, materialId: l.materialId, qty: l.qty, delivered: progress.get(l.id)?.delivered ?? 0,
        needBy: l.needBy, closed: l.closed, cancelled: l.cancelled, ycxkNo: l.ycxkNo,
      }]
    }),
    batchStock: [...batchStock.values()],
    materialStock: [...stockByMaterial(data.stock, data.assets)].map(([materialId, qty]) => ({ materialId, qty })),
  })
}

/** "Kho A / Kệ 1", the warehouse alone without a location (CR-5); null without a warehouse. */
export function placeOf(ix: TraceIndex, warehouseId: string | null, locationId: string | null): string | null {
  if (warehouseId === null) return null
  const w = ix.warehouse.get(warehouseId) ?? null
  if (w === null) return null
  const l = locationId === null ? null : (ix.location.get(locationId) ?? null)
  return l === null ? w : `${w} / ${l}`
}

/** "Dự án Một (DA001)" (RLP-01); null without a project. */
export function projectLabel(p: VtProject | null | undefined): string | null {
  return p ? `${p.name} (${p.code})` : null
}

const desc = (a: string, b: string): number => (a < b ? 1 : a > b ? -1 : 0)

// ---------------------------------------------------------------------------------------------------------------
// The lists (blocks 3-6), shared by the code and the project traces
// ---------------------------------------------------------------------------------------------------------------

export interface RequestRow {
  key: string
  request: Request
  line: RequestLine
  project: VtProject | null
  material: Material | null
  status: LineStatus
  delivered: number
  lateDays: number | null
}

export interface PutAwayPart { place: string; batchNo: string | null; qty: number }

export interface DeliveryRow {
  key: string
  delivery: Delivery
  line: RequestLine
  request: Request | null
  project: VtProject | null
  material: Material | null
  /** What the line still lacked after this delivery: 0 = giao đủ. */
  short: number
  lateDays: number | null
  /** Kho nhận. */
  warehouse: string | null
  /** Where it was put away: movements by place and batch, registered assets by the place they were put. */
  putAway: PutAwayPart[]
}

export interface IssueRow {
  key: string
  issue: Issue
  line: IssueLine
  project: VtProject | null
  material: Material | null
  batch: Batch | null
  asset: Asset | null
  /** The stock row it was taken from. */
  place: string | null
  requester: string | null
  issuer: string | null
  receiver: string | null
  usageLocation: string | null
}

/** Tốt (new, used, good), Chờ sửa (damaged), Thanh lý (disposed) (B12, C20). */
export type ReturnBucket = 'good' | 'repair' | 'disposed'

export const RETURN_BUCKET: Record<ReturnCondition, ReturnBucket> = {
  new: 'good', used: 'good', good: 'good', damaged: 'repair', disposed: 'disposed',
}

export interface ReturnRow {
  key: string
  ret: Return
  asset: Asset | null
  material: Material | null
  project: VtProject | null
  bucket: ReturnBucket
  returner: string | null
  receiver: string | null
  /** Kho nhận; none for a Thanh lý. */
  place: string | null
}

export interface TraceLists {
  requests: { rows: RequestRow[]; total: number }
  deliveries: { rows: DeliveryRow[]; total: number }
  issues: { rows: IssueRow[]; total: number }
  returns: { rows: ReturnRow[]; total: number; good: number; repair: number; disposed: number }
}

interface Scope { materialId?: string; projectId?: string; batchId?: string }

function requestRows(ix: TraceIndex, s: Scope): RequestRow[] {
  const rows: RequestRow[] = []
  for (const l of ix.data.lines) {
    if (l.cancelled || (s.materialId !== undefined && l.materialId !== s.materialId)) continue
    const request = ix.request.get(l.requestId)
    if (request === undefined || (s.projectId !== undefined && request.projectId !== s.projectId)) continue
    const p = ix.progress.get(l.id)
    rows.push({
      key: l.id,
      request,
      line: l,
      project: ix.project.get(request.projectId) ?? null,
      material: ix.material.get(l.materialId) ?? null,
      status: lineStatus(l, p),
      delivered: p?.delivered ?? 0,
      lateDays: lineLateDays(l, p, ix.today),
    })
  }
  return rows.sort((a, b) => desc(a.request.requestDate, b.request.requestDate)
    || compareVt(a.request.number, b.request.number)
    || a.line.seq - b.line.seq)
}

/** Where a delivery went: its put-away movements by place and batch, its registered assets by where they were put. */
function putAwayOf(ix: TraceIndex, deliveryId: string, movements: Movement[], assets: Asset[], registered: Map<string, AssetEvent>): PutAwayPart[] {
  const parts = new Map<string, PutAwayPart>()
  const add = (place: string | null, batchNo: string | null, qty: number) => {
    if (place === null) return
    const key = `${place}|${batchNo ?? ''}`
    const part = parts.get(key) ?? { place, batchNo, qty: 0 }
    part.qty = round2(part.qty + qty)
    parts.set(key, part)
  }
  for (const m of movements) {
    if (m.deliveryId !== deliveryId) continue
    add(placeOf(ix, m.warehouseId, m.locationId), m.batchId === null ? null : (ix.batch.get(m.batchId)?.batchNo ?? null), m.qty)
  }
  for (const a of assets) {
    if (a.deliveryId !== deliveryId) continue
    const at = registered.get(a.id)
    add(at ? placeOf(ix, at.warehouseId, at.locationId) : placeOf(ix, a.warehouseId, a.locationId), null, 1)
  }
  return [...parts.values()]
}

function deliveryRows(ix: TraceIndex, s: Scope): DeliveryRow[] {
  const live = ix.data.deliveries.filter((d) => !d.cancelled)
  const putaways = ix.data.movements.filter((m) => m.kind === 'putaway' && !m.cancelled && m.deliveryId !== null)
  const assets = ix.data.assets.filter((a) => a.active && a.deliveryId !== null)
  const registered = new Map<string, AssetEvent>()
  for (const e of ix.data.assetEvents) if (e.kind === 'register') registered.set(e.assetId, e)

  // What each line lacked after each of its deliveries, the oldest first.
  const byLine = new Map<string, Delivery[]>()
  for (const d of live) byLine.set(d.lineId, [...(byLine.get(d.lineId) ?? []), d])
  const short = new Map<string, number>()
  for (const [lineId, list] of byLine) {
    const l = ix.line.get(lineId)
    if (l === undefined) continue
    let sum = 0
    for (const d of [...list].sort((a, b) => -desc(a.deliveredOn, b.deliveredOn) || -desc(a.createdAt, b.createdAt) || -desc(a.id, b.id))) {
      sum = round2(sum + d.qty)
      short.set(d.id, Math.max(round2(l.qty - sum), 0))
    }
  }

  const rows: DeliveryRow[] = []
  for (const d of live) {
    const line = ix.line.get(d.lineId)
    if (line === undefined || (s.materialId !== undefined && line.materialId !== s.materialId)) continue
    const request = ix.request.get(line.requestId) ?? null
    if (s.projectId !== undefined && request?.projectId !== s.projectId) continue
    rows.push({
      key: d.id,
      delivery: d,
      line,
      request,
      project: request === null ? null : (ix.project.get(request.projectId) ?? null),
      material: ix.material.get(line.materialId) ?? null,
      short: short.get(d.id) ?? 0,
      lateDays: deliveryLateDays(d, line),
      warehouse: d.warehouseId === null ? null : (ix.warehouse.get(d.warehouseId) ?? null),
      putAway: putAwayOf(ix, d.id, putaways, assets, registered),
    })
  }
  return rows.sort((a, b) => desc(a.delivery.deliveredOn, b.delivery.deliveredOn) || desc(a.delivery.createdAt, b.delivery.createdAt))
}

function issueRows(ix: TraceIndex, s: Scope): IssueRow[] {
  const rows: IssueRow[] = []
  for (const l of ix.data.issueLines) {
    if (l.cancelled) continue
    const asset = l.assetId === null ? null : (ix.asset.get(l.assetId) ?? null)
    const materialId = l.materialId ?? asset?.materialId ?? null
    if (s.materialId !== undefined && materialId !== s.materialId) continue
    if (s.batchId !== undefined && l.batchId !== s.batchId) continue
    const issue = ix.issue.get(l.issueId)
    if (issue === undefined || issue.cancelled || (s.projectId !== undefined && issue.projectId !== s.projectId)) continue
    rows.push({
      key: l.id,
      issue,
      line: l,
      project: ix.project.get(issue.projectId) ?? null,
      material: materialId === null ? null : (ix.material.get(materialId) ?? null),
      batch: l.batchId === null ? null : (ix.batch.get(l.batchId) ?? null),
      asset,
      place: placeOf(ix, l.warehouseId, l.locationId),
      requester: issue.requester?.name ?? null,
      issuer: issue.issuer?.name ?? null,
      receiver: issue.receiver?.name ?? null,
      usageLocation: issue.usageLocationName
        ?? (issue.usageLocationId === null ? null : (ix.usageLocation.get(issue.usageLocationId) ?? null)),
    })
  }
  return rows.sort((a, b) => desc(a.issue.issuedOn, b.issue.issuedOn)
    || desc(a.issue.createdAt, b.issue.createdAt)
    || desc(a.issue.id, b.issue.id)
    || a.line.seq - b.line.seq)
}

function returnRows(ix: TraceIndex, s: Scope): ReturnRow[] {
  const rows: ReturnRow[] = []
  for (const r of ix.data.returns) {
    if (r.cancelled || (s.projectId !== undefined && r.projectId !== s.projectId)) continue
    const asset = ix.asset.get(r.assetId) ?? null
    if (s.materialId !== undefined && asset?.materialId !== s.materialId) continue
    const materialId = asset?.materialId ?? null
    rows.push({
      key: r.id,
      ret: r,
      asset,
      material: materialId === null ? null : (ix.material.get(materialId) ?? null),
      project: r.projectId === null ? null : (ix.project.get(r.projectId) ?? null),
      bucket: RETURN_BUCKET[r.condition],
      returner: r.returner?.name ?? null,
      receiver: r.receiver?.name ?? null,
      place: placeOf(ix, r.warehouseId, r.locationId),
    })
  }
  return rows.sort((a, b) => desc(a.ret.returnedOn, b.ret.returnedOn) || desc(a.ret.createdAt, b.ret.createdAt))
}

const sumOf = (rows: Array<{ qty: number }>): number => round2(rows.reduce((s, r) => s + r.qty, 0))

function lists(ix: TraceIndex, s: Scope): TraceLists {
  const requests = requestRows(ix, s)
  const deliveries = deliveryRows(ix, s)
  const issues = issueRows(ix, s)
  const returns = returnRows(ix, s)
  const count = (b: ReturnBucket) => returns.filter((r) => r.bucket === b).length
  return {
    requests: { rows: requests, total: sumOf(requests.map((r) => r.line)) },
    deliveries: { rows: deliveries, total: sumOf(deliveries.map((r) => r.delivery)) },
    issues: { rows: issues, total: sumOf(issues.map((r) => r.line)) },
    returns: { rows: returns, total: returns.length, good: count('good'), repair: count('repair'), disposed: count('disposed') },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Stock and alerts
// ---------------------------------------------------------------------------------------------------------------

export interface StockLine {
  key: string
  place: string
  batch: Batch | null
  qty: number
  /** A count of in-stock assets rather than a quantity row. */
  assets: boolean
  expired: boolean
}

export interface AssetLine {
  key: string
  asset: Asset
  place: string | null
  project: VtProject | null
  holder: string | null
}

export interface AlertRow {
  key: string
  alert: VtAlert
  project: VtProject | null
  material: Material | null
  batch: Batch | null
  warehouse: string | null
}

function stockLines(ix: TraceIndex, rows: StockRow[], assets: Asset[]): StockLine[] {
  const out: StockLine[] = rows.map((s) => {
    const batch = s.batchId === null ? null : (ix.batch.get(s.batchId) ?? null)
    return {
      key: `${s.materialId}|${s.warehouseId}|${s.locationId ?? ''}|${s.batchId ?? ''}`,
      place: placeOf(ix, s.warehouseId, s.locationId) ?? '',
      batch,
      qty: s.qty,
      assets: false,
      expired: batch !== null && batch.expiryDate < ix.today,
    }
  })
  const byPlace = new Map<string, StockLine>()
  for (const a of assets) {
    if (!a.active || a.status !== 'in_stock') continue
    const place = placeOf(ix, a.warehouseId, a.locationId) ?? ''
    const line = byPlace.get(place) ?? { key: `assets|${place}`, place, batch: null, qty: 0, assets: true, expired: false }
    line.qty += 1
    byPlace.set(place, line)
  }
  return [...out, ...byPlace.values()].sort((a, b) => compareVt(a.place, b.place)
    || compareVt(a.batch?.batchNo ?? '', b.batch?.batchNo ?? ''))
}

function alertRows(ix: TraceIndex, keep: (a: VtAlert) => boolean): AlertRow[] {
  return ix.alerts.filter(keep).map((a, n) => ({
    key: `${a.kind}|${n}`,
    alert: a,
    project: a.projectId === null ? null : (ix.project.get(a.projectId) ?? null),
    material: a.materialId === null ? null : (ix.material.get(a.materialId) ?? null),
    batch: a.batchId === null ? null : (ix.batch.get(a.batchId) ?? null),
    warehouse: a.warehouseId === null ? null : (ix.warehouse.get(a.warehouseId) ?? null),
  }))
}

// ---------------------------------------------------------------------------------------------------------------
// TRC-1 By material code
// ---------------------------------------------------------------------------------------------------------------

export interface MaterialTrace extends TraceLists {
  material: Material
  budget: { rows: Array<{ key: string; project: VtProject | null; qty: number }>; total: number }
  requests: TraceLists['requests'] & { pctOfBudget: number | null }
  stock: {
    rows: StockLine[]
    /** Tồn kho xưởng: stock rows plus in-stock assets. */
    physical: number
    /** Đang chờ giao (B37). */
    pending: number
    issued: number
    returned: number
    /** Assets of the code by status; null for a quantity code. */
    assets: Record<AssetStatus, number> | null
    assetRows: AssetLine[]
  }
  alerts: AlertRow[]
}

export function materialTrace(ix: TraceIndex, materialId: string): MaterialTrace {
  const material = ix.material.get(materialId) as Material
  const budgetRows = ix.data.budgetLines
    .filter((b) => b.materialId === materialId && b.removedAt === null)
    .map((b) => ({ key: b.id, project: ix.project.get(b.projectId) ?? null, qty: b.qty }))
    .sort((a, b) => compareVt(a.project?.code ?? '', b.project?.code ?? ''))
  const budgetTotal = sumOf(budgetRows)
  const l = lists(ix, { materialId })

  const assets = ix.data.assets.filter((a) => a.active && a.materialId === materialId)
  const isAssetCode = material.grp === 'CCDC' || material.grp === 'MMTB' || assets.length > 0
  const byStatus: Record<AssetStatus, number> = { in_stock: 0, issued: 0, repair: 0, disposed: 0 }
  for (const a of assets) byStatus[a.status] += 1
  const stock = ix.data.stock.filter((s) => s.materialId === materialId)

  return {
    material,
    budget: { rows: budgetRows, total: budgetTotal },
    ...l,
    requests: { ...l.requests, pctOfBudget: budgetTotal > 0 ? l.requests.total / budgetTotal : null },
    stock: {
      rows: stockLines(ix, stock, assets),
      physical: physicalStock(materialId, ix.data.stock, ix.data.assets),
      pending: pendingDelivery(ix.data.lines.filter((x) => x.materialId === materialId), ix.progress).get(materialId) ?? 0,
      issued: l.issues.total,
      returned: l.returns.total,
      assets: isAssetCode ? byStatus : null,
      assetRows: assets
        .map((a) => ({
          key: a.id,
          asset: a,
          place: placeOf(ix, a.warehouseId, a.locationId),
          project: a.projectId === null ? null : (ix.project.get(a.projectId) ?? null),
          holder: a.holder?.name ?? null,
        }))
        .sort((a, b) => compareVt(a.asset.mgmtCode, b.asset.mgmtCode)),
    },
    alerts: alertRows(ix, (a) => a.materialId === materialId),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// TRC-2 By project
// ---------------------------------------------------------------------------------------------------------------

export interface ProjectTrace extends TraceLists {
  project: VtProject
  /** One VT-CALC row per material of the project, by code. */
  rows: Array<{ key: string; material: Material | null; calc: CalcRow }>
  alerts: AlertRow[]
}

export function projectTrace(ix: TraceIndex, projectId: string): ProjectTrace {
  const rows = ix.data.figures
    .filter((f) => f.projectId === projectId)
    .map((f) => ({ key: f.materialId, material: ix.material.get(f.materialId) ?? null, calc: calcRow(f) }))
    .sort((a, b) => compareVt(a.material?.code ?? '', b.material?.code ?? ''))
  return {
    project: ix.project.get(projectId) as VtProject,
    rows,
    ...lists(ix, { projectId }),
    alerts: alertRows(ix, (a) => a.projectId === projectId),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// TRC-3 By batch
// ---------------------------------------------------------------------------------------------------------------

export interface LedgerRow {
  key: string
  movement: Movement
  place: string | null
  project: VtProject | null
  /** The phiếu of a put-away's delivery. */
  requestNumber: string | null
}

export interface BatchTrace {
  batch: Batch
  material: Material | null
  /** HSD − today: negative once expired. */
  daysLeft: number
  /** Every live movement of the batch: put-away, issue, transfer, kiểm kê. */
  ledger: LedgerRow[]
  stock: StockLine[]
  total: number
  issues: IssueRow[]
  alerts: AlertRow[]
}

export function batchTrace(ix: TraceIndex, batchId: string): BatchTrace {
  const batch = ix.batch.get(batchId) as Batch
  const ledger = ix.data.movements
    .filter((m) => m.batchId === batchId && !m.cancelled)
    .map((m) => {
      const d = m.deliveryId === null ? undefined : ix.delivery.get(m.deliveryId)
      const line = d === undefined ? undefined : ix.line.get(d.lineId)
      const request = line === undefined ? undefined : ix.request.get(line.requestId)
      return {
        key: m.id,
        movement: m,
        place: placeOf(ix, m.warehouseId, m.locationId),
        project: m.projectId === null ? null : (ix.project.get(m.projectId) ?? null),
        requestNumber: request?.number ?? null,
      }
    })
    .sort((a, b) => desc(a.movement.occurredOn, b.movement.occurredOn) || desc(a.movement.createdAt, b.movement.createdAt))
  const stock = stockLines(ix, ix.data.stock.filter((s) => s.batchId === batchId), [])
  return {
    batch,
    material: ix.material.get(batch.materialId) ?? null,
    daysLeft: daysBetween(ix.today, batch.expiryDate),
    ledger,
    stock,
    total: sumOf(stock),
    issues: issueRows(ix, { batchId }),
    alerts: alertRows(ix, (a) => a.batchId === batchId),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// TRC-4 By asset
// ---------------------------------------------------------------------------------------------------------------

/**
 * The order of events one transaction writes -- they share their created_at
 * -- as they happened: a registration before its issue, a cancel before the
 * event that replaces it (an admin's edit cancels the old line, then issues
 * anew), a return before its Thanh lý. Newest first reverses it.
 */
const KIND_RANK: Record<AssetEventKind, number> = {
  register: 0, edit: 1, transfer: 2, issue_cancel: 3, issue: 4, return_cancel: 5, return: 6, dispose: 7, repair_done: 8,
  deactivate: 9,
}

export interface EventRow {
  key: string
  event: AssetEvent
  project: VtProject | null
  place: string | null
  /** The return's Tình trạng, for a return event. */
  condition: ReturnCondition | null
}

export interface AssetTrace {
  asset: Asset
  material: Material | null
  project: VtProject | null
  place: string | null
  events: EventRow[]
}

export function assetTrace(ix: TraceIndex, assetId: string): AssetTrace {
  const asset = ix.asset.get(assetId) as Asset
  const events = ix.data.assetEvents
    .filter((e) => e.assetId === assetId)
    .sort((a, b) => desc(a.createdAt, b.createdAt)
      || KIND_RANK[b.kind] - KIND_RANK[a.kind]
      || desc(a.eventOn, b.eventOn)
      || desc(a.id, b.id))
    .map((e) => ({
      key: e.id,
      event: e,
      project: e.projectId === null ? null : (ix.project.get(e.projectId) ?? null),
      place: placeOf(ix, e.warehouseId, e.locationId),
      condition: e.refReturnId === null ? null : (ix.ret.get(e.refReturnId)?.condition ?? null),
    }))
  return {
    asset,
    material: asset.materialId === null ? null : (ix.material.get(asset.materialId) ?? null),
    project: asset.projectId === null ? null : (ix.project.get(asset.projectId) ?? null),
    place: placeOf(ix, asset.warehouseId, asset.locationId),
    events,
  }
}
