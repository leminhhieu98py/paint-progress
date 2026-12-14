import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_PCT_EVENTS, RP_STEPS, RP_ZONE_EVENTS, RP_ZONES } from './__fixtures__/dailyRp'
import { packageDayRows, percentDayFigures, zoneDayFigures } from './dayFigures'
import { buildItemTree } from './tree'

const structSteps = RP_STEPS.filter((s) => s.itemId === 'it-struct')
const areas = new Map(RP_ZONES.map((z) => [z.id, z.areaM2]))
const structEvents = RP_ZONE_EVENTS.filter((e) => e.itemId === 'it-struct')

describe('zoneDayFigures (GT-CALC-5)', () => {
  it('adds the zone area to the steps gone up and takes it off the steps gone down', () => {
    // 10/12: S2 0→1 (+200 on 1), S3 0→2 (+100 on 1, 2), S3 2→1 (−100 on 2).
    const day = zoneDayFigures(structEvents, structSteps, areas, '2026-12-10')
    expect([...day.entries()]).toEqual([['st-s1', 300], ['st-s2', 0], ['st-s3', 0], ['st-s4', 0], ['st-s5', 0]])
  })

  it('keeps a net decrease negative', () => {
    const down = structEvents.filter((e) => e.id === 4)
    expect(zoneDayFigures(down, structSteps, areas, '2026-12-10').get('st-s2')).toBe(-100)
  })

  it('skips undone events and other days', () => {
    const trussSteps = RP_STEPS.filter((s) => s.itemId === 'it-truss')
    const truss = RP_ZONE_EVENTS.filter((e) => e.itemId === 'it-truss')
    expect([...zoneDayFigures(truss, trussSteps, areas, '2026-12-11').values()]).toEqual([50, 50, 0, 0, 0])
    expect([...zoneDayFigures(truss, trussSteps, areas, '2026-12-12').values()]).toEqual([0, 0, 0, 0, 0])
  })

  it('resolves from/to through the step ids against the CURRENT steps (AM-11)', () => {
    // Lớp 3 had no progress and was deleted after the events: 0055 renumbers
    // the rest 1..4, so the snapshots 2→4 and 4→5 no longer name current seqs.
    const current = structSteps
      .filter((s) => s.id !== 'st-s3')
      .map((s, i) => ({ ...s, seq: i + 1 }))
    const ev = (id: number, from: string, to: string, fromSeq: number, toSeq: number) => ({
      ...structEvents[0], id, zoneId: 'z-s2', fromStepId: from, toStepId: to, fromSeq, toSeq, workDate: '2026-12-20',
    })
    const up = zoneDayFigures([ev(20, 'st-s2', 'st-s4', 2, 4)], current, areas, '2026-12-20')
    expect([...up.entries()]).toEqual([['st-s1', 0], ['st-s2', 0], ['st-s4', 200], ['st-s5', 0]])
    const last = zoneDayFigures([ev(21, 'st-s4', 'st-s5', 4, 5)], current, areas, '2026-12-20')
    expect([...last.entries()]).toEqual([['st-s1', 0], ['st-s2', 0], ['st-s4', 0], ['st-s5', 200]])
  })

  it('falls back to the snapshot seq for a null (not started) or unknown step id', () => {
    const ev = { ...structEvents[0], zoneId: 'z-s2', fromStepId: null, toStepId: 'st-gone', fromSeq: 0, toSeq: 2, workDate: '2026-12-20' }
    expect([...zoneDayFigures([ev], structSteps, areas, '2026-12-20').values()]).toEqual([200, 200, 0, 0, 0])
  })

  it('uses the current zone area, not the snapshot (CR-14)', () => {
    const resized = new Map(areas).set('z-s2', 250)
    expect(zoneDayFigures(structEvents, structSteps, resized, '2026-12-11').get('st-s2')).toBe(250)
  })
})

describe('percentDayFigures', () => {
  it('sums (to − from)/100 × area per step, skipping undone and other days', () => {
    const day = percentDayFigures(RP_PCT_EVENTS, 4500, '2026-12-11')
    expect([...day.entries()]).toEqual([['st-f1', 1350], ['st-f2', 1350], ['st-f3', 1350], ['st-f4', 900]])
    const undone = RP_PCT_EVENTS.map((e) => (e.id === 7 ? { ...e, undoneAt: 'x' } : e))
    expect(percentDayFigures(undone, 4500, '2026-12-11').has('st-f4')).toBe(false)
    expect(percentDayFigures(RP_PCT_EVENTS, 4500, '2026-12-10').size).toBe(0)
    expect(percentDayFigures([{ ...RP_PCT_EVENTS[0], workDate: '2026-12-10', fromPct: 50, toPct: 20 }], 4500, '2026-12-10').get('st-f1'))
      .toBe(-1350)
  })
})

describe('packageDayRows', () => {
  const tree = buildItemTree(DAILY_RP.items)

  it('lists leaves in tree order × steps by seq, leaving out zero rows', () => {
    expect(packageDayRows(DAILY_RP, tree, '2026-12-11')).toEqual([
      { workName: '1.1.1 Structure', stageName: 'Lớp 2', areaM2: 200 },
      { workName: '1.1.1 Structure', stageName: 'Lớp 3', areaM2: 200 },
      { workName: '1.1.2 Truss Row', stageName: 'Lớp 1', areaM2: 50 },
      { workName: '1.1.2 Truss Row', stageName: 'Lớp 2', areaM2: 50 },
      { workName: '1.2 Floor CD', stageName: 'Lớp 1', areaM2: 1350 },
      { workName: '1.2 Floor CD', stageName: 'Lớp 2', areaM2: 1350 },
      { workName: '1.2 Floor CD', stageName: 'Lớp 3', areaM2: 1350 },
      { workName: '1.2 Floor CD', stageName: 'Lớp 4', areaM2: 900 },
    ])
    expect(packageDayRows(DAILY_RP, tree, '2026-12-10')).toEqual([
      { workName: '1.1.1 Structure', stageName: 'Lớp 1', areaM2: 300 },
    ])
    expect(packageDayRows(DAILY_RP, tree, '2026-12-12')).toEqual([])
  })
})
