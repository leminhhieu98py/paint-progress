import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GT_MSG } from '../../domain/goithau/messages'
import { builder } from '../../test/supabaseBuilder'
import { ISSUE_COLUMNS, NO_PERMISSION, RECEIPT_COLUMNS } from './shared'
import {
  deleteIssue, deleteReceipt, listIssues, listReceipts, listStock, loadStockSlice, saveIssue, saveIssueSlip, saveReceipt,
  saveReceiptSlip,
} from './stock'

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

describe('slip columns (contract-rel5 §3.3)', () => {
  it('reads slip_id on receipts, slip_id and slip_no on issues', async () => {
    expect(RECEIPT_COLUMNS).toContain('slip_id')
    expect(ISSUE_COLUMNS).toContain('slip_id, slip_no')
    const stamps = { created_at: 'c', created_by_name: null, updated_at: 'u', updated_by_name: null }
    const receipts = builder({ data: [{ id: 'r', package_id: 'p1', work_date: '2026-12-08', material_id: 'm', qty: '1', slip_no: 'PN', note: '', slip_id: 's1', ...stamps }] })
    const issues = builder({ data: [{
      id: 'x', package_id: 'p1', work_date: '2026-12-09', item_id: null, step_id: null, material_id: 'm', qty: '2', note: '', slip_id: 's2',
      slip_no: 'PX-1', ...stamps,
    }] })
    from.mockImplementation((t: string) => ({ gt_receipts: receipts, gt_issues: issues })[t])
    expect((await listReceipts('p1'))[0]).toMatchObject({ slipId: 's1', slipNo: 'PN' })
    expect((await listIssues('p1'))[0]).toMatchObject({ slipId: 's2', slipNo: 'PX-1' })
  })
})

describe('saveReceiptSlip (R8-VT-4)', () => {
  const input = {
    packageId: 'p1', workDate: '2026-12-08', slipNo: 'PN-002', note: 'Lô 2',
    lines: [{ materialId: 'm1', qty: 60 }, { materialId: 'm2', qty: 12.5 }],
  }

  it('sends the lines in screen order and reads the slip id and row ids', async () => {
    rpc.mockResolvedValue({ data: { slip_id: 's1', ids: ['r1', 'r2'] }, error: null })
    expect(await saveReceiptSlip(input)).toEqual({ slipId: 's1', ids: ['r1', 'r2'] })
    expect(rpc).toHaveBeenCalledWith('gt_save_receipt_slip', {
      p_package: 'p1', p_work_date: '2026-12-08', p_slip_no: 'PN-002', p_note: 'Lô 2',
      p_lines: [{ material_id: 'm1', qty: 60 }, { material_id: 'm2', qty: 12.5 }],
    })
  })

  it('passes every slip refusal through, line-prefixed ones included', async () => {
    expect(GT_MSG.slipLinesInvalid).toBe('Dữ liệu không hợp lệ (lines)')
    expect(GT_MSG.slipLinesRequired).toBe('Thêm ít nhất một dòng vật tư')
    expect(GT_MSG.slipLinesTooMany).toBe('Tối đa 100 dòng một phiếu')
    expect(GT_MSG.slipLine(2, GT_MSG.slipMaterialDuplicate('GTA220', 1))).toBe('Dòng 2: Vật tư «GTA220» bị trùng với dòng 1')
    for (const message of [
      GT_MSG.slipLinesInvalid, GT_MSG.slipLinesRequired, GT_MSG.slipLinesTooMany, GT_MSG.slipTooLong, GT_MSG.noteTooLong,
      GT_MSG.entryPackageDone, GT_MSG.packageNotFound, GT_MSG.slipLine(1, GT_MSG.materialRequired),
      GT_MSG.slipLine(1, GT_MSG.materialNotFound), GT_MSG.slipLine(3, GT_MSG.materialInactive('GTA220')),
      GT_MSG.slipLine(2, GT_MSG.slipMaterialDuplicate('GTA220', 1)), GT_MSG.slipLine(1, GT_MSG.qtyInvalid),
      GT_MSG.slipLine(1, GT_MSG.qtyDecimals), GT_MSG.slipLine(1, GT_MSG.qtyTooLarge),
    ]) {
      rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } })
      await expect(saveReceiptSlip(input)).rejects.toThrow(message)
    }
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: GT_MSG.stockCaller } })
    await expect(saveReceiptSlip(input)).rejects.toThrow(GT_MSG.stockCaller)
  })
})

describe('saveIssueSlip (R8-VT-4)', () => {
  const input = {
    packageId: 'p1', workDate: '2026-12-09', slipNo: 'PX-001', itemId: 'it-1', note: '',
    lines: [{ materialId: 'm1', stepId: 's1', qty: 28 }, { materialId: 'm14', stepId: null, qty: 3 }],
  }

  it('sends the item and the lines with their steps, and reads the slip id and row ids', async () => {
    rpc.mockResolvedValue({ data: { slip_id: 's9', ids: ['x1', 'x2'] }, error: null })
    expect(await saveIssueSlip(input)).toEqual({ slipId: 's9', ids: ['x1', 'x2'] })
    expect(rpc).toHaveBeenCalledWith('gt_save_issue_slip', {
      p_package: 'p1', p_work_date: '2026-12-09', p_slip_no: 'PX-001', p_item: 'it-1', p_note: '',
      p_lines: [{ material_id: 'm1', step_id: 's1', qty: 28 }, { material_id: 'm14', step_id: null, qty: 3 }],
    })
    await saveIssueSlip({ ...input, itemId: null, slipNo: null })
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_item: null, p_slip_no: null })
  })

  it('passes the issue rules, line-prefixed, and the stock block through', async () => {
    for (const message of [
      GT_MSG.leafOfPackage, GT_MSG.slipLine(1, GT_MSG.issueNeedsLeaf), GT_MSG.slipLine(1, GT_MSG.issuePaintNotInSystem),
      GT_MSG.slipLine(1, GT_MSG.issueStepRequired), GT_MSG.slipLine(1, GT_MSG.issueStepInvalid),
      GT_MSG.slipLine(2, GT_MSG.issueStepNotAllowed), GT_MSG.slipLine(2, GT_MSG.overIssue('3,5', 'Lít')),
    ]) {
      rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } })
      await expect(saveIssueSlip(input)).rejects.toThrow(message)
    }
    expect(GT_MSG.slipLine(2, GT_MSG.overIssue('3,5', 'Lít'))).toBe('Dòng 2: Xuất vượt tồn: còn 3,5 Lít')
  })
})
