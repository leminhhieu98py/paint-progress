import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GT_MSG } from '../../domain/goithau/messages'
import { builder, type MockBuilder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import {
  copyConfig, countPackages, deletePackage, getPackage, listPackageAccounts, listPackages, loadPackageData,
  loadProgressInputs, savePackage, savePackageKpiColors, savePackageSettings, setPackageAccounts,
} from './packages'
import { NO_PERMISSION, PACKAGE_COLUMNS } from './shared'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
const remove = vi.hoisted(() => vi.fn())
const storageFrom = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc, storage: { from: storageFrom } } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
  remove.mockReset()
  storageFrom.mockReset()
  storageFrom.mockReturnValue({ remove })
})

const packageRow = {
  id: 'p1', code: 'BB1_CPPTS', name: 'DailyRP', project_id: 'pr1', project_code: 'BB1', project_name: 'Dự án BB1',
  contractor_id: 'c1', contractor_name: 'TPP', start_date: '2026-12-01', end_date: '2027-01-31', status: 'active',
  edit_window_days: 3, created_at: 'c', created_by_name: 'Admin', updated_at: 'u', updated_by_name: null,
  hours_per_shift: '8.00', warn_pct: '5.00', thinner_norm_pct: '10.00', kpi_plan_color: null, kpi_actual_color: '#123456',
}
const pkg = {
  id: 'p1', code: 'BB1_CPPTS', name: 'DailyRP', projectId: 'pr1', projectCode: 'BB1', projectName: 'Dự án BB1',
  contractorId: 'c1', contractorName: 'TPP', startDate: '2026-12-01', endDate: '2027-01-31', status: 'active',
  editWindowDays: 3, createdAt: 'c', createdByName: 'Admin', updatedAt: 'u', updatedByName: null,
  hoursPerShift: 8, warnPct: 5, thinnerNormPct: 10, kpiPlanColor: null, kpiActualColor: '#123456',
}
const saveInput = {
  id: null, projectId: 'pr1', contractorId: 'c1', code: 'BB1', name: 'Gói', startDate: '2026-12-01', endDate: '2026-12-31',
  status: 'active' as const, editWindowDays: 3,
}

describe('listPackages / getPackage / countPackages', () => {
  it('reads gt_packages_v by (code, id), paged', async () => {
    const b = builder({ data: [packageRow] })
    from.mockReturnValue(b)
    expect(await listPackages()).toEqual([pkg])
    expect(from).toHaveBeenCalledWith('gt_packages_v')
    expect(b.select).toHaveBeenCalledWith(PACKAGE_COLUMNS)
    expect(PACKAGE_COLUMNS.endsWith(', hours_per_shift, warn_pct, thinner_norm_pct, kpi_plan_color, kpi_actual_color')).toBe(true)
    expect(b.order.mock.calls).toEqual([['code', { ascending: true }], ['id', { ascending: true }]])
    expect(b.range).toHaveBeenCalledWith(0, PIPING_PAGE - 1)
  })

  it('pages past 1000 rows', async () => {
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => packageRow) })).mockReturnValueOnce(builder({ data: [] }))
    expect(await listPackages()).toHaveLength(PIPING_PAGE)
    expect(from).toHaveBeenCalledTimes(2)
  })

  it('gets one package or null', async () => {
    const b = builder({ data: packageRow })
    from.mockReturnValue(b)
    expect(await getPackage('p1')).toEqual(pkg)
    expect(b.eq).toHaveBeenCalledWith('id', 'p1')
    expect(b.maybeSingle).toHaveBeenCalled()
    from.mockReturnValue(builder({ data: null }))
    expect(await getPackage('p2')).toBeNull()
  })

  it('counts with a head request', async () => {
    const b = builder({ count: 4 })
    from.mockReturnValue(b)
    expect(await countPackages()).toBe(4)
    expect(b.select).toHaveBeenCalledWith('id', { count: 'exact', head: true })
  })
})

