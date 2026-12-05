import { renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { material, project, SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type { BudgetHistoryEntry, BudgetLine, ProjectFigures } from '../../../domain/vattu/types'
import { COPYRIGHT } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { BudgetScreen } from './BudgetScreen'
import { useBudgetData } from './useBudgetData'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))

const SON = material('VT002', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy', unitPrice: 100 })
const CHOI = material('VT001', 'Cái', 'VTTH', { name: 'Chổi quét', unitPrice: 10, warnThreshold: 5 })
const GANG = material('VT003', 'Đôi', 'BHLD', { name: 'Găng tay' })
const P1 = project('P1', { name: 'Dự án 1', phase: 'ongoing' })
const P2 = project('P2', { name: 'Dự án 2', phase: 'upcoming' })

const masters = vi.hoisted(() => ({ reload: vi.fn() }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({
    data: {
      settings: SETTINGS, materials: [SON, CHOI, GANG], projects: [P1, P2], warehouses: [], locations: [], usageLocations: [], people: [],
    },
    loading: false,
    error: null,
    reload: masters.reload,
  }),
}))

const api = vi.hoisted(() => ({
  listProjectFigures: vi.fn(),
  listMonthlyFigures: vi.fn(),
  listBudgetLines: vi.fn(),
  listBudgetHistory: vi.fn(),
  listStock: vi.fn(),
  listAssets: vi.fn(),
  updateBudgetLine: vi.fn(),
  importBudget: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => api)

/** The charts stand in: what each is handed, printed. */
vi.mock('../analytics/charts', () => ({
  VtSeriesChart: (p: { data: unknown; series: Array<{ key: string; name: string }>; unit: string }) => (
    <div data-testid={`series-${p.series[0].key}`} data-name={p.series[0].name} data-unit={p.unit} data-points={JSON.stringify(p.data)} />
  ),
  VtTopChart: (p: { data: unknown; unit: string; name: string }) => (
    <div data-testid="top-chart" data-name={p.name} data-unit={p.unit} data-points={JSON.stringify(p.data)} />
  ),
}))

const buildXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', () => ({
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
  vtExportFileName: (s: string) => `${s}.xlsx`,
}))
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => download(...a) }))

const fig = (projectId: string, materialId: string, over: Partial<ProjectFigures> = {}): ProjectFigures => ({
  projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
  returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...over,
})
const line = (projectId: string, materialId: string, qty: number, note: string | null = null): BudgetLine => ({
  id: `l:${projectId}:${materialId}`, projectId, materialId, qty, note, removedAt: null,
  createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
})

const ALL = [
  fig('p:P1', 'm:VT002', { budget: 10, requested: 8, delivered: 6, undelivered: 2, issued: 9, returned: 1, returnedGood: 1 }),
  fig('p:P2', 'm:VT002', { budget: 5, requested: 5, delivered: 5, issued: 2 }),
  fig('p:P1', 'm:VT001', { budget: 4 }),
  fig('p:P2', 'm:VT003', { requested: 3, delivered: 3, issued: 3 }),
]
const NOVEMBER = [
  fig('p:P1', 'm:VT002', { issued: 3, returnedGood: 1, requested: 2 }),
  fig('p:P2', 'm:VT003', { issued: 3 }),
]

const bodyRows = () => [...document.querySelectorAll('.ant-table-tbody tr.ant-table-row')] as HTMLElement[]
const cellTexts = (col: number) => bodyRows().map((r) => r.querySelectorAll('td')[col]?.textContent)
const card = (label: string) => screen.getAllByTestId('stat-card').find((c) => c.textContent?.startsWith(label)) as HTMLElement
const points = (testId: string) => JSON.parse(screen.getByTestId(testId).getAttribute('data-points') ?? 'null') as Array<Record<string, unknown>>

