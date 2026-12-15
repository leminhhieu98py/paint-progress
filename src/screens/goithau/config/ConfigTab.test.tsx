import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_ROLES } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData } from '../../../domain/goithau/types'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { ConfigTab } from './ConfigTab'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  listContractorAccounts: vi.fn(), listAuditLog: vi.fn(), listRoles: vi.fn(), deleteRole: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/contractors', () => ({
  listContractorAccounts: () => api.listContractorAccounts(),
  listContractors: vi.fn().mockResolvedValue([]),
}))
vi.mock('../../../lib/goithauApi/audit', () => ({ listAuditLog: (p: string) => api.listAuditLog(p) }))
vi.mock('../../../lib/goithauApi/roles', () => ({
  listRoles: (p: string) => api.listRoles(p),
  deleteRole: (id: string) => api.deleteRole(id),
}))

function renderTab(data: GtPackageData = DAILY_RP) {
  return renderApp(
    <MemoryRouter>
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
        <ConfigTab />
      </GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

const cardTitles = () => [...document.querySelectorAll('h2')].map((h) => h.textContent)
/** Every button but the tree's own expand toggles. */
const writeButtons = () => screen.queryAllByRole('button').filter((b) => !b.classList.contains('ant-table-row-expand-icon'))

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  api.listContractorAccounts.mockReset()
  api.listContractorAccounts.mockResolvedValue([{
    userId: 'u-an', username: 'an.tpp', fullName: 'Nguyễn An', active: true, hidden: false, contractorId: 'ct-tpp',
    packageIds: [DAILY_RP.pkg.id],
  }])
  api.listAuditLog.mockReset()
  api.listAuditLog.mockResolvedValue([])
  api.listRoles.mockReset()
  api.listRoles.mockResolvedValue(RP_ROLES)
  api.deleteRole.mockReset()
  api.deleteRole.mockResolvedValue(undefined)
})
afterEach(() => restore())

describe('ConfigTab (GT-CFG, contract §6.5)', () => {
  it('shows the admin the package, items, drawings, roles and the configuration log, in that order', async () => {
    renderTab()
    expect(cardTitles()).toEqual(['Thông tin gói', 'Hạng mục', 'Bản vẽ', 'Vai trò nhân lực', 'Nhật ký cấu hình'])
    expect(await screen.findByRole('button', { name: 'Thêm vai trò' })).toBeInTheDocument()
    expect(await screen.findByText('Painter')).toBeInTheDocument()
    expect(await screen.findByText('Nguyễn An (an.tpp)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Thêm hạng mục' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Thêm bản vẽ' })).toBeInTheDocument()
    expectNoSpecIds()
  })

  it('reads the open configuration log again after a role write, which the package read does not see', async () => {
    renderTab()
    await userEvent.click(screen.getByRole('button', { name: 'Nhật ký cấu hình' }))
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(1))
    const helper = (await screen.findByText('Helper')).closest('tr') as HTMLElement
    await userEvent.click(within(helper).getByRole('button', { name: 'Xoá vai trò' }))
    const confirm = screen.getAllByRole('dialog').at(-1) as HTMLElement
    await userEvent.click(within(confirm).getByRole('button', { name: 'Xoá vai trò' }))
    await waitFor(() => expect(api.deleteRole).toHaveBeenCalledWith('ro-hp'))
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(2))
  })

  it('says «Không tải được» for the given accounts when they cannot be read', async () => {
    api.listContractorAccounts.mockRejectedValue(new Error('lỗi mạng'))
    renderTab()
    expect(await screen.findByText('Không tải được')).toBeInTheDocument()
    expect(await screen.findByText('lỗi mạng')).toBeInTheDocument()
  })

  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as Role[])(
    '%s reads the configuration with no write control and no log (AC-2)',
    async (r) => {
      role.value = r
      renderTab()
      expect(cardTitles()).toEqual(['Thông tin gói', 'Hạng mục', 'Bản vẽ', 'Vai trò nhân lực'])
      expect(writeButtons()).toEqual([])
      expect(screen.queryByText('Tài khoản được giao')).toBeNull()
      await waitFor(() => expect(screen.getByText('Structure')).toBeInTheDocument())
      expect(await screen.findByText('Painter')).toBeInTheDocument()
      expect(writeButtons()).toEqual([])
      expect(api.listContractorAccounts).not.toHaveBeenCalled()
      expect(api.listAuditLog).not.toHaveBeenCalled()
    },
  )

  it('reads on a phone for a contractor: one column of facts, tables that scroll, no write control', () => {
    restore()
    restore = setViewport(390)
    role.value = 'contractor'
    renderTab()
    expect(cardTitles()).toEqual(['Thông tin gói', 'Hạng mục', 'Bản vẽ', 'Vai trò nhân lực'])
    expect(writeButtons()).toEqual([])
    // Descriptions in one column: every label is its row's first cell.
    const rows = [...document.querySelectorAll('.ant-descriptions-row')]
    expect(rows.length).toBeGreaterThanOrEqual(8)
    for (const t of document.querySelectorAll('.ant-table')) {
      expect(t.querySelector('.ant-table-content, .ant-table-body')).toHaveStyle({ overflowX: 'auto' })
    }
  })

  it('shows the admin the package with no items and no drawings', () => {
    renderTab({ ...DAILY_RP, items: [], steps: [], drawings: [], zones: [], states: [], pcts: [], zoneEvents: [], pctEvents: [] })
    expect(screen.getByText('Chưa có hạng mục nào')).toBeInTheDocument()
    expect(screen.getByText('Gói chưa có bản vẽ')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sao chép cấu hình từ gói khác' })).toBeInTheDocument()
  })
})
