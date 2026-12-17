import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_ROLES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { roleDefaultColor } from '../../../domain/goithau/colors'
import { GT_MSG } from '../../../domain/goithau/messages'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { RolesCard } from './RolesCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ listRoles: vi.fn(), saveRole: vi.fn(), reorderRoles: vi.fn(), deleteRole: vi.fn() }))
vi.mock('../../../lib/goithauApi/roles', () => ({
  listRoles: (p: string) => api.listRoles(p),
  saveRole: (input: unknown) => api.saveRole(input),
  reorderRoles: (p: string, ids: string[]) => api.reorderRoles(p, ids),
  deleteRole: (id: string) => api.deleteRole(id),
}))

const PKG_ID = DAILY_RP.pkg.id

function renderCard(pkg = DAILY_RP.pkg) {
  const data = { ...DAILY_RP, pkg }
  return renderApp(
    <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
      <RolesCard />
    </GtPackageContext.Provider>,
  )
}

const card = () => screen.getByRole('heading', { name: 'Vai trò nhân lực' }).closest('.pp-card') as HTMLElement ?? document.body
const bodyRows = () => [...document.querySelectorAll<HTMLElement>('.ant-table-tbody tr.ant-table-row')]
const names = () => bodyRows().map((r) => r.querySelectorAll('td')[role.value === 'admin' ? 1 : 0].textContent)
const writeButtons = () => screen.queryAllByRole('button')
const lastDialog = () => screen.getAllByRole('dialog').at(-1) as HTMLElement

/** Drags the row at `from` onto the row at `to`, as a mouse would. */
function drag(from: number, to: number) {
  const rows = bodyRows()
  fireEvent.dragStart(rows[from])
  fireEvent.dragOver(rows[to])
  fireEvent.drop(rows[to])
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  for (const fn of Object.values(api)) fn.mockReset()
  api.listRoles.mockResolvedValue(RP_ROLES)
  api.saveRole.mockResolvedValue('ro-new')
  api.reorderRoles.mockResolvedValue(undefined)
  api.deleteRole.mockResolvedValue(undefined)
})
afterEach(() => restore())

