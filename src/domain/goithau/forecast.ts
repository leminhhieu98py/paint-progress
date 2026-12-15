import { daysUntil, deckForecast } from '../forecast'
import { addDays, daysBetween } from './dates'
import { leafProductivity } from './productivity'
import type { DayKey } from './types'

/**
 * Finish forecast of a package (GT-CALC-14, R3-3, R3-SPEED), a wrapper of the
 * main `deckForecast`: a leaf with hours is a one-stage deck (remaining m²
 * quy đổi × giờ/m² ÷ mean hours per day, rounded up); a leaf with progress
 * and no hours goes at its speed since its first live event; the package
 * finishes with its latest leaf. Dates count both ends, as `daysUntil`.
 */

export type GtForecastBasis = 'hours' | 'speed' | 'none' | 'done'

export interface GtLeafForecast {
  itemId: string
  remainingM2: number
  basis: GtForecastBasis
  daysNeeded: number | null
  finishDate: DayKey | null
  planEnd: DayKey | null
  /** finish − plan end in days (> 0 late); null without either. */
  vsPlanDays: number | null
}

/** Below this the leaf is finished. */
const ZERO = 1e-9

export function gtLeafForecast(input: {
  itemId: string
  areaM2: number
  /** C(today), m² quy đổi. */
  convertedM2: number
  hours: Map<DayKey, number>
  firstEventDay: DayKey | null
  planEnd: DayKey | null
  today: DayKey
}): GtLeafForecast {
  const { itemId, areaM2, convertedM2: c, planEnd, today } = input
  const remaining = areaM2 - c
  const out = (basis: GtForecastBasis, daysNeeded: number | null): GtLeafForecast => {
    const finishDate = basis === 'done' || daysNeeded === null ? null : addDays(today, daysNeeded - 1)
    return {
      itemId,
      remainingM2: Math.max(0, remaining),
      basis,
      daysNeeded,
      finishDate,
      planEnd,
      vsPlanDays: finishDate === null || planEnd === null ? null : daysBetween(planEnd, finishDate),
    }
  }
  // AM3-5: a leaf without area (not entered yet) has no data, whatever its figures; never "done".
  if (areaM2 <= ZERO) return out('none', null)
  if (remaining <= ZERO) return out('done', 0)
  const own = leafProductivity(input.hours, new Map(), today)
  if (own.totalHours > 0 && c > 0) {
    const stage = { id: itemId, seq: 1, name: itemId, color: '#000000', weight: 1 }
    const f = deckForecast({
      totalAreaM2: areaM2,
      stages: [stage],
      stageProgress: [{ stage, cumulativeAreaM2: c, ratio: c / areaM2 }],
      efficiency: [{
        workName: '', stageName: itemId, days: own.hourDays, totalHours: own.totalHours, totalAreaM2: c,
        avgMhrPerM2: own.totalHours / c, avgHoursPerDay: own.totalHours / own.hourDays, wasteHours: 0,
      }],
      deadline: null,
      today,
    })
    return out('hours', f.daysNeeded)
  }
  if (own.totalHours === 0 && c > 0 && input.firstEventDay !== null) {
    const speed = c / daysUntil(input.firstEventDay, today)
    return out('speed', Math.ceil(remaining / speed))
  }
  return out('none', null)
}

/**
 * The package: its latest leaf finish against its end date; `missing` = leaves
 * without data. All done (AM3-5) = at least one leaf with area and every such
 * leaf done; a leaf without area is a `none` with nothing remaining.
 */
export function gtPackageForecast(
  leaves: GtLeafForecast[],
  endDate: DayKey,
): { finishDate: DayKey | null; vsEndDays: number | null; missing: number; allDone: boolean } {
  let finishDate: DayKey | null = null
  for (const l of leaves) if (l.finishDate !== null && (finishDate === null || l.finishDate > finishDate)) finishDate = l.finishDate
  const withArea = leaves.filter((l) => !(l.basis === 'none' && l.remainingM2 <= ZERO))
  return {
    finishDate,
    vsEndDays: finishDate === null ? null : daysBetween(endDate, finishDate),
    missing: leaves.filter((l) => l.basis === 'none').length,
    allDone: withArea.length > 0 && withArea.every((l) => l.basis === 'done'),
  }
}

/** «Trễ N ngày» / «Sớm N ngày» / «Đúng hạn». */
export function forecastVsText(days: number): string {
  if (days > 0) return `Trễ ${days} ngày`
  if (days < 0) return `Sớm ${-days} ngày`
  return 'Đúng hạn'
}
