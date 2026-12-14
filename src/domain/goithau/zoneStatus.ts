import type { GtStep, GtZone, GtZoneState } from './types'

export type GtZoneStatus = 'none' | 'inProgress' | 'done'

/** GT-CALC-7: "Đang thi công" while 0 < k < n, "Hoàn thành" at k = n. */
export function zoneStatusOf(stepSeq: number, stepCount: number): GtZoneStatus {
  if (stepSeq <= 0 || stepCount <= 0) return 'none'
  return stepSeq >= stepCount ? 'done' : 'inProgress'
}

/**
 * The two zone counts of Tổng quan. Only assigned zones with a current step
 * count -- Linh counts no "not started".
 *
 * A zone of a percent item is not filtered out here: it never has a state
 * row, which the server guarantees (gt_set_zone_steps refuses a percent item,
 * and an item's mode is locked once it has progress), so it reads as not
 * started. Its progress is the item's %, not a zone status.
 */
export function zoneStatusCounts(
  zones: GtZone[],
  states: GtZoneState[],
  steps: GtStep[],
): { inProgress: number; done: number } {
  const stepById = new Map(steps.map((s) => [s.id, s]))
  const countByItem = new Map<string, number>()
  for (const s of steps) countByItem.set(s.itemId, (countByItem.get(s.itemId) ?? 0) + 1)
  const stateByZone = new Map(states.map((s) => [s.zoneId, s]))
  const counts = { inProgress: 0, done: 0 }
  for (const z of zones) {
    if (z.itemId === null) continue
    const stepId = stateByZone.get(z.id)?.stepId
    const step = stepId ? stepById.get(stepId) : undefined
    if (!step || step.itemId !== z.itemId) continue
    const status = zoneStatusOf(step.seq, countByItem.get(z.itemId) ?? 0)
    if (status !== 'none') counts[status] += 1
  }
  return counts
}