describe('RolesCard (GT-MP-1)', () => {
  it('lists the package\'s roles in order with kind and status badges and a count', async () => {
    renderCard()
    await waitFor(() => expect(names()).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter', 'Helper']))
    expect(api.listRoles).toHaveBeenCalledWith(PKG_ID)
    const headers = [...document.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
    expect(headers).toEqual(['Kéo để sắp xếp', 'Vai trò', 'Màu', 'Loại', 'Trạng thái', 'Thao tác'])
    const first = bodyRows()[0]
    expect(within(first).getByText('Gián tiếp')).toBeInTheDocument()
    expect(within(first).getByText('Đang dùng')).toBeInTheDocument()
    expect(within(bodyRows()[3]).getByText('Trực tiếp')).toBeInTheDocument()
    expect(within(card()).getByText('6')).toBeInTheDocument()
    expect(within(card()).getByText('vai trò')).toBeInTheDocument()
    expect(document.querySelector('.ant-pagination')).toBeNull()
    expectNoSpecIds()
  })

  it('reads the roles again when the package is read again (a copied configuration copies roles)', async () => {
    const card = (data: typeof DAILY_RP) => (
      <AntApp>
        <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
          <RolesCard />
        </GtPackageContext.Provider>
      </AntApp>
    )
    const view = render(card(DAILY_RP))
    await waitFor(() => expect(api.listRoles).toHaveBeenCalledTimes(1))
    view.rerender(card({ ...DAILY_RP }))
    await act(async () => {})
    expect(api.listRoles).toHaveBeenCalledTimes(1)
    view.rerender(card({ ...DAILY_RP, steps: [...DAILY_RP.steps] }))
    await waitFor(() => expect(api.listRoles).toHaveBeenCalledTimes(2))
  })

  it('shows each role\'s colour as a dot in the centred «Màu» column, the stored one or its palette default (R8-MP-4)', async () => {
    api.listRoles.mockResolvedValue([{ ...RP_ROLES[0], color: '#ff8800' }, ...RP_ROLES.slice(1)])
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    const dot = (row: HTMLElement, name: string) => within(row).getByRole('img', { name: `Màu của ${name}` })
    expect(dot(bodyRows()[0], 'Foreman')).toHaveStyle({ background: '#ff8800' })
    expect(dot(bodyRows()[4], 'Painter')).toHaveStyle({ background: roleDefaultColor(5) })
    expect(dot(bodyRows()[4], 'Painter').closest('td')).toHaveStyle({ textAlign: 'center' })
  })

  it('shows «Chưa có vai trò nào» for a package without roles', async () => {
    api.listRoles.mockResolvedValue([])
    renderCard()
    expect(await screen.findByText('Chưa có vai trò nào')).toBeInTheDocument()
  })

  it('says why the roles could not be read', async () => {
    api.listRoles.mockRejectedValue(new Error('Mất kết nối'))
    renderCard()
    expect(await screen.findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
  })

  it('adds a role and reads the list again', async () => {
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm vai trò' }))
    expect(lastDialog()).toHaveTextContent('Thêm vai trò')
    await userEvent.type(within(lastDialog()).getByRole('textbox', { name: 'Tên vai trò' }), 'Scaffolder')
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Lưu' }))
    // An untouched colour goes as null: the server colours the role by the seq it really gets.
    await waitFor(() => expect(api.saveRole).toHaveBeenCalledWith({
      id: null, packageId: PKG_ID, name: 'Scaffolder', kind: 'direct', active: true, color: null,
    }))
    await waitFor(() => expect(api.listRoles).toHaveBeenCalledTimes(2))
  })

  it('offers a new role the palette colour after the highest seq, gaps and inactive roles included', async () => {
    api.listRoles.mockResolvedValue([
      RP_ROLES[0], { ...RP_ROLES[1], active: false }, { ...RP_ROLES[4], active: false },
    ])
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm vai trò' }))
    expect(within(lastDialog()).getByRole('textbox', { name: 'Mã màu · Màu' })).toHaveValue(roleDefaultColor(6))
  })

  it('offers «Thêm vai trò» only once the roles are read', async () => {
    let finish!: (rows: typeof RP_ROLES) => void
    api.listRoles.mockReturnValue(new Promise((res) => { finish = res }))
    renderCard()
    expect(screen.queryByRole('button', { name: 'Thêm vai trò' })).toBeNull()
    finish(RP_ROLES)
    expect(await screen.findByRole('button', { name: 'Thêm vai trò' })).toBeInTheDocument()
  })

  it('edits a role from its row', async () => {
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    await userEvent.click(within(bodyRows()[4]).getByRole('button', { name: 'Sửa vai trò' }))
    expect(within(lastDialog()).getByRole('textbox', { name: 'Tên vai trò' })).toHaveValue('Painter')
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveRole).toHaveBeenCalledWith({
      id: 'ro-pt', packageId: PKG_ID, name: 'Painter', kind: 'direct', active: true, color: roleDefaultColor(5),
    }))
    await waitFor(() => expect(api.listRoles).toHaveBeenCalledTimes(2))
  })

  it('deletes a role after a confirmation, then reads the list again', async () => {
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    await userEvent.click(within(bodyRows()[5]).getByRole('button', { name: 'Xoá vai trò' }))
    const confirm = lastDialog()
    expect(confirm).toHaveTextContent('Xoá vai trò «Helper»?')
    expect(confirm).toHaveTextContent('Không hoàn tác được')
    expect(api.deleteRole).not.toHaveBeenCalled()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Xoá vai trò' }))
    await waitFor(() => expect(api.deleteRole).toHaveBeenCalledWith('ro-hp'))
    expect(await screen.findByText('Đã xoá vai trò Helper')).toBeInTheDocument()
    await waitFor(() => expect(api.listRoles).toHaveBeenCalledTimes(2))
  })

  it('shows the server\'s refusal to delete a role with headcounts as is', async () => {
    api.deleteRole.mockRejectedValue(new Error(GT_MSG.roleHasHeadcounts))
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    await userEvent.click(within(bodyRows()[3]).getByRole('button', { name: 'Xoá vai trò' }))
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Xoá vai trò' }))
    expect(await screen.findByText(GT_MSG.roleHasHeadcounts)).toBeInTheDocument()
    expect(api.listRoles).toHaveBeenCalledTimes(1)
  })

  it('offers no delete of the package\'s last role, and says why', async () => {
    api.listRoles.mockResolvedValue([RP_ROLES[0]])
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(1))
    const del = within(bodyRows()[0]).getByRole('button', { name: 'Xoá vai trò' })
    expect(del).toBeDisabled()
    await userEvent.hover(del.parentElement as HTMLElement)
    expect(await screen.findByText('Gói phải còn ít nhất một vai trò')).toBeInTheDocument()
  })

  it('saves a new order on drop with the whole set, showing it at once', async () => {
    let finish!: () => void
    api.reorderRoles.mockReturnValue(new Promise<void>((res) => { finish = res }))
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    drag(5, 0)
    expect(names()).toEqual(['Helper', 'Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter'])
    expect(api.reorderRoles).toHaveBeenCalledWith(PKG_ID, ['ro-hp', 'ro-fm', 'ro-qc', 'ro-sv', 'ro-bl', 'ro-pt'])
    finish()
    await waitFor(() => expect(api.listRoles).toHaveBeenCalledTimes(2))
  })

  it('says a refused reorder and reads the stored order again', async () => {
    api.reorderRoles.mockRejectedValue(new Error(GT_MSG.rolesChanged))
    renderCard()
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    drag(0, 2)
    expect(await screen.findByText(GT_MSG.rolesChanged)).toBeInTheDocument()
    await waitFor(() => expect(api.listRoles).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(names()).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter', 'Helper']))
  })

  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as Role[])('%s reads the roles with no control at all (AC-2)', async (r) => {
    role.value = r
    renderCard()
    await waitFor(() => expect(names()).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter', 'Helper']))
    expect(writeButtons()).toEqual([])
    const headers = [...document.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
    expect(headers).toEqual(['Vai trò', 'Màu', 'Loại', 'Trạng thái'])
    for (const row of bodyRows()) expect(row).not.toHaveAttribute('draggable', 'true')
    drag(5, 0)
    expect(api.reorderRoles).not.toHaveBeenCalled()
  })

  it('reads on a phone for a contractor: the name column fixed, the table scrolls', async () => {
    restore()
    restore = setViewport(390)
    role.value = 'contractor'
    renderCard({ ...DAILY_RP.pkg, status: 'done' })
    await waitFor(() => expect(bodyRows()).toHaveLength(6))
    expect(writeButtons()).toEqual([])
    expect(bodyRows()[0].querySelector('td')).toHaveClass('ant-table-cell-fix-left')
    expect(document.querySelector('.ant-table-content, .ant-table-body')).toHaveStyle({ overflowX: 'auto' })
  })
})
