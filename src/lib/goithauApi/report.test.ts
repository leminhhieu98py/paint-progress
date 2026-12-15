import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder, type MockBuilder } from '../../test/supabaseBuilder'
import { loadReportExtra } from './report'
import { NO_PERMISSION } from './shared'

const from = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from } }))

/** The shared builder has no range filters: add `gte` / `lte` that chain and record. */
function ranged(data: unknown[], error?: unknown): MockBuilder & { gte: ReturnType<typeof vi.fn>; lte: ReturnType<typeof vi.fn> } {
  const b = builder({ data, error }) as MockBuilder & { gte: ReturnType<typeof vi.fn>; lte: ReturnType<typeof vi.fn> }
  b.gte = vi.fn(() => b)
  b.lte = vi.fn(() => b)
  return b
}

beforeEach(() => {
  from.mockReset()
})

describe('loadReportExtra (GT-XLS-2)', () => {
  it('reads every table in parallel, manpower and OT within the range by (work_date, shift, id)', async () => {
    const tables: Record<string, ReturnType<typeof ranged>> = {}
    from.mockImplementation((t: string) => {
      tables[t] = ranged(t === 'gt_manpower'
        ? [{ work_date: '2026-12-09', shift: 'night', role_id: 'r5', item_id: 'i1', headcount: '5' }]
        : t === 'gt_overtime' ? [{ work_date: '2026-12-10', shift: 'day', item_id: 'i1', hours: '30.00' }] : [])
      return tables[t]
    })
    const pending = loadReportExtra('p1', '2026-12-01', '2026-12-15', false)
    expect(from.mock.calls.map((c) => c[0]).sort()).toEqual([
      'gt_direct_hours_daily', 'gt_issues', 'gt_manpower', 'gt_manpower_days', 'gt_materials', 'gt_overtime',
      'gt_paint_systems', 'gt_plans', 'gt_receipts', 'gt_roles',
    ])
    expect(await pending).toEqual({
      from: '2026-12-01', to: '2026-12-15', isAdmin: false, plans: [], roles: [], days: [],
      manpower: [{ workDate: '2026-12-09', shift: 'night', roleId: 'r5', itemId: 'i1', headcount: 5 }],
      overtime: [{ workDate: '2026-12-10', shift: 'day', itemId: 'i1', hours: 30 }],
      hours: [], materials: [], systems: [], receipts: [], issues: [],
    })
    for (const t of ['gt_manpower', 'gt_overtime']) {
      expect(tables[t].eq).toHaveBeenCalledWith('package_id', 'p1')
      expect(tables[t].gte).toHaveBeenCalledWith('work_date', '2026-12-01')
      expect(tables[t].lte).toHaveBeenCalledWith('work_date', '2026-12-15')
      expect(tables[t].order.mock.calls.map((c) => c[0])).toEqual(['work_date', 'shift', 'id'])
    }
    expect(tables.gt_receipts.gte).not.toHaveBeenCalled()
  })

  it('maps a refused read to NO_PERMISSION', async () => {
    from.mockImplementation((t: string) =>
      (t === 'gt_overtime' ? ranged([], { code: '42501', message: 'permission denied for table gt_overtime' }) : ranged([])))
    await expect(loadReportExtra('p1', '2026-12-01', '2026-12-15', true)).rejects.toThrow(NO_PERMISSION)
  })
})
