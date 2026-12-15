import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtContractor, GtContractorAccount, GtPackage } from '../../../domain/goithau/types'
import { consequenceItems } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { ContractorsScreen } from './ContractorsScreen'

vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: 'admin', active: true } }),
}))
const api = vi.hoisted(() => ({
  listContractors: vi.fn(),
  saveContractor: vi.fn(),
  deleteContractor: vi.fn(),
  listContractorAccounts: vi.fn(),
  linkAccount: vi.fn(),
  unlinkAccount: vi.fn(),
  setAccountPackages: vi.fn(),
  createContractorAccount: vi.fn(),
  listPackages: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/contractors', () => ({
  listContractors: () => api.listContractors(),
  saveContractor: (input: unknown) => api.saveContractor(input),
  deleteContractor: (id: string) => api.deleteContractor(id),
  listContractorAccounts: () => api.listContractorAccounts(),
  linkAccount: (user: string, contractor: string) => api.linkAccount(user, contractor),
  unlinkAccount: (user: string) => api.unlinkAccount(user),
  setAccountPackages: (user: string, ids: string[]) => api.setAccountPackages(user, ids),
  createContractorAccount: (input: unknown) => api.createContractorAccount(input),
}))
vi.mock('../../../lib/goithauApi/packages', () => ({ listPackages: () => api.listPackages() }))

const stamps = { createdAt: '', createdByName: null, updatedAt: '', updatedByName: null }
const HP: GtContractor = { id: 'ct-1', name: 'Hưng Phát', note: 'Sơn công nghiệp', active: true, ...stamps }
const MA: GtContractor = { id: 'ct-2', name: 'Minh An', note: null, active: false, ...stamps }

const pkg = (id: string, code: string, contractorId: string): GtPackage => ({
  id, code, name: `Gói ${code}`, projectId: 'pr-1', projectCode: 'BB1', projectName: 'BlockB1', contractorId,
  contractorName: '', startDate: '2026-12-01', endDate: '2027-01-31', status: 'active', editWindowDays: 3, ...stamps,
  hoursPerShift: 8, warnPct: 5, thinnerNormPct: 10,
})
const PACKAGES = [pkg('pk-1', 'RP', 'ct-1'), pkg('pk-2', 'TPP', 'ct-1'), pkg('pk-3', 'DH', 'ct-2')]

const LINKED: GtContractorAccount = {
  userId: 'us-1', username: 'nt.hung', fullName: 'Trần Hùng', active: true, hidden: false, contractorId: 'ct-1',
  packageIds: ['pk-1', 'pk-2'],
}
const LOOSE: GtContractorAccount = {
  userId: 'us-2', username: 'nt.tam', fullName: 'Lê Tâm', active: false, hidden: false, contractorId: null, packageIds: [],
}

function renderScreen() {
  return renderApp(<MemoryRouter><ContractorsScreen /></MemoryRouter>)
}

const tables = () => [...document.querySelectorAll<HTMLElement>('.ant-table')]
const headers = (t: HTMLElement) => [...t.querySelectorAll('thead th')].map((th) => th.textContent)
const contractorRow = (name: string) => within(tables()[0]).getByText(name).closest('tr') as HTMLElement
const rowOf = (text: string) => screen.getByText(text).closest('tr') as HTMLElement
const dialogTitled = (title: string) =>
  screen.getByText(title, { selector: '.ant-modal-title' }).closest('[role="dialog"]') as HTMLElement

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  for (const fn of Object.values(api)) fn.mockReset()
  api.listContractors.mockResolvedValue([HP, MA])
  api.listContractorAccounts.mockResolvedValue([LINKED, LOOSE])
  api.listPackages.mockResolvedValue(PACKAGES)
})
afterEach(() => restore())

