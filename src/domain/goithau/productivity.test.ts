import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_DIRECT_HOURS, RP_ITEMS, RP_STEPS } from './__fixtures__/dailyRp'
import { hoursByLeaf, itemProductivity, leafProductivity, productivityTrend } from './productivity'
import { convertedByDay, stepDayFigures } from './stepAreas'
import { buildItemTree, leafNodes } from './tree'

const tree = buildItemTree(RP_ITEMS)
const hours = hoursByLeaf(RP_DIRECT_HOURS)
const converted = new Map(leafNodes(tree).map((n) => [
  n.item.id, convertedByDay(stepDayFigures(DAILY_RP, n.item), RP_STEPS.filter((s) => s.itemId === n.item.id)),
]))
const none = new Map<string, number>()

describe('hoursByLeaf (GT-CALC-11)', () => {
  it('adds OT to the direct hours per leaf and day', () => {
    expect([...(hours.get('it-struct') ?? none)]).toEqual([
      ['2026-12-08', 80], ['2026-12-09', 160], ['2026-12-10', 150], ['2026-12-11', 160],
    ])
    expect([...(hours.get('it-truss') ?? none)]).toEqual([['2026-12-11', 20]])
    expect(hours.has('it-floor')).toBe(false)
  })
})

describe('leafProductivity (GT-CALC-13, R3-2)', () => {
  it('is Σ hours / Σ m² quy đổi: the R3-2 example gives 2,0', () => {
    const h = new Map([['d1', 80], ['d2', 80], ['d3', 80]])
    const c = new Map([['d2', 100], ['d3', 20]])
    expect(leafProductivity(h, c, 'd3')).toEqual({ totalHours: 240, convertedM2: 120, ratio: 2, hourDays: 3, avgHoursPerDay: 80 })
  })

  it('reads the fixture to 15/12: Structure 550 h / 275 = 2,0, Truss 0,7273, Floor "-"', () => {
    const s = leafProductivity(hours.get('it-struct') ?? none, converted.get('it-struct') ?? none, '2026-12-15')
    expect(s).toEqual({ totalHours: 550, convertedM2: 275, ratio: 2, hourDays: 4, avgHoursPerDay: 137.5 })
    expect(leafProductivity(hours.get('it-truss') ?? none, converted.get('it-truss') ?? none, '2026-12-15').ratio)
      .toBeCloseTo(0.7272727, 6)
    const floor = leafProductivity(none, converted.get('it-floor') ?? none, '2026-12-15')
    expect(floor).toEqual({ totalHours: 0, convertedM2: 2430, ratio: null, hourDays: 0, avgHoursPerDay: null })
  })

  it('counts only days up to upTo and has no ratio without m²', () => {
    expect(leafProductivity(hours.get('it-struct') ?? none, converted.get('it-struct') ?? none, '2026-12-08'))
      .toEqual({ totalHours: 80, convertedM2: 0, ratio: null, hourDays: 1, avgHoursPerDay: 80 })
  })
})

describe('itemProductivity (AM3-1)', () => {
  it('sums groups and the package over the leaves WITH hours only: 570 / 302,5 = 1,884297…', () => {
    const perLeaf = new Map([
      ['it-struct', { totalHours: 550, convertedM2: 275 }],
      ['it-truss', { totalHours: 20, convertedM2: 27.5 }],
      ['it-floor', { totalHours: 0, convertedM2: 2430 }],
    ])
    const out = itemProductivity(tree, perLeaf)
    expect(out.byItem.get('it-struct')?.ratio).toBe(2)
    expect(out.byItem.get('it-truss')?.ratio).toBeCloseTo(0.7272727, 6)
    expect(out.byItem.get('it-floor')).toEqual({ totalHours: 0, convertedM2: 2430, ratio: null })
    expect(out.byItem.get('it-11')).toEqual({ totalHours: 570, convertedM2: 302.5, ratio: 570 / 302.5 })
    expect(out.byItem.get('it-11')?.ratio).toBeCloseTo(1.8842975, 6)
    expect(out.byItem.get('it-root')?.ratio).toBeCloseTo(1.8842975, 6)
    expect(out.package).toEqual({ totalHours: 570, convertedM2: 302.5, ratio: 570 / 302.5 })
  })

  it('shows "-" for a group whose leaves all lack hours', () => {
    const perLeaf = new Map([['it-struct', { totalHours: 0, convertedM2: 275 }], ['it-truss', { totalHours: 0, convertedM2: 27.5 }]])
    const out = itemProductivity(tree, perLeaf)
    expect(out.byItem.get('it-11')).toEqual({ totalHours: 0, convertedM2: 0, ratio: null })
    expect(out.package.ratio).toBeNull()
  })
})

describe('productivityTrend (R3-TREND)', () => {
  it('pads every day with the hours and the cumulative ratio (R3-2: d2 1,6, d3 2,0)', () => {
    const h = new Map([['2026-01-01', 80], ['2026-01-02', 80], ['2026-01-03', 80]])
    const c = new Map([['2026-01-02', 100], ['2026-01-03', 20]])
    expect(productivityTrend(h, c, '2026-01-01', '2026-01-04')).toEqual([
      { day: '2026-01-01', hours: 80, ratio: null },
      { day: '2026-01-02', hours: 80, ratio: 1.6 },
      { day: '2026-01-03', hours: 80, ratio: 2 },
      { day: '2026-01-04', hours: null, ratio: 2 },
    ])
  })

  it('gives the Structure trend 12/08 (80, -), 12/09 (160, 2,4), 12/10 (150, 2,2286), 12/11 (160, 2,0)', () => {
    const t = productivityTrend(hours.get('it-struct') ?? none, converted.get('it-struct') ?? none, '2026-12-08', '2026-12-11')
    expect(t.map((p) => p.hours)).toEqual([80, 160, 150, 160])
    expect(t[0].ratio).toBeNull()
    expect(t[1].ratio).toBeCloseTo(2.4, 12)
    expect(t[2].ratio).toBeCloseTo(2.2285714, 6)
    expect(t[3].ratio).toBeCloseTo(2, 12)
  })
})
