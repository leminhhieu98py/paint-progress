import { describe, expect, it, vi } from 'vitest'
import {
  NO_PERMISSION, chunk, itemFromRow, pctEventFromRow, stampsOf, textOrNull, toError, zoneEventFromRow, zoneFromRow,
} from './shared'

vi.mock('../supabase', () => ({ supabase: {} }))

describe('shared helpers', () => {
  it('re-exports the Piping error mapping: Vietnamese as is, English RLS → NO_PERMISSION', () => {
    expect(toError({ code: 'P0001', message: 'Nhập tên nhà thầu' }).message).toBe('Nhập tên nhà thầu')
    expect(toError({ code: '42501', message: 'Chỉ admin được cấu hình gói thầu' }).message).toBe('Chỉ admin được cấu hình gói thầu')
    expect(toError({ code: '42501', message: 'permission denied for table gt_items' }).message).toBe(NO_PERMISSION)
  })

  it('chunks ids by 100', () => {
    const ids = Array.from({ length: 205 }, (_, i) => `id${i}`)
    expect(chunk(ids).map((c) => c.length)).toEqual([100, 100, 5])
    expect(chunk([], 10)).toEqual([])
    expect(chunk(['a', 'b', 'c'], 2)).toEqual([['a', 'b'], ['c']])
  })

  it('maps stamps and nullable text', () => {
    expect(textOrNull(undefined)).toBeNull()
    expect(stampsOf({ created_at: 'c', created_by_name: null, updated_at: 'u', updated_by_name: 'An' }))
      .toEqual({ createdAt: 'c', createdByName: null, updatedAt: 'u', updatedByName: 'An' })
  })

  it('reads numeric columns sent as strings and bigint ids as numbers', () => {
    expect(itemFromRow({
      id: 'i', package_id: 'p', parent_id: null, seq: 1, name: 'A', weight: '0.550000', level: 2, mode: 'percent',
      drawing_id: null, area_m2: '4500.00',
    })).toEqual({ id: 'i', packageId: 'p', parentId: null, seq: 1, name: 'A', weight: 0.55, level: 2, mode: 'percent', drawingId: null, areaM2: 4500 })
    expect(itemFromRow({ id: 'g', package_id: 'p', parent_id: null, seq: 1, name: 'G', weight: 1, level: 1, mode: null, drawing_id: null, area_m2: null }))
      .toMatchObject({ mode: null, areaM2: null })
    expect(zoneFromRow({
      id: 'z', package_id: 'p', drawing_id: 'd', item_id: null, code: 'Z1', x: '0.1', y: '0.2', w: '0.3', h: '0.4', area_m2: '12.50', area_manual: false,
    })).toEqual({ id: 'z', packageId: 'p', drawingId: 'd', itemId: null, code: 'Z1', x: 0.1, y: 0.2, w: 0.3, h: 0.4, areaM2: 12.5, areaManual: false })
    expect(zoneEventFromRow({
      id: '17', package_id: 'p', zone_id: 'z', zone_code: 'Z1', item_id: 'i', batch_id: 'b', from_step_id: null, to_step_id: 's',
      from_step_name: null, to_step_name: 'Lớp 1', from_seq: 0, to_seq: 1, area_m2: '12.50', work_date: '2026-12-10', note: '',
      created_at: 't', created_by: 'u', created_by_name: 'An', undone_at: null, undone_by_name: null,
    })).toMatchObject({ id: 17, fromSeq: 0, toSeq: 1, areaM2: 12.5, createdById: 'u', undoneAt: null })
    expect(pctEventFromRow({
      id: 3, package_id: 'p', item_id: 'i', step_id: 's', batch_id: 'b', step_name: 'Lớp 1', step_seq: 1, from_pct: '10.00',
      to_pct: '60.50', area_m2: null, work_date: '2026-12-10', note: 'x', created_at: 't', created_by: null, created_by_name: null,
      undone_at: 'u', undone_by_name: 'An',
    })).toMatchObject({ id: 3, fromPct: 10, toPct: 60.5, areaM2: null, undoneByName: 'An' })
  })
})