describe('ContractorsScreen: the lists (GT-ROLE-2/7)', () => {
  it('lists the contractors with their package and account counts, and their accounts', async () => {
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Nhà thầu & tài khoản' })).toBeInTheDocument()
    await screen.findByText('Sơn công nghiệp')
    const [contractors, accounts] = tables()
    expect(headers(contractors)).toEqual(['Tên nhà thầu', 'Ghi chú', 'Số gói', 'Số tài khoản', 'Trạng thái', 'Thao tác'])
    const hp = within(contractors).getByText('Hưng Phát').closest('tr') as HTMLElement
    expect([...hp.querySelectorAll('td')].map((td) => td.textContent).slice(0, 5))
      .toEqual(['Hưng Phát', 'Sơn công nghiệp', '2', '1', 'Đang hợp tác'])
    const ma = within(contractors).getByText('Minh An').closest('tr') as HTMLElement
    expect([...ma.querySelectorAll('td')].map((td) => td.textContent).slice(0, 5))
      .toEqual(['Minh An', '-', '1', '0', 'Ngưng hợp tác'])

    expect(headers(accounts)).toEqual(['Họ tên', 'Tên đăng nhập', 'Nhà thầu', 'Gói được giao', 'Trạng thái', 'Thao tác'])
    expect([...rowOf('Trần Hùng').querySelectorAll('td')].map((td) => td.textContent).slice(0, 5))
      .toEqual(['Trần Hùng', 'nt.hung', 'Hưng Phát', 'RP, TPP', 'Đang dùng'])
    expect([...rowOf('Lê Tâm').querySelectorAll('td')].map((td) => td.textContent).slice(0, 5))
      .toEqual(['Lê Tâm', 'nt.tam', '-', '-', 'Đã khoá'])
  })

  it('offers a linked account Giao gói thầu and Gỡ khỏi nhà thầu, an unlinked one Gắn nhà thầu', async () => {
    renderScreen()
    await screen.findByText('Trần Hùng')
    const linked = rowOf('Trần Hùng')
    expect(within(linked).getByRole('button', { name: 'Giao gói thầu' })).toBeInTheDocument()
    expect(within(linked).getByRole('button', { name: 'Gỡ khỏi nhà thầu' })).toBeInTheDocument()
    expect(within(linked).queryByRole('button', { name: 'Gắn nhà thầu' })).toBeNull()
    const loose = rowOf('Lê Tâm')
    expect(within(loose).getByRole('button', { name: 'Gắn nhà thầu' })).toBeInTheDocument()
    expect(within(loose).queryByRole('button', { name: 'Giao gói thầu' })).toBeNull()
    expect(within(loose).queryByRole('button', { name: 'Gỡ khỏi nhà thầu' })).toBeNull()
  })

  it('shows the spinners alone while the lists are read, never the nothing-yet texts under them', async () => {
    api.listContractors.mockReturnValue(new Promise(() => {}))
    renderScreen()
    await waitFor(() => expect(document.querySelectorAll('.ant-spin-spinning')).toHaveLength(2))
    expect(screen.queryByText('Chưa có nhà thầu nào')).toBeNull()
    expect(screen.queryByText('Chưa có tài khoản nhà thầu nào')).toBeNull()
  })

  it('says when there is nothing yet', async () => {
    api.listContractors.mockResolvedValue([])
    api.listContractorAccounts.mockResolvedValue([])
    renderScreen()
    expect(await screen.findByText('Chưa có nhà thầu nào')).toBeInTheDocument()
    expect(screen.getByText('Chưa có tài khoản nhà thầu nào')).toBeInTheDocument()
  })
})

describe('ContractorsScreen: contractors', () => {
  it('adds a contractor', async () => {
    api.saveContractor.mockResolvedValue('ct-3')
    renderScreen()
    await screen.findByText('Sơn công nghiệp')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm nhà thầu' }))
    const dialog = dialogTitled('Thêm nhà thầu')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(within(dialog).getByText(GT_MSG.contractorNameRequired)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Tên nhà thầu' }), 'Thành Công')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveContractor).toHaveBeenCalledWith({ id: null, name: 'Thành Công', note: null, active: true }))
    await waitFor(() => expect(api.listContractors).toHaveBeenCalledTimes(2))
  })

  it('edits a contractor with its values', async () => {
    api.saveContractor.mockResolvedValue('ct-1')
    renderScreen()
    await screen.findByText('Sơn công nghiệp')
    await userEvent.click(within(contractorRow('Hưng Phát')).getByRole('button', { name: 'Sửa nhà thầu' }))
    const dialog = dialogTitled('Sửa nhà thầu')
    expect(within(dialog).getByRole('textbox', { name: 'Tên nhà thầu' })).toHaveValue('Hưng Phát')
    await chooseOption('Trạng thái', 'Ngưng hợp tác', dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveContractor).toHaveBeenCalledWith({
      id: 'ct-1', name: 'Hưng Phát', note: 'Sơn công nghiệp', active: false,
    }))
  })

  it('says the server\'s refusal to delete as it is', async () => {
    api.deleteContractor.mockRejectedValue(new Error(GT_MSG.contractorHasPackages))
    renderScreen()
    await screen.findByText('Sơn công nghiệp')
    await userEvent.click(within(contractorRow('Hưng Phát')).getByRole('button', { name: 'Xoá nhà thầu' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Xoá nhà thầu Hưng Phát?')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá nhà thầu' }))
    expect(api.deleteContractor).toHaveBeenCalledWith('ct-1')
    expect(await screen.findByText(GT_MSG.contractorHasPackages)).toBeInTheDocument()
  })
})

