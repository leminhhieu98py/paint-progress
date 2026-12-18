import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { useContext, useEffect } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../auth/AuthProvider'
import { APP_BASE_PATH } from '../../config'
import { setViewport } from '../../test/viewport'
import { GoiThauLayout } from './GoiThauLayout'
import { GtPage } from './components/GtPage'
import { GtShellContext } from './gtShell'

const signOut = vi.hoisted(() => vi.fn())
const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({
    profile: { id: 'u1', username: 'linh', fullName: 'Đoàn Thị Linh', role: role.value, active: true },
    signOut,
  }),
}))
const countPackages = vi.hoisted(() => vi.fn())
vi.mock('../../lib/goithauApi/packages', () => ({ countPackages: () => countPackages() }))

const GT = `${APP_BASE_PATH}/goi-thau`

/** A package page whose package was read: it tells the shell so, as PackageDataProvider does. */
function ResolvedPackage() {
  const { setPackageReady } = useContext(GtShellContext)
  useEffect(() => {
    setPackageReady(true)
    return () => setPackageReady(false)
  }, [setPackageReady])
  return <GtPage title="Sơn sàn (BB1)"><div>gói</div></GtPage>
}

function renderAt(path: string) {
  return render(
    <AntApp>
      <MemoryRouter initialEntries={[`${GT}${path}`]}>
        <Routes>
          <Route path={`${GT}/*`} element={<GoiThauLayout />}>
            <Route index element={<GtPage title="Gói thầu"><div>danh sách</div></GtPage>} />
            <Route path="nha-thau" element={<GtPage title="Nhà thầu & tài khoản"><div>nhà thầu</div></GtPage>} />
            <Route path="chua-doc/*" element={<GtPage title="Không tìm thấy trang"><div>không có</div></GtPage>} />
            <Route path=":packageId/*" element={<ResolvedPackage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AntApp>,
  )
}

const menuLabels = () => screen.getAllByRole('menuitem').map((i) => i.textContent)
const bottomBar = () => screen.queryByRole('navigation', { name: 'Điều hướng' })
const topBar = () => document.querySelector('header') as HTMLElement

let restore: () => void = () => {}
beforeEach(() => {
  role.value = 'admin'
  signOut.mockReset()
  countPackages.mockReset()
  countPackages.mockResolvedValue(3)
})
afterEach(() => restore())

describe('GoiThauLayout on a desktop (GT-NAV-1)', () => {
  beforeEach(() => {
    restore = setViewport(1280)
  })

  it('gives the admin a sider of Gói thầu and Nhà thầu under the way back to Quản trị, and no bottom bar', async () => {
    renderAt('')
    expect(await screen.findByRole('heading', { level: 1, name: 'Gói thầu' })).toBeInTheDocument()
    expect(menuLabels()).toEqual(['Gói thầu', 'Nhà thầu'])
    expect(screen.getByRole('link', { name: 'Gói thầu' })).toHaveAttribute('href', GT)
    expect(screen.getByRole('link', { name: 'Nhà thầu' })).toHaveAttribute('href', `${GT}/nha-thau`)
    expect(screen.getByRole('link', { name: 'Quản trị' })).toHaveAttribute('href', `${APP_BASE_PATH}/admin/projects`)
    expect(screen.getByText('Đoàn Thị Linh')).toBeInTheDocument()
    expect(screen.getByText('Quản trị viên')).toBeInTheDocument()
    expect(bottomBar()).toBeNull()
  })

  it('marks the list\'s section on a package page, and Nhà thầu on its own', async () => {
    const { unmount } = renderAt('/p1/tien-do')
    await screen.findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    expect(screen.getByRole('menuitem', { name: /Gói thầu/ })).toHaveClass('ant-menu-item-selected')
    unmount()
    renderAt('/nha-thau')
    await screen.findByRole('heading', { level: 1, name: 'Nhà thầu & tài khoản' })
    expect(screen.getByRole('menuitem', { name: /Nhà thầu/ })).toHaveClass('ant-menu-item-selected')
  })

  it.each([
    ['gs', 'GS', 'Dự án', APP_BASE_PATH || '/'],
    ['viewer', 'Visitor', 'Dự án', `${APP_BASE_PATH}/gs`],
    ['storekeeper', 'Thủ kho', 'Vật tư', `${APP_BASE_PATH}/vat-tu`],
  ] as const)('leads a %s back to its home and shows the list alone', async (r, label, back, to) => {
    role.value = r
    renderAt('')
    await screen.findByRole('heading', { level: 1, name: 'Gói thầu' })
    expect(menuLabels()).toEqual(['Gói thầu'])
    expect(screen.getByRole('link', { name: back })).toHaveAttribute('href', to)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('gives a contractor no way back: Gói thầu is home', async () => {
    role.value = 'contractor'
    renderAt('')
    await screen.findByRole('heading', { level: 1, name: 'Gói thầu' })
    expect(menuLabels()).toEqual(['Gói thầu'])
    for (const name of ['Quản trị', 'Dự án', 'Vật tư']) expect(screen.queryByRole('link', { name })).toBeNull()
    expect(screen.getByText('Nhà thầu')).toBeInTheDocument()
  })

  it('asks before signing out, then signs out', async () => {
    signOut.mockResolvedValue(undefined)
    renderAt('')
    await screen.findByRole('heading', { level: 1, name: 'Gói thầu' })
    await userEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Đăng xuất?')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vẫn đăng xuất' }))
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1))
  })

  it('counts the packages once for the whole shell', async () => {
    renderAt('/p1/tong-quan')
    await screen.findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    await waitFor(() => expect(countPackages).toHaveBeenCalledTimes(1))
  })
})

