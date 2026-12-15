import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { person, SETTINGS, warehouse } from '../../../domain/vattu/__fixtures__/context'
import { addDays, vtToday } from '../../../domain/vattu/dates'
import type { AuditEntry, ImportLogEntry, Location, Settings, UsageLocation } from '../../../domain/vattu/types'
import { COPYRIGHT } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { ConfigScreen } from './ConfigScreen'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))

const WAREHOUSES = [warehouse('Kho CAM 1', { sort: 2 }), warehouse('KXDVTH', { sort: 1 })]
const LOCATIONS: Location[] = [{ id: 'l1', warehouseId: 'w:KXDVTH', name: 'Kệ A', active: true, sort: 1 }]
const USAGE: UsageLocation[] = [{ id: 'u1', name: 'Xưởng 1', active: true, sort: 1 }]

const masters = vi.hoisted(() => ({ settings: null as unknown as Settings, reload: vi.fn(), data: null as unknown }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: masters.data, loading: false, error: null, reload: masters.reload }),
}))

const api = vi.hoisted(() => ({
  saveSettings: vi.fn(),
  listAlertRecipients: vi.fn(),
  setAlertRecipients: vi.fn(),
  getDigestStatus: vi.fn(),
  sendDigest: vi.fn(),
  saveWarehouse: vi.fn(),
  saveLocation: vi.fn(),
  saveUsageLocation: vi.fn(),
  reorder: vi.fn(),
  listImportLog: vi.fn(),
  listAuditLog: vi.fn(),
  listAssets: vi.fn(),
  listBatches: vi.fn(),
  listBudgetLines: vi.fn(),
  listRequests: vi.fn(),
  vattuSignedUrls: vi.fn(),
  importMaterials: vi.fn(),
  uploadVattuFile: vi.fn(),
  setMaterialImages: vi.fn(),
  materialImagePath: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => api)
const readWorkbook = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/xlsx', () => ({ readVtWorkbook: (f: unknown, o: unknown) => readWorkbook(f, o) }))
const resize = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/image', () => ({ resizeToJpeg: (b: Blob) => resize(b) }))
const listEmployees = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/employeesApi', () => ({ listEmployees: (all: boolean) => listEmployees(all) }))

const buildXlsx = vi.hoisted(() => vi.fn())
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', async (original) => ({
  ...(await original<typeof import('../../../lib/vattu/export')>()),
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (_b: Blob, name: string) => download(name) }))

/** The rows of the one export built so far, as its columns write them. */
async function exported(): Promise<{ headers: string[]; cells: unknown[][] }> {
  await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
  const { columns, rows } = buildXlsx.mock.calls[0][0] as {
    columns: Array<{ header: string; value: (r: unknown) => unknown }>
    rows: unknown[]
  }
  return { headers: columns.map((c) => c.header), cells: rows.map((r) => columns.map((c) => c.value(r))) }
}

const tab = (name: string) => userEvent.click(screen.getByRole('tab', { name }))
const panel = () => document.querySelector('.ant-tabs-tabpane-active') as HTMLElement

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  masters.data = {
    settings: SETTINGS, materials: [], projects: [], warehouses: WAREHOUSES, locations: LOCATIONS, usageLocations: USAGE,
    people: [person('account', 'Đoàn Linh'), person('employee', 'Thợ A')],
  }
  masters.reload.mockReset().mockResolvedValue(undefined)
  for (const f of Object.values(api)) f.mockReset().mockResolvedValue(undefined)
  api.listAlertRecipients.mockResolvedValue(['a@xdvth.vn'])
  api.getDigestStatus.mockResolvedValue({ configured: true, missing: [], digestEnabled: false, recipients: 1 })
  api.listImportLog.mockResolvedValue([])
  api.listAuditLog.mockResolvedValue([])
  api.listAssets.mockResolvedValue([])
  api.listBatches.mockResolvedValue([])
  api.listRequests.mockResolvedValue([])
  listEmployees.mockReset().mockResolvedValue([])
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => restore())

