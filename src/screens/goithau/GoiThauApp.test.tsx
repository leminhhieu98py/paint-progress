import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../auth/AuthProvider'
import { APP_BASE_PATH } from '../../config'
import { DAILY_RP } from '../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../domain/goithau/messages'
import { setViewport } from '../../test/viewport'
import { GoiThauApp } from './GoiThauApp'

/** Lazy screens load their chunks first; under a full parallel run that takes longer than findBy's 1 s. */
const LAZY = { timeout: 5000 }
/** A test that waits on two lazy steps in a row needs more than the default 5 s. */
const SLOW = 15000

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({
    profile: { id: 'u1', username: 'linh', fullName: 'Đoàn Thị Linh', role: role.value, active: true },
    signOut: vi.fn(),
  }),
}))
const api = vi.hoisted(() => ({ countPackages: vi.fn(), listPackages: vi.fn(), loadPackageData: vi.fn() }))
vi.mock('../../lib/goithauApi/packages', () => ({
  countPackages: () => api.countPackages(),
  listPackages: () => api.listPackages(),
  loadPackageData: (id: string) => api.loadPackageData(id),
  loadProgressInputs: async () => ({ items: [], steps: [], zones: [], states: [], pcts: [] }),
  deletePackage: vi.fn(),
  savePackage: vi.fn(),
}))
vi.mock('../../lib/goithauApi/storage', () => ({ gtSignedUrls: async () => new Map() }))
vi.mock('../../lib/goithauApi/contractors', () => ({
  listContractors: async () => [],
  listContractorAccounts: async () => [],
}))
vi.mock('../../lib/projectsApi', () => ({ listProjectNames: async () => [] }))
// Tổng quan reads the Năng suất slice for its forecast facts: no request leaves the test.
const productivity = vi.hoisted(() => ({ loadProductivitySlice: vi.fn(async (_packageId: string) => ({ hours: [], plans: [] })) }))
vi.mock('../../lib/goithauApi/manpower', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/goithauApi/manpower')>(),
  loadProductivitySlice: (p: string) => productivity.loadProductivitySlice(p),
}))

const GT = `${APP_BASE_PATH}/goi-thau`
const ID = '6b1f0c1e-2a4d-4c55-9a51-0e2f2c7d9a10'
const PKG = { ...DAILY_RP.pkg, id: ID, code: 'RP', name: 'DailyRP', status: 'active' as const }

function PathEcho() {
  return <div data-testid="path">{useLocation().pathname}</div>
}

function renderAt(path: string) {
  return render(
    <AntApp>
      <MemoryRouter initialEntries={[`${GT}${path}`]}>
        <Routes>
          <Route path={`${GT}/*`} element={<><GoiThauApp /><PathEcho /></>} />
        </Routes>
      </MemoryRouter>
    </AntApp>,
  )
}

const notFound = () => screen.findByText('Không tìm thấy trang', { selector: 'div' }, LAZY)

/*
  A package's address without a tab redirects inside a transition, which waits
  for the tab's chunk: the first test to open one would also time the loading
  of these modules, a second or more on a busy machine. Loaded once, before.
*/
beforeAll(async () => {
  await Promise.all([
    import('./package/PackageDataProvider'), import('./package/PackageScreen'),
    import('./overview/OverviewTab'), import('./progress/ProgressTab'),
  ])
}, 60000)

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  api.countPackages.mockReset()
  api.countPackages.mockResolvedValue(2)
  api.listPackages.mockReset()
  api.listPackages.mockResolvedValue([PKG])
  api.loadPackageData.mockReset()
  api.loadPackageData.mockResolvedValue({ ...DAILY_RP, pkg: PKG })
})
afterEach(() => restore())

