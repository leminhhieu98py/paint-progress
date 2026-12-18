import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DAILY_RP, RP_DIRECT_HOURS, RP_DRAWINGS, RP_ISSUES, RP_MATERIALS, RP_PAINT_SYSTEMS, RP_PLANS, RP_RECEIPTS, RP_STEPS,
  RP_STOCK,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData, GtPctEvent, GtProductivitySlice, GtStockSlice } from '../../../domain/goithau/types'
import { palette } from '../../../theme'
import { keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { OverviewTab } from './OverviewTab'

const role = vi.hoisted(() => ({ current: 'viewer' }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'u', fullName: 'U', role: role.current, active: true } }),
}))
// The forecast, the missing-manpower count and «Năng suất (giờ/m²)» read the Năng suất slice;
// «Bảng vật tư» the stock slice. Pending unless a test resolves them.
const api = vi.hoisted(() => ({ loadProductivitySlice: vi.fn(), loadStockSlice: vi.fn() }))
vi.mock('../../../lib/goithauApi/manpower', () => ({
  loadProductivitySlice: (p: string) => api.loadProductivitySlice(p),
}))
vi.mock('../../../lib/goithauApi/stock', () => ({
  loadStockSlice: (p: string) => api.loadStockSlice(p),
}))
const SLICE: GtProductivitySlice = { hours: RP_DIRECT_HOURS, plans: RP_PLANS }
const STOCK: GtStockSlice = {
  materials: RP_MATERIALS, systems: RP_PAINT_SYSTEMS, stock: RP_STOCK, receipts: RP_RECEIPTS, issues: RP_ISSUES,
}
/** Struct 1,5 h on 10/12, Truss 2 h on 11/12 (and 5 h on an undone event), Floor 0,5 h on 11/12 (R8-WASTE). */
const WASTED: GtPackageData = {
  ...DAILY_RP,
  zoneEvents: DAILY_RP.zoneEvents.map((e) => (
    e.id === 2 ? { ...e, wasteHours: 1.5 } : e.id === 6 ? { ...e, wasteHours: 2 } : e.id === 7 ? { ...e, wasteHours: 5 } : e
  )),
  pctEvents: DAILY_RP.pctEvents.map((e) => (e.id === 4 ? { ...e, wasteHours: 0.5 } : e)),
}

interface CanvasProps {
  imageUrl: string
  cells: { code: string }[]
  cellColors?: Record<string, string>
  cellBands?: Record<string, { color: string; fraction: number }[]>
  hatchedCodes?: string[]
  panZoom?: boolean
  showZoomControls?: boolean
  onCellClick?: unknown
  onSelectDraw?: unknown
}
const canvases = vi.hoisted(() => ({ props: [] as CanvasProps[] }))
vi.mock('../../../canvas/DrawingCanvas', () => ({
  DrawingCanvas: (props: CanvasProps) => {
    canvases.props.push(props)
    return <div data-testid="canvas" />
  },
}))

// The two chart cards are their tasks' own (KPI, Nhân lực, with their tests); Tổng quan
// loads them lazily and hands them its props, which is what these stand-ins keep.
const charts = vi.hoisted(() => ({ kpi: [] as unknown[], manpower: [] as unknown[] }))
vi.mock('../kpi/GtKpiChartCard', () => ({
  default: (props: unknown) => {
    charts.kpi.push(props)
    return <div data-testid="kpi-chart" />
  },
}))
vi.mock('../manpower/GtManpowerChartCard', () => ({
  default: (props: unknown) => {
    charts.manpower.push(props)
    return <div data-testid="manpower-chart" />
  },
}))

/** Where a thumbnail took the reader. */
function Landed() {
  const { pathname, search } = useLocation()
  return <div data-testid="landed">{`${pathname}${search}`}</div>
}

