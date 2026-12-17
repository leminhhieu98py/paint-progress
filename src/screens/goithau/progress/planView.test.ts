import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_PLAN_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPlanZone } from '../../../domain/goithau/types'
import { PLANNED_FILL_OPACITY } from '../../../domain/lens'
import { planColors, planFill, planListRows } from './planView'

const KHU_A = RP_PLAN_ZONES[0]
/** A lower step over two of Khu A's zones (S3 at Lớp 1, S4 not started). */
const KHU_B: GtPlanZone = { ...KHU_A, id: 'pz-b', name: 'Khu B', stepId: 'st-s1', zoneIds: ['z-s3', 'z-s4'], color: '#13c2c2' }
const { zones, states, steps } = DAILY_RP

describe('planColors', () => {
  it('colours the drawing\'s plan zones away from their items\' step colours, the admin\'s pick kept', () => {
    expect(planColors([KHU_A, KHU_B], steps)).toEqual({ 'pz-a': '#eb2f96', 'pz-b': '#13c2c2' })
  })
})

describe('planFill (R8-PROG-2: zoneLensLayers over planZoneAsZone)', () => {
  const colors = { 'pz-a': '#eb2f96', 'pz-b': '#13c2c2' }

  it('without a step: each plan zone against its own step -- reached solid, the rest faint and dashed, no labels', () => {
    const fill = planFill({ planZones: [KHU_A], zones, states, steps, colors, stepId: null })
    expect(fill.colors).toEqual({ S2: '#eb2f96', S3: '#eb2f96', S4: '#eb2f96' })
    expect(fill.opacities).toEqual({ S3: PLANNED_FILL_OPACITY, S4: PLANNED_FILL_OPACITY })
    expect(fill.outlines).toEqual({ S3: '#eb2f96', S4: '#eb2f96' })
    expect(fill.labels).toEqual([])
  })

  it('without a step a zone in two plan zones takes the higher step\'s', () => {
    const fill = planFill({ planZones: [KHU_B, KHU_A], zones, states, steps, colors, stepId: null })
    expect(fill.colors).toEqual({ S2: '#eb2f96', S3: '#eb2f96', S4: '#eb2f96' })
    expect(fill.outlines).toEqual({ S3: '#eb2f96', S4: '#eb2f96' })
  })

  it('with a step: that step\'s plan zones, the reached zones of the item outside them in the step colour, labels', () => {
    const fill = planFill({ planZones: [KHU_B], zones, states, steps, colors, stepId: 'st-s1' })
    // S3 reached Lớp 1 inside Khu B; S4 did not; S1 and S2 are past it, outside any plan zone.
    expect(fill.colors).toEqual({ S1: '#fadb14', S2: '#fadb14', S3: '#13c2c2', S4: '#13c2c2' })
    expect(fill.opacities).toEqual({ S4: PLANNED_FILL_OPACITY })
    expect(fill.outlines).toEqual({ S4: '#13c2c2' })
    expect(fill.labels.map((l) => [l.name, l.range])).toEqual([['Khu B', '12/12 – 16/12']])
  })

  it('draws nothing for no plan zone and no step', () => {
    expect(planFill({ planZones: [], zones, states, steps, colors, stepId: null }))
      .toEqual({ colors: {}, opacities: {}, outlines: {}, labels: [] })
  })
})

describe('planListRows', () => {
  it('reads each plan zone\'s step, dates, done / planned m² and %', () => {
    const rows = planListRows([KHU_A, KHU_B], zones, states, steps, { 'pz-a': '#eb2f96', 'pz-b': '#13c2c2' })
    expect(rows).toEqual([
      {
        planZone: KHU_A, color: '#eb2f96', stepName: 'Lớp 3', range: '12/12 – 16/12',
        planM2: 400, doneM2: 200, progress: 0.5, codes: ['S2', 'S3', 'S4'],
      },
      {
        planZone: KHU_B, color: '#13c2c2', stepName: 'Lớp 1', range: '12/12 – 16/12',
        planM2: 200, doneM2: 100, progress: 0.5, codes: ['S3', 'S4'],
      },
    ])
  })

  it('reads 0 % for a plan zone without live zones', () => {
    const stale = { ...KHU_A, zoneIds: ['z-t1'] }
    expect(planListRows([stale], zones, states, steps, {})[0]).toMatchObject({ planM2: 0, doneM2: 0, progress: 0, codes: [] })
  })
})
