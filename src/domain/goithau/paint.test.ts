import { describe, expect, it } from 'vitest'
import {
  RP_ISSUES, RP_ITEMS, RP_MATERIALS, RP_PACKAGE, RP_PAINT_SYSTEMS, RP_STEPS, RP_WORKBOOK_AREAS,
} from './__fixtures__/dailyRp'
import {
  actualLossFactor, computedPlans, effectiveThinnerId, materialPlans, paintControl, paintStatus, requiredPaintL,
  systemNormPct, theoreticalForDoneL, thinnerControl,
} from './paint'
import { buildItemTree } from './tree'
import type { GtIssue, GtPaintSystem } from './types'

const tree = buildItemTree(RP_ITEMS)
const FIXTURE_AREAS = new Map([['it-struct', 500], ['it-truss', 100], ['it-floor', 4500]])
const materialsById = new Map(RP_MATERIALS.map((m) => [m.id, m]))
const system = (stepId: string) => RP_PAINT_SYSTEMS.find((s) => s.stepId === stepId) as GtPaintSystem
const plansOf = (areas: Map<string, number>) =>
  computedPlans({ systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, leafArea: areas, packageNormPct: 10 })
/** Aᵢ at today (P1 figures). */
const DONE = new Map([
  ['st-s1', 400], ['st-s2', 300], ['st-s3', 300], ['st-s4', 100], ['st-s5', 100], ['st-t1', 50], ['st-t2', 50],
  ['st-f1', 3600], ['st-f2', 2700], ['st-f3', 1800], ['st-f4', 900],
])

describe('paint formulas (GT-CALC-P1..P4, R3-8)', () => {
  it('requires area × coef × NDFT / (10 × VS × (1 − LF)) litres', () => {
    expect(requiredPaintL(4954.496, 25, 85, 65, 50)).toBeCloseTo(323.9478, 4)
    expect(requiredPaintL(318, 100, 85, 65, 50)).toBeCloseTo(83.1692, 4)
  })

  it('gives the R3-8 example: 65,3846 L theoretical, +7,06 % over, LF 0,53297', () => {
    expect(theoreticalForDoneL(1000, 25, 85, 65, 50)).toBeCloseTo(65.3846, 4)
    expect(paintStatus(70, theoreticalForDoneL(1000, 25, 85, 65, 50), 1000, 5)).toBe('over')
    expect(70 / theoreticalForDoneL(1000, 25, 85, 65, 50) - 1).toBeCloseTo(0.0706, 4)
    expect(actualLossFactor(1000, 25, 85, 65, 70)).toBeCloseTo(0.53297, 5)
    expect(actualLossFactor(1000, 25, 85, 65, 0)).toBeNull()
  })

  it('keeps a negative actual LF when less was issued than the area done needs (R8-VT-3); 0 stays 0', () => {
    // Net paint for 1000 m² is 1000 × 0,25 × 85 / 650 = 32,6923 L: 10 L issued reads 1 − 32,6923 / 10.
    expect(actualLossFactor(1000, 25, 85, 65, 10)).toBeCloseTo(1 - 32.6923077 / 10, 6)
    expect(actualLossFactor(1000, 25, 85, 65, (1000 * 0.25 * 85) / 650)).toBe(0)
    expect(actualLossFactor(1000, 25, 85, 65, -1)).toBeNull()
  })

  it('gives Coat 3: theoretical 153,248 L at LF 45 %, 80 L issued → −5,36 %', () => {
    // coef 100 %, NDFT 100, VS 50 → 0,2 L/m²; 421,432 m² → net 84,2864 L, theoretical 84,2864 / 0,55 = 153,248 L.
    expect(theoreticalForDoneL(421.432, 100, 100, 50, 45)).toBeCloseTo(153.248, 6)
    expect(actualLossFactor(421.432, 100, 100, 50, 80)).toBeCloseTo(-0.05358, 5)
    expect(paintStatus(80, 153.248, 421.432, 5)).toBe('under')
  })

  it('reads the status in order: no issue, before work, over, under, within', () => {
    const t = theoreticalForDoneL(1000, 25, 85, 65, 50)
    expect(paintStatus(0, t, 1000, 5)).toBe('noIssue')
    expect(paintStatus(10, 0, 0, 5)).toBe('beforeWork')
    expect(paintStatus(60, t, 1000, 5)).toBe('under')
    expect(paintStatus(66, t, 1000, 5)).toBe('within')
    expect(paintStatus(66, t, 1000, 0.5)).toBe('over')
  })

  it('takes the system thinner and norm, else the paint’s and the package’s', () => {
    expect(effectiveThinnerId(system('st-s1'), materialsById)).toBe('m-14')
    expect(effectiveThinnerId({ ...system('st-s1'), thinnerId: 'm-16' }, materialsById)).toBe('m-16')
    expect(systemNormPct(system('st-s1'), RP_PACKAGE)).toBe(10)
    expect(systemNormPct({ ...system('st-s1'), thinnerNormPct: 0 }, RP_PACKAGE)).toBe(0)
  })
})

