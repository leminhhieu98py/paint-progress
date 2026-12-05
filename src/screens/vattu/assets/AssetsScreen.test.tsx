import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { SETTINGS, makeContext, material, project, warehouse } from '../../../domain/vattu/__fixtures__/context'
import type { VtMasters } from '../vtMasters'
import { COPYRIGHT } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { asset, event, issued, ret } from './assetFixtures'
import { AssetsScreen } from './AssetsScreen'

const api = vi.hoisted(() => ({
  listAssets: vi.fn(),
  listAssetEvents: vi.fn(),
  listReturns: vi.fn(),
  saveAsset: vi.fn(),
  deactivateAsset: vi.fn(),
  repairDone: vi.fn(),
  disposeAsset: vi.fn(),
  cancelReturn: vi.fn(),
  uploadVattuFile: vi.fn(),
  setReturnFile: vi.fn(),
  vattuSignedUrls: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({ ...api, repairFilePath: (id: string, ext: string) => `repairs/${id}.${ext}` }))
const importContext = vi.hoisted(() => vi.fn())
vi.mock('../imports/importContext', () => ({ importContext: (...a: unknown[]) => importContext(...a) }))
const importFlow = vi.hoisted(() => ({ ctx: null as unknown }))
vi.mock('../components/VtImportFlow', () => ({
  VtImportFlow: ({ ctx }: { ctx: unknown }) => {
    importFlow.ctx = ctx
    return <button type="button">Nhập Tài sản</button>
  },
}))
const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null, reload: vi.fn() }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: vt.reload }),
}))
const buildXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', async (original) => ({
  ...(await original<typeof import('../../../lib/vattu/export')>()),
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: () => {} }))

const ASSETS = [
  asset('MQL-03', { materialId: 'm:KHOAN', name: 'Máy khoan', model: 'GSB 13', maker: 'Bosch' }),
  issued('MQL-01', 'Nguyễn Văn An', 'p:LDV', { materialId: 'm:KHOAN', name: 'Máy khoan 1', returnDueOn: '2026-12-01' }),
  issued('MQL-02', 'Trần Bình', 'p:LDV', { name: 'Tời điện' }),
  asset('MQL-04', { status: 'repair', warehouseId: 'w:Kho B', name: 'Máy mài' }),
  asset('MQL-05', { status: 'disposed', warehouseId: null, name: 'Máy cắt' }),
  asset('MQL-06', { active: false }),
]
const EVENTS = [
  event('e1', 'a:MQL-04', 'register', '2026-11-01', { warehouseId: 'w:Kho A' }),
  event('e2', 'a:MQL-04', 'issue', '2026-11-02', { projectId: 'p:LDV', personName: 'Trần Bình' }),
  event('e3', 'a:MQL-04', 'return', '2026-12-03', { warehouseId: 'w:Kho B', personName: 'Trần Bình', refReturnId: 'r2' }),
]
const RETURNS = [
  ret('r1', 'a:MQL-03', '2026-12-02', 'good', { projectId: 'p:LDV' }),
  ret('r2', 'a:MQL-04', '2026-12-03', 'damaged', {
    damageNote: 'Gãy chổi than', repairSlipNo: 'SC-9', repairFilePath: 'repairs/r2.pdf', warehouseId: 'w:Kho B',
  }),
  ret('r3', 'a:MQL-05', '2026-12-04', 'disposed'),
  ret('r4', 'a:MQL-01', '2026-11-25', 'damaged', { damageNote: 'Mẻ mũi', repairSlipNo: 'SC-4' }),
]

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

