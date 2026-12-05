import type { StatusTone } from '../../../components/StatusPill'
import { daysBetween } from '../../../domain/vattu/dates'
import { ASSET_STATUS_LABEL, CONDITION_LABEL } from '../../../domain/vattu/format'
import type {
  Asset, AssetEvent, AssetEventKind, AssetStatus, DayKey, Location, Material, Return, ReturnCondition, VtProject,
  Warehouse,
} from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'

/** What the rows are built from: the masters the register names things by. */
export interface AssetMasters {
  materials: readonly Material[]
  projects: readonly VtProject[]
  warehouses: readonly Warehouse[]
  locations: readonly Location[]
}

export const ASSET_STATUSES: readonly AssetStatus[] = ['in_stock', 'issued', 'repair', 'disposed']

export const ASSET_STATUS_TONE: Record<AssetStatus, StatusTone> = {
  in_stock: 'ok',
  issued: 'info',
  repair: 'warn',
  disposed: 'off',
}

export const RETURN_CONDITIONS: readonly ReturnCondition[] = ['new', 'used', 'good', 'damaged', 'disposed']

export const CONDITION_TONE: Record<ReturnCondition, StatusTone> = {
  new: 'ok',
  used: 'ok',
  good: 'ok',
  damaged: 'warn',
  disposed: 'off',
}

export const EVENT_LABEL: Record<AssetEventKind, string> = {
  register: 'Đăng ký',
  issue: 'Cấp phát',
  return: 'Hoàn trả',
  repair_done: 'Sửa xong',
  dispose: 'Thanh lý',
  transfer: 'Chuyển kho',
  edit: 'Sửa thông tin',
  issue_cancel: 'Huỷ cấp phát',
  return_cancel: 'Huỷ phiếu trả',
  deactivate: 'Huỷ đăng ký',
}

/**
 * The order of events written in one transaction -- they share their
 * created_at -- which is the order they happened in: an imported
 * registration before its issue and return, a return before its Thanh lý,
 * and a cancel before the event that replaces it (an admin's edit of an
 * issue cancels the old line, then issues anew).
 */
const KIND_RANK: Record<AssetEventKind, number> = {
  register: 0,
  edit: 1,
  transfer: 2,
  issue_cancel: 3,
  issue: 4,
  return_cancel: 5,
  return: 6,
  dispose: 7,
  repair_done: 8,
  deactivate: 9,
}

/** "Lạc Đà Vàng (LDV)" (RLP-01); null without a project. */
export function projectLabel(p: VtProject | null | undefined): string | null {
  return p ? `${p.name} (${p.code})` : null
}

/** "Kho A / Kệ 1", or the warehouse alone (CR-5); null without a warehouse. */
export function placeLabel(m: Pick<AssetMasters, 'warehouses' | 'locations'>, warehouseId: string | null, locationId: string | null): string | null {
  if (warehouseId === null) return null
  const w = m.warehouses.find((x) => x.id === warehouseId)?.name ?? null
  const l = locationId === null ? null : (m.locations.find((x) => x.id === locationId)?.name ?? null)
  if (w === null) return null
  return l === null ? w : `${w} / ${l}`
}

/** A row of the register: the asset and what it is named by. */
export interface AssetRowView {
  asset: Asset
  material: Material | null
  project: VtProject | null
  projectLabel: string | null
  place: string | null
  /** Days past its Hạn trả while still issued (R-MMTBDUE); null when not overdue. */
  overdueDays: number | null
}

/**
 * The register (AST-1): the active assets by Mã quản lý -- a deactivated
 * registration (CR-11) is gone from it -- each with its material, project,
 * place and how many days it is past its Hạn trả.
 */
export function buildAssetRows(assets: readonly Asset[], m: AssetMasters, today: DayKey): AssetRowView[] {
  const materials = new Map(m.materials.map((x) => [x.id, x]))
  const projects = new Map(m.projects.map((x) => [x.id, x]))
  return assets
    .filter((a) => a.active)
    .sort((a, b) => compareVt(a.mgmtCode, b.mgmtCode))
    .map((a) => {
      const project = a.projectId === null ? null : (projects.get(a.projectId) ?? null)
      const overdue = a.status === 'issued' && a.returnDueOn !== null && a.returnDueOn < today
      return {
        asset: a,
        material: a.materialId === null ? null : (materials.get(a.materialId) ?? null),
        project,
        projectLabel: projectLabel(project),
        place: placeLabel(m, a.warehouseId, a.locationId),
        overdueDays: overdue ? daysBetween(a.returnDueOn as DayKey, today) : null,
      }
    })
}

