import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { material, project, SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type { Movement, ProjectFigures } from '../../../domain/vattu/types'
import { COPYRIGHT } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { AnalyticsScreen } from './AnalyticsScreen'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))

const SON = material('VT002', 'Lít', 'VTTH_SON', { name: 'Sơn lót', unitPrice: 100 })
const CHOI = material('VT001', 'Cái', 'VTTH', { name: 'Chổi', unitPrice: 10 })
const GANG = material('VT003', 'Đôi', 'BHLD', { name: 'Găng tay' })
const P1 = project('P1', { name: 'Dự án 1', manager: 'An / Bình', phase: 'ongoing' })
const P2 = project('P2', { name: 'Dự án 2', manager: 'Chi', phase: 'upcoming' })

vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({
    data: { settings: SETTINGS, materials: [SON, CHOI, GANG], projects: [P1, P2], warehouses: [], locations: [], usageLocations: [], people: [] },
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}))

const api = vi.hoisted(() => ({ listMonthlyFigures: vi.fn(), listMovements: vi.fn(), listProjectFigures: vi.fn(), listStock: vi.fn() }))
vi.mock('../../../lib/vattuApi', () => api)

/** The charts stand in: what each is handed, printed. */
interface ChartProps {
  data: unknown; series?: Array<{ key: string; name: string }>; unit: string; testId?: string; name?: string
  tooltipLabel?: (key: string) => string
}
const stub = (p: ChartProps) => (
  <div
    data-testid={p.testId}
    data-unit={p.unit}
    data-series={JSON.stringify(p.series?.map((s) => s.name) ?? [p.name])}
    data-points={JSON.stringify(p.data)}
    data-tip={p.tooltipLabel?.('P1')}
  />
)
vi.mock('./charts', () => ({ VtSeriesChart: stub, VtTopChart: stub }))
vi.mock('./pickChart', () => ({ VtPickSeriesChart: stub }))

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
const otherIn = (materialId: string, qty: number, occurredOn: string): Movement => ({
  id: `o${materialId}${occurredOn}`, kind: 'other_in', materialId, warehouseId: 'w1', locationId: null, batchId: null, qty, occurredOn,
  projectId: null, deliveryId: null, issueLineId: null, pairId: null, reason: null, cancelled: false,
  createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
})

const points = (testId: string) => JSON.parse(screen.getByTestId(testId).getAttribute('data-points') ?? 'null') as Array<Record<string, unknown>>
const seriesOf = (testId: string) => JSON.parse(screen.getByTestId(testId).getAttribute('data-series') ?? '[]') as string[]
const bodyRows = () => [...document.querySelectorAll('.ant-table-tbody tr.ant-table-row')] as HTMLElement[]

