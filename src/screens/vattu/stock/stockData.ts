import { useCallback, useEffect, useRef, useState } from 'react'
import type { Asset, Batch, LineProgress, ProjectFigures, RequestLine, StockRow } from '../../../domain/vattu/types'
import {
  listAssets, listBatches, listLineProgress, listProjectFigures, listRequestLines, listStock,
} from '../../../lib/vattuApi'

export interface StockData {
  stock: StockRow[]
  batches: Batch[]
  assets: Asset[]
  lines: RequestLine[]
  progress: LineProgress[]
  figures: ProjectFigures[]
}

/**
 * What Tồn kho reads besides the masters: the stock rows and batches, the
 * assets (in stock, Chờ sửa, thanh lý), the request lines and their progress
 * (B37), the project figures (Còn thiếu, Đã cấp phát, Theo dự án). `reload`
 * after a write; only the last read lands.
 */
export function useStockData(): { data: StockData | null; error: string | null; reload: () => Promise<void> } {
  const [data, setData] = useState<StockData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++latest.current
    try {
      const [stock, batches, assets, lines, progress, figures] = await Promise.all([
        listStock(), listBatches(), listAssets(), listRequestLines(), listLineProgress(), listProjectFigures(),
      ])
      if (mine === latest.current) {
        setData({ stock, batches, assets, lines, progress, figures })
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
