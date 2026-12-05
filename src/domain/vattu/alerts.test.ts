/*
  Unit tests for the Vật tư alert rules (spec §5 VT-ALR, §21 C14/B36/B39/B41).
  The rules live in supabase/functions/_shared/vtAlerts.ts so the vt-digest
  Edge Function runs the same code; they are tested here because the unit
  configuration scans src only. The module imports nothing, so Node runs it
  as Deno does.
*/
import { describe, expect, it } from 'vitest'
import {
  alertCounts, computeVtAlerts, daysBetween, inProjectWindow, projectsWithoutEndDate, VT_ALERT_META,
  type VtAlertInput, type VtAlertKind,
} from './alerts'

const TODAY = '2026-12-05'

function input(over: Partial<VtAlertInput> = {}): VtAlertInput {
  return {
    today: TODAY,
    settings: { batchWarnDays: 100, shortageWarnDays: 30, ycxkWarnDays: 30 },
    projects: [],
    materials: [],
    figures: [],
    lines: [],
    batchStock: [],
    materialStock: [],
    ...over,
  }
}

const fig = (o: Partial<VtAlertInput['figures'][number]> = {}) => ({
  projectId: 'p1', materialId: 'm1', budget: null, requested: 0, delivered: 0, issued: 0, ...o,
})

const line = (o: Partial<VtAlertInput['lines'][number]> = {}) => ({
  id: 'l1', projectId: 'p1', materialId: 'm1', qty: 10, delivered: 0, needBy: '2026-12-01',
  closed: false, cancelled: false, ycxkNo: 'YC-1', ...o,
})

const kinds = (i: VtAlertInput, kind: VtAlertKind) => computeVtAlerts(i).filter((a) => a.kind === kind)

describe('VT_ALERT_META', () => {
  it('names every rule with its code, severity and copy', () => {
    expect(VT_ALERT_META.late_delivery).toEqual({ code: 'ALR-1', severity: 'red', title: 'Quá hạn giao hàng' })
    expect(VT_ALERT_META.over_request).toEqual({ code: 'ALR-2', severity: 'red', title: 'Vượt Budget' })
    expect(VT_ALERT_META.over_received).toEqual({ code: 'ALR-3', severity: 'red', title: 'Vượt số lượng mua' })
    expect(VT_ALERT_META.batch_expired).toEqual({ code: 'ALR-4', severity: 'red', title: 'Batch hết hạn' })
    expect(VT_ALERT_META.over_budget).toEqual({ code: 'ALR-5', severity: 'orange', title: 'Vượt dự trù' })
    expect(VT_ALERT_META.workshop_over).toEqual({ code: 'ALR-6', severity: 'orange', title: 'Toàn xưởng vượt dự kiến' })
    expect(VT_ALERT_META.project_end_short).toEqual({
      code: 'ALR-7', severity: 'orange', title: 'Sắp kết thúc dự án nhưng chưa đủ vật tư',
    })
    expect(VT_ALERT_META.no_request).toEqual({ code: 'ALR-8', severity: 'orange', title: 'Chưa có phiếu đề xuất' })
    expect(VT_ALERT_META.no_ycxk).toEqual({ code: 'ALR-9', severity: 'orange', title: 'Chưa có YCXK' })
    expect(VT_ALERT_META.batch_expiring).toEqual({ code: 'ALR-10', severity: 'orange', title: 'Batch sắp hết hạn' })
    expect(VT_ALERT_META.below_threshold).toEqual({ code: 'ALR-11', severity: 'yellow', title: 'Tồn kho dưới ngưỡng' })
  })
})

describe('daysBetween / inProjectWindow', () => {
  it('counts whole calendar days, across months and years', () => {
    expect(daysBetween('2026-12-05', '2026-12-05')).toBe(0)
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(daysBetween('2026-03-01', '2026-02-28')).toBe(-1)
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2)
  })

  it('is active with an end date at most N days away, negative included (C14)', () => {
    expect(inProjectWindow({ active: true, endDate: '2027-01-04' }, TODAY, 30)).toBe(true)
    expect(inProjectWindow({ active: true, endDate: '2027-01-05' }, TODAY, 30)).toBe(false)
    expect(inProjectWindow({ active: true, endDate: '2026-01-01' }, TODAY, 30)).toBe(true)
    expect(inProjectWindow({ active: false, endDate: '2026-12-10' }, TODAY, 30)).toBe(false)
    expect(inProjectWindow({ active: true, endDate: null }, TODAY, 30)).toBe(false)
  })
})

