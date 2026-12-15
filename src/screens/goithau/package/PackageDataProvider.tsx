import { App, Spin } from 'antd'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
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

/** A signed URL is kept and signed again after 50 minutes, before the hour it is valid for runs out. */
const REFRESH_MS = 50 * 60 * 1000

/** A drawing's signed URL, with the path it signs and when it was signed. */
interface Signed {
  path: string
  url: string
  at: number
}

interface Loaded {
  data: GtPackageData
  urls: Record<string, string>
  /** By drawing id; what the next read starts from. */
  signed: ReadonlyMap<string, Signed>
}

/**
 * The package's rows and a signed URL for every drawing that has an image.
 * A URL of the previous read is kept while its drawing's image path is the
 * same and it is younger than REFRESH_MS, so a reload after a write does not
 * fetch an unchanged drawing again; only new or moved images are signed.
 */
async function readPackage(packageId: string, prev: ReadonlyMap<string, Signed>): Promise<Loaded> {
  const data = await loadPackageData(packageId)
  const now = Date.now()
  const signed = new Map<string, Signed>()
  const toSign: { id: string; path: string }[] = []
  for (const d of data.drawings) {
    if (d.imagePath === null) continue
    const kept = prev.get(d.id)
    if (kept !== undefined && kept.path === d.imagePath && now - kept.at < REFRESH_MS) signed.set(d.id, kept)
    else toSign.push({ id: d.id, path: d.imagePath })
  }
  if (toSign.length > 0) {
    const fresh = await gtSignedUrls(toSign.map((d) => d.path))
    for (const d of toSign) {
      const url = fresh.get(d.path)
      if (url !== undefined) signed.set(d.id, { path: d.path, url, at: now })
    }
  }
  const urls: Record<string, string> = {}
  for (const [id, s] of signed) urls[id] = s.url
  return { data, urls, signed }
}

/** The kept URLs when they are this package's, none otherwise. */
const signedOf = (kept: { id: string; signed: ReadonlyMap<string, Signed> } | null, packageId: string) =>
  (kept?.id === packageId ? kept.signed : new Map<string, Signed>())

/**
 * The package's read (or why it failed), kept with the package it is for so
 * another package's rows never show for a frame, and `reload()`. Only the
 * latest read (the first one or a reload) lands; an earlier one that answers
 * late is dropped. The signed URLs of the read on screen seed the next one.
 */
function usePackageRead(packageId: string, valid: boolean) {
  const { message } = App.useApp()
  const [read, setRead] = useState<{ id: string; loaded: Loaded | null; error: string | null } | null>(null)
  const seqRef = useRef(0)
  const signedRef = useRef<{ id: string; signed: ReadonlyMap<string, Signed> } | null>(null)
  useEffect(() => {
    if (!valid) return
    let live = true
    const seq = ++seqRef.current
    readPackage(packageId, signedOf(signedRef.current, packageId)).then(
      (next) => {
        if (!live || seq !== seqRef.current) return
        signedRef.current = { id: packageId, signed: next.signed }
        setRead({ id: packageId, loaded: next, error: null })
      },
      (e: unknown) => {
        if (live && seq === seqRef.current) setRead({ id: packageId, loaded: null, error: (e as Error).message })
      },
    )
    return () => {
      live = false
    }
  }, [valid, packageId])

  /** For a page that has just written: its pages stay up, a failed refresh is said, not hidden. */
  const reload = useCallback(async () => {
    const seq = ++seqRef.current
    try {
      const next = await readPackage(packageId, signedOf(signedRef.current, packageId))
      // Dropped when a later read has started meanwhile (another reload, or another package).
      if (seq !== seqRef.current) return
      signedRef.current = { id: packageId, signed: next.signed }
      setRead({ id: packageId, loaded: next, error: null })
    } catch (e) {
      if (seq === seqRef.current) message.error((e as Error).message)
    }
  }, [packageId, message])

  return { read: read?.id === packageId ? read : null, reload }
}

/**
 * `/goi-thau/:packageId` (contract §6.1): reads the package once for all its
 * pages and hands it down (GtPackageContext). A package that does not exist
 * or that the caller cannot read is the not-found page -- RLS answers both
 * the same, and so does the screen. A reload keeps the pages up and swaps
 * the rows in when they arrive.
 */
export function PackageDataProvider() {
  const { packageId = '' } = useParams()
  const valid = UUID.test(packageId)
  const { read: mine, reload } = usePackageRead(packageId, valid)
  const loaded = mine?.loaded ?? null
  const error = mine?.error ?? null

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
