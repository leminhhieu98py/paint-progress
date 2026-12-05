import { describe, expect, it } from 'vitest'
import { material, project } from '../../../domain/vattu/__fixtures__/context'
import { monthlyStockValue } from '../../../domain/vattu/calc'
import type { Movement, MovementKind, ProjectFigures, StockRow } from '../../../domain/vattu/types'
import type { MonthlyFigures } from '../../../lib/vattuApi'
import {
  analyticsScope, budgetVsProjects, defaultAnalyticsFilters, managerOptions, monthlyExportColumns, monthlyPoints, projectSeries,
  topOver, topUsedInRange, unpricedCount, type AnalyticsFilters,
} from './analyticsData'

const SON = material('VT002', 'Lít', 'VTTH_SON', { name: 'Sơn lót', unitPrice: 100 })
const CHOI = material('VT001', 'Cái', 'VTTH', { name: 'Chổi', unitPrice: 10 })
const GANG = material('VT003', 'Đôi', 'BHLD', { name: 'Găng tay' })
const MATERIALS = [SON, CHOI, GANG]
const P1 = project('P1', { name: 'Dự án 1', manager: 'An / Bình', phase: 'ongoing' })
const P2 = project('P2', { name: 'Dự án 2', manager: 'Bình; Chi', phase: 'upcoming' })
const P3 = project('P3', { name: 'Dự án 3', manager: null, active: false, phase: 'done' })
const PROJECTS = [P1, P2, P3]
const TODAY = '2026-12-05'

const mf = (month: string, projectId: string, materialId: string, over: Partial<MonthlyFigures> = {}): MonthlyFigures => ({
  month, projectId, materialId, requested: 0, delivered: 0, putAway: 0, issued: 0, returned: 0, returnedGood: 0, ...over,
})
const mv = (kind: MovementKind, materialId: string, qty: number, occurredOn: string, over: Partial<Movement> = {}): Movement => ({
  id: `${kind}${materialId}${occurredOn}${qty}`, kind, materialId, warehouseId: 'w1', locationId: null, batchId: null, qty, occurredOn,
  projectId: null, deliveryId: null, issueLineId: null, pairId: null, reason: null, cancelled: false,
  createdAt: '', createdByName: null, updatedAt: '', updatedByName: null, ...over,
})
const fig = (projectId: string, materialId: string, over: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
  returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...over,
})

const filters = (over: Partial<AnalyticsFilters> = {}): AnalyticsFilters => ({ ...defaultAnalyticsFilters(TODAY), ...over })
const scope = (over: Partial<AnalyticsFilters> = {}) => analyticsScope(filters(over), PROJECTS, MATERIALS)

const MONTHLY = [
  mf('2026-10-01', P1.id, SON.id, { issued: 4, returnedGood: 1, returned: 2, requested: 5, putAway: 6 }),
  mf('2026-11-01', P1.id, CHOI.id, { issued: 10, requested: 3 }),
  mf('2026-11-01', P2.id, SON.id, { issued: 2, putAway: 1 }),
  mf('2026-11-01', P3.id, SON.id, { issued: 1 }),
  mf('2026-12-01', P2.id, GANG.id, { issued: 7 }),
]
const MOVEMENTS = [
  mv('opening', SON.id, 10, '2026-01-10'),
  mv('other_in', SON.id, 3, '2026-11-15'),
  mv('other_in', CHOI.id, 5, '2026-11-20', { cancelled: true }),
  mv('issue', SON.id, -4, '2026-10-05'),
  mv('other_in', SON.id, 9, '2025-11-30'),
]

/** The stock now: every non-cancelled movement summed per material, as vt_stock holds it. */
const stockNow = (moves: readonly Movement[]): StockRow[] => {
  const by = new Map<string, number>()
  for (const x of moves) if (!x.cancelled) by.set(x.materialId, (by.get(x.materialId) ?? 0) + x.qty)
  return [...by].map(([materialId, qty]) => ({ materialId, warehouseId: 'w1', locationId: null, batchId: null, qty, firstInOn: null }))
}
/** The movements a range reads: from the first day of its first month on. */
const since = (moves: readonly Movement[], from: string) => moves.filter((x) => x.occurredOn >= from)

