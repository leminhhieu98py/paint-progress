import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { NO_PERMISSION } from './shared'
import {
  cancelReturn, createReturn, deactivateAsset, disposeAsset, listAssetEvents, listAssets, listReturns, repairDone,
  saveAsset, setReturnFile, transferAsset,
} from './assets'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

const STAMPS = { created_at: 'c', created_by_name: 'Linh', updated_at: 'u', updated_by_name: null }
const MAPPED_STAMPS = { createdAt: 'c', createdByName: 'Linh', updatedAt: 'u', updatedByName: null }

const ASSET = {
  id: 'a1', mgmt_code: 'MQ-01', material_id: null, name: 'Máy mài', full_name: null, model: 'GWS', maker: 'Bosch',
  unit: 'Cái', team: null, dept: null, remark: null, status: 'issued', warehouse_id: null, location_id: null,
  holder_employee_id: 'e1', holder_profile_id: null, holder_name: 'MC01 - An', project_id: 'p1', delivery_id: null,
  return_due_on: '2027-03-31', active: true, ...STAMPS,
}

describe('reads', () => {
  it('listAssets maps the holder triple', async () => {
    const b = builder({ data: [ASSET] })
    from.mockReturnValue(b)
    expect(await listAssets()).toEqual([{
      id: 'a1', mgmtCode: 'MQ-01', materialId: null, name: 'Máy mài', fullName: null, model: 'GWS', maker: 'Bosch',
      unit: 'Cái', team: null, dept: null, remark: null, status: 'issued', warehouseId: null, locationId: null,
      holder: { employeeId: 'e1', profileId: null, name: 'MC01 - An' }, projectId: 'p1', deliveryId: null,
      returnDueOn: '2027-03-31', active: true,
      ...MAPPED_STAMPS,
    }])
    expect(from).toHaveBeenCalledWith('vt_assets')
    expect(b.order).toHaveBeenCalledWith('id', { ascending: true })
  })

  it('readAll pages past 1000', async () => {
    const second = builder({ data: [ASSET] })
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => ASSET) })).mockReturnValueOnce(second)
    expect(await listAssets()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })

  it('listAssetEvents', async () => {
    from.mockReturnValue(builder({
      data: [{
        id: 'ev1', asset_id: 'a1', kind: 'return', event_on: '2026-12-01', project_id: 'p1', person_name: 'An',
        warehouse_id: 'w1', location_id: null, ref_issue_line_id: 'x1', ref_return_id: 'rt1', note: null,
        historical: false, created_at: 'c', created_by_name: 'Linh',
      }],
    }))
    expect(await listAssetEvents()).toEqual([{
      id: 'ev1', assetId: 'a1', kind: 'return', eventOn: '2026-12-01', projectId: 'p1', personName: 'An', warehouseId: 'w1',
      locationId: null, refIssueLineId: 'x1', refReturnId: 'rt1', note: null, historical: false, createdAt: 'c', createdByName: 'Linh',
    }])
    expect(from).toHaveBeenCalledWith('vt_asset_events')
  })

  it('listReturns maps returner and receiver', async () => {
    from.mockReturnValue(builder({
      data: [{
        id: 'rt1', asset_id: 'a1', issue_line_id: 'x1', project_id: 'p1', returned_on: '2026-12-01',
        returner_employee_id: 'e1', returner_profile_id: null, returner_name: 'An',
        receiver_employee_id: null, receiver_profile_id: null, receiver_name: null,
        condition: 'damaged', warehouse_id: 'w1', location_id: null, damage_note: 'Gãy', repair_slip_no: 'SC-1',
        repair_file_path: 'repairs/rt1.pdf', historical: false, cancelled: false, ...STAMPS,
      }],
    }))
    expect(await listReturns()).toEqual([{
      id: 'rt1', assetId: 'a1', issueLineId: 'x1', projectId: 'p1', returnedOn: '2026-12-01',
      returner: { employeeId: 'e1', profileId: null, name: 'An' }, receiver: null,
      condition: 'damaged', warehouseId: 'w1', locationId: null, damageNote: 'Gãy', repairSlipNo: 'SC-1',
      repairFilePath: 'repairs/rt1.pdf', historical: false, cancelled: false, ...MAPPED_STAMPS,
    }])
    expect(from).toHaveBeenCalledWith('vt_returns')
  })
})

