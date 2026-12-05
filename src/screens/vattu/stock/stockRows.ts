import { calcRow, orderedOpen, pendingDelivery, shortage, stockByMaterial, totalValue, valueOf } from '../../../domain/vattu/calc'
import { daysBetween } from '../../../domain/vattu/dates'
import { ASSET_STATUS_LABEL, GROUP_LABEL } from '../../../domain/vattu/format'
import type {
  Asset, Batch, DayKey, LineProgress, Location, Material, MaterialGroup, ProjectFigures, RequestLine, StockRow,
  VtProject, Warehouse,
} from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'
import { placeLabel, projectName } from '../inbound/putAwayRows'

/** What the Tồn kho screen reads (STK-6). */
export interface StockInput {
  today: DayKey
  batchWarnDays: number
  materials: Material[]
  projects: VtProject[]
  warehouses: Warehouse[]
  locations: Location[]
  batches: Batch[]
  stock: StockRow[]
  assets: Asset[]
  lines: RequestLine[]
  progress: LineProgress[]
  figures: ProjectFigures[]
}

/** A batch past its HSD (ALR-4), or within the warning days of it (ALR-10). */
export type BatchFlag = 'expired' | 'expiring' | null

export const NO_LOCATION_LABEL = '(Không có vị trí)'
export const NO_CODE_LABEL = 'Chưa có mã VTTB'

export interface PlaceBatch {
  key: string
  batchId: string | null
  batch: Batch | undefined
  qty: number
  daysLeft: number | null
  flag: BatchFlag
}

/** One location (or none) of a warehouse: its quantity rows and its assets by state (B7). */
export interface StockPlace {
  key: string
  warehouseId: string
  locationId: string | null
  label: string
  /** Quantity rows plus assets in stock. */
  qty: number
  batches: PlaceBatch[]
  inStock: number
  repair: number
}

export interface StockWarehouse {
  warehouseId: string
  name: string
  qty: number
  places: StockPlace[]
}

/** One row of "Theo vật tư"; `material` null = the assets without a Mã VTTB (B8). */
export interface StockMaterialRow {
  key: string
  material: Material | null
  /** Tồn xưởng: quantity stock and assets in stock, expired batches included (B35). */
  stock: number
  /** Assets Chờ sửa. */
  repair: number
  pending: number
  ordered: number
  shortage: number
  issued: number
  disposed: number
  below: boolean
  batchFlag: BatchFlag
  value: number | null
  warehouses: StockWarehouse[]
}

export type StockAlertFilter = 'all' | 'below' | 'expiring'

export interface StockFilters {
  warehouseId: string | null
  group: MaterialGroup | null
  search: string
  alert: StockAlertFilter
}

export const DEFAULT_STOCK_FILTERS: StockFilters = { warehouseId: null, group: null, search: '', alert: 'all' }

const round2 = (n: number) => Math.round(n * 100) / 100

function batchFlag(expiry: DayKey | undefined, today: DayKey, warnDays: number): { daysLeft: number | null; flag: BatchFlag } {
  if (expiry === undefined) return { daysLeft: null, flag: null }
  const daysLeft = daysBetween(today, expiry)
  return { daysLeft, flag: daysLeft < 0 ? 'expired' : daysLeft <= warnDays ? 'expiring' : null }
}

const worse = (a: BatchFlag, b: BatchFlag): BatchFlag =>
  (a === 'expired' || b === 'expired' ? 'expired' : a ?? b)

/** The worst flag of the batches still holding stock. */
const worstFlag = (warehouses: readonly StockWarehouse[]): BatchFlag =>
  warehouses.flatMap((w) => w.places.flatMap((p) => p.batches))
    .filter((b) => b.qty > 0)
    .reduce<BatchFlag>((f, b) => worse(f, b.flag), null)

function sum<T>(items: readonly T[], f: (t: T) => number): number {
  return round2(items.reduce((s, x) => s + f(x), 0))
}

