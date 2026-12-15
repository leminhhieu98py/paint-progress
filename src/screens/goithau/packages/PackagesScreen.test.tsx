import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPackage } from '../../../domain/goithau/types'
import { consequenceItems } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { PackagesScreen } from './PackagesScreen'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  listPackages: vi.fn(),
  loadProgressInputs: vi.fn(),
  deletePackage: vi.fn(),
  savePackage: vi.fn(),
  listContractors: vi.fn(),
  saveContractor: vi.fn(),
  listProjectNames: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/packages', () => ({
  listPackages: () => api.listPackages(),
  loadProgressInputs: (ids: string[]) => api.loadProgressInputs(ids),
  deletePackage: (id: string) => api.deletePackage(id),
  savePackage: (input: unknown) => api.savePackage(input),
}))
vi.mock('../../../lib/goithauApi/contractors', () => ({
  listContractors: () => api.listContractors(),
  saveContractor: (input: unknown) => api.saveContractor(input),
}))
vi.mock('../../../lib/projectsApi', () => ({
  listProjectNames: (options: unknown) => api.listProjectNames(options),
}))

function pkg(over: Partial<GtPackage>): GtPackage {
  return {
    id: 'pk-x', code: 'X', name: 'Gói X', projectId: 'pr-1', projectCode: 'BB1', projectName: 'BlockB1',
    contractorId: 'ct-1', contractorName: 'Hưng Phát', startDate: '2026-12-01', endDate: '2027-01-31',
    status: 'active', editWindowDays: 3, createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
    hoursPerShift: 8, warnPct: 5, thinnerNormPct: 10,
    ...over,
  }
}

// DAILY_RP's rows belong to package 'pk-rp': its progress is 53,04% (AC-3).
const RP = pkg({ id: DAILY_RP.pkg.id, code: 'RP', name: 'DailyRP' })
const TPP = pkg({ id: 'pk-tpp', code: 'TPP', name: 'Sơn TPP', projectId: 'pr-2', projectCode: 'DH', projectName: 'Đại Hùng',
  contractorId: 'ct-2', contractorName: 'Minh An', status: 'done', startDate: '2026-10-01', endDate: '2026-11-30' })

function PathEcho() {
  return <div data-testid="path">{useLocation().pathname}</div>
}

function renderScreen() {
  return renderApp(
    <MemoryRouter initialEntries={['/goi-thau']}>
      <Routes>
        <Route path="/goi-thau" element={<PackagesScreen />} />
        <Route path="/goi-thau/:packageId" element={<PathEcho />} />
      </Routes>
    </MemoryRouter>,
  )
}

const table = () => document.querySelector('.ant-table') as HTMLElement
const rowCodes = () => [...table().querySelectorAll('tbody tr.ant-table-row')].map((r) => r.querySelector('td')?.textContent)

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  for (const fn of Object.values(api)) fn.mockReset()
  api.listPackages.mockResolvedValue([RP, TPP])
  api.loadProgressInputs.mockResolvedValue({
    items: DAILY_RP.items, steps: DAILY_RP.steps, zones: DAILY_RP.zones, states: DAILY_RP.states, pcts: DAILY_RP.pcts,
  })
  api.listContractors.mockResolvedValue([])
  api.listProjectNames.mockResolvedValue([])
})
afterEach(() => restore())