describe('asset writes', () => {
  const cases: Array<[string, () => Promise<unknown>, string, Record<string, unknown>, unknown, unknown]> = [
    ['saveAsset', () => saveAsset({
      mgmtCode: 'MQ-02', materialId: 'm1', name: 'Máy', fullName: null, model: null, maker: null, unit: 'Cái', team: 'T1',
      dept: null, remark: null, warehouseId: 'w1', locationId: null,
    }), 'vt_save_asset', {
      p: {
        mgmt_code: 'MQ-02', material_id: 'm1', name: 'Máy', full_name: null, model: null, maker: null, unit: 'Cái', team: 'T1',
        dept: null, remark: null, warehouse_id: 'w1', location_id: null,
      },
    }, 'a2', 'a2'],
    ['saveAsset (edit)', () => saveAsset({
      id: 'a1', mgmtCode: 'MQ-01', materialId: null, name: 'Máy', fullName: null, model: null, maker: null, unit: null, team: null,
      dept: null, remark: null, warehouseId: null, locationId: null,
    }), 'vt_save_asset', {
      p: {
        id: 'a1', mgmt_code: 'MQ-01', material_id: null, name: 'Máy', full_name: null, model: null, maker: null, unit: null, team: null,
        dept: null, remark: null, warehouse_id: null, location_id: null,
      },
    }, 'a1', 'a1'],
    ['deactivateAsset', () => deactivateAsset('a1'), 'vt_deactivate_asset', { p_asset: 'a1' }, null, undefined],
    ['transferAsset', () => transferAsset({ assetId: 'a1', warehouseId: 'w2', locationId: 'l2', on: '2026-12-05' }),
      'vt_transfer_asset', { p_asset: 'a1', p_warehouse: 'w2', p_location: 'l2', p_on: '2026-12-05' }, null, undefined],
    ['createReturn', () => createReturn({
      assetIds: ['a1', 'a2'], returnedOn: '2026-12-05', projectId: null,
      returner: { employeeId: 'e1', profileId: null, name: 'An' }, receiver: { employeeId: null, profileId: 'u1', name: 'Linh' },
      condition: 'damaged', warehouseId: 'w1', locationId: null, damageNote: 'Gãy', repairSlipNo: 'SC-1',
    }), 'vt_create_return', {
      p: {
        asset_ids: ['a1', 'a2'], returned_on: '2026-12-05', project_id: null,
        returner: { employee_id: 'e1', profile_id: null }, receiver: { employee_id: null, profile_id: 'u1' },
        condition: 'damaged', warehouse_id: 'w1', location_id: null, damage_note: 'Gãy', repair_slip_no: 'SC-1',
      },
    }, ['rt1', 'rt2'], ['rt1', 'rt2']],
    ['setReturnFile', () => setReturnFile('rt1', 'repairs/rt1.pdf'), 'vt_set_return_file', { p_return: 'rt1', p_path: 'repairs/rt1.pdf' }, null, undefined],
    ['repairDone', () => repairDone({ assetId: 'a1', warehouseId: 'w1', locationId: null, on: '2026-12-05' }),
      'vt_repair_done', { p_asset: 'a1', p_warehouse: 'w1', p_location: null, p_on: '2026-12-05' }, null, undefined],
    ['disposeAsset', () => disposeAsset({ assetId: 'a1', on: '2026-12-05', note: 'Mất' }),
      'vt_dispose_asset', { p_asset: 'a1', p_on: '2026-12-05', p_note: 'Mất' }, null, undefined],
    ['cancelReturn', () => cancelReturn('rt1'), 'vt_cancel_return', { p_return: 'rt1' }, null, undefined],
  ]

  it.each(cases)('%s calls its rpc with snake_case args', async (_n, call, name, args, data, expected) => {
    rpc.mockResolvedValue({ data, error: null })
    expect(await call()).toEqual(expected)
    expect(rpc).toHaveBeenCalledWith(name, args)
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_cancel_return' } })
    await expect(cancelReturn('rt1')).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Tài sản đã thay đổi sau lần trả này, không huỷ được' } })
    await expect(cancelReturn('rt1')).rejects.toThrow('Tài sản đã thay đổi sau lần trả này, không huỷ được')
  })
})
