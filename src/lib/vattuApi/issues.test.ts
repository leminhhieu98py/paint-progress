import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { NO_PERMISSION } from './shared'
import { cancelIssue, createIssue, editIssue, listIssueLines, listIssues, type IssueInput } from './issues'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

const STAMPS = { created_at: 'c', created_by_name: 'Linh', updated_at: 'u', updated_by_name: null }
const MAPPED_STAMPS = { createdAt: 'c', createdByName: 'Linh', updatedAt: 'u', updatedByName: null }

const ISSUE = {
  id: 'i1', project_id: 'p1', issued_on: '2026-12-05',
  requester_employee_id: 'e1', requester_profile_id: null, requester_name: 'MC01 - An',
  issuer_employee_id: null, issuer_profile_id: 'u1', issuer_name: 'Linh',
  receiver_employee_id: null, receiver_profile_id: null, receiver_name: null,
  usage_location_id: 'ul1', usage_location_name: 'Xưởng 1', note: null, historical: false, cancelled: true,
  cancel_reason: 'Nhập nhầm', edited_at: null, edited_by_name: null, ...STAMPS,
}

describe('listIssues', () => {
  it('maps the three people (CR-4)', async () => {
    const b = builder({ data: [ISSUE] })
    from.mockReturnValue(b)
    expect(await listIssues()).toEqual([{
      id: 'i1', projectId: 'p1', issuedOn: '2026-12-05',
      requester: { employeeId: 'e1', profileId: null, name: 'MC01 - An' },
      issuer: { employeeId: null, profileId: 'u1', name: 'Linh' },
      receiver: null,
      usageLocationId: 'ul1', usageLocationName: 'Xưởng 1', note: null, historical: false, cancelled: true,
      cancelReason: 'Nhập nhầm', editedAt: null, editedByName: null, ...MAPPED_STAMPS,
    }])
    expect(from).toHaveBeenCalledWith('vt_issues')
    expect(String(b.select.mock.calls[0][0])).toContain('receiver_profile_id')
    expect(b.order).toHaveBeenCalledWith('id', { ascending: true })
  })

  it('readAll pages past 1000', async () => {
    const second = builder({ data: [ISSUE] })
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => ISSUE) })).mockReturnValueOnce(second)
    expect(await listIssues()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('listIssueLines', () => {
  it('maps a line, historical nulls kept', async () => {
    from.mockReturnValue(builder({
      data: [{
        id: 'x1', issue_id: 'i1', seq: 1, material_id: 'm1', qty: '2.5', warehouse_id: null, location_id: null,
        batch_id: null, asset_id: null, stock_before: null, stock_after: '7', expired_confirmed: false,
        outside_budget: true, historical: true, cancelled: false, replaced_by: null, ...STAMPS,
      }],
    }))
    expect(await listIssueLines()).toEqual([{
      id: 'x1', issueId: 'i1', seq: 1, materialId: 'm1', qty: 2.5, warehouseId: null, locationId: null, batchId: null,
      assetId: null, stockBefore: null, stockAfter: 7, expiredConfirmed: false, outsideBudget: true, historical: true,
      cancelled: false, replacedBy: null, ...MAPPED_STAMPS,
    }])
    expect(from).toHaveBeenCalledWith('vt_issue_lines')
  })
})

const INPUT: IssueInput = {
  projectId: 'p1', issuedOn: '2026-12-05',
  requester: null,
  issuer: { employeeId: null, profileId: 'u1', name: 'Linh' },
  receiver: { employeeId: 'e2', profileId: null, name: 'Bình' },
  usageLocationId: null, note: 'gấp', returnDueOn: '2026-12-31',
  lines: [
    { materialId: 'm1', qty: 2, warehouseId: 'w1', locationId: null, batchId: 'b1', assetId: null, expiredConfirmed: true, returnDueOn: null },
    { materialId: null, qty: 1, warehouseId: null, locationId: null, batchId: null, assetId: 'a1', expiredConfirmed: false, returnDueOn: '2027-01-15' },
  ],
}
const PAYLOAD = {
  project_id: 'p1', issued_on: '2026-12-05',
  requester: null,
  issuer: { employee_id: null, profile_id: 'u1' },
  receiver: { employee_id: 'e2', profile_id: null },
  usage_location_id: null, note: 'gấp', return_due_on: '2026-12-31',
  lines: [
    { material_id: 'm1', qty: 2, warehouse_id: 'w1', location_id: null, batch_id: 'b1', asset_id: null, expired_confirmed: true, return_due_on: null },
    { material_id: null, qty: 1, warehouse_id: null, location_id: null, batch_id: null, asset_id: 'a1', expired_confirmed: false, return_due_on: '2027-01-15' },
  ],
}
const RESULT = {
  issue_id: 'i1',
  lines: [{ line_id: 'x1', seq: 1, stock_before: '10', stock_after: 8, outside_budget: false }],
}
const MAPPED_RESULT = { issueId: 'i1', lines: [{ lineId: 'x1', seq: 1, stockBefore: 10, stockAfter: 8, outsideBudget: false }] }

describe('issue writes', () => {
  it('createIssue sends IssuePayload with the people as ids only and the Hạn trả (R-MMTBDUE)', async () => {
    rpc.mockResolvedValue({ data: RESULT, error: null })
    expect(await createIssue(INPUT)).toEqual(MAPPED_RESULT)
    expect(rpc).toHaveBeenCalledWith('vt_create_issue', { p: PAYLOAD })
  })

  it('editIssue sends the issue id and the same payload', async () => {
    rpc.mockResolvedValue({ data: RESULT, error: null })
    expect(await editIssue('i1', INPUT)).toEqual(MAPPED_RESULT)
    expect(rpc).toHaveBeenCalledWith('vt_edit_issue', { p_issue: 'i1', p: PAYLOAD })
  })

  it('cancelIssue sends the reason', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await cancelIssue('i1', 'Nhập nhầm')
    expect(rpc).toHaveBeenCalledWith('vt_cancel_issue', { p_issue: 'i1', p_reason: 'Nhập nhầm' })
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_create_issue' } })
    await expect(createIssue(INPUT)).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Dòng 1: Không đủ tồn: còn 1,5' } })
    await expect(createIssue(INPUT)).rejects.toThrow('Dòng 1: Không đủ tồn: còn 1,5')
  })
})