describe('PackagesScreen: the list (GT-PKG-1)', () => {
  it('shows the spinner alone while the list is read, never the no-match text under it', async () => {
    api.listPackages.mockReturnValue(new Promise(() => {}))
    renderScreen()
    await waitFor(() => expect(document.querySelector('.ant-spin-spinning')).not.toBeNull())
    expect(screen.queryByText('Không có gói thầu phù hợp bộ lọc')).toBeNull()
  })

  it('lists every package with its project, contractor, dates, status and progress in %', async () => {
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Gói thầu' })).toBeInTheDocument()
    await waitFor(() => expect(rowCodes()).toEqual(['RP', 'TPP']))
    const headers = [...table().querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).toEqual(['Mã gói', 'Tên gói', 'Dự án', 'Nhà thầu', 'Bắt đầu', 'Kết thúc', 'Trạng thái', 'Tiến độ', 'Thao tác'])
    const rp = within(table()).getByText('DailyRP').closest('tr') as HTMLElement
    expect(within(rp).getByText('BlockB1 (BB1)')).toBeInTheDocument()
    expect(within(rp).getByText('Hưng Phát')).toBeInTheDocument()
    expect(within(rp).getByText('01/12/2026')).toBeInTheDocument()
    expect(within(rp).getByText('Đang thi công')).toBeInTheDocument()
    expect(await within(rp).findByText('53,04%')).toBeInTheDocument()
    expect(api.loadProgressInputs).toHaveBeenCalledWith([RP.id, 'pk-tpp'])
    // A package without items has no progress yet.
    const tpp = within(table()).getByText('Sơn TPP').closest('tr') as HTMLElement
    expect(within(tpp).getByText('Hoàn thành')).toBeInTheDocument()
    expect(tpp.querySelectorAll('td')[7]).toHaveTextContent(/^-$/)
  })

  it('shows "-" for progress when it could not be read', async () => {
    api.loadProgressInputs.mockRejectedValue(new Error('lỗi'))
    renderScreen()
    await waitFor(() => expect(rowCodes()).toEqual(['RP', 'TPP']))
    const rp = within(table()).getByText('DailyRP').closest('tr') as HTMLElement
    await waitFor(() => expect(api.loadProgressInputs).toHaveBeenCalled())
    expect(rp.querySelectorAll('td')[7]).toHaveTextContent(/^-$/)
  })

  it('counts the packages beside the title', async () => {
    renderScreen()
    await waitFor(() => expect(rowCodes()).toHaveLength(2))
    expect(screen.getByText('gói')).toBeInTheDocument()
  })

  it('opens a package on a click of its row', async () => {
    renderScreen()
    await userEvent.click(await within(table()).findByText('Sơn TPP'))
    expect(screen.getByTestId('path')).toHaveTextContent('/goi-thau/pk-tpp')
  })
})

describe('PackagesScreen: filters apply on change (FLT-02)', () => {
  it('narrows by Trạng thái, Dự án and Nhà thầu from the loaded rows', async () => {
    renderScreen()
    await waitFor(() => expect(rowCodes()).toEqual(['RP', 'TPP']))
    await chooseOption('Trạng thái', 'Hoàn thành')
    expect(rowCodes()).toEqual(['TPP'])
    await chooseOption('Trạng thái', 'Tất cả trạng thái')
    await chooseOption('Dự án', 'BlockB1 (BB1)')
    expect(rowCodes()).toEqual(['RP'])
    await chooseOption('Dự án', 'Tất cả dự án')
    await chooseOption('Nhà thầu', 'Minh An')
    expect(rowCodes()).toEqual(['TPP'])
  })

  it('searches code and name as you type', async () => {
    renderScreen()
    await waitFor(() => expect(rowCodes()).toEqual(['RP', 'TPP']))
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã, tên gói' }), 'sơn')
    await waitFor(() => expect(rowCodes()).toEqual(['TPP']))
  })

  it('says when nothing matches', async () => {
    renderScreen()
    await waitFor(() => expect(rowCodes()).toHaveLength(2))
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã, tên gói' }), 'zzz')
    expect(await screen.findByText('Không có gói thầu phù hợp bộ lọc')).toBeInTheDocument()
  })
})

