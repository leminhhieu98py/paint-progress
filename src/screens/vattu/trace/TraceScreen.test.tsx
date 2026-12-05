import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { Role } from '../../../auth/AuthProvider'
import { endSession } from '../../../lib/sessionCache'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import { DATA, MASTERS } from './traceFixtures'
import { TraceScreen } from './TraceScreen'

const api = vi.hoisted(() => ({
  listRequests: vi.fn(), listRequestLines: vi.fn(), listLineProgress: vi.fn(), listDeliveries: vi.fn(),
  listBudgetLines: vi.fn(), listProjectFigures: vi.fn(), listStock: vi.fn(), listBatches: vi.fn(),
  listMovements: vi.fn(), listIssues: vi.fn(), listIssueLines: vi.fn(), listAssets: vi.fn(),
  listAssetEvents: vi.fn(), listReturns: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({ ...api, vattuSignedUrls: async () => new Map() }))
const role = vi.hoisted(() => ({ value: 'viewer' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'u', fullName: 'Người Xem', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: async () => {} }),
}))
const exportXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', async (original) => ({
  ...(await original<typeof import('../../../lib/vattu/export')>()),
  buildVtWorkbookXlsx: (sheets: unknown) => exportXlsx(sheets),
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: () => {} }))

function Where() {
  const l = useLocation()
  return <span data-testid="where">{`${l.pathname}${l.search}`}</span>
}

