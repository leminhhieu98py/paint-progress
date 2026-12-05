import type { Location, UsageLocation, Warehouse } from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { compareVt } from '../components/vtCompare'

/**
 * The exports of Cấu hình's lists (final review I-2, VT-XLS): Kho & vị trí
 * as one row per location of each warehouse (a warehouse without any keeps
 * one row), Vị trí sử dụng one row each; both in their dropdown order.
 */

const status = (active: boolean) => (active ? 'Đang dùng' : 'Ngừng dùng')
const bySort = <T extends { sort: number; name: string }>(items: readonly T[]) =>
  [...items].sort((a, b) => a.sort - b.sort || compareVt(a.name, b.name))

export interface PlaceExportRow {
  key: string
  warehouse: Warehouse
  location: Location | null
}

export function placeExportRows(warehouses: readonly Warehouse[], locations: readonly Location[]): PlaceExportRow[] {
  return bySort(warehouses).flatMap((w): PlaceExportRow[] => {
    const own = bySort(locations.filter((l) => l.warehouseId === w.id))
    return own.length === 0
      ? [{ key: w.id, warehouse: w, location: null }]
      : own.map((l) => ({ key: l.id, warehouse: w, location: l }))
  })
}

export const PLACE_EXPORT_COLUMNS: VtExportColumn<PlaceExportRow>[] = [
  { header: 'Kho', value: (r) => r.warehouse.name, width: 24 },
  { header: 'Trạng thái kho', value: (r) => status(r.warehouse.active), width: 16 },
  { header: 'Vị trí', value: (r) => r.location?.name ?? null, width: 24 },
  { header: 'Trạng thái vị trí', value: (r) => (r.location === null ? null : status(r.location.active)), width: 18 },
]

export const usageExportRows = (items: readonly UsageLocation[]): UsageLocation[] => bySort(items)

export const USAGE_EXPORT_COLUMNS: VtExportColumn<UsageLocation>[] = [
  { header: 'Vị trí sử dụng', value: (r) => r.name, width: 30 },
  { header: 'Trạng thái', value: (r) => status(r.active), width: 16 },
]