/** Warehouse → location → batch and asset states of one material's stock rows and assets. */
function placesOf(
  rows: readonly StockRow[],
  assets: readonly Asset[],
  i: Pick<StockInput, 'warehouses' | 'locations' | 'today' | 'batchWarnDays'>,
  batches: Map<string, Batch>,
): StockWarehouse[] {
  const places = new Map<string, StockPlace>()
  const placeOf = (warehouseId: string, locationId: string | null) => {
    const key = `${warehouseId}|${locationId ?? ''}`
    let p = places.get(key)
    if (p === undefined) {
      const label = locationId === null
        ? NO_LOCATION_LABEL
        : i.locations.find((l) => l.id === locationId)?.name ?? NO_LOCATION_LABEL
      p = { key, warehouseId, locationId, label, qty: 0, batches: [], inStock: 0, repair: 0 }
      places.set(key, p)
    }
    return p
  }
  for (const r of rows) {
    const p = placeOf(r.warehouseId, r.locationId)
    const batch = r.batchId === null ? undefined : batches.get(r.batchId)
    p.batches.push({ key: `${p.key}|${r.batchId ?? ''}`, batchId: r.batchId, batch, qty: r.qty, ...batchFlag(batch?.expiryDate, i.today, i.batchWarnDays) })
    p.qty = round2(p.qty + r.qty)
  }
  for (const a of assets) {
    if (a.warehouseId === null) continue
    const p = placeOf(a.warehouseId, a.locationId)
    if (a.status === 'in_stock') {
      p.inStock += 1
      p.qty = round2(p.qty + 1)
    } else if (a.status === 'repair') {
      p.repair += 1
    }
  }
  const warehouseSort = (id: string) => i.warehouses.find((w) => w.id === id)?.sort ?? Number.MAX_SAFE_INTEGER
  const locationSort = (id: string | null) => (id === null ? -1 : i.locations.find((l) => l.id === id)?.sort ?? Number.MAX_SAFE_INTEGER)
  const byWarehouse = new Map<string, StockPlace[]>()
  for (const p of places.values()) {
    p.batches.sort((a, b) => (a.batch?.expiryDate ?? '9999').localeCompare(b.batch?.expiryDate ?? '9999')
      || compareVt(a.batch?.batchNo ?? '', b.batch?.batchNo ?? ''))
    byWarehouse.set(p.warehouseId, [...(byWarehouse.get(p.warehouseId) ?? []), p])
  }
  return [...byWarehouse.entries()]
    .map(([warehouseId, ps]) => ({
      warehouseId,
      name: i.warehouses.find((w) => w.id === warehouseId)?.name ?? warehouseId,
      qty: sum(ps, (p) => p.qty),
      places: ps.sort((a, b) => locationSort(a.locationId) - locationSort(b.locationId) || compareVt(a.label, b.label)),
    }))
    .sort((a, b) => warehouseSort(a.warehouseId) - warehouseSort(b.warehouseId) || compareVt(a.name, b.name))
}

/**
 * "Theo vật tư" (STK-6): every material in use, and a stopped one while it
 * still holds stock, by code, with Tồn xưởng, Chờ sửa, Đang chờ giao and Đã
 * đặt mua (B37), Còn thiếu over active projects, Đã cấp phát (C7), Đã thanh
 * lý (C20), Dưới ngưỡng (ALR-11), the worst batch flag and the value; then
 * one row for the assets without a Mã VTTB (B8).
 */
export function buildStockRows(i: StockInput): StockMaterialRow[] {
  const batches = new Map(i.batches.map((b) => [b.id, b]))
  const progress = new Map(i.progress.map((p) => [p.lineId, p]))
  const physical = stockByMaterial(i.stock, i.assets)
  const pending = pendingDelivery(i.lines, progress)
  const ordered = orderedOpen(i.lines, progress)
  const active = new Set(i.projects.filter((p) => p.active).map((p) => p.id))
  const liveAssets = i.assets.filter((a) => a.active)
  const rowsOf = new Map<string, StockRow[]>()
  for (const r of i.stock) rowsOf.set(r.materialId, [...(rowsOf.get(r.materialId) ?? []), r])
  const assetsOf = new Map<string | null, Asset[]>()
  for (const a of liveAssets) assetsOf.set(a.materialId, [...(assetsOf.get(a.materialId) ?? []), a])

  const rowFor = (material: Material | null, rows: StockRow[], assets: Asset[]): StockMaterialRow => {
    const id = material?.id ?? null
    const stock = id === null ? assets.filter((a) => a.status === 'in_stock').length : physical.get(id) ?? 0
    const warehouses = placesOf(rows, assets, i, batches)
    const figures = id === null ? [] : i.figures.filter((f) => f.materialId === id)
    return {
      key: id ?? 'no-code',
      material,
      stock,
      repair: assets.filter((a) => a.status === 'repair').length,
      pending: id === null ? 0 : round2(pending.get(id) ?? 0),
      ordered: id === null ? 0 : round2(ordered.get(id) ?? 0),
      shortage: sum(figures.filter((f) => active.has(f.projectId)), shortage),
      issued: sum(figures, (f) => f.issued),
      disposed: assets.filter((a) => a.status === 'disposed').length,
      below: material !== null && material.active && material.warnThreshold !== null && stock <= material.warnThreshold,
      batchFlag: worstFlag(warehouses),
      value: material === null ? null : valueOf(stock, material.unitPrice),
      warehouses,
    }
  }

  const out = i.materials
    .map((m) => rowFor(m, rowsOf.get(m.id) ?? [], assetsOf.get(m.id) ?? []))
    .filter((r) => r.material?.active || r.stock !== 0 || r.repair > 0)
    .sort((a, b) => compareVt(a.material?.code ?? '', b.material?.code ?? ''))
  const uncoded = (assetsOf.get(null) ?? []).filter((a) => a.status === 'in_stock' || a.status === 'repair')
  if (uncoded.length > 0) out.push(rowFor(null, [], assetsOf.get(null) ?? []))
  return out
}

