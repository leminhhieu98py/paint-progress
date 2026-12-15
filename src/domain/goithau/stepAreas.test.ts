import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_ITEMS, RP_STEPS } from './__fixtures__/dailyRp'
import { leafProgressOf } from './progress'
import { cumulativeStepArea, convertedByDay, firstLiveEventDay, stepDayFigures } from './stepAreas'
import { buildItemTree, leafNodes } from './tree'
import type { GtItem } from './types'

const leaf = (id: string): GtItem => RP_ITEMS.find((i) => i.id === id) as GtItem
const stepsOf = (itemId: string) => RP_STEPS.filter((s) => s.itemId === itemId)

describe('stepDayFigures (GT-CALC-9, R3-ACTUAL)', () => {
  it('books each step’s net m² on its work date, nets of 0 left out, sorted by day then step', () => {
    const rows = stepDayFigures(DAILY_RP, leaf('it-struct'))
    expect(rows.map((r) => [r.day, r.stageId, r.areaM2])).toEqual([
      ['2026-12-09', 'st-s1', 100], ['2026-12-09', 'st-s2', 100], ['2026-12-09', 'st-s3', 100],
      ['2026-12-09', 'st-s4', 100], ['2026-12-09', 'st-s5', 100],
      ['2026-12-10', 'st-s1', 300],
      ['2026-12-11', 'st-s2', 200], ['2026-12-11', 'st-s3', 200],
    ])
    expect(rows[0]).toEqual({ stageId: 'st-s1', stageName: 'Lớp 1', day: '2026-12-09', areaM2: 100 })
  })

  it('leaves undone events out and reads a percent leaf from its % events', () => {
    expect(stepDayFigures(DAILY_RP, leaf('it-truss')).map((r) => [r.day, r.stageId, r.areaM2])).toEqual([
      ['2026-12-11', 'st-t1', 50], ['2026-12-11', 'st-t2', 50],
    ])
    expect(stepDayFigures(DAILY_RP, leaf('it-floor')).map((r) => [r.day, r.stageId, r.areaM2])).toEqual([
      ['2026-12-09', 'st-f1', 2250], ['2026-12-09', 'st-f2', 1350], ['2026-12-09', 'st-f3', 450],
      ['2026-12-11', 'st-f1', 1350], ['2026-12-11', 'st-f2', 1350], ['2026-12-11', 'st-f3', 1350], ['2026-12-11', 'st-f4', 900],
    ])
  })

  it('uses the current step names (AM-11)', () => {
    const renamed = { ...DAILY_RP, steps: RP_STEPS.map((s) => (s.id === 'st-t1' ? { ...s, name: 'Lót' } : s)) }
    expect(stepDayFigures(renamed, leaf('it-truss'))[0].stageName).toBe('Lót')
  })
})

describe('cumulativeStepArea / convertedByDay / firstLiveEventDay', () => {
  const structure = stepDayFigures(DAILY_RP, leaf('it-struct'))

  it('sums a step’s rows up to and including the day (Aᵢ(d))', () => {
    expect(cumulativeStepArea(structure, 'st-s2', '2026-12-10')).toBe(100)
    expect(cumulativeStepArea(structure, 'st-s2', '2026-12-08')).toBe(0)
    expect(cumulativeStepArea(structure, 'st-s1', '2026-12-15')).toBe(400)
  })

  it('equals LeafProgress.stages at today (GT-CALC-9 = GT-CALC-1/2)', () => {
    const tree = buildItemTree(RP_ITEMS)
    for (const node of leafNodes(tree)) {
      const rows = stepDayFigures(DAILY_RP, node.item)
      const progress = leafProgressOf(node, DAILY_RP)
      for (const sp of progress.stages) {
        expect(cumulativeStepArea(rows, sp.stage.id, '2026-12-15')).toBeCloseTo(sp.cumulativeAreaM2, 9)
      }
    }
    expect(stepsOf('it-struct').map((s) => cumulativeStepArea(structure, s.id, '2026-12-15'))).toEqual([400, 300, 300, 100, 100])
  })

  it('gives C′(d) = Σ wᵢ × net per day, days at 0 absent (GT-CALC-12)', () => {
    const c = (id: string) => [...convertedByDay(stepDayFigures(DAILY_RP, leaf(id)), stepsOf(id))]
      .map(([d, v]) => [d, Math.round(v * 1e6) / 1e6])
    expect(c('it-struct')).toEqual([['2026-12-09', 100], ['2026-12-10', 75], ['2026-12-11', 100]])
    expect(c('it-truss')).toEqual([['2026-12-11', 27.5]])
    expect(c('it-floor')).toEqual([['2026-12-09', 1215], ['2026-12-11', 1215]])
  })

  it('finds the first live event day of a leaf', () => {
    expect(firstLiveEventDay(DAILY_RP, 'it-struct')).toBe('2026-12-09')
    expect(firstLiveEventDay(DAILY_RP, 'it-truss')).toBe('2026-12-11')
    expect(firstLiveEventDay(DAILY_RP, 'it-floor')).toBe('2026-12-09')
    expect(firstLiveEventDay(DAILY_RP, 'it-none')).toBeNull()
    const undone = { ...DAILY_RP, zoneEvents: DAILY_RP.zoneEvents.filter((e) => e.zoneId !== 'z-t1') }
    expect(firstLiveEventDay(undone, 'it-truss')).toBeNull()
  })
})
