import { gtLeafForecast, gtPackageForecast, type GtLeafForecast } from '../../../domain/goithau/forecast'
import { leafPlanEnd } from '../../../domain/goithau/plan'
import { hoursByLeaf, leafProductivity, productivityTrend } from '../../../domain/goithau/productivity'
import type { LeafProgress } from '../../../domain/goithau/progress'
import { convertedByDay, firstLiveEventDay, stepDayFigures } from '../../../domain/goithau/stepAreas'
import { leafNodes, type GtItemNode } from '../../../domain/goithau/tree'
import type { DayKey, GtPackageData, GtProductivitySlice } from '../../../domain/goithau/types'

/**
 * What Năng suất and Tổng quan read of each leaf (GT-CALC-13, GT-CALC-14),
 * in one place so both screens say the same date: its direct hours H(d) and
 * m² quy đổi C′(d) by work date, their sums to today and its forecast.
 * No Recharts here: Tổng quan imports this (R3-BUNDLE).
 */
export interface GtLeafFigures {
  node: GtItemNode
  /** H(d): direct hours + OT. */
  hours: Map<DayKey, number>
  /** C′(d): m² quy đổi booked on the work date. */
  converted: Map<DayKey, number>
  /** Σ H to today. */
  totalHours: number
  /** C(today). */
  convertedM2: number
  /** The first live progress event's work date; null without one. */
  firstEventDay: DayKey | null
  forecast: GtLeafForecast
}

const NONE = new Map<DayKey, number>()

/** Every leaf of the tree, in tree order. */
export function leafFigures(
  data: Pick<GtPackageData, 'zones' | 'steps' | 'zoneEvents' | 'pctEvents'>,
  nodes: GtItemNode[],
  leaves: Map<string, LeafProgress>,
  slice: GtProductivitySlice,
  today: DayKey,
): GtLeafFigures[] {
  const hours = hoursByLeaf(slice.hours)
  return leafNodes(nodes).map((node) => {
    const id = node.item.id
    const h = hours.get(id) ?? NONE
    const converted = convertedByDay(stepDayFigures(data, node.item), data.steps.filter((s) => s.itemId === id))
    const own = leafProductivity(h, converted, today)
    const firstEventDay = firstLiveEventDay(data, id)
    return {
      node,
      hours: h,
      converted,
      totalHours: own.totalHours,
      convertedM2: own.convertedM2,
      firstEventDay,
      forecast: gtLeafForecast({
        itemId: id,
        areaM2: leaves.get(id)?.areaM2 ?? 0,
        convertedM2: own.convertedM2,
        hours: h,
        firstEventDay,
        planEnd: leafPlanEnd(slice.plans, id),
        today,
      }),
    }
  })
}

/** The package: its latest leaf against its end date. */
export function packageForecast(figures: GtLeafFigures[], endDate: DayKey): ReturnType<typeof gtPackageForecast> {
  return gtPackageForecast(figures.map((f) => f.forecast), endDate)
}

/**
 * The daily chart of a scope (R3-TREND): H and C′ summed over its leaves WITH
 * hours (AM3-1, so the line ends on the table's giờ/m²), every day from the
 * first hours or event day of those leaves to today. Null when no leaf of
 * the scope has direct hours.
 */
export function scopeTrend(
  figures: GtLeafFigures[],
  today: DayKey,
): { day: DayKey; hours: number | null; ratio: number | null }[] | null {
  const counted = figures.filter((f) => f.totalHours > 0)
  if (counted.length === 0) return null
  const h = new Map<DayKey, number>()
  const c = new Map<DayKey, number>()
  let from: DayKey = today
  for (const f of counted) {
    for (const [day, v] of f.hours) {
      h.set(day, (h.get(day) ?? 0) + v)
      if (v > 0 && day < from) from = day
    }
    for (const [day, v] of f.converted) c.set(day, (c.get(day) ?? 0) + v)
    if (f.firstEventDay !== null && f.firstEventDay < from) from = f.firstEventDay
  }
  return productivityTrend(h, c, from, today)
}

/**
 * The hours chart's rows (R8-WASTE-3): each day of a scope's trend with its
 * direct hours as they are and the live waste of the scope's items that day
 * (every leaf of the scope, with hours or not; an undone event's waste left
 * out). As the Sàn dashboard draws it: 0 on a day with hours and no waste,
 * null on a padded day with neither. The waste is summed by day once.
 */
export function hoursChartRows(
  trend: { day: DayKey; hours: number | null }[],
  data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>,
  itemIds: ReadonlySet<string>,
): { day: DayKey; hours: number | null; wasteHours: number | null }[] {
  const byDay = new Map<DayKey, number>()
  for (const e of [...data.zoneEvents, ...data.pctEvents]) {
    const h = e.wasteHours ?? 0
    if (e.undoneAt !== null || h <= 0 || !itemIds.has(e.itemId)) continue
    byDay.set(e.workDate, (byDay.get(e.workDate) ?? 0) + h)
  }
  return trend.map(({ day, hours }) => {
    // Hours are numeric(8,2): back to cents so 0,1 + 0,2 reads 0,3 (as wasteTotals).
    const waste = Math.round((byDay.get(day) ?? 0) * 100) / 100
    return { day, hours, wasteHours: waste > 0 ? waste : hours === null ? null : 0 }
  })
}
