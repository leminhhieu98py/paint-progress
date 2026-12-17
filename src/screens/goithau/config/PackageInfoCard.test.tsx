import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtContractorAccount, GtPackage } from '../../../domain/goithau/types'
import { KPI_COLOR_DEFAULTS } from '../../../theme/kpiColors'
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
  savePackageKpiColors: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/packages', () => ({
  savePackage: (input: unknown) => api.savePackage(input),
  savePackageSettings: (input: unknown) => api.savePackageSettings(input),
  setPackageAccounts: (p: string, ids: string[]) => api.setPackageAccounts(p, ids),
  savePackageKpiColors: (input: unknown) => api.savePackageKpiColors(input),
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

function renderCard(accounts: GtContractorAccount[] | null = ACCOUNTS, accountsError = false, pkg: GtPackage = DAILY_RP.pkg) {
  const data = { ...DAILY_RP, pkg }
  return renderApp(
    <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload }}>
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
  api.savePackageKpiColors.mockResolvedValue(undefined)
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
      'Màu biểu đồ KPI': 'Kế hoạchThực hiện',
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
    expect(facts()).not.toHaveProperty('Màu biểu đồ KPI')
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(screen.queryByLabelText('Mã màu · Kế hoạch')).toBeNull()
  })

  describe('«Màu biểu đồ KPI» (R8-KPI-4, contract-rel5 §5.2)', () => {
    const hexBox = (family: 'Kế hoạch' | 'Thực hiện') => screen.getByRole('textbox', { name: `Mã màu · ${family}` })
    const swatch = (family: 'Kế hoạch' | 'Thực hiện') => screen.getByLabelText(`Chọn màu · ${family}`)

    it('shows the default pair while the package stores none, and «Màu mặc định» off', () => {
      renderCard()
      expect(hexBox('Kế hoạch')).toHaveValue(KPI_COLOR_DEFAULTS.plan.toLowerCase())
      expect(hexBox('Thực hiện')).toHaveValue(KPI_COLOR_DEFAULTS.actual.toLowerCase())
      expect(screen.getByRole('button', { name: 'Màu mặc định' })).toBeDisabled()
    })

    it('shows the stored pair', () => {
      renderCard(ACCOUNTS, false, { ...DAILY_RP.pkg, kpiPlanColor: '#112233', kpiActualColor: '#445566' })
      expect(hexBox('Kế hoạch')).toHaveValue('#112233')
      expect(hexBox('Thực hiện')).toHaveValue('#445566')
      expect(screen.getByRole('button', { name: 'Màu mặc định' })).toBeEnabled()
    })

    it('saves a typed plan colour lowercased, keeps the actual at its default (null), and reloads', async () => {
      renderCard()
      await userEvent.clear(hexBox('Kế hoạch'))
      await userEvent.type(hexBox('Kế hoạch'), '#12AB3C')
      await waitFor(() => expect(api.savePackageKpiColors).toHaveBeenCalledWith({
        packageId: DAILY_RP.pkg.id, plan: '#12ab3c', actual: null,
      }))
      expect(api.savePackageKpiColors).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(reload).toHaveBeenCalled())
    })

    it('saves an actual colour with the stored plan colour carried', async () => {
      renderCard(ACCOUNTS, false, { ...DAILY_RP.pkg, kpiPlanColor: '#112233', kpiActualColor: null })
      await userEvent.clear(hexBox('Thực hiện'))
      await userEvent.type(hexBox('Thực hiện'), '#abcdef')
      await waitFor(() => expect(api.savePackageKpiColors).toHaveBeenCalledWith({
        packageId: DAILY_RP.pkg.id, plan: '#112233', actual: '#abcdef',
      }))
    })

    it('saves a swatch pick once, when the swatch is left', async () => {
      renderCard()
      fireEvent.change(swatch('Thực hiện'), { target: { value: '#00ff00' } })
      fireEvent.change(swatch('Thực hiện'), { target: { value: '#00ff11' } })
      expect(api.savePackageKpiColors).not.toHaveBeenCalled()
      fireEvent.blur(swatch('Thực hiện'))
      await waitFor(() => expect(api.savePackageKpiColors).toHaveBeenCalledWith({
        packageId: DAILY_RP.pkg.id, plan: null, actual: '#00ff11',
      }))
      expect(api.savePackageKpiColors).toHaveBeenCalledTimes(1)
    })

    it('writes nothing for a half-typed colour', async () => {
      renderCard()
      await userEvent.clear(hexBox('Kế hoạch'))
      await userEvent.type(hexBox('Kế hoạch'), '#12')
      await userEvent.tab()
      expect(api.savePackageKpiColors).not.toHaveBeenCalled()
      expect(hexBox('Kế hoạch')).toHaveValue(KPI_COLOR_DEFAULTS.plan.toLowerCase())
    })

    it('holds both fields until the package is read again, so a second change carries the first', async () => {
      let reloaded!: () => void
      reload.mockReturnValue(new Promise<void>((res) => { reloaded = res }))
      const card = (pkg: GtPackage) => (
        <AntApp>
          <GtPackageContext.Provider value={{ data: { ...DAILY_RP, pkg }, urls: {}, ...derivePackage({ ...DAILY_RP, pkg }), reload }}>
            <PackageInfoCard accounts={ACCOUNTS} onAccountsChanged={onAccountsChanged} />
          </GtPackageContext.Provider>
        </AntApp>
      )
      const view = render(card(DAILY_RP.pkg))
      await userEvent.clear(hexBox('Kế hoạch'))
      await userEvent.type(hexBox('Kế hoạch'), '#111111')
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
      // The write went through but the read has not landed: no field takes a change yet.
      expect(hexBox('Thực hiện')).toBeDisabled()
      expect(screen.getByLabelText('Chọn màu · Thực hiện')).toBeDisabled()
      view.rerender(card({ ...DAILY_RP.pkg, kpiPlanColor: '#111111', kpiActualColor: null }))
      await act(async () => reloaded())
      await waitFor(() => expect(hexBox('Thực hiện')).toBeEnabled())
      await userEvent.clear(hexBox('Thực hiện'))
      await userEvent.type(hexBox('Thực hiện'), '#222222')
      await waitFor(() => expect(api.savePackageKpiColors).toHaveBeenLastCalledWith({
        packageId: DAILY_RP.pkg.id, plan: '#111111', actual: '#222222',
      }))
    })

    it('«Màu mặc định» sends null for both and reloads', async () => {
      renderCard(ACCOUNTS, false, { ...DAILY_RP.pkg, kpiPlanColor: '#112233', kpiActualColor: '#445566' })
      await userEvent.click(screen.getByRole('button', { name: 'Màu mặc định' }))
      await waitFor(() => expect(api.savePackageKpiColors).toHaveBeenCalledWith({
        packageId: DAILY_RP.pkg.id, plan: null, actual: null,
      }))
      await waitFor(() => expect(reload).toHaveBeenCalled())
    })

    it('shows the server\'s refusal as is and reloads nothing', async () => {
      api.savePackageKpiColors.mockRejectedValue(new Error('Màu kế hoạch không hợp lệ'))
      renderCard()
      await userEvent.clear(hexBox('Kế hoạch'))
      await userEvent.type(hexBox('Kế hoạch'), '#123456')
      expect(await screen.findByText('Màu kế hoạch không hợp lệ')).toBeInTheDocument()
      expect(reload).not.toHaveBeenCalled()
    })
  })
})
