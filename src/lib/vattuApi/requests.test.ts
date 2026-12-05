import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { NO_PERMISSION } from './shared'
import {
  addDelivery, cancelDelivery, cancelRequestLine, editDelivery, listDeliveries, listLineProgress, listRequestLines,
  listRequests, saveRequest, updateRequest, updateRequestLines,
} from './requests'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

const STAMPS = { created_at: 'c', created_by_name: 'Linh', updated_at: 'u', updated_by_name: null }
const MAPPED_STAMPS = { createdAt: 'c', createdByName: 'Linh', updatedAt: 'u', updatedByName: null }

describe('reads', () => {
  it('listRequests', async () => {
    const b = builder({
      data: [{
        id: 'r1', number: '2675-2026-YCDX-BB1', project_id: 'p1', request_date: '2026-04-24', approver_name: 'An',
        note: null, source_file: 'x.docx', historical: false, ...STAMPS,
      }],
    })
    from.mockReturnValue(b)
    expect(await listRequests()).toEqual([{
      id: 'r1', number: '2675-2026-YCDX-BB1', projectId: 'p1', requestDate: '2026-04-24', approverName: 'An', note: null,
      sourceFile: 'x.docx', historical: false, ...MAPPED_STAMPS,
    }])
    expect(from).toHaveBeenCalledWith('vt_requests')
    expect(b.order).toHaveBeenCalledWith('id', { ascending: true })
  })

  it('listRequestLines', async () => {
    from.mockReturnValue(builder({
      data: [{
        id: 'l1', request_id: 'r1', material_id: 'm1', seq: 6, qty: '1540', qty_on_hand: null, need_by: '2026-06-13',
        purchase_status: 'buying', closed: false, closed_at: null, cancelled: false, ycxk_no: null, note: null,
        historical: false, ...STAMPS,
      }],
    }))
    expect(await listRequestLines()).toEqual([{
      id: 'l1', requestId: 'r1', materialId: 'm1', seq: 6, qty: 1540, qtyOnHand: null, needBy: '2026-06-13',
      purchaseStatus: 'buying', closed: false, closedAt: null, cancelled: false, ycxkNo: null, note: null,
      historical: false, ...MAPPED_STAMPS,
    }])
    expect(from).toHaveBeenCalledWith('vt_request_lines')
  })

  it('listLineProgress orders by line_id', async () => {
    const b = builder({
      data: [{ line_id: 'l1', delivered: '5', last_delivered_on: '2026-05-01', delivery_count: 2, put_away: '3', places: 'Kho GG / Kệ A' }],
    })
    from.mockReturnValue(b)
    expect(await listLineProgress()).toEqual([
      { lineId: 'l1', delivered: 5, lastDeliveredOn: '2026-05-01', deliveryCount: 2, putAway: 3, places: 'Kho GG / Kệ A' },
    ])
    expect(from).toHaveBeenCalledWith('vt_line_progress')
    expect(b.order).toHaveBeenCalledWith('line_id', { ascending: true })
  })

  it('listDeliveries', async () => {
    from.mockReturnValue(builder({
      data: [{
        id: 'd1', line_id: 'l1', delivered_on: '2026-05-01', qty: '2', warehouse_id: null, note: null, historical: true,
        cancelled: false, replaced_by: null, ...STAMPS,
      }],
    }))
    expect(await listDeliveries()).toEqual([{
      id: 'd1', lineId: 'l1', deliveredOn: '2026-05-01', qty: 2, warehouseId: null, note: null, historical: true,
      cancelled: false, replacedBy: null, ...MAPPED_STAMPS,
    }])
    expect(from).toHaveBeenCalledWith('vt_deliveries')
  })

  it('readAll pages past 1000', async () => {
    const row = { id: 'd', line_id: 'l', delivered_on: 'd', qty: 1, warehouse_id: null, note: null, historical: false, cancelled: false, replaced_by: null, ...STAMPS }
    const second = builder({ data: [row] })
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => row) })).mockReturnValueOnce(second)
    expect(await listDeliveries()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('saveRequest', () => {
  it('sends the document in snake_case and maps the result', async () => {
    rpc.mockResolvedValue({
      data: { request_id: 'r1', log_id: 'L1', added: 29, changed: 0, cancelled: 0, unchanged: 0 }, error: null,
    })
    expect(await saveRequest({
      number: '2675-2026-YCDX-BB1 (CPP-TS DVTH)', projectId: 'p1', requestDate: '2026-04-24', approverName: null,
      note: null, sourceFile: 'YCDX.docx',
      lines: [{ seq: 1, materialId: 'm1', unit: 'Kg', qty: 1540, qtyOnHand: null, needBy: null }],
    })).toEqual({ requestId: 'r1', logId: 'L1', added: 29, changed: 0, cancelled: 0, unchanged: 0 })
    expect(rpc).toHaveBeenCalledWith('vt_save_request', {
      p: {
        number: '2675-2026-YCDX-BB1 (CPP-TS DVTH)', project_id: 'p1', request_date: '2026-04-24', approver_name: null,
        note: null, source_file: 'YCDX.docx',
        lines: [{ seq: 1, material_id: 'm1', unit: 'Kg', qty: 1540, qty_on_hand: null, need_by: null }],
      },
    })
  })
})

describe('request and delivery writes', () => {
  const cases: Array<[string, () => Promise<unknown>, string, Record<string, unknown>, unknown, unknown]> = [
    ['updateRequest', () => updateRequest('r1', { approverName: 'An', note: null }), 'vt_update_request',
      { p_request: 'r1', p: { approver_name: 'An', note: null } }, null, undefined],
    ['updateRequestLines (only the keys given)', () => updateRequestLines(['l1', 'l2'], { purchaseStatus: 'shipping', ycxkNo: 'YC-1', closed: true }),
      'vt_update_request_lines', { p_line_ids: ['l1', 'l2'], p: { purchase_status: 'shipping', ycxk_no: 'YC-1', closed: true } }, 2, 2],
    ['updateRequestLines (need-by and note)', () => updateRequestLines(['l1'], { needBy: '2026-12-31', note: null }),
      'vt_update_request_lines', { p_line_ids: ['l1'], p: { need_by: '2026-12-31', note: null } }, 1, 1],
    ['cancelRequestLine', () => cancelRequestLine('l1'), 'vt_cancel_request_line', { p_line: 'l1' }, null, undefined],
    ['addDelivery', () => addDelivery({ lineId: 'l1', deliveredOn: '2026-12-05', qty: 2.5, warehouseId: 'w1', note: null }),
      'vt_add_delivery', { p: { line_id: 'l1', delivered_on: '2026-12-05', qty: 2.5, warehouse_id: 'w1', note: null } }, 'd1', 'd1'],
    ['editDelivery', () => editDelivery('d1', { deliveredOn: '2026-12-04', qty: 3, warehouseId: 'w2', note: 'sửa' }),
      'vt_edit_delivery', { p_delivery: 'd1', p: { delivered_on: '2026-12-04', qty: 3, warehouse_id: 'w2', note: 'sửa' } }, 'd2', 'd2'],
    ['cancelDelivery', () => cancelDelivery('d1'), 'vt_cancel_delivery', { p_delivery: 'd1' }, null, undefined],
  ]

  it.each(cases)('%s calls its rpc with snake_case args', async (_n, call, name, args, data, expected) => {
    rpc.mockResolvedValue({ data, error: null })
    expect(await call()).toEqual(expected)
    expect(rpc).toHaveBeenCalledWith(name, args)
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_add_delivery' } })
    await expect(addDelivery({ lineId: 'l1', deliveredOn: 'd', qty: 1, warehouseId: 'w', note: null })).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Số lượng vượt số còn lại (2)' } })
    await expect(addDelivery({ lineId: 'l1', deliveredOn: 'd', qty: 9, warehouseId: 'w', note: null })).rejects.toThrow('Số lượng vượt số còn lại (2)')
  })
})
