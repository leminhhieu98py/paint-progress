import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { material, project, SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type { Batch, LineProgress, ProjectFigures, Request, RequestLine, StockRow } from '../../../domain/vattu/types'
import { COPYRIGHT } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { OverviewScreen } from './OverviewScreen'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))

const STAMP = { createdAt: '', createdByName: null, updatedAt: '', updatedByName: null }
const SON = material('VT002', 'Lít', 'VTTH_SON', { name: 'Sơn lót', unitPrice: 100, warnThreshold: 20 })
const CHOI = material('VT001', 'Cái', 'VTTH', { name: 'Chổi', unitPrice: 10 })
const GANG = material('VT003', 'Đôi', 'BHLD', { name: 'Găng tay' })
const OLD = material('VT009', 'Cái', 'VTTH', { active: false })
const P1 = project('P1', { name: 'Dự án 1', phase: 'ongoing', endDate: '2026-12-20' })
const P2 = project('P2', { name: 'Dự án 2', phase: 'upcoming' })
const P3 = project('P3', { name: 'Dự án 3', active: false, phase: 'done' })
const P4 = project('P4', { name: 'Dự án 4', phase: 'ongoing' })

vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({
    data: {
      settings: SETTINGS, materials: [SON, CHOI, GANG, OLD], projects: [P1, P2, P3, P4],
      warehouses: [{ id: 'w1', name: 'Kho A', active: true, sort: 1 }], locations: [], usageLocations: [], people: [],
    },
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}))

