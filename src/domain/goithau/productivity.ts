import { dayRange } from '../kpi'
import type { GtItemNode } from './tree'
import type { DayKey, GtDirectHours } from './types'

/**
 * Productivity in giờ/m² quy đổi (GT-CALC-13, R3-2, R3-TREND): cumulative
 * direct hours (OT included, indirect never) over the cumulative m² quy đổi,
 * like Linh's Manpower sheet -- not a mean of daily ratios.
 */

/** H(d) per leaf: direct hours + OT of every shift. */
export function hoursByLeaf(hours: GtDirectHours[]): Map<string, Map<DayKey, number>> {
  const out = new Map<string, Map<DayKey, number>>()
  for (const h of hours) {
    const byDay = out.get(h.itemId) ?? new Map<DayKey, number>()
    byDay.set(h.workDate, (byDay.get(h.workDate) ?? 0) + h.hours + h.otHours)
    out.set(h.itemId, byDay)
  }
  return out
}

export interface LeafProductivity {
  totalHours: number
  convertedM2: number
  /** totalHours / convertedM2; null without m² (≤ 0) or without hours. */
  ratio: number | null
  /** Days with H > 0. */
  hourDays: number
  avgHoursPerDay: number | null
}

const ratioOf = (hours: number, m2: number): number | null => (m2 <= 0 || hours === 0 ? null : hours / m2)

/** A leaf's figures over the days up to `upTo`. */
export function leafProductivity(h: Map<DayKey, number>, c: Map<DayKey, number>, upTo: DayKey): LeafProductivity {
  let totalHours = 0
  let hourDays = 0
  for (const [day, value] of h) {
    if (day > upTo) continue
    totalHours += value
    if (value > 0) hourDays += 1
  }
  let convertedM2 = 0
  for (const [day, value] of c) if (day <= upTo) convertedM2 += value
  return {
    totalHours,
    convertedM2,
    ratio: ratioOf(totalHours, convertedM2),
    hourDays,
    avgHoursPerDay: hourDays === 0 ? null : totalHours / hourDays,
  }
}

type Sums = { totalHours: number; convertedM2: number; ratio: number | null }

/**
 * Each item and the package (AM3-1): a leaf its own figures; a group and the
 * package Σ H / Σ C over their leaves that HAVE hours -- a leaf with progress
 * and no hours is flagged by «Chưa nhập nhân lực» instead of diluting the
 * figure. A group none of whose leaves has hours reads "-".
 */
export function itemProductivity(
  nodes: GtItemNode[],
  perLeaf: Map<string, { totalHours: number; convertedM2: number }>,
): { byItem: Map<string, Sums>; package: Sums } {
  const byItem = new Map<string, Sums>()
  const visit = (node: GtItemNode): { hours: number; m2: number } => {
    if (node.isLeaf) {
      const own = perLeaf.get(node.item.id) ?? { totalHours: 0, convertedM2: 0 }
      byItem.set(node.item.id, { ...own, ratio: ratioOf(own.totalHours, own.convertedM2) })
      return own.totalHours > 0 ? { hours: own.totalHours, m2: own.convertedM2 } : { hours: 0, m2: 0 }
    }
    const sum = { hours: 0, m2: 0 }
    for (const child of node.children) {
      const v = visit(child)
      sum.hours += v.hours
      sum.m2 += v.m2
    }
    byItem.set(node.item.id, { totalHours: sum.hours, convertedM2: sum.m2, ratio: ratioOf(sum.hours, sum.m2) })
    return sum
  }
  const total = { hours: 0, m2: 0 }
  for (const root of nodes) {
    const v = visit(root)
    total.hours += v.hours
    total.m2 += v.m2
  }
  return { byItem, package: { totalHours: total.hours, convertedM2: total.m2, ratio: ratioOf(total.hours, total.m2) } }
}

/**
 * The daily chart (R3-TREND): every day of [from, to] with that day's hours
 * (null without) and the cumulative ratio Σ_{d′≤d} H / C(d) (null while
 * C(d) ≤ 0, so never ±∞).
 */
export function productivityTrend(
  h: Map<DayKey, number>,
  c: Map<DayKey, number>,
  from: DayKey,
  to: DayKey,
): { day: DayKey; hours: number | null; ratio: number | null }[] {
  let hoursBefore = 0
  for (const [day, value] of h) if (day < from) hoursBefore += value
  let m2Before = 0
  for (const [day, value] of c) if (day < from) m2Before += value
  let cumHours = hoursBefore
  let cumM2 = m2Before
  return dayRange(from, to).map((day) => {
    const hours = h.get(day)
    cumHours += hours ?? 0
    cumM2 += c.get(day) ?? 0
    return { day, hours: hours === undefined || hours === 0 ? null : hours, ratio: cumM2 > 0 ? cumHours / cumM2 : null }
  })
}