function renderAt(url: string) {
  return renderApp(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/vat-tu/truy-xuat" element={<><TraceScreen /><Where /></>} />
        <Route path="/vat-tu/de-xuat" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const BLOCKS = ['1. Danh mục', '2. Dự trù', '3. Đề xuất mua', '4. Giao hàng', '5. Cấp phát', '6. Hoàn trả', '7. Tồn hiện tại']
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
const findCard = async (title: string) => (await screen.findByRole('heading', { name: title })).closest('section') as HTMLElement
const rowWith = (root: HTMLElement, text: string) => within(root).getByRole('row', { name: new RegExp(text) })

let restore = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  restore = setViewport(1280)
  endSession()
  for (const fn of Object.values(api)) fn.mockReset()
  role.value = 'viewer'
  vt.masters = { ...MASTERS, people: [] }
  api.listRequests.mockResolvedValue(DATA.requests)
  api.listRequestLines.mockResolvedValue(DATA.lines)
  api.listLineProgress.mockResolvedValue(DATA.progress)
  api.listDeliveries.mockResolvedValue(DATA.deliveries)
  api.listBudgetLines.mockResolvedValue(DATA.budgetLines)
  api.listProjectFigures.mockResolvedValue(DATA.figures)
  api.listStock.mockResolvedValue(DATA.stock)
  api.listBatches.mockResolvedValue(DATA.batches)
  api.listMovements.mockResolvedValue(DATA.movements)
  api.listIssues.mockResolvedValue(DATA.issues)
  api.listIssueLines.mockResolvedValue(DATA.issueLines)
  api.listAssets.mockResolvedValue(DATA.assets)
  api.listAssetEvents.mockResolvedValue(DATA.assetEvents)
  api.listReturns.mockResolvedValue(DATA.returns)
  exportXlsx.mockReset()
  exportXlsx.mockResolvedValue(new Blob(['x']))
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('TraceScreen by code (TRC-1, AC-8)', () => {
  it('shows the seven blocks of request §10 and the alerts of the code', async () => {
    renderAt('/vat-tu/truy-xuat?code=VT001')
    expect(await screen.findByRole('heading', { name: '1. Danh mục' })).toBeInTheDocument()
    for (const title of [...BLOCKS, 'Cảnh báo']) expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()

    const catalogue = card('1. Danh mục')
    for (const text of ['VT001', 'Sơn lót epoxy', 'Thùng 20 L', 'Lít', 'VTTH Sơn', '250', '125.000', 'Có']) {
      expect(within(catalogue).getByText(text)).toBeInTheDocument()
    }
    const budget = card('2. Dự trù')
    expect(within(rowWith(budget, 'DA002')).getByText('300')).toBeInTheDocument()
    expect(within(rowWith(budget, 'Tổng')).getByText('1.000')).toBeInTheDocument()

    const requests = card('3. Đề xuất mua')
    expect(within(requests).getByText('50,0% Budget')).toBeInTheDocument()
    const r2 = rowWith(requests, '0101-2026-YCDX-DA002')
    for (const text of ['01/11/2026', '20/11/2026', '200', 'Đã nhập kho một phần', '50', 'trễ 15 ngày', 'Lê Duyệt']) {
      expect(within(r2).getByText(text)).toBeInTheDocument()
    }

    const deliveries = card('4. Giao hàng')
    const d3 = rowWith(deliveries, '25/11/2026')
    for (const text of ['Thiếu 150', 'trễ 5 ngày', 'Kho B', 'Kho B · LOT-A: 50']) expect(within(d3).getByText(text)).toBeInTheDocument()
    expect(within(rowWith(deliveries, '25/10/2026')).getByText('Đủ')).toBeInTheDocument()

    const issues = card('5. Cấp phát')
    const i1 = rowWith(issues, '02/11/2026')
    for (const text of ['Dự án Một (DA001)', '120', 'Nguyễn Đề Nghị', 'Thủ Kho', 'Phạm Nhận', 'Block B1', 'LOT-A', 'Kho A / Kệ 1']) {
      expect(within(i1).getByText(text)).toBeInTheDocument()
    }
    // Who recorded the issue and when (final review M-1).
    expect(within(i1).getByText('Linh')).toBeInTheDocument()
    expect(within(i1).getByText('09:00 01/10/2026')).toBeInTheDocument()

    expect(within(card('6. Hoàn trả')).getByText('Chưa có phiếu trả')).toBeInTheDocument()

    const stock = card('7. Tồn hiện tại')
    expect(within(rowWith(stock, 'Kệ 2')).getByText('LOT-B')).toBeInTheDocument()
    expect(within(stock).getByText('Đang chờ giao')).toBeInTheDocument()

    const alerts = card('Cảnh báo')
    expect(within(alerts).getByText('Quá hạn giao hàng · trễ 15 ngày')).toBeInTheDocument()
    expect(within(alerts).getByText('Batch sắp hết hạn')).toBeInTheDocument()
    expect(within(alerts).getByText('Tồn kho dưới ngưỡng')).toBeInTheDocument()
  })

  it('splits the returns of an asset code into Tốt, Chờ sửa and Thanh lý', async () => {
    renderAt('/vat-tu/truy-xuat?code=MM01')
    const returns = await findCard('6. Hoàn trả')
    expect(within(returns).getByText('Tốt 1')).toBeInTheDocument()
    expect(within(returns).getByText('Chờ sửa 1')).toBeInTheDocument()
    expect(within(returns).getByText('Thanh lý 1')).toBeInTheDocument()
    expect(within(rowWith(returns, 'MM-0003')).getByText('Hư hỏng – cần sửa chữa')).toBeInTheDocument()
    expect(within(card('7. Tồn hiện tại')).getByText('Đang cấp')).toBeInTheDocument()
    const assets = within(card('7. Tồn hiện tại')).getByRole('group', { name: 'Tài sản của mã' })
    expect(assets.style.borderTop).toMatch(/^1px solid/)
  })

  it('links a project, a batch and a phiếu to their own trace or list', async () => {
    renderAt('/vat-tu/truy-xuat?code=VT001')
    const issues = await findCard('5. Cấp phát')
    await userEvent.click(within(rowWith(issues, '02/11/2026')).getByRole('link', { name: 'LOT-A' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/truy-xuat?batch=LOT-A&code=VT001')
    expect(await screen.findByRole('heading', { name: 'Nhật ký lô' })).toBeInTheDocument()
  })

  it('exports the trace shown, a sheet per block', async () => {
    renderAt('/vat-tu/truy-xuat?code=VT001')
    await userEvent.click(await screen.findByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(exportXlsx).toHaveBeenCalledTimes(1))
    const sheets = exportXlsx.mock.calls[0][0] as Array<{ sheetName: string; rows: unknown[] }>
    expect(sheets.map((x) => x.sheetName)).toEqual(['Danh mục', 'Dự trù', 'Đề xuất', 'Giao hàng', 'Cấp phát', 'Hoàn trả', 'Tồn kho', 'Cảnh báo'])
    expect(sheets.find((x) => x.sheetName === 'Cấp phát')?.rows).toHaveLength(3)
  })

  it.each([
    ['/vat-tu/truy-xuat?project=DA002', 'Vật tư'],
    ['/vat-tu/truy-xuat?batch=LOT-A&code=VT001', 'Nhật ký lô'],
    ['/vat-tu/truy-xuat?asset=MM-0002', 'Lịch sử'],
  ])('exports %s too', async (url, first) => {
    renderAt(url)
    await userEvent.click(await screen.findByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(exportXlsx).toHaveBeenCalledTimes(1))
    expect((exportXlsx.mock.calls[0][0] as Array<{ sheetName: string }>)[0].sheetName).toBe(first)
  })

  it('says when the code is unknown', async () => {
    renderAt('/vat-tu/truy-xuat?code=XX9')
    expect(await screen.findByText('Không tìm thấy mã vật tư XX9')).toBeInTheDocument()
  })
})

describe('TraceScreen read-only (AC-2)', () => {
  it.each<Role>(['admin', 'storekeeper', 'gs', 'viewer'])('%s sees no write control', async (r) => {
    role.value = r
    renderAt('/vat-tu/truy-xuat?code=MM01')
    await screen.findByRole('heading', { name: '1. Danh mục' })
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
    const allowed = new Set([...BLOCKS, 'Cảnh báo', 'Xuất Excel'])
    expect(names.filter((n) => !allowed.has(n ?? ''))).toEqual([])
  })
})

describe('TraceScreen search (TRC-5)', () => {
  it('lists the hits as you type and opens the one chosen', async () => {
    renderAt('/vat-tu/truy-xuat')
    expect(await screen.findByText('Nhập mã vật tư, lô, Mã quản lý, dự án hoặc số phiếu')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm truy xuất' }), 'mm-000')
    const hits = await findCard('Kết quả')
    expect(within(hits).getAllByRole('link').map((a) => a.textContent)).toEqual(['MM-0001', 'MM-0002', 'MM-0003', 'MM-0004'])
    await userEvent.click(within(hits).getByRole('link', { name: 'MM-0002' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/truy-xuat?asset=MM-0002')
    const events = await findCard('Lịch sử')
    expect(within(events).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual([
      'Hoàn trả', 'Cấp phát', 'Huỷ cấp phát', 'Cấp phát', 'Đăng ký',
    ])
    expect(screen.getByRole('textbox', { name: 'Tìm truy xuất' })).toHaveValue('')
  })

  it('opens the one exact match by itself and sends a phiếu number to Đề xuất mua', async () => {
    renderAt('/vat-tu/truy-xuat?q=da002')
    expect(await screen.findByRole('heading', { name: 'Vật tư của dự án' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Tìm truy xuất' })).toHaveValue('da002')
    await userEvent.clear(screen.getByRole('textbox', { name: 'Tìm truy xuất' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm truy xuất' }), 'YCXK-0')
    const hits = await findCard('Kết quả')
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('?q=YCXK-0'))
    await userEvent.click(within(hits).getByRole('link', { name: 'YCXK-01' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/de-xuat?q=YCXK-01')
  })
})

describe('TraceScreen exact phiếu or YCXK (M-2)', () => {
  it('goes straight to Đề xuất mua when a link carries the number', async () => {
    renderAt('/vat-tu/truy-xuat?q=ycxk-01')
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/de-xuat?q=YCXK-01'))
  })

  it('keeps a typed exact number on Truy xuất, its hit first, and opens it on Enter', async () => {
    renderAt('/vat-tu/truy-xuat')
    const box = await screen.findByRole('textbox', { name: 'Tìm truy xuất' })
    await userEvent.type(box, 'YCXK-01')
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/truy-xuat?q=YCXK-01'))
    const hits = await findCard('Kết quả')
    expect(within(hits).getAllByRole('link')[0]).toHaveTextContent('YCXK-01')
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/truy-xuat?q=YCXK-01')
    await userEvent.type(box, '{Enter}')
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/de-xuat?q=YCXK-01')
  })
})

describe('TraceScreen session cache (M-3)', () => {
  it('shows the lists read before at once while it reads them again, and forgets them when the session ends', async () => {
    const first = renderAt('/vat-tu/truy-xuat?code=VT001')
    await screen.findByRole('heading', { name: '1. Danh mục' })
    first.unmount()
    for (const fn of Object.values(api)) fn.mockReturnValue(new Promise(() => {}))
    const second = renderAt('/vat-tu/truy-xuat?code=VT001')
    expect(screen.getByRole('heading', { name: '1. Danh mục' })).toBeInTheDocument()
    expect(api.listRequests).toHaveBeenCalledTimes(2)
    second.unmount()
    act(() => endSession())
    renderAt('/vat-tu/truy-xuat?code=VT001')
    expect(screen.queryByRole('heading', { name: '1. Danh mục' })).toBeNull()
  })
})

describe('TraceScreen by project, batch, asset (TRC-2..4)', () => {
  it('shows the VT-CALC row per material of a project', async () => {
    renderAt('/vat-tu/truy-xuat?project=DA002')
    const calc = await findCard('Vật tư của dự án')
    // One wording per concept (final review U8): the project's manager is its Giám sát trưởng.
    expect(within(await findCard('Dự án')).getByText('Giám sát trưởng')).toBeInTheDocument()
    const headers = within(calc).getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual([
      'Mã', 'Tên', 'ĐVT', 'Dự trù', 'Đã đề xuất', '% đã đề xuất', 'Đã giao', 'Chưa giao', 'Đã cấp phát', 'Hoàn trả',
      '% đã sử dụng', 'Budget còn lại', 'Tồn kho (dự án)', 'Nhu cầu mua thêm',
    ])
    const vt001 = rowWith(calc, 'VT001')
    for (const text of ['300', '200', '66,7%', '150', '30', '170', '100']) expect(within(vt001).getAllByText(text).length).toBeGreaterThan(0)
    for (const title of ['Đề xuất mua', 'Giao hàng', 'Cấp phát', 'Hoàn trả', 'Cảnh báo']) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    }
  })

  it('lists both batches of a number two materials share', async () => {
    renderAt('/vat-tu/truy-xuat?batch=LOT-A')
    const hits = await findCard('Kết quả')
    expect(within(hits).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/vat-tu/truy-xuat?batch=LOT-A&code=VT001', '/vat-tu/truy-xuat?batch=LOT-A&code=HIS01',
    ])
  })

  it('follows a batch from put-away to stock to issues and receivers', async () => {
    renderAt('/vat-tu/truy-xuat?batch=LOT-A&code=VT001')
    const ledger = await findCard('Nhật ký lô')
    expect(within(rowWith(ledger, '18/10/2026')).getByText('0100-2026-YCDX-DA001')).toBeInTheDocument()
    expect(within(card('Tồn hiện tại')).getByText('Kho B')).toBeInTheDocument()
    expect(within(rowWith(card('Cấp phát'), '15/11/2026')).getByText('Đỗ Nhận')).toBeInTheDocument()
    expect(within(card('Cảnh báo')).getByText('Không có cảnh báo')).toBeInTheDocument()
  })
})

describe('TraceScreen on a phone (390 px)', () => {
  it('keeps the search on the page and stacks the blocks as collapsible cards', async () => {
    restore()
    restore = setViewport(390)
    renderAt('/vat-tu/truy-xuat?code=VT001')
    await screen.findByRole('heading', { name: '1. Danh mục' })
    expect(screen.getByRole('textbox', { name: 'Tìm truy xuất' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Bộ lọc/ })).toBeNull()
    const toggle = screen.getByRole('button', { name: '5. Cấp phát' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(card('5. Cấp phát')).queryByRole('table')).toBeNull()
  })
})