function renderTab(data: GtPackageData = DAILY_RP, urls: Record<string, string> = { 'dr-1': 'https://img/dr-1' }) {
  const value = { data, urls, ...derivePackage(data), reload: vi.fn() }
  return renderApp(
    <MemoryRouter initialEntries={['/goi-thau/pk-rp/tong-quan']}>
      <GtPackageContext.Provider value={value}>
        <Routes>
          <Route path="/goi-thau/:packageId/tong-quan" element={<OverviewTab />} />
          <Route path="/goi-thau/:packageId/tien-do" element={<Landed />} />
        </Routes>
      </GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

const tree = () => screen.getByTestId('gt-overview-tree')
const treeRows = () => [...tree().querySelectorAll<HTMLElement>('tbody tr.ant-table-row')]
const cellTexts = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent)
const today = () => screen.getByTestId('gs-deck-today')
/** The day card's lines in order: a leaf's name above its rows, each row «step | m²». */
const dayLines = () => [...today().querySelectorAll<HTMLElement>('.pp-card > div > div > div')].map((line) => (
  line.children.length === 2 ? `${line.children[0].textContent} | ${line.children[1].textContent}` : line.textContent
))
const materials = () => screen.getByTestId('gt-overview-materials')
/** The test ids of a column's cards, in order. */
const cardIds = (column: HTMLElement) => [...column.children].map((c) => c.getAttribute('data-testid'))

beforeEach(() => {
  setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-14 10:00 in UTC+7.
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.current = 'viewer'
  canvases.props = []
  charts.kpi = []
  charts.manpower = []
  api.loadProductivitySlice.mockReset()
  api.loadProductivitySlice.mockReturnValue(new Promise(() => {}))
  api.loadStockSlice.mockReset()
  api.loadStockSlice.mockReturnValue(new Promise(() => {}))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('OverviewTab (GT-VIEW-1, R8-OV)', () => {
  it('renders the tree header with its InfoTip without a ref landing on a Fragment', async () => {
    // A column title `<>text<InfoTip/></>` let antd's header hand a ref to a
    // React.Fragment, which React reports as an invalid prop in the console.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderTab()
    expect((await screen.findAllByText('Năng suất (giờ/m²)')).length).toBeGreaterThan(0)
    const fragmentErrors = errors.mock.calls.filter((c) => c.some((a) => String(a).includes('React.Fragment')))
    errors.mockRestore()
    expect(fragmentErrors).toEqual([])
  })

  describe('KeyFacts', () => {
    it('reads the DailyRP package: progress, end date and days left -- no m² or zone counts (R8-OV-1)', () => {
      renderTab()
      expect(keyFactTexts(screen.getByTestId('gt-overview-facts'))).toEqual([
        'Tiến độ gói 53,04%',
        'Ngày kết thúc 31/01/2027',
        'còn 48 ngày',
      ])
    })

    it('warns in amber when a set of sibling weights is not 100%', () => {
      const items = DAILY_RP.items.map((i) => (i.id === 'it-truss' ? { ...i, weight: 0.05 } : i))
      renderTab({ ...DAILY_RP, items })
      const pill = screen.getAllByTestId('key-fact').at(-1)!
      expect(pill).toHaveTextContent('Tỉ trọng chưa đủ 100%')
      expect(within(pill).getByRole('img')).toBeInTheDocument()
    })

    it('says the end date has passed', () => {
      renderTab({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, endDate: '2026-12-10' } })
      expect(keyFactTexts(screen.getByTestId('gt-overview-facts'))).toContain('quá 4 ngày')
    })
  })

  describe('Hạng mục', () => {
    it('lists the tree with weight, progress %, m² tương ứng and giờ/m² -- no type, no bars (R8-OV-1, CR-7)', async () => {
      api.loadProductivitySlice.mockResolvedValue(SLICE)
      renderTab()
      expect([...tree().querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
        'STT', 'Hạng mục', 'Tỉ trọng (%)', 'Tiến độ (%)', 'm² tương ứng', 'Năng suất (giờ/m²)',
      ])
      // giờ/m² as Năng suất reads it: a group over its leaves with hours (AM3-1); Floor has none.
      await waitFor(() => expect(treeRows().map(cellTexts)).toEqual([
        ['1', 'DailyRP', '100,00%', '53,04%', '2.732,50', '1,884'],
        ['1.1', 'Structure & Truss Row', '55,00%', '52,25%', '302,50', '1,884'],
        ['1.1.1', 'Structure', '90,00%', '55,00%', '275,00', '2,000'],
        ['1.1.2', 'Truss Row', '10,00%', '27,50%', '27,50', '0,727'],
        ['1.2', 'Floor CD', '45,00%', '54,00%', '2.430,00', '-'],
      ]))
      expect(within(tree()).getByRole('img', { name: 'Chỉ tính các hạng mục đã nhập giờ công trực tiếp' })).toBeInTheDocument()
      expect(within(tree()).queryByRole('progressbar')).toBeNull()
      expect(tree().querySelector('.ant-progress')).toBeNull()
    })

    it('reads "-" for giờ/m² while the hours are on their way or could not be read', async () => {
      const { unmount } = renderTab()
      expect(treeRows().map((r) => cellTexts(r).at(-1))).toEqual(['-', '-', '-', '-', '-'])
      unmount()
      api.loadProductivitySlice.mockRejectedValue(new Error('Mất kết nối'))
      renderTab()
      await waitFor(() => expect(screen.getByTestId('gt-overview-facts')).toHaveTextContent('Dự kiến xong -'))
      expect(treeRows().map((r) => cellTexts(r).at(-1))).toEqual(['-', '-', '-', '-', '-'])
    })

    it('keeps every row on one line, scrolling inside its card (R8-OV-3)', () => {
      renderTab()
      expect((tree().querySelector('.ant-table-content table') as HTMLElement).style.width).toBe('max-content')
      for (const cell of tree().querySelectorAll('thead th, tbody td')) expect(cell).toHaveStyle({ whiteSpace: 'nowrap' })
    })

    it('shows an empty tree as such', () => {
      renderTab({ ...DAILY_RP, items: [], steps: [], pcts: [], zoneEvents: [], pctEvents: [], states: [] })
      expect(within(tree()).getByText('Chưa có hạng mục nào')).toBeInTheDocument()
      expect(screen.queryByTestId('gs-stage-rollup')).toBeNull()
    })
  })

  describe('Tiến độ theo bước · cộng dồn', () => {
    it('rolls up the first leaf, then the leaf chosen', async () => {
      renderTab()
      expect(await optionTitles('Hạng mục')).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD'])
      const rollup = () => screen.getByTestId('gs-stage-rollup')
      const percents = () => within(rollup()).getAllByTestId('gs-stage-percent').map((e) => e.textContent)
      const areas = () => within(rollup()).getAllByTestId('gs-stage-area').map((e) => e.textContent)
      expect(percents()).toEqual(['80,00%', '60,00%', '60,00%', '20,00%', '20,00%'])
      expect(areas()[0]).toBe('400,00 / 500,00 m²')
      // The leaf picker sits in the card's own header, under the gt title; the ring names no deck.
      expect(within(rollup()).getByRole('heading')).toHaveTextContent('Tiến độ theo bước · cộng dồn')
      expect(within(rollup()).getByRole('combobox', { name: 'Hạng mục' })).toBeInTheDocument()
      expect(within(rollup()).getByText('m²')).toBeInTheDocument()
      expect(within(rollup()).queryByText(/sàn/)).toBeNull()

      await chooseOption('Hạng mục', '1.2 Floor CD')
      // Percent leaves through their pseudo-cells (R-PCT): 80/60/40/20/0 of 4 500 m².
      expect(percents()).toEqual(['80,00%', '60,00%', '40,00%', '20,00%', '0,00%'])
      expect(areas()).toEqual([
        '3.600,00 / 4.500,00 m²', '2.700,00 / 4.500,00 m²', '1.800,00 / 4.500,00 m²',
        '900,00 / 4.500,00 m²', '0,00 / 4.500,00 m²',
      ])
      // The ring from the pseudo-cells: 20% of the area at each of Lớp 1..4; Final (0%) has no slice.
      const slices = within(rollup()).getAllByTestId('donut-slice')
      expect(slices.map((p) => [p.getAttribute('aria-label'), p.getAttribute('fill')])).toEqual([
        ['Lớp 1', '#fadb14'], ['Lớp 2', '#bfbfbf'], ['Lớp 3', '#52c41a'], ['Lớp 4', '#1677ff'],
      ])
      expect(new Set(slices.map((p) => p.getAttribute('data-arc'))).size).toBe(1)
    })
  })

  describe('Thông tin nhanh -- Hôm nay', () => {
    it('shows today only, without a date picker or man-hours, and the waste of today and to today', () => {
      renderTab(WASTED)
      expect(within(today()).getByRole('heading')).toHaveTextContent('Thông tin nhanh — Hôm nay')
      expect(within(today()).getByText('Chưa có cập nhật nào trong ngày này')).toBeInTheDocument()
      expect(within(today()).queryByText(/Mhr/)).toBeNull()
      expect(screen.queryByLabelText('Ngày')).toBeNull()
      expect(within(today()).getByText('Giờ hao phí trong ngày').nextElementSibling).toHaveTextContent('0,00')
      // The undone event's 5 h left out: 1,5 + 2 + 0,5.
      expect(within(today()).getByText('Tổng giờ hao phí đến ngày này').nextElementSibling).toHaveTextContent('4,00')
    })

    it('on a work day: its m² per step per leaf and its waste', () => {
      // 2026-12-11 10:00 in UTC+7.
      vi.setSystemTime(new Date('2026-12-11T03:00:00Z'))
      renderTab(WASTED)
      expect(within(today()).getByRole('heading')).toHaveTextContent('Thông tin nhanh — Hôm nay')
      expect(dayLines().slice(0, 11)).toEqual([
        '1.1.1 Structure', 'Lớp 2 | 200,00 m²', 'Lớp 3 | 200,00 m²',
        '1.1.2 Truss Row', 'Lớp 1 | 50,00 m²', 'Lớp 2 | 50,00 m²',
        '1.2 Floor CD', 'Lớp 1 | 1.350,00 m²', 'Lớp 2 | 1.350,00 m²', 'Lớp 3 | 1.350,00 m²', 'Lớp 4 | 900,00 m²',
      ])
      expect(within(today()).getByText('Giờ hao phí trong ngày').nextElementSibling).toHaveTextContent('2,50')
      expect(within(today()).getByText('Tổng giờ hao phí đến ngày này').nextElementSibling).toHaveTextContent('4,00')
      expect(within(today()).queryByText(/Mhr/)).toBeNull()
    })
  })

  describe('Tiến độ (drawings)', () => {
    it('draws each drawing read-only, coloured as Tiến độ, captioned with its name, under «Tiến độ»', () => {
      renderTab()
      const thumbs = screen.getByTestId('gt-drawing-thumbs')
      expect(within(thumbs).getByRole('heading')).toHaveTextContent(/^Tiến độ$/)
      expect(within(thumbs).getByText('Mặt bằng tầng 1')).toBeInTheDocument()
      const p = canvases.props.at(-1)!
      expect(p.imageUrl).toBe('https://img/dr-1')
      expect(p.cells.map((c) => c.code)).toEqual(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'])
      expect(p.cellColors).toEqual({ S1: '#722ed1', S2: '#52c41a', S3: '#fadb14', T1: '#bfbfbf' })
      expect(p.cellBands).toEqual({
        F1: [
          { color: '#1677ff', fraction: 0.2 }, { color: '#52c41a', fraction: 0.2 },
          { color: '#bfbfbf', fraction: 0.2 }, { color: '#fadb14', fraction: 0.2 },
        ],
      })
      expect(p.hatchedCodes).toEqual(['U1'])
      expect(p.showZoomControls).toBe(false)
      expect(p.panZoom).toBeFalsy()
      expect(p.onCellClick).toBeUndefined()
      expect(p.onSelectDraw).toBeUndefined()
    })

    it('opens the drawing on Tiến độ when clicked', async () => {
      renderTab()
      await userEvent.click(screen.getByRole('link', { name: 'Mặt bằng tầng 1' }))
      expect(await screen.findByTestId('landed')).toHaveTextContent('/goi-thau/pk-rp/tien-do?ban-ve=dr-1')
    })

    it('says what a drawing lacks instead of drawing it, in the link\'s name too', () => {
      const bare = { ...RP_DRAWINGS[0], id: 'dr-2', seq: 2, name: 'Mặt bằng tầng 2', imagePath: null, imageW: null, imageH: null }
      renderTab({ ...DAILY_RP, drawings: [...RP_DRAWINGS, bare] }, {})
      const thumbs = screen.getByTestId('gt-drawing-thumbs')
      expect(within(thumbs).getByText('Không tải được bản vẽ')).toBeInTheDocument()
      expect(within(thumbs).getByText('Bản vẽ chưa có ảnh')).toBeInTheDocument()
      expect(within(thumbs).getByRole('link', { name: /^Không tải được bản vẽ\s*Mặt bằng tầng 1$/ })).toBeInTheDocument()
      expect(within(thumbs).getByRole('link', { name: /^Bản vẽ chưa có ảnh\s*Mặt bằng tầng 2$/ })).toBeInTheDocument()
      for (const link of within(thumbs).getAllByRole('link')) expect(link).not.toHaveAttribute('aria-label')
      expect(screen.queryByTestId('canvas')).toBeNull()
    })

    it('says when the package has no drawing', () => {
      renderTab({ ...DAILY_RP, drawings: [], zones: [] })
      expect(within(screen.getByTestId('gt-drawing-thumbs')).getByText('Gói chưa có bản vẽ')).toBeInTheDocument()
    })
  })

  describe('KPI and Nhân lực charts (R8-OV-2)', () => {
    it('loads the KPI card with its scope select and the manpower card on hạng mục and loại, direct / indirect only', async () => {
      renderTab()
      expect(await screen.findByTestId('kpi-chart')).toBeInTheDocument()
      expect(await screen.findByTestId('manpower-chart')).toBeInTheDocument()
      expect(charts.kpi.at(-1)).toEqual({ scopeSelect: true })
      expect(charts.manpower.at(-1)).toEqual({ filters: ['item', 'kind'], roleOptions: false })
    })
  })

  describe('Bảng vật tư (R8-OV-2)', () => {
    it('reads the stock slice of the package and shows the table alone, read-only, one line per row', async () => {
      api.loadStockSlice.mockResolvedValue(STOCK)
      renderTab()
      expect(api.loadStockSlice).toHaveBeenCalledWith('pk-rp')
      expect(within(materials()).getByRole('heading')).toHaveTextContent('Bảng vật tư')
      await waitFor(() => expect(materials().querySelector('.ant-table-tbody tr.ant-table-row')).not.toBeNull())
      expect(within(materials()).queryByRole('search')).toBeNull()
      expect(screen.queryByRole('textbox', { name: 'Tìm vật tư' })).toBeNull()
      expect(screen.queryByRole('combobox', { name: 'Nhóm vật tư' })).toBeNull()
      const headers = [...materials().querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
      expect(headers).toEqual([
        'Tên vật tư', 'ĐVT', 'Nhóm vật tư', 'PMC dự kiến cấp', 'Đã nhận', '% đã nhận', 'Đã xuất', 'Tồn kho',
        'SL còn phải cấp', 'Trạng thái',
      ])
      const first = materials().querySelector('.ant-table-tbody tr.ant-table-row') as HTMLElement
      expect(first.querySelector('td')).toHaveTextContent('Interzinc 52E, Grey')
      for (const td of first.querySelectorAll('td')) expect(td).toHaveStyle({ whiteSpace: 'nowrap' })
      expect((materials().querySelector('.ant-table-content table') as HTMLElement).style.width).toBe('max-content')
    })

    it('gives the admin the plan split, as on Vật tư', async () => {
      role.current = 'admin'
      api.loadStockSlice.mockResolvedValue(STOCK)
      renderTab()
      await waitFor(() => expect(materials().querySelector('.ant-table-tbody tr.ant-table-row')).not.toBeNull())
      const headers = [...materials().querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
      expect(headers).toContain('Tính theo định mức')
      expect(headers).toContain('PMC chốt')
    })

    it('spins in its card until the slice lands, and says a failed read there', async () => {
      const { unmount } = renderTab()
      expect(materials().querySelector('.ant-spin')).not.toBeNull()
      unmount()
      api.loadStockSlice.mockRejectedValue(new Error('Mất kết nối'))
      renderTab()
      expect(await within(materials()).findByText('Không tải được dữ liệu')).toBeInTheDocument()
      expect(within(materials()).getByText('Mất kết nối')).toBeInTheDocument()
      expect(within(materials()).getByRole('heading')).toHaveTextContent('Bảng vật tư')
    })
  })

  describe('read-only for every role (AC-2)', () => {
    for (const r of ['admin', 'contractor', 'viewer', 'gs', 'storekeeper']) {
      it(`renders no write control for ${r}`, async () => {
        role.current = r
        api.loadStockSlice.mockResolvedValue(STOCK)
        renderTab()
        await waitFor(() => expect(materials().querySelector('.ant-table-tbody tr.ant-table-row')).not.toBeNull())
        // The only buttons are the tree's expand toggles and the material table's pager; the drawing is a link.
        const buttons = screen.queryAllByRole('button').filter((b) => (
          !b.classList.contains('ant-table-row-expand-icon') && b.closest('.ant-pagination') === null
        ))
        expect(buttons).toEqual([])
      })
    }
  })

  describe('layout (R8-OV-2, R8-OV-3)', () => {
    for (const width of [1512, 1024, 768]) {
      it(`keeps the rail beside the main column at ${width} px, the cards in order`, async () => {
        setViewport(width)
        renderTab()
        // The rail takes 30% (at least 260 px) so the main column keeps most of a 768 px page.
        expect(screen.getByTestId('gt-overview')).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr) minmax(260px,30%)' })
        await screen.findByTestId('manpower-chart')
        expect(cardIds(screen.getByTestId('gt-overview-main'))).toEqual([
          'gt-overview-tree', 'gt-drawing-thumbs', 'gt-overview-kpi', 'gt-overview-manpower', 'gt-overview-materials',
        ])
        expect(cardIds(screen.getByTestId('gt-overview-rail'))).toEqual(['gs-stage-rollup', 'gs-deck-today'])
      })
    }

    it('stacks the cards in one column on a phone, the leaf picker filling its header', async () => {
      setViewport(390)
      renderTab()
      const grid = screen.getByTestId('gt-overview')
      expect(grid).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr)' })
      await screen.findByTestId('manpower-chart')
      expect(cardIds(grid)).toEqual([
        'gt-overview-tree', 'gs-stage-rollup', 'gs-deck-today', 'gt-drawing-thumbs', 'gt-overview-kpi',
        'gt-overview-manpower', 'gt-overview-materials',
      ])
      // The first column stays in view while the tree scrolls sideways (MOB-01).
      expect(treeRows()[0].querySelector('td')).toHaveClass('ant-table-cell-fix-left')
      // The leaf picker takes the rollup header's free width on a phone.
      const picker = screen.getByRole('combobox', { name: 'Hạng mục' }).closest('.ant-select') as HTMLElement
      expect(picker).toHaveStyle({ width: '100%' })
      expect(picker.parentElement).toHaveStyle({ flex: '1 1 auto' })
    })
  })
})

describe('OverviewTab forecast and missing manpower (GT-FC-1, GT-FC-2)', () => {
  const facts = () => keyFactTexts(screen.getByTestId('gt-overview-facts'))
  const BASE = ['Tiến độ gói 53,04%', 'Ngày kết thúc 31/01/2027', 'còn 47 ngày']

  beforeEach(() => {
    // 2026-12-15 10:00 in UTC+7 (RP_TODAY): the forecast's worked figures.
    vi.setSystemTime(new Date('2026-12-15T03:00:00Z'))
    api.loadProductivitySlice.mockResolvedValue(SLICE)
  })

  it('reads the slice of the package and adds the package forecast against the end date', async () => {
    renderTab()
    expect(api.loadProductivitySlice).toHaveBeenCalledWith('pk-rp')
    await waitFor(() => expect(facts()).toEqual([...BASE, 'Dự kiến xong 20/12/2026', 'Sớm 42 ngày']))
    expect(screen.queryByRole('link', { name: /Chưa nhập nhân lực/ })).toBeNull()
  })

  it('shows no forecast fact while the slice is on its way, and "-" when it could not be read', async () => {
    api.loadProductivitySlice.mockReturnValue(new Promise(() => {}))
    const { unmount } = renderTab()
    expect(facts()).toEqual(BASE)
    unmount()
    api.loadProductivitySlice.mockRejectedValue(new Error('Mất kết nối'))
    renderTab()
    await waitFor(() => expect(facts()).toEqual([...BASE, 'Dự kiến xong -']))
  })

  it('counts the leaves without data in amber', async () => {
    // Floor without its % events: neither hours nor progress to go on.
    renderTab({ ...DAILY_RP, pctEvents: [] })
    await waitFor(() => expect(facts()).toContain('1 hạng mục chưa đủ dữ liệu'))
    expect(facts()).toContain('Dự kiến xong 18/12/2026')
    const pill = screen.getAllByTestId('key-fact').find((f) => f.textContent === '1 hạng mục chưa đủ dữ liệu') as HTMLElement
    expect(pill).toHaveStyle({ color: palette.warning })
  })

  it('says the package is done when every leaf with area is, a leaf without area counting for nothing', async () => {
    const steps = RP_STEPS.filter((s) => s.itemId === 'it-floor')
    const full: GtPctEvent[] = DAILY_RP.pctEvents.slice(0, 1).flatMap((e) => steps.map((s, i) => ({
      ...e, id: 100 + i, stepId: s.id, stepName: s.name, stepSeq: s.seq, fromPct: 0, toPct: 100,
    })))
    renderTab({
      ...DAILY_RP,
      items: [
        ...DAILY_RP.items.filter((i) => i.id === 'it-root' || i.id === 'it-floor'),
        // A leaf whose area is not entered yet: no data (AM3-5), but nothing left to do either.
        { ...DAILY_RP.items[0], id: 'it-zero', seq: 3, name: 'Zero', weight: 0, areaM2: 0 },
      ],
      steps,
      zones: [],
      states: [],
      zoneEvents: [],
      pctEvents: full,
      pcts: steps.map((s) => ({ ...DAILY_RP.pcts[0], stepId: s.id, pct: 100 })),
    })
    await waitFor(() => expect(facts()).toContain('Đã hoàn thành'))
    expect(facts().some((f) => f.startsWith('Dự kiến xong'))).toBe(false)
    expect(facts().some((f) => f.includes('chưa đủ dữ liệu'))).toBe(false)
  })

  for (const r of ['admin', 'contractor', 'gs']) {
    it(`links ${r} to Nhân lực with the days of progress without manpower, in amber`, async () => {
      role.current = r
      renderTab()
      const link = await screen.findByRole('link', { name: 'Chưa nhập nhân lực: 2 ngày' })
      expect(link).toHaveAttribute('href', '/goi-thau/pk-rp/nhan-luc')
      expect(link.closest('[data-testid="key-fact"]')).toHaveStyle({ color: palette.warning })
      expect(facts()).toEqual([
        ...BASE, 'Dự kiến xong 20/12/2026', 'Sớm 42 ngày', 'Chưa nhập nhân lực: 2 ngày',
      ])
    })
  }

  it('gives no missing-manpower link to a read-only role or to a writer of a done package', async () => {
    for (const r of ['viewer', 'storekeeper']) {
      role.current = r
      const { unmount } = renderTab()
      await waitFor(() => expect(facts()).toContain('Sớm 42 ngày'))
      expect(screen.queryByRole('link', { name: /Chưa nhập nhân lực/ })).toBeNull()
      unmount()
    }
    for (const r of ['contractor', 'gs']) {
      role.current = r
      const { unmount } = renderTab({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, status: 'done' } })
      await waitFor(() => expect(facts()).toContain('Sớm 42 ngày'))
      expect(screen.queryByRole('link', { name: /Chưa nhập nhân lực/ })).toBeNull()
      unmount()
    }
  })

  it('shows no link when every day with progress has manpower', async () => {
    role.current = 'contractor'
    const floorHours = ['2026-12-09', '2026-12-11'].map((workDate) => ({
      packageId: DAILY_RP.pkg.id, itemId: 'it-floor', workDate, hours: 8, otHours: 0,
    }))
    api.loadProductivitySlice.mockResolvedValue({ ...SLICE, hours: [...RP_DIRECT_HOURS, ...floorHours] })
    renderTab()
    await waitFor(() => expect(facts().some((f) => f.startsWith('Dự kiến xong'))).toBe(true))
    expect(screen.queryByRole('link', { name: /Chưa nhập nhân lực/ })).toBeNull()
  })
})

describe('OverviewTab bundle (R8-OV-4)', () => {
  /** Every file a module reaches through static imports and re-exports (not `import()`). */
  const staticGraph = (entry: string): Set<string> => {
    const seen = new Set<string>()
    const visit = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const source = readFileSync(file, 'utf8')
      for (const [, spec] of source.matchAll(/^(?:import|export) [^;]*?from '(\.[^']+)'/gm)) {
        const base = resolve(dirname(file), spec)
        const next = [`${base}.tsx`, `${base}.ts`, `${base}/index.ts`].find((f) => {
          try { readFileSync(f); return true } catch { return false }
        })
        if (next) visit(next)
      }
    }
    visit(entry)
    return seen
  }
  const usesRecharts = (file: string) => /from 'recharts'/.test(readFileSync(file, 'utf8'))
  const here = (path: string) => resolve(import.meta.dirname, path)

  it('reaches Recharts only through the lazy KPI and Nhân lực chart chunks', () => {
    const graph = staticGraph(here('OverviewTab.tsx'))
    for (const file of graph) {
      expect(usesRecharts(file), file).toBe(false)
      expect(file, file).not.toMatch(/dashboard\/charts\.tsx$/)
    }
    expect(graph.has(here('../kpi/GtKpiChartCard.tsx'))).toBe(false)
    expect(graph.has(here('../manpower/GtManpowerChartCard.tsx'))).toBe(false)
    // The forecast's figures and Bảng vật tư are in the tab's own chunk.
    expect(graph.has(here('../productivity/productivityFigures.ts'))).toBe(true)
    expect(graph.has(here('../stock/MaterialTable.tsx'))).toBe(true)

    const source = readFileSync(here('OverviewTab.tsx'), 'utf8')
    const lazies = [...source.matchAll(/lazy\(\(\) => import\('([^']+)'\)\)/g)].map((m) => m[1])
    expect(lazies).toEqual(['../kpi/GtKpiChartCard', '../manpower/GtManpowerChartCard'])
    // Those chunks are where Recharts lives.
    for (const spec of lazies) {
      expect([...staticGraph(here(`${spec}.tsx`))].some(usesRecharts), spec).toBe(true)
    }
  })

  it('adds nothing of Tổng quan to the PackageScreen and FieldHeader graphs', () => {
    for (const entry of ['../package/PackageScreen.tsx', '../../gs/FieldHeader.tsx']) {
      const graph = [...staticGraph(here(entry))]
      expect(graph.filter((f) => /goithau\/(overview|kpi|manpower|stock)\//.test(f)), entry).toEqual([])
      expect(graph.some(usesRecharts), entry).toBe(false)
    }
  })
})