let restore: () => void = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  restore = setViewport(1280)
  role.value = 'admin'
  for (const f of Object.values(api)) f.mockReset()
  api.listMonthlyFigures.mockResolvedValue([
    { month: '2026-11-01', projectId: P1.id, materialId: SON.id, requested: 2, delivered: 0, putAway: 3, issued: 5, returned: 1, returnedGood: 1 },
    { month: '2026-12-01', projectId: P2.id, materialId: CHOI.id, requested: 0, delivered: 0, putAway: 1, issued: 4, returned: 0, returnedGood: 0 },
  ])
  api.listMovements.mockResolvedValue([otherIn(SON.id, 2, '2026-11-10')])
  api.listStock.mockResolvedValue([{ materialId: SON.id, warehouseId: 'w1', locationId: null, batchId: null, qty: 5, firstInOn: null }])
  api.listProjectFigures.mockResolvedValue([
    fig(P1.id, SON.id, { budget: 4, requested: 2, issued: 5 }),
    fig(P2.id, CHOI.id, { budget: 10, issued: 4 }),
  ])
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('AnalyticsScreen (VT-ANA-1)', () => {
  it('reads the last 12 months in one monthly call (R-MONTHLY) and draws every chart in value (VND)', async () => {
    renderApp(<AnalyticsScreen />)
    await waitFor(() => expect(points('chart-used')).toHaveLength(12))
    expect(api.listMonthlyFigures).toHaveBeenCalledTimes(1)
    expect(api.listMonthlyFigures).toHaveBeenCalledWith('2026-01-01', '2026-12-05')
    expect(api.listMovements).toHaveBeenCalledTimes(1)
    expect(api.listMovements).toHaveBeenCalledWith({ from: '2026-01-01' })
    expect(api.listStock).toHaveBeenCalledTimes(1)
    expect(points('chart-stock')[11]).toMatchObject({ month: '2026-12', stock: 500 })
    expect(points('chart-stock')[9]).toMatchObject({ month: '2026-10', stock: 300 })
    for (const title of [
      'Trend sử dụng toàn xưởng', 'Sử dụng theo dự án', 'Trend nhập kho', 'Trend cấp phát', 'Trend hoàn trả',
      'Nhu cầu vật tư theo thời gian', 'Budget vs Đề xuất vs Cấp phát', 'Tồn kho theo thời gian', 'Top vật tư sử dụng nhiều',
      'Top vật tư vượt dự kiến',
    ]) expect(screen.getByText(title)).toBeInTheDocument()
    expect(points('chart-used')[10]).toMatchObject({ month: '2026-11', used: 400, issued: 500, returned: 100, putAway: 300, otherIn: 200, requested: 200 })
    expect(screen.getByTestId('chart-used')).toHaveAttribute('data-unit', 'value')
    expect(seriesOf('chart-inbound')).toEqual(['Nhập kho', 'Nhập khác'])
    expect(seriesOf('chart-projects')).toEqual(['Dự án 1 (P1)', 'Dự án 2 (P2)'])
    expect(seriesOf('chart-budget')).toEqual(['Budget', 'Đề xuất', 'Cấp phát'])
    expect(screen.getByTestId('chart-budget')).toHaveAttribute('data-tip', 'Dự án 1 (P1)')
    expect(points('top-over')).toEqual([{ key: SON.id, label: 'VT002', title: 'VT002 · Sơn lót', value: 100 }])
    expect(screen.getByLabelText('Tồn kho toàn xưởng, không theo dự án; không gồm CCDC/MMTB theo mã quản lý')).toBeInTheDocument()
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('one material chosen: every chart in its quantities and unit (R-UNITS)', async () => {
    renderApp(<AnalyticsScreen />)
    await waitFor(() => expect(points('chart-used')).toHaveLength(12))
    await chooseOption('Vật tư', /VT002/)
    expect(screen.getByTestId('chart-used')).toHaveAttribute('data-unit', 'qty')
    expect(screen.getByTestId('top-used')).toHaveAttribute('data-unit', 'qty')
    expect(points('chart-used')[10]).toMatchObject({ used: 4, issued: 5, otherIn: 2 })
    expect(screen.getAllByText('Lít').length).toBeGreaterThan(0)
  })

  it('a project filter leaves Nhập khác out; Giám sát trưởng offers each person once (B40)', async () => {
    renderApp(<AnalyticsScreen />)
    await waitFor(() => expect(points('chart-used')).toHaveLength(12))
    expect(await optionTitles('Giám sát trưởng')).toEqual(['Tất cả giám sát trưởng', 'An', 'Bình', 'Chi'])
    await chooseOption('Giám sát trưởng', 'Chi')
    expect(seriesOf('chart-inbound')).toEqual(['Nhập kho'])
    expect(points('chart-used')[10]).toMatchObject({ used: 0, otherIn: null })
    expect(points('chart-used')[11]).toMatchObject({ used: 40 })
    expect(within(bodyRows()[0]).getAllByRole('cell')[5]).toHaveTextContent(/^-$/)
  })

  it('offers only the materials of the chosen Nhóm and clears the material when the group changes', async () => {
    renderApp(<AnalyticsScreen />)
    await waitFor(() => expect(points('chart-used')).toHaveLength(12))
    await chooseOption('Vật tư', /VT002/)
    expect(screen.getByTestId('chart-used')).toHaveAttribute('data-unit', 'qty')
    await chooseOption('Nhóm', 'VTTH')
    expect(screen.getByTestId('chart-used')).toHaveAttribute('data-unit', 'value')
    // jsdom keeps the Nhóm dropdown unhidden, so the material's is told apart by its options.
    await userEvent.click(screen.getByRole('combobox', { name: 'Vật tư' }))
    await waitFor(() => {
      const titles = [...document.querySelectorAll('.ant-select-dropdown .ant-select-item-option')]
        .map((o) => o.getAttribute('title')).filter((t) => t?.includes(' · '))
      expect(titles).toEqual(['VT001 · Chổi'])
    })
  })

  it('a new time range reads its months in one call', async () => {
    const user = userEvent.setup()
    renderApp(<AnalyticsScreen />)
    await waitFor(() => expect(points('chart-used')).toHaveLength(12))
    const from = screen.getByPlaceholderText('Từ ngày')
    await user.click(from)
    await user.clear(from)
    await user.type(from, '01/10/2026{Enter}')
    const to = screen.getByPlaceholderText('Đến ngày')
    await user.click(to)
    await user.clear(to)
    await user.type(to, '30/11/2026{Enter}')
    await waitFor(() => expect(api.listMonthlyFigures).toHaveBeenLastCalledWith('2026-10-01', '2026-11-30'))
    expect(api.listMovements).toHaveBeenLastCalledWith({ from: '2026-10-01' })
    await waitFor(() => expect(points('chart-used')).toHaveLength(2))
    // One movement read (and one stock read) per range read.
    expect(api.listMovements).toHaveBeenCalledTimes(api.listMonthlyFigures.mock.calls.length)
    expect(api.listStock).toHaveBeenCalledTimes(api.listMonthlyFigures.mock.calls.length)
  })

  it('at 390 px takes the time range as two date fields in the filter sheet', async () => {
    restore()
    restore = setViewport(390)
    const user = userEvent.setup()
    renderApp(<AnalyticsScreen />)
    await waitFor(() => expect(points('chart-used')).toHaveLength(12))
    await user.click(screen.getByRole('button', { name: 'Bộ lọc' }))
    const sheet = await screen.findByRole('dialog', { name: 'Bộ lọc' })
    expect(sheet.querySelector('.ant-picker-range')).toBeNull()
    // No typing on a phone (read-only fields): tap the field, page to the month, tap the day.
    const pickDay = async (name: string, day: string) => {
      await user.click(within(sheet).getByRole('textbox', { name }))
      const open = () => [...document.querySelectorAll<HTMLElement>('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')].at(-1)!
      for (let i = 0; i < 24 && !open().querySelector(`td[title="${day}"]`); i++) {
        const shown = open().querySelector('td.ant-picker-cell-in-view')?.getAttribute('title') ?? ''
        await user.click(open().querySelector<HTMLElement>(day < shown ? '.ant-picker-header-prev-btn' : '.ant-picker-header-next-btn')!)
      }
      await user.click(open().querySelector<HTMLElement>(`td[title="${day}"]`)!)
    }
    await pickDay('Khoảng thời gian – từ ngày', '2026-10-01')
    await pickDay('Khoảng thời gian – đến ngày', '2026-11-30')
    await waitFor(() => expect(api.listMonthlyFigures).toHaveBeenLastCalledWith('2026-10-01', '2026-11-30'))
  })

  it('shows the monthly table; a viewer has no write control and exports the rows shown', async () => {
    role.value = 'viewer'
    const user = userEvent.setup()
    renderApp(<AnalyticsScreen />)
    await waitFor(() => expect(points('chart-used')).toHaveLength(12))
    expect(screen.getByText('Số liệu theo tháng')).toBeInTheDocument()
    expect(bodyRows()).toHaveLength(10)
    expect(within(bodyRows()[0]).getAllByRole('cell')[0]).toHaveTextContent('01/2026')
    const buttons = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(buttons.filter((n) => /Lưu|Sửa|Xoá|Nhập|Thêm/.test(n ?? ''))).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
    const arg = buildXlsx.mock.calls[0][0] as { title: string; rows: unknown[]; columns: Array<{ header: string }> }
    expect(arg.rows).toHaveLength(12)
    expect(arg.title).toBe('Phân tích - Số liệu theo tháng (VND)')
    expect(arg.columns.map((c) => c.header)).toEqual([
      'Tháng', 'Sử dụng (net)', 'Cấp phát', 'Hoàn trả', 'Nhập kho', 'Nhập khác', 'Nhu cầu', 'Tồn kho cuối tháng',
    ])
    expect(download).toHaveBeenCalledWith(expect.any(Blob), 'PhanTich.xlsx')
  })

  it('says when the figures cannot be read', async () => {
    api.listMonthlyFigures.mockRejectedValue(new Error('Không có quyền'))
    renderApp(<AnalyticsScreen />)
    expect(await screen.findByText('Không tải được số liệu')).toBeInTheDocument()
    expect(screen.getByText('Không có quyền')).toBeInTheDocument()
  })
})
