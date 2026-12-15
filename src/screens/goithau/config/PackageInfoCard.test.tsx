import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtContractorAccount } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { PackageInfoCard } from './PackageInfoCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  savePackage: vi.fn(), savePackageSettings: vi.fn(), setPackageAccounts: vi.fn(), listContractors: vi.fn(), listProjectNames: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/packages', () => ({
  savePackage: (input: unknown) => api.savePackage(input),
  savePackageSettings: (input: unknown) => api.savePackageSettings(input),
  setPackageAccounts: (p: string, ids: string[]) => api.setPackageAccounts(p, ids),
}))
vi.mock('../../../lib/goithauApi/contractors', () => ({ listContractors: () => api.listContractors() }))
vi.mock('../../../lib/projectsApi', () => ({ listProjectNames: (o: unknown) => api.listProjectNames(o) }))

const account = (over: Partial<GtContractorAccount>): GtContractorAccount => ({
  userId: 'u-x', username: 'x', fullName: 'X', active: true, hidden: false, contractorId: 'ct-tpp', packageIds: [], ...over,
})
const ACCOUNTS = [
  account({ userId: 'u-an', username: 'an.tpp', fullName: 'Nguyễn An', packageIds: [DAILY_RP.pkg.id] }),
  account({ userId: 'u-binh', username: 'binh.tpp', fullName: 'Trần Bình' }),
  account({ userId: 'u-other', username: 'chi.ma', fullName: 'Lê Chi', contractorId: 'ct-minhan' }),
]

const reload = vi.fn()
const onAccountsChanged = vi.fn()

function renderCard(accounts: GtContractorAccount[] | null = ACCOUNTS, accountsError = false) {
  return renderApp(
    <GtPackageContext.Provider value={{ data: DAILY_RP, urls: {}, ...derivePackage(DAILY_RP), reload }}>
      <PackageInfoCard accounts={accounts} accountsError={accountsError} onAccountsChanged={onAccountsChanged} />
    </GtPackageContext.Provider>,
  )
}

/** The Descriptions' label → value pairs. */
function facts(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const label of document.querySelectorAll('.ant-descriptions-item-label')) {
    const value = label.nextElementSibling ?? label.parentElement?.querySelector('.ant-descriptions-item-content')
    out[label.textContent ?? ''] = value?.textContent ?? ''
  }
  return out
}

const dialog = () => screen.getAllByRole('dialog').at(-1) as HTMLElement

beforeEach(() => {
  role.value = 'admin'
  reload.mockReset()
  reload.mockResolvedValue(undefined)
  onAccountsChanged.mockReset()
  for (const fn of Object.values(api)) fn.mockReset()
  api.listContractors.mockResolvedValue([
    { id: 'ct-tpp', name: 'TPP', note: null, active: true, createdAt: '', createdByName: null, updatedAt: '', updatedByName: null },
  ])
  api.listProjectNames.mockResolvedValue([{ id: 'pr-bb1', name: 'Dự án BB1', code: 'BB1', active: true }])
  api.savePackage.mockResolvedValue(DAILY_RP.pkg.id)
  api.setPackageAccounts.mockResolvedValue(undefined)
  api.savePackageSettings.mockResolvedValue(undefined)
})