/** The tag of an issued asset past its Hạn trả. */
export const overdueText = (days: number) => `Quá hạn ${days} ngày`

/** The quick filter of the register: past the Hạn trả, or without a Mã VTTB (B8). */
export type AssetQuick = 'all' | 'overdue' | 'noMaterial'

export interface AssetFilters {
  search: string
  status: AssetStatus | null
  materialId: string | null
  /** The holder's name as stored (a snapshot, B2). */
  holder: string | null
  projectId: string | null
  warehouseId: string | null
  quick: AssetQuick
}

export const NO_ASSET_FILTERS: AssetFilters = {
  search: '', status: null, materialId: null, holder: null, projectId: null, warehouseId: null, quick: 'all',
}

export function filterAssets(rows: readonly AssetRowView[], f: AssetFilters): AssetRowView[] {
  return rows.filter(({ asset: a, material, overdueDays }) => (f.status === null || a.status === f.status)
    && (f.materialId === null || a.materialId === f.materialId)
    && (f.holder === null || a.holder?.name === f.holder)
    && (f.projectId === null || a.projectId === f.projectId)
    && (f.warehouseId === null || a.warehouseId === f.warehouseId)
    && (f.quick !== 'overdue' || overdueDays !== null)
    && (f.quick !== 'noMaterial' || a.materialId === null)
    && matchesSearch(
      [a.mgmtCode, a.name, a.fullName, a.model, a.maker, material?.code, material?.name].filter(Boolean).join(' '),
      f.search,
    ))
}

export function assetFilterCount(f: AssetFilters): number {
  return (f.search.trim() === '' ? 0 : 1) + [f.status, f.materialId, f.holder, f.projectId, f.warehouseId]
    .filter((v) => v !== null).length + (f.quick === 'all' ? 0 : 1)
}

export function statusCounts(rows: readonly AssetRowView[]): Record<AssetStatus, number> {
  const out: Record<AssetStatus, number> = { in_stock: 0, issued: 0, repair: 0, disposed: 0 }
  for (const r of rows) out[r.asset.status] += 1
  return out
}

/** The holders the register names, for the Người giữ filter. */
export function holderNames(rows: readonly AssetRowView[]): string[] {
  const names = new Set<string>()
  for (const r of rows) if (r.asset.holder !== null) names.add(r.asset.holder.name)
  return [...names].sort(compareVt)
}

/**
 * An asset's events, the newest first: by when they were written (a
 * backdated return recorded after a cancel is still the newer), then by
 * kind within one transaction, then by their day.
 */
export function sortEvents(events: readonly AssetEvent[]): AssetEvent[] {
  return [...events].sort((a, b) => b.createdAt.localeCompare(a.createdAt)
    || KIND_RANK[b.kind] - KIND_RANK[a.kind]
    || b.eventOn.localeCompare(a.eventOn)
    || b.id.localeCompare(a.id))
}

/** A row of Phiếu trả: the return, its asset and what they are named by. */
export interface ReturnRowView {
  ret: Return
  asset: Asset | null
  material: Material | null
  projectLabel: string | null
  place: string | null
}

