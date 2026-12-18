import { stepsToStages, zoneToCell } from '../../../domain/goithau/mapping'
import { liveMembers, planZoneAsZone } from '../../../domain/goithau/planZones'
import type { GtPlanZone, GtStep, GtZone, GtZoneState } from '../../../domain/goithau/types'
import { zoneColorMap, zoneLensLayers } from '../../../domain/lens'
import { formatPlanRange, zoneLabelBoxes, type ZoneLabel } from '../../../domain/plan'

/**
 * The Tiến độ plan view (R8-PROG-2): plan zones drawn as filled areas the way
 * the main module draws a deck's plan, and the rail's list of them.
 */

/**
 * One colour per plan zone of a drawing, as PlanZoneTable and the editor
 * colour them: the admin's pick, otherwise a colour none of their items'
 * steps wears. Computed over the whole drawing so a filter never recolours.
 */
export function planColors(planZones: GtPlanZone[], steps: GtStep[]): Record<string, string> {
  const items = new Set(planZones.map((pz) => pz.itemId))
  return zoneColorMap(planZones, steps.filter((s) => items.has(s.itemId)).map((s) => s.color))
}

export interface PlanFill {
  colors: Record<string, string>
  opacities: Record<string, number>
  outlines: Record<string, string>
  labels: ZoneLabel[]
}

/**
 * The canvas layers of the plan zones shown (`zoneLensLayers` over
 * `planZoneAsZone`): a member that reached the plan zone's step is solid in
 * the zone's colour, one that did not is faint under a dashed outline.
 *
 * With a step chosen (`stepId`) it is the GS deck's coat lens on that step's
 * item: its zones past the step outside every plan zone wear the step's
 * colour, and the plan zones are named on the drawing. Without one each plan
 * zone is measured against its own step; a zone in several is drawn by the
 * one of the highest step (ties by name), and nothing is named -- labels of
 * plan zones over the same zones would stack.
 */
export function planFill(input: {
  /** The plan zones shown (already narrowed to the drawing, item and step). */
  planZones: GtPlanZone[]
  /** The drawing's zones. */
  zones: GtZone[]
  states: GtZoneState[]
  steps: GtStep[]
  /** Colour per plan zone id (`planColors`). */
  colors: Record<string, string>
  stepId: string | null
}): PlanFill {
  const { planZones, zones, steps, colors, stepId } = input
  const stateOf = new Map(input.states.map((s) => [s.zoneId, s]))
  const cellsOf = (pick: (z: GtZone) => boolean) => zones.filter(pick).map((z) => zoneToCell(z, stateOf.get(z.id)))
  const stagesOf = (itemId: string) => stepsToStages(steps.filter((s) => s.itemId === itemId))
  const fill: PlanFill = { colors: {}, opacities: {}, outlines: {}, labels: [] }

  if (stepId !== null) {
    const step = steps.find((s) => s.id === stepId)
    if (step === undefined) return fill
    const stages = stagesOf(step.itemId)
    const stage = stages.find((s) => s.id === stepId)
    if (stage === undefined) return fill
    const asZones = planZones.map((pz) => planZoneAsZone(pz, zones))
    const layers = zoneLensLayers(cellsOf((z) => z.itemId === step.itemId), stages, stage, asZones, colors)
    return { colors: layers.colors, opacities: layers.opacities, outlines: layers.outlines, labels: zoneLabelBoxes(asZones, zones) }
  }

  const seqOf = new Map(steps.map((s) => [s.id, s.seq]))
  const rank = (pz: GtPlanZone) => seqOf.get(pz.stepId) ?? 0
  const owner = new Map<string, GtPlanZone>()
  for (const pz of planZones) {
    for (const id of liveMembers(pz, zones)) {
      const held = owner.get(id)
      if (!held || rank(pz) > rank(held) || (rank(pz) === rank(held) && pz.name.localeCompare(held.name, 'vi') < 0)) {
        owner.set(id, pz)
      }
    }
  }
  for (const pz of planZones) {
    const stages = stagesOf(pz.itemId)
    const stage = stages.find((s) => s.id === pz.stepId)
    if (stage === undefined) continue
    const mine = cellsOf((z) => owner.get(z.id) === pz)
    const layers = zoneLensLayers(mine, stages, stage, [planZoneAsZone(pz, zones)], colors)
    Object.assign(fill.colors, layers.colors)
    Object.assign(fill.opacities, layers.opacities)
    Object.assign(fill.outlines, layers.outlines)
  }
  return fill
}

export interface PlanListRow {
  planZone: GtPlanZone
  color: string
  stepName: string
  /** «dd/mm – dd/mm». */
  range: string
  /** Σ area of the live members. */
  planM2: number
  /** Σ area of the live members at or past the plan zone's step. */
  doneM2: number
  /** doneM2 / planM2, 0 without members. */
  progress: number
  /** The live members' codes, in member order. */
  codes: string[]
}

/** The rail's «Kế hoạch» rows and the detail dialog's figures, in the order given. */
export function planListRows(
  planZones: GtPlanZone[],
  zones: GtZone[],
  states: GtZoneState[],
  steps: GtStep[],
  colors: Record<string, string>,
): PlanListRow[] {
  const zoneOf = new Map(zones.map((z) => [z.id, z]))
  const stepOf = new Map(steps.map((s) => [s.id, s]))
  const stateOf = new Map(states.map((s) => [s.zoneId, s.stepId]))
  const seqOf = (id: string | null | undefined) => (id ? stepOf.get(id)?.seq ?? 0 : 0)
  return planZones.map((pz) => {
    const live = liveMembers(pz, zones).flatMap((id) => {
      const z = zoneOf.get(id)
      return z ? [z] : []
    })
    const target = seqOf(pz.stepId)
    const planM2 = live.reduce((sum, z) => sum + z.areaM2, 0)
    const doneM2 = live.filter((z) => seqOf(stateOf.get(z.id)) >= target).reduce((sum, z) => sum + z.areaM2, 0)
    return {
      planZone: pz,
      color: colors[pz.id],
      stepName: stepOf.get(pz.stepId)?.name ?? '',
      range: formatPlanRange(pz.startDate, pz.endDate),
      planM2,
      doneM2,
      progress: planM2 > 0 ? doneM2 / planM2 : 0,
      codes: live.map((z) => z.code),
    }
  })
}