describe('defaultAnalyticsFilters', () => {
  it('covers the last 12 months up to today, every project and material', () => {
    expect(filters()).toEqual({
      from: '2026-01-01', to: '2026-12-05', projectId: null, group: null, materialId: null, manager: null, status: 'all', phase: null,
    })
  })
})

describe('managerOptions', () => {
  it('splits Giám sát trưởng on / , ; (B40), distinct and sorted', () => {
    expect(managerOptions(PROJECTS)).toEqual(['An', 'Bình', 'Chi'])
  })
})

describe('analyticsScope', () => {
  it('keeps the projects and materials of the filters; values unless one material is chosen (R-UNITS)', () => {
    const all = scope()
    expect([...all.projects]).toEqual([P1.id, P2.id, P3.id])
    expect(all.mode).toBe('value')
    expect(all.projectFiltered).toBe(false)
    const bình = scope({ manager: 'Bình', status: 'active' })
    expect([...bình.projects]).toEqual([P1.id, P2.id])
    expect(bình.projectFiltered).toBe(true)
    expect([...scope({ phase: 'upcoming' }).projects]).toEqual([P2.id])
    expect([...scope({ group: 'VTTH' }).materials.keys()]).toEqual([CHOI.id])
    const one = scope({ materialId: SON.id })
    expect(one.mode).toBe('qty')
    expect(one.unit).toBe('Lít')
  })
})

describe('monthlyPoints', () => {
  it('sums each month in value: net use (C9), gross issues, returns, put-away, Nhập khác, requests, month-end stock', () => {
    const pts = monthlyPoints({
      monthly: MONTHLY, movements: since(MOVEMENTS, '2026-10-01'), stock: stockNow(MOVEMENTS), months: ['2026-10', '2026-11', '2026-12'],
      scope: scope(), from: '2026-10-01', to: '2026-12-05',
    })
    expect(pts).toEqual([
      { month: '2026-10', used: 300, issued: 400, returned: 200, putAway: 600, otherIn: 0, requested: 500, stock: 1500 },
      // GANG has no price: left out of every value (B38).
      { month: '2026-11', used: 400, issued: 400, returned: 0, putAway: 100, otherIn: 300, requested: 30, stock: 1800 },
      { month: '2026-12', used: 0, issued: 0, returned: 0, putAway: 0, otherIn: 0, requested: 0, stock: 1800 },
    ])
  })

  it('in one material, its quantities; a project filter leaves Nhập khác out (it has no project)', () => {
    const pts = monthlyPoints({
      monthly: MONTHLY, movements: since(MOVEMENTS, '2026-11-01'), stock: stockNow(MOVEMENTS), months: ['2026-11'],
      scope: scope({ materialId: SON.id, projectId: P2.id }), from: '2026-11-01', to: '2026-11-30',
    })
    expect(pts).toEqual([{ month: '2026-11', used: 2, issued: 2, returned: 0, putAway: 1, otherIn: null, requested: 0, stock: 18 }])
  })

  it('month-end stock = stock now less the movements after the month, equal to the ledger rebuilt from the start', () => {
    const ledger = [
      ...MOVEMENTS,
      mv('putaway', CHOI.id, 6, '2026-09-01'),
      mv('transfer_out', CHOI.id, -1, '2026-11-02'),
      mv('transfer_in', CHOI.id, 1, '2026-11-02'),
      mv('issue', SON.id, -2, '2026-12-03'),
      mv('issue', CHOI.id, -3, '2026-12-04', { cancelled: true }),
      mv('adjust', GANG.id, 4, '2026-10-20'),
    ]
    const months = ['2026-10', '2026-11']
    for (const over of [{}, { materialId: SON.id }, { group: 'VTTH' as const }]) {
      const sc = scope(over)
      const weights = [...sc.materials.values()].map((m) => (sc.mode === 'qty' ? { ...m, unitPrice: 1 } : m))
      const pts = monthlyPoints({
        monthly: [], movements: since(ledger, '2026-10-01'), stock: stockNow(ledger), months, scope: sc, from: '2026-10-01', to: '2026-11-30',
      })
      expect(pts.map((p) => ({ month: p.month, value: p.stock }))).toEqual(monthlyStockValue(ledger, weights, months))
    }
  })
})

