import { describe, expect, it } from 'vitest'
import { material, project } from '../../../domain/vattu/__fixtures__/context'
import type { LineProgress, ProjectFigures, Request, RequestLine } from '../../../domain/vattu/types'
import {
  buildProjectRows, DEFAULT_PROJECT_FILTERS, lateLinesByProject, managerOptions, type ProjectFilters,
} from './projectRows'

const fig = (projectId: string, materialId: string, over: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
  returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...over,
})

const STAMP = { createdAt: '', createdByName: null, updatedAt: '', updatedByName: null }
const request = (id: string, projectId: string): Request => ({
  ...STAMP, id, number: id, projectId, requestDate: '2026-11-01', approverName: null, note: null, sourceFile: null, historical: false,
})
const reqLine = (id: string, requestId: string, over: Partial<RequestLine> = {}): RequestLine => ({
  ...STAMP, id, requestId, materialId: 'm:VT001', seq: 1, qty: 10, qtyOnHand: null, needBy: '2026-12-01',
  purchaseStatus: 'requested', closed: false, closedAt: null, cancelled: false, ycxkNo: null, note: null, historical: false, ...over,
})
const progress = (lineId: string, delivered: number): LineProgress => ({
  lineId, delivered, lastDeliveredOn: null, deliveryCount: 1, putAway: 0, places: null,
})

const SON = material('VT002', 'Lít', 'VTTH_SON', { unitPrice: 100 })
const CHOI = material('VT001', 'Cái', 'VTTH', { unitPrice: 10 })
const GANG = material('VT003', 'Đôi', 'BHLD')
const PROJECTS = [
  project('P2', { name: 'Formosa 4', manager: 'Nguyễn Văn A / Trần B', phase: 'ongoing' }),
  project('P1', { name: 'Bạch Hổ', manager: 'Trần B; Lê C', phase: 'upcoming' }),
  project('P3', { name: 'Dự án cũ', active: false, phase: 'done' }),
]
const FIGURES = [
  fig('p:P1', 'm:VT002', { budget: 10, requested: 8, delivered: 6, issued: 5 }),
  fig('p:P1', 'm:VT001', { budget: 4, requested: 4, delivered: 4, issued: 4 }),
  fig('p:P1', 'm:VT003', { budget: 2, requested: 2, issued: 2 }),
  fig('p:P2', 'm:VT003', { requested: 3, issued: 1 }),
]

const rows = (patch: Partial<ProjectFilters> = {}) => buildProjectRows({
  projects: PROJECTS,
  figures: FIGURES,
  materials: [SON, CHOI, GANG],
  late: new Map([['p:P1', 2]]),
  filters: { ...DEFAULT_PROJECT_FILTERS, ...patch },
})

describe('lateLinesByProject', () => {
  it('counts the open lines past their need-by day per project (ALR-1)', () => {
    const late = lateLinesByProject(
      [request('r1', 'p:P1'), request('r2', 'p:P2')],
      [
        reqLine('a', 'r1'),
        reqLine('b', 'r1', { needBy: '2026-12-05' }),
        reqLine('c', 'r1', { closed: true }),
        reqLine('d', 'r2'),
        reqLine('e', 'r2', { cancelled: true }),
      ],
      new Map([['d', progress('d', 10)]]),
      '2026-12-05',
    )
    expect([...late]).toEqual([['p:P1', 1]])
  })
})

describe('buildProjectRows', () => {
  it('lists active projects by code with their values, % used against the budget value and late lines', () => {
    const r = rows()
    expect(r.map((x) => x.project.code)).toEqual(['P1', 'P2'])
    expect(r[0]).toMatchObject({ budget: 1040, requested: 840, delivered: 640, issued: 540, lateLines: 2 })
    expect(r[0].pctUsed).toBeCloseTo(540 / 1040)
    expect(r[0].unpriced).toEqual(['m:VT003'])
    // No budget value → no % used (B38).
    expect(r[1]).toMatchObject({ budget: 0, pctUsed: null, lateLines: 0 })
  })

  it('filters by status, phase, Giám sát trưởng split on / , ; and code or name', () => {
    expect(rows({ status: 'inactive' }).map((x) => x.project.code)).toEqual(['P3'])
    expect(rows({ status: 'all' }).map((x) => x.project.code)).toEqual(['P1', 'P2', 'P3'])
    expect(rows({ phase: 'ongoing' }).map((x) => x.project.code)).toEqual(['P2'])
    expect(rows({ manager: 'Trần B' }).map((x) => x.project.code)).toEqual(['P1', 'P2'])
    expect(rows({ manager: 'Lê C' }).map((x) => x.project.code)).toEqual(['P1'])
    expect(rows({ search: 'bach ho' }).map((x) => x.project.code)).toEqual(['P1'])
    expect(rows({ search: 'p2' }).map((x) => x.project.code)).toEqual(['P2'])
  })
})

describe('managerOptions', () => {
  it('splits every Giám sát trưởng into distinct names, in order (B40)', () => {
    expect(managerOptions(PROJECTS)).toEqual(['Lê C', 'Nguyễn Văn A', 'Trần B'])
  })
})
