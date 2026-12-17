import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DAILY_RP, RP_DIRECT_HOURS, RP_DRAWINGS, RP_PLANS, RP_STEPS,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData, GtPctEvent, GtProductivitySlice } from '../../../domain/goithau/types'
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
// The forecast and the missing-manpower count read the Năng suất slice; pending unless a test resolves it.
const api = vi.hoisted(() => ({ loadProductivitySlice: vi.fn() }))
vi.mock('../../../lib/goithauApi/manpower', () => ({
  loadProductivitySlice: (p: string) => api.loadProductivitySlice(p),
}))
const SLICE: GtProductivitySlice = { hours: RP_DIRECT_HOURS, plans: RP_PLANS }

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

beforeEach(() => {
  setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-14 10:00 in UTC+7.
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.current = 'viewer'
  canvases.props = []
  api.loadProductivitySlice.mockReset()
  api.loadProductivitySlice.mockReturnValue(new Promise(() => {}))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('OverviewTab (GT-VIEW-1, contract §6.9)', () => {
  describe('KeyFacts', () => {
    it('reads the DailyRP package: progress, m² quy đổi, zone counts, end date and days left', () => {
      renderTab()
      expect(keyFactTexts(screen.getByTestId('gt-overview-facts'))).toEqual([
        'Tiến độ gói 53,04%',
        'm² quy đổi 2.732,50',
        'Zone đang thi công 3',
        'Zone hoàn thành 1',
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
    it('lists the tree with weight, type, progress % and m² quy đổi -- no bars (CR-7)', () => {
      renderTab()
      expect([...tree().querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
        'STT', 'Hạng mục', 'Tỉ trọng (%)', 'Loại', 'Tiến độ (%)', 'm² quy đổi',
      ])
      expect(treeRows().map(cellTexts)).toEqual([
        ['1', 'DailyRP', '100,00%', '-', '53,04%', '2.732,50'],
        ['1.1', 'Structure & Truss Row', '55,00%', '-', '52,25%', '302,50'],
        ['1.1.1', 'Structure', '90,00%', 'Theo zone', '55,00%', '275,00'],
        ['1.1.2', 'Truss Row', '10,00%', 'Theo zone', '27,50%', '27,50'],
        ['1.2', 'Floor CD', '45,00%', 'Theo %', '54,00%', '2.430,00'],
      ])
      expect(within(tree()).queryByRole('progressbar')).toBeNull()
      expect(tree().querySelector('.ant-progress')).toBeNull()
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

  describe('Thông tin nhanh', () => {
    it('opens on today, says when nothing was done, and shows no man-hours', () => {
      renderTab()
      expect(within(today()).getByRole('heading')).toHaveTextContent('Thông tin nhanh — Hôm nay')
      expect(within(today()).getByText('Chưa có cập nhật nào trong ngày này')).toBeInTheDocument()
      expect(within(today()).queryByText(/Mhr/)).toBeNull()
      expect(screen.getByLabelText('Ngày')).toHaveValue('14/12/2026')
    })

    it('switches to another work day: its m² per step per leaf, the title naming the day', async () => {
      renderTab()
      await userEvent.click(screen.getByLabelText('Ngày'))
      const cell = (day: string) => waitFor(() => {
        const td = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
        if (!td) throw new Error(day)
        return td
      })
      expect((await cell('2026-12-15')).classList.contains('ant-picker-cell-disabled')).toBe(true)
      await userEvent.click(await cell('2026-12-11'))
      await waitFor(() => expect(within(today()).getByRole('heading')).toHaveTextContent('Thông tin nhanh — 11/12/2026'))
      expect(dayLines()).toEqual([
        '1.1.1 Structure', 'Lớp 2 | 200,00 m²', 'Lớp 3 | 200,00 m²',
        '1.1.2 Truss Row', 'Lớp 1 | 50,00 m²', 'Lớp 2 | 50,00 m²',
        '1.2 Floor CD', 'Lớp 1 | 1.350,00 m²', 'Lớp 2 | 1.350,00 m²', 'Lớp 3 | 1.350,00 m²', 'Lớp 4 | 900,00 m²',
      ])
      expect(within(today()).queryByText(/Mhr/)).toBeNull()
    })
  })

  describe('Bản vẽ', () => {
    it('draws each drawing read-only, coloured as Tiến độ, captioned with its name', () => {
      renderTab()
      const thumbs = screen.getByTestId('gt-drawing-thumbs')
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

  describe('read-only for every role (AC-2)', () => {
    for (const r of ['admin', 'contractor', 'viewer', 'gs', 'storekeeper']) {
      it(`renders no write control for ${r}`, () => {
        role.current = r
        renderTab()
        // The only buttons are the tree's expand toggles; the drawing is a link.
        const buttons = screen.queryAllByRole('button').filter((b) => !b.classList.contains('ant-table-row-expand-icon'))
        expect(buttons).toEqual([])
      })
    }
  })

  it('keeps the item table full width at 1024 px and puts the side cards beside it from 1200 px', () => {
    setViewport(1024)
    const { unmount } = renderTab()
    expect(screen.getByTestId('gt-overview')).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr)' })
    unmount()
    setViewport(1200)
    renderTab()
    expect(screen.getByTestId('gt-overview')).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr) minmax(320px,372px)' })
  })

  it('stacks the cards in one column on a phone, the leaf picker filling its header', () => {
    setViewport(390)
    renderTab()
    expect(screen.getByTestId('gt-overview')).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr)' })
    expect(screen.getByLabelText('Ngày')).toHaveAttribute('readonly')
    // The leaf picker takes the rollup header's free width on a phone.
    const picker = screen.getByRole('combobox', { name: 'Hạng mục' }).closest('.ant-select') as HTMLElement
    expect(picker).toHaveStyle({ width: '100%' })
    expect(picker.parentElement).toHaveStyle({ flex: '1 1 auto' })
  })
})

describe('OverviewTab forecast and missing manpower (GT-FC-1, GT-FC-2)', () => {
  const facts = () => keyFactTexts(screen.getByTestId('gt-overview-facts'))
  const BASE = [
    'Tiến độ gói 53,04%', 'm² quy đổi 2.732,50', 'Zone đang thi công 3', 'Zone hoàn thành 1', 'Ngày kết thúc 31/01/2027',
    'còn 47 ngày',
  ]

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

  it('keeps Recharts out of Tổng quan: nothing it imports reaches dashboard/charts (R3-BUNDLE)', () => {
    const seen = new Set<string>()
    const visit = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const source = readFileSync(file, 'utf8')
      expect(source, file).not.toMatch(/from 'recharts'/)
      for (const [, spec] of source.matchAll(/^import [^;]*?from '(\.[^']+)'/gm)) {
        const base = resolve(dirname(file), spec)
        expect(base, file).not.toMatch(/dashboard\/charts$/)
        const next = [`${base}.tsx`, `${base}.ts`, `${base}/index.ts`].find((f) => {
          try { readFileSync(f); return true } catch { return false }
        })
        if (next) visit(next)
      }
    }
    visit(resolve(import.meta.dirname, 'OverviewTab.tsx'))
    expect([...seen].some((f) => f.endsWith('productivityFigures.ts'))).toBe(true)
  })
})