describe('monthlyExportColumns', () => {
  it('writes Nhập khác blank when a project filter left it out', () => {
    const col = monthlyExportColumns().find((c) => c.header === 'Nhập khác')
    expect(col?.value({ month: '2026-11', used: 0, issued: 0, returned: 0, putAway: 0, otherIn: null, requested: 0, stock: 0 })).toBeNull()
  })
})

describe('projectSeries', () => {
  it('one series per project by net use, the largest first, the rest as Khác', () => {
    const s = projectSeries({ monthly: MONTHLY, months: ['2026-10', '2026-11', '2026-12'], scope: scope(), projects: PROJECTS, top: 1 })
    expect(s.series).toEqual([{ key: 's0', name: 'Dự án 1 (P1)' }, { key: 'other', name: 'Khác' }])
    expect(s.data).toEqual([
      { month: '2026-10', s0: 300, other: 0 },
      { month: '2026-11', s0: 100, other: 300 },
      { month: '2026-12', s0: 0, other: 0 },
    ])
  })
})

describe('budgetVsProjects', () => {
  const figures = [
    fig(P1.id, SON.id, { budget: 10, requested: 8, issued: 9 }),
    fig(P2.id, CHOI.id, { budget: 50, requested: 10 }),
    fig(P3.id, GANG.id, { budget: 3, issued: 1 }),
  ]
  it('budget, requested and issued of each project kept, all-time, largest budget first', () => {
    expect(budgetVsProjects({ figures, scope: scope(), projects: PROJECTS })).toEqual({
      data: [
        { code: 'P1', name: 'Dự án 1', budget: 1000, requested: 800, issued: 900 },
        { code: 'P2', name: 'Dự án 2', budget: 500, requested: 100, issued: 0 },
      ],
      total: 2,
    })
  })
})

describe('tops', () => {
  it('Top vật tư sử dụng nhiều: net use in the range, above 0', () => {
    expect(topUsedInRange({ monthly: MONTHLY, scope: scope() })).toEqual([
      { key: SON.id, label: 'VT002', title: 'VT002 · Sơn lót', value: 600 },
      { key: CHOI.id, label: 'VT001', title: 'VT001 · Chổi', value: 100 },
    ])
  })

  it('Top vật tư vượt dự kiến: Σ issued − Σ budget over the projects kept, where a budget exists', () => {
    const figures = [
      fig(P1.id, SON.id, { budget: 10, issued: 12 }),
      fig(P2.id, SON.id, { budget: 5, issued: 6 }),
      fig(P1.id, CHOI.id, { budget: 1, issued: 1 }),
      fig(P2.id, GANG.id, { issued: 4 }),
    ]
    expect(topOver({ figures, scope: scope() })).toEqual([{ key: SON.id, label: 'VT002', title: 'VT002 · Sơn lót', value: 300 }])
    expect(topOver({ figures, scope: scope({ projectId: P2.id }) })).toEqual([{ key: SON.id, label: 'VT002', title: 'VT002 · Sơn lót', value: 100 }])
  })
})

describe('unpricedCount', () => {
  it('counts the unpriced materials with a figure in scope (B38); none in quantities', () => {
    expect(unpricedCount({ monthly: MONTHLY, figures: [], scope: scope() })).toBe(1)
    expect(unpricedCount({ monthly: MONTHLY, figures: [], scope: scope({ projectId: P1.id }) })).toBe(0)
    expect(unpricedCount({ monthly: MONTHLY, figures: [], scope: scope({ materialId: GANG.id }) })).toBe(0)
  })
})
