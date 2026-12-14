import { describe, expect, it } from 'vitest'
import { DAILY_RP } from './__fixtures__/dailyRp'
import { zoneStatusCounts, zoneStatusOf } from './zoneStatus'

describe('zoneStatusOf (GT-CALC-7)', () => {
  it('is none at 0, in progress below the last step, done at the last', () => {
    expect(zoneStatusOf(0, 5)).toBe('none')
    expect(zoneStatusOf(1, 5)).toBe('inProgress')
    expect(zoneStatusOf(4, 5)).toBe('inProgress')
    expect(zoneStatusOf(5, 5)).toBe('done')
    expect(zoneStatusOf(1, 1)).toBe('done')
    expect(zoneStatusOf(0, 0)).toBe('none')
  })
})

describe('zoneStatusCounts', () => {
  it('counts the assigned zones by their state; not-started zones are not counted', () => {
    // S1 done; S2, S3, T1 in progress; S4 (no row) and T2 (row back to null) not started; U1 unassigned.
    expect(zoneStatusCounts(DAILY_RP.zones, DAILY_RP.states, DAILY_RP.steps)).toEqual({ inProgress: 3, done: 1 })
  })

  it('reads a zone of a percent item as not started: it has no state row (server guarantee)', () => {
    // gt_set_zone_steps refuses a percent item and a mode is locked once it
    // has progress, so F1 can never carry a step; the count relies on that.
    expect(DAILY_RP.states.some((s) => s.zoneId === 'z-f1')).toBe(false)
    const withoutF1 = DAILY_RP.zones.filter((z) => z.id !== 'z-f1')
    expect(zoneStatusCounts(withoutF1, DAILY_RP.states, DAILY_RP.steps)).toEqual({ inProgress: 3, done: 1 })
  })

  it('skips an unassigned zone even with a state row', () => {
    const states = [...DAILY_RP.states, { ...DAILY_RP.states[0], zoneId: 'z-u1' }]
    expect(zoneStatusCounts(DAILY_RP.zones, states, DAILY_RP.steps)).toEqual({ inProgress: 3, done: 1 })
  })
})
