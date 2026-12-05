import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { NO_PERMISSION } from './shared'
import {
  importBudget, listBudgetHistory, listBudgetLines, listMonthlyFigures, listProjectFigures, updateBudgetLine,
} from './budget'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

const FIG = {
  project_id: 'p1', material_id: 'm1', budget: '41.25', requested: '10', delivered: 8, undelivered: '2.00', stored: 8,
  issued: '3.5', returned: 2, returned_good: 1, returned_repair: 1, returned_disposed: 0,
}

describe('listBudgetLines', () => {
  it('reads every line, removed ones included', async () => {
    const b = builder({
      data: [{
        id: 'b1', project_id: 'p1', material_id: 'm1', qty: '41.25', note: null, removed_at: '2026-12-01T00:00:00Z',
        created_at: 'c', created_by_name: null, updated_at: 'u', updated_by_name: 'Linh',
      }],
    })
    from.mockReturnValue(b)
    expect(await listBudgetLines()).toEqual([{
      id: 'b1', projectId: 'p1', materialId: 'm1', qty: 41.25, note: null, removedAt: '2026-12-01T00:00:00Z',
      createdAt: 'c', createdByName: null, updatedAt: 'u', updatedByName: 'Linh',
    }])
    expect(from).toHaveBeenCalledWith('vt_budget_lines')
    expect(b.is).not.toHaveBeenCalled()
    expect(b.order).toHaveBeenCalledWith('id', { ascending: true })
  })
})

describe('listBudgetHistory', () => {
  it('reads the history, oldest first', async () => {
    const b = builder({
      data: [{ id: 'h1', project_id: 'p1', material_id: 'm1', old_qty: null, new_qty: '5', source: 'import_plan', import_id: 'L1', created_at: 'c', created_by_name: 'Linh' }],
    })
    from.mockReturnValue(b)
    expect(await listBudgetHistory()).toEqual([{
      id: 'h1', projectId: 'p1', materialId: 'm1', oldQty: null, newQty: 5, source: 'import_plan', importId: 'L1', createdAt: 'c', createdByName: 'Linh',
    }])
    expect(from).toHaveBeenCalledWith('vt_budget_history')
    expect(b.order.mock.calls).toEqual([['created_at', { ascending: true }], ['id', { ascending: true }]])
    expect(b.eq).not.toHaveBeenCalled()
  })

  it('reads one line\'s history only, filtered on the server', async () => {
    const b = builder({ data: [] })
    from.mockReturnValue(b)
    await listBudgetHistory({ projectId: 'p1', materialId: 'm1' })
    expect(b.eq.mock.calls).toEqual([['project_id', 'p1'], ['material_id', 'm1']])
  })
})

describe('listMonthlyFigures', () => {
  const ROW = {
    month: '2026-11-01', project_id: 'p1', material_id: 'm1', requested: '10', delivered: 8, put_away: '7.5',
    issued: '3.5', returned: 2, returned_good: 1,
  }

  it('calls vt_monthly_figures in one total order, numbers as numbers', async () => {
    const b = builder({ data: [ROW] })
    rpc.mockReturnValue(b)
    expect(await listMonthlyFigures('2026-01-01', '2026-12-05')).toEqual([{
      month: '2026-11-01', projectId: 'p1', materialId: 'm1', requested: 10, delivered: 8, putAway: 7.5, issued: 3.5,
      returned: 2, returnedGood: 1,
    }])
    expect(rpc).toHaveBeenCalledWith('vt_monthly_figures', { p_from: '2026-01-01', p_to: '2026-12-05' })
    expect(b.order.mock.calls).toEqual([
      ['month', { ascending: true }], ['project_id', { ascending: true }], ['material_id', { ascending: true }],
    ])
  })

  it('takes open bounds as null and pages past 1000', async () => {
    const second = builder({ data: [ROW] })
    rpc.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => ROW) })).mockReturnValueOnce(second)
    expect(await listMonthlyFigures(null, null)).toHaveLength(PIPING_PAGE + 1)
    expect(rpc).toHaveBeenCalledWith('vt_monthly_figures', { p_from: null, p_to: null })
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('listProjectFigures', () => {
  it('calls vt_project_material_between ordered by project and material, numbers as numbers', async () => {
    const b = builder({ data: [FIG] })
    rpc.mockReturnValue(b)
    expect(await listProjectFigures({ from: '2026-01-01' })).toEqual([{
      projectId: 'p1', materialId: 'm1', budget: 41.25, requested: 10, delivered: 8, undelivered: 2, stored: 8, issued: 3.5,
      returned: 2, returnedGood: 1, returnedRepair: 1, returnedDisposed: 0,
    }])
    expect(rpc).toHaveBeenCalledWith('vt_project_material_between', { p_from: '2026-01-01', p_to: null })
    expect(b.order.mock.calls).toEqual([['project_id', { ascending: true }], ['material_id', { ascending: true }]])
  })

  it('keeps a missing budget null and takes no range as all time', async () => {
    rpc.mockReturnValue(builder({ data: [{ ...FIG, budget: null }] }))
    expect((await listProjectFigures())[0].budget).toBeNull()
    expect(rpc).toHaveBeenCalledWith('vt_project_material_between', { p_from: null, p_to: null })
  })

  it('readAll pages past 1000', async () => {
    const second = builder({ data: [FIG] })
    rpc.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => FIG) })).mockReturnValueOnce(second)
    expect(await listProjectFigures()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('importBudget / updateBudgetLine', () => {
  it('sends the rows and mode', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L1', added: 1, changed: 0, unchanged: 0, removed: 2 }, error: null })
    expect(await importBudget({
      rows: [{ row: 3, projectId: 'p1', materialId: 'm1', unit: 'Lít', qty: 41.25, note: null }],
      mode: 'replace', fileName: 'FACT_Budget.xlsx', summary: {},
    })).toEqual({ logId: 'L1', summary: { added: 1, changed: 0, unchanged: 0, removed: 2 } })
    expect(rpc).toHaveBeenCalledWith('vt_import_budget', {
      p_rows: [{ row: 3, project_id: 'p1', material_id: 'm1', unit: 'Lít', qty: 41.25, note: null }],
      p_mode: 'replace', p_file_name: 'FACT_Budget.xlsx', p_summary: {},
    })
  })

  it('edits or removes a line', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await updateBudgetLine({ projectId: 'p1', materialId: 'm1', qty: null, note: 'bỏ' })
    expect(rpc).toHaveBeenCalledWith('vt_update_budget_line', { p_project: 'p1', p_material: 'm1', p_qty: null, p_note: 'bỏ' })
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_update_budget_line' } })
    await expect(updateBudgetLine({ projectId: 'p1', materialId: 'm1', qty: 1, note: null })).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Dòng 4: đơn vị Kg khác danh mục (Lít)' } })
    await expect(importBudget({ rows: [], mode: 'update', fileName: 'f', summary: {} })).rejects.toThrow('Dòng 4: đơn vị Kg khác danh mục (Lít)')
  })
})