describe('PackagesScreen: a contractor (GT-NAV-3)', () => {
  beforeEach(() => {
    role.value = 'contractor'
  })

  it('lands on its only package', async () => {
    api.listPackages.mockResolvedValue([TPP])
    renderScreen()
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/goi-thau/pk-tpp'))
  })

  it('says it has none when no package is given to it', async () => {
    api.listPackages.mockResolvedValue([])
    renderScreen()
    expect(await screen.findByText('Chưa được giao gói thầu nào')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Thêm gói thầu' })).toBeNull()
  })

  it('sees the list with several', async () => {
    renderScreen()
    await waitFor(() => expect(rowCodes()).toEqual(['RP', 'TPP']))
  })
})

describe('PackagesScreen: read-only roles render no write control (AC-2)', () => {
  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as const)('a %s gets no Thêm, no row actions', async (r) => {
    role.value = r
    renderScreen()
    await waitFor(() => expect(rowCodes()).toEqual(['RP', 'TPP']))
    expect(screen.queryByRole('button', { name: 'Thêm gói thầu' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sửa gói thầu' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xoá gói thầu' })).toBeNull()
    expect([...table().querySelectorAll('thead th')].map((th) => th.textContent)).not.toContain('Thao tác')
    expect(api.listContractors).not.toHaveBeenCalled()
  })

  it('says there is none yet, to a reader', async () => {
    role.value = 'viewer'
    api.listPackages.mockResolvedValue([])
    renderScreen()
    expect(await screen.findByText('Chưa có gói thầu nào')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Thêm gói thầu' })).toBeNull()
  })
})

describe('PackagesScreen: the admin (GT-PKG-2)', () => {
  it('offers Thêm gói thầu on an empty list, and it opens the dialog', async () => {
    api.listPackages.mockResolvedValue([])
    renderScreen()
    expect(await screen.findByText('Chưa có gói thầu nào')).toBeInTheDocument()
    const buttons = screen.getAllByRole('button', { name: 'Thêm gói thầu' })
    expect(buttons).toHaveLength(2)
    await userEvent.click(buttons[1])
    expect(await screen.findByRole('dialog', { name: 'Thêm gói thầu' })).toBeInTheDocument()
    await waitFor(() => expect(api.listProjectNames).toHaveBeenCalledWith({ activeOnly: true, includeId: undefined }))
  })

  it('edits a package without opening it', async () => {
    renderScreen()
    await waitFor(() => expect(rowCodes()).toHaveLength(2))
    const tpp = within(table()).getByText('Sơn TPP').closest('tr') as HTMLElement
    await userEvent.click(within(tpp).getByRole('button', { name: 'Sửa gói thầu' }))
    expect(await screen.findByRole('dialog', { name: 'Sửa gói thầu' })).toBeInTheDocument()
    expect(screen.queryByTestId('path')).toBeNull()
    await waitFor(() => expect(api.listProjectNames).toHaveBeenCalledWith({ activeOnly: true, includeId: 'pr-2' }))
  })

  it('deletes after a confirm that names what goes with it', async () => {
    api.deletePackage.mockResolvedValue({ filesRemoved: 1, filesTotal: 1 })
    renderScreen()
    await waitFor(() => expect(rowCodes()).toHaveLength(2))
    const tpp = within(table()).getByText('Sơn TPP').closest('tr') as HTMLElement
    await userEvent.click(within(tpp).getByRole('button', { name: 'Xoá gói thầu' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Xoá gói thầu TPP?')).toBeInTheDocument()
    expect(consequenceItems(dialog)).toEqual([
      'Xoá mọi hạng mục, bước, bản vẽ và zone của gói',
      'Xoá cả kế hoạch, nhân lực và vật tư của gói',
      'Không hoàn tác được',
    ])
    expect(screen.queryByTestId('path')).toBeNull()
    api.listPackages.mockResolvedValue([RP])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá gói thầu' }))
    expect(api.deletePackage).toHaveBeenCalledWith('pk-tpp')
    await waitFor(() => expect(rowCodes()).toEqual(['RP']))
    expect(await screen.findByText('Đã xoá gói thầu TPP')).toBeInTheDocument()
  })

  it('warns when some drawing files could not be removed, and still reloads', async () => {
    api.deletePackage.mockResolvedValue({ filesRemoved: 1, filesTotal: 3 })
    renderScreen()
    await waitFor(() => expect(rowCodes()).toHaveLength(2))
    const tpp = within(table()).getByText('Sơn TPP').closest('tr') as HTMLElement
    await userEvent.click(within(tpp).getByRole('button', { name: 'Xoá gói thầu' }))
    api.listPackages.mockResolvedValue([RP])
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xoá gói thầu' }))
    expect(await screen.findByText('Đã xoá gói thầu TPP nhưng còn 2 tệp bản vẽ chưa xoá được')).toBeInTheDocument()
    await waitFor(() => expect(rowCodes()).toEqual(['RP']))
  })

  it('says the server\'s refusal as it is', async () => {
    api.deletePackage.mockRejectedValue(new Error(GT_MSG.packageHasProgress))
    renderScreen()
    await waitFor(() => expect(rowCodes()).toHaveLength(2))
    const rp = within(table()).getByText('DailyRP').closest('tr') as HTMLElement
    await userEvent.click(within(rp).getByRole('button', { name: 'Xoá gói thầu' }))
    const dialog = await screen.findByRole('dialog')
    await act(async () => {
      await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá gói thầu' }))
    })
    expect(await screen.findByText(GT_MSG.packageHasProgress)).toBeInTheDocument()
    expect(rowCodes()).toEqual(['RP', 'TPP'])
  })
})
