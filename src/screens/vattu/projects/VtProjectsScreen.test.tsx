import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { material, project, SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type { Material, ProjectFigures, VtProject } from '../../../domain/vattu/types'
import { COPYRIGHT } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { VtProjectsScreen } from './VtProjectsScreen'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))

const masters = vi.hoisted(() => ({ projects: [] as VtProject[], materials: [] as Material[], reload: vi.fn() }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({
    data: {
      settings: SETTINGS, materials: masters.materials, projects: masters.projects, warehouses: [], locations: [],
      usageLocations: [], people: [],
    },
    loading: false,
    error: null,
    reload: masters.reload,
  }),
}))

const api = vi.hoisted(() => ({
  listProjectFigures: vi.fn(),
  listRequests: vi.fn(),
  listRequestLines: vi.fn(),
  listLineProgress: vi.fn(),
  createVtProject: vi.fn(),
  updateVtProject: vi.fn(),
  importProjects: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => api)
const buildXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', () => ({
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
  vtDayCell: (d: string | null) => d,
  vtExportFileName: (s: string) => `${s}.xlsx`,
}))
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => download(...a) }))

const fig = (projectId: string, materialId: string, over: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
  returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...over,
})

const PROJECTS = [
  project('FM1', {
    name: 'Formosa 1', manager: 'Nguyễn Văn A/Trần B', startDate: '2026-11-01', endDate: '2027-01-31', phase: 'ongoing',
  }),
  project('BB1', { name: 'Bạch Hổ', manager: 'Lê C', startDate: '2027-01-10', endDate: null, phase: 'upcoming' }),
  project('OLD', { name: 'Dự án cũ', active: false }),
]

const bodyRows = () => [...document.querySelectorAll('.ant-table-tbody tr.ant-table-row')] as HTMLElement[]
const codes = () => bodyRows().map((r) => /\(([^)]+)\)$/.exec(r.querySelectorAll('td')[0]?.textContent ?? '')?.[1])
const dialog = () => screen.getByRole('dialog')

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  masters.projects = PROJECTS
  masters.materials = [material('VT001', 'Cái', 'VTTH', { unitPrice: 1000 }), material('VT002', 'Đôi', 'BHLD')]
  masters.reload.mockReset().mockResolvedValue(undefined)
  for (const f of Object.values(api)) f.mockReset()
  api.listProjectFigures.mockResolvedValue([
    fig('p:FM1', 'm:VT001', { budget: 10, requested: 8, delivered: 4, issued: 5 }),
    fig('p:FM1', 'm:VT002', { budget: 3, issued: 1 }),
  ])
  api.listRequests.mockResolvedValue([{ id: 'r1', projectId: 'p:FM1' }])
  api.listRequestLines.mockResolvedValue([
    { id: 'l1', requestId: 'r1', materialId: 'm:VT001', qty: 5, needBy: '2026-01-01', closed: false, cancelled: false },
  ])
  api.listLineProgress.mockResolvedValue([])
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => restore())

