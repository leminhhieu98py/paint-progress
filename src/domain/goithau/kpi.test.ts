import { describe, expect, it } from 'vitest'
import { kpiSeries } from '../kpi'
import { DAILY_RP, RP_ITEMS, RP_PACKAGE, RP_PLANS, RP_STEPS, RP_TODAY } from './__fixtures__/dailyRp'
import {
  gtLeafKpiFacts, gtWeightedKpiSeries, kpiFacts, kpiRange, kpiRangeForScope, planCurveArea, scopeHasPlan, stepKpiEntries,
} from './kpi'
import { leafProgressOf, packageProgress, type LeafProgress } from './progress'
import { stepDayFigures } from './stepAreas'
import { buildItemTree, leafNodes } from './tree'
import type { ActualStageDay, KpiDay } from '../kpi'
import type { GtPlan } from './types'

const tree = buildItemTree(RP_ITEMS)
const leafList = leafNodes(tree)
const leaves = new Map<string, LeafProgress>(leafList.map((n) => [n.item.id, leafProgressOf(n, DAILY_RP)]))
const rowsByLeaf = new Map<string, ActualStageDay[]>(leafList.map((n) => [n.item.id, stepDayFigures(DAILY_RP, n.item)]))
const plan = (id: string) => RP_PLANS.find((p) => p.id === id) as GtPlan
const range = kpiRange(RP_PACKAGE, RP_PLANS, RP_TODAY)
const series = (scopeId: string | null, plans = RP_PLANS) =>
  gtWeightedKpiSeries({ nodes: tree, leaves, steps: RP_STEPS, plans, rowsByLeaf, scopeId, ...range, today: RP_TODAY })
const at = (s: ReturnType<typeof series>, day: string) => s.find((d) => d.day === day)!

describe('planCurveArea (CR3-7)', () => {
  const structure = rowsByLeaf.get('it-struct')!
  const truss = rowsByLeaf.get('it-truss')!

  it('follows the actual before the plan starts', () => {
    expect(planCurveArea(plan('pl-t1'), 100, truss, '2026-12-10')).toBe(0)
    const late = { ...plan('pl-s1'), startDate: '2026-12-12', endDate: '2026-12-13' }
    expect(planCurveArea(late, 500, structure, '2026-12-10')).toBe(400)
  })

  it('then adds a flat rate from the baseline Aᵢ(start − 1), stops at the end and clamps at the leaf area', () => {
    expect(planCurveArea(plan('pl-s1'), 500, structure, '2026-12-11')).toBe(300)
    expect(planCurveArea(plan('pl-s1'), 500, structure, '2026-12-13')).toBe(500)
    expect(planCurveArea(plan('pl-s1'), 500, structure, '2026-12-20')).toBe(500)
    const late = { ...plan('pl-s1'), startDate: '2026-12-11', endDate: '2026-12-12' }
    expect(planCurveArea(late, 500, structure, '2026-12-12')).toBe(500)
  })

  it('spreads the remaining area when the plan has none (P null)', () => {
    expect(planCurveArea(plan('pl-t1'), 100, truss, '2026-12-15')).toBe(50)
    const lateNull = { ...plan('pl-s1'), startDate: '2026-12-11', endDate: '2026-12-11', plannedAreaM2: null }
    // Remaining at the start of 11/12: 500 − 400 = 100 over one day.
    expect(planCurveArea(lateNull, 500, structure, '2026-12-11')).toBe(500)
  })
})

describe('kpiRange', () => {
  it('runs from the earlier of package start and first plan to the later of today and last plan end', () => {
    expect(range).toEqual({ from: '2026-12-01', to: '2026-12-20' })
    expect(kpiRange(RP_PACKAGE, [], '2026-12-15')).toEqual({ from: '2026-12-01', to: '2026-12-15' })
    expect(kpiRange({ ...RP_PACKAGE, startDate: '2026-12-20' }, [], '2026-12-15')).toEqual({ from: '2026-12-20', to: '2026-12-20' })
  })
})

