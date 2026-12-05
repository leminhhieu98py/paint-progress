import { addDays, vtToday } from '../../../domain/vattu/dates'
import type { Asset, Batch, Movement, PendingPutAway, Request } from '../../../domain/vattu/types'
import { listAssets, listBatches, listMovements, listPendingPutAway, listRequests } from '../../../lib/vattuApi'
import { useLoaded } from '../stock/useLoaded'

/** How far back the "gần đây" lists read the ledger. */
export const RECENT_DAYS = 30

export interface PutAwayData {
  pending: PendingPutAway[]
  requests: Request[]
  batches: Batch[]
  /** Their Mã quản lý are taken (CR-11). */
  assets: Asset[]
  /** Movements of the last RECENT_DAYS days. */
  movements: Movement[]
}

async function readPutAwayData(): Promise<PutAwayData> {
  const [pending, requests, batches, assets, movements] = await Promise.all([
    listPendingPutAway(), listRequests(), listBatches(), listAssets(),
    listMovements({ from: addDays(vtToday(), -RECENT_DAYS) }),
  ])
  return { pending, requests, batches, assets, movements }
}

/**
 * What the Nhập kho screens read besides the masters: the deliveries
 * waiting, their requests, the stored batches (B16) and asset codes, and
 * the recent ledger. `reload` after a write.
 */
export function usePutAwayData(): { data: PutAwayData | null; error: string | null; reload: () => Promise<void> } {
  return useLoaded(readPutAwayData)
}