/**
 * The rows under the filters. A warehouse keeps the materials with stock or
 * assets Chờ sửa there, Tồn, value and batch flag counted there only.
 */
export function filterStockRows(rows: readonly StockMaterialRow[], f: StockFilters): StockMaterialRow[] {
  const out: StockMaterialRow[] = []
  for (const r of rows) {
    if (f.group !== null && r.material?.grp !== f.group) continue
    const text = r.material === null ? NO_CODE_LABEL : `${r.material.code} ${r.material.name}`
    if (!matchesSearch(text, f.search)) continue
    const shown = f.warehouseId === null ? r : narrowTo(r, f.warehouseId)
    if (shown === null) continue
    // Dưới ngưỡng stays the workshop's (ALR-11); the batch flag is the shown warehouse's.
    if (f.alert === 'below' && !shown.below) continue
    if (f.alert === 'expiring' && shown.batchFlag === null) continue
    out.push(shown)
  }
  return out
}

/** A row as one warehouse holds it: its places, stock, Chờ sửa, value and batch flag; null when it holds nothing there. */
function narrowTo(r: StockMaterialRow, warehouseId: string): StockMaterialRow | null {
  const warehouses = r.warehouses.filter((w) => w.warehouseId === warehouseId)
  if (warehouses.length === 0) return null
  const stock = sum(warehouses, (w) => w.qty)
  return {
    ...r,
    warehouses,
    stock,
    repair: sum(warehouses.flatMap((w) => w.places), (p) => p.repair),
    value: r.material === null ? null : valueOf(stock, r.material.unitPrice),
    batchFlag: worstFlag(warehouses),
  }
}

/** The views of Tồn kho. */
export type StockView = 'material' | 'project' | 'lookup' | 'count'

/**
 * How many filters are off their defaults among those the view shows: Kho
 * outside Theo dự án, Nhóm everywhere, mã/tên outside Kiểm tra tồn (its own
 * search box), Cảnh báo in Theo vật tư, Dự án in Theo dự án.
 */
export function stockFilterCount(
  view: StockView,
  f: { warehouseId: string | null; group: MaterialGroup | null; alert: StockAlertFilter; projectId: string | null; search: string },
): number {
  return [
    view !== 'project' && f.warehouseId !== null,
    f.group !== null,
    view !== 'lookup' && f.search.trim() !== '',
    view === 'material' && f.alert !== 'all',
    view === 'project' && f.projectId !== null,
  ].filter(Boolean).length
}

/** The page facts (C8, B38): codes with stock, the priced value, the codes with stock and no price. */
export function stockFacts(rows: readonly StockMaterialRow[]): { codes: number; value: number; unpriced: number } {
  const held = rows.filter((r) => r.material !== null && r.stock > 0)
  const total = totalValue(held.map((r) => ({ qty: r.stock, unitPrice: r.material?.unitPrice ?? null })))
  return { codes: held.length, value: total.value, unpriced: total.unpriced }
}

/** One row of "Theo dự án" (Q14/Q15): the project's stock of a material, R − I + T. */
export interface ProjectStockRow {
  key: string
  projectId: string
  project: string
  projectCode: string
  material: Material
  requested: number
  issued: number
  returned: number
  projectStock: number
}

