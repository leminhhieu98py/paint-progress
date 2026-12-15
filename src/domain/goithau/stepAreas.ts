import type { ActualStageDay } from '../kpi'
import { percentDayFigures, zoneDayFigures } from './dayFigures'
import type { DayKey, GtItem, GtPackageData, GtStep } from './types'

/**
 * A leaf's actual by WORK date (GT-CALC-9, R3-ACTUAL): the net m² of every
 * step on every day work was booked, with the semantics of the day card
 * (`zoneDayFigures` / `percentDayFigures`: current areas CR-14, current seqs
 * AM-11, undone events excluded). Unlike the main module's `actualByDay`,
 * which books by record time, so the KPI caption says «Thực tế theo ngày thi
 * công». Rows are the main KPI's `ActualStageDay`, so `kpiSeries` takes them.
 */

/** Below this a net is a sum of equal ups and downs, not output. */
const ZERO = 1e-9

type Figures = Pick<GtPackageData, 'zones' | 'steps' | 'zoneEvents' | 'pctEvents'>

/** One row per (step, day) with a non-zero net, sorted by day, then step seq. */
export function stepDayFigures(data: Figures, leaf: GtItem): ActualStageDay[] {
  const steps = data.steps.filter((s) => s.itemId === leaf.id).sort((a, b) => a.seq - b.seq)
  const zoneEvents = data.zoneEvents.filter((e) => e.itemId === leaf.id && e.undoneAt === null)
  const pctEvents = data.pctEvents.filter((e) => e.itemId === leaf.id && e.undoneAt === null)
  const zoneArea = new Map(data.zones.map((z) => [z.id, z.areaM2]))
  const days = [...new Set([...zoneEvents, ...pctEvents].map((e) => e.workDate))].sort()
  const rows: ActualStageDay[] = []
  for (const day of days) {
    const figures = leaf.mode === 'percent'
      ? percentDayFigures(pctEvents, leaf.areaM2 ?? 0, day)
      : zoneDayFigures(zoneEvents, steps, zoneArea, day)
    for (const step of steps) {
      const areaM2 = figures.get(step.id) ?? 0
      if (Math.abs(areaM2) > ZERO) rows.push({ stageId: step.id, stageName: step.name, day, areaM2 })
    }
  }
  return rows
}

/** Aᵢ(d): Σ of the step's rows dated on or before `day`. */
export function cumulativeStepArea(rows: ActualStageDay[], stepId: string, day: DayKey): number {
  let sum = 0
  for (const r of rows) if (r.stageId === stepId && r.day <= day) sum += r.areaM2
  return sum
}

/** C′(d) = Σ wᵢ × netᵢ(d) (GT-CALC-12); a day whose C′ is 0 is absent. Ascending by day. */
export function convertedByDay(rows: ActualStageDay[], steps: GtStep[]): Map<DayKey, number> {
  const weight = new Map(steps.map((s) => [s.id, s.weight]))
  const sums = new Map<DayKey, number>()
  for (const r of rows) sums.set(r.day, (sums.get(r.day) ?? 0) + (weight.get(r.stageId) ?? 0) * r.areaM2)
  const out = new Map<DayKey, number>()
  for (const day of [...sums.keys()].sort()) {
    const value = sums.get(day) ?? 0
    if (Math.abs(value) > ZERO) out.set(day, value)
  }
  return out
}

/** The earliest work date of the leaf's live (not undone) zone or % events; null when none. */
export function firstLiveEventDay(data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>, leafId: string): DayKey | null {
  let first: DayKey | null = null
  for (const e of [...data.zoneEvents, ...data.pctEvents]) {
    if (e.itemId !== leafId || e.undoneAt !== null) continue
    if (first === null || e.workDate < first) first = e.workDate
  }
  return first
}
