import { describe, expect, it } from 'vitest'
import { ISSUE_WARNING_LABEL, issueWarnings } from './issueWarnings'
import type { BudgetLine, Material, ProjectFigures } from './types'

const STAMPS = { createdAt: '2026-12-01T00:00:00Z', createdByName: null, updatedAt: '2026-12-01T00:00:00Z', updatedByName: null }

const figures = (o: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId: 'p1', materialId: 'm1', budget: 10, requested: 10, delivered: 10, undelivered: 0, stored: 10, issued: 0,
  returned: 0, returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...o,
})
const budget = (o: Partial<BudgetLine> = {}): BudgetLine => ({
  ...STAMPS, id: 'b1', projectId: 'p1', materialId: 'm1', qty: 10, note: null, removedAt: null, ...o,
})
const material = (o: Partial<Material> = {}): Material => ({
  ...STAMPS, id: 'm1', code: 'M1', name: 'M1', grp: 'VTTH', unit: 'cái', spec: null, imagePath: null, unitPrice: null,
  warnThreshold: null, batchTracked: false, active: true, inUse: true, openingQty: 0, ...o,
})

describe('ISSUE_WARNING_LABEL', () => {
  it('uses the alert copy', () => {
    expect(ISSUE_WARNING_LABEL).toEqual({
      below_threshold: 'Tồn ≤ ngưỡng', over_request: 'Vượt Budget', over_budget: 'Vượt dự trù',
      over_received: 'Vượt số lượng mua', workshop_over: 'Toàn xưởng vượt dự kiến', outside_budget: 'Ngoài budget',
    })
  })
})

describe('issueWarnings (C15/ISS-3)', () => {
  const ctx = (o: Partial<Parameters<typeof issueWarnings>[2]> = {}) => ({
    figures: [figures()], budgetLines: [budget()], materials: [material()], stock: new Map([['m1', 20]]), ...o,
  })

  it('warns nothing within every limit', () => {
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 10 }], ctx())).toEqual([[]])
  })

  it('issueWarnings cumulative same-material lines', () => {
    const lines = [{ materialId: 'm1', qty: 6 }, { materialId: 'm2', qty: 1 }, { materialId: 'm1', qty: 5 }]
    const w = issueWarnings('p1', lines, ctx({
      figures: [figures(), figures({ materialId: 'm2' })],
      budgetLines: [budget(), budget({ id: 'b2', materialId: 'm2' })],
      materials: [material(), material({ id: 'm2' })],
      stock: new Map([['m1', 20], ['m2', 20]]),
    }))
    expect(w[0]).toEqual([])
    expect(w[1]).toEqual([])
    expect(w[2]).toEqual(['over_request', 'over_budget', 'over_received', 'workshop_over'])
  })

  it('adds the draft to what the project already issued', () => {
    const w = issueWarnings('p1', [{ materialId: 'm1', qty: 1 }], ctx({ figures: [figures({ issued: 10 })] }))
    expect(w[0]).toContain('over_request')
  })

  it('warns below threshold on the stock left after the line', () => {
    const c = ctx({ materials: [material({ warnThreshold: 15 })] })
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 4 }], c)).toEqual([[]])
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 5 }], c)).toEqual([['below_threshold']])
    const inactive = ctx({ materials: [material({ warnThreshold: 15, active: false })] })
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 5 }], inactive)).toEqual([[]])
  })

  it('warns outside budget with no line, a removed line or a zero line, and counts other projects for the workshop', () => {
    const none = issueWarnings('p1', [{ materialId: 'm1', qty: 1 }], ctx({ budgetLines: [], figures: [figures({ budget: null, requested: 5, delivered: 5 })] }))
    expect(none[0]).toEqual(['outside_budget'])
    const removed = ctx({ budgetLines: [budget({ removedAt: '2026-12-01T00:00:00Z' })] })
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 1 }], removed)[0]).toContain('outside_budget')
    const zero = ctx({ budgetLines: [budget({ qty: 0 })] })
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 1 }], zero)[0]).toContain('outside_budget')
    const workshop = ctx({ figures: [figures(), figures({ projectId: 'p2', budget: 5, issued: 5, requested: 5, delivered: 5 })] })
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 10 }], workshop)).toEqual([[]])
    expect(issueWarnings('p1', [{ materialId: 'm1', qty: 10.01 }], workshop)[0]).toContain('workshop_over')
  })

  it('treats a material with no figures as nothing requested, received or budgeted', () => {
    const w = issueWarnings('p1', [{ materialId: 'm9', qty: 1 }], ctx())
    expect(w[0]).toEqual(['over_request', 'over_received', 'outside_budget'])
  })

  it('warns nothing for an asset line without a material', () => {
    expect(issueWarnings('p1', [{ materialId: null, qty: 1 }], ctx())).toEqual([[]])
  })
})
