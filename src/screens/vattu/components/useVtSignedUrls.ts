import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { vattuSignedUrls } from '../../../lib/vattuApi'
import { onSessionEnd } from '../../../lib/sessionCache'

/**
 * Signed URLs of the private `vattu` bucket (B43), batched: every path asked
 * for in one render -- a table's thumbnails, a select's options -- goes out
 * in ONE request (the API splits it per 100), the next microtask after the
 * effects that asked. A URL is kept for the session and signed again after
 * 50 minutes, before the hour it is valid for runs out. A path that could
 * not be signed (no such object, a failed request) is not asked for again
 * for as long. Each answer wakes the hooks once; a path being signed sets
 * no timer, so nothing re-renders while it waits.
 */
const REFRESH_MS = 50 * 60 * 1000

const cache = new Map<string, { url: string; at: number }>()
/** Paths that came back without a URL, by when: skipped until REFRESH_MS has passed. */
const failed = new Map<string, number>()
const pending = new Set<string>()
const inFlight = new Set<string>()
let scheduled = false
/** What the hooks read: a copy of the cache, replaced whenever the cache changes. */
let snapshot: ReadonlyMap<string, { url: string; at: number }> = new Map()
let generation = 0
const listeners = new Set<() => void>()

function bump(): void {
  snapshot = new Map(cache)
  for (const listener of listeners) listener()
}

onSessionEnd(() => {
  generation += 1
  cache.clear()
  failed.clear()
  pending.clear()
  inFlight.clear()
  bump()
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function flush(): void {
  scheduled = false
  const paths = [...pending]
  pending.clear()
  if (paths.length === 0) return
  for (const p of paths) inFlight.add(p)
  const session = generation
  vattuSignedUrls(paths)
    .then((urls) => {
      if (session !== generation) return
      const at = Date.now()
      for (const p of paths) {
        const url = urls.get(p)
        if (url === undefined) {
          failed.set(p, at)
        } else {
          failed.delete(p)
          cache.set(p, { url, at })
        }
      }
    })
    // A failed signing leaves the placeholder, and the paths rest until REFRESH_MS has passed.
    .catch(() => {
      if (session !== generation) return
      const at = Date.now()
      for (const p of paths) failed.set(p, at)
    })
    .finally(() => {
      if (session !== generation) return
      for (const p of paths) inFlight.delete(p)
      // Once per answer, signed or not: the hooks read the new URLs, or set their next try from the failure.
      bump()
    })
}

/**
 * When a path is next due: 50 minutes after it was last signed or last
 * failed, whichever is later; undefined while it is being signed (its
 * answer wakes the hooks) or before it was ever asked for.
 */
function nextDueOf(p: string, signedAt: number | undefined): number | undefined {
  if (inFlight.has(p)) return undefined
  const last = Math.max(signedAt ?? -Infinity, failed.get(p) ?? -Infinity)
  return last === -Infinity ? undefined : last + REFRESH_MS
}

/** Queues the paths that are not signed, or signed 50 minutes ago or more. */
function ensure(paths: string[]): void {
  const now = Date.now()
  for (const p of paths) {
    const hit = cache.get(p)
    const failedAt = failed.get(p)
    if (failedAt !== undefined && now - failedAt < REFRESH_MS) continue
    if ((hit === undefined || now - hit.at >= REFRESH_MS) && !inFlight.has(p)) pending.add(p)
  }
  if (pending.size > 0 && !scheduled) {
    scheduled = true
    queueMicrotask(flush)
  }
}

/** The signed URL of each non-null path that has one yet; a path still being signed is absent. */
export function useVtSignedUrls(paths: (string | null)[]): Map<string, string> {
  const key = [...new Set(paths.filter((p): p is string => p !== null && p !== ''))].sort().join('\n')
  const current = useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
  /** Bumped when a path of the set is due again (signed or failed 50 minutes ago), to sign it again. */
  const [due, setDue] = useState(0)

  useEffect(() => {
    const list = key === '' ? [] : key.split('\n')
    ensure(list)
    const dues = list.flatMap((p) => nextDueOf(p, current.get(p)?.at) ?? [])
    if (dues.length === 0) return
    const timer = setTimeout(() => setDue((d) => d + 1), Math.max(0, Math.min(...dues) - Date.now()))
    return () => clearTimeout(timer)
  }, [key, current, due])

  return useMemo(() => {
    const out = new Map<string, string>()
    if (key === '') return out
    for (const p of key.split('\n')) {
      const hit = current.get(p)
      if (hit !== undefined) out.set(p, hit.url)
    }
    return out
  }, [key, current])
}
