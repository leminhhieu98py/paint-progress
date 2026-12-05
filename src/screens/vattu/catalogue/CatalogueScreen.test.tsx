import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { material, SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type { Asset, Material } from '../../../domain/vattu/types'
import { COPYRIGHT } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { CatalogueScreen } from './CatalogueScreen'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))

const masters = vi.hoisted(() => ({ materials: [] as Material[], reload: vi.fn() }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({
    data: {
      settings: SETTINGS, materials: masters.materials, projects: [], warehouses: [], locations: [], usageLocations: [], people: [],
    },
    loading: false,
    error: null,
    reload: masters.reload,
  }),
}))

const api = vi.hoisted(() => ({
  listStock: vi.fn(),
  listAssets: vi.fn(),
  saveMaterial: vi.fn(),
  uploadVattuFile: vi.fn(),
  setMaterialImages: vi.fn(),
  vattuSignedUrls: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({ ...api, materialImagePath: (id: string) => `materials/${id}.jpg` }))
const resize = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/image', () => ({ resizeToJpeg: (f: Blob) => resize(f) }))
const buildXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', () => ({
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
  vtExportFileName: (s: string) => `${s}.xlsx`,
}))
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => download(...a) }))

const MATERIALS = [
  material('VT002', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy', unitPrice: 125000, openingQty: 5 }),
  material('VT001', 'Cái', 'VTTH', { name: 'Chổi quét', inUse: true }),
  material('VT003', 'Đôi', 'BHLD', { name: 'Găng tay', active: false }),
  material('VT004', 'Cái', 'CCDC', { name: 'Tời điện' }),
]

const asset = (id: string, status: Asset['status'], active = true): Asset => ({
  id, mgmtCode: id, materialId: 'm:VT004', name: 'Tời', fullName: null, model: null, maker: null, unit: null, team: null,
  dept: null, remark: null, status, warehouseId: 'w1', locationId: null, holder: null, projectId: null, deliveryId: null,
  returnDueOn: null, active, createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
})

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{`${loc.pathname}${loc.search}`}</div>
}

