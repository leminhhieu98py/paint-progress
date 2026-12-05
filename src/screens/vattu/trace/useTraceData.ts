import { useEffect, useState } from 'react'
import {
  listAssetEvents, listAssets, listBatches, listBudgetLines, listDeliveries, listIssueLines, listIssues,
  listLineProgress, listMovements, listProjectFigures, listRequestLines, listRequests, listReturns, listStock,
} from '../../../lib/vattuApi'
import type { TraceData } from './traceModel'

/** Every list a trace needs, read together once (each paged past PostgREST's cap by its wrapper). */
async function readTraceData(): Promise<TraceData> {
  const [
    requests, lines, progress, deliveries, budgetLines, figures, stock, batches, movements, issues, issueLines, assets,
    assetEvents, returns,
  ] = await Promise.all([
    listRequests(), listRequestLines(), listLineProgress(), listDeliveries(), listBudgetLines(), listProjectFigures(),
    listStock(), listBatches(), listMovements(), listIssues(), listIssueLines(), listAssets(), listAssetEvents(),
    listReturns(),
  ])
  return {
    requests, lines, progress, deliveries, budgetLines, figures, stock, batches, movements, issues, issueLines, assets,
    assetEvents, returns,
  }
}

/**
 * What Truy xuất reads besides the masters: the whole Vật tư record, once
 * when the page opens. The volumes are a workshop's (hundreds of codes, a
 * few thousand lines), so every trace -- by code, project, batch or asset --
 * is filtered here in the browser rather than read row by row. Read-only:
 * nothing on this page writes, so nothing reads again.
 */
export function useTraceData(): { data: TraceData | null; error: string | null } {
  const [state, setState] = useState<{ data: TraceData | null; error: string | null }>({ data: null, error: null })
  useEffect(() => {
    let live = true
    readTraceData().then(
      (data) => { if (live) setState({ data, error: null }) },
      (e: unknown) => { if (live) setState({ data: null, error: (e as Error).message }) },
    )
    return () => {
      live = false
    }
  }, [])
  return state
}