describe('GoiThauApp: routes (contract §6.1)', () => {
  it('opens the package list at /goi-thau', async () => {
    renderAt('')
    expect(await screen.findByRole('heading', { level: 1, name: 'Gói thầu' }, LAZY)).toBeInTheDocument()
  })

  it('opens a package on Tổng quan for the admin, with its tabs, status and the way back', async () => {
    renderAt(`/${ID}`)
    expect(await screen.findByRole('heading', { level: 1, name: /DailyRP \(RP\)/ }, LAZY)).toBeInTheDocument()
    // The heading comes with the package, the redirect after it, once Tổng quan can be shown.
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`${GT}/${ID}/tong-quan`), LAZY)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Tổng quan', 'Tiến độ', 'KPI', 'Nhân lực', 'Năng suất', 'Vật tư', 'Lịch sử', 'Cấu hình',
    ])
    expect(screen.getByRole('tab', { name: 'Tổng quan' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Đang thi công')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Gói thầu' })).toBeInTheDocument()
  })

  it('opens a package on Tiến độ for a contractor (GT-NAV-4)', async () => {
    role.value = 'contractor'
    renderAt(`/${ID}`)
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`${GT}/${ID}/tien-do`), LAZY)
  })

  it.each(['gs', 'viewer', 'storekeeper'] as const)('opens a package on Tổng quan for a %s', async (r) => {
    role.value = r
    renderAt(`/${ID}`)
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`${GT}/${ID}/tong-quan`), LAZY)
  })

  it.each(['contractor', 'gs', 'viewer', 'storekeeper'] as const)(
    'gives a %s the six tabs, no Lịch sử and no Cấu hình (R8-ROLE-3, CR5-2)',
    async (r) => {
      role.value = r
      renderAt(`/${ID}/tong-quan`)
      await screen.findByRole('heading', { level: 1, name: /DailyRP \(RP\)/ }, LAZY)
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
        'Tổng quan', 'Tiến độ', 'KPI', 'Nhân lực', 'Năng suất', 'Vật tư',
      ])
    },
  )

  it.each(['contractor', 'gs', 'viewer', 'storekeeper'] as const)(
    'sends a %s from Lịch sử, Cấu hình and every address under them to Tổng quan (R8-ROLE-3)',
    async (r) => {
      role.value = r
      for (const path of [
        'lich-su', 'cau-hinh', 'cau-hinh/ban-ve/dr-1', 'cau-hinh/ban-ve/dr-1?che-do=ke-hoach', 'cau-hinh/khac', 'lich-su/khac',
      ]) {
        const view = renderAt(`/${ID}/${path}`)
        await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(new RegExp(`^${GT}/${ID}/tong-quan$`)), LAZY)
        expect(screen.queryByText('Không tìm thấy trang', { selector: 'div' })).toBeNull()
        view.unmount()
      }
    },
    SLOW,
  )

  it('opens Lịch sử and Cấu hình for the admin', async () => {
    for (const [path, label] of [['lich-su', 'Lịch sử'], ['cau-hinh', 'Cấu hình']] as const) {
      const view = renderAt(`/${ID}/${path}`)
      await screen.findByRole('heading', { level: 1, name: /DailyRP \(RP\)/ }, LAZY)
      await waitFor(() => expect(screen.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true'), LAZY)
      expect(screen.getByTestId('path')).toHaveTextContent(`${GT}/${ID}/${path}`)
      view.unmount()
    }
  }, SLOW)

  it.each(['admin', 'contractor', 'gs', 'viewer', 'storekeeper'] as const)('sends a %s from the old Kế hoạch address to KPI (R8-KPI-1)', async (r) => {
    role.value = r
    renderAt(`/${ID}/ke-hoach`)
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(new RegExp(`^${GT}/${ID}/kpi$`)), LAZY)
    await waitFor(() => expect(screen.getByRole('tab', { name: 'KPI' })).toHaveAttribute('aria-selected', 'true'), LAZY)
  })

  it('moves between tabs by the tab bar', async () => {
    renderAt(`/${ID}/tong-quan`)
    await userEvent.click(await screen.findByRole('tab', { name: 'Lịch sử' }, LAZY))
    // The next tab's chunk loads inside the navigation's transition: the address moves once it has.
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`${GT}/${ID}/lich-su`), LAZY)
    expect(screen.getByRole('tab', { name: 'Lịch sử' })).toHaveAttribute('aria-selected', 'true')
  })

  it.each([
    ['kpi', 'KPI'], ['nhan-luc', 'Nhân lực'], ['nang-suat', 'Năng suất'], ['vat-tu', 'Vật tư'],
  ])('routes /%s to its own tab (GT-NAV-5)', async (path, label) => {
    renderAt(`/${ID}/${path}`)
    await screen.findByRole('heading', { level: 1, name: /DailyRP \(RP\)/ }, LAZY)
    await waitFor(() => expect(screen.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true'), LAZY)
    expect(screen.queryByText('Không tìm thấy trang', { selector: 'div' })).toBeNull()
    expect(screen.getByTestId('path')).toHaveTextContent(`${GT}/${ID}/${path}`)
  })

  it('leaves the way back to the list out for a contractor with one package', async () => {
    role.value = 'contractor'
    api.countPackages.mockResolvedValue(1)
    renderAt(`/${ID}/tien-do`)
    await screen.findByRole('heading', { level: 1, name: /DailyRP \(RP\)/ }, LAZY)
    await waitFor(() => expect(api.countPackages).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Gói thầu' })).toBeNull()
  })

  it('gives a contractor with several packages the way back to the list on a desktop', async () => {
    role.value = 'contractor'
    api.countPackages.mockResolvedValue(2)
    // Two in the list too: with one, the list sends the contractor straight back to it (GT-NAV-3).
    api.listPackages.mockResolvedValue([PKG, { ...PKG, id: 'pk-2', code: 'P2', name: 'Gói 2' }])
    renderAt(`/${ID}/tien-do`)
    await screen.findByRole('heading', { level: 1, name: /DailyRP \(RP\)/ }, LAZY)
    // The count arrives after the package: wait for the crumb as long as for a lazy chunk.
    await userEvent.click(await screen.findByRole('button', { name: 'Gói thầu' }, LAZY))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(new RegExp(`^${GT}$`)), LAZY)
    // And it stays on the list.
    expect(await screen.findByRole('heading', { level: 1, name: 'Gói thầu' }, LAZY)).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent(new RegExp(`^${GT}$`))
  }, SLOW)

  it('opens Nhà thầu for the admin only', async () => {
    const { unmount } = renderAt('/nha-thau')
    expect(await screen.findByRole('heading', { level: 1, name: 'Nhà thầu & tài khoản' }, LAZY)).toBeInTheDocument()
    unmount()
    for (const r of ['gs', 'viewer', 'storekeeper', 'contractor'] as const) {
      role.value = r
      const view = renderAt('/nha-thau')
      expect(await notFound()).toBeInTheDocument()
      expect(screen.queryByRole('heading', { level: 1, name: 'Nhà thầu & tài khoản' })).toBeNull()
      view.unmount()
    }
  })

  it('opens the drawing editor for the admin only, anyone else lands on Tổng quan', async () => {
    const { unmount } = renderAt(`/${ID}/cau-hinh/ban-ve/dr-1`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Bản vẽ Mặt bằng tầng 1' }, LAZY)).toBeInTheDocument()
    unmount()
    role.value = 'contractor'
    renderAt(`/${ID}/cau-hinh/ban-ve/dr-1`)
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(new RegExp(`^${GT}/${ID}/tong-quan$`)), LAZY)
    expect(screen.queryByRole('heading', { level: 1, name: 'Bản vẽ Mặt bằng tầng 1' })).toBeNull()
  })

  it('keeps the not-found page for the admin under Cấu hình and Lịch sử', async () => {
    for (const path of ['cau-hinh/khac', 'lich-su/khac']) {
      const view = renderAt(`/${ID}/${path}`)
      expect(await notFound()).toBeInTheDocument()
      view.unmount()
    }
  })

  it.each([`/${ID}/khac`, '/khong-co/ma'])('shows the not-found page at %s', async (path) => {
    renderAt(path)
    expect(await notFound()).toBeInTheDocument()
    expect(within(document.body).getByRole('link', { name: 'Về trang chính' })).toHaveAttribute('href', GT)
  })
})

