import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import { asset, batch, issue, issueLine, masters, material, project, warehouse } from './issueFixtures'
import { IssuesScreen } from './IssuesScreen'

const api = vi.hoisted(() => ({
  listIssues: vi.fn(),
  listIssueLines: vi.fn(),
  listBatches: vi.fn(),
  listAssets: vi.fn(),
  cancelIssue: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({ ...api, vattuSignedUrls: async () => new Map() }))
const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: async () => {} }),
}))
const exportXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', async (original) => ({
  ...(await original<typeof import('../../../lib/vattu/export')>()),
  buildVtTableXlsx: (i: unknown) => exportXlsx(i),
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: () => {} }))
// The history import is T10's flow: here only whether it is offered, and with which spec.
vi.mock('../components/VtImportFlow', () => ({
  VtImportFlow: ({ spec }: { spec: { importText: string } }) => <button type="button">{spec.importText}</button>,
}))
vi.mock('../imports/importContext', () => ({ importContext: async () => ({ isAdmin: true }) }))

const SON = material('SON01', 'Lít', 'VTTH_SON', { name: 'Sơn lót' })
const KHOAN = material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' })
const AN = { employeeId: 'e1', profileId: null, name: 'An' }

beforeEach(() => {
  role.value = 'admin'
  vt.masters = masters({
    materials: [SON, KHOAN],
    projects: [project('LDV', 'Lạc Đà Vàng')],
    warehouses: [warehouse('Kho A')],
  })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listIssues.mockResolvedValue([
    issue('i1', 'p:LDV', '2026-12-01', { receiver: AN }),
    issue('i2', 'p:LDV', '2026-12-03', { editedAt: '2026-12-04T00:00:00Z' }),
    issue('i3', 'p:LDV', '2026-12-02', { cancelled: true, cancelReason: 'Nhập nhầm' }),
  ])
  api.listIssueLines.mockResolvedValue([
    issueLine('x1', 'i1', 1, SON.id, 2.5, {
      warehouseId: 'w:Kho A', batchId: 'b1', stockBefore: 10, stockAfter: 7.5, outsideBudget: true,
    }),
    issueLine('x2', 'i1', 2, KHOAN.id, 1, { warehouseId: 'w:Kho A', assetId: 'a:KH-01', stockBefore: 3, stockAfter: 2 }),
    issueLine('x4', 'i2', 1, SON.id, 4),
    issueLine('x7', 'i3', 1, SON.id, 3, { cancelled: true }),
  ])
  api.listBatches.mockResolvedValue([batch('b1', SON.id, 'L-01', '2027-03-31')])
  api.listAssets.mockResolvedValue([asset('KH-01', KHOAN.id, { status: 'issued' })])
  api.cancelIssue.mockResolvedValue(undefined)
  exportXlsx.mockReset()
  exportXlsx.mockResolvedValue(new Blob(['x']))
})

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>
}