describe('VtProjectsScreen (VT-PRJ)', () => {
  it('lists the active projects by code with phase, status, values, % used and late lines, and the copyright', async () => {
    renderApp(<MemoryRouter><VtProjectsScreen /></MemoryRouter>)
    await waitFor(() => expect(codes()).toEqual(['BB1', 'FM1']))
    const fm = bodyRows()[1]
    expect(within(fm).getByText('Nguyễn Văn A/Trần B')).toBeInTheDocument()
    // The name opens the project's trace (final review I-3).
    expect(within(fm).getByRole('link', { name: /\(FM1\)$/ })).toHaveAttribute('href', '/vat-tu/truy-xuat?project=FM1')
    expect(within(fm).getByText('01/11/2026')).toBeInTheDocument()
    expect(within(fm).getByText('Đang thi công')).toBeInTheDocument()
    expect(within(fm).getByText('Đang hoạt động')).toBeInTheDocument()
    await waitFor(() => expect(within(fm).getByText('10.000')).toBeInTheDocument())
    expect(within(fm).getByText('8.000')).toBeInTheDocument()
    expect(within(fm).getByText('50,0%')).toBeInTheDocument()
    expect(within(fm).getAllByRole('cell')[11]).toHaveTextContent('1')
    // BB1 has no budget value: "-" for the budget and the %.
    expect(within(bodyRows()[0]).getAllByRole('cell')[6]).toHaveTextContent('-')
    expect(within(bodyRows()[0]).getByText('Sắp thi công')).toBeInTheDocument()
    expect(screen.getByText('mã chưa có đơn giá')).toBeInTheDocument()
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('gives read-only roles no write control (AC-2)', async () => {
    for (const r of ['gs', 'viewer', 'storekeeper'] as Role[]) {
      role.value = r
      const { unmount } = renderApp(<MemoryRouter><VtProjectsScreen /></MemoryRouter>)
      await waitFor(() => expect(codes()).toHaveLength(2))
      expect(screen.queryByRole('button', { name: 'Thêm dự án' })).toBeNull()
      expect(screen.queryByRole('button', { name: /Nhập Dự án/ })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Tải file mẫu' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Sửa dự án' })).toBeNull()
      expect(screen.queryByRole('columnheader', { name: 'Thao tác' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
      unmount()
    }
  })

  it('filters by status, phase, Giám sát trưởng and code or name, as they change', async () => {
    renderApp(<MemoryRouter><VtProjectsScreen /></MemoryRouter>)
    await waitFor(() => expect(codes()).toEqual(['BB1', 'FM1']))
    await chooseOption('Trạng thái', 'Tất cả trạng thái')
    expect(codes()).toEqual(['BB1', 'FM1', 'OLD'])
    expect(within(bodyRows()[2]).getByText('Ngưng')).toBeInTheDocument()
    await chooseOption('Giám sát trưởng', 'Trần B')
    expect(codes()).toEqual(['FM1'])
    await chooseOption('Giám sát trưởng', 'Tất cả giám sát trưởng')
    await chooseOption('Giai đoạn', 'Sắp thi công')
    expect(codes()).toEqual(['BB1'])
    await chooseOption('Giai đoạn', 'Tất cả giai đoạn')
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã hoặc tên dự án' }), 'formosa')
    await waitFor(() => expect(codes()).toEqual(['FM1']))
  })

  it('lets the admin add a project: required name and code, unique code, then the wrapper and a reload', async () => {
    api.createVtProject.mockResolvedValue('p:new')
    renderApp(<MemoryRouter><VtProjectsScreen /></MemoryRouter>)
    await waitFor(() => expect(codes()).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm dự án' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Thêm dự án' }))
    expect(within(dialog()).getByText('Cần nhập tên dự án')).toBeInTheDocument()
    expect(within(dialog()).getByText('Cần nhập mã dự án')).toBeInTheDocument()
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Mã dự án' }), ' fm1 ')
    expect(within(dialog()).getByText('Mã dự án đã tồn tại')).toBeInTheDocument()
    await userEvent.clear(within(dialog()).getByRole('textbox', { name: 'Mã dự án' }))
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Mã dự án' }), ' BAL2 ')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Tên dự án' }), 'Balder 2')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Giám sát trưởng' }), 'Lê C')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Thêm dự án' }))
    await waitFor(() => expect(api.createVtProject).toHaveBeenCalledWith({
      name: 'Balder 2', code: 'BAL2', manager: 'Lê C', startDate: null, endDate: null,
    }))
    expect(await screen.findByText('Đã tạo dự án BAL2')).toBeInTheDocument()
    expect(masters.reload).toHaveBeenCalled()
    await waitFor(() => expect(api.listProjectFigures).toHaveBeenCalledTimes(2))
  })

  it('lets the admin edit Giám sát trưởng and status, keeping name, code and dates', async () => {
    api.updateVtProject.mockResolvedValue(undefined)
    renderApp(<MemoryRouter><VtProjectsScreen /></MemoryRouter>)
    await waitFor(() => expect(codes()).toEqual(['BB1', 'FM1']))
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Sửa dự án' }))
    expect(within(dialog()).getByText('Sửa dự án Formosa 1 (FM1)')).toBeInTheDocument()
    expect(within(dialog()).queryByRole('textbox', { name: 'Mã dự án' })).toBeNull()
    const gst = within(dialog()).getByRole('textbox', { name: 'Giám sát trưởng' })
    await userEvent.clear(gst)
    await userEvent.type(gst, 'Trần B')
    await chooseOption('Trạng thái', 'Ngưng', dialog())
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.updateVtProject).toHaveBeenCalledWith('p:FM1', {
      manager: 'Trần B', startDate: '2026-11-01', endDate: '2027-01-31', active: false,
    }))
    expect(await screen.findByText('Đã lưu dự án FM1')).toBeInTheDocument()
  })

  it('shows the server message as it is and keeps the dialog open', async () => {
    api.updateVtProject.mockRejectedValue(new Error('Chỉ admin được thực hiện thao tác này'))
    renderApp(<MemoryRouter><VtProjectsScreen /></MemoryRouter>)
    await waitFor(() => expect(codes()).toHaveLength(2))
    await userEvent.click(within(bodyRows()[0]).getByRole('button', { name: 'Sửa dự án' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText('Chỉ admin được thực hiện thao tác này')).toBeInTheDocument()
  })

  it('exports the rows the filters show', async () => {
    renderApp(<MemoryRouter><VtProjectsScreen /></MemoryRouter>)
    await waitFor(() => expect(codes()).toEqual(['BB1', 'FM1']))
    await chooseOption('Giai đoạn', 'Đang thi công')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'DuAn.xlsx'))
    const arg = buildXlsx.mock.calls[0][0] as { rows: Array<{ project: VtProject }>; columns: Array<{ header: string }> }
    expect(arg.rows.map((r) => r.project.code)).toEqual(['FM1'])
    expect(arg.columns.map((c) => c.header)).toContain('Giai đoạn')
  })
})
