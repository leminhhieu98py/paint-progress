import { describe, expect, it } from 'vitest'
import { material, project, SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type { BudgetLine, ProjectFigures } from '../../../domain/vattu/types'
import type { MonthlyFigures } from '../../../lib/vattuApi'
import {
  budgetAlerts, budgetTotals, buildBudgetRows, DEFAULT_BUDGET_FILTERS, topUsed, trendPoints, trendRange,
  type BudgetFilters,
} from './budgetRows'

const fig = (projectId: string, materialId: string, over: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
  returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...over,
})

const line = (projectId: string, materialId: string, qty: number, over: Partial<BudgetLine> = {}): BudgetLine => ({
  id: `l:${projectId}:${materialId}`, projectId, materialId, qty, note: null, removedAt: null,
  createdAt: '', createdByName: null, updatedAt: '', updatedByName: null, ...over,
})

const SON = material('VT002', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy', unitPrice: 100 })
const CHOI = material('VT001', 'Cái', 'VTTH', { name: 'Chổi quét', unitPrice: 10, warnThreshold: 5 })
const GANG = material('VT003', 'Đôi', 'BHLD', { name: 'Găng tay' })
const MATERIALS = [SON, CHOI, GANG]
const P1 = project('P1', { name: 'Dự án 1', phase: 'ongoing' })
const P2 = project('P2', { name: 'Dự án 2', phase: 'upcoming' })
const PROJECTS = [P1, P2]

const FIGURES = [
  fig('p:P1', 'm:VT002', { budget: 10, requested: 8, delivered: 6, undelivered: 2, issued: 9, returned: 1, returnedGood: 1 }),
  fig('p:P2', 'm:VT002', { budget: 5, requested: 5, delivered: 5, issued: 2 }),
  fig('p:P1', 'm:VT001', { budget: 4, requested: 0, issued: 0 }),
  fig('p:P2', 'm:VT003', { requested: 3, delivered: 3, issued: 3 }),
]

const STOCK = new Map([['m:VT002', 7], ['m:VT001', 5]])
const ALERTS = budgetAlerts({ today: '2026-12-05', settings: SETTINGS, projects: PROJECTS, materials: MATERIALS, figures: FIGURES, stock: STOCK })

const rows = (patch: Partial<BudgetFilters> = {}, figures = FIGURES) => buildBudgetRows({
  filters: { ...DEFAULT_BUDGET_FILTERS, ...patch },
  figures,
  lines: [line('p:P1', 'm:VT002', 10, { note: 'đợt 1' }), line('p:P1', 'm:VT001', 9, { removedAt: '2026-12-01' })],
  materials: MATERIALS,
  projects: PROJECTS,
  stock: STOCK,
  alerts: ALERTS,
})

describe('budgetAlerts', () => {
  it('finds Vượt Budget (I > R) per project and material and Dưới ngưỡng from the workshop stock', () => {
    const kinds = ALERTS.map((a) => `${a.kind}:${a.projectId ?? '-'}:${a.materialId}`)
    expect(kinds).toContain('over_request:p:P1:m:VT002')
    expect(kinds).toContain('below_threshold:-:m:VT001')
    expect(kinds).not.toContain('over_request:p:P2:m:VT003')
  })

  it('reads no Dưới ngưỡng when the stock could not be read', () => {
    const none = budgetAlerts({ today: '2026-12-05', settings: SETTINGS, projects: PROJECTS, materials: MATERIALS, figures: FIGURES, stock: null })
    expect(none.some((a) => a.kind === 'below_threshold')).toBe(false)
  })
})

describe('buildBudgetRows', () => {
  it('sums every project per material in Toàn xưởng, by code, with the workshop stock', () => {
    const r = rows()
    expect(r.map((x) => x.material.code)).toEqual(['VT001', 'VT002', 'VT003'])
    const son = r[1]
    expect(son.project).toBeNull()
    expect(son.figures.budget).toBe(15)
    expect(son.calc.requested).toBe(13)
    expect(son.calc.issued).toBe(11)
    expect(son.calc.projectStock).toBe(3)
    expect(son.workshopStock).toBe(7)
    expect(son.pairs).toEqual(['p:P1|m:VT002', 'p:P2|m:VT002'])
    expect(son.alerts.map((a) => a.kind)).toContain('over_request')
    // A material with no budget line anywhere has no budget.
    expect(r[2].figures.budget).toBeNull()
  })

  it('lists one row per project and material in Theo dự án, with its live budget line', () => {
    const r = rows({ view: 'project' })
    expect(r.map((x) => x.key)).toEqual(['p:P1|m:VT001', 'p:P1|m:VT002', 'p:P2|m:VT002', 'p:P2|m:VT003'])
    expect(r[1].line?.note).toBe('đợt 1')
    // A removed line is no line.
    expect(r[0].line).toBeNull()
    expect(r[1].workshopStock).toBeNull()
    expect(r[1].calc.pctUsed).toBeCloseTo(0.9)
  })

  it('filters by project, phase, group, code or name without tones, and alerts only', () => {
    expect(rows({ view: 'project', projectId: 'p:P2' }).map((x) => x.key)).toEqual(['p:P2|m:VT002', 'p:P2|m:VT003'])
    expect(rows({ view: 'project', phase: 'ongoing' }).map((x) => x.key)).toEqual(['p:P1|m:VT001', 'p:P1|m:VT002'])
    expect(rows({ group: 'BHLD' }).map((x) => x.material.code)).toEqual(['VT003'])
    expect(rows({ search: 'son lot' }).map((x) => x.material.code)).toEqual(['VT002'])
    // Toàn xưởng over one project sums that project only.
    expect(rows({ projectId: 'p:P2', search: 'VT002' })[0].figures.budget).toBe(5)
    expect(rows({ view: 'project', alertsOnly: true }).map((x) => x.key)).toEqual(['p:P1|m:VT002'])
    // In Toàn xưởng a material keeps its own alerts (Dưới ngưỡng).
    expect(rows({ alertsOnly: true }).map((x) => x.material.code)).toEqual(['VT001', 'VT002'])
  })
})

describe('per-pair formulas (§4 per project and material)', () => {
  // The reviewer's example: P1 B=10 R=15, P2 B=10 R=0, P3 no line R=5.
  const P3 = project('P3', { name: 'Dự án 3' })
  const PAIRS = [
    fig('p:P1', 'm:VT002', { budget: 10, requested: 15 }),
    fig('p:P2', 'm:VT002', { budget: 10, requested: 0 }),
    fig('p:P3', 'm:VT002', { requested: 5 }),
  ]
  const build = (view: BudgetFilters['view']) => buildBudgetRows({
    filters: { ...DEFAULT_BUDGET_FILTERS, view },
    figures: PAIRS,
    lines: [],
    materials: MATERIALS,
    projects: [...PROJECTS, P3],
    stock: STOCK,
    alerts: [],
  })

  it('sums Nhu cầu mua thêm and Budget còn lại over the pairs in Toàn xưởng', () => {
    const [son] = build('workshop')
    expect(son.calc.needToBuy).toBe(10)
    // P3 has no budget line: it is left out of Budget còn lại.
    expect(son.calc.budgetLeft).toBe(5)
    expect(son.calc.budget).toBe(20)
    expect(son.calc.requested).toBe(20)
    expect(son.calc.pctRequested).toBeCloseTo(1)
  })

  it('totals the strip the same in both views', () => {
    for (const view of ['workshop', 'project'] as const) {
      const t = budgetTotals(build(view))
      expect(t.mode).toBe('qty')
      expect(t.needToBuy).toBe(10)
      expect(t.budgetLeft).toBe(5)
    }
  })
})

describe('budgetTotals', () => {
  it('totals values and leaves unpriced materials out, counted (B38)', () => {
    const t = budgetTotals(rows())
    expect(t.mode).toBe('value')
    // Budget: VT002 15 × 100 + VT001 4 × 10; VT003 has no price.
    expect(t.budget).toBe(1540)
    expect(t.requested).toBe(1300)
    expect(t.issued).toBe(1100)
    expect(t.budgetLeft).toBe(200 + 40)
    expect(t.needToBuy).toBe(200 + 40)
    expect(t.unpriced).toBe(1)
  })

  it('counts Vượt Budget (ALR-2) as distinct materials with their lines, and Dưới ngưỡng', () => {
    const t = budgetTotals(rows({ view: 'project' }))
    expect(t.overBudget).toEqual({ materials: 1, lines: 1 })
    expect(t.belowThreshold).toBe(1)
  })

  it('sums quantities in the unit when one material is shown (R-UNITS)', () => {
    const t = budgetTotals(rows({ search: 'VT003' }))
    expect(t.mode).toBe('qty')
    expect(t.unit).toBe('Đôi')
    expect(t.requested).toBe(3)
    expect(t.budget).toBe(0)
    expect(t.unpriced).toBe(0)
  })
})

describe('topUsed', () => {
  it('ranks materials by net use (issued − returned to good stock), by value, priced only', () => {
    expect(topUsed(rows({ view: 'project' }))).toEqual([
      { key: 'm:VT002', label: 'VT002', title: 'VT002 · Sơn lót epoxy', value: 1000 },
    ])
  })

  it('ranks by quantity when one material is shown', () => {
    expect(topUsed(rows({ search: 'VT003' }))).toEqual([
      { key: 'm:VT003', label: 'VT003', title: 'VT003 · Găng tay', value: 3 },
    ])
  })
})

describe('trendRange and trendPoints', () => {
  it('takes the 12 months to today without a range, and a range as it is', () => {
    expect(trendRange(null, null, '2026-12-05')).toEqual({
      from: '2026-01-01', to: '2026-12-05',
      months: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'],
    })
    expect(trendRange('2026-02-10', '2026-03-15', '2026-12-05')).toEqual({ from: '2026-02-10', to: '2026-03-15', months: ['2026-02', '2026-03'] })
    expect(trendRange(null, '2025-03-15', '2026-12-05').from).toBe('2024-04-01')
  })

  it('sums the net use and the requests of the shown pairs per month, months without data at 0', () => {
    const shown = rows({ view: 'project', projectId: 'p:P1' })
    const month = (m: string, projectId: string, materialId: string, over: Partial<MonthlyFigures>): MonthlyFigures => ({
      month: `${m}-01`, projectId, materialId, requested: 0, delivered: 0, putAway: 0, issued: 0, returned: 0, returnedGood: 0, ...over,
    })
    const points = trendPoints(
      [
        month('2026-11', 'p:P1', 'm:VT002', { issued: 3, returnedGood: 1, requested: 2 }),
        month('2026-11', 'p:P2', 'm:VT002', { issued: 50 }),
        month('2026-12', 'p:P1', 'm:VT001', { requested: 4 }),
      ],
      ['2026-10', '2026-11', '2026-12'],
      shown,
    )
    expect(points).toEqual([
      { month: '2026-10', used: 0, requested: 0 },
      { month: '2026-11', used: 200, requested: 200 },
      { month: '2026-12', used: 0, requested: 40 },
    ])
  })
})