function renderScreen() {
  return renderApp(
    <MemoryRouter initialEntries={['/vat-tu/danh-muc']}>
      <Routes>
        <Route path="/vat-tu/danh-muc" element={<CatalogueScreen />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const bodyRows = () => [...document.querySelectorAll('.ant-table-tbody tr.ant-table-row')] as HTMLElement[]
const codes = () => bodyRows().map((r) => r.querySelectorAll('td')[1]?.textContent)

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  masters.materials = MATERIALS
  masters.reload.mockReset().mockResolvedValue(undefined)
  for (const f of Object.values(api)) f.mockReset()
  api.listStock.mockResolvedValue([
    { materialId: 'm:VT002', warehouseId: 'w1', locationId: null, batchId: 'b1', qty: 3, firstInOn: null },
    { materialId: 'm:VT002', warehouseId: 'w2', locationId: null, batchId: 'b2', qty: 4.5, firstInOn: null },
  ])
  api.listAssets.mockResolvedValue([asset('a1', 'in_stock'), asset('a2', 'issued'), asset('a3', 'in_stock', false)])
  api.vattuSignedUrls.mockResolvedValue(new Map())
  resize.mockReset()
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => restore())

describe('CatalogueScreen (VT-CAT)', () => {
  it('lists materials in use by code with their figures, and ends with the copyright', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toEqual(['VT001', 'VT002', 'VT004']))
    const row = bodyRows()[1]
    expect(within(row).getByText('Sơn lót epoxy')).toBeInTheDocument()
    expect(within(row).getByText('VTTH Sơn')).toBeInTheDocument()
    expect(within(row).getByText('125.000')).toBeInTheDocument()
    await waitFor(() => expect(within(row).getByText('7,5')).toBeInTheDocument())
    // Tồn xưởng of a CCDC code counts its active in-stock assets.
    expect(within(bodyRows()[2]).getAllByRole('cell')[8]).toHaveTextContent('1')
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('gives read-only roles no write control (AC-2)', async () => {
    for (const r of ['gs', 'viewer', 'storekeeper'] as Role[]) {
      role.value = r
      const { unmount } = renderScreen()
      await waitFor(() => expect(codes()).toHaveLength(3))
      expect(screen.queryByRole('button', { name: 'Thêm vật tư' })).toBeNull()
      expect(screen.queryByRole('button', { name: /Nhập Danh mục/ })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Tải file mẫu' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Sửa vật tư' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Ngừng sử dụng' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
      unmount()
    }
  })

  it('filters by code or name without tones, by group and by status, as they change', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã hoặc tên' }), 'son lot')
    await waitFor(() => expect(codes()).toEqual(['VT002']))
    await userEvent.clear(screen.getByRole('textbox', { name: 'Tìm mã hoặc tên' }))
    await chooseOption('Trạng thái', 'Tất cả trạng thái')
    await waitFor(() => expect(codes()).toEqual(['VT001', 'VT002', 'VT003', 'VT004']))
    await chooseOption('Nhóm', 'BHLĐ')
    expect(codes()).toEqual(['VT003'])
  })

  it('opens Truy xuất of the code from a row', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await userEvent.click(within(bodyRows()[0]).getByText('Chổi quét'))
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/truy-xuat?code=VT001')
  })

  it('links the code to its trace, reachable by keyboard (final review U9)', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    const link = within(bodyRows()[0]).getByRole('link', { name: 'VT001' })
    expect(link).toHaveAttribute('href', '/vat-tu/truy-xuat?code=VT001')
    link.focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/truy-xuat?code=VT001')
  })

  it('exports the filtered rows', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await chooseOption('Nhóm', 'VTTH Sơn')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'DanhMuc.xlsx'))
    const arg = buildXlsx.mock.calls[0][0] as { rows: Array<{ material: Material; stock: number }>; columns: Array<{ header: string }> }
    expect(arg.rows.map((r) => [r.material.code, r.stock])).toEqual([['VT002', 7.5]])
    expect(arg.columns.map((c) => c.header)).toContain('Có ảnh')
  })

  it('exports Tồn xưởng with the in-stock assets, and blank when stock could not be read', async () => {
    renderScreen()
    await waitFor(() => expect(within(bodyRows()[2]).getAllByRole('cell')[8]).toHaveTextContent('1'))
    await chooseOption('Nhóm', 'CCDC')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
    const rowsOf = (n: number) => (buildXlsx.mock.calls[n][0] as { rows: unknown[]; columns: Array<{ header: string; value: (r: unknown) => unknown }> })
    const stockOf = (n: number) => {
      const { rows, columns } = rowsOf(n)
      const col = columns.find((c) => c.header === 'Tồn xưởng')
      return rows.map((r) => col?.value(r))
    }
    expect(stockOf(0)).toEqual([1])
  })

  it('shows and exports no Tồn xưởng when stock cannot be read', async () => {
    api.listStock.mockRejectedValue(new Error('mất mạng'))
    renderScreen()
    expect(await screen.findByText('Không tải được tồn kho')).toBeInTheDocument()
    expect(within(bodyRows()[1]).getAllByRole('cell')[8]).toHaveTextContent('-')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
    const { rows, columns } = buildXlsx.mock.calls[0][0] as { rows: unknown[]; columns: Array<{ header: string; value: (r: unknown) => unknown }> }
    const col = columns.find((c) => c.header === 'Tồn xưởng')
    expect(rows.map((r) => col?.value(r))).toEqual([null, null, null])
  })

  it('adds a material: code and unit trimmed, batch on for VTTH Sơn, active', async () => {
    api.saveMaterial.mockResolvedValue('new-id')
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Thêm vật tư' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Mã VTTB' }), ' VT010 ')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Tên TTTB' }), 'Sơn phủ')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Đơn vị' }), ' Lít ')
    await chooseOption('Phân loại', 'VTTH Sơn', dialog)
    expect(within(dialog).getByRole('switch', { name: 'Quản lý theo Batch' })).toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm vật tư' }))
    await waitFor(() => expect(api.saveMaterial).toHaveBeenCalledWith({
      code: 'VT010', name: 'Sơn phủ', grp: 'VTTH_SON', unit: 'Lít', spec: null, unitPrice: null, warnThreshold: null,
      batchTracked: true, active: true,
    }))
    expect(await screen.findByText('Đã thêm vật tư VT010')).toBeInTheDocument()
    expect(masters.reload).toHaveBeenCalled()
  })

  it('refuses a code that exists, ignoring case and spaces, before saving', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Thêm vật tư' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Mã VTTB' }), 'vt001 ')
    expect(within(dialog).getByText('Mã vật tư đã tồn tại: vt001')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm vật tư' }))
    expect(api.saveMaterial).not.toHaveBeenCalled()
  })

  it('locks code, group, unit and batch of a material in use (B25), and shows the server message as is', async () => {
    api.saveMaterial.mockRejectedValue(new Error('Mã vật tư đã tồn tại: VT001'))
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await userEvent.click(within(bodyRows()[0]).getByRole('button', { name: 'Sửa vật tư' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox', { name: 'Mã VTTB' })).toBeDisabled()
    expect(within(dialog).getByRole('textbox', { name: 'Đơn vị' })).toBeDisabled()
    expect(within(dialog).getByRole('switch', { name: 'Quản lý theo Batch' })).toBeDisabled()
    expect(within(dialog).getByRole('combobox', { name: 'Phân loại' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Mã vật tư đã tồn tại: VT001')).toBeInTheDocument()
  })

  it('resizes a picked image and stores it as materials/<id>.jpg after the save (CAT-2)', async () => {
    const jpeg = new Blob(['jpg'], { type: 'image/jpeg' })
    resize.mockResolvedValue(jpeg)
    api.saveMaterial.mockResolvedValue('m:VT001')
    api.uploadVattuFile.mockResolvedValue(undefined)
    api.setMaterialImages.mockResolvedValue(1)
    const createUrl = vi.fn(() => 'blob:x')
    const revokeUrl = vi.fn()
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl })
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await userEvent.click(within(bodyRows()[0]).getByRole('button', { name: 'Sửa vật tư' }))
    const dialog = await screen.findByRole('dialog')
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).toHaveAttribute('accept', 'image/*')
    expect(input).toHaveAttribute('capture', 'environment')
    await userEvent.upload(input, new File(['png'], 'a.png', { type: 'image/png' }))
    expect(await within(dialog).findByRole('img', { name: 'Ảnh mới' })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.setMaterialImages).toHaveBeenCalledWith([{ materialId: 'm:VT001', path: 'materials/m:VT001.jpg' }]))
    expect(api.uploadVattuFile).toHaveBeenCalledWith('materials/m:VT001.jpg', jpeg, 'image/jpeg')
  })

  it('stops using a material after a confirmation, keeping its other fields', async () => {
    api.saveMaterial.mockResolvedValue('m:VT001')
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await userEvent.click(within(bodyRows()[0]).getByRole('button', { name: 'Ngừng sử dụng' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Vẫn cấp phát được khi còn tồn')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ngừng sử dụng' }))
    await waitFor(() => expect(api.saveMaterial).toHaveBeenCalledWith(expect.objectContaining({
      id: 'm:VT001', code: 'VT001', unit: 'Cái', grp: 'VTTH', active: false,
    })))
    expect(await screen.findByText('Đã ngừng sử dụng vật tư VT001')).toBeInTheDocument()
  })
})
