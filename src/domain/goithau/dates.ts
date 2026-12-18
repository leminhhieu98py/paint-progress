import { effortDayKey } from '../effort'
import { GT_MSG } from './messages'
import type { DayKey, GtPackage, GtPackageData, GtPackageStatus, GtZone, GtZoneEvent, GtZoneState } from './types'

/**
 * Work days of Gói thầu (GT-UPD-6/7, CR-12, CR-18). Days are `YYYY-MM-DD`
 * keys of the Vietnam calendar: `gtToday()` is the main module's
 * `effortDayKey` (UTC+7 constant), matching the server's `gt_today()`.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000

const utcNoon = (day: DayKey): number => {
  const [y, m, d] = day.split('-').map(Number)
  return Date.UTC(y, m - 1, d, 12)
}

export function gtToday(now: Date = new Date()): DayKey {
  return effortDayKey(now.toISOString())
}

/** The day `n` days after `day` (before, when negative). */
export function addDays(day: DayKey, n: number): DayKey {
  return new Date(utcNoon(day) + n * MS_PER_DAY).toISOString().slice(0, 10)
}

/** Days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: DayKey, b: DayKey): number {
  return Math.round((utcNoon(b) - utcNoon(a)) / MS_PER_DAY)
}

/** dd/mm/yyyy, "-" for no day. */
export function formatDay(day: DayKey | null): string {
  return day === null ? '-' : `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
}

interface WindowInput {
  isAdmin: boolean
  today: DayKey
  startDate: DayKey
  editWindowDays: number
  /** The latest live update of the zone / item; a new one may not be dated before it. */
  latest: DayKey | null
}

const maxDay = (...days: DayKey[]): DayKey => days.reduce((a, b) => (b > a ? b : a))

/**
 * The days the DatePicker offers: from the package start (a contractor: the
 * last `editWindowDays` days) and not before the latest update, to today.
 * `min > max` means no day can be entered.
 */
export function workDateWindow(a: WindowInput): { min: DayKey; max: DayKey } {
  const floor = a.isAdmin ? a.startDate : addDays(a.today, -a.editWindowDays)
  return { min: maxDay(a.startDate, a.latest ?? a.startDate, floor), max: a.today }
}

/** gt_assert_work_date, same order and text: day, future, start, window (not the admin), latest. */
export function workDateError(a: WindowInput & { day: DayKey | null; latestLabel: string }): string | null {
  if (a.day === null) return GT_MSG.workDateRequired
  if (a.day > a.today) return GT_MSG.workDateFuture
  if (a.day < a.startDate) return GT_MSG.workDateBeforeStart(a.startDate)
  if (!a.isAdmin && a.day < addDays(a.today, -a.editWindowDays)) return GT_MSG.window(a.editWindowDays)
  if (a.latest !== null && a.day < a.latest) return GT_MSG.latest(a.latestLabel, a.latest)
  return null
}

/**
 * The `latest` / `latestLabel` of a zone update (one zone or several of one
 * item): the latest live event date among the zones that will change, named
 * by the zone holding it (ties: the lower code), as gt_set_zone_steps checks
 * it. A zone already at `stepId` (null = not started; no state row counts as
 * null) is skipped by the server and takes no part in the check (AM-12).
 */
export function latestZoneUpdate(
  zones: GtZone[],
  states: GtZoneState[],
  events: GtZoneEvent[],
  stepId: string | null,
): { latest: DayKey | null; latestLabel: string } {
  const stepOf = new Map(states.map((s) => [s.zoneId, s.stepId]))
  const codeOf = new Map(zones.filter((z) => (stepOf.get(z.id) ?? null) !== stepId).map((z) => [z.id, z.code]))
  let best: { day: DayKey; code: string } | null = null
  for (const e of events) {
    const code = codeOf.get(e.zoneId)
    if (code === undefined || e.undoneAt !== null) continue
    if (!best || e.workDate > best.day || (e.workDate === best.day && code < best.code)) best = { day: e.workDate, code }
  }
  return best ? { latest: best.day, latestLabel: `Zone ${best.code}` } : { latest: null, latestLabel: '' }
}

/**
 * Whether "Hoàn tác" is offered on an event: always the latest live one; a
 * contractor also only inside the window and on an active package. Callers
 * ask only for a role that may write at all.
 */
export function canUndo(a: {
  isAdmin: boolean
  today: DayKey
  editWindowDays: number
  workDate: DayKey
  isLatest: boolean
  undone: boolean
  pkgStatus: GtPackageStatus
}): boolean {
  if (!a.isLatest || a.undone) return false
  if (a.isAdmin) return true
  return a.workDate >= addDays(a.today, -a.editWindowDays) && a.pkgStatus === 'active'
}

/** The "Ngày kết thúc" fact beside the date: «còn N ngày», «hôm nay» or «quá N ngày». */
export function endFact(endDate: DayKey, today: DayKey): string {
  const n = daysBetween(today, endDate)
  if (n === 0) return 'hôm nay'
  return n > 0 ? `còn ${n} ngày` : `quá ${-n} ngày`
}

/**
 * gt_assert_entry_date (manpower, receipts, issues; CR3-19), same order and
 * text: day, future, start, window (not the admin). No "latest" rule.
 */
export function entryDateError(a: {
  isAdmin: boolean
  today: DayKey
  startDate: DayKey
  editWindowDays: number
  day: DayKey | null
}): string | null {
  if (a.day === null) return GT_MSG.entryDateRequired
  if (a.day > a.today) return GT_MSG.entryDateFuture
  if (a.day < a.startDate) return GT_MSG.entryDateBeforeStart(a.startDate)
  if (!a.isAdmin && a.day < addDays(a.today, -a.editWindowDays)) return GT_MSG.entryWindow(a.editWindowDays)
  return null
}

/** Whether a stored entry may be edited or deleted (CR3-23): the admin always; a contractor inside the window of an active package. */
export function canEditEntry(a: {
  isAdmin: boolean
  today: DayKey
  editWindowDays: number
  workDate: DayKey
  pkgStatus: GtPackageStatus
}): boolean {
  if (a.isAdmin) return true
  return a.pkgStatus === 'active' && a.workDate >= addDays(a.today, -a.editWindowDays)
}

/**
 * The Excel's range, downloaded without a dialog (R8 Excel): from the
 * earlier of the package start and the first work date of any progress
 * event (undone ones included), manpower day, receipt or issue -- the lists
 * are passed in, GtPackageData holds no manpower or stock -- to today. A
 * package starting after today: from today (never a day in the future).
 */
export function gtExportRange(input: {
  pkg: Pick<GtPackage, 'startDate'>
  data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>
  manpowerDays: { workDate: DayKey }[]
  receipts: { workDate: DayKey }[]
  issues: { workDate: DayKey }[]
  today: DayKey
}): { from: DayKey; to: DayKey } {
  let from = input.pkg.startDate
  for (const list of [input.data.zoneEvents, input.data.pctEvents, input.manpowerDays, input.receipts, input.issues]) {
    for (const r of list) if (r.workDate < from) from = r.workDate
  }
  return { from: from < input.today ? from : input.today, to: input.today }
}
