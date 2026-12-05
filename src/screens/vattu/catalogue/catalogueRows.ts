import { GROUP_LABEL } from '../../../domain/vattu/format'
import type { Material, MaterialGroup, StockRow } from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'

/** The Trạng thái filter (CAT-1): Đang sử dụng by default. */
export type StatusFilter = 'active' | 'inactive' | 'all'

export interface CatalogueFilters {
  search: string
  group: MaterialGroup | null
  status: StatusFilter
}

export const DEFAULT_FILTERS: CatalogueFilters = { search: '', group: null, status: 'active' }

export const STATUS_LABEL = { active: 'Đang sử dụng', inactive: 'Ngừng sử dụng' } as const

/** A row of the Danh mục table: the material and its workshop stock (Tồn xưởng). */
export interface CatalogueRowView {
  material: Material
  stock: number
}

/** Σ quantity of every stock row, by material. */
export function stockByMaterial(stock: readonly StockRow[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const s of stock) out.set(s.materialId, (out.get(s.materialId) ?? 0) + s.qty)
  return out
}

/** The table's rows under the filters, by code: search on code and name, tone-insensitive. */
export function filterCatalogue(
  materials: readonly Material[],
  stock: Map<string, number>,
  f: CatalogueFilters,
): CatalogueRowView[] {
  return materials
    .filter((m) => (f.group === null || m.grp === f.group)
      && (f.status === 'all' || m.active === (f.status === 'active'))
      && matchesSearch(`${m.code} ${m.name}`, f.search))
    .sort((a, b) => compareVt(a.code, b.code))
    .map((material) => ({ material, stock: stock.get(material.id) ?? 0 }))
}

const yesNo = (v: boolean) => (v ? 'Có' : 'Không')

/** The export of the filtered table (CAT-4), with "Có ảnh" for the image. */
export const CATALOGUE_EXPORT_COLUMNS: VtExportColumn<CatalogueRowView>[] = [
  { header: 'Mã VTTB', value: (r) => r.material.code, width: 18 },
  { header: 'Tên TTTB', value: (r) => r.material.name, width: 40 },
  { header: 'Phân loại', value: (r) => GROUP_LABEL[r.material.grp] },
  { header: 'Đơn vị', value: (r) => r.material.unit },
  { header: 'Quy cách', value: (r) => r.material.spec, width: 24 },
  { header: 'Đơn giá', value: (r) => r.material.unitPrice },
  { header: 'Tồn đầu', value: (r) => r.material.openingQty },
  { header: 'Tồn xưởng', value: (r) => r.stock },
  { header: 'Ngưỡng cảnh báo', value: (r) => r.material.warnThreshold },
  { header: 'Quản lý theo Batch', value: (r) => yesNo(r.material.batchTracked) },
  { header: 'Trạng thái', value: (r) => (r.material.active ? STATUS_LABEL.active : STATUS_LABEL.inactive), width: 16 },
  { header: 'Có ảnh', value: (r) => yesNo(r.material.imagePath !== null) },
]