export function buildProjectStockRows(
  figures: readonly ProjectFigures[],
  materials: readonly Material[],
  projects: readonly VtProject[],
): ProjectStockRow[] {
  const byId = new Map(materials.map((m) => [m.id, m]))
  const projectById = new Map(projects.map((p) => [p.id, p]))
  const out: ProjectStockRow[] = []
  for (const f of figures) {
    const material = byId.get(f.materialId)
    const project = projectById.get(f.projectId)
    if (material === undefined || project === undefined) continue
    if (f.requested === 0 && f.issued === 0 && f.returned === 0) continue
    out.push({
      key: `${f.projectId}|${f.materialId}`,
      projectId: f.projectId,
      project: projectName(project) ?? '',
      projectCode: project.code,
      material,
      requested: f.requested,
      issued: f.issued,
      returned: f.returned,
      projectStock: calcRow(f).projectStock,
    })
  }
  return out.sort((a, b) => compareVt(a.projectCode, b.projectCode) || compareVt(a.material.code, b.material.code))
}

export function filterProjectStockRows(
  rows: readonly ProjectStockRow[],
  f: { projectId: string | null; group: MaterialGroup | null; search: string },
): ProjectStockRow[] {
  return rows.filter((r) => (f.projectId === null || r.projectId === f.projectId)
    && (f.group === null || r.material.grp === f.group)
    && matchesSearch(`${r.material.code} ${r.material.name}`, f.search))
}

/** One quantity stock row to count (STK-4); assets are counted in Tài sản. */
export interface CountRow {
  key: string
  material: Material
  warehouseId: string
  locationId: string | null
  place: string
  batch: Batch | undefined
  qty: number
}

export function buildCountRows(i: Pick<StockInput, 'materials' | 'warehouses' | 'locations' | 'batches' | 'stock'>): CountRow[] {
  const materials = new Map(i.materials.map((m) => [m.id, m]))
  const batches = new Map(i.batches.map((b) => [b.id, b]))
  const out: CountRow[] = []
  for (const r of i.stock) {
    const material = materials.get(r.materialId)
    if (material === undefined) continue
    out.push({
      key: `${r.materialId}|${r.warehouseId}|${r.locationId ?? ''}|${r.batchId ?? ''}`,
      material,
      warehouseId: r.warehouseId,
      locationId: r.locationId,
      place: placeLabel(r.warehouseId, r.locationId, i),
      batch: r.batchId === null ? undefined : batches.get(r.batchId),
      qty: r.qty,
    })
  }
  return out.sort((a, b) => compareVt(a.material.code, b.material.code) || compareVt(a.place, b.place)
    || (a.batch?.expiryDate ?? '').localeCompare(b.batch?.expiryDate ?? ''))
}

export function filterCountRows(
  rows: readonly CountRow[],
  f: { warehouseId: string | null; group: MaterialGroup | null; search: string },
): CountRow[] {
  return rows.filter((r) => (f.warehouseId === null || r.warehouseId === f.warehouseId)
    && (f.group === null || r.material.grp === f.group)
    && matchesSearch(`${r.material.code} ${r.material.name}`, f.search))
}

const BATCH_FLAG_LABEL: Record<Exclude<BatchFlag, null>, string> = { expired: 'Batch hết hạn', expiring: 'Batch sắp hết hạn' }
export const batchFlagLabel = (f: BatchFlag) => (f === null ? null : BATCH_FLAG_LABEL[f])

/** The export of "Theo vật tư" under its filters. */
export const STOCK_EXPORT_COLUMNS: VtExportColumn<StockMaterialRow>[] = [
  { header: 'Mã VTTB', value: (r) => r.material?.code ?? NO_CODE_LABEL, width: 18 },
  { header: 'Tên TTTB', value: (r) => r.material?.name ?? null, width: 40 },
  { header: 'Phân loại', value: (r) => (r.material === null ? null : GROUP_LABEL[r.material.grp]) },
  { header: 'Đơn vị', value: (r) => r.material?.unit ?? null },
  { header: 'Tồn xưởng', value: (r) => r.stock },
  { header: 'Chờ sửa', value: (r) => r.repair },
  { header: 'Đang chờ giao', value: (r) => r.pending },
  { header: 'Đã đặt mua', value: (r) => r.ordered },
  { header: 'Còn thiếu', value: (r) => r.shortage },
  { header: 'Đã cấp phát', value: (r) => r.issued },
  { header: 'Đã thanh lý', value: (r) => r.disposed },
  { header: 'Dưới ngưỡng', value: (r) => (r.below ? 'Có' : 'Không') },
  { header: 'Batch', value: (r) => batchFlagLabel(r.batchFlag), width: 18 },
  { header: 'Đơn giá', value: (r) => r.material?.unitPrice ?? null },
  { header: 'Giá trị', value: (r) => r.value },
]

