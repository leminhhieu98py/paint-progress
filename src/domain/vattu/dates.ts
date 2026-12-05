import type { DayKey } from './types'

/**
 * Day arithmetic for Vật tư. Every day is a `YYYY-MM-DD` key; Vietnam is
 * UTC+7 all year with no daylight saving, so "today" is a fixed offset
 * rather than an Intl timezone lookup (as `lib/format.ts` reasons), matching
 * the server's `vt_today()`.
 */

export { daysBetween } from './alerts'

const VN_OFFSET_MS = 7 * 60 * 60 * 1000
const MS_PER_DAY = 24 * 60 * 60 * 1000

const keyOf = (ms: number): DayKey => new Date(ms).toISOString().slice(0, 10)

/** The Vietnam calendar day at `now`. */
export function vtToday(now: Date = new Date()): DayKey {
  return keyOf(now.getTime() + VN_OFFSET_MS)
}

/** The day `n` days after `day` (before, when negative). */
export function addDays(day: DayKey, n: number): DayKey {
  const [y, m, d] = day.split('-').map(Number)
  return keyOf(Date.UTC(y, m - 1, d, 12) + n * MS_PER_DAY)
}

/** `YYYY-MM`. */
export function monthKey(day: DayKey): string {
  return day.slice(0, 7)
}

/** Every month from `from`'s to `to`'s, inclusive; empty when `to` is earlier. */
export function monthKeys(from: DayKey, to: DayKey): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number)
  const last = monthKey(to)
  for (;;) {
    const key = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`
    if (key > last) break
    out.push(key)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return out
}

/** After today: no movement may be dated there (the RPCs refuse it too). */
export function isFutureDay(day: DayKey, today: DayKey): boolean {
  return day > today
}
