import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GtEditorZone } from '../../domain/goithau/types'
import { saveZones } from './zones'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { rpc } }))

beforeEach(() => rpc.mockReset())

const zones: GtEditorZone[] = [
  { id: 'z1', code: 'Z1', x: 0.1, y: 0.2, w: 0.3, h: 0.4, areaM2: 12.5, itemId: 'i1', areaManual: true, locked: true },
  { id: null, code: 'Z2', x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 0, itemId: null, areaManual: false, locked: false },
]

describe('saveZones (GT-DRW-5, CR-9)', () => {
  it('sends the whole set as snake_case keyed by id, without editor-only fields', async () => {
    rpc.mockResolvedValue({ data: { inserted: 1, updated: 1, deleted: 3 }, error: null })
    expect(await saveZones('d1', zones)).toEqual({ inserted: 1, updated: 1, deleted: 3 })
    expect(rpc).toHaveBeenCalledWith('gt_save_zones', {
      p_drawing: 'd1',
      p_zones: [
        { id: 'z1', code: 'Z1', x: 0.1, y: 0.2, w: 0.3, h: 0.4, poly: null, area_m2: 12.5, area_manual: true, item_id: 'i1' },
        { id: null, code: 'Z2', x: 0, y: 0, w: 0.1, h: 0.1, poly: null, area_m2: 0, area_manual: false, item_id: null },
      ],
    })
  })

  it('sends the corners of a zone drawn free', async () => {
    rpc.mockResolvedValue({ data: { inserted: 0, updated: 1, deleted: 0 }, error: null })
    const poly: [number, number][] = [[0.1, 0.2], [0.4, 0.2], [0.1, 0.6]]
    await saveZones('d1', [{ ...zones[0], poly }])
    expect(rpc.mock.calls[0][1].p_zones[0].poly).toEqual(poly)
  })

  it('passes the progress guard through and maps a code race and an RLS refusal', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: Z1' } })
    await expect(saveZones('d1', zones)).rejects.toThrow('Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: Z1')
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gt_zones_code_key"' } })
    await expect(saveZones('d1', zones)).rejects.toThrow('Mã zone bị trùng')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' } })
    await expect(saveZones('d1', zones)).rejects.toThrow('Bạn không có quyền thực hiện thao tác này')
  })
})
