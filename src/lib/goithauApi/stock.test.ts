import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { ISSUE_COLUMNS, NO_PERMISSION, RECEIPT_COLUMNS } from './shared'
import { deleteIssue, deleteReceipt, listIssues, listReceipts, listStock, loadStockSlice, saveIssue, saveReceipt } from './stock'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

describe('reads', () => {
  it('reads gt_stock by material, receipts and issues by (work_date, id)', async () => {
    const stock = builder({ data: [{ package_id: 'p1', material_id: 'm1', received: '60.000', issued: '28.000' }] })
    const receipts = builder({ data: [] })
    const issues = builder({ data: [] })
    from.mockImplementation((t: string) => ({ gt_stock: stock, gt_receipts: receipts, gt_issues: issues })[t])
    expect(await listStock('p1')).toEqual([{ materialId: 'm1', received: 60, issued: 28 }])
    expect(await listReceipts('p1')).toEqual([])
    expect(await listIssues('p1')).toEqual([])
    expect(stock.order.mock.calls.map((c) => c[0])).toEqual(['material_id'])
    expect(receipts.select).toHaveBeenCalledWith(RECEIPT_COLUMNS)
    expect(receipts.order.mock.calls.map((c) => c[0])).toEqual(['work_date', 'id'])
    expect(issues.select).toHaveBeenCalledWith(ISSUE_COLUMNS)
    expect(issues.order.mock.calls.map((c) => c[0])).toEqual(['work_date', 'id'])
    for (const b of [stock, receipts, issues]) expect(b.eq).toHaveBeenCalledWith('package_id', 'p1')
  })

  it('loads the stock slice with its 5 reads in flight at once', async () => {
    from.mockImplementation(() => builder({ data: [] }))
    const pending = loadStockSlice('p1')
    expect(from.mock.calls.map((c) => c[0]).sort()).toEqual(['gt_issues', 'gt_materials', 'gt_paint_systems', 'gt_receipts', 'gt_stock'])
    expect(await pending).toEqual({ materials: [], systems: [], stock: [], receipts: [], issues: [] })
  })
})

describe('receipt RPCs', () => {
  const input = { id: null, packageId: 'p1', workDate: '2026-12-08', materialId: 'm1', qty: 60.5, slipNo: 'PN-001', note: '' }

  it('saveReceipt sends the exact params, the qty as a number', async () => {
    rpc.mockResolvedValue({ data: 'r9', error: null })
    expect(await saveReceipt(input)).toBe('r9')
    expect(rpc).toHaveBeenCalledWith('gt_save_receipt', {
      p_id: null, p_package: 'p1', p_work_date: '2026-12-08', p_material: 'm1', p_qty: 60.5, p_slip_no: 'PN-001', p_note: '',
    })
  })

  it('passes the stock block of an edited or deleted receipt through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Không thể giảm phiếu nhận: tồn sẽ âm' } })
    await expect(saveReceipt({ ...input, id: 'r1', qty: 1 })).rejects.toThrow('Không thể giảm phiếu nhận: tồn sẽ âm')
    await expect(deleteReceipt('r1')).rejects.toThrow('Không thể giảm phiếu nhận: tồn sẽ âm')
    expect(rpc).toHaveBeenLastCalledWith('gt_delete_receipt', { p_id: 'r1' })
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Bạn không có quyền nhập vật tư gói thầu này' } })
    await expect(saveReceipt(input)).rejects.toThrow('Bạn không có quyền nhập vật tư gói thầu này')
  })
})

describe('issue RPCs', () => {
  const input = {
    id: null, packageId: 'p1', workDate: '2026-12-09', itemId: 'i1', stepId: null, materialId: 'm1', qty: 33, note: '',
  }

  it('saveIssue sends the exact params (no step: null)', async () => {
    rpc.mockResolvedValue({ data: 'i9', error: null })
    expect(await saveIssue(input)).toBe('i9')
    expect(rpc).toHaveBeenCalledWith('gt_save_issue', {
      p_id: null, p_package: 'p1', p_work_date: '2026-12-09', p_item: 'i1', p_step: null, p_material: 'm1', p_qty: 33, p_note: '',
    })
  })

  it('passes the over-issue block (new and edited) and the step resolution through', async () => {
    for (const message of ['Xuất vượt tồn: còn 32 Lít', 'Chọn lớp sơn', 'Sơn này không thuộc hệ sơn của hạng mục']) {
      rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } })
      await expect(saveIssue(input)).rejects.toThrow(message)
    }
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Xuất vượt tồn: còn 60 Lít' } })
    await expect(saveIssue({ ...input, id: 'i1', qty: 61 })).rejects.toThrow('Xuất vượt tồn: còn 60 Lít')
  })

  it('deleteIssue sends its id; English 42501 → NO_PERMISSION', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await deleteIssue('i1')
    expect(rpc).toHaveBeenCalledWith('gt_delete_issue', { p_id: 'i1' })
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_delete_issue' } })
    await expect(deleteIssue('i1')).rejects.toThrow(NO_PERMISSION)
  })
})