describe('computedPlans (GT-CALC-P6) with the workbook areas (QL_Son D8:D23)', () => {
  const plans = plansOf(RP_WORKBOOK_AREAS)

  it('rounds up Σ Req per paint and Σ Req × norm (+ non-system paint plans × norm) per thinner', () => {
    expect(Object.fromEntries(plans)).toEqual({
      'm-01': 408, 'm-02': 425, 'm-03': 1438, 'm-04': 1234, 'm-05': 1072, 'm-06': 2407, 'm-07': 2407, 'm-08': 878,
      'm-14': 160, 'm-15': 668, 'm-16': 222,
    })
  })

  it('keys only the computed materials: no non-system paint, solvent or other', () => {
    for (const id of ['m-09', 'm-10', 'm-11', 'm-12', 'm-13', 'm-17', 'm-18']) expect(plans.has(id)).toBe(false)
  })

  it('computes a thinner from non-system paints alone, only when one of them has a plan (AM3-7)', () => {
    const only = computedPlans({ systems: [], materials: RP_MATERIALS, leafArea: RP_WORKBOOK_AREAS, packageNormPct: 10 })
    expect(Object.fromEntries(only)).toEqual({ 'm-14': 12, 'm-16': 10 })
    const typed = RP_MATERIALS.map((m) => (m.id === 'm-15' ? { ...m, planQty: 50 } : m))
    const plans = materialPlans(typed, computedPlans({ systems: [], materials: typed, leafArea: RP_WORKBOOK_AREAS, packageNormPct: 10 }), true)
    expect(plans.get('m-15')).toEqual({ effective: 50, computed: null, override: null })
  })

  it('keys a thinner of a system even when its Req is 0 (a contributing quantity exists)', () => {
    const plans = computedPlans({ systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, leafArea: new Map(), packageNormPct: 10 })
    expect(plans.get('m-15')).toBe(0)
    expect(plans.get('m-14')).toBe(12)
  })
})

describe('materialPlans (AC-9, CR3-8)', () => {
  const computed = plansOf(FIXTURE_AREAS)

  it('gives a non-admin only the effective plan', () => {
    const viewer = materialPlans(RP_MATERIALS, computed, false)
    expect(viewer.get('m-01')).toEqual({ effective: 59 })
    expect(Object.keys(viewer.get('m-01') ?? {})).toEqual(['effective'])
    expect(Object.keys(viewer.get('m-13') ?? {})).toEqual(['effective'])
    expect(viewer.get('m-13')).toEqual({ effective: 3000 })
    expect(viewer.get('m-15')).toEqual({ effective: computed.get('m-15') })
  })

  it('gives the admin the computed figure and the override beside it', () => {
    expect(materialPlans(RP_MATERIALS, computed, true).get('m-01')).toEqual({ effective: 59, computed: 59, override: null })
    const typed = RP_MATERIALS.map((m) => (m.id === 'm-01' ? { ...m, planQty: 400 } : m))
    expect(materialPlans(typed, computed, true).get('m-01')).toEqual({ effective: 400, computed: 59, override: 400 })
    expect(materialPlans(typed, computed, false).get('m-01')).toEqual({ effective: 400 })
    expect(materialPlans(RP_MATERIALS, computed, true).get('m-13')).toEqual({ effective: 3000, computed: null, override: null })
    expect(materialPlans(RP_MATERIALS, computed, true).get('m-17')).toEqual({ effective: 120, computed: null, override: null })
  })
})

