import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import {
  deleteMaterial, deletePaintSystem, importMaterials, listMaterials, listPaintSystems, loadMaterialsSlice, reorderMaterials,
  saveMaterial, savePaintSystem,
} from './materials'
import { MATERIAL_COLUMNS, NO_PERMISSION, PAINT_SYSTEM_COLUMNS } from './shared'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

describe('listMaterials / listPaintSystems / loadMaterialsSlice', () => {
  it('reads gt_materials by (seq, id) and gt_paint_systems by (item_id, step_id)', async () => {
    const materials = builder({ data: [{
      id: 'm1', package_id: 'p1', code: null, name: 'Interzinc', unit: 'Lít', grp: 'paint', thinner_id: 'm14', plan_qty: null, active: true, seq: 1,
    }] })
    const systems = builder({ data: [] })
    from.mockImplementation((t: string) => (t === 'gt_materials' ? materials : systems))
    expect(await listMaterials('p1')).toEqual([{
      id: 'm1', packageId: 'p1', code: null, name: 'Interzinc', unit: 'Lít', grp: 'paint', thinnerId: 'm14', planQty: null, active: true, seq: 1,
    }])
    expect(await listPaintSystems('p1')).toEqual([])
    expect(materials.select).toHaveBeenCalledWith(MATERIAL_COLUMNS)
    expect(materials.order.mock.calls.map((c) => c[0])).toEqual(['seq', 'id'])
    expect(systems.select).toHaveBeenCalledWith(PAINT_SYSTEM_COLUMNS)
    expect(systems.order.mock.calls.map((c) => c[0])).toEqual(['item_id', 'step_id'])
    expect(systems.eq).toHaveBeenCalledWith('package_id', 'p1')
  })

  it('loads both in parallel', async () => {
    from.mockImplementation(() => builder({ data: [] }))
    const pending = loadMaterialsSlice('p1')
    expect(from.mock.calls.map((c) => c[0]).sort()).toEqual(['gt_materials', 'gt_paint_systems'])
    expect(await pending).toEqual({ materials: [], systems: [] })
  })
})

describe('material RPCs', () => {
  const input = {
    id: null, packageId: 'p1', code: '003.009.001.006', name: 'Acetone', unit: 'Lít', grp: 'solvent' as const, thinnerId: null,
    planQty: 3000, active: true,
  }

  it('saveMaterial sends the exact params and maps the name race', async () => {
    rpc.mockResolvedValue({ data: 'm9', error: null })
    expect(await saveMaterial(input)).toBe('m9')
    expect(rpc).toHaveBeenCalledWith('gt_save_material', {
      p_id: null, p_package: 'p1', p_code: '003.009.001.006', p_name: 'Acetone', p_unit: 'Lít', p_grp: 'solvent', p_thinner: null,
      p_plan_qty: 3000, p_active: true,
    })
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gt_materials_name_key"' } })
    await expect(saveMaterial(input)).rejects.toThrow('Vật tư này đã có')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Vật tư đang dùng trong hệ sơn, không đổi nhóm được' } })
    await expect(saveMaterial(input)).rejects.toThrow('Vật tư đang dùng trong hệ sơn, không đổi nhóm được')
  })

  it('reorderMaterials and deleteMaterial send their params', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await reorderMaterials('p1', ['m2', 'm1'])
    await deleteMaterial('m1')
    expect(rpc.mock.calls).toEqual([
      ['gt_reorder_materials', { p_package: 'p1', p_ids: ['m2', 'm1'] }],
      ['gt_delete_material', { p_id: 'm1' }],
    ])
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Vật tư đã có phiếu nhận / xuất, không xoá được; chuyển sang Ngưng dùng' } })
    await expect(deleteMaterial('m1')).rejects.toThrow('Vật tư đã có phiếu nhận / xuất, không xoá được; chuyển sang Ngưng dùng')
  })

  it('importMaterials sends the rows in snake_case and returns the counts', async () => {
    rpc.mockResolvedValue({ data: { inserted: 2, updated: 1, rows: [] }, error: null })
    const rows = [
      { row: 2, code: null, name: 'GTA220', unit: 'Lít', grp: 'thinner' as const, thinner: null, planQty: null },
      { row: 3, code: 'X', name: 'Interzinc', unit: 'Lít', grp: 'paint' as const, thinner: 'GTA220', planQty: 408 },
    ]
    expect(await importMaterials('p1', rows)).toEqual({ inserted: 2, updated: 1 })
    expect(rpc).toHaveBeenCalledWith('gt_import_materials', {
      p_package: 'p1',
      p_rows: [
        { row: 2, code: null, name: 'GTA220', unit: 'Lít', grp: 'thinner', thinner: null, plan_qty: null },
        { row: 3, code: 'X', name: 'Interzinc', unit: 'Lít', grp: 'paint', thinner: 'GTA220', plan_qty: 408 },
      ],
    })
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gt_materials_name_key"' } })
    await expect(importMaterials('p1', rows)).rejects.toThrow('Vật tư này đã có')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Dòng 3: Tên vật tư «X» bị trùng trong file' } })
    await expect(importMaterials('p1', rows)).rejects.toThrow('Dòng 3: Tên vật tư «X» bị trùng trong file')
  })

  it('savePaintSystem and deletePaintSystem send their params; English 42501 → NO_PERMISSION', async () => {
    rpc.mockResolvedValue({ data: 'ps1', error: null })
    expect(await savePaintSystem({
      stepId: 's1', paintId: 'm1', thinnerId: null, ndftUm: 85, vsPct: 65, lfPct: 50, coefPct: 25, thinnerNormPct: null,
    })).toBe('ps1')
    expect(rpc).toHaveBeenCalledWith('gt_save_paint_system', {
      p_step: 's1', p_paint: 'm1', p_thinner: null, p_ndft: 85, p_vs: 65, p_lf: 50, p_coef: 25, p_thinner_norm: null,
    })
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Lớp này đã có phiếu xuất sơn, không xoá hệ sơn được' } })
    await expect(deletePaintSystem('s1')).rejects.toThrow('Lớp này đã có phiếu xuất sơn, không xoá hệ sơn được')
    expect(rpc).toHaveBeenLastCalledWith('gt_delete_paint_system', { p_step: 's1' })
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_save_paint_system' } })
    await expect(deletePaintSystem('s1')).rejects.toThrow(NO_PERMISSION)
  })
})