describe('ALR-1 Quá hạn giao hàng', () => {
  it('ALR-1 boundary: today = needBy → none; needBy + 1 → 1 day', () => {
    expect(kinds(input({ lines: [line({ needBy: TODAY })] }), 'late_delivery')).toEqual([])
    const [a] = kinds(input({ lines: [line({ needBy: '2026-12-04' })] }), 'late_delivery')
    expect(a).toMatchObject({ code: 'ALR-1', severity: 'red', projectId: 'p1', materialId: 'm1', lineId: 'l1', days: 1 })
  })

  it('skips closed, cancelled, fully delivered and undated lines', () => {
    const i = input({
      lines: [
        line({ id: 'a', closed: true }),
        line({ id: 'b', cancelled: true }),
        line({ id: 'c', delivered: 10 }),
        line({ id: 'd', delivered: 12 }),
        line({ id: 'e', needBy: null }),
      ],
    })
    expect(kinds(i, 'late_delivery')).toEqual([])
  })

  it('still alerts a partly delivered line', () => {
    expect(kinds(input({ lines: [line({ delivered: 9.99 })] }), 'late_delivery')).toHaveLength(1)
  })
})

describe('ALR-2 Vượt Budget (I > R)', () => {
  it('ALR-2 I = R none, I = R + 0.01 alert (incl. R = 0)', () => {
    expect(kinds(input({ figures: [fig({ requested: 5, issued: 5, delivered: 99 })] }), 'over_request')).toEqual([])
    const [a] = kinds(input({ figures: [fig({ requested: 5, issued: 5.01, delivered: 99 })] }), 'over_request')
    expect(a).toMatchObject({ code: 'ALR-2', projectId: 'p1', materialId: 'm1', value: 0.01 })
    expect(kinds(input({ figures: [fig({ requested: 0, issued: 0.01, delivered: 99 })] }), 'over_request')).toHaveLength(1)
    expect(kinds(input({ figures: [fig({ requested: 0, issued: 0 })] }), 'over_request')).toEqual([])
  })

  it('ignores binary float noise: 0.1 + 0.2 issued against 0.3 requested', () => {
    expect(kinds(input({ figures: [fig({ requested: 0.3, issued: 0.1 + 0.2, delivered: 1 })] }), 'over_request')).toEqual([])
  })
})

describe('ALR-3 Vượt số lượng mua (I > D)', () => {
  it('ALR-3 I = D none / I > D', () => {
    expect(kinds(input({ figures: [fig({ requested: 99, delivered: 4, issued: 4 })] }), 'over_received')).toEqual([])
    const [a] = kinds(input({ figures: [fig({ requested: 99, delivered: 4, issued: 4.5 })] }), 'over_received')
    expect(a).toMatchObject({ code: 'ALR-3', severity: 'red', value: 0.5 })
  })
})

describe('ALR-4 Batch hết hạn', () => {
  const row = (o: Partial<VtAlertInput['batchStock'][number]> = {}) => ({
    batchId: 'b1', materialId: 'm1', warehouseId: 'w1', expiryDate: '2026-12-04', qty: 3, ...o,
  })

  it('ALR-4 expiry = today none, expiry = today − 1 alert; qty 0 none', () => {
    expect(kinds(input({ batchStock: [row({ expiryDate: TODAY })] }), 'batch_expired')).toEqual([])
    const [a] = kinds(input({ batchStock: [row()] }), 'batch_expired')
    expect(a).toMatchObject({ code: 'ALR-4', batchId: 'b1', materialId: 'm1', warehouseId: 'w1', days: 1, projectId: null })
    expect(kinds(input({ batchStock: [row({ qty: 0 })] }), 'batch_expired')).toEqual([])
  })
})

describe('ALR-5 Vượt dự trù', () => {
  it('ALR-5 B = 0 never; I = B none; I > B', () => {
    const f = (budget: number | null, issued: number) =>
      kinds(input({ figures: [fig({ budget, issued, requested: 999, delivered: 999 })] }), 'over_budget')
    expect(f(0, 5)).toEqual([])
    expect(f(null, 5)).toEqual([])
    expect(f(5, 5)).toEqual([])
    expect(f(5, 6)[0]).toMatchObject({ code: 'ALR-5', severity: 'orange', value: 1 })
  })
})