function renderScreen() {
  return renderApp(
    <MemoryRouter initialEntries={['/vat-tu/hoan-tra']}>
      <Routes>
        <Route path="/vat-tu/hoan-tra" element={<AssetsScreen />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const bodyRows = () => [...document.querySelectorAll('.ant-tabs-tabpane-active .ant-table-tbody tr.ant-table-row')] as HTMLElement[]
const codes = () => bodyRows().map((r) => r.querySelectorAll('td')[0]?.textContent)
const rowOf = (code: string) => bodyRows().find((r) => r.textContent?.includes(code)) as HTMLElement

let restore = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  restore = setViewport(1280)
  role.value = 'admin'
  vt.masters = {
    settings: SETTINGS,
    materials: [material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' }), material('SON', 'Lít', 'VTTH_SON')],
    projects: [project('LDV', { name: 'Lạc Đà Vàng' })],
    warehouses: [warehouse('Kho A'), warehouse('Kho B')],
    locations: [],
    usageLocations: [],
    people: [],
  }
  vt.reload.mockReset().mockResolvedValue(undefined)
  for (const fn of Object.values(api)) fn.mockReset()
  api.listAssets.mockResolvedValue(ASSETS)
  api.listAssetEvents.mockResolvedValue(EVENTS)
  api.listReturns.mockResolvedValue(RETURNS)
  api.vattuSignedUrls.mockImplementation(async (paths: string[]) => new Map(paths.map((p) => [p, `https://s.test/${p}`])))
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  importContext.mockReset().mockImplementation(async () => makeContext({ people: [] }))
  importFlow.ctx = null
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('AssetsScreen (VT-AST)', () => {
  it('lists the active assets by Mã quản lý with status, holder, project, place and overdue Hạn trả', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toEqual(['MQL-01', 'MQL-02', 'MQL-03', 'MQL-04', 'MQL-05']))
    const first = rowOf('MQL-01')
    expect(within(first).getByText('Đang cấp')).toBeInTheDocument()
    expect(within(first).getByText('Nguyễn Văn An')).toBeInTheDocument()
    expect(within(first).getByText('Lạc Đà Vàng (LDV)')).toBeInTheDocument()
    expect(within(first).getByText('01/12/2026')).toBeInTheDocument()
    expect(within(first).getByText('Quá hạn 4 ngày')).toBeInTheDocument()
    expect(within(first).getByRole('link', { name: 'MQL-01' })).toHaveAttribute('href', '/vat-tu/truy-xuat?asset=MQL-01')
    expect(within(first).getByRole('link', { name: 'Lạc Đà Vàng (LDV)' })).toHaveAttribute('href', '/vat-tu/truy-xuat?project=LDV')
    expect(within(rowOf('MQL-04')).getByText('Chờ sửa')).toBeInTheDocument()
    expect(within(rowOf('MQL-05')).getByText('Đã thanh lý')).toBeInTheDocument()
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it.each(['gs', 'viewer'] as const)('gives a %s no write control, but the history and the export (AC-2)', async (r) => {
    role.value = r
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    for (const name of ['Thêm tài sản', 'Hoàn trả', 'Sửa tài sản', 'Sửa xong', 'Thanh lý', 'Huỷ đăng ký', 'Tải file mẫu']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('button', { name: /Nhập Tài sản/ })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Lịch sử' })).toHaveLength(5)
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Phiếu trả' }))
    await waitFor(() => expect(bodyRows()).toHaveLength(4))
    expect(screen.queryByRole('button', { name: 'Huỷ phiếu trả' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Đính kèm phiếu sửa chữa' })).toBeNull()
  })

  it('gives the Thủ kho the daily writes and the asset import, not the admin-only ones', async () => {
    role.value = 'storekeeper'
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    expect(screen.getByRole('button', { name: 'Thêm tài sản' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Nhập Tài sản/ })).toBeInTheDocument()
    expect(within(rowOf('MQL-04')).getByRole('button', { name: 'Sửa xong' })).toBeInTheDocument()
    // R-DISPOSE: the Thủ kho disposes of an asset in repair, never of one in stock.
    expect(within(rowOf('MQL-04')).getByRole('button', { name: 'Thanh lý' })).toBeInTheDocument()
    expect(within(rowOf('MQL-03')).queryByRole('button', { name: 'Thanh lý' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Huỷ đăng ký' })).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: 'Phiếu trả' }))
    expect(screen.queryByRole('button', { name: 'Huỷ phiếu trả' })).toBeNull()
  })

  it('filters without Mã VTTB and by typed name as they change', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await chooseOption('Lọc nhanh', 'Chưa có mã VTTB')
    expect(codes()).toEqual(['MQL-02', 'MQL-04', 'MQL-05'])
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã quản lý, tên' }), 'may mai')
    await waitFor(() => expect(codes()).toEqual(['MQL-04']))
  })

  it('filters by status and overdue together', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await chooseOption('Trạng thái', 'Đang cấp')
    expect(codes()).toEqual(['MQL-01', 'MQL-02'])
    await chooseOption('Lọc nhanh', 'Quá hạn trả')
    expect(codes()).toEqual(['MQL-01'])
  })

  it('exports the rows the filters show', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await chooseOption('Trạng thái', 'Trong kho')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
    const arg = buildXlsx.mock.calls[0][0] as { rows: Array<{ asset: { mgmtCode: string } }>; columns: Array<{ header: string }> }
    expect(arg.rows.map((r) => r.asset.mgmtCode)).toEqual(['MQL-03'])
    expect(arg.columns.map((c) => c.header)).toContain('Hạn trả')
  })

  it('registers an asset in stock, its name and unit filled from the Mã VTTB', async () => {
    api.saveAsset.mockResolvedValue('a:new')
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm tài sản' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Mã quản lý' }), ' MQL-03 ')
    expect(await within(dialog).findByText('Mã quản lý đã tồn tại: MQL-03')).toBeInTheDocument()
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Mã quản lý' }))
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Mã quản lý' }), 'MQL-09')
    // Only CCDC/MMTB codes are offered.
    await chooseOption('Mã VTTB', 'KHOAN · Máy khoan', dialog)
    expect(within(dialog).getByRole('textbox', { name: 'Tên' })).toHaveValue('Máy khoan')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Model' }), 'GSB 16')
    await chooseOption('Kho', 'Kho B', dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm tài sản' }))
    await waitFor(() => expect(api.saveAsset).toHaveBeenCalledWith({
      mgmtCode: 'MQL-09', materialId: 'm:KHOAN', name: 'Máy khoan', fullName: null, model: 'GSB 16', maker: null,
      unit: 'Cái', team: null, dept: null, remark: null, warehouseId: 'w:Kho B', locationId: null,
    }))
    expect(await screen.findByText('Đã thêm tài sản MQL-09')).toBeInTheDocument()
    expect(api.listAssets).toHaveBeenCalledTimes(2)
  })

  it('shows the refusal of a Mã VTTB change after activity as the server says it', async () => {
    api.saveAsset.mockRejectedValue(new Error('Tài sản đã có phát sinh, không đổi được Mã VTTB'))
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(within(rowOf('MQL-01')).getByRole('button', { name: 'Sửa tài sản' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Tài sản đã có phát sinh, không đổi được Mã VTTB')).toBeInTheDocument()
    expect(api.saveAsset).toHaveBeenCalledWith(expect.objectContaining({ id: 'a:MQL-01', mgmtCode: 'MQL-01', materialId: 'm:KHOAN' }))
  })

  it('finishes a repair into a chosen place, and disposes of an asset (RET-2)', async () => {
    api.repairDone.mockResolvedValue(undefined)
    api.disposeAsset.mockResolvedValue(undefined)
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(within(rowOf('MQL-04')).getByRole('button', { name: 'Sửa xong' }))
    const dialog = await screen.findByRole('dialog')
    await chooseOption('Kho', 'Kho A', dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sửa xong' }))
    await waitFor(() => expect(api.repairDone).toHaveBeenCalledWith({ assetId: 'a:MQL-04', warehouseId: 'w:Kho A', locationId: null, on: '2026-12-05' }))
    expect(await screen.findByText('Tài sản MQL-04 đã sửa xong')).toBeInTheDocument()
    await userEvent.click(within(rowOf('MQL-04')).getByRole('button', { name: 'Thanh lý' }))
    const confirm = (await screen.findByText('Thanh lý tài sản MQL-04?')).closest('.ant-modal') as HTMLElement
    expect(within(confirm).getByRole('textbox', { name: 'Ngày thanh lý' })).toHaveValue('05/12/2026')
    await userEvent.type(within(confirm).getByRole('textbox', { name: 'Ghi chú' }), ' Mất ')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Thanh lý' }))
    await waitFor(() => expect(api.disposeAsset).toHaveBeenCalledWith({ assetId: 'a:MQL-04', on: '2026-12-05', note: 'Mất' }))
    expect(await screen.findByText('Đã thanh lý tài sản MQL-04')).toBeInTheDocument()
    // The admin disposes of an asset in stock too (R-DISPOSE).
    expect(within(rowOf('MQL-03')).getByRole('button', { name: 'Thanh lý' })).toBeInTheDocument()
  })

  it('lets the admin undo a registration, the refusal said in the dialog (CR-11)', async () => {
    api.deactivateAsset.mockRejectedValueOnce(new Error('Tài sản đã có phát sinh, không huỷ đăng ký được')).mockResolvedValue(undefined)
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(within(rowOf('MQL-03')).getByRole('button', { name: 'Huỷ đăng ký' }))
    const title = await screen.findByText('Huỷ đăng ký tài sản MQL-03?')
    const modal = title.closest('.ant-modal') as HTMLElement
    await userEvent.click(within(modal).getByRole('button', { name: 'Huỷ đăng ký' }))
    expect(await within(modal).findByText('Tài sản đã có phát sinh, không huỷ đăng ký được')).toBeInTheDocument()
    await userEvent.click(within(modal).getByRole('button', { name: 'Huỷ đăng ký' }))
    expect(await screen.findByText('Đã huỷ đăng ký tài sản MQL-03')).toBeInTheDocument()
    expect(api.deactivateAsset).toHaveBeenLastCalledWith('a:MQL-03')
  })

  it('opens the history of an asset, newest first, with the return and its repair file', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(within(rowOf('MQL-04')).getByText('Máy mài'))
    const list = await screen.findByRole('list', { name: 'Lịch sử tài sản' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((i) => i.querySelector('span span')?.textContent)).toEqual([
      '03/12/2026 · Hoàn trả', '02/11/2026 · Cấp phát', '01/11/2026 · Đăng ký',
    ])
    expect(within(items[0]).getByText('Trần Bình · Kho B · Hư hỏng – cần sửa chữa')).toBeInTheDocument()
    expect(within(items[0]).getByRole('link', { name: 'Xem file' })).toHaveAttribute('href', 'https://s.test/repairs/r2.pdf')
  })

  it('lists the returns split Tốt / Chờ sửa / Thanh lý and lets the admin cancel one (B12, B21)', async () => {
    api.cancelReturn.mockRejectedValue(new Error('Tài sản đã thay đổi sau lần trả này, không huỷ được'))
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(screen.getByRole('tab', { name: 'Phiếu trả' }))
    await waitFor(() => expect(bodyRows()).toHaveLength(4))
    const facts = screen.getByTestId('key-facts')
    expect(facts).toHaveTextContent('1 trả tốt2 chờ sửa1 thanh lý')
    // Mã quản lý leads, fixed at the left.
    expect(codes()).toEqual(['MQL-05', 'MQL-04', 'MQL-03', 'MQL-01'])
    // The project of a return opens its trace (final review I-3).
    expect(within(bodyRows()[2]).getByRole('link', { name: 'Lạc Đà Vàng (LDV)' })).toHaveAttribute('href', '/vat-tu/truy-xuat?project=LDV')
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Huỷ phiếu trả' }))
    const title = await screen.findByText('Huỷ phiếu trả MQL-04 ngày 03/12/2026?')
    const modal = title.closest('.ant-modal') as HTMLElement
    await userEvent.click(within(modal).getByRole('button', { name: 'Huỷ phiếu trả' }))
    expect(await within(modal).findByText('Tài sản đã thay đổi sau lần trả này, không huỷ được')).toBeInTheDocument()
    expect(api.cancelReturn).toHaveBeenCalledWith('r2')
  })

  it('lets a writer attach the repair slip to a Hư hỏng return without one (M-1)', async () => {
    role.value = 'storekeeper'
    api.uploadVattuFile.mockResolvedValue(undefined)
    api.setReturnFile.mockResolvedValue(undefined)
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(screen.getByRole('tab', { name: 'Phiếu trả' }))
    await waitFor(() => expect(bodyRows()).toHaveLength(4))
    // Only the damaged return without a file offers it.
    expect(screen.getAllByRole('button', { name: 'Đính kèm phiếu sửa chữa' })).toHaveLength(1)
    const row = bodyRows()[3]
    const slip = new File(['%PDF'], 'sc4.pdf', { type: 'application/pdf' })
    await userEvent.upload(row.querySelector('input[type=file]') as HTMLInputElement, slip)
    await waitFor(() => expect(api.setReturnFile).toHaveBeenCalledWith('r4', 'repairs/r4.pdf'))
    expect(api.uploadVattuFile).toHaveBeenCalledWith('repairs/r4.pdf', slip, 'application/pdf')
    expect(await screen.findByText('Đã đính kèm phiếu sửa chữa MQL-01')).toBeInTheDocument()
    expect(api.listReturns).toHaveBeenCalledTimes(2)
  })

  it('says which asset the repair slip could not be attached to', async () => {
    role.value = 'storekeeper'
    api.uploadVattuFile.mockRejectedValue(new Error('Mạng lỗi'))
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(5))
    await userEvent.click(screen.getByRole('tab', { name: 'Phiếu trả' }))
    await waitFor(() => expect(bodyRows()).toHaveLength(4))
    await userEvent.upload(bodyRows()[3].querySelector('input[type=file]') as HTMLInputElement, new File(['p'], 'a.png', { type: 'image/png' }))
    expect(await screen.findByText('Chưa lưu được file của MQL-01: Mạng lỗi')).toBeInTheDocument()
    expect(api.setReturnFile).not.toHaveBeenCalled()
  })

  it('reads the import context once, not after each write, with the assets the screen holds (M-4)', async () => {
    role.value = 'storekeeper'
    api.saveAsset.mockResolvedValue('a:MQL-01')
    renderScreen()
    await screen.findByRole('button', { name: 'Nhập Tài sản' })
    expect(importContext).toHaveBeenCalledTimes(1)
    expect(importContext.mock.calls[0][1]).toBe(false)
    expect(importContext.mock.calls[0][2]).toEqual(['assets'])
    expect((importFlow.ctx as { assets: unknown[]; isAdmin: boolean }).assets).toHaveLength(ASSETS.length)
    await userEvent.click(within(rowOf('MQL-01')).getByRole('button', { name: 'Sửa tài sản' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.listAssets).toHaveBeenCalledTimes(2))
    expect(importContext).toHaveBeenCalledTimes(1)
  })

  it('reads no import context on a phone, where the import is not offered', async () => {
    restore()
    restore = setViewport(390)
    role.value = 'storekeeper'
    renderScreen()
    await screen.findByRole('button', { name: 'Hoàn trả' })
    await waitFor(() => expect(api.listAssets).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Nhập Tài sản' })).toBeNull()
    expect(importContext).not.toHaveBeenCalled()
  })

  it('opens Hoàn trả for a writer', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hoàn trả' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/hoan-tra/tra')
  })
})
