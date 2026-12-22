import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteItem, itemDeleteImpact, reorderItems, saveItem } from './items'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { rpc } }))

beforeEach(() => {
  rpc.mockReset()
  rpc.mockResolvedValue({ data: 'i9', error: null })
})

describe('saveItem', () => {
  it('creates a group with p_leaf null (R-GROUP)', async () => {
    expect(await saveItem({ id: null, packageId: 'p1', parentId: null, name: 'Kết cấu', weight: 0.55, leaf: null })).toBe('i9')
    expect(rpc).toHaveBeenCalledWith('gt_save_item', {
      p_id: null, p_package: 'p1', p_parent: null, p_name: 'Kết cấu', p_weight: 0.55, p_leaf: null,
    })
  })

  it('sends a leaf as snake_case JSON with its steps in display order', async () => {
    await saveItem({
      id: 'i1', packageId: 'p1', parentId: 'g1', name: 'Floor CD', weight: 0.45,
      leaf: {
        mode: 'percent', drawingId: 'd1', areaM2: 4500,
        steps: [{ id: 's1', name: 'Lớp 1', weight: 0.6, color: '#fadb14' }, { id: null, name: 'Final', weight: 0.4, color: '#722ed1' }],
      },
    })
    expect(rpc).toHaveBeenCalledWith('gt_save_item', {
      p_id: 'i1', p_package: 'p1', p_parent: 'g1', p_name: 'Floor CD', p_weight: 0.45,
      p_leaf: {
        mode: 'percent', drawing_id: 'd1', area_m2: 4500,
        steps: [{ id: 's1', name: 'Lớp 1', weight: 0.6, color: '#fadb14' }, { id: null, name: 'Final', weight: 0.4, color: '#722ed1' }],
      },
    })
  })

  it('passes the server’s refusals through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Thiếu cấu hình hạng mục lá' } })
    await expect(saveItem({ id: null, packageId: 'p1', parentId: 'g3', name: 'X', weight: 1, leaf: null }))
      .rejects.toThrow('Thiếu cấu hình hạng mục lá')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Tổng tỉ trọng các bước phải bằng 100% (đang là 90,00%)' } })
    await expect(saveItem({ id: 'i1', packageId: 'p1', parentId: null, name: 'X', weight: 1, leaf: null }))
      .rejects.toThrow('Tổng tỉ trọng các bước phải bằng 100% (đang là 90,00%)')
  })
})

describe('reorderItems / deleteItem', () => {
  it('send their params', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await reorderItems('p1', null, ['a', 'b'])
    await deleteItem('i1')
    expect(rpc.mock.calls).toEqual([
      ['gt_reorder_items', { p_package: 'p1', p_parent: null, p_ids: ['a', 'b'] }],
      ['gt_delete_item', { p_id: 'i1' }],
    ])
  })

  it('sends the stored name unchanged, only when there is one (R9B-DEL)', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await deleteItem('i1', ' Truss Row ')
    expect(rpc).toHaveBeenCalledWith('gt_delete_item', { p_id: 'i1', p_confirm_name: ' Truss Row ' })
  })
})

describe('itemDeleteImpact', () => {
  it('reads what deleting the item takes', async () => {
    rpc.mockResolvedValue({
      data: {
        items: 3, zones: 4, zones_with_progress: 2, progress_events: 7, manpower_rows: 5, manpower_hours: '40.50',
        overtime_rows: 1, overtime_hours: '2.50', waste_hours: '1.25', issues: 6, plans: 2, plan_zones: 9, paint_systems: 3,
        manpower_sheets: 1,
      },
      error: null,
    })
    expect(await itemDeleteImpact('i1')).toEqual({
      items: 3, zones: 4, zonesWithProgress: 2, progressEvents: 7, manpowerRows: 5, manpowerHours: 40.5, overtimeRows: 1, issues: 6,
      overtimeHours: 2.5, wasteHours: 1.25, plans: 2, planZones: 9, paintSystems: 3,
    })
    expect(rpc).toHaveBeenCalledWith('gt_item_delete_impact', { p_id: 'i1' })
  })

  it('reads a key the server does not send as 0', async () => {
    rpc.mockResolvedValue({ data: { items: 1, overtime_rows: 1 }, error: null })
    expect(await itemDeleteImpact('i1')).toEqual({
      items: 1, zones: 0, zonesWithProgress: 0, progressEvents: 0, manpowerRows: 0, manpowerHours: 0, overtimeRows: 1, issues: 0,
      overtimeHours: 0, wasteHours: 0, plans: 0, planZones: 0, paintSystems: 0,
    })
  })
})
