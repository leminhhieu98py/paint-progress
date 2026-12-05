import { describe, expect, it } from 'vitest'
import { computeVtAlerts, type VtAlert } from '../../../domain/vattu/alerts'
import { material, project, SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type { Batch, LineProgress, ProjectFigures, Request, RequestLine, StockRow } from '../../../domain/vattu/types'
import {
  buildAlertInput, groupAlerts, overviewStats, projectPasses, projectValueRows, projectValueTotals, traceHref,
} from './overviewData'

const STAMP = { createdAt: '', createdByName: null, updatedAt: '', updatedByName: null }
const SON = material('VT002', 'Lít', 'VTTH_SON', { name: 'Sơn lót', unitPrice: 100, warnThreshold: 20 })
const CHOI = material('VT001', 'Cái', 'VTTH', { name: 'Chổi', unitPrice: 10 })
const GANG = material('VT003', 'Đôi', 'BHLD', { name: 'Găng tay' })
const OLD = material('VT009', 'Cái', 'VTTH', { active: false })
const P1 = project('P1', { name: 'Dự án 1', phase: 'ongoing', endDate: '2026-12-20' })
const P2 = project('P2', { name: 'Dự án 2', phase: 'upcoming' })
const P3 = project('P3', { name: 'Dự án 3', active: false, phase: 'done' })
const TODAY = '2026-12-05'

const fig = (projectId: string, materialId: string, over: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
  returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...over,
})
const req = (id: string, projectId: string): Request => ({
  ...STAMP, id, number: id, projectId, requestDate: '2026-11-01', approverName: null, note: null, sourceFile: null, historical: false,
})
const rline = (id: string, requestId: string, materialId: string, qty: number, over: Partial<RequestLine> = {}): RequestLine => ({
  ...STAMP, id, requestId, materialId, seq: 1, qty, qtyOnHand: null, needBy: null, purchaseStatus: 'requested', closed: false,
  closedAt: null, cancelled: false, ycxkNo: 'Y1', note: null, historical: false, ...over,
})
const prog = (lineId: string, delivered: number): LineProgress => ({
  lineId, delivered, lastDeliveredOn: null, deliveryCount: 0, putAway: 0, places: null,
})
const stockRow = (materialId: string, qty: number, batchId: string | null = null): StockRow => ({
  materialId, warehouseId: 'w1', locationId: null, batchId, qty, firstInOn: null,
})
const BATCH: Batch = { id: 'b1', materialId: SON.id, batchNo: 'L-01', mfgDate: null, expiryDate: '2026-12-01' }

const FIGURES = [
  fig(P1.id, SON.id, { budget: 10, requested: 8, delivered: 6, issued: 9 }),
  fig(P1.id, CHOI.id, { budget: 4, requested: 2, delivered: 2, issued: 1 }),
  fig(P2.id, GANG.id, { requested: 3, delivered: 3, issued: 3 }),
  fig(P3.id, CHOI.id, { budget: 1, requested: 1, delivered: 1, issued: 1 }),
]
const REQUESTS = [req('r1', P1.id), req('r2', P2.id), req('r3', P3.id)]
const LINES = [
  rline('l1', 'r1', SON.id, 5, { needBy: '2026-12-01' }),
  rline('l2', 'r1', CHOI.id, 2),
  rline('l3', 'r2', GANG.id, 4, { needBy: '2026-11-30' }),
  rline('l4', 'r2', SON.id, 1, { closed: true }),
  rline('l5', 'r3', CHOI.id, 3, { needBy: '2026-10-01' }),
  rline('l6', 'r1', SON.id, 2, { cancelled: true }),
]
const PROGRESS = [prog('l1', 1), prog('l2', 2), prog('l3', 0)]
const STOCK = [stockRow(SON.id, 7, 'b1'), stockRow(CHOI.id, 0), stockRow(GANG.id, 3)]

const input = () => buildAlertInput({
  today: TODAY, settings: SETTINGS, projects: [P1, P2, P3], materials: [SON, CHOI, GANG, OLD], figures: FIGURES,
  requests: REQUESTS, lines: LINES, progress: PROGRESS, stock: STOCK, batches: [BATCH], assets: [],
})

describe('buildAlertInput', () => {
  it('joins lines to their project and delivered quantity, sums batch stock and the physical stock', () => {
    const i = input()
    expect(i.lines.find((l) => l.id === 'l1')).toEqual({
      id: 'l1', projectId: P1.id, materialId: SON.id, qty: 5, delivered: 1, needBy: '2026-12-01', closed: false,
      cancelled: false, ycxkNo: 'Y1',
    })
    expect(i.lines.find((l) => l.id === 'l5')?.delivered).toBe(0)
    expect(i.batchStock).toEqual([{ batchId: 'b1', materialId: SON.id, warehouseId: 'w1', expiryDate: '2026-12-01', qty: 7 }])
    expect(i.materialStock).toContainEqual({ materialId: SON.id, qty: 7 })
    expect(i.settings).toEqual({ batchWarnDays: 30, shortageWarnDays: 30, ycxkWarnDays: 30 })
  })
})

