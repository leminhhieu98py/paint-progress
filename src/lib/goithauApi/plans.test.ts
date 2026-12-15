import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder, type MockBuilder } from '../../test/supabaseBuilder'
import { clearPlanArea, deletePlanZone, listPlanZones, listPlans, loadPlanSlice, savePlan, savePlanZone } from './plans'
import { NO_PERMISSION, PLAN_COLUMNS } from './shared'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

const planRow = {
  id: 'pl-1', package_id: 'p1', item_id: 'i1', step_id: 's1', start_date: '2026-12-09', end_date: '2026-12-13',
  planned_area_m2: '500.00', updated_at: 'u', updated_by_name: 'Admin',
}
const zoneRow = {
  id: 'pz-1', package_id: 'p1', drawing_id: 'd1', item_id: 'i1', step_id: 's3', name: 'Khu A', start_date: '2026-12-12',
  end_date: '2026-12-16', color: null,
}

describe('listPlans / listPlanZones / loadPlanSlice', () => {
  it('reads gt_plans of the package by (item_id, step_id)', async () => {
    const b = builder({ data: [planRow] })
    from.mockReturnValue(b)
    expect(await listPlans('p1')).toEqual([{
      id: 'pl-1', packageId: 'p1', itemId: 'i1', stepId: 's1', startDate: '2026-12-09', endDate: '2026-12-13', plannedAreaM2: 500,
      updatedAt: 'u', updatedByName: 'Admin',
    }])
    expect(from).toHaveBeenCalledWith('gt_plans')
    expect(b.select).toHaveBeenCalledWith(PLAN_COLUMNS)
    expect(b.eq).toHaveBeenCalledWith('package_id', 'p1')
    expect(b.order.mock.calls.map((c) => c[0])).toEqual(['item_id', 'step_id'])
  })

  it('reads plan zones and their members in parallel, members in order', async () => {
    const tables: Record<string, MockBuilder> = {
      gt_plan_zones: builder({ data: [zoneRow, { ...zoneRow, id: 'pz-2', name: 'Khu B' }] }),
      gt_plan_zone_members: builder({ data: [
        { plan_zone_id: 'pz-1', zone_id: 'z2' }, { plan_zone_id: 'pz-1', zone_id: 'z3' }, { plan_zone_id: 'pz-9', zone_id: 'z1' },
      ] }),
    }
    from.mockImplementation((t: string) => tables[t])
    const pending = listPlanZones('p1')
    expect(from).toHaveBeenCalledTimes(2)
    expect(await pending).toEqual([
      {
        id: 'pz-1', packageId: 'p1', drawingId: 'd1', itemId: 'i1', stepId: 's3', name: 'Khu A', startDate: '2026-12-12',
        endDate: '2026-12-16', color: null, zoneIds: ['z2', 'z3'],
      },
      expect.objectContaining({ id: 'pz-2', zoneIds: [] }),
    ])
    expect(tables.gt_plan_zones.order.mock.calls.map((c) => c[0])).toEqual(['drawing_id', 'step_id', 'name', 'id'])
    expect(tables.gt_plan_zone_members.order.mock.calls.map((c) => c[0])).toEqual(['plan_zone_id', 'zone_id'])
    expect(tables.gt_plan_zone_members.eq).toHaveBeenCalledWith('package_id', 'p1')
  })

  it('loads the plan slice with every read in flight at once', async () => {
    from.mockImplementation(() => builder({ data: [] }))
    const pending = loadPlanSlice('p1')
    expect(from.mock.calls.map((c) => c[0]).sort()).toEqual(['gt_plan_zone_members', 'gt_plan_zones', 'gt_plans'])
    expect(await pending).toEqual({ plans: [], planZones: [] })
  })

  it('maps a refused read to NO_PERMISSION', async () => {
    from.mockReturnValue(builder({ error: { code: '42501', message: 'permission denied for table gt_plans' } }))
    await expect(listPlans('p1')).rejects.toThrow(NO_PERMISSION)
  })
})

describe('plan RPCs', () => {
  it('savePlan sends the exact params, a null area explicitly', async () => {
    rpc.mockResolvedValue({ data: 'pl-9', error: null })
    expect(await savePlan({ stepId: 's1', startDate: '2026-12-09', endDate: '2026-12-13', plannedAreaM2: null })).toBe('pl-9')
    expect(rpc).toHaveBeenCalledWith('gt_save_plan', { p_step: 's1', p_start: '2026-12-09', p_end: '2026-12-13', p_planned_area_m2: null })
    expect(Object.keys(rpc.mock.calls[0][1] as object)).toContain('p_planned_area_m2')
    await savePlan({ stepId: 's1', startDate: '2026-12-09', endDate: '2026-12-13', plannedAreaM2: 0 })
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_planned_area_m2: 0 })
  })

  it('passes the plan messages through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Ngày bắt đầu kế hoạch không được trước ngày bắt đầu gói (01/12/2026)' } })
    await expect(savePlan({ stepId: 's1', startDate: '2026-11-30', endDate: '2026-12-13', plannedAreaM2: 1 }))
      .rejects.toThrow('Ngày bắt đầu kế hoạch không được trước ngày bắt đầu gói (01/12/2026)')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Bước chưa có kế hoạch' } })
    await expect(clearPlanArea('s1')).rejects.toThrow('Bước chưa có kế hoạch')
    expect(rpc).toHaveBeenLastCalledWith('gt_clear_plan_area', { p_step: 's1' })
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Chỉ admin được cấu hình gói thầu' } })
    await expect(clearPlanArea('s1')).rejects.toThrow('Chỉ admin được cấu hình gói thầu')
  })

  it('savePlanZone sends every param, maps the name race and the zone messages', async () => {
    const input = {
      id: null, drawingId: 'd1', stepId: 's3', name: 'Khu A', startDate: '2026-12-12', endDate: '2026-12-16', color: null,
      zoneIds: ['z2', 'z3'],
    }
    rpc.mockResolvedValue({ data: 'pz-9', error: null })
    expect(await savePlanZone(input)).toBe('pz-9')
    expect(rpc).toHaveBeenCalledWith('gt_save_plan_zone', {
      p_id: null, p_drawing: 'd1', p_step: 's3', p_name: 'Khu A', p_start: '2026-12-12', p_end: '2026-12-16', p_color: null,
      p_zones: ['z2', 'z3'],
    })
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gt_plan_zones_name_key"' } })
    await expect(savePlanZone(input)).rejects.toThrow('Zone kế hoạch này đã có')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Zone S2 đã thuộc zone kế hoạch «Khu B» của bước này' } })
    await expect(savePlanZone(input)).rejects.toThrow('Zone S2 đã thuộc zone kế hoạch «Khu B» của bước này')
  })

  it('deletePlanZone sends its id; English 42501 → NO_PERMISSION', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await deletePlanZone('pz-1')
    expect(rpc).toHaveBeenCalledWith('gt_delete_plan_zone', { p_id: 'pz-1' })
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_delete_plan_zone' } })
    await expect(deletePlanZone('pz-1')).rejects.toThrow(NO_PERMISSION)
  })
})
