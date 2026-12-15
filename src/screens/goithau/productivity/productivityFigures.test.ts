import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_DIRECT_HOURS, RP_PLANS, RP_TODAY } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtDirectHours, GtProductivitySlice } from '../../../domain/goithau/types'
import { derivePackage } from '../package/usePackageData'
import { leafFigures, packageForecast, scopeTrend } from './productivityFigures'

const { nodes, leaves } = derivePackage(DAILY_RP)
const SLICE: GtProductivitySlice = { hours: RP_DIRECT_HOURS, plans: RP_PLANS }
const figures = leafFigures(DAILY_RP, nodes, leaves, SLICE, RP_TODAY)
const ids = (list: { node: { item: { id: string } } }[]) => list.map((f) => f.node.item.id)

describe('leafFigures (GT-CALC-13, GT-CALC-14)', () => {
  it('gives every leaf in tree order its hours and m² quy đổi to today', () => {
    expect(ids(figures)).toEqual(['it-struct', 'it-truss', 'it-floor'])
    expect(figures.map((f) => [f.totalHours, f.convertedM2])).toEqual([[550, 275], [20, 27.5], [0, 2430]])
  })

  it('forecasts each leaf from its area, hours, first event and plan end (fixture worked examples)', () => {
    expect(figures.map((f) => f.forecast)).toEqual([
      {
        itemId: 'it-struct', remainingM2: 225, basis: 'hours', daysNeeded: 4, finishDate: '2026-12-18',
        planEnd: '2026-12-13', vsPlanDays: 5,
      },
      {
        itemId: 'it-truss', remainingM2: 72.5, basis: 'hours', daysNeeded: 3, finishDate: '2026-12-17',
        planEnd: '2026-12-20', vsPlanDays: -3,
      },
      {
        itemId: 'it-floor', remainingM2: 2070, basis: 'speed', daysNeeded: 6, finishDate: '2026-12-20',
        planEnd: '2026-12-18', vsPlanDays: 2,
      },
    ])
  })

  it('leaves out hours dated after today', () => {
    const later: GtDirectHours = { packageId: DAILY_RP.pkg.id, itemId: 'it-struct', workDate: '2026-12-16', hours: 80, otHours: 0 }
    const out = leafFigures(DAILY_RP, nodes, leaves, { ...SLICE, hours: [...RP_DIRECT_HOURS, later] }, RP_TODAY)
    expect(out[0].totalHours).toBe(550)
  })
})

describe('packageForecast', () => {
  it('finishes with the latest leaf: 20/12/2026 against 31/01/2027, nothing missing', () => {
    expect(packageForecast(figures, DAILY_RP.pkg.endDate)).toEqual({
      finishDate: '2026-12-20', vsEndDays: -42, missing: 0, allDone: false,
    })
  })

  it('counts a leaf with progress and neither hours nor a first event as missing', () => {
    const bare = leafFigures({ ...DAILY_RP, pctEvents: [] }, nodes, leaves, SLICE, RP_TODAY)
    expect(packageForecast(bare, DAILY_RP.pkg.endDate)).toMatchObject({ finishDate: '2026-12-18', missing: 1 })
  })
})

describe('scopeTrend (R3-TREND, AM3-1)', () => {
  it('runs the package over the leaves WITH hours, from the first hours or event day to today', () => {
    const t = scopeTrend(figures, RP_TODAY)
    expect(t?.map((p) => p.day)).toEqual([
      '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15',
    ])
    expect(t?.map((p) => p.hours)).toEqual([80, 160, 150, 180, null, null, null, null])
    expect(t?.[0].ratio).toBeNull()
    // Ends on the package figure of the table: 570 / 302,5 (Floor, without hours, left out).
    expect(t?.at(-1)?.ratio).toBeCloseTo(570 / 302.5, 9)
  })

  it('runs one leaf alone: Structure 2,4 on 09/12 and 2,0 from 11/12', () => {
    const t = scopeTrend(figures.filter((f) => f.node.item.id === 'it-struct'), RP_TODAY)
    expect(t?.[0]).toEqual({ day: '2026-12-08', hours: 80, ratio: null })
    expect(t?.[1].ratio).toBeCloseTo(2.4, 12)
    expect(t?.at(-1)).toEqual({ day: '2026-12-15', hours: null, ratio: 2 })
  })

  it('is null for a scope without direct hours', () => {
    expect(scopeTrend(figures.filter((f) => f.node.item.id === 'it-floor'), RP_TODAY)).toBeNull()
    expect(scopeTrend([], RP_TODAY)).toBeNull()
  })
})