describe('GoiThauLayout sider default (R8-OV-3)', () => {
  const toggle = () => screen.getByRole('button', { name: /thanh điều hướng$/ })
  const sider = () => document.querySelector('.ant-layout-sider') as HTMLElement

  it('starts open from 992 px', async () => {
    restore = setViewport(992)
    renderAt('/p1/tong-quan')
    expect(await screen.findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })).toBeInTheDocument()
    expect(toggle()).toHaveAccessibleName('Thu gọn thanh điều hướng')
    expect(sider()).not.toHaveClass('ant-layout-sider-collapsed')
  })

  it('starts collapsed below 992 px, and the toggle still opens it', async () => {
    restore = setViewport(991)
    renderAt('/p1/tong-quan')
    expect(await screen.findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })).toBeInTheDocument()
    expect(toggle()).toHaveAccessibleName('Mở rộng thanh điều hướng')
    expect(sider()).toHaveClass('ant-layout-sider-collapsed')
    await userEvent.click(toggle())
    expect(toggle()).toHaveAccessibleName('Thu gọn thanh điều hướng')
    expect(sider()).not.toHaveClass('ant-layout-sider-collapsed')
  })
})

describe('GoiThauLayout on a phone (GT-NAV-4)', () => {
  beforeEach(() => {
    restore = setViewport(390)
  })

  it('puts the page title and the account in the top bar, and no bottom bar on the list', async () => {
    renderAt('')
    expect(await within(topBar()).findByRole('heading', { level: 1, name: 'Gói thầu' })).toBeInTheDocument()
    expect(within(topBar()).getByRole('button', { name: /Đoàn Thị Linh/ })).toBeInTheDocument()
    expect(within(topBar()).getByRole('link', { name: 'Quản trị' })).toBeInTheDocument()
    expect(bottomBar()).toBeNull()
  })

  it('gives a package page the role\'s four tabs and Thêm at the bottom, the open one marked (R3-PHONE)', async () => {
    renderAt('/p1/kpi')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    const bar = bottomBar() as HTMLElement
    const links = within(bar).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Tổng quan', 'Tiến độ', 'KPI', 'Vật tư'])
    expect(links.map((l) => l.getAttribute('href'))).toEqual(
      ['tong-quan', 'tien-do', 'kpi', 'vat-tu'].map((t) => `${GT}/p1/${t}`),
    )
    expect(within(bar).getByRole('link', { name: 'KPI' })).toHaveAttribute('aria-current', 'page')
    expect(within(bar).getByRole('link', { name: 'Tổng quan' })).not.toHaveAttribute('aria-current')
    const more = within(bar).getByRole('button', { name: 'Thêm' })
    expect(more).toHaveAttribute('aria-haspopup', 'dialog')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).not.toHaveAttribute('aria-current')
  })

  it('gives a contractor Tiến độ, Nhân lực, Vật tư, Tổng quan and Thêm', async () => {
    role.value = 'contractor'
    renderAt('/p1/tien-do')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    const bar = bottomBar() as HTMLElement
    expect(within(bar).getAllByRole('link').map((l) => l.textContent)).toEqual(['Tiến độ', 'Nhân lực', 'Vật tư', 'Tổng quan'])
    expect(within(bar).getByRole('button', { name: 'Thêm' })).toBeInTheDocument()
  })

  it.each([
    ['contractor', ['Tiến độ', 'Nhân lực', 'Vật tư', 'Tổng quan'], ['KPI', 'Năng suất']],
    ['gs', ['Tiến độ', 'Nhân lực', 'Vật tư', 'Tổng quan'], ['KPI', 'Năng suất']],
    ['viewer', ['Tổng quan', 'Tiến độ', 'KPI', 'Vật tư'], ['Nhân lực', 'Năng suất']],
    ['storekeeper', ['Tổng quan', 'Tiến độ', 'KPI', 'Vật tư'], ['Nhân lực', 'Năng suất']],
  ] as const)('gives a %s its bar and, behind Thêm, only its other visible tabs (R8-ROLE-3)', async (r, barTabs, sheetTabs) => {
    role.value = r
    renderAt('/p1/tong-quan')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    const bar = bottomBar() as HTMLElement
    expect(within(bar).getAllByRole('link').map((l) => l.textContent)).toEqual([...barTabs])
    await userEvent.click(within(bar).getByRole('button', { name: 'Thêm' }))
    const sheet = await screen.findByRole('navigation', { name: 'Các mục khác' })
    expect(within(sheet).getAllByRole('link').map((l) => l.textContent)).toEqual([...sheetTabs])
    expect(document.body.textContent).not.toMatch(/Lịch sử|Cấu hình/)
  })

  it('opens the other tabs from Thêm in a sheet whose links close it', async () => {
    renderAt('/p1/tong-quan')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    const more = within(bottomBar() as HTMLElement).getByRole('button', { name: 'Thêm' })
    await userEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    const sheet = await screen.findByRole('navigation', { name: 'Các mục khác' })
    const links = within(sheet).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Nhân lực', 'Năng suất', 'Lịch sử', 'Cấu hình'])
    expect(links.map((l) => l.getAttribute('href'))).toEqual(
      ['nhan-luc', 'nang-suat', 'lich-su', 'cau-hinh'].map((t) => `${GT}/p1/${t}`),
    )
    await userEvent.click(within(sheet).getByRole('link', { name: 'Năng suất' }))
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Các mục khác' })).toBeNull())
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveAttribute('aria-current', 'page')
  })

  it('marks Thêm as the open page on a tab behind it, and that tab in the sheet', async () => {
    renderAt('/p1/cau-hinh/ban-ve/d1')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    const bar = bottomBar() as HTMLElement
    const more = within(bar).getByRole('button', { name: 'Thêm' })
    expect(more).toHaveAttribute('aria-current', 'page')
    for (const l of within(bar).getAllByRole('link')) expect(l).not.toHaveAttribute('aria-current')
    await userEvent.click(more)
    const sheet = await screen.findByRole('navigation', { name: 'Các mục khác' })
    expect(within(sheet).getByRole('link', { name: 'Cấu hình' })).toHaveAttribute('aria-current', 'page')
    expect(within(sheet).getByRole('link', { name: 'Lịch sử' })).not.toHaveAttribute('aria-current')
  })

  it('gives no bottom bar to a package page whose package was not found', async () => {
    renderAt('/chua-doc/tien-do')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Không tìm thấy trang' })
    expect(bottomBar()).toBeNull()
  })

  it('leads back to the list from inside a package', async () => {
    renderAt('/p1/tong-quan')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    expect(within(topBar()).getByRole('link', { name: 'Gói thầu' })).toHaveAttribute('href', GT)
    expect(within(topBar()).queryByRole('link', { name: 'Quản trị' })).toBeNull()
  })

  it('gives a contractor with several packages the way back to the list', async () => {
    role.value = 'contractor'
    countPackages.mockResolvedValue(2)
    renderAt('/p1/tien-do')
    expect(await within(topBar()).findByRole('link', { name: 'Gói thầu' })).toHaveAttribute('href', GT)
  })

  it('gives a contractor with one package no way back at all (GT-NAV-3)', async () => {
    role.value = 'contractor'
    countPackages.mockResolvedValue(1)
    renderAt('/p1/tien-do')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Sơn sàn (BB1)' })
    await waitFor(() => expect(countPackages).toHaveBeenCalled())
    await Promise.resolve()
    expect(within(topBar()).queryByRole('link')).toBeNull()
  })

  it('gives a contractor no back link on the list', async () => {
    role.value = 'contractor'
    renderAt('')
    await within(topBar()).findByRole('heading', { level: 1, name: 'Gói thầu' })
    expect(within(topBar()).queryByRole('link')).toBeNull()
  })
})
