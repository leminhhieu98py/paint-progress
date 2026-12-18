import { dayRange } from '../kpi'
import type { DayKey, GtManpowerRoleDay, GtPackage, GtRole, GtRoleKind, GtShift } from './types'

/**
 * «Nhân lực theo ngày» (R8-MP-3, contract-rel5 §4.3): stacked bars of people
 * per role and day, from `gt_manpower_role_days`. OT hours are not people
 * and are not read here.
 */

/** One bar: people per role id; null = a day after today (nothing to show yet) or a hidden role. */
export interface GtManpowerChartDay {
  day: DayKey
  total: number | null
  byRole: Record<string, number | null>
}

/**
 * The series of a filter: roles shown are every role when `kinds` and
 * `roleIds` are both empty, else those of a kind in `kinds` or an id in
 * `roleIds`; a leaf (`itemId`) keeps its direct roles and its own rows only.
 * Roles in seq order; an inactive role only when it has rows in view.
 * Value = Σ people over the matching shifts; a day after `today` is null, a
 * day up to today without rows 0. `hidden` roles (legend toggles) stay in
 * `roles` but are null on every day and left out of `total`.
 */
export function manpowerChartSeries(input: {
  rows: GtManpowerRoleDay[]
  roles: GtRole[]
  from: DayKey
  to: DayKey
  today: DayKey
  itemId: string | null
  shift: GtShift | 'all'
  kinds: GtRoleKind[]
  roleIds: string[]
  hidden: ReadonlySet<string>
}): { days: GtManpowerChartDay[]; roles: GtRole[] } {
  const rows = input.rows.filter((r) =>
    r.workDate >= input.from && r.workDate <= input.to
    && (input.shift === 'all' || r.shift === input.shift)
    && (input.itemId === null || r.itemId === input.itemId))
  const withRows = new Set(rows.map((r) => r.roleId))
  const anyFilter = input.kinds.length > 0 || input.roleIds.length > 0
  const roles = input.roles
    .filter((r) => (input.itemId === null || r.kind === 'direct')
      && (!anyFilter || input.kinds.includes(r.kind) || input.roleIds.includes(r.id))
      && (r.active || withRows.has(r.id)))
    .sort((a, b) => a.seq - b.seq)
  const shown = new Set(roles.map((r) => r.id))

  const people = new Map<string, number>()
  for (const r of rows) {
    if (!shown.has(r.roleId)) continue
    const key = `${r.workDate}|${r.roleId}`
    people.set(key, (people.get(key) ?? 0) + r.people)
  }

  const days = dayRange(input.from, input.to).map((day): GtManpowerChartDay => {
    const future = day > input.today
    const byRole: Record<string, number | null> = {}
    let total = 0
    for (const role of roles) {
      if (future || input.hidden.has(role.id)) {
        byRole[role.id] = null
        continue
      }
      const value = people.get(`${day}|${role.id}`) ?? 0
      byRole[role.id] = value
      total += value
    }
    return { day, total: future ? null : total, byRole }
  })
  return { days, roles }
}

/** The chart's x-axis: the package start to its end, or to the last entered day when that is later. */
export function manpowerChartRange(
  pkg: Pick<GtPackage, 'startDate' | 'endDate'>,
  rows: Pick<GtManpowerRoleDay, 'workDate'>[],
  _today: DayKey,
): { from: DayKey; to: DayKey } {
  let to = pkg.endDate > pkg.startDate ? pkg.endDate : pkg.startDate
  for (const r of rows) if (r.workDate > to) to = r.workDate
  return { from: pkg.startDate, to }
}
