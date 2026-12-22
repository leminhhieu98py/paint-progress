import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useMemo, useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_DRAWINGS, RP_PLANS, RP_PLAN_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { PLANNED_FILL_OPACITY } from '../../../domain/lens'
import type { ZoneLabel } from '../../../domain/plan'
import type { GtPackageData } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { ProgressTab } from './ProgressTab'

const role = vi.hoisted(() => ({ current: 'contractor' }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.current, active: true } }),
}))
const api = vi.hoisted(() => ({
  setZoneSteps: vi.fn(), setItemPcts: vi.fn(), undoZoneEvent: vi.fn(), undoPctEvent: vi.fn(), listZoneNotes: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/progress', () => ({
  setZoneSteps: (input: unknown) => api.setZoneSteps(input),
  setItemPcts: (input: unknown) => api.setItemPcts(input),
  undoZoneEvent: (id: number) => api.undoZoneEvent(id),
  undoPctEvent: (id: number) => api.undoPctEvent(id),
  listZoneNotes: (id: string) => api.listZoneNotes(id),
}))
const plans = vi.hoisted(() => ({ loadPlanSlice: vi.fn(), deletePlanZone: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  loadPlanSlice: (packageId: string) => plans.loadPlanSlice(packageId),
  deletePlanZone: (id: string) => plans.deletePlanZone(id),
}))

interface CanvasProps {
  imageUrl: string
  cells: { code: string }[]
  selectedCodes: string[]
  cellColors?: Record<string, string>
  cellBands?: Record<string, { color: string; fraction: number }[]>
  hatchedCodes?: string[]
  cellOpacities?: Record<string, number>
  outlineColors?: Record<string, string>
  zoneLabels?: ZoneLabel[]
  panZoom?: boolean
  onCellClick?: (code: string, additive: boolean) => void
  onSelectDraw?: (rect: { x: number; y: number; w: number; h: number }) => void
}
const canvas = vi.hoisted(() => ({ props: null as CanvasProps | null }))
vi.mock('../../../canvas/DrawingCanvas', () => ({
  DrawingCanvas: (props: CanvasProps) => {
    canvas.props = props
    return (
      <div data-testid="canvas">
        <div data-testid="selection">{[...props.selectedCodes].sort().join(',')}</div>
        {props.cells.map((c) => (
          <button key={c.code} type="button" onClick={() => props.onCellClick?.(c.code, false)}>{`zone ${c.code}`}</button>
        ))}
        {props.onSelectDraw && (
          <button type="button" onClick={() => props.onSelectDraw?.({ x: 0, y: 0, w: 1, h: 0.15 })}>quét hàng trên</button>
        )}
      </div>
    )
  },
}))

const reload = vi.fn()
/** Reads the page's rows again (new arrays, as a real read); a test makes `reload` call it. */
const rereadRows = { current: () => {} }

function Package({ initial, urls }: { initial: GtPackageData; urls: Record<string, string> }) {
  const [data, setData] = useState(initial)
  useEffect(() => {
    rereadRows.current = () => setData((d) => ({ ...d, states: [...d.states], zoneEvents: [...d.zoneEvents] }))
  })
  const value = useMemo(() => ({ data, urls, ...derivePackage(data), reload }), [data, urls])
  return <GtPackageContext.Provider value={value}><ProgressTab /></GtPackageContext.Provider>
}

function renderTab(
  data: GtPackageData = DAILY_RP,
  path = '/goi-thau/pk-rp/tien-do',
  urls: Record<string, string> = { 'dr-1': 'https://img/dr-1' },
) {
  return renderApp(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/goi-thau/:packageId/tien-do"
          element={<Package initial={data} urls={urls} />}
        />
      </Routes>
    </MemoryRouter>,
  )
}

const tap = (code: string) => userEvent.click(screen.getByRole('button', { name: `zone ${code}` }))
/** The drawing card: its «Hạng mục» is the drawing's filter, not the rail's leaf select. */
const drawingCard = () => screen.getByTestId('gt-drawing-card')
const pickItem = (label: string) => chooseOption('Hạng mục', label, drawingCard())