describe('paintControl (GT-CALC-P3/P4, GT-STK-6 Kiểm soát sơn)', () => {
  const control = paintControl({
    nodes: tree, steps: RP_STEPS, systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, issues: RP_ISSUES,
    doneByStep: DONE, leafArea: FIXTURE_AREAS, warnPct: 5, upTo: '2026-12-15',
  })

  it('lists the leaves with a system in tree order, their system steps by seq', () => {
    expect(control.map((l) => l.itemId)).toEqual(['it-struct', 'it-truss', 'it-floor'])
    expect(control[0].rows.map((r) => r.stepId)).toEqual(['st-s1', 'st-s2', 'st-s3', 'st-s4'])
  })

  it('gives Structure Lớp 1: done 400, T 26,1538, issued 28 → over, LF 0,53297', () => {
    const row = control[0].rows[0]
    expect(row).toMatchObject({ stepId: 'st-s1', stepName: 'Lớp 1', paintId: 'm-01', paintName: 'Interzinc 52E, Grey', doneM2: 400, issuedL: 28, lfTheory: 0.5, status: 'over' })
    expect(row.requiredL).toBeCloseTo(32.6923, 4)
    expect(row.theoreticalL).toBeCloseTo(26.1538, 4)
    expect(row.deltaL).toBeCloseTo(28 - 26.1538, 4)
    expect(row.lfActual).toBeCloseTo(0.53297, 5)
    expect(control[0].rows[1]).toMatchObject({ issuedL: 0, status: 'noIssue', lfActual: null })
  })

  it('totals a leaf: Σ issued against Σ T', () => {
    const total = control[0].total
    const t = control[0].rows.reduce((s, r) => s + r.theoreticalL, 0)
    expect(total.issuedL).toBe(28)
    expect(total.theoreticalL).toBeCloseTo(t, 9)
    expect(total.deltaL).toBeCloseTo(28 - t, 9)
    expect(total.status).toBe(paintStatus(28, t, 1100, 5))
    expect(total.lfActual).toBeCloseTo(0.53297, 5)
    expect(control[1].total).toMatchObject({ issuedL: 0, status: 'noIssue', lfActual: null })
  })

  it('keeps the negative actual LF, row and leaf total, when less was issued than the area done needs (R8-VT-3)', () => {
    // Structure Lớp 1: done 400 m², net 400 × 0,25 × 85 / 650 = 13,0769 L; 10 L issued reads −30,77 %.
    const under = paintControl({
      nodes: tree, steps: RP_STEPS, systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS,
      issues: RP_ISSUES.map((i) => (i.id === 'i-1' ? { ...i, qty: 10 } : i)),
      doneByStep: DONE, leafArea: FIXTURE_AREAS, warnPct: 5, upTo: '2026-12-15',
    })
    expect(under[0].rows[0]).toMatchObject({ issuedL: 10, status: 'under' })
    expect(under[0].rows[0].lfActual).toBeCloseTo(-0.307692, 6)
    expect(under[0].rows[0].deltaL).toBeCloseTo(10 - under[0].rows[0].theoreticalL, 9)
    expect(under[0].total).toMatchObject({ issuedL: 10, status: 'under' })
    expect(under[0].total.lfActual).toBeCloseTo(-0.307692, 6)
  })

  it('gives KL thi công = done × coef / 100 per row (R8-VT-3)', () => {
    expect(control[0].rows[0]).toMatchObject({ doneM2: 400, coefPct: 25, builtM2: 100 })
    expect(control[0].rows[2]).toMatchObject({ doneM2: 300, coefPct: 100, builtM2: 300 })
    const systems = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s1' ? { ...s, coefPct: 120 } : s))
    const out = paintControl({
      nodes: tree, steps: RP_STEPS, systems, materials: RP_MATERIALS, issues: RP_ISSUES,
      doneByStep: new Map([['st-s1', 200]]), leafArea: FIXTURE_AREAS, warnPct: 5, upTo: '2026-12-15',
    })
    expect(out[0].rows[0]).toMatchObject({ doneM2: 200, coefPct: 120, builtM2: 240 })
  })

  describe('Coat 3 and the Cộng row LF lý thuyết (R8-VT-3)', () => {
    // Truss: Lớp 1 T 100 L at LF 40 % (300 m² × 0,2 L/m² = 60 L net); Lớp 2 T 153,248 L at LF 45 %, 80 L issued.
    const coat = (stepId: string, lfPct: number) => ({ ...system(stepId), coefPct: 100, ndftUm: 100, vsPct: 50, lfPct })
    const systems = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-t1' ? coat('st-t1', 40) : s.stepId === 'st-t2' ? coat('st-t2', 45) : s))
    const issue: GtIssue = { ...RP_ISSUES[0], id: 'i-c3', itemId: 'it-truss', stepId: 'st-t2', materialId: 'm-02', qty: 80 }
    const truss = paintControl({
      nodes: tree, steps: RP_STEPS, systems, materials: RP_MATERIALS, issues: [issue],
      doneByStep: new Map([['st-t1', 300], ['st-t2', 421.432]]), leafArea: FIXTURE_AREAS, warnPct: 5, upTo: '2026-12-15',
    }).find((l) => l.itemId === 'it-truss')!

    it('shows Coat 3’s LF thực tế −5,36 %, status under', () => {
      const row = truss.rows.find((r) => r.stepId === 'st-t2')!
      expect(row.theoreticalL).toBeCloseTo(153.248, 6)
      expect(row.lfActual).toBeCloseTo(-0.05358, 5)
      expect(row.status).toBe('under')
    })

    it('weights LF lý thuyết over the rows with a theoretical figure: 1 − 144,2864 / 253,248 = 43,03 %', () => {
      expect(truss.rows.find((r) => r.stepId === 'st-t1')!.theoreticalL).toBeCloseTo(100, 9)
      expect(truss.total.lfTheory).toBeCloseTo(1 - 144.2864 / 253.248, 9)
      expect(truss.total.lfTheory).toBeCloseTo(0.4303, 4)
      expect(truss.total.lfActual).toBeCloseTo(-0.05358, 5)
    })

    it('has no LF lý thuyết while nothing is done', () => {
      const idle = paintControl({
        nodes: tree, steps: RP_STEPS, systems, materials: RP_MATERIALS, issues: [issue],
        doneByStep: new Map(), leafArea: FIXTURE_AREAS, warnPct: 5, upTo: '2026-12-15',
      }).find((l) => l.itemId === 'it-truss')!
      expect(idle.total.lfTheory).toBeNull()
    })
  })

  it('counts issues up to upTo only, and flags an issue before any work', () => {
    const early = paintControl({
      nodes: tree, steps: RP_STEPS, systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, issues: RP_ISSUES,
      doneByStep: new Map(), leafArea: FIXTURE_AREAS, warnPct: 5, upTo: '2026-12-09',
    })
    expect(early[0].rows[0]).toMatchObject({ issuedL: 28, doneM2: 0, status: 'beforeWork' })
    const before = paintControl({
      nodes: tree, steps: RP_STEPS, systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, issues: RP_ISSUES,
      doneByStep: DONE, leafArea: FIXTURE_AREAS, warnPct: 5, upTo: '2026-12-08',
    })
    expect(before[0].rows[0].issuedL).toBe(0)
  })
})

