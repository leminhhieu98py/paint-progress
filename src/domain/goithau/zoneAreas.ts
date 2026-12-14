import { prorateCellAreas } from '../geometry'
import { roundSharesToTotal } from '../rounding'
import { GT_MSG } from './messages'
import type { GtEditorZone } from './types'

/**
 * "Chia theo diện tích vẽ" for one item (GT-DRW-6): the zones whose m² was
 * typed keep it; the item's other zones share what is left of `totalM2` by
 * their drawn area, rounded to 2 decimals so the shares add up to the
 * remainder exactly. Zones of other items are untouched.
 */
export function prorateItemZones<T extends GtEditorZone>(zones: T[], itemId: string, totalM2: number): T[] {
  const mine = zones.filter((z) => z.itemId === itemId)
  const manual = mine.filter((z) => z.areaManual).reduce((sum, z) => sum + z.areaM2, 0)
  const remainder = Math.round((totalM2 - manual) * 100) / 100
  if (remainder < 0) throw new Error(GT_MSG.prorateBelowManual)
  const shared = mine.filter((z) => !z.areaManual)
  if (shared.length === 0) return zones
  const rounded = roundSharesToTotal(prorateCellAreas(remainder, shared).map((z) => z.areaM2), remainder, 0.01)
  const areaOf = new Map(shared.map((z, i) => [z, rounded[i]]))
  return zones.map((z) => (areaOf.has(z) ? { ...z, areaM2: areaOf.get(z)! } : z))
}