describe('package RPCs', () => {
  it('savePackage sends gt_save_package params', async () => {
    rpc.mockResolvedValue({ data: 'p9', error: null })
    expect(await savePackage(saveInput)).toBe('p9')
    expect(rpc).toHaveBeenCalledWith('gt_save_package', {
      p_id: null, p_project: 'pr1', p_contractor: 'c1', p_code: 'BB1', p_name: 'Gói', p_start: '2026-12-01', p_end: '2026-12-31',
      p_status: 'active', p_edit_window_days: 3,
    })
  })

  it('maps a code race (23505) and passes the server’s messages through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gt_packages_code_key"' } })
    await expect(savePackage(saveInput)).rejects.toThrow('Mã gói này đã có')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Gói đã có tiến độ từ ngày 09/12/2026, ngày bắt đầu không được sau ngày đó' } })
    await expect(savePackage(saveInput)).rejects.toThrow('Gói đã có tiến độ từ ngày 09/12/2026, ngày bắt đầu không được sau ngày đó')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Chỉ admin được cấu hình gói thầu' } })
    await expect(savePackage(saveInput)).rejects.toThrow('Chỉ admin được cấu hình gói thầu')
  })

  it('setPackageAccounts and copyConfig send their params', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: 7, error: null })
    await setPackageAccounts('p1', ['u1'])
    expect(await copyConfig('p1', 'p0')).toBe(7)
    expect(rpc.mock.calls).toEqual([
      ['gt_set_package_accounts', { p_package: 'p1', p_users: ['u1'] }],
      ['gt_copy_config', { p_target: 'p1', p_source: 'p0' }],
    ])
  })
})

describe('savePackageSettings (R3-SETTINGS)', () => {
  const input = { packageId: 'p1', hoursPerShift: 10, warnPct: 5, thinnerNormPct: 12.5 }

  it('sends gt_save_package_settings params as numbers', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await savePackageSettings(input)
    expect(rpc).toHaveBeenCalledWith('gt_save_package_settings', {
      p_package: 'p1', p_hours_per_shift: 10, p_warn_pct: 5, p_thinner_norm_pct: 12.5,
    })
  })

  it('passes P0001 through and maps an English 42501 to NO_PERMISSION', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Số giờ mỗi ca phải lớn hơn 0 và không quá 24' } })
    await expect(savePackageSettings(input)).rejects.toThrow('Số giờ mỗi ca phải lớn hơn 0 và không quá 24')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_save_package_settings' } })
    await expect(savePackageSettings(input)).rejects.toThrow(NO_PERMISSION)
  })
})

