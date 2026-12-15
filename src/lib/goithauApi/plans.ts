import { GT_MSG } from '../../domain/goithau/messages'
import type { DayKey, GtPlan, GtPlanSlice, GtPlanZone } from '../../domain/goithau/types'
import {
  PLAN_COLUMNS, PLAN_ZONE_COLUMNS, PLAN_ZONE_MEMBER_COLUMNS, callRpc, planFromRow, readTable, textOrNull,
} from './shared'

/**
 * Plans and plan zones (GT-PLAN-1..3, contract-p23 §2.2-§2.3): the Kế hoạch
 * tab's slice, read lazily by the tab (R3-LOAD), never with the package page.
 */

export async function listPlans(packageId: string): Promise<GtPlan[]> {
  const rows = await readTable('gt_plans', PLAN_COLUMNS, ['item_id', 'step_id'], (q) => q.eq('package_id', packageId))
  return rows.map(planFromRow)
}

/** The plan zones with their members (two reads in parallel); `zoneIds` in member order. */
export async function listPlanZones(packageId: string): Promise<GtPlanZone[]> {
  const [zones, members] = await Promise.all([
    readTable('gt_plan_zones', PLAN_ZONE_COLUMNS, ['drawing_id', 'step_id', 'name', 'id'], (q) => q.eq('package_id', packageId)),
    readTable('gt_plan_zone_members', PLAN_ZONE_MEMBER_COLUMNS, ['plan_zone_id', 'zone_id'], (q) => q.eq('package_id', packageId)),
  ])
  const zoneIds = new Map<string, string[]>()
  for (const m of members) {
    const id = m.plan_zone_id as string
    zoneIds.set(id, [...(zoneIds.get(id) ?? []), m.zone_id as string])
  }
  return zones.map((r) => ({
    id: r.id as string,
    packageId: r.package_id as string,
    drawingId: r.drawing_id as string,
    itemId: r.item_id as string,
    stepId: r.step_id as string,
    name: r.name as string,
    startDate: r.start_date as string,
    endDate: r.end_date as string,
    color: textOrNull(r.color),
    zoneIds: zoneIds.get(r.id as string) ?? [],
  }))
}

export async function loadPlanSlice(packageId: string): Promise<GtPlanSlice> {
  const [plans, planZones] = await Promise.all([listPlans(packageId), listPlanZones(packageId)])
  return { plans, planZones }
}

/** Upserts the step's plan; a null area (= the remaining area) is sent as null, never as 0. */
export async function savePlan(input: {
  stepId: string
  startDate: DayKey
  endDate: DayKey
  plannedAreaM2: number | null
}): Promise<string> {
  return callRpc<string>('gt_save_plan', {
    p_step: input.stepId,
    p_start: input.startDate,
    p_end: input.endDate,
    p_planned_area_m2: input.plannedAreaM2,
  })
}

/** «Tự động tính»: the plan's area back to null. */
export async function clearPlanArea(stepId: string): Promise<void> {
  await callRpc('gt_clear_plan_area', { p_step: stepId })
}

export async function savePlanZone(input: {
  id: string | null
  drawingId: string
  stepId: string
  name: string
  startDate: DayKey
  endDate: DayKey
  color: string | null
  zoneIds: string[]
}): Promise<string> {
  return callRpc<string>(
    'gt_save_plan_zone',
    {
      p_id: input.id,
      p_drawing: input.drawingId,
      p_step: input.stepId,
      p_name: input.name,
      p_start: input.startDate,
      p_end: input.endDate,
      p_color: input.color,
      p_zones: input.zoneIds,
    },
    { unique: GT_MSG.uniquePlanZone },
  )
}

export async function deletePlanZone(id: string): Promise<void> {
  await callRpc('gt_delete_plan_zone', { p_id: id })
}
