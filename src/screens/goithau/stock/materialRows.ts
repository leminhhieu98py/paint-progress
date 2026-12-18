import { computedPlans, materialPlans } from '../../../domain/goithau/paint'
import { materialTableRows, type GtMaterialTableRow } from '../../../domain/goithau/stock'
import type { GtMaterial, GtPaintSystem, GtStockRow } from '../../../domain/goithau/types'

/**
 * The rows of «Bảng vật tư» (R8-VT-2) as the Vật tư tab and Tổng quan show
 * them: the plans computed from the paint systems over the leaves' current
 * areas, through `materialPlans` only (AC-9) -- the computed / override
 * split for the admin alone.
 */
export function materialRowsOf(input: {
  materials: GtMaterial[]
  systems: GtPaintSystem[]
  stock: GtStockRow[]
  /** Each leaf's current area (m²). */
  leafArea: Map<string, number>
  /** The package's thinner norm (`pkg.thinnerNormPct`). */
  packageNormPct: number
  /** seePlanSplit. */
  isAdmin: boolean
}): GtMaterialTableRow[] {
  const computed = computedPlans({
    systems: input.systems, materials: input.materials, leafArea: input.leafArea, packageNormPct: input.packageNormPct,
  })
  return materialTableRows(input.materials, input.stock, materialPlans(input.materials, computed, input.isAdmin))
}
