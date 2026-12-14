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
  it('counts assigned zones of zones-mode items, skipping unassigned, percent and not-started zones', () => {
    // S1 done; S2, S3, T1 in progress; S4, T2 not started; F1 percent; U1 unassigned.
    expect(zoneStatusCounts(DAILY_RP.zones, DAILY_RP.states, DAILY_RP.steps)).toEqual({ inProgress: 3, done: 1 })
  })

  it('skips an unassigned zone even with a state row', () => {
    const states = [...DAILY_RP.states, { ...DAILY_RP.states[0], zoneId: 'z-u1' }]
    expect(zoneStatusCounts(DAILY_RP.zones, states, DAILY_RP.steps)).toEqual({ inProgress: 3, done: 1 })
  })
})
