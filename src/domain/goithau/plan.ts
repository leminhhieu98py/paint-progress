import type { ActualStageDay, StagePlan } from '../kpi'
import type { StagePlanRow } from '../../screens/kpi/StagePlanTable'
import { addDays } from './dates'
import { cumulativeStepArea } from './stepAreas'
import { itemLabel, leafNodes, type GtItemNode } from './tree'
import type { DayKey, GtPackage, GtPlan, GtStep } from './types'

/**
 * Plans of a package (GT-CALC-8, GT-PLAN-1): one per (leaf, step), shown and
 * edited through the main module's `StagePlanTable` and spread by its maths.
 */

/**
 * The area a plan with no typed area spreads: what remains of the step at the
 * START of the start day (CR3-6), `leafArea − Aᵢ(start − 1)`. The main
 * module's `remainingAreaOn` counts the start day's own work as done-before.
 */
export function gtComputedPlanArea(leafAreaM2: number, rows: ActualStageDay[], stepId: string, startDate: DayKey): number {
  return leafAreaM2 - cumulativeStepArea(rows, stepId, addDays(startDate, -1))
}

/** A plan row as the main KPI reads it. */
export function stagePlanOf(plan: GtPlan, node: GtItemNode, step: GtStep): StagePlan {
  return {
    stageId: step.id,
    workName: itemLabel(node),
    stageName: step.name,
    startDate: plan.startDate,
    endDate: plan.endDate,
    plannedAreaM2: plan.plannedAreaM2,
  }
}

/** The StagePlanTable rows: leaves in tree order × their steps by seq; the package stands in as the work. */
export function planTableRows(nodes: GtItemNode[], steps: GtStep[], plans: GtPlan[], packageId: string): StagePlanRow[] {
  const planOf = new Map(plans.map((p) => [p.stepId, p]))
  return leafNodes(nodes).flatMap((node) =>
    steps
      .filter((s) => s.itemId === node.item.id)
      .sort((a, b) => a.seq - b.seq)
      .map((step) => {
        const plan = planOf.get(step.id)
        return {
          stageId: step.id,
          workId: packageId,
          deckId: node.item.id,
          workName: '',
          deckName: itemLabel(node),
          stageName: step.name,
          plan: plan ? stagePlanOf(plan, node, step) : null,
        }
      }))
}

/** The latest end of the leaf's plans (the forecast's «so với kế hoạch»); null without a plan. */
export function leafPlanEnd(plans: GtPlan[], leafId: string): DayKey | null {
  let end: DayKey | null = null
  for (const p of plans) if (p.itemId === leafId && (end === null || p.endDate > end)) end = p.endDate
  return end
}

/** GT-PLAN-1: a plan may end after the package; the screen warns. */
export function planEndsAfterPackage(endDate: DayKey, pkg: Pick<GtPackage, 'endDate'>): boolean {
  return endDate > pkg.endDate
}