describe('PackageInfoCard (GT-CFG-1)', () => {
  let restoreViewport: (() => void) | null = null
  afterEach(() => {
    restoreViewport?.()
    restoreViewport = null
  })

  /** How many facts each row of the Descriptions holds. */
  const perRow = () => [...document.querySelectorAll('.ant-descriptions-row')]
    .map((row) => row.querySelectorAll('.ant-descriptions-item-label').length)

  it('lays the facts out 3 to a row on a wide screen and 2 at 1024 px, so no value breaks mid-word', () => {
    restoreViewport = setViewport(1512)
    const { unmount } = renderCard()
    expect(Math.max(...perRow())).toBe(3)
    unmount()
    restoreViewport()
    restoreViewport = setViewport(1024)
    renderCard()
    expect(Math.max(...perRow())).toBe(2)
  })

  it('shows the package\'s facts and, to the admin, the accounts it is given to', () => {
    renderCard()
    expect(screen.getByText('Thông tin gói')).toBeInTheDocument()
    expect(facts()).toEqual({
      'Mã gói': 'BB1_CPPTS',
      'Tên gói': 'DailyRP',
      'Dự án': 'Dự án BB1 (BB1)',
      'Nhà thầu': 'TPP',
      'Ngày bắt đầu': '01/12/2026',
      'Ngày kết thúc': '31/01/2027',
      'Trạng thái': 'Đang thi công',
      'Số ngày được sửa': '3',
      'Số giờ mỗi ca': '8,00',
      'Ngưỡng cảnh báo vật tư (%)': '5,00',
      'Định mức thinner (%)': '10,00',
      'Tài khoản được giao': 'Nguyễn An (an.tpp)',
    })
  })

  it('edits the package settings in «Thông số gói» and reloads the package (R3-SETTINGS)', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Sửa thông số gói' }))
    expect(dialog()).toHaveTextContent('Thông số gói')
    expect(within(dialog()).getByRole('spinbutton', { name: 'Số giờ mỗi ca' })).toHaveValue('8,00')
    expect(within(dialog()).getByRole('spinbutton', { name: 'Ngưỡng cảnh báo vượt / dưới định mức (%)' })).toHaveValue('5,00')
    expect(within(dialog()).getByRole('spinbutton', { name: 'Định mức thinner so với sơn (%)' })).toHaveValue('10,00')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.savePackageSettings).toHaveBeenCalledWith({
      packageId: DAILY_RP.pkg.id, hoursPerShift: 8, warnPct: 5, thinnerNormPct: 10,
    }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('shows «-» when no account is given the package', () => {
    renderCard([account({ userId: 'u-binh', username: 'binh.tpp', fullName: 'Trần Bình' })])
    expect(facts()['Tài khoản được giao']).toBe('-')
  })

  it('edits the package in the package dialog and reloads', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Sửa thông tin gói' }))
    expect(dialog()).toHaveTextContent('Sửa gói thầu')
    await waitFor(() => expect(api.listProjectNames).toHaveBeenCalledWith({ activeOnly: true, includeId: 'pr-bb1' }))
    expect(within(dialog()).getByRole('textbox', { name: 'Mã gói' })).toHaveValue('BB1_CPPTS')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.savePackage).toHaveBeenCalledWith(expect.objectContaining({ id: DAILY_RP.pkg.id })))
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })

  it('shows the refusal of a start date later than recorded progress (AM-8)', async () => {
    api.savePackage.mockRejectedValue(new Error(GT_MSG.packageStartAfterProgress('2026-12-09')))
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Sửa thông tin gói' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText(
      'Gói đã có tiến độ từ ngày 09/12/2026, ngày bắt đầu không được sau ngày đó',
    )).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })

  it('gives the package to accounts of its own contractor only', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Giao tài khoản' }))
    expect(dialog()).toHaveTextContent('Giao tài khoản')
    const select = within(dialog()).getByRole('combobox', { name: 'Tài khoản' })
    await userEvent.click(select)
    const options = [...document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')]
      .map((o) => o.getAttribute('title'))
    expect(options).toEqual(['Nguyễn An (an.tpp)', 'Trần Bình (binh.tpp)'])
    await chooseOption('Tài khoản', 'Trần Bình (binh.tpp)', dialog())
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.setPackageAccounts).toHaveBeenCalledWith(DAILY_RP.pkg.id, ['u-an', 'u-binh']))
    expect(await screen.findByText('Đã giao tài khoản cho gói BB1_CPPTS')).toBeInTheDocument()
    expect(onAccountsChanged).toHaveBeenCalled()
  })

  it('says the accounts could not be read, not that there are none', () => {
    renderCard(null, true)
    expect(facts()['Tài khoản được giao']).toBe('Không tải được')
    expect(screen.queryByRole('button', { name: 'Giao tài khoản' })).toBeNull()
  })

  it('offers «Giao tài khoản» only once the accounts are read', () => {
    renderCard(null)
    expect(screen.queryByRole('button', { name: 'Giao tài khoản' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sửa thông tin gói' })).toBeInTheDocument()
  })

  it('shows the server\'s refusal to give the package', async () => {
    api.setPackageAccounts.mockRejectedValue(new Error(GT_MSG.accountOtherContractor))
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Giao tài khoản' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText(GT_MSG.accountOtherContractor)).toBeInTheDocument()
    expect(onAccountsChanged).not.toHaveBeenCalled()
  })

  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as Role[])('%s sees the facts, no accounts, no write control (AC-2)', (r) => {
    role.value = r
    renderCard(null)
    expect(facts()['Mã gói']).toBe('BB1_CPPTS')
    expect(facts()).not.toHaveProperty('Tài khoản được giao')
    expect(screen.queryAllByRole('button')).toEqual([])
  })
})
