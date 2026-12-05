import type { Asset, Batch, LineProgress, ProjectFigures, RequestLine, StockRow } from '../../../domain/vattu/types'
import {
  listAssets, listBatches, listLineProgress, listProjectFigures, listRequestLines, listStock,
} from '../../../lib/vattuApi'
import { useLoaded } from './useLoaded'

export interface StockData {
  stock: StockRow[]
  batches: Batch[]
  assets: Asset[]
  lines: RequestLine[]
  progress: LineProgress[]
  figures: ProjectFigures[]
}

async function readStockData(): Promise<StockData> {
  const [stock, batches, assets, lines, progress, figures] = await Promise.all([
    listStock(), listBatches(), listAssets(), listRequestLines(), listLineProgress(), listProjectFigures(),
  ])
  return { stock, batches, assets, lines, progress, figures }
}

/**
 * What Tồn kho reads besides the masters: the stock rows and batches, the
 * assets (in stock, Chờ sửa, thanh lý), the request lines and their progress
 * (B37), the project figures (Còn thiếu, Đã cấp phát, Theo dự án). `reload`
 * after a write.
 */
export function useStockData(): { data: StockData | null; error: string | null; reload: () => Promise<void> } {
  return useLoaded(readStockData)
}