describe('GoiThauApp on a phone', () => {
  beforeEach(() => {
    restore()
    restore = setViewport(390)
  })

  it('shows the package status under the top bar, and the bottom tabs', async () => {
    role.value = 'contractor'
    api.loadPackageData.mockResolvedValue({ ...DAILY_RP, pkg: { ...PKG, status: 'done' } })
    renderAt(`/${ID}/tien-do`)
    // The bottom tabs follow the package being read (setPackageReady): wait for them, not only for the badge.
    expect(await screen.findByRole('navigation', { name: 'Điều hướng' }, LAZY)).toBeInTheDocument()
    expect(await screen.findByText('Hoàn thành', undefined, LAZY)).toBeInTheDocument()
  }, SLOW)

  it('gives a GS the writers\' bar and only Thêm\'s remaining visible tabs', async () => {
    role.value = 'gs'
    renderAt(`/${ID}/tong-quan`)
    const bar = await screen.findByRole('navigation', { name: 'Điều hướng' }, LAZY)
    expect(within(bar).getAllByRole('link').map((l) => l.textContent)).toEqual(['Tiến độ', 'Nhân lực', 'Vật tư', 'Tổng quan'])
    await userEvent.click(within(bar).getByRole('button', { name: 'Thêm' }))
    const sheet = await screen.findByRole('navigation', { name: 'Các mục khác' })
    expect(within(sheet).getAllByRole('link').map((l) => l.textContent)).toEqual(['KPI', 'Năng suất'])
  }, SLOW)

  it('gives no bottom tabs to a package that cannot be read', async () => {
    api.loadPackageData.mockRejectedValue(new Error(GT_MSG.packageNotFound))
    renderAt(`/${ID}/tong-quan`)
    expect(await notFound()).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Điều hướng' })).toBeNull()
  })
})

describe('GoiThauApp: Tổng quan reads its forecast slice through the API module', () => {
  it('asks the mocked loader for the open package, not the network', async () => {
    productivity.loadProductivitySlice.mockClear()
    renderAt(`/${ID}/tong-quan`)
    expect(await screen.findByTestId('gt-overview-facts', undefined, LAZY)).toBeInTheDocument()
    await waitFor(() => expect(productivity.loadProductivitySlice).toHaveBeenCalledWith(ID))
  })
})
