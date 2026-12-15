import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_ITEMS, RP_PACKAGE, RP_PACKAGE_ID, RP_PLANS, RP_STEPS } from './__fixtures__/dailyRp'
import { gtComputedPlanArea, leafPlanEnd, planEndsAfterPackage, planTableRows, stagePlanOf } from './plan'
import { stepDayFigures } from './stepAreas'
import { buildItemTree, leafNodes } from './tree'
import type { GtItem, GtStep } from './types'

const tree = buildItemTree(RP_ITEMS)
const node = (id: string) => leafNodes(tree).find((n) => n.item.id === id)!
const rows = (id: string) => stepDayFigures(DAILY_RP, RP_ITEMS.find((i) => i.id === id) as GtItem)
const step = (id: string) => RP_STEPS.find((s) => s.id === id) as GtStep

describe('gtComputedPlanArea (GT-CALC-8, CR3-6)', () => {
  it('is the leaf area less the step’s area done BEFORE the start day', () => {
    expect(gtComputedPlanArea(500, rows('it-struct'), 'st-s2', '2026-12-11')).toBe(400)
    expect(gtComputedPlanArea(100, rows('it-truss'), 'st-t1', '2026-12-11')).toBe(100)
    expect(gtComputedPlanArea(500, rows('it-struct'), 'st-s1', '2026-12-09')).toBe(500)
    expect(gtComputedPlanArea(500, rows('it-struct'), 'st-s1', '2026-12-11')).toBe(100)
  })
})

describe('stagePlanOf / planTableRows', () => {
  it('maps a plan to the main StagePlan with the item label and step name', () => {
    expect(stagePlanOf(RP_PLANS[0], node('it-struct'), step('st-s1'))).toEqual({
      stageId: 'st-s1', workName: '1.1.1 Structure', stageName: 'Lớp 1', startDate: '2026-12-09', endDate: '2026-12-13',
      plannedAreaM2: 500,
    })
    expect(stagePlanOf(RP_PLANS[1], node('it-truss'), step('st-t1')).plannedAreaM2).toBeNull()
  })

  it('lists leaves in tree order × steps by seq, each with its plan or null', () => {
    const shuffled = [...RP_STEPS].reverse()
    const out = planTableRows(tree, shuffled, RP_PLANS, RP_PACKAGE_ID)
    expect(out).toHaveLength(15)
    expect(out.map((r) => r.stageId).slice(0, 6)).toEqual(['st-s1', 'st-s2', 'st-s3', 'st-s4', 'st-s5', 'st-t1'])
    expect(out[0]).toEqual({
      stageId: 'st-s1', workId: RP_PACKAGE_ID, deckId: 'it-struct', workName: '', deckName: '1.1.1 Structure',
      stageName: 'Lớp 1', plan: stagePlanOf(RP_PLANS[0], node('it-struct'), step('st-s1')),
    })
    expect(out[1].plan).toBeNull()
    expect(out[10]).toMatchObject({ stageId: 'st-f1', deckName: '1.2 Floor CD', plan: { plannedAreaM2: 4500 } })
  })
})

describe('leafPlanEnd / planEndsAfterPackage', () => {
  it('takes the latest end of the leaf’s plans, null without one', () => {
    const more = [...RP_PLANS, { ...RP_PLANS[0], id: 'pl-s2', stepId: 'st-s2', endDate: '2026-12-15' }]
    expect(leafPlanEnd(more, 'it-struct')).toBe('2026-12-15')
    expect(leafPlanEnd(RP_PLANS, 'it-floor')).toBe('2026-12-18')
    expect(leafPlanEnd(RP_PLANS, 'it-none')).toBeNull()
  })

  it('warns only for an end after the package end', () => {
    expect(planEndsAfterPackage('2027-01-31', RP_PACKAGE)).toBe(false)
    expect(planEndsAfterPackage('2027-02-01', RP_PACKAGE)).toBe(true)
  })
})