/** The export of "Theo dự án" under its filters. */
export const PROJECT_STOCK_EXPORT_COLUMNS: VtExportColumn<ProjectStockRow>[] = [
  { header: 'Dự án', value: (r) => r.project, width: 32 },
  { header: 'Mã VTTB', value: (r) => r.material.code, width: 18 },
  { header: 'Tên TTTB', value: (r) => r.material.name, width: 40 },
  { header: 'Đơn vị', value: (r) => r.material.unit },
  { header: 'Đã đề xuất', value: (r) => r.requested },
  { header: 'Đã cấp phát', value: (r) => r.issued },
  { header: 'Hoàn trả', value: (r) => r.returned },
  { header: 'Tồn kho (dự án)', value: (r) => r.projectStock },
]

/** One line of the export's detail sheet: a stock row of a place, or the count of an asset state there. */
export interface StockDetailLine {
  key: string
  material: Material | null
  warehouse: string
  place: string
  batch: Batch | undefined
  /** The asset state the line counts; null for a quantity row. */
  assets: 'in_stock' | 'repair' | null
  qty: number
}

/**
 * The rows shown, opened up as StockDetail opens one (final review M-4):
 * kho → vị trí → lô with its quantity, then the assets Trong kho and Chờ
 * sửa of each place. A warehouse filter has already narrowed the rows.
 */
export function stockDetailLines(rows: readonly StockMaterialRow[]): StockDetailLine[] {
  return rows.flatMap((r) => r.warehouses.flatMap((w) => w.places.flatMap((p) => {
    const base = { material: r.material, warehouse: w.name, place: p.label }
    return [
      ...p.batches.map((b) => ({ ...base, key: `${r.key}|${b.key}`, batch: b.batch, assets: null, qty: b.qty })),
      ...(p.inStock > 0 ? [{ ...base, key: `${r.key}|${p.key}|in_stock`, batch: undefined, assets: 'in_stock' as const, qty: p.inStock }] : []),
      ...(p.repair > 0 ? [{ ...base, key: `${r.key}|${p.key}|repair`, batch: undefined, assets: 'repair' as const, qty: p.repair }] : []),
    ]
  })))
}

/** The detail sheet of the "Theo vật tư" export; `dayCell` is the export helper's `vtDayCell`, loaded with it. */
export function stockDetailExportColumns(dayCell: (d: DayKey | null) => Date | null): VtExportColumn<StockDetailLine>[] {
  return [
    { header: 'Mã VTTB', value: (l) => l.material?.code ?? NO_CODE_LABEL, width: 18 },
    { header: 'Tên TTTB', value: (l) => l.material?.name ?? null, width: 40 },
    { header: 'Đơn vị', value: (l) => l.material?.unit ?? null },
    { header: 'Kho', value: (l) => l.warehouse, width: 20 },
    { header: 'Vị trí', value: (l) => l.place, width: 20 },
    {
      header: 'Lô / Tài sản',
      value: (l) => (l.assets !== null ? `Tài sản ${ASSET_STATUS_LABEL[l.assets]}` : l.batch?.batchNo ?? null),
      width: 20,
    },
    { header: 'NSX', value: (l) => dayCell(l.batch?.mfgDate ?? null) },
    { header: 'HSD', value: (l) => dayCell(l.batch?.expiryDate ?? null) },
    { header: 'Tồn', value: (l) => l.qty },
  ]
}

/** The export of "Kiểm kê" under its filters (final review I-2): the book quantity of each row shown. */
export function countExportColumns(dayCell: (d: DayKey | null) => Date | null): VtExportColumn<CountRow>[] {
  return [
    { header: 'Mã VTTB', value: (r) => r.material.code, width: 18 },
    { header: 'Tên TTTB', value: (r) => r.material.name, width: 40 },
    { header: 'Kho / Vị trí', value: (r) => r.place, width: 24 },
    { header: 'Lô', value: (r) => r.batch?.batchNo ?? null, width: 16 },
    { header: 'HSD', value: (r) => dayCell(r.batch?.expiryDate ?? null) },
    { header: 'Tồn sổ sách', value: (r) => r.qty },
    { header: 'Đơn vị', value: (r) => r.material.unit },
  ]
}
