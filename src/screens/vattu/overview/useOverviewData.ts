import { useEffect, useState } from 'react'
import type {
  Asset, Batch, LineProgress, ProjectFigures, Request, RequestLine, StockRow,
} from '../../../domain/vattu/types'
import {
  listAssets, listBatches, listLineProgress, listProjectFigures, listRequestLines, listRequests, listStock,
} from '../../../lib/vattuApi'

export interface OverviewRows {
  /** All-time figures: totals and alerts are not time-bound. */
  figures: ProjectFigures[]
  requests: Request[]
  lines: RequestLine[]
  progress: LineProgress[]
  stock: StockRow[]
  batches: Batch[]
  assets: Asset[]
}

/**
 * What Tổng quan reads besides the masters, once, side by side. Tổng quan
 * writes nothing, so it never reads again while open.
 */
export function useOverviewData(): { rows: OverviewRows | null; error: string | null } {
  const [rows, setRows] = useState<OverviewRows | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    Promise.all([
      listProjectFigures(), listRequests(), listRequestLines(), listLineProgress(), listStock(), listBatches(), listAssets(),
    ]).then(
      ([figures, requests, lines, progress, stock, batches, assets]) => {
        if (live) setRows({ figures, requests, lines, progress, stock, batches, assets })
      },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [])
  return { rows, error }
}
