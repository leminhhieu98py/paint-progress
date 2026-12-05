import { useCallback, useEffect, useRef, useState } from 'react'
import { addDays, vtToday } from '../../../domain/vattu/dates'
import type { Asset, Batch, Movement, PendingPutAway, Request } from '../../../domain/vattu/types'
import { listAssets, listBatches, listMovements, listPendingPutAway, listRequests } from '../../../lib/vattuApi'

/** How far back "Nhập kho gần đây" reads the ledger. */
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

/**
 * What the Nhập kho screen reads besides the masters: the deliveries
 * waiting, their requests, the stored batches (B16) and asset codes, and
 * the recent ledger. `reload` after a write; only the last read lands.
 */
export function usePutAwayData(): { data: PutAwayData | null; error: string | null; reload: () => Promise<void> } {
  const [data, setData] = useState<PutAwayData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++latest.current
    try {
      const [pending, requests, batches, assets, movements] = await Promise.all([
        listPendingPutAway(), listRequests(), listBatches(), listAssets(),
        listMovements({ from: addDays(vtToday(), -RECENT_DAYS) }),
      ])
      if (mine === latest.current) {
        setData({ pending, requests, batches, assets, movements })
        setError(null)
      }
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void reload()
    return () => {
      // A read still in flight when the screen leaves never lands.
      latest.current += 1
    }
  }, [reload])

  return { data, error, reload }
}
