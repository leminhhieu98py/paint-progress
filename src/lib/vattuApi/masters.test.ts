import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { NO_PERMISSION } from './shared'
import {
  listLocations, listPeople, listUsageLocations, listVtProjects, listWarehouses, reorder, saveLocation,
  saveUsageLocation, saveWarehouse,
} from './masters'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

describe('listVtProjects', () => {
  it('reads vt_projects() in camelCase', async () => {
    const b = builder({
      data: [{ id: 'p1', code: 'BB1', name: 'Dự án BB1', manager: 'An/Bình', start_date: '2026-01-01', end_date: null, active: true, phase: 'ongoing' }],
    })
    rpc.mockReturnValue(b)
    expect(await listVtProjects()).toEqual([
      { id: 'p1', code: 'BB1', name: 'Dự án BB1', manager: 'An/Bình', startDate: '2026-01-01', endDate: null, active: true, phase: 'ongoing' },
    ])
    expect(rpc).toHaveBeenCalledWith('vt_projects')
    expect(b.order.mock.calls).toEqual([['code', { ascending: true }], ['id', { ascending: true }]])
    expect(b.range).toHaveBeenCalledWith(0, PIPING_PAGE - 1)
  })

  it('readAll pages past 1000', async () => {
    const row = { id: 'p', code: 'C', name: 'N', manager: null, start_date: null, end_date: null, active: true, phase: null }
    const second = builder({ data: [row] })
    rpc.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => row) })).mockReturnValueOnce(second)
    expect(await listVtProjects()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('listPeople', () => {
  it('reads vt_people() ordered by name, kind and id', async () => {
    const b = builder({ data: [{ kind: 'employee', id: 'e1', name: 'An', role: null }, { kind: 'account', id: 'u1', name: 'Bình', role: 'storekeeper' }] })
    rpc.mockReturnValue(b)
    expect(await listPeople()).toEqual([
      { kind: 'employee', id: 'e1', name: 'An', role: null }, { kind: 'account', id: 'u1', name: 'Bình', role: 'storekeeper' },
    ])
    expect(rpc).toHaveBeenCalledWith('vt_people')
    expect(b.order.mock.calls).toEqual([['name', { ascending: true }], ['kind', { ascending: true }], ['id', { ascending: true }]])
  })
})

describe('warehouses, locations, usage locations', () => {
  it('lists warehouses by sort then id', async () => {
    const b = builder({ data: [{ id: 'w1', name: 'Kho GG', active: true, sort: 1 }] })
    from.mockReturnValue(b)
    expect(await listWarehouses()).toEqual([{ id: 'w1', name: 'Kho GG', active: true, sort: 1 }])
    expect(from).toHaveBeenCalledWith('vt_warehouses')
    expect(b.order.mock.calls).toEqual([['sort', { ascending: true }], ['id', { ascending: true }]])
  })

  it('lists locations with their warehouse', async () => {
    from.mockReturnValue(builder({ data: [{ id: 'l1', warehouse_id: 'w1', name: 'Kệ A', active: false, sort: 2 }] }))
    expect(await listLocations()).toEqual([{ id: 'l1', warehouseId: 'w1', name: 'Kệ A', active: false, sort: 2 }])
    expect(from).toHaveBeenCalledWith('vt_locations')
  })

  it('lists usage locations', async () => {
    from.mockReturnValue(builder({ data: [{ id: 'u1', name: 'Xưởng 1', active: true, sort: 1 }] }))
    expect(await listUsageLocations()).toEqual([{ id: 'u1', name: 'Xưởng 1', active: true, sort: 1 }])
    expect(from).toHaveBeenCalledWith('vt_usage_locations')
  })

  it('readAll pages past 1000', async () => {
    const row = { id: 'l', warehouse_id: 'w', name: 'n', active: true, sort: 1 }
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => row) })).mockReturnValueOnce(builder({ data: [] }))
    expect(await listLocations()).toHaveLength(PIPING_PAGE)
    expect(from).toHaveBeenCalledTimes(2)
  })
})

describe('master writes', () => {
  const cases: Array<[string, () => Promise<unknown>, string, Record<string, unknown>, unknown]> = [
    ['saveWarehouse (create)', () => saveWarehouse({ name: 'Kho A', active: true }), 'vt_save_warehouse', { p_id: null, p_name: 'Kho A', p_active: true }, 'w9'],
    ['saveWarehouse (edit)', () => saveWarehouse({ id: 'w1', name: 'Kho A', active: false }), 'vt_save_warehouse', { p_id: 'w1', p_name: 'Kho A', p_active: false }, 'w1'],
    ['saveLocation', () => saveLocation({ warehouseId: 'w1', name: 'Kệ', active: true }), 'vt_save_location', { p_id: null, p_warehouse: 'w1', p_name: 'Kệ', p_active: true }, 'l9'],
    ['saveUsageLocation', () => saveUsageLocation({ id: 'u1', name: 'Xưởng', active: true }), 'vt_save_usage_location', { p_id: 'u1', p_name: 'Xưởng', p_active: true }, 'u1'],
    ['reorder', () => reorder('location', ['l2', 'l1']), 'vt_reorder', { p_kind: 'location', p_ids: ['l2', 'l1'] }, null],
  ]

  it.each(cases)('%s calls its rpc with snake_case args', async (_n, call, name, args, data) => {
    rpc.mockResolvedValue({ data, error: null })
    expect(await call()).toEqual(data ?? undefined)
    expect(rpc).toHaveBeenCalledWith(name, args)
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_save_warehouse' } })
    await expect(saveWarehouse({ name: 'x', active: true })).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Kho còn tồn hoặc tài sản, không ngưng được' } })
    await expect(saveWarehouse({ id: 'w1', name: 'x', active: false })).rejects.toThrow('Kho còn tồn hoặc tài sản, không ngưng được')
  })
})