function renderList() {
  return renderApp(
    <MemoryRouter initialEntries={['/vat-tu/cap-phat']}>
      <Routes>
        <Route path="/vat-tu/cap-phat" element={<IssuesScreen />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const row = (text: string) => screen.getByText(text).closest('tr') as HTMLElement

describe('IssuesScreen on a desktop (ISS-5)', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(1280)
  })
  afterEach(() => restore())

  it('lists one row per line: stock before and after, batch or Mã quản lý, Ngoài budget, Đã sửa, Đã huỷ', async () => {
    renderList()
    expect(await screen.findByText('L-01 · HSD 31/03/2027')).toBeInTheDocument()
    const x1 = row('L-01 · HSD 31/03/2027')
    for (const t of ['01/12/2026', 'Lạc Đà Vàng (LDV)', 'SON01', 'Sơn lót', '2,5', '10', '7,5', 'Kho A', 'An', 'Ngoài budget']) {
      expect(within(x1).getByText(t)).toBeInTheDocument()
    }
    expect(within(row('KH-01')).getByText('Máy khoan')).toBeInTheDocument()
    const href = (r: HTMLElement, name: string) => within(r).getByRole('link', { name }).getAttribute('href')
    expect(href(x1, 'SON01')).toBe('/vat-tu/truy-xuat?code=SON01')
    expect(href(x1, 'L-01 · HSD 31/03/2027')).toBe('/vat-tu/truy-xuat?batch=L-01&code=SON01')
    expect(href(x1, 'Lạc Đà Vàng (LDV)')).toBe('/vat-tu/truy-xuat?project=LDV')
    expect(href(row('KH-01'), 'KH-01')).toBe('/vat-tu/truy-xuat?asset=KH-01')
    expect(within(row('03/12/2026')).getByText('Đã sửa')).toBeInTheDocument()
    expect(within(row('02/12/2026')).getByText('Đã huỷ')).toBeInTheDocument()
    // Who recorded it and when (final review M-1).
    expect(within(x1).getByText('Linh')).toBeInTheDocument()
    expect(within(x1).getByText('07:00 01/12/2026')).toBeInTheDocument()
  })

  it('gives the reason of a cancel on its Đã huỷ pill', async () => {
    renderList()
    await screen.findByText('KH-01')
    await userEvent.hover(within(row('02/12/2026')).getByText('Đã huỷ'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Lý do huỷ: Nhập nhầm')
  })

  it('exports the rows the filters show', async () => {
    renderList()
    await screen.findByText('KH-01')
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã, tên, mã quản lý' }), 'khoan')
    await waitFor(() => expect(screen.queryByText('L-01 · HSD 31/03/2027')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(exportXlsx).toHaveBeenCalledTimes(1))
    const arg = exportXlsx.mock.calls[0][0] as {
      rows: Array<{ key: string }>
      columns: Array<{ header: string; value: (r: unknown) => unknown }>
    }
    expect(arg.rows.map((r) => r.key)).toEqual(['x2'])
    expect(arg.columns.map((c) => c.header)).toContain('Tồn trước')
    const value = (h: string) => arg.columns.find((c) => c.header === h)?.value(arg.rows[0])
    expect([value('Người ghi'), value('Ghi lúc')]).toEqual(['Linh', '07:00 01/12/2026'])
  })

  it('lets the admin cancel an issue with a reason (ISS-4)', async () => {
    renderList()
    await screen.findByText('KH-01')
    await userEvent.click(within(row('KH-01')).getByRole('button', { name: 'Huỷ phiếu' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Huỷ phiếu cấp phát ngày 01/12/2026?')).toBeInTheDocument()
    expect(within(dialog).getByText('Tài sản đã cấp trở về kho đã xuất')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ phiếu' }))
    expect(await within(dialog).findByText('Cần nhập lý do huỷ')).toBeInTheDocument()
    expect(api.cancelIssue).not.toHaveBeenCalled()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Lý do huỷ' }), 'Nhập nhầm')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ phiếu' }))
    await waitFor(() => expect(api.cancelIssue).toHaveBeenCalledWith('i1', 'Nhập nhầm'))
    expect(await screen.findByText('Đã huỷ phiếu cấp phát ngày 01/12/2026')).toBeInTheDocument()
    expect(api.listIssues).toHaveBeenCalledTimes(2)
  })

  it('shows a refused cancel inside the dialog', async () => {
    api.cancelIssue.mockRejectedValue(new Error('Tài sản đã hoàn trả, huỷ phiếu trả trước'))
    renderList()
    await screen.findByText('KH-01')
    await userEvent.click(within(row('KH-01')).getByRole('button', { name: 'Huỷ phiếu' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Lý do huỷ' }), 'Sai')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ phiếu' }))
    expect(await within(dialog).findByText('Tài sản đã hoàn trả, huỷ phiếu trả trước')).toBeInTheDocument()
  })

  it('opens the edit of an issue for the admin, never of a cancelled one', async () => {
    renderList()
    await screen.findByText('KH-01')
    expect(within(row('02/12/2026')).queryByRole('button', { name: 'Sửa phiếu' })).toBeNull()
    await userEvent.click(within(row('KH-01')).getByRole('button', { name: 'Sửa phiếu' }))
    expect(await screen.findByTestId('where')).toHaveTextContent('/vat-tu/cap-phat/i1/sua')
  })

  it('offers the admin the history import', async () => {
    renderList()
    expect(await screen.findByRole('button', { name: 'Nhập lịch sử cấp phát' })).toBeInTheDocument()
  })

  it('lets the Thủ kho create an issue, not edit, cancel or import one', async () => {
    role.value = 'storekeeper'
    renderList()
    await screen.findByText('KH-01')
    expect(screen.queryByRole('button', { name: 'Sửa phiếu' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Huỷ phiếu' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Nhập lịch sử cấp phát' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Tạo phiếu cấp phát' }))
    expect(await screen.findByTestId('where')).toHaveTextContent('/vat-tu/cap-phat/moi')
  })

  it.each(['gs', 'viewer'] as const)('gives a %s no write control, only the export (AC-2)', async (r) => {
    role.value = r
    renderList()
    await screen.findByText('KH-01')
    for (const name of ['Tạo phiếu cấp phát', 'Sửa phiếu', 'Huỷ phiếu', 'Nhập lịch sử cấp phát']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
  })
})

describe('IssuesScreen on a phone', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(390)
  })
  afterEach(() => restore())

  it('puts the filters in the Bộ lọc sheet and keeps the create action', async () => {
    role.value = 'storekeeper'
    renderList()
    await screen.findByText('KH-01')
    expect(screen.getByRole('button', { name: /Bộ lọc/ })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Tìm mã, tên, mã quản lý' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Tạo phiếu cấp phát' })).toBeInTheDocument()
  })
})
