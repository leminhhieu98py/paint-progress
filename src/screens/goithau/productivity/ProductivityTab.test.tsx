import { screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { CATEGORY_TONE } from '../../../components/categoryTone'
import { DAILY_RP, RP_DIRECT_HOURS, RP_PLANS, RP_TODAY } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData, GtProductivitySlice } from '../../../domain/goithau/types'
import { expectLeft } from '../../../test/alignment'
import { expectNoSpecIds, keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { palette } from '../../../theme'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { ForecastCard } from './ForecastCard'
import { leafFigures } from './productivityFigures'
import { ProductivityTab } from './ProductivityTab'

const role = vi.hoisted(() => ({ value: 'viewer' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'u', fullName: 'U', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ loadProductivitySlice: vi.fn() }))
vi.mock('../../../lib/goithauApi/manpower', () => ({
  loadProductivitySlice: (p: string) => api.loadProductivitySlice(p),
}))

// jsdom gives Recharts no size; the figures are productivity.test.ts's. What
// this file checks is what reaches the two charts, so the stand-ins keep their props.
interface HoursProps { data: { day: string; hours: number | null; wasteHours: number | null }[]; showWaste?: boolean }
interface LineProps {
  data: Array<Record<string, string | number | null>>
  stages: { name: string; color: string }[]
  unit?: string
}
const charts = vi.hoisted(() => ({ hours: [] as HoursProps[], lines: [] as LineProps[] }))
vi.mock('../../dashboard/charts', () => ({
  HoursBarChart: (props: HoursProps) => {
    charts.hours.push(props)
    return <div data-testid="hours-chart" />
  },
  EfficiencyLineChart: (props: LineProps) => {
    charts.lines.push(props)
    return <div data-testid="efficiency-chart" />
  },
}))

const SLICE: GtProductivitySlice = { hours: RP_DIRECT_HOURS, plans: RP_PLANS }
/** Struct 1,5 h on 10/12, Truss 2 h on 11/12 (and 5 h on an undone event), Floor 0,5 h on 11/12 (R8-WASTE-3). */
const WASTED: GtPackageData = {
  ...DAILY_RP,
  zoneEvents: DAILY_RP.zoneEvents.map((e) => (
    e.id === 2 ? { ...e, wasteHours: 1.5 } : e.id === 6 ? { ...e, wasteHours: 2 } : e.id === 7 ? { ...e, wasteHours: 5 } : e
  )),
  pctEvents: DAILY_RP.pctEvents.map((e) => (e.id === 4 ? { ...e, wasteHours: 0.5 } : e)),
}

function renderTab(data: GtPackageData = DAILY_RP) {
  return renderApp(
    <MemoryRouter>
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
        <ProductivityTab />
      </GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

const cardOf = (title: string | RegExp) =>
  (screen.queryByRole('heading', { name: title })?.closest('section') ?? null) as HTMLElement | null
const treeCard = () => cardOf('Năng suất theo hạng mục') as HTMLElement
const chartCard = () => cardOf(/^Giờ công và năng suất theo ngày/) as HTMLElement
const forecastCard = () => cardOf('Dự báo hoàn thành') as HTMLElement
const bodyRows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row')]
const cellTexts = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent)
const headers = (root: HTMLElement) => [...root.querySelectorAll('thead th')].map((th) => th.textContent)
const lastHours = () => charts.hours.at(-1) as HoursProps
const lastLine = () => charts.lines.at(-1) as LineProps

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-15 10:00 in UTC+7 (RP_TODAY).
  vi.setSystemTime(new Date('2026-12-15T03:00:00Z'))
  role.value = 'viewer'
  charts.hours = []
  charts.lines = []
  api.loadProductivitySlice.mockReset()
  api.loadProductivitySlice.mockResolvedValue(SLICE)
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('ProductivityTab (GT-PROD-1, GT-FC-1)', () => {
  it('reads its own slice for the package and spins in the first card until it lands', async () => {
    let resolve: (s: GtProductivitySlice) => void = () => {}
    api.loadProductivitySlice.mockReturnValue(new Promise((r) => { resolve = r }))
    renderTab()
    expect(api.loadProductivitySlice).toHaveBeenCalledWith('pk-rp')
    expect(treeCard().querySelector('.ant-spin')).not.toBeNull()
    expect(cardOf('Dự báo hoàn thành')).toBeNull()
    resolve(SLICE)
    await waitFor(() => expect(bodyRows(treeCard())).toHaveLength(5))
  })

  it('says a failed read in a card', async () => {
    api.loadProductivitySlice.mockRejectedValue(new Error('Mất kết nối'))
    renderTab()
    expect(await screen.findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
    expect(screen.queryByTestId('hours-chart')).toBeNull()
  })

  describe('Năng suất theo hạng mục', () => {
    it('gives each item Σ hours / Σ m² tương ứng over its leaves with hours, and the package last (AM3-1)', async () => {
      renderTab()
      await waitFor(() => expect(bodyRows(treeCard())).toHaveLength(5))
      expect(headers(treeCard())).toEqual(['STT', 'Hạng mục', 'Giờ công trực tiếp', 'm² tương ứng', 'Giờ/m²', 'Giờ hao phí'])
      expect(bodyRows(treeCard()).map(cellTexts)).toEqual([
        // AM3-16: a group's m² over all its leaves (as Tổng quan); its giờ/m² over the leaves with hours (AM3-1).
        ['1', 'DailyRP', '570,00', '2.732,50', '1,884', '0,00'],
        ['1.1', 'Structure & Truss Row', '570,00', '302,50', '1,884', '0,00'],
        ['1.1.1', 'Structure', '550,00', '275,00', '2,000', '0,00'],
        ['1.1.2', 'Truss Row', '20,00', '27,50', '0,727', '0,00'],
        ['1.2', 'Floor CD', '0,00', '2.430,00', '-', '0,00'],
      ])
      const total = within(treeCard()).getByTestId('productivity-total')
      expect(cellTexts(total)).toEqual(['', 'Cả gói', '570,00', '2.732,50', '1,884', '0,00'])
      expect(within(treeCard()).getByRole('img', { name: 'Chỉ tính các hạng mục đã nhập giờ công trực tiếp' }))
        .toBeInTheDocument()
      for (const span of total.querySelectorAll('td span')) expect(span).toHaveStyle({ fontWeight: '600' })
      expectLeft(treeCard().querySelectorAll('thead th')[1])
      expectLeft(bodyRows(treeCard())[2].querySelectorAll('td')[1])
      expect(treeCard().querySelector('.ant-pagination')).toBeNull()
    })

    it('adds each item\'s live waste hours to today, a group the sum of its leaves, giờ/m² unchanged (R8-WASTE-3)', async () => {
      renderTab(WASTED)
      await waitFor(() => expect(bodyRows(treeCard())).toHaveLength(5))
      expect(bodyRows(treeCard()).map(cellTexts)).toEqual([
        ['1', 'DailyRP', '570,00', '2.732,50', '1,884', '4,00'],
        ['1.1', 'Structure & Truss Row', '570,00', '302,50', '1,884', '3,50'],
        ['1.1.1', 'Structure', '550,00', '275,00', '2,000', '1,50'],
        ['1.1.2', 'Truss Row', '20,00', '27,50', '0,727', '2,00'],
        ['1.2', 'Floor CD', '0,00', '2.430,00', '-', '0,50'],
      ])
      expect(cellTexts(within(treeCard()).getByTestId('productivity-total')))
        .toEqual(['', 'Cả gói', '570,00', '2.732,50', '1,884', '4,00'])
    })

    it('leaves out waste dated after today', async () => {
      const later = { ...WASTED.zoneEvents[0], id: 99, workDate: '2026-12-16', wasteHours: 7 }
      renderTab({ ...WASTED, zoneEvents: [...WASTED.zoneEvents, later] })
      await waitFor(() => expect(bodyRows(treeCard())).toHaveLength(5))
      expect(cellTexts(within(treeCard()).getByTestId('productivity-total')).at(-1)).toBe('4,00')
    })
  })

  describe('Giờ công và năng suất theo ngày', () => {
    it('charts the package by default: hours bars with waste and the cumulative giờ/m² line', async () => {
      renderTab()
      await waitFor(() => expect(charts.hours.length).toBeGreaterThan(0))
      expect(within(chartCard()).getByRole('heading')).toHaveTextContent('Giờ công và năng suất theo ngày · Cả gói')
      expect(lastHours().showWaste).toBe(true)
      expect(lastHours().data).toEqual([
        { day: '2026-12-08', hours: 80, wasteHours: 0 },
        { day: '2026-12-09', hours: 160, wasteHours: 0 },
        { day: '2026-12-10', hours: 150, wasteHours: 0 },
        { day: '2026-12-11', hours: 180, wasteHours: 0 },
        { day: '2026-12-12', hours: null, wasteHours: null },
        { day: '2026-12-13', hours: null, wasteHours: null },
        { day: '2026-12-14', hours: null, wasteHours: null },
        { day: '2026-12-15', hours: null, wasteHours: null },
      ])
      expect(lastLine().unit).toBe('m² tương ứng')
      expect(lastLine().stages).toEqual([{ name: 'Cả gói', color: palette.categorical[0] }])
      expect(lastLine().data.map((d) => d.day)).toEqual(lastHours().data.map((d) => d.day))
      expect(lastLine().data[0]).toEqual({ day: '2026-12-08', 'Cả gói': null })
      expect(lastLine().data.at(-1)?.['Cả gói']).toBeCloseTo(570 / 302.5, 9)
    })

    it('charts the item chosen in the filter, which applies on change', async () => {
      renderTab()
      await waitFor(() => expect(charts.hours.length).toBeGreaterThan(0))
      expect(await optionTitles('Hạng mục')).toEqual([
        'Cả gói', '1 DailyRP', '1.1 Structure & Truss Row', '1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD',
      ])
      await chooseOption('Hạng mục', '1.1.1 Structure')
      await waitFor(() => expect(within(chartCard()).getByRole('heading'))
        .toHaveTextContent('Giờ công và năng suất theo ngày · 1.1.1 Structure'))
      expect(lastHours().data.map((d) => d.hours)).toEqual([80, 160, 150, 160, null, null, null, null])
      expect(lastLine().stages).toEqual([{ name: '1.1.1 Structure', color: palette.categorical[0] }])
      expect(lastLine().data[1]['1.1.1 Structure']).toBeCloseTo(2.4, 12)
      expect(lastLine().data.at(-1)).toEqual({ day: '2026-12-15', '1.1.1 Structure': 2 })
      // The filter narrows the chart only: the table and the forecast keep the package.
      expect(bodyRows(treeCard())).toHaveLength(5)
      expect(bodyRows(forecastCard())).toHaveLength(3)
    })

    it('stacks the scope\'s waste of each day on its hours (R8-WASTE-3)', async () => {
      renderTab(WASTED)
      await waitFor(() => expect(charts.hours.length).toBeGreaterThan(0))
      expect(lastHours().showWaste).toBe(true)
      expect(lastHours().data.map((d) => d.wasteHours)).toEqual([0, 0, 1.5, 2.5, null, null, null, null])
      expect(lastHours().data.map((d) => d.hours)).toEqual([80, 160, 150, 180, null, null, null, null])
      await chooseOption('Hạng mục', '1.1.2 Truss Row')
      await waitFor(() => expect(within(chartCard()).getByRole('heading'))
        .toHaveTextContent('Giờ công và năng suất theo ngày · 1.1.2 Truss Row'))
      // Truss alone from 11/12: its 2 h; the undone 5 h and the other items' waste left out.
      expect(lastHours().data.map((d) => d.wasteHours)).toEqual([2, null, null, null, null])
    })

    it('says a scope without direct hours instead of drawing empty charts', async () => {
      renderTab()
      await waitFor(() => expect(charts.hours.length).toBeGreaterThan(0))
      await chooseOption('Hạng mục', '1.2 Floor CD')
      expect(await within(chartCard()).findByText('Chưa có giờ công trực tiếp')).toBeInTheDocument()
      expect(within(chartCard()).queryByTestId('hours-chart')).toBeNull()
      expect(within(chartCard()).queryByTestId('efficiency-chart')).toBeNull()
    })
  })

  describe('Dự báo hoàn thành', () => {
    it('gives the package its latest leaf against the end date, and each leaf its path, date and plan gap', async () => {
      renderTab()
      await waitFor(() => expect(bodyRows(forecastCard())).toHaveLength(3))
      expect(keyFactTexts(forecastCard())).toEqual(['dự kiến xong 20/12/2026', 'Sớm 42 ngày'])
      expect(headers(forecastCard())).toEqual([
        'Hạng mục', 'm² tương ứng còn lại', 'Cách tính', 'Số ngày cần', 'Dự kiến xong', 'Kết thúc kế hoạch', 'So với kế hoạch',
      ])
      expect(bodyRows(forecastCard()).map(cellTexts)).toEqual([
        ['1.1.1 Structure', '225,00', 'Giờ công', '4', '18/12/2026', '13/12/2026', 'Trễ 5 ngày'],
        ['1.1.2 Truss Row', '72,50', 'Giờ công', '3', '17/12/2026', '20/12/2026', 'Sớm 3 ngày'],
        ['1.2 Floor CD', '2.070,00', 'Tốc độ', '6', '20/12/2026', '18/12/2026', 'Trễ 2 ngày'],
      ])
      expect(within(forecastCard()).getByRole('img', {
        name: 'Giờ công: m² còn lại × giờ/m² ÷ giờ trung bình mỗi ngày. Tốc độ: m² còn lại ÷ m² tương ứng trung bình mỗi ngày từ ngày cập nhật đầu tiên.',
      })).toBeInTheDocument()
      expectLeft(forecastCard().querySelectorAll('thead th')[0])
      expect(CATEGORY_TONE.gtForecastBasis).toEqual({
        'Giờ công': 'accent', 'Tốc độ': 'info', 'Chưa đủ dữ liệu': 'warn', 'Hoàn thành': 'ok',
      })
    })

    it('counts the leaves without data in amber and shows "-" for what they lack', async () => {
      // Floor without its % events: progress nowhere to count from, no hours either.
      renderTab({ ...DAILY_RP, pctEvents: [] })
      await waitFor(() => expect(bodyRows(forecastCard())).toHaveLength(3))
      expect(keyFactTexts(forecastCard())).toEqual(['dự kiến xong 18/12/2026', 'Sớm 44 ngày', '1 hạng mục chưa đủ dữ liệu'])
      const pill = within(forecastCard()).getAllByTestId('key-fact').at(-1) as HTMLElement
      expect(pill).toHaveStyle({ color: palette.warning })
      expect(cellTexts(bodyRows(forecastCard())[2])).toEqual(['1.2 Floor CD', '4.500,00', 'Chưa đủ dữ liệu', '-', '-', '18/12/2026', '-'])
    })

    it('says the package is done when every leaf with area is, a leaf without area counting for nothing', () => {
      const done = leafFigures(DAILY_RP, derivePackage(DAILY_RP).nodes, derivePackage(DAILY_RP).leaves, SLICE, RP_TODAY)
        .map((f) => ({
          ...f,
          forecast: { ...f.forecast, remainingM2: 0, basis: 'done' as const, daysNeeded: 0, finishDate: null, vsPlanDays: null },
        }))
      const zero = {
        ...done[0],
        node: { ...done[0].node, stt: '1.3', item: { ...done[0].node.item, id: 'it-zero', name: 'Zero', areaM2: 0 } },
        forecast: {
          itemId: 'it-zero', remainingM2: 0, basis: 'none' as const, daysNeeded: null, finishDate: null, planEnd: null,
          vsPlanDays: null,
        },
      }
      const figures = [...done, zero]
      renderApp(<ForecastCard figures={figures} endDate={DAILY_RP.pkg.endDate} />)
      expect(keyFactTexts(forecastCard())).toEqual(['Đã hoàn thành'])
      expect(cellTexts(bodyRows(forecastCard())[0])).toEqual(['1.1.1 Structure', '0,00', 'Hoàn thành', '0', '-', '13/12/2026', '-'])
    })
  })

  describe('read-only for every role (AC-2)', () => {
    for (const r of ['admin', 'contractor', 'gs', 'viewer', 'storekeeper'] as Role[]) {
      it(`renders no write control for ${r}`, async () => {
        role.value = r
        renderTab()
        await waitFor(() => expect(bodyRows(forecastCard())).toHaveLength(3))
        // The only buttons are the tree's expand toggles; the filter is a combobox.
        const buttons = screen.queryAllByRole('button').filter((b) => !b.classList.contains('ant-table-row-expand-icon'))
        expect(buttons).toEqual([])
        expectNoSpecIds()
      })
    }
  })

  it('works at 390 px: the filter in its sheet, first columns pinned, both charts and the forecast', async () => {
    restore()
    restore = setViewport(390)
    renderTab()
    await waitFor(() => expect(bodyRows(forecastCard())).toHaveLength(3))
    expect(screen.getByRole('button', { name: 'Bộ lọc' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Hạng mục' })).toBeNull()
    expect(bodyRows(treeCard())[0].querySelector('td')).toHaveClass('ant-table-cell-fix-left')
    expect(bodyRows(forecastCard())[0].querySelector('td')).toHaveClass('ant-table-cell-fix-left')
    expect(within(chartCard()).getByTestId('hours-chart')).toBeInTheDocument()
    expect(within(chartCard()).getByTestId('efficiency-chart')).toBeInTheDocument()
  })
})