describe('ConfigScreen (VT-CFG)', () => {
  it('has the seven sections, and the copyright', () => {
    renderApp(<ConfigScreen />)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Thông số', 'Email cảnh báo', 'Kho & vị trí', 'Vị trí sử dụng', 'Import lịch sử', 'Lịch sử import', 'Nhật ký thay đổi',
    ])
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('renders nothing to change for a role other than admin', () => {
    for (const r of ['storekeeper', 'gs', 'viewer'] as Role[]) {
      role.value = r
      const { unmount } = renderApp(<ConfigScreen />)
      expect(screen.queryByRole('tab')).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
      unmount()
    }
  })

  it('saves the numbers of Thông số and reads the lists again', async () => {
    renderApp(<ConfigScreen />)
    const lead = screen.getByRole('spinbutton', { name: 'Thời hạn cung cấp mặc định (ngày)' })
    await userEvent.clear(lead)
    await userEvent.type(lead, '45')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu thông số' }))
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith({
      defaultLeadDays: 45, batchWarnDays: 30, shortageWarnDays: 30, ycxkWarnDays: 30, openingDate: '2026-12-01',
    }))
    expect(await screen.findByText('Đã lưu thông số')).toBeInTheDocument()
    expect(masters.reload).toHaveBeenCalled()
  })

  it('moves Ngày tồn đầu, even to a future day, only after a warning', async () => {
    renderApp(<ConfigScreen />)
    const date = screen.getByPlaceholderText('Chọn ngày')
    await userEvent.clear(date)
    await userEvent.type(date, '15/01/2027')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu thông số' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Mọi dòng tồn đầu chuyển sang ngày mới')).toBeInTheDocument()
    expect(api.saveSettings).not.toHaveBeenCalled()
    api.saveSettings.mockRejectedValueOnce(new Error('Đã có phát sinh trước ngày 15/01/2027, không đổi được Ngày tồn đầu'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Đổi ngày' }))
    expect(await within(dialog).findByText('Đã có phát sinh trước ngày 15/01/2027, không đổi được Ngày tồn đầu')).toBeInTheDocument()
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ openingDate: '2027-01-15' }))
  })

  it('keeps the alert email list and the daily switch', async () => {
    renderApp(<ConfigScreen />)
    await tab('Email cảnh báo')
    expect(await within(panel()).findByText('a@xdvth.vn')).toBeInTheDocument()
    const input = within(panel()).getByRole('textbox', { name: 'Email nhận cảnh báo' })
    await userEvent.type(input, 'khong-hop-le')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Thêm email' }))
    expect(within(panel()).getByRole('alert')).toHaveTextContent('Email không hợp lệ: khong-hop-le')
    await userEvent.clear(input)
    await userEvent.type(input, ' b@xdvth.vn ')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Thêm email' }))
    await waitFor(() => expect(api.setAlertRecipients).toHaveBeenCalledWith(['a@xdvth.vn', 'b@xdvth.vn']))
    await userEvent.click(within(panel()).getByRole('button', { name: 'Bỏ a@xdvth.vn' }))
    await waitFor(() => expect(api.setAlertRecipients).toHaveBeenLastCalledWith([]))
    await userEvent.click(within(panel()).getByRole('switch', { name: 'Gửi email cảnh báo hằng ngày' }))
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith({ digestEnabled: true }))
  })

  it('adds, stops (server refusal shown as is) and reorders warehouses; adds a location to the picked one', async () => {
    renderApp(<ConfigScreen />)
    await tab('Kho & vị trí')
    const kho = within(panel()).getAllByRole('table')[0]
    expect(within(kho).getAllByRole('row').slice(1).map((r) => r.querySelectorAll('td')[1].textContent)).toEqual(['KXDVTH', 'Kho CAM 1'])

    await userEvent.type(within(panel()).getByRole('textbox', { name: 'Tên kho mới' }), ' Kho GG ')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Thêm kho' }))
    await waitFor(() => expect(api.saveWarehouse).toHaveBeenCalledWith({ name: 'Kho GG', active: true }))
    expect(masters.reload).toHaveBeenCalled()

    api.saveWarehouse.mockRejectedValueOnce(new Error('Kho còn tồn hoặc tài sản, không ngưng được'))
    await userEvent.click(within(kho).getAllByRole('button', { name: 'Ngừng dùng kho' })[0])
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ngừng dùng' }))
    expect(await within(dialog).findByText('Kho còn tồn hoặc tài sản, không ngưng được')).toBeInTheDocument()
    expect(api.saveWarehouse).toHaveBeenLastCalledWith({ id: 'w:KXDVTH', name: 'KXDVTH', active: false })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))

    const rows = within(kho).getAllByRole('row').slice(1)
    fireEvent.dragStart(rows[1])
    fireEvent.dragOver(rows[0])
    fireEvent.drop(rows[0])
    await waitFor(() => expect(api.reorder).toHaveBeenCalledWith('warehouse', ['w:Kho CAM 1', 'w:KXDVTH']))

    await userEvent.type(within(panel()).getByRole('textbox', { name: 'Tên vị trí mới' }), 'Kệ B')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Thêm vị trí' }))
    await waitFor(() => expect(api.saveLocation).toHaveBeenCalledWith({ name: 'Kệ B', active: true, warehouseId: 'w:KXDVTH' }))
  })

  it('exports the warehouses with their locations, in their order (final review I-2)', async () => {
    renderApp(<ConfigScreen />)
    await tab('Kho & vị trí')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Xuất Excel' }))
    expect(await exported()).toEqual({
      headers: ['Kho', 'Trạng thái kho', 'Vị trí', 'Trạng thái vị trí'],
      cells: [['KXDVTH', 'Đang dùng', 'Kệ A', 'Đang dùng'], ['Kho CAM 1', 'Đang dùng', null, null]],
    })
    expect(download).toHaveBeenCalledWith(expect.stringMatching(/^KhoViTri_\d{8}\.xlsx$/))
  })

  it('exports the usage locations (final review I-2)', async () => {
    renderApp(<ConfigScreen />)
    await tab('Vị trí sử dụng')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Xuất Excel' }))
    expect(await exported()).toEqual({ headers: ['Vị trí sử dụng', 'Trạng thái'], cells: [['Xưởng 1', 'Đang dùng']] })
    expect(download).toHaveBeenCalledWith(expect.stringMatching(/^ViTriSuDung_\d{8}\.xlsx$/))
  })

  it('adds a usage location', async () => {
    renderApp(<ConfigScreen />)
    await tab('Vị trí sử dụng')
    expect(within(panel()).getByText('Xưởng 1')).toBeInTheDocument()
    await userEvent.type(within(panel()).getByRole('textbox', { name: 'Tên vị trí sử dụng mới' }), 'Xưởng 2')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Thêm vị trí sử dụng' }))
    await waitFor(() => expect(api.saveUsageLocation).toHaveBeenCalledWith({ name: 'Xưởng 2', active: true }))
  })

  it('offers the six history imports, reading what they parse against once', async () => {
    renderApp(<ConfigScreen />)
    await tab('Import lịch sử')
    for (const name of ['Nhập Dự án', 'Nhập Danh mục', 'Nhập Tài sản', 'Nhập lịch sử đề xuất', 'Nhập lịch sử cấp phát', 'Nhập Tồn đầu']) {
      expect(await within(panel()).findByRole('button', { name: new RegExp(name) })).toBeInTheDocument()
    }
    expect(within(panel()).getAllByRole('button', { name: 'Tải file mẫu' })).toHaveLength(6)
    expect(api.listAssets).toHaveBeenCalledTimes(1)
    expect(api.listRequests).toHaveBeenCalledTimes(1)
    expect(api.listBatches).toHaveBeenCalledTimes(1)
    expect(api.listBudgetLines).not.toHaveBeenCalled()
    expect(listEmployees.mock.calls).toEqual([[true]])
  })

  it('says which catalogue images failed after a Danh mục import from Import lịch sử', async () => {
    readWorkbook.mockResolvedValue({
      sheets: [{ name: 'DIM_Vattu', rows: [['Phân loại', 'Mã VTTB', 'Tên TTTB', 'Đơn vị', 'Hình ảnh vật tư'], ['VTTH', 'VT9', 'Bút', 'Cái', null]] }],
      images: [{ sheetName: 'DIM_Vattu', row: 2, col: 5, extension: 'png', data: new Uint8Array([1]) }],
    })
    api.importMaterials.mockResolvedValue({ logId: 'l1', summary: {}, ids: { vt9: 'id9' } })
    resize.mockRejectedValue(new Error('Không đọc được ảnh'))
    renderApp(<ConfigScreen />)
    await tab('Import lịch sử')
    await within(panel()).findByRole('button', { name: /Nhập Danh mục/ })
    const inputs = panel().querySelectorAll<HTMLInputElement>('input[type="file"]')
    await userEvent.upload(inputs[1], new File(['x'], 'DIM_Vattu.xlsx'))
    const preview = await screen.findByRole('dialog', { name: 'Xem trước Danh mục' })
    await userEvent.click(within(preview).getByRole('button', { name: 'Xác nhận import' }))
    await waitFor(() => expect(document.querySelectorAll('.ant-modal-confirm-warning')).toHaveLength(1))
    const warning = document.querySelector('.ant-modal-confirm-warning') as HTMLElement
    expect(warning).toHaveTextContent('1 ảnh chưa lưu được')
    expect(warning).toHaveTextContent('VT9: Không đọc được ảnh')
    expect(api.setMaterialImages).not.toHaveBeenCalled()
    expect(masters.reload).toHaveBeenCalled()
  })

  it('lists the import log with what each import did', async () => {
    const entry: ImportLogEntry = {
      id: 'i1', kind: 'budget', fileName: 'FACT_Budget.xlsx', rowCount: 3, summary: { mode: 'update', added: 2, changed: 1, rows: 3 },
      createdAt: '2026-12-05T02:30:00Z', createdByName: 'Đoàn Linh',
    }
    api.listImportLog.mockResolvedValue([entry])
    renderApp(<ConfigScreen />)
    await tab('Lịch sử import')
    const row = await within(panel()).findByRole('row', { name: /FACT_Budget/ })
    expect(row).toHaveTextContent('09:30 05/12/2026')
    expect(row).toHaveTextContent('Budget')
    expect(row).toHaveTextContent('Update Plan · 2 thêm · 1 sửa')
    expect(row).toHaveTextContent('Đoàn Linh')
  })

  it('reads the audit log of the last 30 days, then by table as the filter changes', async () => {
    const entry: AuditEntry = {
      id: 'a1', tableName: 'vt_materials', rowId: 'm1', op: 'UPDATE', oldRow: { name: 'Sơn', unit_price: null, updated_at: 'x' },
      newRow: { name: 'Sơn lót', unit_price: 12000, updated_at: 'y' }, actorId: 'a:Đoàn Linh', actorName: 'Đoàn Linh', at: '2026-12-05T01:00:00Z',
    }
    const moved: AuditEntry = {
      id: 'a2', tableName: 'vt_movements', rowId: 'mv1', op: 'UPDATE', oldRow: { warehouse_id: 'w:KXDVTH', cancelled: false },
      newRow: { warehouse_id: 'w:Kho CAM 1', cancelled: true }, actorId: 'p-old', actorName: 'Thủ kho cũ', at: '2026-12-04T01:00:00Z',
    }
    api.listAuditLog.mockResolvedValue([entry, moved])
    renderApp(<ConfigScreen />)
    await tab('Nhật ký thay đổi')
    const today = vtToday()
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledWith({ from: addDays(today, -29), to: today }))
    expect(await within(panel()).findByText('Tên: Sơn → Sơn lót; Đơn giá: - → 12.000')).toBeInTheDocument()
    expect(within(panel()).getByText('Kho: KXDVTH → Kho CAM 1; Đã huỷ: Không → Có')).toBeInTheDocument()
    await chooseOption('Bảng', 'Danh mục', panel())
    await waitFor(() => expect(api.listAuditLog).toHaveBeenLastCalledWith({ table: 'vt_materials', from: addDays(today, -29), to: today }))
    await chooseOption('Người thay đổi', 'Đoàn Linh', panel())
    await waitFor(() => expect(api.listAuditLog).toHaveBeenLastCalledWith({
      table: 'vt_materials', actorId: 'a:Đoàn Linh', from: addDays(today, -29), to: today,
    }))
    // A person no longer among the accounts is still offered, from the log.
    expect(await optionTitles('Người thay đổi', panel())).toEqual(['Tất cả người', 'Đoàn Linh', 'Thủ kho cũ'])
  })

  it('at 390 px takes the log\'s days as two full-width date fields with no keyboard', async () => {
    restore()
    restore = setViewport(390)
    api.listAuditLog.mockResolvedValue([])
    renderApp(<ConfigScreen />)
    await tab('Nhật ký thay đổi')
    const from = await within(panel()).findByRole('textbox', { name: 'Khoảng ngày – từ ngày' })
    const to = within(panel()).getByRole('textbox', { name: 'Khoảng ngày – đến ngày' })
    expect(from).toHaveAttribute('readonly')
    expect(to).toHaveAttribute('readonly')
    expect(from.closest('.ant-picker')?.parentElement).toHaveStyle({ width: '100%' })
  })
})