describe('ContractorsScreen: accounts (GT-ROLE-7)', () => {
  it('creates an account for an active contractor; a failed link says so, and Gắn nhà thầu links it', async () => {
    api.createContractorAccount.mockResolvedValue({ userId: 'us-3', linked: false })
    renderScreen()
    await screen.findByText('Sơn công nghiệp')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản' }))
    const dialog = dialogTitled('Thêm tài khoản nhà thầu')
    // A contractor no longer worked with gets no new account.
    expect(await optionTitles('Nhà thầu', dialog)).toEqual(['Hưng Phát'])
    await chooseOption('Nhà thầu', 'Hưng Phát', dialog)
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Phạm Nam')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'nt.nam')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'mat-khau-dai-12')
    api.listContractorAccounts.mockResolvedValue([LINKED, LOOSE, {
      userId: 'us-3', username: 'nt.nam', fullName: 'Phạm Nam', active: true, hidden: false, contractorId: null, packageIds: [],
    }])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    await waitFor(() => expect(api.createContractorAccount).toHaveBeenCalledWith({
      username: 'nt.nam', fullName: 'Phạm Nam', password: 'mat-khau-dai-12', contractorId: 'ct-1',
    }))
    expect(await screen.findByText('Đã tạo tài khoản nhưng chưa gắn được nhà thầu. Gắn lại ở danh sách tài khoản.'))
      .toBeInTheDocument()

    api.linkAccount.mockResolvedValue(undefined)
    await userEvent.click(within(await screen.findByText('Phạm Nam').then((e) => e.closest('tr') as HTMLElement))
      .getByRole('button', { name: 'Gắn nhà thầu' }))
    const link = dialogTitled('Gắn nhà thầu')
    await chooseOption('Nhà thầu', 'Hưng Phát', link)
    await userEvent.click(within(link).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.linkAccount).toHaveBeenCalledWith('us-3', 'ct-1'))
  })

  it('creates the account once however fast Thêm is pressed twice', async () => {
    let finish: (v: { userId: string; linked: boolean }) => void = () => {}
    api.createContractorAccount.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    renderScreen()
    await screen.findByText('Sơn công nghiệp')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản' }))
    const dialog = dialogTitled('Thêm tài khoản nhà thầu')
    await chooseOption('Nhà thầu', 'Hưng Phát', dialog)
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Phạm Nam')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'nt.nam')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'mat-khau-dai-12')
    const add = within(dialog).getByRole('button', { name: 'Thêm' })
    await userEvent.dblClick(add)
    await waitFor(() => expect(api.createContractorAccount).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(api.createContractorAccount).toHaveBeenCalledTimes(1)
    finish({ userId: 'us-3', linked: true })
    expect(await screen.findByText('Đã tạo tài khoản nt.nam')).toBeInTheDocument()
  })

  it('says a created and linked account plainly', async () => {
    api.createContractorAccount.mockResolvedValue({ userId: 'us-3', linked: true })
    renderScreen()
    await screen.findByText('Sơn công nghiệp')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản' }))
    const dialog = dialogTitled('Thêm tài khoản nhà thầu')
    await chooseOption('Nhà thầu', 'Hưng Phát', dialog)
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Phạm Nam')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'nt.nam')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'mat-khau-dai-12')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    expect(await screen.findByText('Đã tạo tài khoản nt.nam')).toBeInTheDocument()
  })

  it('unlinks after a confirm that says what the account loses', async () => {
    api.unlinkAccount.mockResolvedValue(undefined)
    renderScreen()
    await screen.findByText('Trần Hùng')
    await userEvent.click(within(rowOf('Trần Hùng')).getByRole('button', { name: 'Gỡ khỏi nhà thầu' }))
    const dialog = await screen.findByRole('dialog')
    expect(consequenceItems(dialog)).toEqual(['Tài khoản không còn thấy gói thầu nào của nhà thầu này'])
    expect(api.unlinkAccount).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gỡ khỏi nhà thầu' }))
    await waitFor(() => expect(api.unlinkAccount).toHaveBeenCalledWith('us-1'))
  })

  it('gives an account packages of its own contractor only', async () => {
    api.setAccountPackages.mockResolvedValue(undefined)
    renderScreen()
    await screen.findByText('Trần Hùng')
    await userEvent.click(within(rowOf('Trần Hùng')).getByRole('button', { name: 'Giao gói thầu' }))
    const dialog = dialogTitled('Giao gói thầu')
    expect(await optionTitles('Gói thầu', dialog)).toEqual(['Gói RP (RP)', 'Gói TPP (TPP)'])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.setAccountPackages).toHaveBeenCalledWith('us-1', ['pk-1', 'pk-2']))
  })
})
