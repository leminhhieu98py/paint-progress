import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { NO_PERMISSION } from './shared'
import { importMaterials, listMaterials, saveMaterial, setMaterialImages } from './materials'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

const ROW = {
  id: 'm1', code: 'VT-01', name: 'Sơn lót', grp: 'VTTH_SON', unit: 'Lít', spec: null, image_path: 'materials/m1.jpg',
  unit_price: '125000.00', warn_threshold: null, batch_tracked: true, active: true, in_use: false, opening_qty: '12.50',
  created_at: '2026-12-01T00:00:00Z', created_by_name: 'Linh', updated_at: '2026-12-02T00:00:00Z', updated_by_name: null,
}

describe('listMaterials', () => {
  it('reads vt_material_list in camelCase, numbers as numbers', async () => {
    const b = builder({ data: [ROW] })
    from.mockReturnValue(b)
    expect(await listMaterials()).toEqual([{
      id: 'm1', code: 'VT-01', name: 'Sơn lót', grp: 'VTTH_SON', unit: 'Lít', spec: null, imagePath: 'materials/m1.jpg',
      unitPrice: 125000, warnThreshold: null, batchTracked: true, active: true, inUse: false, openingQty: 12.5,
      createdAt: '2026-12-01T00:00:00Z', createdByName: 'Linh', updatedAt: '2026-12-02T00:00:00Z', updatedByName: null,
    }])
    expect(from).toHaveBeenCalledWith('vt_material_list')
    expect(b.order).toHaveBeenCalledWith('id', { ascending: true })
  })

  it('readAll pages past 1000', async () => {
    const second = builder({ data: [ROW] })
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => ROW) })).mockReturnValueOnce(second)
    expect(await listMaterials()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('saveMaterial', () => {
  it('creates without an id or batch flag', async () => {
    rpc.mockResolvedValue({ data: 'm9', error: null })
    expect(await saveMaterial({
      code: 'VT-09', name: 'Bulông', grp: 'VTTH', unit: 'Cái', spec: 'M10', unitPrice: null, warnThreshold: 5, active: true,
    })).toBe('m9')
    expect(rpc).toHaveBeenCalledWith('vt_save_material', {
      p: { code: 'VT-09', name: 'Bulông', grp: 'VTTH', unit: 'Cái', spec: 'M10', unit_price: null, warn_threshold: 5, active: true },
    })
  })

  it('edits with the id and batch flag', async () => {
    rpc.mockResolvedValue({ data: 'm1', error: null })
    await saveMaterial({
      id: 'm1', code: 'VT-01', name: 'Sơn', grp: 'VTTH_SON', unit: 'Lít', spec: null, unitPrice: 1, warnThreshold: null,
      batchTracked: false, active: false,
    })
    expect(rpc.mock.calls[0][1]).toEqual({
      p: {
        id: 'm1', code: 'VT-01', name: 'Sơn', grp: 'VTTH_SON', unit: 'Lít', spec: null, unit_price: 1, warn_threshold: null,
        batch_tracked: false, active: false,
      },
    })
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_save_material' } })
    const input = { code: 'x', name: 'x', grp: 'VTTH' as const, unit: 'x', spec: null, unitPrice: null, warnThreshold: null, active: true }
    await expect(saveMaterial(input)).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Mã vật tư đã tồn tại: x' } })
    await expect(saveMaterial(input)).rejects.toThrow('Mã vật tư đã tồn tại: x')
  })
})

describe('setMaterialImages', () => {
  it('sends material_id and path', async () => {
    rpc.mockResolvedValue({ data: 2, error: null })
    expect(await setMaterialImages([{ materialId: 'm1', path: 'materials/m1.jpg' }])).toBe(2)
    expect(rpc).toHaveBeenCalledWith('vt_set_material_images', { p_items: [{ material_id: 'm1', path: 'materials/m1.jpg' }] })
  })
})

describe('importMaterials', () => {
  it('sends the rows in snake_case and splits ids from the summary', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L1', added: 1, changed: 0, unchanged: 0, ids: { 'vt-01': 'm1' } }, error: null })
    const r = await importMaterials({
      rows: [{
        row: 2, code: 'VT-01', name: 'Sơn', grp: 'VTTH_SON', unit: 'Lít', unitPrice: null, warnThreshold: 1, spec: null,
        active: null, batchTracked: null,
      }],
      fileName: 'DIM_Vattu.xlsx',
      summary: { warnings: 0 },
    })
    expect(r).toEqual({ logId: 'L1', summary: { added: 1, changed: 0, unchanged: 0 }, ids: { 'vt-01': 'm1' } })
    expect(rpc).toHaveBeenCalledWith('vt_import_materials', {
      p_rows: [{
        row: 2, code: 'VT-01', name: 'Sơn', grp: 'VTTH_SON', unit: 'Lít', unit_price: null, warn_threshold: 1, spec: null,
        active: null, batch_tracked: null,
      }],
      p_file_name: 'DIM_Vattu.xlsx',
      p_summary: { warnings: 0 },
    })
  })

  it('reads a missing ids map as empty', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L1' }, error: null })
    expect((await importMaterials({ rows: [], fileName: 'f', summary: {} })).ids).toEqual({})
  })
})
