import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { COPYRIGHT } from '../../../test/copy'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import { StockScreen } from './StockScreen'
import { asset, batch, figures, location, masters, material, project, stockRow, warehouse } from './stockFixtures'

const api = vi.hoisted(() => ({
  listStock: vi.fn(),
  listBatches: vi.fn(),
  listAssets: vi.fn(),
  listRequestLines: vi.fn(),
  listLineProgress: vi.fn(),
  listProjectFigures: vi.fn(),
  adjustStock: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({
  ...api,
  vattuSignedUrls: async (paths: string[]) => new Map(paths.map((p) => [p, `https://s.test/${p}`])),
}))
const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: async () => {} }),
}))
const buildXlsx = vi.hoisted(() => vi.fn())
const buildBook = vi.hoisted(() => vi.fn())
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', async (original) => ({
  ...(await original<typeof import('../../../lib/vattu/export')>()),
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
  buildVtWorkbookXlsx: (i: unknown) => buildBook(i),
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (_b: Blob, name: string) => download(name) }))

const MATERIALS = [
  material('SON01', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy', imagePath: 'materials/m-son.jpg', unitPrice: 100000, warnThreshold: 20 }),
  material('VT01', 'Cái', 'VTTH', { name: 'Bulong M12' }),
  material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' }),
]

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

function renderScreen() {
  return renderApp(
    <MemoryRouter initialEntries={['/vat-tu/ton-kho']}>
      <Routes>
        <Route path="/vat-tu/ton-kho" element={<StockScreen />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The rows of the page's table, not of a row opened inside it. */
const bodyRows = () => [...(document.querySelector('.ant-table-tbody')?.querySelectorAll(':scope > tr.ant-table-row') ?? [])] as HTMLElement[]
const codes = () => bodyRows().map((r) => r.querySelectorAll('td')[2]?.textContent)

let restore: () => void = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  restore = setViewport(1280)
  role.value = 'admin'
  vt.masters = masters({
    materials: MATERIALS,
    projects: [project('LDV', { name: 'Lạc Đà Vàng' })],
    warehouses: [warehouse('Kho A'), warehouse('Kho B', { sort: 2 })],
    locations: [location('Kho A', 'Kệ 1')],
  })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listStock.mockResolvedValue([
    stockRow('m:SON01', 'w:Kho A', 2, { locationId: 'l:Kệ 1', batchId: 'b1' }),
    stockRow('m:SON01', 'w:Kho B', 10, { batchId: 'b2' }),
    stockRow('m:VT01', 'w:Kho B', 30),
  ])
  api.listBatches.mockResolvedValue([batch('b1', 'm:SON01', 'L-01', '2026-12-01', '2026-01-01'), batch('b2', 'm:SON01', 'L-02', '2027-06-01')])
  api.listAssets.mockResolvedValue([asset('K1', 'm:KHOAN', 'in_stock'), asset('K2', 'm:KHOAN', 'repair'), asset('K3', 'm:KHOAN', 'disposed')])
  api.listRequestLines.mockResolvedValue([])
  api.listLineProgress.mockResolvedValue([])
  api.listProjectFigures.mockResolvedValue([
    figures('p:LDV', 'm:VT01', { budget: 50, requested: 40, delivered: 30, issued: 12, returned: 0 }),
    figures('p:LDV', 'm:KHOAN', { requested: 2, issued: 2, returned: 1 }),
  ])
  api.adjustStock.mockResolvedValue('adj1')
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  buildBook.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('StockScreen on a desktop (STK-6)', () => {
  it('lists every material with its figures, flags and value, and ends with the copyright', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toEqual(['KHOAN', 'SON01', 'VT01']))
    const [drill, paint, bolt] = bodyRows()
    expect(within(drill).getAllByRole('cell').map((c) => c.textContent).slice(5, 12)).toEqual(['1', '1', '0', '0', '0', '2', '1'])
    expect(within(paint).getByText('Tồn kho dưới ngưỡng')).toBeInTheDocument()
    expect(within(paint).getByText('Batch hết hạn')).toBeInTheDocument()
    expect(within(paint).getByText('1.200.000')).toBeInTheDocument()
    expect(within(bolt).getAllByRole('cell')[9]).toHaveTextContent('20')
    expect(within(bolt).getByRole('link', { name: 'VT01' })).toHaveAttribute('href', '/vat-tu/truy-xuat?code=VT01')
    expect(screen.getByText('mã có tồn')).toBeInTheDocument()
    expect(screen.getByText('1.200.000 đ')).toBeInTheDocument()
    expect(screen.getByText('mã chưa có đơn giá')).toBeInTheDocument()
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('opens a material into warehouse, location and batch with HSD and days left', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: /mở rộng|expand/i }))
    const batchLink = await screen.findByRole('link', { name: 'L-01' })
    expect(batchLink).toHaveAttribute('href', '/vat-tu/truy-xuat?batch=L-01&code=SON01')
    const batchRow = batchLink.closest('tr') as HTMLElement
    expect(within(batchRow).getByText('01/12/2026')).toBeInTheDocument()
    expect(within(batchRow).getByText('Hết hạn')).toBeInTheDocument()
    const later = screen.getByRole('link', { name: 'L-02' }).closest('tr') as HTMLElement
    expect(within(later).getByText('178 ngày')).toBeInTheDocument()
    expect(screen.getByText('Kệ 1')).toBeInTheDocument()
  })

  it('filters by warehouse, group, code or name, and the alerts', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await chooseOption('Kho', 'Kho B')
    await waitFor(() => expect(codes()).toEqual(['SON01', 'VT01']))
    expect(within(bodyRows()[0]).getAllByRole('cell')[5]).toHaveTextContent('10')
    await chooseOption('Kho', 'Tất cả kho')
    await chooseOption('Cảnh báo', 'Chỉ dưới ngưỡng')
    await waitFor(() => expect(codes()).toEqual(['SON01']))
    await chooseOption('Cảnh báo', 'Tất cả vật tư')
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã hoặc tên' }), 'bulong')
    await waitFor(() => expect(codes()).toEqual(['VT01']))
  })

  it('shows R − I + T per project', async () => {
    renderScreen()
    await chooseOption('Chế độ xem', 'Theo dự án')
    await waitFor(() => expect(bodyRows()).toHaveLength(2))
    const cells = bodyRows().map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent))
    expect(cells[0]).toEqual(['Lạc Đà Vàng (LDV)', 'KHOAN', 'Máy khoan', 'Cái', '2', '2', '1', '1'])
    expect(within(bodyRows()[0]).getByRole('link', { name: 'Lạc Đà Vàng (LDV)' })).toHaveAttribute('href', '/vat-tu/truy-xuat?project=LDV')
    expect(cells[1].at(-1)).toBe('28')
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers.at(-1)).toBe('Tồn kho (dự án)')
  })

  it('exports the filtered table with its detail sheet kho → vị trí → lô and assets (final review M-4)', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await chooseOption('Nhóm', 'CCDC')
    await waitFor(() => expect(codes()).toEqual(['KHOAN']))
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildBook).toHaveBeenCalled())
    const [main, detail] = buildBook.mock.calls[0][0] as Array<{
      sheetName: string
      rows: Array<{ material: { code: string } | null }>
      columns: Array<{ header: string }>
    }>
    expect(main.sheetName).toBe('Tồn kho')
    expect(main.rows.map((r) => r.material?.code)).toEqual(['KHOAN'])
    expect(detail.sheetName).toBe('Chi tiết')
    expect(detail.columns.map((c) => c.header)).toContain('Lô / Tài sản')
    expect(detail.rows.length).toBeGreaterThan(0)
    expect(detail.rows.every((r) => r.material?.code === 'KHOAN')).toBe(true)
    expect(download).toHaveBeenCalledWith('TonKho_20261205.xlsx')
  })

  it('exports the Kiểm kê rows shown as KiemKe_<date> (final review I-2)', async () => {
    renderScreen()
    await chooseOption('Chế độ xem', 'Kiểm kê')
    await screen.findByRole('spinbutton', { name: 'Số đếm VT01 Kho B' })
    await chooseOption('Kho', 'Kho B')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalled())
    const { rows, columns } = buildXlsx.mock.calls[0][0] as {
      rows: Array<{ material: { code: string }; warehouseId: string }>
      columns: Array<{ header: string }>
    }
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.warehouseId === 'w:Kho B')).toBe(true)
    expect(columns.map((c) => c.header)).toContain('Tồn sổ sách')
    expect(download).toHaveBeenCalledWith('KiemKe_20261205.xlsx')
  })

  it('lets the admin count a stock row (STK-4)', async () => {
    renderScreen()
    await chooseOption('Chế độ xem', 'Kiểm kê')
    const input = await screen.findByRole('spinbutton', { name: 'Số đếm VT01 Kho B' })
    // Codes and batches open their trace (final review U9).
    expect(within(input.closest('tr') as HTMLElement).getByRole('link', { name: 'VT01' })).toHaveAttribute('href', '/vat-tu/truy-xuat?code=VT01')
    expect(screen.getByRole('link', { name: 'L-01' })).toHaveAttribute('href', '/vat-tu/truy-xuat?batch=L-01&code=SON01')
    await userEvent.type(input, '27')
    expect(screen.getByText('-3')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Lưu kiểm kê' })[2])
    await waitFor(() => expect(api.adjustStock).toHaveBeenCalledWith({
      materialId: 'm:VT01', warehouseId: 'w:Kho B', locationId: null, batchId: null, counted: 27, occurredOn: '2026-12-05',
    }))
    expect(await screen.findByText('Đã ghi kiểm kê VT01: -3 Cái')).toBeInTheDocument()
    expect(api.listStock).toHaveBeenCalledTimes(2)
    expectOneHeight(document.body)
  })

  it('says so when the count matches the books and writes nothing new', async () => {
    api.adjustStock.mockResolvedValue(null)
    renderScreen()
    await chooseOption('Chế độ xem', 'Kiểm kê')
    await userEvent.type(await screen.findByRole('spinbutton', { name: 'Số đếm VT01 Kho B' }), '30')
    await userEvent.click(screen.getAllByRole('button', { name: 'Lưu kiểm kê' })[2])
    expect(await screen.findByText('Số đếm khớp tồn, không ghi gì')).toBeInTheDocument()
  })

  it('applies the alert filter to Theo vật tư only', async () => {
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    await chooseOption('Cảnh báo', 'Chỉ dưới ngưỡng')
    await waitFor(() => expect(codes()).toEqual(['SON01']))
    await chooseOption('Chế độ xem', 'Kiểm tra tồn')
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã hoặc tên' }), 'bulong')
    expect(await screen.findByRole('listitem', { name: 'VT01 · Bulong M12' })).toBeInTheDocument()
  })

  it('leads the admin to Tồn đầu and writers to Chuyển kho', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Tồn đầu' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/ton-kho/ton-dau')
  })

  it('gives the Thủ kho Chuyển kho only', async () => {
    role.value = 'storekeeper'
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    expect(screen.getByRole('button', { name: 'Chuyển kho' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tồn đầu' })).toBeNull()
    expect(await optionTitles('Chế độ xem')).toEqual(['Theo vật tư', 'Theo dự án', 'Kiểm tra tồn'])
  })

  it.each(['gs', 'viewer'] as const)('gives a %s no write control (AC-2)', async (r) => {
    role.value = r
    renderScreen()
    await waitFor(() => expect(codes()).toHaveLength(3))
    expect(screen.queryByRole('button', { name: 'Chuyển kho' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tồn đầu' })).toBeNull()
    expect(await optionTitles('Chế độ xem')).not.toContain('Kiểm kê')
  })
})

describe('StockScreen on a phone: Kiểm tra tồn', () => {
  beforeEach(() => {
    restore()
    restore = setViewport(390)
  })

  it('searches and shows a card with the image and the quantity per place', async () => {
    renderScreen()
    await userEvent.type(await screen.findByRole('textbox', { name: 'Tìm mã hoặc tên' }), 'son')
    const card = await screen.findByRole('listitem', { name: 'SON01 · Sơn lót epoxy' })
    expect(within(card).getByRole('img', { name: 'Sơn lót epoxy' })).toHaveAttribute('src', expect.stringContaining('materials/m-son.jpg'))
    expect(within(card).getByText('Tồn xưởng 12 Lít')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'SON01' })).toHaveAttribute('href', '/vat-tu/truy-xuat?code=SON01')
    expect(within(card).getByText('Kho A / Kệ 1')).toBeInTheDocument()
    expect(within(card).getByText('Kho B')).toBeInTheDocument()
    expect(within(card).getByText('Lô L-01 · HSD 01/12/2026 · 2 Lít')).toBeInTheDocument()
    expect(within(card).getByText('Hết hạn')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: /VT01/ })).toBeNull()
    expectOneHeight(document.body)
  })

  it('counts the alert filter on the filter button in Theo vật tư', async () => {
    renderScreen()
    const badge = () => document.querySelector('[role="search"] .ant-badge sup')?.textContent ?? '0'
    await userEvent.click(await screen.findByRole('button', { name: 'Bộ lọc', expanded: false }))
    await chooseOption('Chế độ xem', 'Theo vật tư')
    await chooseOption('Cảnh báo', 'Chỉ dưới ngưỡng')
    await waitFor(() => expect(badge()).toBe('1'))
  })

  it('shows Chờ sửa of an asset material apart', async () => {
    renderScreen()
    await userEvent.type(await screen.findByRole('textbox', { name: 'Tìm mã hoặc tên' }), 'khoan')
    const card = await screen.findByRole('listitem', { name: 'KHOAN · Máy khoan' })
    expect(within(card).getByText('Tồn xưởng 1 Cái')).toBeInTheDocument()
    expect(within(card).getByText('Chờ sửa 1 Cái')).toBeInTheDocument()
  })
})
