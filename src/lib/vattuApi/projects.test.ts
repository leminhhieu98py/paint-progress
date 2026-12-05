import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_PERMISSION } from './shared'
import { createVtProject, importProjects, updateVtProject } from './projects'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { rpc } }))

beforeEach(() => rpc.mockReset())

describe('createVtProject', () => {
  it('calls vt_create_project with snake_case fields', async () => {
    rpc.mockResolvedValue({ data: 'p9', error: null })
    expect(await createVtProject({ name: 'Dự án X', code: 'X1', manager: 'An', startDate: '2026-12-01', endDate: null })).toBe('p9')
    expect(rpc).toHaveBeenCalledWith('vt_create_project', {
      p: { name: 'Dự án X', code: 'X1', manager: 'An', start_date: '2026-12-01', end_date: null },
    })
  })

  it('23505 → Mã dự án đã tồn tại; 42501 → NO_PERMISSION; P0001 passes through', async () => {
    const input = { name: 'x', code: 'X', manager: null, startDate: null, endDate: null }
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "projects_code_key"' } })
    await expect(createVtProject(input)).rejects.toThrow('Mã dự án đã tồn tại')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_create_project' } })
    await expect(createVtProject(input)).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Ngày kết thúc phải sau ngày bắt đầu' } })
    await expect(createVtProject(input)).rejects.toThrow('Ngày kết thúc phải sau ngày bắt đầu')
  })
})

describe('updateVtProject', () => {
  it('writes all four fields', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await updateVtProject('p1', { manager: null, startDate: '2026-01-01', endDate: '2026-12-31', active: false })
    expect(rpc).toHaveBeenCalledWith('vt_update_project', {
      p_project: 'p1', p: { manager: null, start_date: '2026-01-01', end_date: '2026-12-31', active: false },
    })
  })
})

describe('importProjects', () => {
  it('sends the rows and returns the log', async () => {
    rpc.mockResolvedValue({ data: { log_id: 'L1', added: 1, updated: 2, unchanged: 0 }, error: null })
    expect(await importProjects({
      rows: [{ row: 2, code: 'BB1', name: 'BB1', manager: 'An', startDate: null, endDate: '2027-01-01' }],
      fileName: 'DIM_DuAn.xlsx',
      summary: { notes: 1 },
    })).toEqual({ logId: 'L1', summary: { added: 1, updated: 2, unchanged: 0 } })
    expect(rpc).toHaveBeenCalledWith('vt_import_projects', {
      p_rows: [{ row: 2, code: 'BB1', name: 'BB1', manager: 'An', start_date: null, end_date: '2027-01-01' }],
      p_file_name: 'DIM_DuAn.xlsx',
      p_summary: { notes: 1 },
    })
  })
})
