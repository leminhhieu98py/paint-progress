import { zoneColorMap } from '../lens'
import { describeZone, formatPlanRange, zoneLabelBoxes, type ZoneLabel } from '../plan'
import type { Zone } from '../types'
import { GT_MSG } from './messages'
import type { DayKey, GtItem, GtPlanZone, GtStep, GtZone, GtZoneState } from './types'

/**
 * Plan zones (GT-PLAN-3..5, R3-PZ): named groups of a zones leaf's zones,
 * planned for one step, drawn and labelled like the main module's Sàn zones
 * (a plan zone is a main `Zone` whose cells are zone ids).
 */

/** The members whose zone is still on the plan zone's item (stale ones are ignored, CR3-13), in member order. */
export function liveMembers(pz: GtPlanZone, zones: GtZone[]): string[] {
  const itemOf = new Map(zones.map((z) => [z.id, z.itemId]))
  return pz.zoneIds.filter((id) => itemOf.has(id) && itemOf.get(id) === pz.itemId)
}

export function planZoneAsZone(pz: GtPlanZone, zones: GtZone[]): Zone {
  return {
    id: pz.id,
    name: pz.name,
    stageId: pz.stepId,
    startDate: pz.startDate,
    finishDate: pz.endDate,
    color: pz.color,
    cellIds: liveMembers(pz, zones),
  }
}

/** The zone dialog's plan lines (CellStageModal `zones=`), by step seq, then name. */
export function planLinesOfZone(
  planZones: GtPlanZone[],
  zone: GtZone,
  steps: GtStep[],
): { name: string; stageName: string; range: string }[] {
  const stepOf = new Map(steps.map((s) => [s.id, s]))
  return planZones
    .filter((pz) => pz.itemId === zone.itemId && pz.zoneIds.includes(zone.id))
    .sort((a, b) => (stepOf.get(a.stepId)?.seq ?? 0) - (stepOf.get(b.stepId)?.seq ?? 0) || a.name.localeCompare(b.name, 'vi'))
    .map((pz) => ({
      name: pz.name,
      stageName: stepOf.get(pz.stepId)?.name ?? '',
      range: formatPlanRange(pz.startDate, pz.endDate),
    }))
}

/**
 * «Cập nhật cả zone kế hoạch lên bước này» (GT-PLAN-5): the live members whose
 * CURRENT step (by current seq; not started = 0) is below the plan zone's
 * step -- the only ones sent, so no zone is ever lowered. `skipped` = the
 * other live members.
 */
export function zonesBelowStep(
  pz: GtPlanZone,
  zones: GtZone[],
  states: GtZoneState[],
  steps: GtStep[],
): { zoneIds: string[]; areaM2: number; skipped: number } {
  const seqOf = new Map(steps.map((s) => [s.id, s.seq]))
  const stepOfZone = new Map(states.map((s) => [s.zoneId, s.stepId]))
  const areaOf = new Map(zones.map((z) => [z.id, z.areaM2]))
  const target = seqOf.get(pz.stepId) ?? 0
  const live = liveMembers(pz, zones)
  const zoneIds = live.filter((id) => {
    const current = stepOfZone.get(id) ?? null
    return (current === null ? 0 : (seqOf.get(current) ?? 0)) < target
  })
  return {
    zoneIds,
    areaM2: zoneIds.reduce((sum, id) => sum + (areaOf.get(id) ?? 0), 0),
    skipped: live.length - zoneIds.length,
  }
}

/**
 * Tiến độ «Hiện kế hoạch» (GT-PLAN-4): the plan zones of zones-mode items,
 * filtered by item and step (null = all), as dashed outlines per zone CODE
 * (a zone in several takes the colour of the highest step, ties by name),
 * name labels over their zones and a legend «name · step · dates». Colours
 * avoid the step colours of their items, as Sàn zones do.
 */
export function planOverlay(input: {
  planZones: GtPlanZone[]
  zones: GtZone[]
  steps: GtStep[]
  items: GtItem[]
  itemId: string | null
  stepId: string | null
}): {
  outlineColors: Record<string, string>
  labels: ZoneLabel[]
  legend: { id: string; color: string; text: string; itemId: string }[]
} {
  const zonesItems = new Set(input.items.filter((i) => i.mode === 'zones').map((i) => i.id))
  const stepOf = new Map(input.steps.map((s) => [s.id, s]))
  const shown = input.planZones.filter((pz) =>
    zonesItems.has(pz.itemId)
    && (input.itemId === null || pz.itemId === input.itemId)
    && (input.stepId === null || pz.stepId === input.stepId))
  const shownItems = new Set(shown.map((pz) => pz.itemId))
  const colors = zoneColorMap(shown, input.steps.filter((s) => shownItems.has(s.itemId)).map((s) => s.color))

  const codeOf = new Map(input.zones.map((z) => [z.id, z.code]))
  const owner = new Map<string, GtPlanZone>()
  const rank = (pz: GtPlanZone) => stepOf.get(pz.stepId)?.seq ?? 0
  for (const pz of shown) {
    for (const id of liveMembers(pz, input.zones)) {
      const held = owner.get(id)
      if (!held || rank(pz) > rank(held) || (rank(pz) === rank(held) && pz.name.localeCompare(held.name, 'vi') < 0)) {
        owner.set(id, pz)
      }
    }
  }
  const outlineColors: Record<string, string> = {}
  for (const [id, pz] of owner) {
    const code = codeOf.get(id)
    if (code !== undefined) outlineColors[code] = colors[pz.id]
  }

  return {
    outlineColors,
    labels: zoneLabelBoxes(shown.map((pz) => planZoneAsZone(pz, input.zones)), input.zones),
    legend: shown.map((pz) => ({
      id: pz.id,
      color: colors[pz.id],
      text: describeZone(pz.name, stepOf.get(pz.stepId)?.name ?? '', formatPlanRange(pz.startDate, pz.endDate)),
      itemId: pz.itemId,
    })),
  }
}

const COLOR = /^#[0-9a-f]{6}$/

/**
 * The plan-zone form's check: gt_save_plan_zone's own rules (§2.3 steps 5–8)
 * that need no other row -- name, dates, colour (not a step colour of the
 * item, case-insensitive), at least one and at most 2000 zones.
 */
export function planZoneDraftError(
  d: { name: string; stepId: string | null; startDate: DayKey | null; endDate: DayKey | null; color: string | null; zoneIds: string[] },
  steps: GtStep[],
): string | null {
  if (d.stepId === null) return GT_MSG.chooseStep
  const step = steps.find((s) => s.id === d.stepId)
  if (!step) return GT_MSG.stepNotFound
  const name = d.name.trim()
  if (name === '') return GT_MSG.planZoneNameRequired
  if (name.length > 100) return GT_MSG.planZoneNameTooLong
  if (d.startDate === null || d.endDate === null) return GT_MSG.packageDatesRequired
  if (d.endDate < d.startDate) return GT_MSG.planEndBeforeStart
  if (d.color !== null) {
    const color = d.color.toLowerCase()
    if (!COLOR.test(color)) return GT_MSG.planZoneColorInvalid
    const clash = steps.filter((s) => s.itemId === step.itemId).sort((a, b) => a.seq - b.seq).find((s) => s.color.toLowerCase() === color)
    if (clash) return GT_MSG.planZoneColorIsStep(clash.name)
  }
  const zones = new Set(d.zoneIds)
  if (zones.size === 0) return GT_MSG.zonesRequired
  if (zones.size > 2000) return GT_MSG.planZoneTooMany
  return null
}