describe('ALR-6 Toàn xưởng vượt dự kiến', () => {
  it('ALR-6 ΣB = 0 never; ΣI = ΣB none', () => {
    const zero = input({ figures: [fig({ budget: 0, issued: 5 }), fig({ projectId: 'p2', budget: null, issued: 5 })] })
    expect(kinds(zero, 'workshop_over')).toEqual([])
    // 0.1 + 0.2 is 0.30000000000000004 in binary floating point.
    const equal = input({ figures: [fig({ budget: 0.3, issued: 0.1 }), fig({ projectId: 'p2', budget: null, issued: 0.2 })] })
    expect(kinds(equal, 'workshop_over')).toEqual([])
  })

  it('sums every project of the material, a null budget counting 0', () => {
    const i = input({
      figures: [fig({ budget: 10, issued: 4 }), fig({ projectId: 'p2', budget: null, issued: 7 }), fig({ materialId: 'm2', budget: 1 })],
    })
    expect(kinds(i, 'workshop_over')).toEqual([
      expect.objectContaining({ code: 'ALR-6', projectId: null, materialId: 'm1', value: 1 }),
    ])
  })
})

describe('ALR-7 Sắp kết thúc dự án nhưng chưa đủ vật tư', () => {
  const at = (endDate: string | null, active = true, f = fig({ budget: 10, delivered: 4 })) =>
    kinds(input({ projects: [{ id: 'p1', active, endDate }], figures: [f] }), 'project_end_short')

  it('ALR-7 end − today = N alert, N + 1 none, negative alert, inactive none, B − D = 0 none', () => {
    expect(at('2027-01-04')[0]).toMatchObject({ code: 'ALR-7', days: 30, value: 6, projectId: 'p1', materialId: 'm1' })
    expect(at('2027-01-05')).toEqual([])
    expect(at('2026-11-30')[0]).toMatchObject({ days: -5 })
    expect(at('2026-12-10', false)).toEqual([])
    expect(at('2026-12-10', true, fig({ budget: 10, delivered: 10 }))).toEqual([])
    expect(at(null)).toEqual([])
  })

  it('treats a project missing from the list as inactive', () => {
    expect(kinds(input({ figures: [fig({ budget: 10 })] }), 'project_end_short')).toEqual([])
  })

  it('counts a null budget as 0', () => {
    expect(at('2026-12-10', true, fig({ budget: null, delivered: 0 }))).toEqual([])
  })
})

describe('ALR-8 Chưa có phiếu đề xuất', () => {
  it('ALR-8 window by ycxkWarnDays; R > 0 none', () => {
    const run = (endDate: string, requested: number, budget: number | null = 5) => kinds(input({
      settings: { batchWarnDays: 100, shortageWarnDays: 0, ycxkWarnDays: 10 },
      projects: [{ id: 'p1', active: true, endDate }],
      figures: [fig({ budget, requested })],
    }), 'no_request')
    expect(run('2026-12-15', 0)[0]).toMatchObject({ code: 'ALR-8', days: 10, projectId: 'p1', materialId: 'm1' })
    expect(run('2026-12-16', 0)).toEqual([])
    expect(run('2026-12-15', 1)).toEqual([])
    expect(run('2026-12-15', 0, 0)).toEqual([])
    expect(run('2026-12-15', 0, null)).toEqual([])
  })
})

describe('ALR-9 Chưa có YCXK', () => {
  it('ALR-9 one alert per non-cancelled blank-YCXK line incl. closed; whitespace counts blank', () => {
    const i = input({
      settings: { batchWarnDays: 100, shortageWarnDays: 0, ycxkWarnDays: 30 },
      projects: [{ id: 'p1', active: true, endDate: '2026-12-20' }, { id: 'p2', active: true, endDate: '2027-06-01' }],
      lines: [
        line({ id: 'a', ycxkNo: null, needBy: null }),
        line({ id: 'b', ycxkNo: '  ', closed: true, needBy: null }),
        line({ id: 'c', ycxkNo: null, cancelled: true, needBy: null }),
        line({ id: 'd', ycxkNo: 'YC-9', needBy: null }),
        line({ id: 'e', projectId: 'p2', ycxkNo: null, needBy: null }),
      ],
    })
    expect(kinds(i, 'no_ycxk').map((a) => [a.lineId, a.days])).toEqual([['a', 15], ['b', 15]])
  })
})

