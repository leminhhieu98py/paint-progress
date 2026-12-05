import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The answer of `read`, read on mount and again whenever `read` changes
 * (keep it stable: module scope or useCallback). `reload` after a write;
 * only the last read lands, never after the screen has left, and a read
 * that fails keeps what was read before.
 */
export function useLoaded<T>(read: () => Promise<T>): { data: T | null; error: string | null; reload: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const mounted = useRef(true)

  const land = useCallback((mine: number, answer: { data: T } | { error: string }) => {
    if (!mounted.current || mine !== latest.current) return
    if ('data' in answer) {
      setData(answer.data)
      setError(null)
    } else {
      setError(answer.error)
    }
  }, [])

  const reload = useCallback((): Promise<void> => {
    const mine = ++latest.current
    return read().then(
      (d) => land(mine, { data: d }),
      (e: unknown) => land(mine, { error: (e as Error).message }),
    )
  }, [read, land])

  useEffect(() => {
    mounted.current = true
    void reload()
    return () => {
      mounted.current = false
    }
  }, [reload])

  return { data, error, reload }
}
