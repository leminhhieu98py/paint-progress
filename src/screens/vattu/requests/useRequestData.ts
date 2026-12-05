import { useCallback, useEffect, useRef, useState } from 'react'
import { listDeliveries, listLineProgress, listRequestLines, listRequests } from '../../../lib/vattuApi'
import type { RequestData } from './requestRows'

/** The four lists, read together (each paged past PostgREST's cap by its wrapper). */
async function readRequestData(): Promise<RequestData> {
  const [requests, lines, progress, deliveries] = await Promise.all([
    listRequests(), listRequestLines(), listLineProgress(), listDeliveries(),
  ])
  return { requests, lines, progress, deliveries }
}

/**
 * The requests, their lines, the lines' progress and the deliveries.
 * `reload` after a write; only the last read lands, and a read that fails
 * keeps the lists read before.
 */
export function useRequestData(): {
  data: RequestData | null
  loading: boolean
  error: string | null
  reload: () => Promise<void>
} {
  const [data, setData] = useState<RequestData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const mounted = useRef(true)

  /** The answer of read `mine`, kept only when it is the last one and the screen is still there. */
  const land = useCallback((mine: number, answer: { data: RequestData } | { error: string }) => {
    if (!mounted.current || mine !== latest.current) return
    if ('data' in answer) {
      setData(answer.data)
      setError(null)
    } else {
      setError(answer.error)
    }
    setLoading(false)
  }, [])

  const read = useCallback((): Promise<void> => {
    const mine = ++latest.current
    return readRequestData().then(
      (d) => land(mine, { data: d }),
      (e: unknown) => land(mine, { error: (e as Error).message }),
    )
  }, [land])

  const reload = useCallback(async () => {
    setLoading(true)
    await read()
  }, [read])

  useEffect(() => {
    mounted.current = true
    // `loading` starts true: the first read sets nothing before its answer.
    void read()
    return () => {
      mounted.current = false
    }
  }, [read])

  return { data, loading, error, reload }
}