/** Every return, the newest first. */
export function buildReturnRows(returns: readonly Return[], assets: readonly Asset[], m: AssetMasters): ReturnRowView[] {
  const byId = new Map(assets.map((a) => [a.id, a]))
  const materials = new Map(m.materials.map((x) => [x.id, x]))
  const projects = new Map(m.projects.map((x) => [x.id, x]))
  return [...returns]
    .sort((a, b) => b.returnedOn.localeCompare(a.returnedOn) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .map((ret) => {
      const asset = byId.get(ret.assetId) ?? null
      return {
        ret,
        asset,
        material: asset?.materialId ? (materials.get(asset.materialId) ?? null) : null,
        projectLabel: projectLabel(ret.projectId === null ? null : projects.get(ret.projectId)),
        place: placeLabel(m, ret.warehouseId, ret.locationId),
      }
    })
}

/** Phiếu trả in force (default), the cancelled ones, or all. */
export type ReturnState = 'active' | 'cancelled' | 'all'

export interface ReturnFilters {
  search: string
  projectId: string | null
  condition: ReturnCondition | null
  state: ReturnState
}

export const NO_RETURN_FILTERS: ReturnFilters = { search: '', projectId: null, condition: null, state: 'active' }

export function filterReturns(rows: readonly ReturnRowView[], f: ReturnFilters): ReturnRowView[] {
  return rows.filter(({ ret, asset, material }) => (f.state === 'all' || ret.cancelled === (f.state === 'cancelled'))
    && (f.projectId === null || ret.projectId === f.projectId)
    && (f.condition === null || ret.condition === f.condition)
    && matchesSearch(
      [asset?.mgmtCode, asset?.name, material?.code, ret.repairSlipNo, ret.returner?.name].filter(Boolean).join(' '),
      f.search,
    ))
}

export function returnFilterCount(f: ReturnFilters): number {
  return (f.search.trim() === '' ? 0 : 1) + (f.projectId === null ? 0 : 1) + (f.condition === null ? 0 : 1)
    + (f.state === 'active' ? 0 : 1)
}

/** B12: the returns in force split into Tốt (Mới, Đã sử dụng, Tốt), Chờ sửa and Thanh lý. */
export function returnSplit(rows: readonly ReturnRowView[]): { good: number; repair: number; disposed: number } {
  const out = { good: 0, repair: 0, disposed: 0 }
  for (const { ret } of rows) {
    if (ret.cancelled) continue
    if (ret.condition === 'damaged') out.repair += 1
    else if (ret.condition === 'disposed') out.disposed += 1
    else out.good += 1
  }
  return out
}

const yesNo = (v: boolean) => (v ? 'Có' : 'Không')

/** A day as an Excel date cell: `vtDayCell`, handed in by the export, which is loaded only then. */
type DayCell = (day: DayKey | null) => Date | null

/** The export of the filtered register (VT-XLS). */
export const assetExportColumns = (day: DayCell): VtExportColumn<AssetRowView>[] => [
  { header: 'Mã quản lý', value: (r) => r.asset.mgmtCode, width: 18 },
  { header: 'Mã VTTB', value: (r) => r.material?.code ?? null, width: 16 },
  { header: 'Tên', value: (r) => r.asset.name, width: 32 },
  { header: 'Tên đầy đủ', value: (r) => r.asset.fullName, width: 32 },
  { header: 'Model', value: (r) => r.asset.model },
  { header: 'Hãng', value: (r) => r.asset.maker },
  { header: 'Đơn vị', value: (r) => r.asset.unit },
  { header: 'Trạng thái', value: (r) => ASSET_STATUS_LABEL[r.asset.status], width: 14 },
  { header: 'Người giữ', value: (r) => r.asset.holder?.name ?? null, width: 24 },
  { header: 'Dự án', value: (r) => r.projectLabel, width: 28 },
  { header: 'Kho / Vị trí', value: (r) => r.place, width: 24 },
  { header: 'Hạn trả', value: (r) => day(r.asset.returnDueOn) },
  { header: 'Quá hạn (ngày)', value: (r) => r.overdueDays },
  { header: 'Tổ sử dụng', value: (r) => r.asset.team, width: 20 },
  { header: 'Bộ phận', value: (r) => r.asset.dept, width: 20 },
  { header: 'Ghi chú', value: (r) => r.asset.remark, width: 30 },
]

/** The export of the filtered Phiếu trả (VT-XLS). */
export const returnExportColumns = (day: DayCell): VtExportColumn<ReturnRowView>[] => [
  { header: 'Ngày trả', value: (r) => day(r.ret.returnedOn) },
  { header: 'Mã quản lý', value: (r) => r.asset?.mgmtCode ?? null, width: 18 },
  { header: 'Tên', value: (r) => r.asset?.name ?? null, width: 32 },
  { header: 'Mã VTTB', value: (r) => r.material?.code ?? null, width: 16 },
  { header: 'Dự án', value: (r) => r.projectLabel, width: 28 },
  { header: 'Người trả', value: (r) => r.ret.returner?.name ?? null, width: 24 },
  { header: 'Người tiếp nhận', value: (r) => r.ret.receiver?.name ?? null, width: 24 },
  { header: 'Tình trạng', value: (r) => CONDITION_LABEL[r.ret.condition], width: 24 },
  { header: 'Kho / Vị trí', value: (r) => r.place, width: 24 },
  { header: 'Ghi chú hư hỏng', value: (r) => r.ret.damageNote, width: 30 },
  { header: 'Số phiếu sửa chữa', value: (r) => r.ret.repairSlipNo, width: 18 },
  { header: 'Có file', value: (r) => yesNo(r.ret.repairFilePath !== null) },
  { header: 'Đã huỷ', value: (r) => yesNo(r.ret.cancelled) },
]
