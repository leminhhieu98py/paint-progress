import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder, type MockBuilder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import {
  listDirectHours, listManpowerDays, listManpowerRoleDays, loadManpowerSheet, loadManpowerSlice, loadProductivitySlice,
  saveManpowerSheet,
} from './manpower'
import { NO_PERMISSION } from './shared'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

describe('loadManpowerSheet', () => {
  it('reads the sheet, its rows and its OT of one (date, shift) in parallel', async () => {
    const tables: Record<string, MockBuilder> = {
      gt_manpower_sheets: builder({ data: [{
        package_id: 'p1', work_date: '2026-12-11', shift: 'day', note: 'Ghi chú', updated_at: 'u', updated_by_name: 'Thợ',
      }] }),
      gt_manpower: builder({ data: [{ role_id: 'r1', item_id: null, headcount: 1 }, { role_id: 'r5', item_id: 'i1', headcount: '10' }] }),
      gt_overtime: builder({ data: [{ item_id: 'i2', hours: '4.00' }] }),
    }
    from.mockImplementation((t: string) => tables[t])
    const pending = loadManpowerSheet('p1', '2026-12-11', 'day')
    expect(from).toHaveBeenCalledTimes(3)
    expect(await pending).toEqual({
      sheet: { packageId: 'p1', workDate: '2026-12-11', shift: 'day', note: 'Ghi chú', updatedAt: 'u', updatedByName: 'Thợ' },
      rows: [{ roleId: 'r1', itemId: null, headcount: 1 }, { roleId: 'r5', itemId: 'i1', headcount: 10 }],
      overtime: [{ itemId: 'i2', hours: 4 }],
    })
    for (const b of Object.values(tables)) {
      expect(b.eq.mock.calls).toEqual([['package_id', 'p1'], ['work_date', '2026-12-11'], ['shift', 'day']])
    }
    expect(tables.gt_manpower.order.mock.calls.map((c) => c[0])).toEqual(['id'])
    expect(tables.gt_overtime.order.mock.calls.map((c) => c[0])).toEqual(['id'])
  })

  it('reads an absent sheet as null', async () => {
    from.mockImplementation(() => builder({ data: [] }))
    expect(await loadManpowerSheet('p1', '2026-12-11', 'night')).toEqual({ sheet: null, rows: [], overtime: [] })
  })
})

describe('saveManpowerSheet', () => {
  const input = {
    packageId: 'p1', workDate: '2026-12-11', shift: 'day' as const, note: '',
    rows: [{ roleId: 'r1', itemId: null, headcount: 1 }, { roleId: 'r5', itemId: 'i1', headcount: 10 }],
    overtime: [{ itemId: 'i2', hours: 4.5 }],
  }

  it('sends gt_save_manpower with snake_case rows, numbers as numbers', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await saveManpowerSheet(input)
    expect(rpc).toHaveBeenCalledWith('gt_save_manpower', {
      p_package: 'p1', p_work_date: '2026-12-11', p_shift: 'day',
      p_rows: [{ role_id: 'r1', item_id: null, headcount: 1 }, { role_id: 'r5', item_id: 'i1', headcount: 10 }],
      p_overtime: [{ item_id: 'i2', hours: 4.5 }],
      p_note: '',
    })
  })

  it('passes the manpower messages through and maps an English refusal', async () => {
    for (const message of [
      'Chỉ được nhập trong 3 ngày gần nhất', 'Số người của «Painter» phải là số nguyên từ 0 đến 1000',
      'Gói đã hoàn thành, chỉ admin được nhập số liệu',
    ]) {
      rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } })
      await expect(saveManpowerSheet(input)).rejects.toThrow(message)
    }
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Bạn không có quyền nhập nhân lực gói thầu này' } })
    await expect(saveManpowerSheet(input)).rejects.toThrow('Bạn không có quyền nhập nhân lực gói thầu này')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_save_manpower' } })
    await expect(saveManpowerSheet(input)).rejects.toThrow(NO_PERMISSION)
  })
})

