import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_STEPS } from './__fixtures__/dailyRp'
import { drawingColors, percentBands } from './bands'

const floorSteps = RP_STEPS.filter((s) => s.itemId === 'it-floor')

describe('percentBands (GT-VIEW-3)', () => {
  it('60/30/0 → step 2 then step 1, 0,30 each', () => {
    const steps = floorSteps.slice(0, 3)
    expect(percentBands(steps, { 'st-f1': 60, 'st-f2': 30, 'st-f3': 0 })).toEqual([
      { color: '#bfbfbf', fraction: 0.3 },
      { color: '#fadb14', fraction: 0.3 },
    ])
  })

  it('goes from the last step to the first, drops empty bands, sums to at most 1', () => {
    const bands = percentBands([...floorSteps].reverse(), { 'st-f1': 100, 'st-f2': 100, 'st-f3': 25 })
    expect(bands).toEqual([{ color: '#52c41a', fraction: 0.25 }, { color: '#bfbfbf', fraction: 0.75 }])
    expect(bands.reduce((s, b) => s + b.fraction, 0)).toBeLessThanOrEqual(1)
    expect(percentBands(floorSteps, {})).toEqual([])
  })
})

describe('drawingColors (GT-VIEW-2/3)', () => {
  it('colours zones-mode zones by step, bands percent zones, hatches unassigned ones', () => {
    const { cellColors, cellBands, hatchedCodes } = drawingColors(
      DAILY_RP.zones, DAILY_RP.states, DAILY_RP.items, DAILY_RP.steps, DAILY_RP.pcts,
    )
    expect(cellColors).toEqual({ S1: '#722ed1', S2: '#52c41a', S3: '#fadb14', T1: '#bfbfbf' })
    expect(cellBands).toEqual({
      F1: [
        { color: '#1677ff', fraction: 0.2 },
        { color: '#52c41a', fraction: 0.2 },
        { color: '#bfbfbf', fraction: 0.2 },
        { color: '#fadb14', fraction: 0.2 },
      ],
    })
    expect(hatchedCodes).toEqual(['U1'])
  })

  it('leaves a percent zone without progress out of the bands', () => {
    const { cellBands, cellColors } = drawingColors(DAILY_RP.zones, DAILY_RP.states, DAILY_RP.items, DAILY_RP.steps, [])
    expect(cellBands).toEqual({})
    expect(cellColors.F1).toBeUndefined()
  })
})
