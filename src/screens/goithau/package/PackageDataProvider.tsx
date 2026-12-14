import { App, Spin } from 'antd'
import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Outlet, useParams } from 'react-router-dom'
import { CopyrightPage } from '../../../components/Copyright'
import { EmptyState } from '../../../components/EmptyState'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPackageData } from '../../../domain/goithau/types'
import { loadPackageData } from '../../../lib/goithauApi/packages'
import { gtSignedUrls } from '../../../lib/goithauApi/storage'
import { GtNotFound } from '../GtGate'
import { GtShellContext } from '../gtShell'
import { GtPackageContext, derivePackage, type GtPackageContextValue } from './usePackageData'

/** A package id is a uuid; anything else in its place is an address that does not exist. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Loaded {
  data: GtPackageData
  urls: Record<string, string>
}

/** The package's rows and a signed URL for every drawing that has an image. */
async function readPackage(packageId: string): Promise<Loaded> {
  const data = await loadPackageData(packageId)
  const withImage = data.drawings.filter((d) => d.imagePath !== null)
  const signed = withImage.length === 0
    ? new Map<string, string>()
    : await gtSignedUrls(withImage.map((d) => d.imagePath as string))
  const urls: Record<string, string> = {}
  for (const d of withImage) {
    const url = signed.get(d.imagePath as string)
    if (url !== undefined) urls[d.id] = url
  }
  return { data, urls }
}

/**
 * `/goi-thau/:packageId` (contract §6.1): reads the package once for all its
 * pages and hands it down (GtPackageContext). A package that does not exist
 * or that the caller cannot read is the not-found page -- RLS answers both
 * the same, and so does the screen. A reload keeps the pages up and swaps
 * the rows in when they arrive.
 */
export function PackageDataProvider() {
  const { message } = App.useApp()
  const { packageId = '' } = useParams()
  const valid = UUID.test(packageId)
  // Each read is kept with the package it is for, so another package's rows never show for a frame.
  const [read, setRead] = useState<{ id: string; loaded: Loaded | null; error: string | null } | null>(null)
  const mine = read?.id === packageId ? read : null
  const loaded = mine?.loaded ?? null
  const error = mine?.error ?? null
  useEffect(() => {
    if (!valid) return
    let live = true
    readPackage(packageId).then(
      (next) => { if (live) setRead({ id: packageId, loaded: next, error: null }) },
      (e: unknown) => { if (live) setRead({ id: packageId, loaded: null, error: (e as Error).message }) },
    )
    return () => {
      live = false
    }
  }, [valid, packageId])

  /** For a page that has just written: its pages stay up, a failed refresh is said, not hidden. */
  const reload = useCallback(async () => {
    try {
      const next = await readPackage(packageId)
      // Dropped when the page has moved on to another package meanwhile.
      setRead((r) => (r?.id === packageId ? { id: packageId, loaded: next, error: null } : r))
    } catch (e) {
      message.error((e as Error).message)
    }
  }, [packageId, message])

  const value = useMemo<GtPackageContextValue | null>(() => {
    if (loaded === null) return null
    return { data: loaded.data, urls: loaded.urls, ...derivePackage(loaded.data), reload }
  }, [loaded, reload])

  // The shell's package tabs follow a package that was read (and leave with it).
  const { setPackageReady } = useContext(GtShellContext)
  const ready = value !== null
  useEffect(() => {
    if (!ready) return
    setPackageReady(true)
    return () => setPackageReady(false)
  }, [ready, setPackageReady])

  if (!valid || (value === null && error === GT_MSG.packageNotFound)) return <GtNotFound />
  if (value === null && error !== null) {
    return (
      <CopyrightPage>
        <EmptyState tone="error" title="Không tải được gói thầu" description={error} />
      </CopyrightPage>
    )
  }
  if (value === null) return <Spin style={{ display: 'block', margin: '25vh auto' }} />
  return (
    <GtPackageContext.Provider value={value}>
      <Outlet />
    </GtPackageContext.Provider>
  )
}