const api = vi.hoisted(() => ({
  listProjectFigures: vi.fn(),
  listRequests: vi.fn(),
  listRequestLines: vi.fn(),
  listLineProgress: vi.fn(),
  listStock: vi.fn(),
  listBatches: vi.fn(),
  listAssets: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => api)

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
const req = (id: string, projectId: string, number = id): Request => ({
  ...STAMP, id, number, projectId, requestDate: '2026-11-01', approverName: null, note: null, sourceFile: null, historical: false,
})
const rline = (id: string, requestId: string, materialId: string, qty: number, over: Partial<RequestLine> = {}): RequestLine => ({
  ...STAMP, id, requestId, materialId, seq: 1, qty, qtyOnHand: null, needBy: null, purchaseStatus: 'requested', closed: false,
  closedAt: null, cancelled: false, ycxkNo: 'Y1', note: null, historical: false, ...over,
})
const prog = (lineId: string, delivered: number): LineProgress => ({
  lineId, delivered, lastDeliveredOn: null, deliveryCount: 0, putAway: 0, places: null,
})
const stockRow = (materialId: string, qty: number, batchId: string | null = null): StockRow => ({
  materialId, warehouseId: 'w1', locationId: null, batchId, qty, firstInOn: null,
})
const BATCH: Batch = { id: 'b1', materialId: SON.id, batchNo: 'L-01', mfgDate: null, expiryDate: '2026-12-01' }

const bodyRows = () => [...document.querySelectorAll('.ant-table-tbody tr.ant-table-row')] as HTMLElement[]
const cellTexts = (row: HTMLElement) => [...row.querySelectorAll('td')].map((c) => c.textContent)
const card = (label: string) => screen.getAllByTestId('stat-card').find((c) => c.textContent?.startsWith(label)) as HTMLElement

const renderScreen = () => renderApp(<MemoryRouter><OverviewScreen /></MemoryRouter>)

let restore: () => void = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  restore = setViewport(1280)
  role.value = 'admin'
  for (const f of Object.values(api)) f.mockReset()
  api.listProjectFigures.mockResolvedValue([
    fig(P1.id, SON.id, { budget: 10, requested: 8, delivered: 6, issued: 9 }),
    fig(P1.id, CHOI.id, { budget: 4, requested: 2, delivered: 2, issued: 1 }),
    fig(P2.id, GANG.id, { requested: 3, delivered: 3, issued: 3 }),
    fig(P3.id, CHOI.id, { budget: 1, requested: 1, delivered: 1, issued: 1 }),
    fig(P4.id, CHOI.id, { budget: 2 }),
  ])
  api.listRequests.mockResolvedValue([
    req('r1', P1.id, '0001-2026-YCDX'), req('r2', P2.id), req('r3', P3.id), req('r4', P1.id, '0004-2026-YCDX'),
  ])
  api.listRequestLines.mockResolvedValue([
    rline('l1', 'r1', SON.id, 5, { needBy: '2026-12-01' }),
    rline('l2', 'r1', CHOI.id, 2),
    rline('l3', 'r2', GANG.id, 4, { needBy: '2026-11-30' }),
    rline('l4', 'r2', SON.id, 1, { closed: true }),
    rline('l5', 'r3', CHOI.id, 3, { needBy: '2026-10-01' }),
    // A second late line of the same material and project, on another request.
    rline('l7', 'r4', SON.id, 2, { needBy: '2026-12-02' }),
  ])
  api.listLineProgress.mockResolvedValue([prog('l1', 1), prog('l2', 2), prog('l3', 0)])
  api.listStock.mockResolvedValue([stockRow(SON.id, 7, 'b1'), stockRow(CHOI.id, 0), stockRow(GANG.id, 3)])
  api.listBatches.mockResolvedValue([BATCH])
  api.listAssets.mockResolvedValue([])
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('OverviewScreen (VT-DSH-1)', () => {
  it('shows the stat cards: codes, codes in stock (C8), stock value with the unpriced pill, counts by material (B39)', async () => {
    renderScreen()
    await waitFor(() => expect(card('Tổng số mã vật tư')).toHaveTextContent('Tổng số mã vật tư3'))
    expect(card('Tổng tồn kho')).toHaveTextContent('2')
    expect(card('Giá trị tồn kho')).toHaveTextContent('700')
    expect(screen.getByText('mã chưa có đơn giá').parentElement).toHaveTextContent('1')
    expect(card('Vật tư dưới ngưỡng')).toHaveTextContent('1')
    // Active projects by default: P3's open late line is not counted.
    expect(card('Vật tư đang chờ mua')).toHaveTextContent('2')
    expect(card('Vật tư đang chờ mua')).toHaveTextContent('3 dòng')
    expect(card('Vật tư giao trễ')).toHaveTextContent('2')
    expect(card('Vật tư giao trễ')).toHaveTextContent('3 dòng')
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('values each active project: budget, requested, delivered, issued, left, % used, and a total row', async () => {
    renderScreen()
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    expect(cellTexts(bodyRows()[0])).toEqual(['Dự án 1 (P1)', '1.040', '820', '620', '910', '220', '87,5%'])
    // P2: only an unpriced material, no budget value (B38).
    expect(cellTexts(bodyRows()[1])).toEqual(['Dự án 2 (P2)', '-', '0', '0', '0', '-', '-'])
    expect(cellTexts(bodyRows()[2])[0]).toBe('Dự án 4 (P4)')
    const total = document.querySelector('.ant-table-summary tr') as HTMLElement
    expect(cellTexts(total)).toEqual(['Tổng', '1.060', '820', '620', '910', '240', '85,8%'])
  })

  it('filters projects by status and phase on change', async () => {
    renderScreen()
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    await chooseOption('Trạng thái dự án', 'Tất cả trạng thái')
    expect(bodyRows().map((r) => r.querySelector('td')?.textContent)).toEqual(['Dự án 1 (P1)', 'Dự án 2 (P2)', 'Dự án 3 (P3)', 'Dự án 4 (P4)'])
    expect(card('Vật tư giao trễ')).toHaveTextContent('3')
    await chooseOption('Giai đoạn', 'Sắp thi công')
    expect(bodyRows().map((r) => r.querySelector('td')?.textContent)).toEqual(['Dự án 2 (P2)'])
  })

  it('groups alerts by severity then project (B42), with counts and links to the trace', async () => {
    const user = userEvent.setup()
    renderScreen()
    const panel = await screen.findByTestId('vt-alert-panel')
    // Đỏ: P1 two late lines + over request + over received, P2 late, the workshop's expired batch.
    expect(within(panel).getByRole('button', { name: /Đỏ.*6 cảnh báo/ })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: /Cam.*2 cảnh báo/ })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: /Vàng.*1 cảnh báo/ })).toBeInTheDocument()
    // Each severity counts its kinds (final review M-2).
    const red = within(panel).getByRole('button', { name: /Đỏ.*6 cảnh báo/ })
    expect([...red.querySelectorAll('[data-testid="alert-kind-count"]')].map((c) => c.textContent)).toEqual([
      'Quá hạn giao hàng: 3', 'Vượt Budget: 1', 'Vượt số lượng mua: 1', 'Batch hết hạn: 1',
    ])
    const p1 = within(panel).getByRole('button', { name: /Dự án 1 \(P1\).*4/ })
    expect(within(panel).getByRole('button', { name: /Toàn xưởng.*1/ })).toBeInTheDocument()
    await user.click(p1)
    const late = await within(panel).findByText(/Quá hạn giao hàng · trễ 4 ngày/)
    const item = late.closest('li') as HTMLElement
    expect(within(item).getByRole('link', { name: 'VT002 · Sơn lót' })).toHaveAttribute('href', expect.stringMatching(/\/vat-tu\/truy-xuat\?code=VT002$/))
    // A line's alert names its request: the two late lines of VT002 are told apart.
    expect(item).toHaveTextContent('Phiếu 0001-2026-YCDX')
    const other = (await within(panel).findByText(/Quá hạn giao hàng · trễ 3 ngày/)).closest('li') as HTMLElement
    expect(other).toHaveTextContent('Phiếu 0004-2026-YCDX')
    await user.click(within(panel).getByRole('button', { name: /Toàn xưởng.*1/ }))
    const batch = (await within(panel).findByText('Batch hết hạn')).closest('li') as HTMLElement
    expect(within(batch).getByRole('link', { name: 'VT002 · Sơn lót' })).toHaveAttribute('href', expect.stringMatching(/\?code=VT002&batch=L-01$/))
    expect(batch).toHaveTextContent('Lô L-01 · Kho A · HSD 01/12/2026')
  })

  it('lists active projects with a budget and no end date once', async () => {
    const user = userEvent.setup()
    renderScreen()
    const panel = await screen.findByTestId('vt-alert-panel')
    // P4 is active with a budget and no end date; P1 has one, P2 has no budget.
    const header = within(panel).getByRole('button', { name: /Dự án chưa có ngày kết thúc.*1/ })
    await user.click(header)
    expect(await within(panel).findByRole('link', { name: 'Dự án 4 (P4)' })).toHaveAttribute('href', expect.stringMatching(/\?project=P4$/))
    expect(within(panel).getAllByRole('link')).toHaveLength(1)
  })

  it('a viewer sees no write control; the export writes the project rows shown', async () => {
    role.value = 'viewer'
    const user = userEvent.setup()
    renderScreen()
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
      .filter((n) => n === 'Xuất Excel')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
    const arg = buildXlsx.mock.calls[0][0] as { title: string; rows: unknown[]; columns: Array<{ header: string }> }
    expect(arg.rows).toHaveLength(3)
    expect(arg.columns.map((c) => c.header)).toEqual(['Mã dự án', 'Tên dự án', 'Tổng budget', 'Đã đề xuất', 'Đã giao', 'Đã cấp phát', 'Còn lại', '% sử dụng'])
    const pct = (arg.columns as unknown as Array<{ header: string; numFmt?: string; value: (r: unknown) => unknown }>).at(-1)
    expect(pct?.numFmt).toBe('0.0%')
    expect(pct?.value(arg.rows[0])).toBeCloseTo(0.875)
    expect(pct?.value(arg.rows[1])).toBeNull()
    expect(download).toHaveBeenCalledWith(expect.any(Blob), 'TongQuan.xlsx')
  })

  it('on a phone the stat cards are compact, two per row', async () => {
    restore()
    restore = setViewport(390)
    renderScreen()
    await waitFor(() => expect(card('Tổng số mã vật tư')).toHaveTextContent('3'))
    const grid = card('Tổng số mã vật tư').parentElement as HTMLElement
    expect(grid.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))')
  })

  it('says when the figures cannot be read', async () => {
    api.listRequestLines.mockRejectedValue(new Error('Không có quyền'))
    renderScreen()
    expect(await screen.findByText('Không tải được tổng quan')).toBeInTheDocument()
    expect(screen.getByText('Không có quyền')).toBeInTheDocument()
  })
})
