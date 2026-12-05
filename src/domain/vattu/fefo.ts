import type { Batch, DayKey, StockPick, StockRow } from './types'

/**
 * The stock row a Cấp phát line takes from by default (BAT-2, C21, B23,
 * B35): first expiry first out, ties to the earliest put-away (FIFO).
 * Expired batches are still stock but never the default -- picking one
 * needs the BAT-3 confirmation.
 */

/** A stock row of the material that holds stock, with its batch's expiry. */
export interface FefoCandidate extends StockPick {
  qty: number
  expiryDate: DayKey | null
  firstInOn: DayKey | null
}

/** The rows of `materialId` with stock above 0, in the order given. */
export function fefoCandidates(materialId: string, stock: StockRow[], batches: Map<string, Batch>): FefoCandidate[] {
  return stock
    .filter((s) => s.materialId === materialId && s.qty > 0)
    .map((s) => ({
      warehouseId: s.warehouseId,
      locationId: s.locationId,
      batchId: s.batchId,
      qty: s.qty,
      expiryDate: s.batchId === null ? null : (batches.get(s.batchId)?.expiryDate ?? null),
      firstInOn: s.firstInOn,
    }))
}

/** Expired: the expiry day is before today (the expiry day itself is still good). */
export function isExpired(expiry: DayKey | null, today: DayKey): boolean {
  return expiry !== null && expiry < today
}

export interface FefoResult {
  pick: FefoCandidate | null
  /** The workshop's best row when it sits in another warehouse and expires strictly earlier ("Lô hết hạn sớm hơn đang ở <kho>"). */
  earlierElsewhere: FefoCandidate | null
}

/** Ascending, a missing value last. */
function cmpNullLast(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

/** Ascending, a missing value first (a location-less row before located ones). */
function cmpNullFirst(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return -1
  if (b === null) return 1
  return a < b ? -1 : 1
}

function fefoOrder(a: FefoCandidate, b: FefoCandidate): number {
  return cmpNullLast(a.expiryDate, b.expiryDate)
    || cmpNullLast(a.firstInOn, b.firstInOn)
    || cmpNullFirst(a.warehouseId, b.warehouseId)
    || cmpNullFirst(a.locationId, b.locationId)
    || cmpNullFirst(a.batchId, b.batchId)
}

/**
 * The default row. Batch rows: the earliest non-expired expiry, workshop-wide
 * when no warehouse is chosen, else within that warehouse, with the
 * workshop's best reported when it expires strictly earlier elsewhere.
 * Rows without batches: the single row there is (of the chosen warehouse,
 * when one is), else none -- the user picks (ISS-1).
 */
export function fefoDefault(cands: FefoCandidate[], today: DayKey, warehouseId?: string | null): FefoResult {
  const chosen = warehouseId ?? null
  const batched = cands.filter((c) => c.batchId !== null)
  if (batched.length === 0) {
    const here = chosen === null ? cands : cands.filter((c) => c.warehouseId === chosen)
    return { pick: here.length === 1 ? here[0] : null, earlierElsewhere: null }
  }
  const usable = batched.filter((c) => !isExpired(c.expiryDate, today)).sort(fefoOrder)
  const best = usable[0] ?? null
  if (chosen === null) return { pick: best, earlierElsewhere: null }
  const pick = usable.find((c) => c.warehouseId === chosen) ?? null
  const earlier = best !== null && best.warehouseId !== chosen
    && (pick === null || cmpNullLast(best.expiryDate, pick.expiryDate) < 0)
  return { pick, earlierElsewhere: earlier ? best : null }
}
