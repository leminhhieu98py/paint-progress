import { describe, expect, it } from 'vitest'
import { kpiSeries } from '../kpi'
import { DAILY_RP, RP_ITEMS, RP_PACKAGE, RP_PLANS, RP_STEPS, RP_TODAY } from './__fixtures__/dailyRp'
import { gtWeightedKpiSeries, kpiFacts, kpiRange, planCurveArea, scopeHasPlan, stepKpiEntries } from './kpi'
import { leafProgressOf, packageProgress, type LeafProgress } from './progress'
import { stepDayFigures } from './stepAreas'
import { buildItemTree, leafNodes } from './tree'
import type { ActualStageDay } from '../kpi'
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