describe('projectPasses', () => {
  it('filters by status (active by default) and phase', () => {
    expect(projectPasses(P1, { status: 'active', phase: null })).toBe(true)
    expect(projectPasses(P3, { status: 'active', phase: null })).toBe(false)
    expect(projectPasses(P3, { status: 'inactive', phase: null })).toBe(true)
    expect(projectPasses(P3, { status: 'all', phase: 'done' })).toBe(true)
    expect(projectPasses(P1, { status: 'all', phase: 'done' })).toBe(false)
  })
})

describe('overviewStats', () => {
  const alerts = computeVtAlerts(input())
  const stock = new Map([[SON.id, 7], [CHOI.id, 0], [GANG.id, 3]])
  const stats = (keep: (id: string) => boolean) => overviewStats({
    materials: [SON, CHOI, GANG, OLD], stock, requests: REQUESTS, lines: LINES, progress: PROGRESS, alerts, keepProject: keep,
  })

  it('counts active codes, codes in stock (C8), the stock value without unpriced codes (B38)', () => {
    const s = stats(() => true)
    expect(s.activeCodes).toBe(3)
    expect(s.stockedCodes).toBe(2)
    expect(s.stockValue).toEqual({ value: 700, unpriced: 1, priced: 1 })
    expect(s.belowThreshold).toBe(1)
  })

  it('counts distinct materials waiting for purchase and late, with their lines (B39), in the projects kept', () => {
    const all = stats(() => true)
    // Open, not delivered in full: l1 (SON), l3 (GANG), l5 (CHOI); l2 delivered, l4 closed, l6 cancelled.
    expect(all.pending).toEqual({ materials: 3, lines: 3 })
    expect(all.late).toEqual({ materials: 3, lines: 3 })
    const active = stats((id) => id !== P3.id)
    expect(active.pending).toEqual({ materials: 2, lines: 2 })
    expect(active.late).toEqual({ materials: 2, lines: 2 })
  })
})

describe('projectValueRows', () => {
  const rows = projectValueRows({ projects: [P1, P2, P3], materials: [SON, CHOI, GANG], figures: FIGURES, keepProject: (id) => id !== P3.id })

  it('values each project with figures, ordered by code, leaving unpriced materials out (B38)', () => {
    expect(rows.map((r) => r.project.code)).toEqual(['P1', 'P2'])
    expect(rows[0]).toMatchObject({ budget: 1040, requested: 820, delivered: 620, issued: 910, left: 220 })
    expect(rows[0].pctUsed).toBeCloseTo(0.875)
    // P2 only has an unpriced material and no budget line: nothing to value, nothing left.
    expect(rows[1]).toMatchObject({ budget: 0, requested: 0, issued: 0, left: null, pctUsed: null })
  })

  it('totals the rows', () => {
    const t = projectValueTotals(rows)
    expect(t).toMatchObject({ budget: 1040, requested: 820, delivered: 620, issued: 910, left: 220 })
    expect(t.pctUsed).toBeCloseTo(0.875)
  })
})

describe('groupAlerts', () => {
  const alerts = computeVtAlerts(input())
  const groups = groupAlerts({ alerts, projects: [P1, P2, P3], materials: [SON, CHOI, GANG], keepProject: (id) => id !== P3.id })

  it('groups by severity red, orange, yellow, then by project (B42) with the workshop last', () => {
    expect(groups.map((g) => g.severity)).toEqual(['red', 'orange', 'yellow'])
    const red = groups[0]
    expect(red.projects.map((p) => p.project?.code ?? null)).toEqual(['P1', 'P2', null])
    expect(red.count).toBe(red.projects.reduce((s, p) => s + p.alerts.length, 0))
    // Inactive P3 is filtered out; its late line does not show.
    expect(red.projects.flatMap((p) => p.alerts).some((a) => a.projectId === P3.id)).toBe(false)
    expect(groups[2].projects).toEqual([{ projectId: null, project: null, alerts: [expect.objectContaining({ kind: 'below_threshold' })] }])
  })

  it('orders a project\'s alerts by rule, then material code', () => {
    const p1 = groups[0].projects[0].alerts.map((a) => `${a.code}:${a.materialId}`)
    expect(p1).toEqual([...p1].sort())
  })
})

describe('traceHref', () => {
  const base = { severity: 'red', code: 'ALR-1', projectId: null, materialId: null, lineId: null, batchId: null, warehouseId: null, days: null, value: null } as const
  const materials = new Map([[SON.id, SON]])
  const batches = new Map([[BATCH.id, BATCH]])
  const projects = new Map([[P1.id, P1]])
  const href = (a: Partial<VtAlert>) => traceHref({ ...base, kind: 'late_delivery', ...a }, materials, batches, projects)

  it('opens the trace of the batch, else the material code, else the project', () => {
    expect(href({ kind: 'batch_expired', materialId: SON.id, batchId: 'b1' })).toMatch(/\/vat-tu\/truy-xuat\?code=VT002&batch=L-01$/)
    expect(href({ materialId: SON.id, projectId: P1.id })).toMatch(/\/vat-tu\/truy-xuat\?code=VT002$/)
    expect(href({ kind: 'no_ycxk', projectId: P1.id })).toMatch(/\/vat-tu\/truy-xuat\?project=P1$/)
    expect(href({})).toBeNull()
  })
})
