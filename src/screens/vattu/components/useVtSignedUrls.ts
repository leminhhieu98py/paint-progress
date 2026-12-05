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
 * for as long, and only a change of the cache wakes the hooks.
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
      let changed = false
      for (const p of paths) {
        const url = urls.get(p)
        if (url === undefined) {
          failed.set(p, at)
        } else {
          failed.delete(p)
          cache.set(p, { url, at })
          changed = true
        }
      }
      if (changed) bump()
    })
    // A failed signing leaves the placeholder, and the paths rest until REFRESH_MS has passed.
    .catch(() => {
      if (session !== generation) return
      const at = Date.now()
      for (const p of paths) failed.set(p, at)
    })
    .finally(() => {
      if (session === generation) for (const p of paths) inFlight.delete(p)
    })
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
  /** Bumped when the oldest URL of the set turns 50 minutes old, to sign it again. */
  const [due, setDue] = useState(0)

  useEffect(() => {
    const list = key === '' ? [] : key.split('\n')
    ensure(list)
    const ats = list.flatMap((p) => current.get(p)?.at ?? [])
    if (ats.length === 0) return
    const timer = setTimeout(() => setDue((d) => d + 1), Math.max(0, Math.min(...ats) + REFRESH_MS - Date.now()))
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
