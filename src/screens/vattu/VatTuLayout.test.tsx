import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../auth/AuthProvider'
import { APP_BASE_PATH } from '../../config'
import { COPYRIGHT } from '../../test/copy'
import { setViewport } from '../../test/viewport'
import { VatTuApp } from './VatTuApp'

const signOut = vi.hoisted(() => vi.fn())
const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({
    profile: { id: 'u1', username: 'linh', fullName: 'Đoàn Thị Linh', role: role.value, active: true },
    signOut,
  }),
}))

const VT = `${APP_BASE_PATH}/vat-tu`

function renderAt(path: string) {
  return render(
    <AntApp>
      <MemoryRouter initialEntries={[`${VT}${path}`]}>
        <Routes>
          <Route path={`${VT}/*`} element={<VatTuApp />} />
          <Route path="*" element={<div>ngoài Vật tư</div>} />
        </Routes>
      </MemoryRouter>
    </AntApp>,
  )
}

const menuLabels = () => screen.getAllByRole('menuitem').map((i) => i.textContent)
const bottomBar = () => screen.getByRole('navigation', { name: 'Điều hướng' })

let restore: () => void = () => {}
beforeEach(() => {
  role.value = 'admin'
  signOut.mockReset()
})
afterEach(() => restore())

describe('VatTuLayout on a desktop (VT-NAV-1)', () => {
  beforeEach(() => {
    restore = setViewport(1280)
  })

  it('gives the admin a sider of every section, linked under /vat-tu, and no bottom bar', async () => {
    renderAt('')
    expect(await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })).toBeInTheDocument()
    expect(menuLabels()).toEqual([
      'Tổng quan', 'Truy xuất', 'Tồn kho', 'Cấp phát', 'Tài sản & Hoàn trả', 'Nhận hàng & Nhập kho', 'Đề xuất mua',
      'Budget', 'Dự án', 'Danh mục', 'Phân tích', 'Cấu hình',
    ])
    expect(screen.getByRole('link', { name: 'Tổng quan' })).toHaveAttribute('href', VT)
    expect(screen.getByRole('link', { name: 'Tồn kho' })).toHaveAttribute('href', `${VT}/ton-kho`)
    expect(screen.getByRole('link', { name: 'Cấu hình' })).toHaveAttribute('href', `${VT}/cau-hinh`)
    expect(screen.queryByRole('navigation', { name: 'Điều hướng' })).toBeNull()
  })

  it('leads the admin back to Quản trị above the menu, and names the role in the footer', async () => {
    renderAt('')
    await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })
    expect(screen.getByRole('link', { name: 'Quản trị' })).toHaveAttribute('href', `${APP_BASE_PATH}/admin/projects`)
    expect(screen.getByText('Đoàn Thị Linh')).toBeInTheDocument()
    expect(screen.getByText('Quản trị viên')).toBeInTheDocument()
  })

  it.each([
    ['gs', 'GS', APP_BASE_PATH || '/'],
    ['viewer', 'Visitor', `${APP_BASE_PATH}/gs`],
  ] as const)('leads a %s back to Dự án, their home, and hides Cấu hình', async (r, label, home) => {
    role.value = r
    renderAt('')
    await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })
    expect(menuLabels()).not.toContain('Cấu hình')
    const hrefs = screen.getAllByRole('link', { name: 'Dự án' }).map((l) => l.getAttribute('href'))
    expect(hrefs.sort()).toEqual([home, `${VT}/du-an`].sort())
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('gives the Thủ kho no back link: Vật tư is home', async () => {
    role.value = 'storekeeper'
    renderAt('')
    await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })
    expect(screen.queryByRole('link', { name: 'Quản trị' })).toBeNull()
    expect(screen.getAllByRole('link', { name: 'Dự án' })).toHaveLength(1)
    expect(screen.getByText('Thủ kho')).toBeInTheDocument()
  })

  it('marks the section of a sub-page', async () => {
    renderAt('/ton-kho/chuyen')
    expect(await screen.findByRole('heading', { level: 1, name: 'Chuyển kho' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /Tồn kho/ })).toHaveClass('ant-menu-item-selected')
  })

  it('signs out after the confirm', async () => {
    signOut.mockResolvedValue(undefined)
    renderAt('')
    await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })
    await userEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đăng xuất' }))
    expect(signOut).toHaveBeenCalledOnce()
  })

  it('ends the page with the copyright line', async () => {
    renderAt('/danh-muc')
    await screen.findByRole('heading', { level: 1, name: 'Danh mục' })
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })
})