describe('gtWeightedKpiSeries (GT-CALC-10, GT-KPI-2)', () => {
  const pkg = series(null)

  it('has one row per day of the range', () => {
    expect(pkg).toHaveLength(20)
    expect(pkg[0].day).toBe('2026-12-01')
    expect(pkg[19].day).toBe('2026-12-20')
  })

  it('weights the plan curves like the progress tree', () => {
    expect(at(pkg, '2026-12-08').planCumShare).toBe(0)
    expect(at(pkg, '2026-12-09').planCumShare).toBeCloseTo(0.04275, 12)
    expect(at(pkg, '2026-12-09').planM2).toBeCloseTo(4.275, 10)
    expect(at(pkg, '2026-12-11').planCumShare).toBeCloseTo(0.13045, 12)
    expect(at(pkg, '2026-12-15').planCumShare).toBeCloseTo(0.26075, 12)
  })

  it('weights the actual by work date and reaches the P1 package progress at today', () => {
    expect(at(pkg, '2026-12-09').actualCumShare).toBeCloseTo(0.2205, 12)
    expect(at(pkg, '2026-12-09').actualM2).toBeCloseTo(22.05, 10)
    expect(at(pkg, '2026-12-15').actualCumShare).toBeCloseTo(0.530375, 12)
    expect(at(pkg, '2026-12-15').actualCumShare).toBeCloseTo(packageProgress(tree, leaves), 12)
    expect(at(pkg, '2026-12-16')).toMatchObject({ actualM2: null, actualCumShare: null })
    expect(at(pkg, '2026-12-16').planCumShare).toBeGreaterThan(0.26075)
  })

  it('reads one item’s own value for a scope', () => {
    const group = series('it-11')
    expect(at(group, '2026-12-11').planCumShare).toBeCloseTo(0.9 * 0.15 + 0.1 * 0.04, 12)
    expect(at(series('it-floor'), '2026-12-15').planCumShare).toBeCloseTo(0.28, 12)
    expect(at(series('it-floor'), '2026-12-15').actualCumShare).toBeCloseTo(0.54, 12)
  })

  it('lets a step without a plan contribute 0', () => {
    const onlyFloor = series(null, RP_PLANS.filter((p) => p.itemId === 'it-floor'))
    expect(at(onlyFloor, '2026-12-15').planCumShare).toBeCloseTo(0.45 * 0.28, 12)
    expect(at(series(null, []), '2026-12-15').planCumShare).toBe(0)
  })

  it('gives the facts of the last day up to today (+26,96 points)', () => {
    const facts = kpiFacts(pkg, RP_TODAY)
    expect(facts.planPct).toBeCloseTo(0.26075, 12)
    expect(facts.actualPct).toBeCloseTo(0.530375, 12)
    expect(facts.gapPoints).toBeCloseTo(26.9625, 10)
    expect(kpiFacts(pkg, '2026-11-30')).toEqual({ planPct: null, actualPct: null, gapPoints: null })
    expect(kpiFacts([], RP_TODAY)).toEqual({ planPct: null, actualPct: null, gapPoints: null })
  })
})

