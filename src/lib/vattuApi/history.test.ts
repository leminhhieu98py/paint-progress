import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_PERMISSION } from './shared'
import { importAssets, importIssueHistory, importRequestHistory } from './history'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { rpc } }))

beforeEach(() => rpc.mockReset())

describe('importRequestHistory', () => {
  it('sends the merged requests in snake_case', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L1', requests: 1, lines: 1, deliveries: 1, skipped_numbers: [], projects_created: 1 }, error: null })
    const r = await importRequestHistory({
      payload: {
        projects: [{ code: 'FEM1', projectId: null }, { code: 'BB', projectId: 'p1' }],
        closeLines: true,
        requests: [{
          number: '12-2024-YCDX', projectCode: 'FEM1', requestDate: '2024-09-28',
          lines: [{
            row: 4, materialId: 'm1', unit: 'Cái', qty: 3, needBy: null, ycxkNo: 'YC-1', note: null,
            deliveries: [{ row: 4, deliveredOn: '2024-10-01', qty: 3, warehouseId: null }],
          }],
        }],
      },
      fileName: 'FACT_Request.xlsx',
      summary: { warnings: 1 },
    })
    expect(r).toEqual({ logId: 'L1', summary: { requests: 1, lines: 1, deliveries: 1, skipped_numbers: [], projects_created: 1 } })
    expect(rpc).toHaveBeenCalledWith('vt_import_request_history', {
      p: {
        projects: [{ code: 'FEM1', project_id: null }, { code: 'BB', project_id: 'p1' }],
        close_lines: true,
        requests: [{
          number: '12-2024-YCDX', project_code: 'FEM1', request_date: '2024-09-28',
          lines: [{
            row: 4, material_id: 'm1', unit: 'Cái', qty: 3, need_by: null, ycxk_no: 'YC-1', note: null,
            deliveries: [{ row: 4, delivered_on: '2024-10-01', qty: 3, warehouse_id: null }],
          }],
        }],
      },
      p_file_name: 'FACT_Request.xlsx',
      p_summary: { warnings: 1 },
    })
  })
})

describe('importIssueHistory', () => {
  it('sends the grouped issues', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L2', issues: 1, lines: 2, skipped: 0, employees_created: ['An'], projects_created: 0 }, error: null })
    await importIssueHistory({
      payload: {
        projects: [],
        issues: [{
          projectCode: 'BB1', issuedOn: '2025-01-02', requesterName: 'An', issuerName: null, receiverName: 'MC01 - Bình',
          lines: [{ row: 2, materialId: 'm1', unit: 'Cái', qty: 1 }],
        }],
      },
      fileName: 'FACT_CapPhat.xlsx',
      summary: {},
    })
    expect(rpc).toHaveBeenCalledWith('vt_import_issue_history', {
      p: {
        projects: [],
        issues: [{
          project_code: 'BB1', issued_on: '2025-01-02', requester_name: 'An', issuer_name: null, receiver_name: 'MC01 - Bình',
          lines: [{ row: 2, material_id: 'm1', unit: 'Cái', qty: 1 }],
        }],
      },
      p_file_name: 'FACT_CapPhat.xlsx',
      p_summary: {},
    })
  })
})

describe('importAssets', () => {
  it('sends the asset rows', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L3', added: 1 }, error: null })
    expect(await importAssets({
      payload: {
        projects: [{ code: 'BAL2', projectId: null }],
        rows: [{
          row: 5, mgmtCode: 'MQ-01', materialId: null, name: 'Máy mài', fullName: null, model: null, maker: null, unit: 'Cái',
          team: null, dept: null, remark: null, projectCode: 'BAL2', kxWarehouseId: null, receivedOn: '2025-01-01',
          returnedOn: null, returnDueOn: '2027-03-31', holderCode: 'MC01', holderName: 'An', placeWarehouseId: null,
        }],
      },
      fileName: 'DIM_MMTB.xlsx',
      summary: {},
    })).toEqual({ logId: 'L3', summary: { added: 1 } })
    expect(rpc).toHaveBeenCalledWith('vt_import_assets', {
      p: {
        projects: [{ code: 'BAL2', project_id: null }],
        rows: [{
          row: 5, mgmt_code: 'MQ-01', material_id: null, name: 'Máy mài', full_name: null, model: null, maker: null, unit: 'Cái',
          team: null, dept: null, remark: null, project_code: 'BAL2', kx_warehouse_id: null, received_on: '2025-01-01',
          returned_on: null, return_due_on: '2027-03-31', holder_code: 'MC01', holder_name: 'An', place_warehouse_id: null,
        }],
      },
      p_file_name: 'DIM_MMTB.xlsx',
      p_summary: {},
    })
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_import_assets' } })
    await expect(importAssets({ payload: { projects: [], rows: [] }, fileName: 'f', summary: {} })).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Chỉ admin được tạo dự án cũ (FEM1)' } })
    await expect(importAssets({ payload: { projects: [], rows: [] }, fileName: 'f', summary: {} })).rejects.toThrow('Chỉ admin được tạo dự án cũ (FEM1)')
  })
})
