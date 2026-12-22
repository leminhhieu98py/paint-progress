import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useMemo, useState } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_PLANS, RP_PLAN_ZONES, RP_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtEditorZone, GtItem, GtPackageData, GtZone } from '../../../domain/goithau/types'
import type { ZoneLabel } from '../../../domain/plan'
import type { Point } from '../../../domain/types'
import { formatAreaM2 } from '../../../lib/format'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { categoricalColor } from '../../../theme'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { GtZoneEditor } from './GtZoneEditor'

const saveZones = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/zones', () => ({
  saveZones: (drawingId: string, zones: unknown) => saveZones(drawingId, zones),
}))
const plansApi = vi.hoisted(() => ({ loadPlanSlice: vi.fn(), savePlanZone: vi.fn(), deletePlanZone: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  loadPlanSlice: (packageId: string) => plansApi.loadPlanSlice(packageId),
  savePlanZone: (input: unknown) => plansApi.savePlanZone(input),
  deletePlanZone: (id: string) => plansApi.deletePlanZone(id),
}))
const setZoneSteps = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/progress', () => ({
  setZoneSteps: (input: unknown) => setZoneSteps(input),
}))
const detectBaysFromImage = vi.hoisted(() => vi.fn())
vi.mock('../../../canvas/rgbFromImage', () => ({
  DETECT_RENDER_WIDTH: 3000,
  detectBaysFromImage: (url: string, options?: unknown) => detectBaysFromImage(url, options),
}))

type Rect = { x: number; y: number; w: number; h: number }
interface CanvasProps {
  imageUrl: string
  imageW: number
  imageH: number
  cells: GtEditorZone[]
  selectedCodes: string[]
  cellColors?: Record<string, string>
  hatchedCodes?: string[]
  cellOpacities?: Record<string, number>
  outlineColors?: Record<string, string>
  zoneLabels?: ZoneLabel[]
  panZoom?: boolean
  onCellClick?: (code: string, additive: boolean) => void
  onCellDraw?: (rect: Rect, snap: boolean) => void
  onShapeDraw?: (points: Point[]) => boolean
  snapEdges?: boolean
  onSelectDraw?: (rect: Rect) => void
}
const canvas = vi.hoisted(() => ({ props: null as CanvasProps | null }))
// One button per zone (an additive click, so a test can pick a subset), the
// draw and Shift-band gestures only while the screen offers them.
vi.mock('../../../canvas/DrawingCanvas', () => ({
  DrawingCanvas: (props: CanvasProps) => {
    canvas.props = props
    return (
      <div data-testid="canvas">
        <div data-testid="selection">{[...props.selectedCodes].sort().join(',')}</div>
        {props.onCellDraw && (
          <button type="button" onClick={() => props.onCellDraw?.({ x: 0.7, y: 0.7, w: 0.2, h: 0.2 }, true)}>vẽ zone</button>
        )}
        {props.onSelectDraw && (
          <button type="button" onClick={() => props.onSelectDraw?.({ x: 0, y: 0, w: 1, h: 0.15 })}>quét hàng trên</button>
        )}
        {props.cells.map((c) => (
          <button key={c.code} type="button" onClick={() => props.onCellClick?.(c.code, true)}>{`chọn ${c.code}`}</button>
        ))}
      </div>
    )
  },
}))

const reload = vi.fn()
const SAVE_BUSY = 'Đang lưu zone, thử lại sau khi lưu xong'

const zone = (over: Partial<GtZone> & Pick<GtZone, 'id' | 'code'>): GtZone => ({
  packageId: 'pk-rp', drawingId: 'dr-1', itemId: null, x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 0, areaManual: false, ...over,
})
/** S5 (Structure, typed m²) beside S4, U2 (unassigned) beside U1: two pairs that may merge. */
const WITH_FREE: GtPackageData = {
  ...DAILY_RP,
  zones: [
    ...DAILY_RP.zones,
    zone({ id: 'z-s5', code: 'S5', itemId: 'it-struct', x: 0.4, y: 0, areaM2: 50, areaManual: true }),
    zone({ id: 'z-u2', code: 'U2', x: 0.6, y: 0.5, areaM2: 20 }),
  ],
}
/** Nothing recorded on any zone: the drawing may be detected again. */
const NO_PROGRESS: GtPackageData = { ...DAILY_RP, zoneEvents: [] }

/** The query string the editor keeps its mode in. */
function Search() {
  return <div data-testid="search">{useLocation().search}</div>
}

/** Reads the page's rows again (new arrays, as a real read); a test makes `reload` call it. */
const rereadRows = { current: () => {} }

function Package({ initial, urls }: { initial: GtPackageData; urls: Record<string, string> }) {
  const [data, setData] = useState(initial)
  useEffect(() => {
    rereadRows.current = () => setData((d) => ({ ...d, states: [...d.states], zones: [...d.zones] }))
  })
  const value = useMemo(() => ({ data, urls, ...derivePackage(data), reload }), [data, urls])
  return <GtPackageContext.Provider value={value}><GtZoneEditor /><Search /></GtPackageContext.Provider>
}

function renderEditor(
  data: GtPackageData = DAILY_RP,
  urls: Record<string, string> = { 'dr-1': 'https://img/dr-1' },
  path = '/goi-thau/pk-rp/cau-hinh/ban-ve/dr-1',
) {
  return renderApp(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/goi-thau/:packageId/cau-hinh/ban-ve/:drawingId"
          element={<Package initial={data} urls={urls} />}
        />
      </Routes>
    </MemoryRouter>,
  )
}

const pick = (code: string) => userEvent.click(screen.getByRole('button', { name: `chọn ${code}` }))
const press = (key: string, opts: Record<string, boolean> = {}) => fireEvent.keyDown(window, { key, ...opts })
/** The keys answer only once the admin has asked for them, as on the deck editor. */
const arm = async () => userEvent.click(await screen.findByRole('button', { name: 'Hiệu chỉnh zone' }))
const codes = () => canvas.props!.cells.map((c) => c.code)
const saved = (): GtEditorZone[] => saveZones.mock.calls.at(-1)![1] as GtEditorZone[]
const savedZone = (code: string) => saved().find((z) => z.code === code)
const save = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Lưu zone' }))
  await waitFor(() => expect(saveZones).toHaveBeenCalled())
}
const errorShown = async (text: string) => {
  await waitFor(() => expect(document.querySelector('.ant-alert-error')?.textContent ?? '').toContain(text))
}
const itemRow = (itemId: string) => within(screen.getByTestId(`gt-editor-item-${itemId}`))