describe('ALR-10 Batch sắp hết hạn', () => {
  const run = (expiryDate: string, qty = 1) => computeVtAlerts(input({
    settings: { batchWarnDays: 10, shortageWarnDays: 0, ycxkWarnDays: 0 },
    batchStock: [{ batchId: 'b1', materialId: 'm1', warehouseId: 'w1', expiryDate, qty }],
  }))

  it('ALR-10 expiry − today = 0 and = batchWarnDays alert; + 1 none; expired → ALR-4 only', () => {
    expect(run(TODAY).map((a) => [a.kind, a.days])).toEqual([['batch_expiring', 0]])
    expect(run('2026-12-15').map((a) => [a.kind, a.days])).toEqual([['batch_expiring', 10]])
    expect(run('2026-12-16')).toEqual([])
    expect(run('2026-12-04').map((a) => a.kind)).toEqual(['batch_expired'])
    expect(run(TODAY, 0)).toEqual([])
  })
})

describe('ALR-11 Tồn kho dưới ngưỡng', () => {
  it('ALR-11 stock = threshold alert; threshold null or inactive none', () => {
    const run = (m: VtAlertInput['materials'][number], qty?: number) => kinds(input({
      materials: [m],
      materialStock: qty === undefined ? [] : [{ materialId: m.id, qty }],
    }), 'below_threshold')
    expect(run({ id: 'm1', active: true, warnThreshold: 5 }, 5)[0]).toMatchObject({
      code: 'ALR-11', severity: 'yellow', materialId: 'm1', value: 5,
    })
    expect(run({ id: 'm1', active: true, warnThreshold: 5 }, 5.01)).toEqual([])
    expect(run({ id: 'm1', active: true, warnThreshold: 0 })[0]).toMatchObject({ value: 0 })
    expect(run({ id: 'm1', active: true, warnThreshold: null }, 0)).toEqual([])
    expect(run({ id: 'm1', active: false, warnThreshold: 5 }, 0)).toEqual([])
  })
})

describe('computeVtAlerts order', () => {
  it('sorts by severity, then code number, then project, material, line, batch', () => {
    const i = input({
      projects: [{ id: 'p1', active: true, endDate: '2026-12-10' }],
      materials: [{ id: 'm1', active: true, warnThreshold: 100 }],
      figures: [fig({ projectId: 'p2', budget: 1, requested: 2, issued: 3, delivered: 3 }), fig({ budget: 5, requested: 1, issued: 0 })],
      lines: [line({ id: 'l2' }), line({ id: 'l1' })],
      batchStock: [{ batchId: 'b1', materialId: 'm1', warehouseId: 'w1', expiryDate: '2026-12-06', qty: 1 }],
    })
    expect(computeVtAlerts(i).map((a) => `${a.code}:${a.projectId}:${a.lineId}`)).toEqual([
      'ALR-1:p1:l1', 'ALR-1:p1:l2', 'ALR-2:p2:null',
      'ALR-5:p2:null', 'ALR-7:p1:null', 'ALR-10:null:null',
      'ALR-11:null:null',
    ])
  })
})

describe('projectsWithoutEndDate', () => {
  it('lists active projects with a budget and no end date, once', () => {
    const i = input({
      projects: [
        { id: 'p1', active: true, endDate: null },
        { id: 'p2', active: false, endDate: null },
        { id: 'p3', active: true, endDate: '2027-01-01' },
        { id: 'p4', active: true, endDate: null },
      ],
      figures: [
        fig({ projectId: 'p1', budget: 1 }), fig({ projectId: 'p1', materialId: 'm2', budget: 2 }),
        fig({ projectId: 'p2', budget: 1 }), fig({ projectId: 'p3', budget: 1 }), fig({ projectId: 'p4', budget: 0 }),
      ],
    })
    expect(projectsWithoutEndDate(i)).toEqual(['p1'])
  })
})

describe('alertCounts', () => {
  it('alertCounts distinct materials', () => {
    const i = input({
      lines: [line({ id: 'a' }), line({ id: 'b' }), line({ id: 'c', materialId: 'm2' })],
    })
    const c = alertCounts(computeVtAlerts(i))
    expect(c.late_delivery).toEqual({ alerts: 3, materials: 2 })
    expect(c.below_threshold).toEqual({ alerts: 0, materials: 0 })
    expect(Object.keys(c)).toHaveLength(11)
  })
})
