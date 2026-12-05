import { useEffect, useState } from 'react'
import {
  listAssetEvents, listAssets, listBatches, listBudgetLines, listDeliveries, listIssueLines, listIssues,
  listLineProgress, listMovements, listProjectFigures, listRequestLines, listRequests, listReturns, listStock,
} from '../../../lib/vattuApi'
import { onSessionEnd } from '../../../lib/sessionCache'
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

/** The last lists read this session (the pattern of `vtMasters`): forgotten when the session ends. */
let cached: TraceData | null = null
/** Bumped at the end of a session, so a read still in flight then never lands in the next one. */
let generation = 0

onSessionEnd(() => {
  generation += 1
  cached = null
})

/**
 * What Truy xuất reads besides the masters: the whole Vật tư record. The
 * volumes are a workshop's (hundreds of codes, a few thousand lines), so
 * every trace -- by code, project, batch or asset -- is filtered in the
 * browser rather than read row by row. Stale-while-revalidate: coming back
 * to the page shows the lists read before at once and reads them again
 * behind them; a failed re-read keeps what is shown.
 */
export function useTraceData(): { data: TraceData | null; error: string | null } {
  const [state, setState] = useState<{ data: TraceData | null; error: string | null }>(() => ({ data: cached, error: null }))
  useEffect(() => {
    let live = true
    const session = generation
    readTraceData().then(
      (data) => {
        if (session !== generation) return
        cached = data
        if (live) setState({ data, error: null })
      },
      (e: unknown) => {
        if (live) setState((s) => (s.data === null ? { data: null, error: (e as Error).message } : s))
      },
    )
    return () => {
      live = false
    }
  }, [])
  return state
}
