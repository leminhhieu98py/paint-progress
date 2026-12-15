import { App } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useGtPackage } from './usePackageData'

/**
 * One tab's own rows of the open package (R3-LOAD): P2/P3 data never joins
 * the core read, each tab reads its slice lazily through `load`. The latest
 * `load` is used, but only the package (and `enabled`) starts a read, so an
 * inline loader is safe. The P1 seq guard
 * (PackageDataProvider): only the latest read lands, and a slice is kept with
 * the package it is for, so another package's rows never show (a switch
 * starts from null). `reload()` keeps the slice on screen until the new one
 * arrives and says a failure with `message.error`; a failed read with no
 * slice of the package on screen (the first, or a reload that overtook it)
 * is `error`. Disabled, nothing is read and the slice is null.
 */
export function useGtSlice<T>(
  load: (packageId: string) => Promise<T>,
  enabled = true,
): { data: T | null; error: string | null; reload: () => Promise<void> } {
  const { message } = App.useApp()
  const packageId = useGtPackage().data.pkg.id
  const [read, setRead] = useState<{ id: string; data: T | null; error: string | null } | null>(null)
  const seqRef = useRef(0)
  const loadRef = useRef(load)
  // The package whose slice is on screen (a read of it landed), null after a failed first read.
  const landedRef = useRef<string | null>(null)
  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    if (!enabled) return
    let live = true
    const seq = ++seqRef.current
    loadRef.current(packageId).then(
      (data) => {
        if (!live || seq !== seqRef.current) return
        landedRef.current = packageId
        setRead({ id: packageId, data, error: null })
      },
      (e: unknown) => {
        if (!live || seq !== seqRef.current) return
        landedRef.current = null
        setRead({ id: packageId, data: null, error: (e as Error).message })
      },
    )
    return () => {
      live = false
    }
  }, [packageId, enabled])

  /** For a tab that has just written: the slice stays up, a failed refresh is said, not hidden. */
  const reload = useCallback(async () => {
    if (!enabled) return
    const seq = ++seqRef.current
    try {
      const data = await loadRef.current(packageId)
      // Dropped when a later read has started meanwhile (another reload, or another package).
      if (seq !== seqRef.current) return
      landedRef.current = packageId
      setRead({ id: packageId, data, error: null })
    } catch (e) {
      if (seq !== seqRef.current) return
      const error = (e as Error).message
      // With a slice of this package on screen it stays and the failure is said; without one, it is the error.
      if (landedRef.current === packageId) message.error(error)
      else setRead({ id: packageId, data: null, error })
    }
  }, [packageId, enabled, message])

  const mine = enabled && read?.id === packageId ? read : null
  return { data: mine?.data ?? null, error: mine?.error ?? null, reload }
}
