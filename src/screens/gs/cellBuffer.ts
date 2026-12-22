import type { Cell } from '../../domain/types'

/**
 * Bay changes from realtime, gathered so a burst costs a bounded number of
 * renders (0066): on a drawing shared by area one new bay changes the quantity
 * of every shared bay, and the channel sends one event per row, 300 to 5000 of
 * them. Mapping the whole deck once per event froze a tablet.
 *
 * Bays are applied together every `FLUSH_MS`. Once a burst (events with no pause
 * of `QUIET_MS`) passes `REREAD_OVER`, however thinly it trickles in, the deck
 * is read once instead, at the pause or after `MAX_WAIT_MS`.
 */

/** Per bay id its row, or null once deleted. The last event of a bay wins. */
export type CellChanges = ReadonlyMap<string, Cell | null>

/** Long enough to gather one transaction's events, short enough to look immediate. */
const FLUSH_MS = 50
const REREAD_OVER = 50
const QUIET_MS = 250
const MAX_WAIT_MS = 2_000

export interface CellBuffer {
  push: (id: string, cell: Cell | null) => void
  /** Drops what is pending; nothing is applied or read afterwards. */
  dispose: () => void
}

export function createCellBuffer({ apply, reread }: {
  apply: (changes: CellChanges) => void
  /** Reads the whole deck; false when the read did not land. */
  reread: () => Promise<boolean>
}): CellBuffer {
  let pending = new Map<string, Cell | null>()
  let firstAt = 0
  let lastAt = 0
  /** Events since the last pause, or since the last read began. */
  let burst = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let reading = false
  let disposed = false

  const take = () => {
    const batch = pending
    pending = new Map()
    return batch
  }
  const schedule = (ms: number) => { timer = setTimeout(flush, ms) }

  function flush() {
    timer = null
    if (pending.size === 0) return
    if (pending.size <= REREAD_OVER && burst <= REREAD_OVER) {
      apply(take())
      return
    }
    const wait = Math.min(lastAt + QUIET_MS, firstAt + MAX_WAIT_MS) - Date.now()
    if (wait > 0) {
      schedule(wait)
      return
    }
    const batch = take()
    reading = true
    burst = 0
    void reread().catch(() => false).then((landed) => {
      if (disposed) return
      reading = false
      if (landed) {
        // What arrived meanwhile may be newer than the read's answer.
        if (pending.size > 0) schedule(FLUSH_MS)
        return
      }
      apply(new Map([...batch, ...take()]))
    })
  }

  return {
    push: (id, cell) => {
      if (disposed) return
      const now = Date.now()
      if (now - lastAt >= QUIET_MS) burst = 0
      if (!reading) burst += 1
      lastAt = now
      if (pending.size === 0) firstAt = lastAt
      pending.set(id, cell)
      if (timer === null && !reading) schedule(FLUSH_MS)
    },
    dispose: () => {
      disposed = true
      if (timer !== null) clearTimeout(timer)
      timer = null
      pending = new Map()
    },
  }
}

/** `cells` with the changes laid over them: known bays replaced or removed in place, new ones appended. */
export function applyCellChanges(cells: Cell[], changes: CellChanges): Cell[] {
  const added = new Map(changes)
  const next: Cell[] = []
  for (const cell of cells) {
    const change = added.get(cell.id)
    added.delete(cell.id)
    if (change === undefined) next.push(cell)
    else if (change !== null) next.push(change)
  }
  for (const cell of added.values()) if (cell !== null) next.push(cell)
  return next
}
