import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder, type MockBuilder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { NO_PERMISSION } from './shared'
import {
  adjustStock, cancelMovement, importOpening, listBatches, listMovements, listPendingPutAway, listStock, otherIn,
  putAway, saveBatchDates, saveOpening, transferStock,
} from './stock'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

/** The shared builder has no range filters; the movement read needs gte/lte. */
function withDayFilters(b: MockBuilder) {
  const x = b as MockBuilder & { gte: ReturnType<typeof vi.fn>; lte: ReturnType<typeof vi.fn> }
  x.gte = vi.fn(() => x)
  x.lte = vi.fn(() => x)
  return x
}

const MOVEMENT = {
  id: 'v1', kind: 'putaway', material_id: 'm1', warehouse_id: 'w1', location_id: null, batch_id: 'b1', qty: '12.5',
  occurred_on: '2026-12-01', project_id: 'p1', delivery_id: 'd1', issue_line_id: null, pair_id: null, reason: null,
  cancelled: false, created_at: 'c', created_by_name: 'Linh', updated_at: 'u', updated_by_name: null,
}

describe('listStock', () => {
  it('reads vt_stock ordered by its four key columns', async () => {
    const b = builder({
      data: [{ material_id: 'm1', warehouse_id: 'w1', location_id: null, batch_id: 'b1', qty: '3.50', first_in_on: '2026-11-01' }],
    })
    from.mockReturnValue(b)
    expect(await listStock()).toEqual([
      { materialId: 'm1', warehouseId: 'w1', locationId: null, batchId: 'b1', qty: 3.5, firstInOn: '2026-11-01' },
    ])
    expect(from).toHaveBeenCalledWith('vt_stock')
    expect(b.order.mock.calls.map((c) => c[0])).toEqual(['material_id', 'warehouse_id', 'location_id', 'batch_id'])
  })

  it('readAll pages past 1000', async () => {
    const row = { material_id: 'm', warehouse_id: 'w', location_id: null, batch_id: null, qty: 1, first_in_on: null }
    const second = builder({ data: [row] })
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => row) })).mockReturnValueOnce(second)
    expect(await listStock()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('listBatches / listPendingPutAway', () => {
  it('reads batches', async () => {
    from.mockReturnValue(builder({ data: [{ id: 'b1', material_id: 'm1', batch_no: 'L01', mfg_date: null, expiry_date: '2027-01-01' }] }))
    expect(await listBatches()).toEqual([{ id: 'b1', materialId: 'm1', batchNo: 'L01', mfgDate: null, expiryDate: '2027-01-01' }])
    expect(from).toHaveBeenCalledWith('vt_batches')
  })

  it('reads what waits for put-away, by delivery', async () => {
    const b = builder({
      data: [{
        delivery_id: 'd1', line_id: 'l1', request_id: 'r1', project_id: 'p1', material_id: 'm1', warehouse_id: 'w1',
        delivered_on: '2026-12-01', qty: '10', put_away: '4', remaining: '6',
      }],
    })
    from.mockReturnValue(b)
    expect(await listPendingPutAway()).toEqual([{
      deliveryId: 'd1', lineId: 'l1', requestId: 'r1', projectId: 'p1', materialId: 'm1', warehouseId: 'w1',
      deliveredOn: '2026-12-01', qty: 10, putAway: 4, remaining: 6,
    }])
    expect(from).toHaveBeenCalledWith('vt_pending_putaway')
    expect(b.order).toHaveBeenCalledWith('delivery_id', { ascending: true })
  })
})

describe('listMovements', () => {
  it('reads every movement, mapped', async () => {
    const b = withDayFilters(builder({ data: [MOVEMENT] }))
    from.mockReturnValue(b)
    expect(await listMovements()).toEqual([{
      id: 'v1', kind: 'putaway', materialId: 'm1', warehouseId: 'w1', locationId: null, batchId: 'b1', qty: 12.5,
      occurredOn: '2026-12-01', projectId: 'p1', deliveryId: 'd1', issueLineId: null, pairId: null, reason: null,
      cancelled: false, createdAt: 'c', createdByName: 'Linh', updatedAt: 'u', updatedByName: null,
    }])
    expect(from).toHaveBeenCalledWith('vt_movements')
    expect(b.gte).not.toHaveBeenCalled()
    expect(b.lte).not.toHaveBeenCalled()
  })

  it('filters by occurred_on when a range is given', async () => {
    const b = withDayFilters(builder({ data: [] }))
    from.mockReturnValue(b)
    await listMovements({ from: '2026-01-01', to: '2026-12-31' })
    expect(b.gte).toHaveBeenCalledWith('occurred_on', '2026-01-01')
    expect(b.lte).toHaveBeenCalledWith('occurred_on', '2026-12-31')
  })
})

const BATCH = { batchNo: 'L01', mfgDate: null, expiryDate: '2027-06-01' }
const BATCH_JSON = { batch_no: 'L01', mfg_date: null, expiry_date: '2027-06-01' }

describe('stock writes', () => {
  const cases: Array<[string, () => Promise<unknown>, string, Record<string, unknown>, unknown, unknown]> = [
    ['putAway', () => putAway({
      deliveryId: 'd1', warehouseId: 'w1', locationId: null, occurredOn: '2026-12-05',
      parts: [{ qty: 4, batch: BATCH }, { qty: 1, batch: null }], assets: [],
    }), 'vt_put_away', {
      p: {
        delivery_id: 'd1', warehouse_id: 'w1', location_id: null, occurred_on: '2026-12-05',
        parts: [{ qty: 4, batch: BATCH_JSON }, { qty: 1, batch: null }], assets: [],
      },
    }, { movement_ids: ['v1', 'v2'], asset_ids: [] }, { movementIds: ['v1', 'v2'], assetIds: [] }],
    ['putAway (assets)', () => putAway({
      deliveryId: 'd1', warehouseId: 'w1', locationId: 'l1', occurredOn: '2026-12-05', parts: [], assets: [{ mgmtCode: 'MQ-01' }],
    }), 'vt_put_away', {
      p: { delivery_id: 'd1', warehouse_id: 'w1', location_id: 'l1', occurred_on: '2026-12-05', parts: [], assets: [{ mgmt_code: 'MQ-01' }] },
    }, { movement_ids: [], asset_ids: ['a1'] }, { movementIds: [], assetIds: ['a1'] }],
    ['otherIn', () => otherIn({
      materialId: 'm1', warehouseId: 'w1', locationId: null, occurredOn: '2026-12-05', reason: 'Tặng',
      parts: [{ qty: 2, batch: null }], assets: [],
    }), 'vt_other_in', {
      p: {
        material_id: 'm1', warehouse_id: 'w1', location_id: null, occurred_on: '2026-12-05', reason: 'Tặng',
        parts: [{ qty: 2, batch: null }], assets: [],
      },
    }, { movement_ids: ['v3'] }, { movementIds: ['v3'], assetIds: [] }],
    ['saveOpening (new)', () => saveOpening(null, { materialId: 'm1', warehouseId: 'w1', locationId: null, batch: BATCH, qty: 5 }),
      'vt_save_opening', { p_id: null, p: { material_id: 'm1', warehouse_id: 'w1', location_id: null, batch: BATCH_JSON, qty: 5 } }, 'v4', 'v4'],
    ['saveOpening (edit)', () => saveOpening('v4', { materialId: 'm1', warehouseId: 'w1', locationId: null, batch: null, qty: 6 }),
      'vt_save_opening', { p_id: 'v4', p: { material_id: 'm1', warehouse_id: 'w1', location_id: null, batch: null, qty: 6 } }, 'v4', 'v4'],
    ['adjustStock', () => adjustStock({ materialId: 'm1', warehouseId: 'w1', locationId: null, batchId: null, counted: 0, occurredOn: '2026-12-05' }),
      'vt_adjust_stock', { p: { material_id: 'm1', warehouse_id: 'w1', location_id: null, batch_id: null, counted: 0, occurred_on: '2026-12-05' } }, null, null],
    ['transferStock', () => transferStock({
      materialId: 'm1', fromWarehouseId: 'w1', fromLocationId: null, batchId: 'b1', toWarehouseId: 'w2', toLocationId: 'l2',
      qty: 1.5, occurredOn: '2026-12-05',
    }), 'vt_transfer', {
      p: {
        material_id: 'm1', from_warehouse_id: 'w1', from_location_id: null, batch_id: 'b1', to_warehouse_id: 'w2',
        to_location_id: 'l2', qty: 1.5, occurred_on: '2026-12-05',
      },
    }, 'pair1', 'pair1'],
    ['cancelMovement', () => cancelMovement('v1'), 'vt_cancel_movement', { p_movement: 'v1' }, null, undefined],
    ['saveBatchDates', () => saveBatchDates('b1', null, '2027-01-01'), 'vt_save_batch_dates', { p_batch: 'b1', p_mfg: null, p_expiry: '2027-01-01' }, null, undefined],
  ]

  it.each(cases)('%s calls its rpc with snake_case args', async (_n, call, name, args, data, expected) => {
    rpc.mockResolvedValue({ data, error: null })
    expect(await call()).toEqual(expected)
    expect(rpc).toHaveBeenCalledWith(name, args)
  })

  it('importOpening sends its rows', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L1', added: 1, changed: 0 }, error: null })
    expect(await importOpening({
      rows: [{ row: 2, materialId: 'm1', warehouseId: 'w1', locationId: null, batch: BATCH, qty: 5 }], fileName: 'TonDau.xlsx', summary: {},
    })).toEqual({ logId: 'L1', summary: { added: 1, changed: 0 } })
    expect(rpc).toHaveBeenCalledWith('vt_import_opening', {
      p_rows: [{ row: 2, material_id: 'm1', warehouse_id: 'w1', location_id: null, batch: BATCH_JSON, qty: 5 }],
      p_file_name: 'TonDau.xlsx', p_summary: {},
    })
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_cancel_movement' } })
    await expect(cancelMovement('v1')).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Không đủ tồn để huỷ' } })
    await expect(cancelMovement('v1')).rejects.toThrow('Không đủ tồn để huỷ')
  })
})
