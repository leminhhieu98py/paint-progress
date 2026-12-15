import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_DRAWINGS } from '../../../domain/goithau/__fixtures__/dailyRp'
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

interface CanvasProps {
  imageUrl: string
  cells: { code: string }[]
  selectedCodes: string[]
  cellColors?: Record<string, string>
  cellBands?: Record<string, { color: string; fraction: number }[]>
  hatchedCodes?: string[]
  cellOpacities?: Record<string, number>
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

function renderTab(
  data: GtPackageData = DAILY_RP,
  path = '/goi-thau/pk-rp/tien-do',
  urls: Record<string, string> = { 'dr-1': 'https://img/dr-1' },
) {
  const value = { data, urls, ...derivePackage(data), reload }
  return renderApp(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/goi-thau/:packageId/tien-do"
          element={<GtPackageContext.Provider value={value}><ProgressTab /></GtPackageContext.Provider>}
        />
      </Routes>
    </MemoryRouter>,
  )
}

const tap = (code: string) => userEvent.click(screen.getByRole('button', { name: `zone ${code}` }))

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
    await chooseOption('Hạng mục', '1.1.2 Truss Row')
    expect(canvas.props!.cellOpacities).toEqual({ S1: 0.25, S2: 0.25, S3: 0.25, S4: 0.25, F1: 0.25, U1: 0.25 })
    // Another item's bands are not drawn at all: a band layer cannot be dimmed.
    expect(canvas.props!.cellBands).toEqual({})
    await chooseOption('Hạng mục', '1.2 Floor CD')
    expect(Object.keys(canvas.props!.cellBands ?? {})).toEqual(['F1'])
  })

  it('keys the drawing: each shown item\'s steps and «Chưa bắt đầu», percent items «Theo %»', async () => {
    renderTab()
    const legend = within(await screen.findByTestId('gt-progress-legend'))
    expect(legend.getByText('1.1.1 Structure')).toBeInTheDocument()
    expect(legend.getByText('1.1.2 Truss Row')).toBeInTheDocument()
    expect(legend.getByText('1.2 Floor CD')).toBeInTheDocument()
    expect(legend.getByText('Theo %')).toBeInTheDocument()
    expect(legend.getAllByText('Chưa bắt đầu')).toHaveLength(3)
    expect(legend.getAllByText('Final')).toHaveLength(3)

    await chooseOption('Hạng mục', '1.2 Floor CD')
    const one = within(screen.getByTestId('gt-progress-legend'))
    expect(one.queryByText('1.1.1 Structure')).toBeNull()
    expect(one.getByText('1.2 Floor CD')).toBeInTheDocument()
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
    await chooseOption('Hạng mục', '1.1.1 Structure')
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
    await chooseOption('Hạng mục', '1.1.1 Structure')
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
    for (const r of ['viewer', 'gs', 'storekeeper']) {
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
})