describe('VatTuLayout on a phone (VT-NAV-1, VT-NAV-3)', () => {
  beforeEach(() => {
    restore = setViewport(390)
  })

  it('gives a writer a bottom bar of Cấp phát, Nhập kho, Tồn kho, Truy xuất and Thêm', async () => {
    role.value = 'storekeeper'
    renderAt('/cap-phat')
    expect(await screen.findByRole('heading', { level: 1, name: 'Cấp phát' })).toBeInTheDocument()
    expect(screen.queryByRole('menu')).toBeNull()
    const bar = bottomBar()
    expect(bar).toHaveStyle({ position: 'fixed', bottom: '0px' })
    expect(within(bar).getAllByRole('link').map((l) => l.textContent)).toEqual(['Cấp phát', 'Nhập kho', 'Tồn kho', 'Truy xuất'])
    expect(within(bar).getByRole('link', { name: 'Nhập kho' })).toHaveAttribute('href', `${VT}/nhap-kho`)
    expect(within(bar).getByRole('link', { name: 'Cấp phát' })).toHaveAttribute('aria-current', 'page')
    expect(within(bar).getByRole('button', { name: 'Thêm' })).toBeInTheDocument()
    // The page's own line, once its chunk is in (the bar titles the section before).
    expect(await screen.findByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('lists the other sections in the Thêm sheet, and goes there', async () => {
    renderAt('/cap-phat')
    await screen.findByRole('heading', { level: 1, name: 'Cấp phát' })
    await userEvent.click(within(bottomBar()).getByRole('button', { name: 'Thêm' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getAllByRole('link').map((l) => l.textContent)).toEqual([
      'Tổng quan', 'Tài sản & Hoàn trả', 'Đề xuất mua', 'Budget', 'Dự án', 'Danh mục', 'Phân tích', 'Cấu hình',
    ])
    await userEvent.click(within(sheet).getByRole('link', { name: 'Budget' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Budget' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(bottomBar()).getByRole('button', { name: 'Thêm' })).toHaveAttribute('aria-current', 'page')
  })

  it.each(['gs', 'viewer'] as const)('gives a %s Tổng quan, Tồn kho, Truy xuất and Thêm, and Dự án back in the top bar', async (r) => {
    role.value = r
    renderAt('')
    const title = await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })
    expect(within(bottomBar()).getAllByRole('link').map((l) => l.textContent)).toEqual(['Tổng quan', 'Tồn kho', 'Truy xuất'])
    const header = title.closest('header') as HTMLElement
    expect(within(header).getByRole('link', { name: 'Dự án' })).toBeInTheDocument()
  })

  it('has no back link in the Thủ kho top bar, and the account at its end', async () => {
    role.value = 'storekeeper'
    renderAt('/ton-kho')
    const header = (await screen.findByRole('heading', { level: 1, name: 'Tồn kho' })).closest('header') as HTMLElement
    expect(within(header).queryByRole('link')).toBeNull()
    expect(within(header).getByRole('button', { name: 'Đoàn Thị Linh (linh)' })).toBeInTheDocument()
  })

  it('titles the top bar with the page, a sub-page included', async () => {
    renderAt('/nhap-kho/nhan-hang')
    expect(await screen.findByRole('heading', { level: 1, name: 'Nhận hàng' })).toBeInTheDocument()
    expect(within(bottomBar()).getByRole('link', { name: 'Nhập kho' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('VatTuApp gates', () => {
  beforeEach(() => {
    restore = setViewport(1280)
  })

  it.each([
    ['gs', '/cau-hinh'],
    ['viewer', '/ton-kho/ton-dau'],
    ['storekeeper', '/ton-kho/ton-dau'],
    ['storekeeper', '/cau-hinh'],
    ['gs', '/cap-phat/moi'],
    ['viewer', '/hoan-tra/tra'],
    ['storekeeper', '/cap-phat/i1/sua'],
    ['admin', '/khong-co'],
  ] as const)('gives a %s at %s the not-found page, home to Vật tư', async (r, path) => {
    role.value = r
    renderAt(path)
    expect(await screen.findByText('Không tìm thấy trang')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Về trang chính' })).toHaveAttribute('href', VT)
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it.each([
    ['storekeeper', '/ton-kho/chuyen', 'Chuyển kho'],
    ['storekeeper', '/cap-phat/moi', 'Phiếu cấp phát'],
    ['storekeeper', '/hoan-tra/tra', 'Hoàn trả'],
    ['storekeeper', '/nhap-kho/nhap-khac', 'Nhập khác'],
    ['admin', '/ton-kho/ton-dau', 'Tồn đầu'],
    ['admin', '/cap-phat/i1/sua', 'Phiếu cấp phát'],
    ['viewer', '/truy-xuat', 'Truy xuất'],
    ['gs', '/phan-tich', 'Phân tích'],
  ] as const)('opens %s at %s', async (r, path, title) => {
    role.value = r
    renderAt(path)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  })
})