const AS_LOADED: GtEditorZone[] = RP_ZONES.map((z) => ({
  code: z.code, x: z.x, y: z.y, w: z.w, h: z.h, areaM2: z.areaM2,
  id: z.id, itemId: z.itemId, areaManual: z.areaManual,
  // Every zone with an event, an undone one included (CR-16).
  locked: ['S1', 'S2', 'S3', 'T1', 'T2'].includes(z.code),
}))

beforeEach(() => {
  setViewport(1512)
  canvas.props = null
  reload.mockReset().mockResolvedValue(undefined)
  saveZones.mockReset().mockResolvedValue({ inserted: 0, updated: 8, deleted: 0 })
  detectBaysFromImage.mockReset()
})

describe('GtZoneEditor (contract §6.6, GT-DRW-1..6, R-MERGE)', () => {
  it('titles the drawing and paints its zones by item, unassigned hatched', async () => {
    renderEditor()
    expect(await screen.findByRole('heading', { name: 'Bản vẽ Mặt bằng tầng 1' })).toBeInTheDocument()
    expect(screen.getByText('BB1_CPPTS')).toBeInTheDocument()
    const p = canvas.props!
    expect(p.imageUrl).toBe('https://img/dr-1')
    expect(p.panZoom).toBe(true)
    expect(codes()).toEqual(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'])
    const [struct, truss, floor] = [0, 1, 2].map(categoricalColor)
    expect(p.cellColors).toEqual({ S1: struct, S2: struct, S3: struct, S4: struct, T1: truss, T2: truss, F1: floor })
    expect(p.hatchedCodes).toEqual(['U1'])
  })

  it('saves the whole zone set on Cmd+S, says so and reloads', async () => {
    renderEditor()
    await arm()
    press('s', { metaKey: true })
    await waitFor(() => expect(saveZones).toHaveBeenCalledTimes(1))
    expect(saveZones.mock.calls[0][0]).toBe('dr-1')
    expect(saved()).toEqual(AS_LOADED)
    expect(await screen.findByText('Đã lưu zone')).toBeInTheDocument()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('sends the corners of a zone drawn free back with the set', async () => {
    const poly: [number, number][] = [[0.7, 0.7], [0.9, 0.7], [0.7, 0.9]]
    renderEditor({ ...DAILY_RP, zones: [...DAILY_RP.zones, zone({ id: 'z-x', code: 'Z1', x: 0.7, y: 0.7, w: 0.2, h: 0.2, poly })] })
    await screen.findByTestId('canvas')
    await save()
    expect(savedZone('Z1')?.poly).toEqual(poly)
    expect(canvas.props!.cells.find((c) => c.code === 'Z1')?.poly).toEqual(poly)
  })

  it('takes the reloaded zones as the new floor: new ids in, nothing to undo past the save', async () => {
    function Live() {
      const [data, setData] = useState<GtPackageData>(DAILY_RP)
      const value = {
        data,
        urls: { 'dr-1': 'https://img/dr-1' },
        ...derivePackage(data),
        reload: async () => {
          // The server's answer: the drawn zone now has an id.
          setData((d) => ({ ...d, zones: [...d.zones, zone({ id: 'z-new', code: 'Z1', x: 0.7, y: 0.7, w: 0.2, h: 0.2 })] }))
        },
      }
      return <GtPackageContext.Provider value={value}><GtZoneEditor /></GtPackageContext.Provider>
    }
    renderApp(
      <MemoryRouter initialEntries={['/goi-thau/pk-rp/cau-hinh/ban-ve/dr-1']}>
        <Routes><Route path="/goi-thau/:packageId/cau-hinh/ban-ve/:drawingId" element={<Live />} /></Routes>
      </MemoryRouter>,
    )
    await arm()
    press('i')
    await userEvent.click(await screen.findByRole('button', { name: 'vẽ zone' }))
    press('s', { metaKey: true })
    await waitFor(() => expect(canvas.props!.cells.find((c) => c.code === 'Z1')?.id).toBe('z-new'))
    press('z', { metaKey: true })
    expect(codes()).toContain('Z1')
    press('s', { metaKey: true })
    await waitFor(() => expect(saveZones).toHaveBeenCalledTimes(2))
    expect(savedZone('Z1')).toEqual(expect.objectContaining({ id: 'z-new' }))
  })

  it('shows the server\'s refusal as it is and keeps the edits', async () => {
    const refusal = GT_MSG.zonesLocked(['S1'])
    saveZones.mockRejectedValue(new Error(refusal))
    renderEditor()
    await arm()
    await pick('S4')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá zone đã chọn' }))
    await save()
    await errorShown(refusal)
    expect(reload).not.toHaveBeenCalled()
    expect(codes()).not.toContain('S4')
    press('z', { metaKey: true })
    await waitFor(() => expect(codes()).toContain('S4'))
  })

  it('names both zones of an overlap the server refuses, and what to do about it', async () => {
    saveZones.mockRejectedValue(new Error('Zone S1 chồng lên zone S2'))
    renderEditor()
    await arm()
    await pick('S4')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá zone đã chọn' }))
    await save()
    await errorShown('Zone S1 chồng lên zone S2. Xoá hoặc vẽ lại một trong hai zone rồi lưu.')
  })

  describe('«Vẽ tự do» (R9B-SHAPE)', () => {
    const TRIANGLE: Point[] = [[0.7, 0.7], [0.9, 0.7], [0.7, 0.9]]
    const drawShape = (points: Point[]) => {
      let taken: boolean | undefined
      act(() => { taken = canvas.props!.onShapeDraw!(points) })
      return taken
    }
    beforeEach(() => { sessionStorage.clear() })

    it('adds a zone at 0 m² under the next code; undo takes it back; it is saved with its corners', async () => {
      renderEditor()
      await userEvent.click(await screen.findByRole('button', { name: 'Vẽ tự do' }))
      expect(canvas.props!.onCellDraw).toBeUndefined()
      expect(drawShape(TRIANGLE)).toBe(true)
      expect(codes()).toContain('Z1')
      await arm()
      press('z', { metaKey: true })
      expect(codes()).not.toContain('Z1')
      press('z', { metaKey: true, shiftKey: true })
      await save()
      expect(savedZone('Z1')).toEqual(expect.objectContaining({ id: null, itemId: null, areaM2: 0, poly: TRIANGLE, x: 0.7, w: 0.2 }))
    })

    it('refuses in zone words, naming the zone, and leaves the points', async () => {
      renderEditor()
      await arm()
      press('p')
      const over = canvas.props!.cells.find((c) => c.code === 'S1')!
      expect(drawShape([[over.x, over.y], [over.x + over.w, over.y], [over.x, over.y + over.h]])).toBe(false)
      await errorShown('Hình vẽ chồng lên zone S1. Chỉ vẽ được vào chỗ còn trống.')
      expect(drawShape([[0.7, 0.7], [0.701, 0.7], [0.701, 0.701]])).toBe(false)
      await errorShown('Zone vừa vẽ quá nhỏ. Vẽ lại lớn hơn.')
    })

    it('takes no shape while a save is running, says why, and keeps the tool on', async () => {
      saveZones.mockReturnValue(new Promise(() => {}))
      renderEditor()
      await arm()
      press('p')
      press('s', { metaKey: true })
      await waitFor(() => expect(saveZones).toHaveBeenCalledTimes(1))
      expect(drawShape(TRIANGLE)).toBe(false)
      expect(await screen.findByText(SAVE_BUSY, { selector: '.ant-message *' })).toBeInTheDocument()
      expect(codes()).not.toContain('Z1')
    })

    it('says a merge takes rectangles only', async () => {
      const poly = TRIANGLE
      renderEditor({ ...DAILY_RP, zones: [...DAILY_RP.zones,
        zone({ id: 'z-x', code: 'Z1', x: 0.7, y: 0.7, w: 0.2, h: 0.2, poly }),
        zone({ id: 'z-y', code: 'Z2', x: 0.9, y: 0.7, w: 0.1, h: 0.2 })] })
      await arm()
      await pick('Z1')
      await pick('Z2')
      press('m')
      await errorShown('Chỉ gộp được các zone hình chữ nhật')
    })

    it('hands «Hút cạnh» to the canvas and to the rectangle', async () => {
      renderEditor()
      await userEvent.click(await screen.findByRole('button', { name: 'Hút cạnh' }))
      expect(canvas.props!.snapEdges).toBe(false)
      await userEvent.click(screen.getByRole('button', { name: 'Vẽ zone chữ nhật' }))
      const over = canvas.props!.cells.find((c) => c.code === 'U1')!
      const x = over.x + over.w + 0.004
      act(() => canvas.props!.onCellDraw!({ x, y: over.y, w: 0.03, h: 0.03 }, false))
      expect(canvas.props!.cells.find((c) => c.code === 'Z1')?.x).toBeCloseTo(x, 6)
    })

    it('is put away when the editor goes to Kế hoạch', async () => {
      plansApi.loadPlanSlice.mockReset().mockResolvedValue({ plans: RP_PLANS, planZones: RP_PLAN_ZONES })
      renderEditor()
      await userEvent.click(await screen.findByRole('button', { name: 'Vẽ tự do' }))
      for (const mode of ['Kế hoạch', 'Phân zone']) {
        await userEvent.click(screen.getByRole('radio', { name: mode }).closest('label') as HTMLElement)
        expect(canvas.props!.onShapeDraw).toBeUndefined()
      }
    })
  })

  it('takes no edit while a save is in flight, then shows the saved state', async () => {
    let answer: (v: unknown) => void = () => {}
    saveZones.mockReturnValue(new Promise((r) => { answer = r }))
    renderEditor()
    await arm()
    await pick('S4')
    press('s', { metaKey: true })
    await waitFor(() => expect(saveZones).toHaveBeenCalledTimes(1))
    // Keys, buttons and fields: none of them changes the zones meanwhile.
    press('Delete')
    press('z', { metaKey: true })
    expect(codes()).toEqual(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'])
    expect(screen.getByRole('button', { name: 'Xoá zone đã chọn' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Gán hạng mục' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Đặt mã theo thứ tự' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Tự động dò zone từ bản vẽ' })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: 'Mã zone S4' })).toBeDisabled()
    expect(screen.getByRole('spinbutton', { name: 'Diện tích S4' })).toBeDisabled()
    expect(itemRow('it-struct').getByRole('spinbutton', { name: 'Tổng m² 1.1.1 Structure' })).toBeDisabled()
    expect(itemRow('it-struct').getByRole('button', { name: 'Chia theo diện tích vẽ' })).toBeDisabled()
    press('i')
    expect(screen.queryByRole('button', { name: 'vẽ zone' })).toBeNull()
    answer({ inserted: 0, updated: 8, deleted: 0 })
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(codes()).toEqual(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'])
    expect(screen.getByRole('textbox', { name: 'Mã zone S4' })).not.toBeDisabled()
  })

  it('keeps the rename dialog open and says why while a save runs', async () => {
    saveZones.mockReturnValue(new Promise(() => {}))
    renderEditor()
    await arm()
    await userEvent.click(screen.getByRole('button', { name: 'Đặt mã theo thứ tự' }))
    const dialog = within(await screen.findByRole('dialog'))
    press('s', { metaKey: true })
    await waitFor(() => expect(saveZones).toHaveBeenCalledTimes(1))
    expect(dialog.getByRole('button', { name: 'Đặt mã' })).toBeDisabled()
    await userEvent.type(dialog.getByRole('textbox', { name: 'Tiền tố' }), '{Enter}')
    expect(await screen.findByText(SAVE_BUSY, { selector: '.ant-message *' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(codes()).toContain('S1')
  })

  it('says why a detection that finishes during a save is not taken', async () => {
    let bays: (v: unknown) => void = () => {}
    detectBaysFromImage.mockReturnValue(new Promise((r) => { bays = r }))
    saveZones.mockReturnValue(new Promise(() => {}))
    renderEditor(NO_PROGRESS)
    await userEvent.click(await screen.findByRole('button', { name: 'Tự động dò zone từ bản vẽ' }))
    await userEvent.click(screen.getByRole('button', { name: 'Lưu zone' }))
    await waitFor(() => expect(saveZones).toHaveBeenCalledTimes(1))
    bays([{ x: 0, y: 0, w: 1, h: 1 }])
    expect(await screen.findByText(SAVE_BUSY, { selector: '.ant-message *' })).toBeInTheDocument()
    expect(codes()).toHaveLength(8)
  })

  it('commits a code still being typed before Cmd+S saves', async () => {
    renderEditor()
    await arm()
    const input = screen.getByRole('textbox', { name: 'Mã zone S4' })
    await userEvent.clear(input)
    await userEvent.type(input, 'S9')
    press('s', { metaKey: true })
    await waitFor(() => expect(saveZones).toHaveBeenCalledTimes(1))
    expect(savedZone('S9')).toEqual(expect.objectContaining({ id: 'z-s4' }))
  })

  it('refuses the next save when the reload after a save brought nothing back', async () => {
    // The provider says a failed reload itself; the package then never changes.
    renderEditor()
    await screen.findByTestId('canvas')
    await save()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    await userEvent.click(screen.getByRole('button', { name: 'Lưu zone' }))
    await errorShown('Không tải lại được bản vẽ, hãy tải lại trang trước khi lưu tiếp')
    expect(saveZones).toHaveBeenCalledTimes(1)
  })

  it('writes once for a double click on save', async () => {
    let answer: (v: unknown) => void = () => {}
    saveZones.mockReturnValue(new Promise((r) => { answer = r }))
    renderEditor()
    await screen.findByTestId('canvas')
    const button = screen.getByRole('button', { name: 'Lưu zone' })
    fireEvent.click(button)
    fireEvent.click(button)
    answer({ inserted: 0, updated: 8, deleted: 0 })
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(saveZones).toHaveBeenCalledTimes(1)
  })

  it('draws a zone (I): the next Z code, unassigned, 0 m², new', async () => {
    renderEditor()
    await arm()
    expect(screen.queryByRole('button', { name: 'vẽ zone' })).toBeNull()
    press('i')
    await userEvent.click(await screen.findByRole('button', { name: 'vẽ zone' }))
    expect(codes()).toContain('Z1')
    expect(canvas.props!.hatchedCodes).toEqual(['U1', 'Z1'])
    expect(screen.getByRole('textbox', { name: 'Mã zone Z1' })).toBeInTheDocument()
    await save()
    expect(savedZone('Z1')).toEqual(expect.objectContaining({
      id: null, itemId: null, areaM2: 0, areaManual: false, locked: false,
    }))
    expect(saved()).toHaveLength(9)
  })

  it('merges zones of one item (M): the survivor keeps its id and item, m² summed, typed if any source was', async () => {
    renderEditor(WITH_FREE)
    await arm()
    await pick('S4')
    await pick('S5')
    press('m')
    await waitFor(() => expect(codes()).not.toContain('S5'))
    await save()
    const merged = savedZone('S4')!
    expect(merged).toEqual(expect.objectContaining({ id: 'z-s4', itemId: 'it-struct', areaM2: 150, areaManual: true, locked: false }))
    expect(merged.x).toBeCloseTo(0.3)
    expect(merged.w).toBeCloseTo(0.2)
  })

  it('merges unassigned zones into an unassigned zone', async () => {
    renderEditor(WITH_FREE)
    await arm()
    await pick('U1')
    await pick('U2')
    press('m')
    await waitFor(() => expect(codes()).not.toContain('U2'))
    expect(canvas.props!.hatchedCodes).toEqual(['U1'])
    await save()
    expect(savedZone('U1')).toEqual(expect.objectContaining({ id: 'z-u1', itemId: null, areaM2: 50, areaManual: false }))
  })

  it('refuses a merge across items or with a zone that has progress (R-MERGE)', async () => {
    renderEditor(WITH_FREE)
    await arm()
    await pick('S4')
    await pick('U1')
    press('m')
    await errorShown('Chỉ gộp được các zone cùng hạng mục hoặc cùng chưa gán')
    expect(codes()).toContain('U1')

    press('Escape')
    await pick('S3')
    await pick('S4')
    press('m')
    await errorShown('Zone đã có tiến độ, không gộp được: S3')
    expect(codes()).toContain('S4')
  })

  it('deletes the selection locally, refuses zones with progress, and undoes', async () => {
    renderEditor()
    await arm()
    await pick('S1')
    await pick('S4')
    press('Delete')
    await errorShown('Zone đã có tiến độ, không xoá được: S1')
    expect(codes()).toEqual(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'])

    press('Escape')
    await pick('S4')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá zone đã chọn' }))
    expect(codes()).not.toContain('S4')
    expect(saveZones).not.toHaveBeenCalled()

    press('z', { metaKey: true })
    await waitFor(() => expect(codes()).toContain('S4'))
  })

  it('refuses to detect again once a zone has progress', async () => {
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: 'Tự động dò zone từ bản vẽ' }))
    await errorShown('Bản vẽ có zone đã có tiến độ, không dò lại được')
    expect(detectBaysFromImage).not.toHaveBeenCalled()
    expect(codes()).toHaveLength(8)
  })

  it('replaces the zones with detected bays: Z1..Zn in reading order, unassigned, 0 m²', async () => {
    detectBaysFromImage.mockResolvedValue([
      { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }, { x: 0, y: 0, w: 0.5, h: 0.5 },
    ])
    renderEditor(NO_PROGRESS)
    await userEvent.click(await screen.findByRole('button', { name: 'Tự động dò zone từ bản vẽ' }))
    await waitFor(() => expect(codes()).toHaveLength(3))
    expect(detectBaysFromImage).toHaveBeenCalledWith('https://img/dr-1', undefined)
    expect([...canvas.props!.hatchedCodes!].sort()).toEqual(['Z1', 'Z2', 'Z3'])
    await save()
    const byCode = Object.fromEntries(saved().map((z) => [z.code, z]))
    expect(byCode.Z1).toEqual(expect.objectContaining({ x: 0, y: 0, id: null, itemId: null, areaM2: 0, areaManual: false }))
    expect(byCode.Z2).toEqual(expect.objectContaining({ x: 0.5, y: 0 }))
    expect(byCode.Z3).toEqual(expect.objectContaining({ x: 0, y: 0.5 }))
  })

  it('assigns the selection to a leaf of this drawing or of none (GT-DRW-3/4)', async () => {
    const other: GtItem = {
      id: 'it-other', packageId: 'pk-rp', parentId: 'it-root', seq: 3, name: 'Other', weight: 0.1, level: 2,
      mode: 'zones', drawingId: 'dr-2', areaM2: null,
    }
    renderEditor({ ...DAILY_RP, items: [...DAILY_RP.items, other] })
    await screen.findByTestId('canvas')
    expect(screen.getByRole('button', { name: 'Gán hạng mục' })).toBeDisabled()
    await pick('U1')
    await userEvent.click(screen.getByRole('button', { name: 'Gán hạng mục' }))
    expect(await optionTitles('Hạng mục')).toEqual(['Chưa gán', '1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD'])
    await userEvent.keyboard('{Escape}')
    await chooseOption('Hạng mục', '1.2 Floor CD')
    await waitFor(() => expect(canvas.props!.cellColors?.U1).toBe(categoricalColor(2)))
    expect(canvas.props!.hatchedCodes).toEqual([])
    await save()
    expect(savedZone('U1')).toEqual(expect.objectContaining({ id: 'z-u1', itemId: 'it-floor' }))
  })

  it('does not reassign a zone that has progress', async () => {
    renderEditor()
    await screen.findByTestId('canvas')
    await pick('S1')
    expect(screen.getByRole('button', { name: 'Gán hạng mục' })).toBeDisabled()
  })

  it('renumbers every zone with a prefix in reading order (GT-DRW-2)', async () => {
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: 'Đặt mã theo thứ tự' }))
    const dialog = within(await screen.findByRole('dialog'))
    const prefix = dialog.getByRole('textbox', { name: 'Tiền tố' })
    expect(prefix).toHaveValue('Z')
    await userEvent.clear(prefix)
    await userEvent.type(prefix, 'X')
    await userEvent.click(dialog.getByRole('button', { name: 'Đặt mã' }))
    await waitFor(() => expect(codes()).toEqual(['X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'X8']))
    await save()
    // Codes of zones with progress may change: progress hangs on the id (CR-9).
    expect(savedZone('X1')).toEqual(expect.objectContaining({ id: 'z-s1', locked: true }))
    expect(savedZone('X8')).toEqual(expect.objectContaining({ id: 'z-u1' }))
  })

  it('renumbers only the selection, refusing a code another zone holds', async () => {
    renderEditor()
    await screen.findByTestId('canvas')
    await pick('S4')
    await userEvent.click(screen.getByRole('button', { name: 'Đặt mã theo thứ tự' }))
    const dialog = within(await screen.findByRole('dialog'))
    const prefix = dialog.getByRole('textbox', { name: 'Tiền tố' })
    await userEvent.clear(prefix)
    await userEvent.type(prefix, 'S')
    await userEvent.click(dialog.getByRole('button', { name: 'Đặt mã' }))
    expect(await dialog.findByText(GT_MSG.zoneCodeDuplicate('S1'))).toBeInTheDocument()
    expect(codes()).toContain('S4')

    await userEvent.clear(prefix)
    await userEvent.type(prefix, 'N')
    await userEvent.click(dialog.getByRole('button', { name: 'Đặt mã' }))
    await waitFor(() => expect(codes()).toContain('N1'))
    expect(codes()).not.toContain('S4')
  })

  it('renames a zone in the table, refusing a duplicate (case-insensitive) or an empty code', async () => {
    renderEditor()
    const input = await screen.findByRole('textbox', { name: 'Mã zone S4' })
    await userEvent.clear(input)
    await userEvent.type(input, 's1{Enter}')
    await errorShown(GT_MSG.zoneCodeDuplicate('s1'))
    expect(screen.getByRole('textbox', { name: 'Mã zone S4' })).toHaveValue('S4')

    const again = screen.getByRole('textbox', { name: 'Mã zone S4' })
    await userEvent.clear(again)
    await userEvent.type(again, '{Enter}')
    await errorShown(GT_MSG.zoneCodeRequired)

    const third = screen.getByRole('textbox', { name: 'Mã zone S4' })
    await userEvent.clear(third)
    await userEvent.type(third, 'S9{Enter}')
    await waitFor(() => expect(codes()).toContain('S9'))
    await save()
    expect(savedZone('S9')).toEqual(expect.objectContaining({ id: 'z-s4' }))
  })

  it('keeps a typed code in its trimmed NFC form and checks duplicates on that form, as the server', async () => {
    renderEditor()
    const input = await screen.findByRole('textbox', { name: 'Mã zone S4' })
    await userEvent.clear(input)
    await userEvent.type(input, ' s1 {Enter}')
    await errorShown(GT_MSG.zoneCodeDuplicate('s1'))

    const again = screen.getByRole('textbox', { name: 'Mã zone S4' })
    await userEvent.clear(again)
    await userEvent.click(again)
    await userEvent.paste('E\u0301' + '1')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(codes()).toContain('\u00C91'))

    const other = screen.getByRole('textbox', { name: 'Mã zone S3' })
    await userEvent.clear(other)
    await userEvent.click(other)
    await userEvent.paste(' \u00E91 ')
    await userEvent.keyboard('{Enter}')
    await errorShown(GT_MSG.zoneCodeDuplicate('\u00E91'))
  })

  it('lists the zones with their item, m² and whether they have progress', async () => {
    renderEditor()
    const table = within(await screen.findByTestId('gt-zone-table'))
    expect(table.getAllByText('Đã có tiến độ')).toHaveLength(5)
    const u1 = within(table.getByRole('textbox', { name: 'Mã zone U1' }).closest('tr') as HTMLElement)
    // No item, no progress.
    expect(u1.getAllByText('-')).toHaveLength(2)
    const s4 = within(table.getByRole('textbox', { name: 'Mã zone S4' }).closest('tr') as HTMLElement)
    expect(s4.getByText('1.1.1 Structure')).toBeInTheDocument()
    expect(s4.getByRole('spinbutton', { name: 'Diện tích S4' })).toHaveValue('100')
  })

  it('takes a typed zone m² as manual (GT-DRW-6)', async () => {
    renderEditor()
    const area = await screen.findByRole('spinbutton', { name: 'Diện tích S4' })
    await userEvent.clear(area)
    await userEvent.type(area, '120{Enter}')
    await save()
    expect(savedZone('S4')).toEqual(expect.objectContaining({ areaM2: 120, areaManual: true }))
  })

  it('lists the items on the drawing with their Σ m² and the unassigned key', async () => {
    renderEditor()
    await screen.findByTestId('canvas')
    expect(itemRow('it-struct').getByText('1.1.1 Structure')).toBeInTheDocument()
    expect(itemRow('it-struct').getByText(formatAreaM2(500))).toBeInTheDocument()
    expect(itemRow('it-truss').getByText(formatAreaM2(100))).toBeInTheDocument()
    expect(itemRow('it-floor').getByText(formatAreaM2(4500))).toBeInTheDocument()
    const unassigned = within(screen.getByTestId('gt-editor-unassigned'))
    expect(unassigned.getByText('Chưa gán')).toBeInTheDocument()
    expect(unassigned.getByText(formatAreaM2(30))).toBeInTheDocument()
  })

  it('shares an item\'s Tổng m² over its zones by drawn area, keeping typed ones', async () => {
    renderEditor()
    const area = await screen.findByRole('spinbutton', { name: 'Diện tích S4' })
    await userEvent.clear(area)
    await userEvent.type(area, '120{Enter}')

    const total = itemRow('it-struct').getByRole('spinbutton', { name: 'Tổng m² 1.1.1 Structure' })
    await userEvent.clear(total)
    await userEvent.type(total, '1000')
    await userEvent.click(itemRow('it-struct').getByRole('button', { name: 'Chia theo diện tích vẽ' }))
    await waitFor(() => expect(itemRow('it-struct').getByText(formatAreaM2(1000))).toBeInTheDocument())
    await save()
    expect(savedZone('S4')).toEqual(expect.objectContaining({ areaM2: 120, areaManual: true }))
    const shared = ['S1', 'S2', 'S3'].map((c) => savedZone(c)!)
    expect(shared.every((z) => !z.areaManual)).toBe(true)
    expect(shared.reduce((s, z) => s + z.areaM2, 0)).toBeCloseTo(880)
    // Other items are untouched.
    expect(savedZone('T1')!.areaM2).toBe(50)
  })

  it('offers no share for an item whose every zone has a typed m²', async () => {
    renderEditor()
    for (const code of ['T1', 'T2']) {
      const area = await screen.findByRole('spinbutton', { name: `Diện tích ${code}` })
      await userEvent.clear(area)
      await userEvent.type(area, '60{Enter}')
    }
    const share = itemRow('it-truss').getByRole('button', { name: 'Chia theo diện tích vẽ' })
    expect(share).toBeDisabled()
    await userEvent.hover(share.parentElement as HTMLElement)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Mọi zone đã nhập m² tay')
    expect(itemRow('it-struct').getByRole('button', { name: 'Chia theo diện tích vẽ' })).not.toBeDisabled()
  })

  it('refuses a Tổng m² below the typed zones', async () => {
    renderEditor()
    const area = await screen.findByRole('spinbutton', { name: 'Diện tích S4' })
    await userEvent.clear(area)
    await userEvent.type(area, '120{Enter}')
    const total = itemRow('it-struct').getByRole('spinbutton', { name: 'Tổng m² 1.1.1 Structure' })
    await userEvent.clear(total)
    await userEvent.type(total, '100')
    await userEvent.click(itemRow('it-struct').getByRole('button', { name: 'Chia theo diện tích vẽ' }))
    await errorShown(GT_MSG.prorateBelowManual)
  })

  it('shows the shortcuts in zone words while editing', async () => {
    renderEditor()
    await arm()
    expect(screen.getByText('Gộp các zone đang chọn')).toBeInTheDocument()
    // Cmd+S's line (the save button is an icon, named only by its label).
    expect(screen.getByText('Lưu zone')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Thoát hiệu chỉnh zone' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'quét hàng trên' }))
    expect(screen.getByTestId('selection')).toHaveTextContent('S1,S2,S3,S4')
  })
})

describe('GtZoneEditor «Kế hoạch» mode (GT-PLAN-3, CR3-21)', () => {
  const PLAN_PATH = '/goi-thau/pk-rp/cau-hinh/ban-ve/dr-1?che-do=ke-hoach'
  const mode = (label: 'Phân zone' | 'Kế hoạch') => screen.getByRole('radio', { name: label })
  /** antd's Segmented takes the click on its label; the radio itself is hidden. */
  const switchTo = (label: 'Phân zone' | 'Kế hoạch') => userEvent.click(mode(label).closest('label') as HTMLElement)
  const panel = () => within(screen.getByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' }).closest('section') as HTMLElement)

  beforeEach(() => {
    plansApi.loadPlanSlice.mockReset().mockResolvedValue({ plans: RP_PLANS, planZones: RP_PLAN_ZONES })
    plansApi.savePlanZone.mockReset().mockResolvedValue('pz-new')
    plansApi.deletePlanZone.mockReset().mockResolvedValue(undefined)
    setZoneSteps.mockReset().mockResolvedValue({ changed: 2, skipped: 0 })
  })

  it('opens in Kế hoạch from ?che-do=ke-hoach: the item\'s zones by step, the others dimmed, plan zones outlined', async () => {
    renderEditor(DAILY_RP, undefined, PLAN_PATH)
    expect(await screen.findByRole('heading', { name: 'Zone kế hoạch' })).toBeInTheDocument()
    expect(mode('Kế hoạch')).toBeChecked()
    await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' })
    expect(plansApi.loadPlanSlice).toHaveBeenCalledWith('pk-rp')
    const p = canvas.props!
    expect(p.cellColors).toEqual({ S1: '#722ed1', S2: '#52c41a', S3: '#fadb14', T1: '#bfbfbf' })
    expect(p.cellOpacities).toEqual({ T1: 0.25, T2: 0.25, F1: 0.25, U1: 0.25 })
    expect(p.outlineColors).toEqual({ S2: '#eb2f96', S3: '#eb2f96', S4: '#eb2f96' })
    expect(p.zoneLabels?.map((l) => l.name)).toEqual(['Khu A'])
    // The zones leaves on this drawing; Floor CD is a percent item.
    expect(await optionTitles('Hạng mục')).toEqual(['1.1.1 Structure', '1.1.2 Truss Row'])
    // The panel: the item's plan zones, compact, with the admin's actions.
    expect(panel().getByText('Khu A')).toBeInTheDocument()
    expect(panel().queryByText('Bản vẽ')).toBeNull()
    expect(panel().getByRole('button', { name: 'Sửa zone kế hoạch' })).toBeInTheDocument()
    expect(panel().getByRole('button', { name: 'Cập nhật cả zone kế hoạch lên bước này' })).toBeInTheDocument()
    // No mesh tool in this mode.
    expect(screen.queryByRole('button', { name: 'Lưu zone' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hiệu chỉnh zone' })).toBeNull()
    expect(p.onCellDraw).toBeUndefined()
  })

  it('switches modes through the URL, and refuses Kế hoạch while zone changes are unsaved', async () => {
    renderEditor()
    await screen.findByRole('heading', { name: 'Phân zone' })
    expect(plansApi.loadPlanSlice).not.toHaveBeenCalled()
    await switchTo('Kế hoạch')
    expect(await screen.findByRole('heading', { name: 'Zone kế hoạch' })).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent('?che-do=ke-hoach')
    await switchTo('Phân zone')
    expect(await screen.findByRole('heading', { name: 'Phân zone' })).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/)

    // An edit not saved yet: U1 deleted on the drawing.
    await arm()
    await pick('U1')
    press('Delete')
    expect(codes()).not.toContain('U1')
    await switchTo('Kế hoạch')
    expect(await screen.findByText('Lưu zone trước khi chuyển sang Kế hoạch')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Phân zone' })).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/)

    // Saved and read back, it may go.
    reload.mockImplementation(async () => rereadRows.current())
    await save()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu zone' })).toBeEnabled())
    await switchTo('Kế hoạch')
    expect(await screen.findByRole('heading', { name: 'Zone kế hoạch' })).toBeInTheDocument()
  })

  it('selects only zones of the chosen item, then saves them as a plan zone', async () => {
    renderEditor(DAILY_RP, undefined, PLAN_PATH)
    await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' })
    const merge = () => screen.getByRole('button', { name: 'Gộp thành zone kế hoạch' })
    expect(merge()).toBeDisabled()
    await pick('T1')
    expect(await screen.findByText('Chỉ chọn zone của hạng mục đang chọn')).toBeInTheDocument()
    await pick('U1')
    await pick('S3')
    await pick('S4')
    expect(screen.getByTestId('selection')).toHaveTextContent('S3,S4')
    await pick('S4')
    await pick('S4')
    expect(screen.getByTestId('selection')).toHaveTextContent('S3,S4')

    const reads = plansApi.loadPlanSlice.mock.calls.length
    await userEvent.click(merge())
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('2 zone · 200,00 m²')).toBeInTheDocument()
    await userEvent.type(dialog.getByRole('textbox', { name: 'Tên zone kế hoạch' }), 'Khu B')
    await chooseOption('Bước', 'Lớp 4')
    for (const [placeholder, day] of [['Từ ngày', '17/12/2026'], ['Đến ngày', '24/12/2026']]) {
      await userEvent.type(dialog.getByPlaceholderText(placeholder), day)
      await userEvent.keyboard('{Enter}')
    }
    await userEvent.click(dialog.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(plansApi.savePlanZone).toHaveBeenCalledWith(expect.objectContaining({
      id: null, drawingId: 'dr-1', stepId: 'st-s4', name: 'Khu B', zoneIds: ['z-s3', 'z-s4'],
      startDate: '2026-12-17', endDate: '2026-12-24',
    })))
    // Khu A wears the first free colour: a new one starts on the next.
    expect(plansApi.savePlanZone.mock.calls[0][0]).toMatchObject({ color: '#13c2c2' })
    // The plan zones read again once.
    await waitFor(() => expect(plansApi.loadPlanSlice).toHaveBeenCalledTimes(reads + 1))
    expect(screen.getByTestId('selection')).toHaveTextContent(/^$/)
  })

  it('a new item clears the selection and dims the other items', async () => {
    renderEditor(DAILY_RP, undefined, PLAN_PATH)
    await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' })
    await pick('S3')
    await chooseOption('Hạng mục', '1.1.2 Truss Row')
    expect(screen.getByTestId('selection')).toHaveTextContent(/^$/)
    expect(canvas.props!.cellOpacities).toEqual({ S1: 0.25, S2: 0.25, S3: 0.25, S4: 0.25, F1: 0.25, U1: 0.25 })
    expect(canvas.props!.outlineColors).toEqual({})
    expect(await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.2 Truss Row' })).toBeInTheDocument()
    expect(screen.getByText('Chưa có zone kế hoạch')).toBeInTheDocument()
  })

  it('edits, raises and deletes a plan zone from the panel', async () => {
    reload.mockImplementation(async () => rereadRows.current())
    renderEditor(DAILY_RP, undefined, PLAN_PATH)
    await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' })
    await userEvent.click(panel().getByRole('button', { name: 'Sửa zone kế hoạch' }))
    const edit = within(await screen.findByRole('dialog'))
    expect(edit.getByRole('textbox', { name: 'Tên zone kế hoạch' })).toHaveValue('Khu A')
    await userEvent.click(edit.getByRole('button', { name: 'Huỷ' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await userEvent.click(panel().getByRole('button', { name: 'Cập nhật cả zone kế hoạch lên bước này' }))
    const raise = within(await screen.findByRole('dialog'))
    // Counted on the package read again as the dialog opened.
    await raise.findByRole('list', { name: 'Hệ quả' })
    expect(reload).toHaveBeenCalledTimes(1)
    await userEvent.type(raise.getByRole('spinbutton', { name: 'Giờ hao phí' }), '0')
    await userEvent.click(raise.getByRole('button', { name: 'Cập nhật' }))
    await waitFor(() => expect(setZoneSteps).toHaveBeenCalledWith(expect.objectContaining({
      zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s3', note: '',
    })))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    const reads = plansApi.loadPlanSlice.mock.calls.length
    await userEvent.click(panel().getByRole('button', { name: 'Xoá zone kế hoạch' }))
    const del = within(await screen.findByRole('dialog'))
    await userEvent.click(del.getByRole('button', { name: 'Xoá zone kế hoạch' }))
    await waitFor(() => expect(plansApi.deletePlanZone).toHaveBeenCalledWith('pz-a'))
    await waitFor(() => expect(plansApi.loadPlanSlice).toHaveBeenCalledTimes(reads + 1))
  })

  it('refuses Kế hoạch while the last save has not been read back', async () => {
    // reload answers without new rows: the provider kept the old ones (and said so).
    renderEditor()
    await arm()
    await pick('U1')
    press('Delete')
    await save()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu zone' })).toBeEnabled())
    await switchTo('Kế hoạch')
    expect(await screen.findByText('Không tải lại được bản vẽ, hãy tải lại trang trước khi lưu tiếp')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Phân zone' })).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/)
  })

  it('a Shift-drag adds only the chosen item\'s zones', async () => {
    renderEditor(DAILY_RP, undefined, PLAN_PATH)
    await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' })
    await chooseOption('Hạng mục', '1.1.2 Truss Row')
    // The top row holds Structure's zones only: nothing of Truss Row's.
    await userEvent.click(screen.getByRole('button', { name: 'quét hàng trên' }))
    expect(screen.getByTestId('selection')).toHaveTextContent(/^$/)
    await chooseOption('Hạng mục', '1.1.1 Structure')
    await userEvent.click(screen.getByRole('button', { name: 'quét hàng trên' }))
    expect(screen.getByTestId('selection')).toHaveTextContent('S1,S2,S3,S4')
  })

  it('answers no mesh key in Kế hoạch, even when they were on before', async () => {
    renderEditor()
    await arm()
    await switchTo('Kế hoạch')
    await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' })
    await pick('S3')
    for (const [key, opts] of [['Delete', {}], ['i', {}], ['m', {}], ['Escape', {}], ['a', { ctrlKey: true }], ['s', { ctrlKey: true }]] as const) {
      press(key, opts)
    }
    expect(screen.getByTestId('selection')).toHaveTextContent('S3')
    expect(canvas.props!.onCellDraw).toBeUndefined()
    expect(saveZones).not.toHaveBeenCalled()
    await switchTo('Phân zone')
    expect(await screen.findByRole('button', { name: 'Hiệu chỉnh zone' })).toBeInTheDocument()
    expect(codes()).toEqual(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'])
  })

  it('with no zones item on the drawing: everything dimmed, taps and sweeps select nothing', async () => {
    const NONE: GtPackageData = {
      ...DAILY_RP,
      zones: DAILY_RP.zones.map((z) => (z.itemId === 'it-struct' || z.itemId === 'it-truss' ? { ...z, itemId: null } : z)),
    }
    renderEditor(NONE, undefined, PLAN_PATH)
    // The card's title, and the panel's with no item to name.
    expect(await screen.findAllByRole('heading', { name: 'Zone kế hoạch' })).toHaveLength(2)
    expect(canvas.props!.cellOpacities).toEqual(
      Object.fromEntries(['S1', 'S2', 'S3', 'S4', 'T1', 'T2', 'F1', 'U1'].map((c) => [c, 0.25])),
    )
    await pick('S3')
    expect(await screen.findByText('Bản vẽ chưa có hạng mục theo zone')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'quét hàng trên' }))
    expect(screen.getByTestId('selection')).toHaveTextContent(/^$/)
    expect(screen.queryByText(/zone đang chọn/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Gộp thành zone kế hoạch' })).toBeDisabled()
  })

  it('a new plan zone starts on a colour no plan zone of the drawing wears, whatever its item', async () => {
    plansApi.loadPlanSlice.mockResolvedValue({
      plans: RP_PLANS,
      planZones: [...RP_PLAN_ZONES, {
        ...RP_PLAN_ZONES[0], id: 'pz-t', itemId: 'it-truss', stepId: 'st-t2', name: 'Khu T', color: '#13c2c2', zoneIds: ['z-t1'],
      }],
    })
    renderEditor(DAILY_RP, undefined, PLAN_PATH)
    await screen.findByRole('heading', { name: 'Zone kế hoạch · 1.1.1 Structure' })
    await pick('S4')
    await userEvent.click(screen.getByRole('button', { name: 'Gộp thành zone kế hoạch' }))
    const dialog = within(await screen.findByRole('dialog'))
    // Khu A (Structure) wears magenta, Khu T (Truss Row) cyan: orange is the first free one.
    expect(dialog.getByRole('radio', { name: 'Màu #fa8c16' })).toHaveAttribute('aria-checked', 'true')
  })
})
