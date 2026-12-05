import { useCallback, useEffect, useRef, useState } from 'react'
import type { Asset, AssetEvent, Return } from '../../../domain/vattu/types'
import { listAssetEvents, listAssets, listReturns } from '../../../lib/vattuApi'

/** The register and, for the screen that shows them, every asset event and return. */
export interface AssetData {
  assets: Asset[]
  events: AssetEvent[]
  returns: Return[]
}

async function readAssetData(withHistory: boolean): Promise<AssetData> {
  if (!withHistory) return { assets: await listAssets(), events: [], returns: [] }
  const [assets, events, returns] = await Promise.all([listAssets(), listAssetEvents(), listReturns()])
  return { assets, events, returns }
}

/**
 * The assets (and with `withHistory` their events and returns), each list
 * paged past PostgREST's cap by its wrapper. `reload` after a write; only
 * the last read lands, and a read that fails keeps the lists read before.
 */
export function useAssetData(withHistory: boolean): {
  data: AssetData | null
  loading: boolean
  error: string | null
  reload: () => Promise<void>
} {
  const [data, setData] = useState<AssetData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const mounted = useRef(true)

  const land = useCallback((mine: number, answer: { data: AssetData } | { error: string }) => {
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
    return readAssetData(withHistory).then(
      (d) => land(mine, { data: d }),
      (e: unknown) => land(mine, { error: (e as Error).message }),
    )
  }, [land, withHistory])

  const reload = useCallback(async () => {
    setLoading(true)
    await read()
  }, [read])

  useEffect(() => {
    mounted.current = true
    void read()
    return () => {
      mounted.current = false
    }
  }, [read])

  return { data, loading, error, reload }
}