describe('stepKpiEntries + main kpiSeries (GT-KPI-3)', () => {
  const node = leafList.find((n) => n.item.id === 'it-struct')!
  const input = { node, steps: RP_STEPS, plans: RP_PLANS, rows: rowsByLeaf.get('it-struct')!, leafAreaM2: 500 }

  it('builds one entry per planned step of the leaf', () => {
    const entries = stepKpiEntries({ ...input, stepId: 'st-s1' })
    expect(entries).toHaveLength(1)
    expect(entries[0].computedAreaM2).toBe(500)
    expect(entries[0].actual.map((r) => [r.day, r.areaM2])).toEqual([['2026-12-09', 100], ['2026-12-10', 300]])
    expect(stepKpiEntries({ ...input, stepId: null })).toHaveLength(1)
    expect(stepKpiEntries({ ...input, stepId: 'st-s2' })).toEqual([])
  })

  it('feeds the main KPI series: 100 m²/day plan, 100 then 300 actual, 80 % at the end', () => {
    const s = kpiSeries(stepKpiEntries({ ...input, stepId: 'st-s1' }), RP_TODAY)
    expect(s.map((d) => d.day)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
    expect(s.map((d) => d.planM2)).toEqual([100, 100, 100, 100, 100])
    expect(s.map((d) => d.actualM2)).toEqual([100, 300, 0, 0, 0])
    expect(s[4].planCumShare).toBe(1)
    expect(s[4].actualCumShare).toBe(0.8)
  })
})

describe('scopeHasPlan', () => {
  it('is true when a leaf under the scope has a plan', () => {
    expect(scopeHasPlan(tree, RP_PLANS, null)).toBe(true)
    expect(scopeHasPlan(tree, RP_PLANS, 'it-11')).toBe(true)
    expect(scopeHasPlan(tree, RP_PLANS.filter((p) => p.itemId === 'it-floor'), 'it-11')).toBe(false)
    expect(scopeHasPlan(tree, [], null)).toBe(false)
  })
})

describe('kpiRangeForScope (R8-KPI-3)', () => {
  // A 01/11–30/11, B 15/12–31/01 (contract-rel5 §4.3).
  const pkg = { ...RP_PACKAGE, startDate: '2026-11-01', endDate: '2027-01-31' }
  const p = (id: string, itemId: string, stepId: string, startDate: string, endDate: string): GtPlan =>
    ({ ...plan('pl-s1'), id, itemId, stepId, startDate, endDate })
  const plans = [p('a1', 'A', 'sa', '2026-11-01', '2026-11-30'), p('b1', 'B', 'sb', '2026-12-15', '2027-01-31')]
  const run = (leafIds: string[], over: Partial<{ stepId: string | null; lastActualDay: string | null; today: string }> = {}) =>
    kpiRangeForScope({ pkg, plans, leafIds: new Set(leafIds), stepId: null, lastActualDay: null, today: '2026-12-03', ...over })

  it('spans only the plans of the scope’s leaves', () => {
    expect(run(['A'])).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(run(['A', 'B'])).toEqual({ from: '2026-11-01', to: '2027-01-31' })
    expect(run(['B'])).toEqual({ from: '2026-12-15', to: '2027-01-31' })
  })

  it('extends the end to a later actual day up to today, never past today', () => {
    expect(run(['A'], { lastActualDay: '2026-12-05', today: '2026-12-10' })).toEqual({ from: '2026-11-01', to: '2026-12-05' })
    expect(run(['A'], { lastActualDay: '2026-12-05', today: '2026-12-03' })).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(run(['A'], { lastActualDay: '2026-11-20', today: '2026-12-10' })).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })

  it('takes the chosen step’s plan only', () => {
    expect(run(['A', 'B'], { stepId: 'sb' })).toEqual({ from: '2026-12-15', to: '2027-01-31' })
  })

  it('falls back to the package start up to today without a plan in scope', () => {
    expect(run(['C'])).toEqual({ from: '2026-11-01', to: '2026-12-03' })
    expect(run(['C'], { today: '2026-10-20' })).toEqual({ from: '2026-11-01', to: '2026-11-01' })
  })
})

describe('gtLeafKpiFacts (R8-KPI-2)', () => {
  const day = (d: string, planM2: number, actualM2: number | null): KpiDay =>
    ({ day: d, planM2, actualM2, planCumShare: 0, actualCumShare: actualM2 === null ? null : 0 })
  const series = [
    day('2026-12-01', 6000, 2000), day('2026-12-02', 6785.09, 2932.83), day('2026-12-03', 1000, null), day('2026-12-04', 500, null),
  ]

  it('sums the plan and the actual m² up to today, each a share of the leaf’s planned total: 51,61 % and 19,91 %', () => {
    const facts = gtLeafKpiFacts(series, 24772.5, '2026-12-02')
    expect(facts.planM2).toBeCloseTo(12785.09, 6)
    expect(facts.actualM2).toBeCloseTo(4932.83, 6)
    expect(facts.planPct).toBeCloseTo(0.5161, 4)
    expect(facts.actualPct).toBeCloseTo(0.1991, 4)
  })

  it('skips null actual days and has no % without a planned total', () => {
    const facts = gtLeafKpiFacts(series, 0, '2026-12-03')
    expect(facts.planM2).toBeCloseTo(13785.09, 6)
    expect(facts.actualM2).toBeCloseTo(4932.83, 6)
    expect(facts).toMatchObject({ planPct: null, actualPct: null })
    expect(gtLeafKpiFacts([], 100, '2026-12-03')).toEqual({ planM2: 0, planPct: 0, actualM2: 0, actualPct: 0 })
  })
})
