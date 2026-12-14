/**
 * The latest live event of each key (a zone, an item): the highest id among
 * the events not undone. Dates only go forward per zone / item (GT-UPD-6),
 * so the highest id is also the latest work date (CR-17).
 */
export function latestLive<T extends { id: number; undoneAt: string | null }>(
  events: T[],
  key: (e: T) => string,
): Map<string, T> {
  const out = new Map<string, T>()
  for (const e of events) {
    if (e.undoneAt !== null) continue
    const seen = out.get(key(e))
    if (!seen || e.id > seen.id) out.set(key(e), e)
  }
  return out
}