describe('deletePackage', () => {
  it('deletes, then removes the returned files from goithau and counts them', async () => {
    rpc.mockResolvedValue({ data: ['p1/d1.png', 'p1/d2.png'], error: null })
    remove.mockResolvedValue({ data: [], error: null })
    expect(await deletePackage('p1')).toEqual({ filesRemoved: 2, filesTotal: 2 })
    expect(rpc).toHaveBeenCalledWith('gt_delete_package', { p_id: 'p1' })
    expect(storageFrom).toHaveBeenCalledWith('goithau')
    expect(remove).toHaveBeenCalledWith(['p1/d1.png', 'p1/d2.png'])
  })

  it('never throws after the delete: a storage failure counts 0', async () => {
    rpc.mockResolvedValue({ data: ['p1/d1.png'], error: null })
    remove.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect(await deletePackage('p1')).toEqual({ filesRemoved: 0, filesTotal: 1 })
    remove.mockRejectedValue(new Error('network'))
    expect(await deletePackage('p1')).toEqual({ filesRemoved: 0, filesTotal: 1 })
  })

  it('touches no storage without files, nor when the delete is refused', async () => {
    rpc.mockResolvedValue({ data: [], error: null })
    expect(await deletePackage('p1')).toEqual({ filesRemoved: 0, filesTotal: 0 })
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Gói đã có tiến độ, chuyển trạng thái Hoàn thành thay vì xoá' } })
    await expect(deletePackage('p1')).rejects.toThrow('Gói đã có tiến độ, chuyển trạng thái Hoàn thành thay vì xoá')
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('listPackageAccounts', () => {
  it('reads the package’s users, then their names, sorted by name', async () => {
    const accounts = builder({ data: [{ user_id: 'u1' }, { user_id: 'u2' }] })
    const profiles = builder({ data: [
      { id: 'u1', full_name: 'Trần B', username: 'b' }, { id: 'u2', full_name: 'An A', username: 'a' },
    ] })
    from.mockImplementation((t: string) => (t === 'gt_package_accounts' ? accounts : profiles))
    expect(await listPackageAccounts('p1')).toEqual([
      { userId: 'u2', fullName: 'An A', username: 'a' }, { userId: 'u1', fullName: 'Trần B', username: 'b' },
    ])
    expect(accounts.eq).toHaveBeenCalledWith('package_id', 'p1')
    expect(profiles.in).toHaveBeenCalledWith('id', ['u1', 'u2'])
  })

  it('makes one read for no accounts', async () => {
    from.mockReturnValue(builder({ data: [] }))
    expect(await listPackageAccounts('p1')).toEqual([])
    expect(from).toHaveBeenCalledTimes(1)
  })
})

describe('loadPackageData', () => {
  it('reads the package and its 8 tables, each by package and a total order', async () => {
    const tables: Record<string, MockBuilder> = {}
    from.mockImplementation((t: string) => {
      tables[t] = t === 'gt_packages_v' ? builder({ data: packageRow }) : builder({ data: [] })
      return tables[t]
    })
    const data = await loadPackageData('p1')
    expect(data).toEqual({ pkg, items: [], steps: [], drawings: [], zones: [], states: [], pcts: [], zoneEvents: [], pctEvents: [] })
    const orders = Object.fromEntries(Object.entries(tables).map(([t, b]) => [t, b.order.mock.calls.map((c) => c[0])]))
    expect(orders).toEqual({
      gt_packages_v: [],
      gt_items: ['package_id', 'level', 'seq', 'id'],
      gt_steps: ['item_id', 'seq', 'id'],
      gt_drawings: ['package_id', 'seq', 'id'],
      gt_zones: ['drawing_id', 'code', 'id'],
      gt_zone_states: ['zone_id'],
      gt_item_pcts: ['item_id', 'step_id'],
      gt_zone_events: ['id'],
      gt_pct_events: ['id'],
    })
    for (const t of Object.keys(tables).filter((x) => x !== 'gt_packages_v')) {
      expect(tables[t].eq).toHaveBeenCalledWith('package_id', 'p1')
    }
  })

  it('throws «Không tìm thấy gói thầu» when the package is not readable', async () => {
    from.mockImplementation((t: string) => builder({ data: t === 'gt_packages_v' ? null : [] }))
    await expect(loadPackageData('p1')).rejects.toThrow('Không tìm thấy gói thầu')
  })

  it('maps a refused read to NO_PERMISSION', async () => {
    from.mockImplementation((t: string) =>
      builder(t === 'gt_items'
        ? { error: { code: '42501', message: 'permission denied for table gt_items' } }
        : { data: t === 'gt_packages_v' ? packageRow : [] }))
    await expect(loadPackageData('p1')).rejects.toThrow(NO_PERMISSION)
  })
})

describe('loadProgressInputs', () => {
  it('reads the five tables per chunk of 100 packages', async () => {
    const calls: { table: string; ids: string[] }[] = []
    from.mockImplementation((t: string) => {
      const b = builder({ data: [] })
      b.in.mockImplementation((_col: unknown, ids: unknown) => {
        calls.push({ table: t, ids: ids as string[] })
        return b
      })
      return b
    })
    const ids = Array.from({ length: 150 }, (_, i) => `p${i}`)
    expect(await loadProgressInputs(ids)).toEqual({ items: [], steps: [], zones: [], states: [], pcts: [] })
    expect(calls.filter((c) => c.table === 'gt_items').map((c) => c.ids.length)).toEqual([100, 50])
    expect(new Set(calls.map((c) => c.table))).toEqual(new Set(['gt_items', 'gt_steps', 'gt_zones', 'gt_zone_states', 'gt_item_pcts']))
  })

  it('makes no request for no packages', async () => {
    expect(await loadProgressInputs([])).toEqual({ items: [], steps: [], zones: [], states: [], pcts: [] })
    expect(from).not.toHaveBeenCalled()
  })
})

describe('savePackageKpiColors (R8-KPI-4)', () => {
  it('sends the pair, null meaning the default', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await savePackageKpiColors({ packageId: 'p1', plan: '#8698aa', actual: null })
    expect(rpc).toHaveBeenCalledWith('gt_save_package_kpi_colors', { p_package: 'p1', p_plan: '#8698aa', p_actual: null })
  })

  it('passes the refusals through', async () => {
    expect(GT_MSG.kpiPlanColorInvalid).toBe('Màu kế hoạch không hợp lệ')
    expect(GT_MSG.kpiActualColorInvalid).toBe('Màu thực hiện không hợp lệ')
    for (const [code, message] of [
      ['42501', GT_MSG.configCaller], ['P0001', GT_MSG.packageNotFound], ['P0001', GT_MSG.kpiPlanColorInvalid],
      ['P0001', GT_MSG.kpiActualColorInvalid],
    ]) {
      rpc.mockResolvedValue({ data: null, error: { code, message } })
      await expect(savePackageKpiColors({ packageId: 'p1', plan: 'x', actual: 'y' })).rejects.toThrow(message)
    }
  })
})