describe('views and slices (R3-LOAD)', () => {
  it('reads gt_manpower_days by (work_date, shift) and gt_direct_hours_daily by (item_id, work_date)', async () => {
    const days = builder({ data: [{
      package_id: 'p1', work_date: '2026-12-10', shift: 'day', indirect_people: 3, indirect_hours: '24.00', direct_people: 15,
      direct_hours: '120.00', ot_hours: '30.00', note: '', updated_at: 'u', updated_by_name: null,
    }] })
    const hours = builder({ data: [{ package_id: 'p1', item_id: 'i1', work_date: '2026-12-10', hours: '120.00', ot_hours: '30.00' }] })
    from.mockImplementation((t: string) => (t === 'gt_manpower_days' ? days : hours))
    expect((await listManpowerDays('p1'))[0]).toMatchObject({ directHours: 120, otHours: 30 })
    expect(await listDirectHours('p1')).toEqual([{ packageId: 'p1', itemId: 'i1', workDate: '2026-12-10', hours: 120, otHours: 30 }])
    expect(days.order.mock.calls.map((c) => c[0])).toEqual(['work_date', 'shift'])
    expect(hours.order.mock.calls.map((c) => c[0])).toEqual(['item_id', 'work_date'])
    expect(from).toHaveBeenCalledWith('gt_direct_hours_daily')
  })

  it('loads the manpower and productivity slices with every read in flight at once', async () => {
    from.mockImplementation(() => builder({ data: [] }))
    const manpower = loadManpowerSlice('p1')
    expect(from.mock.calls.map((c) => c[0]).sort()).toEqual(['gt_direct_hours_daily', 'gt_manpower_days', 'gt_roles'])
    expect(await manpower).toEqual({ roles: [], days: [], hours: [] })
    from.mockClear()
    const productivity = loadProductivitySlice('p1')
    expect(from.mock.calls.map((c) => c[0]).sort()).toEqual(['gt_direct_hours_daily', 'gt_plans'])
    expect(await productivity).toEqual({ hours: [], plans: [] })
  })
})

describe('listManpowerRoleDays (R8-MP-5)', () => {
  const row = { package_id: 'p1', work_date: '2026-12-01', shift: 'day', role_id: 'r1', item_id: null, people: '3' }

  it('reads gt_manpower_role_days of the package in (work_date, shift, role_id, item_id nulls first) order', async () => {
    const b = builder({ data: [row, { ...row, item_id: 'i1', people: 5 }] })
    from.mockReturnValue(b)
    expect(await listManpowerRoleDays('p1')).toEqual([
      { packageId: 'p1', workDate: '2026-12-01', shift: 'day', roleId: 'r1', itemId: null, people: 3 },
      { packageId: 'p1', workDate: '2026-12-01', shift: 'day', roleId: 'r1', itemId: 'i1', people: 5 },
    ])
    expect(from).toHaveBeenCalledWith('gt_manpower_role_days')
    expect(b.select).toHaveBeenCalledWith('package_id, work_date, shift, role_id, item_id, people')
    expect(b.eq).toHaveBeenCalledWith('package_id', 'p1')
    expect(b.order.mock.calls).toEqual([
      ['work_date', { ascending: true }], ['shift', { ascending: true }], ['role_id', { ascending: true }],
      ['item_id', { ascending: true, nullsFirst: true }],
    ])
  })

  it('pages past 1000 rows', async () => {
    const first = builder({ data: Array.from({ length: PIPING_PAGE }, () => row) })
    const second = builder({ data: [row] })
    from.mockReturnValueOnce(first).mockReturnValueOnce(second)
    expect(await listManpowerRoleDays('p1')).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })

  it('maps an English refusal to NO_PERMISSION', async () => {
    from.mockReturnValue(builder({ error: { code: '42501', message: 'permission denied for view gt_manpower_role_days' } }))
    await expect(listManpowerRoleDays('p1')).rejects.toThrow(NO_PERMISSION)
  })
})