let restore: () => void = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  restore = setViewport(1280)
  role.value = 'admin'
  masters.reload.mockReset().mockResolvedValue(undefined)
  for (const f of Object.values(api)) f.mockReset()
  api.listProjectFigures.mockImplementation(async (range?: { from?: string; to?: string }) => {
    if (range === undefined) return ALL
    return range.from === '2026-11-01' && range.to === '2026-11-30' ? NOVEMBER : []
  })
  api.listMonthlyFigures.mockResolvedValue([
    { month: '2026-11-01', projectId: 'p:P1', materialId: 'm:VT002', requested: 2, delivered: 0, putAway: 0, issued: 3, returned: 1, returnedGood: 1 },
  ])
  api.listBudgetLines.mockResolvedValue([line('p:P1', 'm:VT002', 10, 'đợt 1')])
  api.listStock.mockResolvedValue([
    { materialId: 'm:VT002', warehouseId: 'w1', locationId: null, batchId: null, qty: 7, firstInOn: null },
    { materialId: 'm:VT001', warehouseId: 'w1', locationId: null, batchId: null, qty: 5, firstInOn: null },
  ])
  api.listAssets.mockResolvedValue([])
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('BudgetScreen (VT-BUD)', () => {
  it('shows Toàn xưởng by material with §4 columns, workshop stock and alerts, and the copyright', async () => {
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(cellTexts(0)).toEqual(['VT001', 'VT002', 'VT003']))
    const son = within(bodyRows()[1]).getAllByRole('cell').map((c) => c.textContent)
    // Mã, Tên, ĐVT, Dự trù, Đã đề xuất, % đề xuất, Đã giao, Chưa giao, Đã cấp phát, % sử dụng, Budget còn lại, Tồn kho (dự án), Nhu cầu mua thêm, Tồn kho xưởng
    expect(son.slice(0, 14)).toEqual(['VT002', 'Sơn lót epoxy', 'Lít', '15', '13', '86,7%', '11', '2', '11', '73,3%', '2', '3', '2', '7'])
    expect(within(bodyRows()[1]).getByText('Vượt Budget')).toBeInTheDocument()
    expect(within(bodyRows()[1]).getByRole('link', { name: 'VT002' })).toHaveAttribute('href', '/vat-tu/truy-xuat?code=VT002')
    expect(within(bodyRows()[0]).getByText('Tồn kho dưới ngưỡng')).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Mã dự án' })).toBeNull()
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('switches to Theo dự án: one row per project and material with its note', async () => {
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await chooseOption('Xem', 'Theo dự án')
    expect(cellTexts(0)).toEqual(['P1', 'P1', 'P2', 'P2'])
    expect(cellTexts(1)).toEqual(['VT001', 'VT002', 'VT002', 'VT003'])
    expect(within(bodyRows()[1]).getByText('đợt 1')).toBeInTheDocument()
    expect(within(bodyRows()[0]).getByRole('link', { name: 'P1' })).toHaveAttribute('href', '/vat-tu/truy-xuat?project=P1')
    // No budget line: "-" for the budget and its percentages.
    expect(within(bodyRows()[3]).getAllByRole('cell')[4]).toHaveTextContent('-')
  })

  it('sums the strip over the rows shown, in VND without unpriced codes, with the Vượt Budget and Dưới ngưỡng counts', async () => {
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    expect(card('Tổng budget')).toHaveTextContent('1.540')
    expect(within(card('Tổng budget')).getByTestId('stat-sub')).toHaveTextContent('1.540 VND')
    expect(card('Đã đề xuất')).toHaveTextContent('1.300')
    expect(card('Đã cấp phát')).toHaveTextContent('1.100')
    expect(card('Nhu cầu mua thêm')).toHaveTextContent('240')
    expect(within(card('Vượt Budget')).getByTestId('stat-sub')).toHaveTextContent('1 dòng')
    expect(card('Dưới ngưỡng')).toHaveTextContent('1')
    expect(screen.getByText('mã chưa có đơn giá')).toBeInTheDocument()
    await screen.findByTestId('top-chart')
    expect(points('top-chart')).toEqual([{ key: 'm:VT002', label: 'VT002', title: 'VT002 · Sơn lót epoxy', value: 1000 }])
    await waitFor(() => expect(screen.getByTestId('series-used')).toBeInTheDocument())
    const used = points('series-used')
    expect(used).toHaveLength(12)
    expect(used.find((p) => p.month === '2026-11')).toEqual({ month: '2026-11', used: 200, requested: 200 })
    expect(screen.getByTestId('series-requested')).toHaveAttribute('data-name', 'Đã đề xuất')
    // One read of the last 12 months, not one per month.
    expect(api.listMonthlyFigures).toHaveBeenCalledTimes(1)
    expect(api.listMonthlyFigures).toHaveBeenCalledWith('2026-01-01', '2026-12-05')
    expect(card('Tồn kho (dự án)')).toHaveTextContent('300')
  })

  it('shows quantities in the unit when one material is shown (R-UNITS)', async () => {
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã hoặc tên vật tư' }), 'gang tay')
    await waitFor(() => expect(cellTexts(0)).toEqual(['VT003']))
    expect(card('Đã đề xuất')).toHaveTextContent('3')
    expect(within(card('Đã đề xuất')).getByTestId('stat-sub')).toHaveTextContent('Đôi')
    expect(await screen.findByTestId('top-chart')).toHaveAttribute('data-unit', 'qty')
    expect(screen.queryByText('mã chưa có đơn giá')).toBeNull()
  })

  it('filters by phase, group, alerts and project as they change', async () => {
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await chooseOption('Xem', 'Theo dự án')
    await chooseOption('Giai đoạn', 'Đang thi công')
    expect(cellTexts(0)).toEqual(['P1', 'P1'])
    await chooseOption('Giai đoạn', 'Tất cả giai đoạn')
    await chooseOption('Nhóm', 'BHLĐ')
    expect(cellTexts(1)).toEqual(['VT003'])
    await chooseOption('Nhóm', 'Tất cả nhóm')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Chỉ dòng có cảnh báo' }))
    expect(cellTexts(1)).toEqual(['VT002'])
    await userEvent.click(screen.getByRole('checkbox', { name: 'Chỉ dòng có cảnh báo' }))
    await chooseOption('Dự án', 'Dự án 2 (P2)')
    expect(cellTexts(0)).toEqual(['P2', 'P2'])
    expect(cellTexts(1)).toEqual(['VT002', 'VT003'])
  })

  it('gives read-only roles no write control, but the line history (AC-2)', async () => {
    for (const r of ['gs', 'viewer', 'storekeeper'] as Role[]) {
      role.value = r
      const { unmount } = renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
      await waitFor(() => expect(bodyRows()).toHaveLength(3))
      await chooseOption('Xem', 'Theo dự án')
      expect(screen.queryByRole('button', { name: /Nhập Budget/ })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Tải file mẫu' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Sửa dự trù' })).toBeNull()
      expect(screen.getAllByRole('button', { name: 'Lịch sử dự trù' })).toHaveLength(4)
      expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
      unmount()
    }
  })

  it('lets the admin edit a line in its row, then reads the figures again', async () => {
    api.updateBudgetLine.mockResolvedValue(undefined)
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await chooseOption('Xem', 'Theo dự án')
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Sửa dự trù' }))
    const qty = within(bodyRows()[1]).getByRole('spinbutton', { name: 'Số lượng dự trù' })
    await userEvent.clear(qty)
    await userEvent.type(qty, '12,5')
    const note = within(bodyRows()[1]).getByRole('textbox', { name: 'Ghi chú' })
    await userEvent.clear(note)
    await userEvent.type(note, ' đợt 2 ')
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Lưu dự trù' }))
    await waitFor(() => expect(api.updateBudgetLine).toHaveBeenCalledWith({
      projectId: 'p:P1', materialId: 'm:VT002', qty: 12.5, note: 'đợt 2',
    }))
    expect(api.updateBudgetLine).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Đã lưu dự trù VT002 của dự án P1')).toBeInTheDocument()
    await waitFor(() => expect(api.listBudgetLines).toHaveBeenCalledTimes(2))
    // A budget edit changes no request or issue: the trends are not read again.
    expect(api.listMonthlyFigures).toHaveBeenCalledTimes(1)
  })

  it('shows the server refusal as it is', async () => {
    api.updateBudgetLine.mockRejectedValue(new Error('Chỉ admin được thực hiện thao tác này'))
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await chooseOption('Xem', 'Theo dự án')
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Sửa dự trù' }))
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Lưu dự trù' }))
    expect(await screen.findByText('Chỉ admin được thực hiện thao tác này')).toBeInTheDocument()
  })

  it('shows a line history newest first: who, when, source, old → new', async () => {
    const entry = (id: string, source: BudgetHistoryEntry['source'], oldQty: number | null, newQty: number | null, createdAt: string, materialId = 'm:VT002'): BudgetHistoryEntry => ({
      id, projectId: 'p:P1', materialId, oldQty, newQty, source, importId: null, createdAt, createdByName: 'Linh',
    })
    api.listBudgetHistory.mockResolvedValue([
      entry('h1', 'import_plan', null, 8, '2026-11-01T02:00:00Z'),
      entry('h2', 'edit', 8, 10, '2026-12-01T02:00:00Z'),
    ])
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await chooseOption('Xem', 'Theo dự án')
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Lịch sử dự trù' }))
    const dialog = await screen.findByRole('dialog')
    expect(api.listBudgetHistory).toHaveBeenCalledWith({ projectId: 'p:P1', materialId: 'm:VT002' })
    expect(within(dialog).getByText('Lịch sử dự trù VT002 · P1')).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getAllByRole('row')).toHaveLength(3))
    const rows = within(dialog).getAllByRole('row').slice(1).map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent))
    expect(rows).toEqual([
      ['09:00 01/12/2026', 'Linh', 'Sửa', '8', '10'],
      ['09:00 01/11/2026', 'Linh', 'Nhập Plan', '-', '8'],
    ])
  })

  it('reads the figures of the time range for the rows and the trends, while alerts stay all-time', async () => {
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    const [from, to] = screen.getAllByPlaceholderText(/Từ ngày|Đến ngày/)
    await userEvent.click(from)
    await userEvent.type(from, '01/11/2026{Enter}')
    await userEvent.type(to, '30/11/2026{Enter}')
    await waitFor(() => expect(api.listProjectFigures).toHaveBeenCalledWith({ from: '2026-11-01', to: '2026-11-30' }))
    // November alone: its figures in the rows.
    await waitFor(() => expect(cellTexts(0)).toEqual(['VT002', 'VT003']))
    const son = within(bodyRows()[0]).getAllByRole('cell').map((c) => c.textContent)
    expect(son[4]).toBe('2')
    expect(son[8]).toBe('3')
    // VT003 issued 3 against 0 requested in November, but 3 of 3 all-time: no Vượt Budget.
    expect(within(bodyRows()[1]).getAllByRole('cell')[8]).toHaveTextContent('3')
    expect(within(bodyRows()[1]).queryByText('Vượt Budget')).toBeNull()
    expect(within(bodyRows()[0]).getByText('Vượt Budget')).toBeInTheDocument()
    await waitFor(() => expect(api.listMonthlyFigures).toHaveBeenLastCalledWith('2026-11-01', '2026-11-30'))
    // The export says which range its figures are of (final review M-4).
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
    expect((buildXlsx.mock.calls[0][0] as { title: string }).title).toBe('Budget - Toàn xưởng (01/11/2026 - 30/11/2026)')
  })

  it('exports the rows shown with the view columns', async () => {
    renderApp(<MemoryRouter><BudgetScreen /></MemoryRouter>)
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await chooseOption('Nhóm', 'VTTH Sơn')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'Budget.xlsx'))
    const arg = buildXlsx.mock.calls[0][0] as { rows: Array<{ key: string }>; columns: Array<{ header: string }>; title: string }
    expect(arg.rows.map((r) => r.key)).toEqual(['m:VT002'])
    expect(arg.title).toBe('Budget - Toàn xưởng')
    expect(arg.columns.map((c) => c.header)).toContain('Tồn kho xưởng')
  })
})

describe('useBudgetData', () => {
  it('reads the figures of the time filter besides the all-time ones', async () => {
    const { result } = renderHook(() => useBudgetData('2026-11-01', '2026-11-30'))
    await waitFor(() => expect(result.current.range).toEqual(NOVEMBER))
    expect(result.current.all).toEqual(ALL)
    expect(api.listProjectFigures).toHaveBeenCalledWith({ from: '2026-11-01', to: '2026-11-30' })
    expect(result.current.stock?.get('m:VT002')).toBe(7)
  })
})
