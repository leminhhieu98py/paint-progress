import type { TodayStageArea } from '../today'
import { itemLabel, leafNodes, type GtItemNode } from './tree'
import type { DayKey, GtPackageData, GtPctEvent, GtStep, GtZoneEvent } from './types'

/**
 * The m² of one work day per step (GT-CALC-5, CR-10), for "Thông tin nhanh":
 * by the day the work was done (work_date), undone events excluded, and a
 * step taken back counted negative. Areas are the CURRENT ones (CR-14).
 * Not `todayAreaByStage`: that one counts a bay's whole area once at its
 * target coat, by the time it was recorded.
 */

/**
 * One zones item's day: a zone moving from step `from` to step `to` adds its
 * area to every step in (from, to] and takes it off every step in (to, from].
 * `events` and `steps` are one item's. Every step is in the map, 0 when
 * nothing happened on it.
 *
 * `from` and `to` are the CURRENT seqs of the event's step ids (AM-11): a
 * step without progress can be deleted after the event and the rest are
 * renumbered, so the event's from_seq/to_seq snapshots may name other steps
 * by now. The snapshot is used only for a null (not started, 0) or unknown id.
 */
export function zoneDayFigures(
  events: GtZoneEvent[],
  steps: GtStep[],
  zoneArea: Map<string, number>,
  day: DayKey,
): Map<string, number> {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const seqById = new Map(ordered.map((s) => [s.id, s.seq]))
  const seqOf = (id: string | null, snapshot: number): number => (id === null ? snapshot : (seqById.get(id) ?? snapshot))
  const out = new Map<string, number>(ordered.map((s) => [s.id, 0]))
  for (const e of events) {
    if (e.undoneAt !== null || e.workDate !== day) continue
    const area = zoneArea.get(e.zoneId) ?? 0
    const from = seqOf(e.fromStepId, e.fromSeq)
    const to = seqOf(e.toStepId, e.toSeq)
    for (const s of ordered) {
      if (from < s.seq && s.seq <= to) out.set(s.id, (out.get(s.id) ?? 0) + area)
      else if (to < s.seq && s.seq <= from) out.set(s.id, (out.get(s.id) ?? 0) - area)
    }
  }
  return out
}

/** One percent item's day: Σ (to − from)/100 × area per step touched. */
export function percentDayFigures(events: GtPctEvent[], areaM2: number, day: DayKey): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of events) {
    if (e.undoneAt !== null || e.workDate !== day) continue
    out.set(e.stepId, (out.get(e.stepId) ?? 0) + ((e.toPct - e.fromPct) * areaM2) / 100)
  }
  return out
}

/** Below this a net is a sum of equal ups and downs, not output. */
const ZERO = 1e-9

/** The day card's rows: leaves in tree order × their steps by seq, rows that net to 0 left out. */
export function packageDayRows(data: GtPackageData, nodes: GtItemNode[], day: DayKey): TodayStageArea[] {
  const zoneArea = new Map(data.zones.map((z) => [z.id, z.areaM2]))
  const rows: TodayStageArea[] = []
  for (const node of leafNodes(nodes)) {
    const { item } = node
    const steps = data.steps.filter((s) => s.itemId === item.id).sort((a, b) => a.seq - b.seq)
    const figures = item.mode === 'percent'
      ? percentDayFigures(data.pctEvents.filter((e) => e.itemId === item.id), item.areaM2 ?? 0, day)
      : zoneDayFigures(data.zoneEvents.filter((e) => e.itemId === item.id), steps, zoneArea, day)
    for (const step of steps) {
      const areaM2 = figures.get(step.id) ?? 0
      if (Math.abs(areaM2) > ZERO) rows.push({ workName: itemLabel(node), stageName: step.name, areaM2 })
    }
  }
  return rows
}