beforeEach(() => {
  setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.current = 'contractor'
  canvas.props = null
  reload.mockReset().mockResolvedValue(undefined)
  api.setZoneSteps.mockReset().mockResolvedValue({ changed: 2, skipped: 0 })
  api.setItemPcts.mockReset().mockResolvedValue({ changed: 1 })
  api.listZoneNotes.mockReset().mockResolvedValue([])
  plans.loadPlanSlice.mockReset().mockResolvedValue({ plans: [], planZones: [] })
  plans.deletePlanZone.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('ProgressTab (contract §6.7, GT-UPD-1, GT-VIEW-2/3)', () => {
  it('paints the drawing: step colours, percent bands, unassigned hatched', async () => {
    renderTab()
    await screen.findByTestId('canvas')
    const p = canvas.props!
    expect(p.imageUrl).toBe('https://img/dr-1')
    expect(p.panZoom).toBe(true)
    expect(p.cells.map((c) => c.code)).toEqual(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'])
    expect(p.cellColors).toEqual({ S1: '#722ed1', S2: '#52c41a', S3: '#fadb14', T1: '#bfbfbf' })
    expect(p.cellBands).toEqual({
      F1: [
        { color: '#1677ff', fraction: 0.2 }, { color: '#52c41a', fraction: 0.2 },
        { color: '#bfbfbf', fraction: 0.2 }, { color: '#fadb14', fraction: 0.2 },
      ],
    })
    expect(p.hatchedCodes).toEqual(['U1'])
    expect(p.cellOpacities).toBeUndefined()
  })

  it('dims the zones of other items when one item is chosen', async () => {
    renderTab()
    await pickItem('1.1.2 Truss Row')
    expect(canvas.props!.cellOpacities).toEqual({ S1: 0.25, S2: 0.25, S3: 0.25, S4: 0.25, F1: 0.25, U1: 0.25 })
    // Another item's bands are not drawn at all: a band layer cannot be dimmed.
    expect(canvas.props!.cellBands).toEqual({})
    await pickItem('1.2 Floor CD')
    expect(Object.keys(canvas.props!.cellBands ?? {})).toEqual(['F1'])
  })

  it('has no step key under the drawing any more (R8-PROG-1)', async () => {
    renderTab()
    await screen.findByTestId('canvas')
    expect(screen.queryByTestId('gt-progress-legend')).toBeNull()
    expect(within(drawingCard()).queryByText('Chưa bắt đầu')).toBeNull()
  })

  describe('layout (R8-PROG-1)', () => {
    const order = (root: HTMLElement) => [...root.querySelectorAll('[data-testid]')]
      .map((e) => e.getAttribute('data-testid'))
      .filter((id) => ['gt-drawing-card', 'gt-percent-items', 'gt-item-progress', 'gs-deck-today', 'gt-plan-list'].includes(id ?? ''))
    const rollup = () => screen.getByRole('heading', { name: 'Tiến độ theo bước · cộng dồn' })

    for (const width of [1512, 1024, 768]) {
      it(`at ${width} px: the drawing and «Hạng mục theo %» left, the rail right`, async () => {
        setViewport(width)
        renderTab()
        await screen.findByTestId('canvas')
        expect(screen.getByTestId('gt-progress')).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr) minmax(320px,372px)' })
        expect(order(screen.getByTestId('gt-progress-main'))).toEqual(['gt-drawing-card', 'gt-percent-items'])
        const rail = screen.getByTestId('gt-progress-rail')
        expect(order(rail)).toEqual(['gt-item-progress', 'gs-deck-today'])
        expect(rail).toContainElement(rollup())
        expect(rollup().compareDocumentPosition(screen.getByTestId('gs-deck-today')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      })
    }

    it('at 390 px: one column, the drawing first, then the percent items and the rail', async () => {
      setViewport(390)
      renderTab()
      await screen.findByTestId('canvas')
      const grid = screen.getByTestId('gt-progress')
      expect(grid).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr)' })
      expect(screen.queryByTestId('gt-progress-rail')).toBeNull()
      expect(order(grid)).toEqual(['gt-drawing-card', 'gt-percent-items', 'gt-item-progress', 'gs-deck-today'])
    })

    it('keeps the drawing and hạng mục selects in the drawing card, the drawing switchable on an empty one', async () => {
      const second = { ...RP_DRAWINGS[0], id: 'dr-2', seq: 2, name: 'Mặt bằng tầng 2', imagePath: 'pk-rp/dr-2.png' }
      renderTab({ ...DAILY_RP, drawings: [...RP_DRAWINGS, second] }, undefined, { 'dr-1': 'https://img/dr-1', 'dr-2': 'https://img/dr-2' })
      await screen.findByTestId('canvas')
      expect(within(drawingCard()).getByRole('combobox', { name: 'Bản vẽ' })).toBeInTheDocument()
      expect(within(drawingCard()).getByRole('combobox', { name: 'Hạng mục' })).toBeInTheDocument()
      await chooseOption('Bản vẽ', 'Mặt bằng tầng 2', drawingCard())
      expect(await within(drawingCard()).findByText('Bản vẽ chưa có zone')).toBeInTheDocument()
      await chooseOption('Bản vẽ', 'Mặt bằng tầng 1', drawingCard())
      expect(await screen.findByTestId('canvas')).toBeInTheDocument()
    })
  })

  describe('the rail (R8-PROG-1 a-c)', () => {
    const rail = () => screen.getByTestId('gt-progress-rail')

    it('reads progress by item, and the steps of the leaf picked in its own «Hạng mục»', async () => {
      renderTab()
      const items = within(await screen.findByTestId('gt-item-progress'))
      expect(within(items.getByRole('row', { name: /1\.1\.1 Structure/ })).getByText('55,00%')).toBeInTheDocument()
      const rollupCard = screen.getByRole('heading', { name: 'Tiến độ theo bước · cộng dồn' }).closest('section') as HTMLElement
      expect(rail()).toContainElement(rollupCard)
      await chooseOption('Hạng mục', '1.2 Floor CD', rollupCard)
      expect(within(rollupCard).getByText('Final')).toBeInTheDocument()
      // The drawing's own filter is untouched by the rail's.
      expect(canvas.props!.cellOpacities).toBeUndefined()
    })

    it('shows a day\'s work and its waste hours, today by default, another day from «Ngày»', async () => {
      const zoneEvents = DAILY_RP.zoneEvents.map((e) => (e.id === 5 ? { ...e, wasteHours: 1.5, wasteReason: '8.1 Thời tiết' } : e))
      const pctEvents = DAILY_RP.pctEvents.map((e) => (e.id === 4 ? { ...e, wasteHours: 2, wasteReason: '8.5 Cúp điện' } : e))
      renderTab({ ...DAILY_RP, zoneEvents, pctEvents })
      const today = within(await screen.findByTestId('gs-deck-today'))
      expect(today.getByRole('heading', { name: 'Thông tin nhanh — Hôm nay' })).toBeInTheDocument()
      const value = (label: string) => today.getByText(label).parentElement?.lastElementChild?.textContent
      expect(value('Giờ hao phí trong ngày')).toBe('0,00')
      expect(value('Tổng giờ hao phí đến ngày này')).toBe('3,50')

      await userEvent.click(today.getByLabelText('Ngày'))
      const cell = await waitFor(() => {
        const c = document.querySelector<HTMLElement>('.ant-picker-dropdown td[title="2026-12-11"]')
        if (!c) throw new Error('no day cell')
        return c
      })
      await userEvent.click(cell)
      expect(await today.findByRole('heading', { name: 'Thông tin nhanh — 11/12/2026' })).toBeInTheDocument()
      expect(value('Giờ hao phí trong ngày')).toBe('3,50')
      expect(value('Tổng giờ hao phí đến ngày này')).toBe('3,50')
    })
  })

  it('opens what a tapped zone needs: unassigned says so, a zone item the zone dialog, a percent item its %', async () => {
    renderTab()
    await tap('U1')
    expect(await screen.findByText('Zone chưa gán hạng mục')).toBeInTheDocument()
    await tap('S3')
    expect(await screen.findByText('Zone S3 · 1.1.1 Structure')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await tap('F1')
    expect(await screen.findByText('Nhập % · 1.2 Floor CD')).toBeInTheDocument()
  })

  it('updates several zones of ONE item with «Chọn nhiều» in one call', async () => {
    renderTab()
    await userEvent.click(await screen.findByRole('button', { name: /Chọn nhiều/ }))
    await tap('S3')
    await tap('S4')
    expect(screen.getByTestId('selection')).toHaveTextContent('S3,S4')
    expect(screen.getByText('Đã chọn 2 zone')).toBeInTheDocument()
    await tap('T1')
    expect(await screen.findByText('Chỉ chọn các zone cùng một hạng mục')).toBeInTheDocument()
    expect(screen.getByTestId('selection')).toHaveTextContent('S3,S4')
    await tap('S4')
    await tap('S4')

    await userEvent.click(screen.getByRole('button', { name: 'Cập nhật 2 zone' }))
    expect(await screen.findByText('2 zone · 1.1.1 Structure')).toBeInTheDocument()
    await chooseOption('Bước', 'Lớp 2')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Giờ hao phí' }), '0')
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
    expect(api.setZoneSteps).toHaveBeenCalledWith(expect.objectContaining({ zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s2' }))
    expect(await screen.findByText('Đã cập nhật 2 zone')).toBeInTheDocument()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('selection')).toHaveTextContent('')
  })

  it('box-selects the zones of one item on a desktop, and «Bỏ chọn» clears them', async () => {
    renderTab()
    await userEvent.click(await screen.findByRole('button', { name: /Chọn nhiều/ }))
    await pickItem('1.1.1 Structure')
    await userEvent.click(screen.getByRole('button', { name: 'quét hàng trên' }))
    expect(screen.getByTestId('selection')).toHaveTextContent('S1,S2,S3,S4')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }))
    expect(screen.getByTestId('selection')).toHaveTextContent('')
    expect(screen.getByRole('button', { name: 'Cập nhật 0 zone' })).toBeDisabled()
  })

  it('selects at most 500 zones, saying «Tối đa 500 zone một lần» on a tap or a sweep beyond', async () => {
    const base = DAILY_RP.zones.find((z) => z.code === 'S1')!
    const extra = Array.from({ length: 496 }, (_, i) => ({ ...base, id: `z-q${i}`, code: `Q${i}`, x: 0.5 + i / 1000, w: 0.0005 }))
    const lone = { ...base, id: 'z-lone', code: 'L1', x: 0.5, y: 0.6 }
    renderTab({ ...DAILY_RP, zones: [...DAILY_RP.zones, ...extra, lone] })
    await userEvent.click(await screen.findByRole('button', { name: /Chọn nhiều/ }))
    await pickItem('1.1.1 Structure')
    await userEvent.click(screen.getByRole('button', { name: 'quét hàng trên' }))
    expect(screen.getByText('Đã chọn 500 zone')).toBeInTheDocument()
    await tap('L1')
    expect(await screen.findByText('Tối đa 500 zone một lần')).toBeInTheDocument()
    expect(screen.getByText('Đã chọn 500 zone')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }))
    await tap('L1')
    const said = screen.getAllByText('Tối đa 500 zone một lần').length
    await userEvent.click(screen.getByRole('button', { name: 'quét hàng trên' }))
    await waitFor(() => expect(screen.getAllByText('Tối đa 500 zone một lần').length).toBe(said + 1))
    expect(screen.getByText('Đã chọn 1 zone')).toBeInTheDocument()
  }, 30_000)

  it('keeps the selection bar over the phone\'s tab bar', async () => {
    setViewport(390)
    renderTab()
    await userEvent.click(await screen.findByRole('button', { name: /Chọn nhiều/ }))
    await tap('S3')
    const bar = screen.getByTestId('gt-selection-bar')
    expect(bar).toHaveStyle({ position: 'sticky' })
    expect(within(bar).getByText('Đã chọn 1 zone')).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Cập nhật 1 zone' })).toBeEnabled()
    expect(canvas.props!.onSelectDraw).toBeUndefined()
  })

  it('lists the percent items with their % and last update', async () => {
    renderTab()
    const card = within(await screen.findByTestId('gt-percent-items'))
    expect(card.getByText('Hạng mục theo %')).toBeInTheDocument()
    const row = card.getByRole('row', { name: /1\.2 Floor CD/ })
    expect(within(row).getByText('4.500,00')).toBeInTheDocument()
    expect(within(row).getByText('54,00%')).toBeInTheDocument()
    expect(within(row).getByText('11/12/2026')).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Nhập %' }))
    expect(await screen.findByText('Nhập % · 1.2 Floor CD')).toBeInTheDocument()
  })

  it('gives the percent card\'s «Thao tác» room for its header on one line (MOB-01)', async () => {
    renderTab()
    const card = await screen.findByTestId('gt-percent-items')
    expect(card.querySelector('col[style*="width: 110px"]')).not.toBeNull()
  })

  it('opens the drawing named in ?ban-ve=', async () => {
    const second = { ...RP_DRAWINGS[0], id: 'dr-2', seq: 2, name: 'Mặt bằng tầng 2', imagePath: 'pk-rp/dr-2.png' }
    renderTab(
      { ...DAILY_RP, drawings: [...RP_DRAWINGS, second] },
      '/goi-thau/pk-rp/tien-do?ban-ve=dr-2',
      { 'dr-1': 'https://img/dr-1', 'dr-2': 'https://img/dr-2' },
    )
    await screen.findByText('Bản vẽ chưa có zone')
    expect(screen.queryByTestId('canvas')).toBeNull()
  })

  it('says what is missing: no drawing, no image, no zone', async () => {
    const { unmount } = renderTab({ ...DAILY_RP, drawings: [], zones: [] }, undefined, {})
    expect(await screen.findByText('Gói chưa có bản vẽ')).toBeInTheDocument()
    unmount()
    const bare = { ...RP_DRAWINGS[0], imagePath: null, imageW: null, imageH: null }
    const second = renderTab({ ...DAILY_RP, drawings: [bare] }, undefined, {})
    expect(await screen.findByText('Bản vẽ chưa có ảnh')).toBeInTheDocument()
    second.unmount()
    renderTab({ ...DAILY_RP, zones: [] })
    expect(await screen.findByText('Bản vẽ chưa có zone')).toBeInTheDocument()
  })

  describe('read-only (GT-UPD-9, AC-2)', () => {
    it('gives a GS of an active package the entry controls, as a contractor (R8-ROLE-2)', async () => {
      role.current = 'gs'
      renderTab()
      await screen.findByTestId('canvas')
      expect(screen.getByRole('button', { name: /Chọn nhiều/ })).toBeInTheDocument()
      expect(within(screen.getByTestId('gt-percent-items')).getAllByRole('button', { name: 'Nhập %' }).length).toBeGreaterThan(0)
    })

    it('makes a done package read-only for a GS', async () => {
      role.current = 'gs'
      renderTab({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, status: 'done' } })
      await screen.findByTestId('canvas')
      expect(screen.queryByRole('button', { name: /Chọn nhiều/ })).toBeNull()
      expect(within(screen.getByTestId('gt-percent-items')).queryByRole('button', { name: 'Nhập %' })).toBeNull()
    })

    for (const r of ['viewer', 'storekeeper']) {
      it(`gives ${r} no «Chọn nhiều», a read-only zone dialog and «Xem» on percent items`, async () => {
        role.current = r
        renderTab()
        await screen.findByTestId('canvas')
        expect(screen.queryByRole('button', { name: /Chọn nhiều/ })).toBeNull()
        const card = within(screen.getByTestId('gt-percent-items'))
        expect(card.queryByRole('button', { name: 'Nhập %' })).toBeNull()
        expect(card.getByRole('button', { name: 'Xem' })).toBeInTheDocument()
        await tap('S2')
        expect(await screen.findByRole('button', { name: 'Đóng' })).toBeInTheDocument()
        expect(screen.queryByRole('combobox', { name: 'Bước' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Hoàn tác lần cập nhật này' })).toBeNull()
      })
    }

    it('makes a done package read-only for its contractor (CR-12)', async () => {
      renderTab({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, status: 'done' } })
      await screen.findByTestId('canvas')
      expect(screen.queryByRole('button', { name: /Chọn nhiều/ })).toBeNull()
      await tap('F1')
      expect(await screen.findByText('1.2 Floor CD', { selector: '.ant-modal-title' })).toBeInTheDocument()
      expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
    })
  })

  describe('«Kế hoạch» (GT-PLAN-4/5, R8-PROG-2)', () => {
    const plan = () => screen.getByRole('button', { name: 'Hiện kế hoạch' })
    const list = () => within(screen.getByTestId('gt-plan-list'))
    const withPlans = () => plans.loadPlanSlice.mockResolvedValue({ plans: RP_PLANS, planZones: RP_PLAN_ZONES })
    const C = '#eb2f96'

    it('offers no toggle while the drawing has no plan zone', async () => {
      renderTab()
      await screen.findByTestId('canvas')
      await waitFor(() => expect(plans.loadPlanSlice).toHaveBeenCalledWith('pk-rp'))
      expect(screen.queryByRole('button', { name: 'Hiện kế hoạch' })).toBeNull()
    })

    it('says nothing when the plan read fails: no toggle, no lines in the zone dialog', async () => {
      plans.loadPlanSlice.mockRejectedValue(new Error('Mất kết nối'))
      renderTab()
      await screen.findByTestId('canvas')
      await waitFor(() => expect(plans.loadPlanSlice).toHaveBeenCalled())
      expect(screen.queryByRole('button', { name: 'Hiện kế hoạch' })).toBeNull()
      expect(screen.queryByText('Mất kết nối')).toBeNull()
      await tap('S3')
      await screen.findByText('Zone S3 · 1.1.1 Structure')
      expect(within(screen.getByTestId('cell-stage-info')).queryByText('Kế hoạch')).toBeNull()
    })

    it('fills the plan zones like a deck plan in place of the progress colours, and lists them in the rail', async () => {
      withPlans()
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
      expect(plan()).toHaveAttribute('aria-pressed', 'true')
      expect(plan()).toHaveTextContent('Kế hoạch')
      const p = canvas.props!
      // S2 reached Lớp 3: solid. S3 (Lớp 1) and S4 (none) did not: faint under a dashed outline.
      expect(p.cellColors).toEqual({ S2: C, S3: C, S4: C })
      expect(p.cellOpacities).toEqual({ S3: PLANNED_FILL_OPACITY, S4: PLANNED_FILL_OPACITY })
      expect(p.outlineColors).toEqual({ S3: C, S4: C })
      expect(p.cellBands).toBeUndefined()
      expect(p.hatchedCodes).toBeUndefined()
      // No step chosen: nothing is named on the drawing.
      expect(p.zoneLabels).toEqual([])
      const row = list().getByRole('button', { name: /Khu A/ })
      expect(within(row).getByText('200,00 / 400,00 m²')).toBeInTheDocument()
      expect(within(row).getByText('50,00%')).toBeInTheDocument()
      expect(screen.getByTestId('gt-progress-rail')).toContainElement(screen.getByTestId('gt-plan-list'))

      await userEvent.click(plan())
      expect(plan()).toHaveAttribute('aria-pressed', 'false')
      expect(canvas.props!.cellColors).toEqual({ S1: '#722ed1', S2: '#52c41a', S3: '#fadb14', T1: '#bfbfbf' })
      expect(canvas.props!.outlineColors).toBeUndefined()
      expect(canvas.props!.zoneLabels).toBeUndefined()
      expect(screen.queryByTestId('gt-plan-list')).toBeNull()
    })

    it('with one item, «Bước kế hoạch» narrows to one step and names its plan zones on the drawing', async () => {
      withPlans()
      role.current = 'viewer'
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
      expect(screen.queryByRole('combobox', { name: 'Bước kế hoạch' })).toBeNull()
      await pickItem('1.1.1 Structure')
      await chooseOption('Bước kế hoạch', 'Lớp 3')
      expect(canvas.props!.zoneLabels?.map((l) => [l.name, l.range])).toEqual([['Khu A', '12/12 – 16/12']])
      // S1 is past Lớp 3 outside every plan zone: the step's own colour.
      expect(canvas.props!.cellColors).toEqual({ S1: '#52c41a', S2: C, S3: C, S4: C })
      await chooseOption('Bước kế hoạch', 'Lớp 1')
      expect(canvas.props!.zoneLabels).toEqual([])
      expect(canvas.props!.outlineColors).toEqual({})
      expect(list().getByText('Chưa có zone kế hoạch')).toBeInTheDocument()
    })

    it('opens a plan row read-only for a contractor: its figures and «Đóng» only', async () => {
      withPlans()
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
      await userEvent.click(list().getByRole('button', { name: /Khu A/ }))
      const dialog = within(await screen.findByRole('dialog'))
      expect(dialog.getByText('Zone kế hoạch · Khu A')).toBeInTheDocument()
      expect(dialog.getByText('S2, S3, S4')).toBeInTheDocument()
      expect(dialog.queryByRole('button', { name: 'Cập nhật cả zone kế hoạch lên bước này' })).toBeNull()
      expect(dialog.queryByRole('button', { name: 'Xoá' })).toBeNull()
      await userEvent.click(dialog.getByRole('button', { name: 'Đóng' }))
      await waitFor(() => expect(screen.queryByText('Zone kế hoạch · Khu A')).toBeNull())
    })

    it('admin: the plan row\'s dialog raises the plan zone\'s zones below its step', async () => {
      withPlans()
      role.current = 'admin'
      reload.mockImplementation(async () => rereadRows.current())
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
      await userEvent.click(list().getByRole('button', { name: /Khu A/ }))
      await userEvent.click(await screen.findByRole('button', { name: 'Cập nhật cả zone kế hoạch lên bước này' }))
      // Counted on the package read again as the dialog opened.
      expect(await screen.findByText('2 zone · 200,00 m² lên Lớp 3')).toBeInTheDocument()
      expect(reload).toHaveBeenCalledTimes(1)
      // R8-WASTE-1 applies to the admin's raise too.
      await userEvent.type(screen.getByRole('spinbutton', { name: 'Giờ hao phí' }), '0')
      await userEvent.click(screen.getByRole('button', { name: 'Cập nhật' }))
      await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledWith({
        zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s3', workDate: '2026-12-14', note: '', wasteHours: 0, wasteReason: null,
      }))
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(2))
    })

    it('admin: deleting from the dialog reads the plan zones again', async () => {
      withPlans()
      role.current = 'admin'
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
      await userEvent.click(list().getByRole('button', { name: /Khu A/ }))
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xoá' }))
      plans.loadPlanSlice.mockResolvedValue({ plans: RP_PLANS, planZones: [] })
      await userEvent.click(await screen.findByRole('button', { name: 'Xoá zone kế hoạch' }))
      await waitFor(() => expect(plans.deletePlanZone).toHaveBeenCalledWith('pz-a'))
      await waitFor(() => expect(plans.loadPlanSlice).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Hiện kế hoạch' })).toBeNull())
    })

    it('on a 390 px phone the contractor shows the plan beside «Chọn nhiều», the list under the drawing', async () => {
      setViewport(390)
      withPlans()
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
      expect(screen.getByRole('button', { name: /Chọn nhiều/ })).toBeInTheDocument()
      expect(canvas.props!.outlineColors).toEqual({ S3: C, S4: C })
      expect(list().getByRole('button', { name: /Khu A/ })).toBeInTheDocument()
      expect(drawingCard().compareDocumentPosition(screen.getByTestId('gt-plan-list')) & Node.DOCUMENT_POSITION_FOLLOWING)
        .toBeTruthy()
    })

    it('names a zone\'s plan zones in its dialog, with or without the toggle', async () => {
      withPlans()
      renderTab()
      await screen.findByRole('button', { name: 'Hiện kế hoạch' })
      await tap('S3')
      const info = within(await screen.findByTestId('cell-stage-info'))
      expect(info.getByText('Kế hoạch')).toBeInTheDocument()
      expect(info.getByText('Khu A · Lớp 3 · 12/12 – 16/12')).toBeInTheDocument()
    })
  })
})