describe('thinnerControl (GT-CALC-P5, CR3-12, R3-9)', () => {
  const run = (issues: GtIssue[], systems = RP_PAINT_SYSTEMS) =>
    thinnerControl({ nodes: tree, systems, materials: RP_MATERIALS, issues, pkg: RP_PACKAGE, upTo: '2026-12-15' })

  it('gives Floor GTA220 13 / Intergard 251 100 = 13 % within, Structure under, the package over every issue', () => {
    const out = run(RP_ISSUES)
    expect(out.leaf).toEqual([
      { itemId: 'it-struct', thinnerId: 'm-14', paintIssuedL: 28, thinnerIssuedL: 0, ratio: 0, normPct: 10, status: 'under' },
      { itemId: 'it-floor', thinnerId: 'm-14', paintIssuedL: 100, thinnerIssuedL: 13, ratio: 0.13, normPct: 10, status: 'within' },
    ])
    expect(out.package).toEqual([
      { itemId: null, thinnerId: 'm-14', paintIssuedL: 128, thinnerIssuedL: 13, ratio: 13 / 128, normPct: 10, status: 'within' },
    ])
  })

  it('weights the norms by paint issued and uses each system’s thinner', () => {
    const systems = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s1' ? { ...s, thinnerNormPct: 20 } : s))
    const out = run(RP_ISSUES, systems)
    expect(out.package[0].normPct).toBeCloseTo((28 * 20 + 100 * 10) / 128, 9)
    const own = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s1' ? { ...s, thinnerId: 'm-16' } : s))
    expect(run(RP_ISSUES, own).leaf[0]).toMatchObject({ itemId: 'it-struct', thinnerId: 'm-16', paintIssuedL: 28 })
  })

  it('books a non-system paint with its default thinner and the package norm, «Chung cả gói» in the package only', () => {
    const extra: GtIssue = { ...RP_ISSUES[3], id: 'i-9', itemId: null, materialId: 'm-11', qty: 100 }
    const thinner: GtIssue = { ...RP_ISSUES[3], id: 'i-10', itemId: null, materialId: 'm-16', qty: 15 }
    const out = run([extra, thinner])
    expect(out.leaf).toEqual([])
    expect(out.package).toEqual([
      { itemId: null, thinnerId: 'm-16', paintIssuedL: 100, thinnerIssuedL: 15, ratio: 0.15, normPct: 10, status: 'within' },
    ])
    expect(run([thinner]).package[0]).toMatchObject({ paintIssuedL: 0, ratio: null, normPct: 10, status: 'thinnerOnly' })
    expect(run([{ ...thinner, qty: 30 }, extra]).package[0].status).toBe('over')
  })
})
