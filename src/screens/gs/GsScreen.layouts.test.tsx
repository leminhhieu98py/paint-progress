import { App as AntApp } from 'antd'
import { useState } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { groupStages } from '../../domain/layoutStages'
import { chooseOption, optionTitles } from '../../test/select'
import { endSession } from '../../lib/sessionCache'
import { setViewport } from '../../test/viewport'
import { withWorks } from '../../test/gsProject'
import { GsScreen } from './GsScreen'

/*
  The GS deck screen on a deck with several drawings (5.0.0, R8-SAN-5..9).
  Same doubles as GsScreen.test.tsx, which keeps covering the 4.1.0 deck.
*/

const loadGsProject = vi.hoisted(() => vi.fn())
const listDeckCells = vi.hoisted(() => vi.fn())
const listProjectIndex = vi.hoisted(() => vi.fn())
const listDeckStates = vi.hoisted(() => vi.fn())
const listDeckWorks = vi.hoisted(() => vi.fn())
const listDeckZones = vi.hoisted(() => vi.fn())
const setCellState = vi.hoisted(() => vi.fn())
const subscribeDeckStates = vi.hoisted(() => vi.fn())
const getDrawingUrl = vi.hoisted(() => vi.fn())
const listCoworkerNames = vi.hoisted(() => vi.fn())
const listCellNotes = vi.hoisted(() => vi.fn())
const listDeckEvents = vi.hoisted(() => vi.fn())

vi.mock('../../lib/gsApi', () => ({
  loadGsProject: async (projectId: string) => withWorks(
    await loadGsProject(projectId), listDeckWorks.getMockImplementation(), [{ work: WORK, weight: 1, stages: STAGES, layoutStages: undefined }],
  ),
  listDeckCells: (deckId: string) => listDeckCells(deckId),
  listDeckStates: (deckId: string) => listDeckStates(deckId),
  listDeckWorks: (deckId: string) => listDeckWorks(deckId),
  listProjectIndex: (projectId: string, ids: string[]) => listProjectIndex(projectId, ids),
  setCellState: (
    cellId: string, workId: string, deckId: string, stageId: string | null, note: string, effort: unknown,
  ) => setCellState(cellId, workId, deckId, stageId, note, effort),
  subscribeDeckStates: (deckId: string, handlers: Handlers) => subscribeDeckStates(deckId, handlers),
  listCoworkerNames: () => listCoworkerNames(),
  loadGsProjectIdentity: () => Promise.resolve({ code: 'BB1', name: 'BlockB1' }),
}))
vi.mock('../../lib/progressApi', () => ({
  listCellNotes: (cellId: string) => listCellNotes(cellId),
  loadDeckWorks: () => Promise.resolve(null),
  listDeckEvents: (deckId: string) => listDeckEvents(deckId),
  loadProjectModel: () => Promise.resolve({ models: [], decks: [], audit: {} }),
}))
vi.mock('../../lib/projectReport', () => ({
  buildProjectReport: () => Promise.resolve(new Blob(['x'])),
  downloadWorkbook: () => {},
}))
vi.mock('../../lib/reportXlsx', () => ({
  buildReportWorkbook: () => Promise.resolve(new Blob(['x'])),
  reportFileName: (c: string, d: string) => `tien-do-${c}-${d}.xlsx`,
}))
vi.mock('../../canvas/deckSnapshot', () => ({
  renderDeckDrawing: () => Promise.resolve(null),
  renderDeckPie: () => null,
  renderPlanDrawing: () => Promise.resolve(null),
}))
vi.mock('../../lib/employeesApi', () => ({
  listEmployees: () => Promise.resolve([{ id: 'e1', fullName: 'Lê Văn A', active: true }]),
}))
vi.mock('../../lib/zonesApi', () => ({
  listDeckZones: (deckId: string) => listDeckZones(deckId),
}))
vi.mock('../../lib/decksApi', () => ({
  getDrawingUrl: (path: string) => getDrawingUrl(path),
}))
vi.mock('../../lib/projectsApi', () => ({
  listProjectNames: () => Promise.resolve([{ id: 'p1', name: 'BlockB1', code: 'BB1' }]),
}))
vi.mock('../../lib/pipingApi/settingsRead', () => ({
  getPipingSettings: () => Promise.resolve(null),
}))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-router-dom')>(),
  useNavigate: () => vi.fn(),
}))
const authRole = vi.hoisted(() => ({ value: 'gs' as 'gs' | 'viewer' | 'admin' }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({
    profile: { id: 'u1', username: 'gs1', fullName: 'Nguyễn Văn A', role: authRole.value, active: true },
    signOut: vi.fn(),
  }),
}))
// T52's editor, as the GS opens it: which layout, which mode, and its two callbacks.
vi.mock('../admin/DeckEditor', () => ({
  DeckEditor: ({ layout, mode, deck, onSaved, onRefused, onDirtyChange }: {
    layout: { id: string; gsEdit: boolean; gsCeilingQty: number | null }
    mode?: string
    deck: { id: string; projectId: string }
    onSaved?: () => void
    onRefused?: () => void
    onDirtyChange?: (dirty: boolean) => void
  }) => {
    // The unsaved bays live in the editor: a remount would lose them.
    const [edits, setEdits] = useState(0)
    return (
      <div
        data-testid="gs-deck-editor"
        data-layout={layout.id}
        data-mode={mode}
        data-deck={`${deck.projectId}/${deck.id}`}
        data-ceiling={layout.gsCeilingQty}
        data-gs-edit={layout.gsEdit}
        data-edits={edits}
      >
        <button type="button" onClick={() => { setEdits((n) => n + 1); onDirtyChange?.(true) }}>make dirty</button>
        <button type="button" onClick={() => onSaved?.()}>saved</button>
        <button type="button" onClick={() => onRefused?.()}>refused</button>
      </div>
    )
  },
}))
vi.mock('../../canvas/DrawingCanvas', () => ({
  DrawingCanvas: ({
    imageUrl, cells, cellColors, cellOpacities, onCellClick,
  }: {
    imageUrl: string
    cells: { id: string; code: string }[]
    cellColors?: Record<string, string>
    cellOpacities?: Record<string, number>
    onCellClick?: (code: string, additive: boolean) => void
  }) => (
    <div data-testid="canvas" data-image={imageUrl}>
      {cells.map((c) => (
        <button
          key={c.id}
          data-id={c.id}
          data-color={cellColors?.[c.code] ?? ''}
          data-opacity={String(cellOpacities?.[c.code] ?? '')}
          onClick={() => onCellClick?.(c.code, false)}
        >
          ô {c.code}
        </button>
      ))}
    </div>
  ),
}))

interface Handlers {
  onStateChange: (change: unknown) => void
  onCellChange: (cell: unknown) => void
  onCellDelete: (cellId: string) => void
  onStatus: (status: string) => void
}

/** One coat at weight 1, so a layout's % is its share of bays at the coat. */
const STAGES = [{ id: 's1', seq: 1, name: 'Sơn lót', color: '#fadb14', weight: 1 }]
const WORK = {
  id: 'w1', projectId: 'p1', seq: 1, name: 'Sơn', kind: 'bays' as const, weight: 1, counts: true,
  manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²',
}

const layout = (id: string, seq: number, name: string, over: Record<string, unknown> = {}) => ({
  id, deckId: 'd1', seq, name, imagePath: `p1/d1/${id}.png`, imageW: 2000, imageH: 1600,
  drawingName: null, drawingPage: null, totalQty: 1000, qtyMode: 'area' as const, gsEdit: false,
  gsCeilingQty: null, ...over,
})
/** Linh's example (contract §4.5): two 1.000 m² faces, the second one drawn by the GS. */
const L1 = layout('L1', 1, 'Mặt trên')
const L2 = layout('L2', 2, 'Mặt dưới', { gsEdit: true, gsCeilingQty: 2000, qtyMode: 'manual' })

const DECK = {
  id: 'd1', seq: 1, name: 'Cellar Deck', code: 'CD',
  imagePath: 'p1/d1.png', imageW: 2000, imageH: 1600,
  totalAreaM2: 2000, areaSource: 'guides' as const, layouts: [L1, L2],
}
/** R1C1 on both faces: codes are unique per layout only (R8-SAN-7). */
const CELLS = [
  { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 500, stageId: null, note: '', layoutId: 'L1' },
  { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 500, stageId: null, note: '', layoutId: 'L1' },
  { id: 'c3', code: 'R1C1', x: 0, y: 0, w: 0.8, h: 1, areaM2: 800, stageId: null, note: '', layoutId: 'L2', qtyManual: true },
  { id: 'c4', code: 'R1C2', x: 0.8, y: 0, w: 0.2, h: 1, areaM2: 200, stageId: null, note: '', layoutId: 'L2', qtyManual: true },
]
/** L1 500 / 1.000 at the coat, L2 800 / 1.000. */
const STATES = { w1: { c1: { stageId: 's1', note: '' }, c3: { stageId: 's1', note: '' } } }
/** w 0,6 / 0,4 → 0,6 × 50 % + 0,4 × 80 % = 62 %. */
const WEIGHTS = [
  { workId: 'w1', deckId: 'd1', layoutId: 'L1', weight: 0.6 },
  { workId: 'w1', deckId: 'd1', layoutId: 'L2', weight: 0.4 },
]

let liveHandlers: Handlers | null = null
let restoreViewport: (() => void) | null = null

beforeEach(() => {
  sessionStorage.clear()
  endSession()
  authRole.value = 'gs'
  loadGsProject.mockReset()
  loadGsProject.mockResolvedValue({ decks: [DECK], isMember: true, name: 'BlockB1', layoutWeights: WEIGHTS })
  listDeckCells.mockReset()
  listDeckCells.mockResolvedValue(CELLS)
  listDeckStates.mockReset()
  listDeckStates.mockResolvedValue(STATES)
  listDeckWorks.mockReset()
  listDeckWorks.mockResolvedValue([{ work: WORK, weight: 1, stages: STAGES }])
  listProjectIndex.mockReset()
  listProjectIndex.mockResolvedValue({})
  listDeckZones.mockReset()
  listDeckZones.mockResolvedValue([])
  setCellState.mockReset()
  setCellState.mockResolvedValue(undefined)
  getDrawingUrl.mockReset()
  getDrawingUrl.mockImplementation((path: string) => Promise.resolve(`https://signed/${path}`))
  listCoworkerNames.mockReset()
  listCoworkerNames.mockResolvedValue({})
  listCellNotes.mockReset()
  listCellNotes.mockReturnValue(new Promise(() => {}))
  listDeckEvents.mockReset()
  listDeckEvents.mockResolvedValue([])
  subscribeDeckStates.mockReset()
  liveHandlers = null
  subscribeDeckStates.mockImplementation((_deckId: string, handlers: Handlers) => {
    liveHandlers = handlers
    return () => {}
  })
  restoreViewport = setViewport(1280)
})

afterEach(() => {
  restoreViewport?.()
  restoreViewport = null
})

const renderScreen = () => render(
  <AntApp>
    <MemoryRouter initialEntries={['/gs/p1']}>
      <Routes>
        <Route path="/gs/:projectId" element={<GsScreen />} />
      </Routes>
    </MemoryRouter>
  </AntApp>,
)

const canvases = () => screen.queryAllByTestId('canvas')
const imageOf = (el: HTMLElement) => el.getAttribute('data-image')
const blocks = () => screen.getAllByTestId('layout-stat-block')
const rowsOf = (block: HTMLElement) =>
  within(block).getAllByTestId('layout-stat-row').map((r) => r.textContent)

describe('GsScreen on a deck with several drawings', () => {
  it('opens on the first layout, with the picker, its drawing and its own bays', async () => {
    renderScreen()
    const picker = await screen.findByRole('radiogroup', { name: 'Bản vẽ' })
    expect(within(picker).getAllByRole('radio').map((r) => r.closest('label')?.textContent))
      .toEqual(['Mặt trên', 'Mặt dưới', 'Tất cả'])
    await waitFor(() => expect(canvases()).toHaveLength(1))
    expect(imageOf(canvases()[0])).toBe('https://signed/p1/d1/L1.png')
    expect(within(canvases()[0]).getAllByRole('button').map((b) => b.getAttribute('data-id'))).toEqual(['c1', 'c2'])
  })

  it('keeps the deck % weighted by layout, and shows «Bản vẽ» beside «Cả sàn» for the work', async () => {
    renderScreen()
    // The deck figure (one work: the work's own %) and «Cả sàn»'s weighted %.
    await waitFor(() => expect(within(screen.getByTestId('gs-deck-progress')).getAllByText('62,00%')).toHaveLength(2))
    const [drawing, deck] = blocks()
    expect(within(drawing).getByText('Mặt trên')).toBeInTheDocument()
    expect(rowsOf(drawing)).toEqual(['Tổng1.000,00 m²', 'Đã làm500,00 m²', 'Tiến độ50,00%'])
    expect(rowsOf(deck)).toEqual(['Tổng2.000,00 m²', 'Đã làm1.300,00 m²', 'Tiến độ (theo tỷ trọng)62,00%'])
  })

  it('stacks every layout under «Tất cả», each card titled with its name, and remembers the pick', async () => {
    renderScreen()
    await userEvent.click(await screen.findByText('Tất cả'))
    await waitFor(() => expect(canvases()).toHaveLength(2))
    expect(canvases().map(imageOf)).toEqual(['https://signed/p1/d1/L1.png', 'https://signed/p1/d1/L2.png'])
    expect(screen.getByRole('heading', { name: 'Mặt trên' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Mặt dưới' })).toBeInTheDocument()
    expect(sessionStorage.getItem('pp:lastLayout:d1')).toBe('__all__')
    // Both layouts' blocks, then the deck's.
    expect(blocks()).toHaveLength(3)
  })

  it('opens the layout last chosen on the deck', async () => {
    sessionStorage.setItem('pp:lastLayout:d1', 'L2')
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    await waitFor(() => expect(imageOf(canvases()[0])).toBe('https://signed/p1/d1/L2.png'))
  })

  it('opens the tapped bay of its own layout, named «<layout> · <code>», and writes that bay', async () => {
    sessionStorage.setItem('pp:lastLayout:d1', '__all__')
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(2))
    // R1C1 of the second face, not the first face's R1C1.
    await userEvent.click(within(canvases()[1]).getByRole('button', { name: 'ô R1C1' }))
    expect(await screen.findByText('Ô Mặt dưới · R1C1 · Sơn')).toBeInTheDocument()
  })

  it('routes a bay added over realtime to its own layout\'s drawing', async () => {
    sessionStorage.setItem('pp:lastLayout:d1', '__all__')
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(2))
    act(() => {
      liveHandlers!.onCellChange({
        id: 'c5', code: 'R2C1', x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 0, stageId: null, note: '', layoutId: 'L2',
      })
    })
    expect(await within(canvases()[1]).findByRole('button', { name: 'ô R2C1' })).toBeInTheDocument()
    expect(within(canvases()[0]).queryByRole('button', { name: 'ô R2C1' })).toBeNull()
  })

  it('moves the figures when a state arrives over realtime', async () => {
    renderScreen()
    await waitFor(() => expect(rowsOf(blocks()[0])).toContain('Tiến độ50,00%'))
    act(() => { liveHandlers!.onStateChange({ cellId: 'c2', workId: 'w1', stageId: 's1', note: '' }) })
    // L1 now 1.000 / 1.000: 0,6 × 100 % + 0,4 × 80 % = 92 %.
    await waitFor(() => expect(rowsOf(blocks()[0])).toContain('Tiến độ100,00%'))
    expect(rowsOf(blocks()[1])).toContain('Tiến độ (theo tỷ trọng)92,00%')
  })

  it('draws plan zones on the layout they belong to only', async () => {
    sessionStorage.setItem('pp:lastLayout:d1', '__all__')
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Khu B', stageId: 's1', startDate: '2026-12-01', finishDate: '2026-12-10',
      color: '#13c2c2', cellIds: ['c4'], layoutId: 'L2',
    }])
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: 'Hiện kế hoạch' }))
    // c4 (L2's R1C2) is planned, not reached: faint zone colour. L1's R1C2 is not in the zone.
    await waitFor(() => expect(within(canvases()[1]).getByRole('button', { name: 'ô R1C2' }))
      .toHaveAttribute('data-color', '#13c2c2'))
    expect(within(canvases()[0]).getByRole('button', { name: 'ô R1C2' })).toHaveAttribute('data-color', '')
  })

  describe('«Vẽ ô» (R8-SAN-5)', () => {
    it('opens the GS editor on a layout the GS draws, at 1024 px and wider', async () => {
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await userEvent.click(await screen.findByRole('button', { name: 'Vẽ ô' }))
      const editor = await screen.findByTestId('gs-deck-editor')
      expect(editor).toHaveAttribute('data-layout', 'L2')
      expect(editor).toHaveAttribute('data-mode', 'gs')
      expect(editor).toHaveAttribute('data-deck', 'p1/d1')
    })

    it('re-reads the deck when the editor has saved', async () => {
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await userEvent.click(await screen.findByRole('button', { name: 'Vẽ ô' }))
      const before = listDeckCells.mock.calls.length
      await userEvent.click(await screen.findByRole('button', { name: 'saved' }))
      await waitFor(() => expect(listDeckCells.mock.calls.length).toBeGreaterThan(before))
    })

    it('asks before dropping bays that are not saved', async () => {
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await userEvent.click(await screen.findByRole('button', { name: 'Vẽ ô' }))
      await userEvent.click(await screen.findByRole('button', { name: 'make dirty' }))
      await userEvent.click(screen.getByRole('button', { name: 'Close' }))
      expect(await screen.findByText('Bỏ thay đổi chưa lưu?')).toBeInTheDocument()
      expect(screen.getByTestId('gs-deck-editor')).toBeInTheDocument()
    })

    it('closes on «Bỏ thay đổi» after asking', async () => {
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await userEvent.click(await screen.findByRole('button', { name: 'Vẽ ô' }))
      await userEvent.click(await screen.findByRole('button', { name: 'make dirty' }))
      await userEvent.click(screen.getByRole('button', { name: 'Close' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Bỏ thay đổi' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Vẽ ô · Mặt dưới' })).toBeNull())
    })

    it('closes at once, without asking, when nothing is unsaved', async () => {
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await userEvent.click(await screen.findByRole('button', { name: 'Vẽ ô' }))
      await screen.findByTestId('gs-deck-editor')
      await userEvent.click(screen.getByRole('button', { name: 'Close' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Vẽ ô · Mặt dưới' })).toBeNull())
      expect(screen.queryByText('Bỏ thay đổi chưa lưu?')).toBeNull()
    })

    describe('while the admin changes the drawing', () => {
      const dialog = () => screen.queryByRole('dialog', { name: 'Vẽ ô · Mặt dưới' })
      const openEditor = async () => {
        sessionStorage.setItem('pp:lastLayout:d1', 'L2')
        renderScreen()
        await userEvent.click(await screen.findByRole('button', { name: 'Vẽ ô' }))
        return screen.findByTestId('gs-deck-editor')
      }
      const serverHas = (layouts: unknown[]) => loadGsProject.mockResolvedValue({
        decks: [{ ...DECK, layouts }], isMember: true, name: 'BlockB1', layoutWeights: WEIGHTS,
      })
      const showTabAgain = () => act(() => { document.dispatchEvent(new Event('visibilitychange')) })

      it('hands the editor the new shared total after its own save', async () => {
        const editor = await openEditor()
        expect(editor).toHaveAttribute('data-ceiling', '2000')
        serverHas([L1, { ...L2, gsCeilingQty: 3000 }])
        await userEvent.click(screen.getByRole('button', { name: 'saved' }))
        await waitFor(() => expect(screen.getByTestId('gs-deck-editor')).toHaveAttribute('data-ceiling', '3000'))
      })

      it('keeps the unsaved bays when the drawing is read again', async () => {
        await openEditor()
        await userEvent.click(screen.getByRole('button', { name: 'make dirty' }))
        serverHas([L1, { ...L2, gsCeilingQty: 3000 }])
        showTabAgain()
        await waitFor(() => expect(screen.getByTestId('gs-deck-editor')).toHaveAttribute('data-ceiling', '3000'))
        expect(screen.getByTestId('gs-deck-editor')).toHaveAttribute('data-edits', '1')
      })

      it('closes with a message when the drawing is deleted', async () => {
        await openEditor()
        await userEvent.click(screen.getByRole('button', { name: 'make dirty' }))
        serverHas([L1])
        showTabAgain()
        expect(await screen.findByText('Không còn mở được bản vẽ «Mặt dưới», đã đóng «Vẽ ô»')).toBeInTheDocument()
        await waitFor(() => expect(dialog()).toBeNull())
        expect(screen.queryByText('Bỏ thay đổi chưa lưu?')).toBeNull()
      })

      it('closes with the same message when the deck is gone for this GS', async () => {
        await openEditor()
        loadGsProject.mockResolvedValue({ decks: [], isMember: true, name: 'BlockB1', layoutWeights: [] })
        showTabAgain()
        expect(await screen.findByText('Không còn mở được bản vẽ «Mặt dưới», đã đóng «Vẽ ô»')).toBeInTheDocument()
        await waitFor(() => expect(dialog()).toBeNull())
      })

      it('stays open with the bays when the GS may no longer draw it, and passes that on', async () => {
        await openEditor()
        await userEvent.click(screen.getByRole('button', { name: 'make dirty' }))
        serverHas([L1, { ...L2, gsEdit: false }])
        await userEvent.click(screen.getByRole('button', { name: 'refused' }))
        await waitFor(() => expect(screen.getByTestId('gs-deck-editor')).toHaveAttribute('data-gs-edit', 'false'))
        expect(screen.getByTestId('gs-deck-editor')).toHaveAttribute('data-edits', '1')
      })

      it('ignores a tap beside the dialog only while something is unsaved', async () => {
        await openEditor()
        const beside = () => document.querySelector('.ant-modal-wrap')!
        await userEvent.click(screen.getByRole('button', { name: 'make dirty' }))
        await userEvent.click(beside())
        expect(screen.queryByText('Bỏ thay đổi chưa lưu?')).toBeNull()
        expect(dialog()).toBeInTheDocument()
      })

      it('still closes on a tap beside it when nothing is unsaved', async () => {
        await openEditor()
        await userEvent.click(document.querySelector('.ant-modal-wrap')!)
        await waitFor(() => expect(dialog()).toBeNull())
      })
    })

    it('is not offered to an admin on the field screen', async () => {
      authRole.value = 'admin'
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await waitFor(() => expect(canvases()).toHaveLength(1))
      expect(screen.queryByRole('button', { name: 'Vẽ ô' })).toBeNull()
    })

    it('is not offered to a GS in no work containing the deck', async () => {
      listDeckWorks.mockResolvedValue([])
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await waitFor(() => expect(canvases()).toHaveLength(1))
      await screen.findByText('Sàn này chưa được gán công việc nào')
      expect(screen.queryByRole('button', { name: 'Vẽ ô' })).toBeNull()
    })

    it('is not offered on a layout the admin draws', async () => {
      renderScreen()
      await waitFor(() => expect(canvases()).toHaveLength(1))
      expect(screen.queryByRole('button', { name: 'Vẽ ô' })).toBeNull()
    })

    it('is never offered on a phone or a tablet held portrait', async () => {
      restoreViewport?.()
      restoreViewport = setViewport(820)
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await waitFor(() => expect(canvases()).toHaveLength(1))
      expect(screen.queryByRole('button', { name: 'Vẽ ô' })).toBeNull()
    })

    it('is not offered to a viewer', async () => {
      authRole.value = 'viewer'
      sessionStorage.setItem('pp:lastLayout:d1', 'L2')
      renderScreen()
      await waitFor(() => expect(canvases()).toHaveLength(1))
      expect(screen.queryByRole('button', { name: 'Vẽ ô' })).toBeNull()
    })
  })
})

describe('GsScreen on a deck whose drawings have their own steps (0065)', () => {
  const step = (id: string, seq: number, name: string, color: string) => ({ id, seq, name, color, weight: 0.5 })
  // A,B and A,C: neither a prefix of the other.
  const TOP = [step('a1', 1, 'A', '#111111'), step('b1', 2, 'B', '#222222')]
  const BOTTOM = [step('a2', 1, 'A', '#333333'), step('c2', 2, 'C', '#444444')]
  const entry = (top = TOP, bottom = BOTTOM) => ({
    work: WORK, weight: 1,
    stages: groupStages([{ layoutId: 'L1', weight: 0.6, stages: top }, { layoutId: 'L2', weight: 0.4, stages: bottom }]),
    layoutStages: new Map([['L1', top], ['L2', bottom]]),
  })
  const bayAt = (canvas: number, code: string) => within(canvases()[canvas]).getByRole('button', { name: `ô ${code}` })
  const openAll = async () => {
    sessionStorage.setItem('pp:lastLayout:d1', '__all__')
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(2))
  }

  beforeEach(() => {
    listDeckWorks.mockResolvedValue([entry()])
    listDeckStates.mockResolvedValue({ w1: { c1: { stageId: 'b1', note: '' }, c3: { stageId: 'c2', note: '' }, c4: { stageId: 'a2', note: '' } } })
  })

  it('colours each drawing\'s bays by its own steps', async () => {
    await openAll()
    await waitFor(() => expect(bayAt(0, 'R1C1')).toHaveAttribute('data-color', '#222222'))
    expect(bayAt(1, 'R1C1')).toHaveAttribute('data-color', '#444444')
    expect(bayAt(1, 'R1C2')).toHaveAttribute('data-color', '#333333')
  })

  it('shows one step ring per drawing under «Tất cả», each over its own steps and quantity', async () => {
    await openAll()
    const cards = await screen.findAllByTestId('gs-stage-rollup')
    const rows = (card: HTMLElement) => within(card).getAllByTestId('gs-stage-row').map((r) => r.textContent)
    expect(within(cards[0]).getByRole('heading')).toHaveTextContent('Tiến độ theo công đoạn · Mặt trên')
    expect(rows(cards[0])).toEqual(['A50,00%500,00 / 1.000,00 m²', 'B50,00%500,00 / 1.000,00 m²'])
    expect(within(cards[1]).getByRole('heading')).toHaveTextContent('Tiến độ theo công đoạn · Mặt dưới')
    expect(rows(cards[1])).toEqual(['A100,00%1.000,00 / 1.000,00 m²', 'C80,00%800,00 / 1.000,00 m²'])
  })

  it('shows the picked drawing\'s own steps', async () => {
    sessionStorage.setItem('pp:lastLayout:d1', 'L2')
    renderScreen()
    const card = await screen.findByTestId('gs-stage-rollup')
    expect(within(card).getAllByTestId('gs-stage-row').map((r) => r.textContent?.slice(0, 1))).toEqual(['A', 'C'])
  })

  it('offers a tapped bay the steps of its own drawing', async () => {
    await openAll()
    await userEvent.click(bayAt(1, 'R1C2'))
    const dialog = await screen.findByRole('dialog')
    const titles = await optionTitles('Công đoạn', dialog)
    expect(titles).toContain('C')
    expect(titles).not.toContain('B')
  })

  it('lists the grouped steps in the plan picker under «Tất cả» and resolves the one picked per drawing', async () => {
    const zone = (id: string, stageId: string, layoutId: string, cellId: string, color: string) => ({
      id, name: id, stageId, startDate: '2026-12-01', finishDate: '2026-12-10', color, cellIds: [cellId], layoutId,
    })
    listDeckZones.mockResolvedValue([
      zone('Z1', 'a1', 'L1', 'c2', '#13c2c2'), zone('Z2', 'a2', 'L2', 'c4', '#eb2f96'), zone('Z3', 'c2', 'L2', 'c3', '#fa8c16'),
    ])
    await openAll()
    await userEvent.click(screen.getByRole('button', { name: 'Hiện kế hoạch' }))
    // The first step, A: planned on both drawings; not reached on the top one, reached on the bottom one.
    await waitFor(() => expect(bayAt(0, 'R1C2')).toHaveAttribute('data-color', '#13c2c2'))
    expect(bayAt(0, 'R1C2').getAttribute('data-opacity')).not.toBe('')
    expect(bayAt(1, 'R1C2')).toHaveAttribute('data-color', '#eb2f96')
    expect(bayAt(1, 'R1C2')).toHaveAttribute('data-opacity', '')
    expect(within(screen.getByTestId('gs-zone-legend')).queryByText('Z3')).toBeNull()

    expect(await optionTitles('Công đoạn kế hoạch')).toEqual(['A', 'B', 'C'])
    await userEvent.keyboard('{Escape}')
    await chooseOption('Công đoạn kế hoạch', 'C')
    // C is not a step of the top drawing: nothing there is «reached».
    await waitFor(() => expect(bayAt(1, 'R1C1')).toHaveAttribute('data-color', '#fa8c16'))
    expect(bayAt(0, 'R1C1')).toHaveAttribute('data-color', '')
    expect(within(screen.getByTestId('gs-zone-legend')).getByText('Z3')).toBeInTheDocument()
  })

  it('keeps the step picked in the plan by name when the drawing changes, else falls to the first', async () => {
    sessionStorage.setItem('pp:lastLayout:d1', 'L2')
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Hiện kế hoạch' }))
    expect(await optionTitles('Công đoạn kế hoạch')).toEqual(['A', 'C'])
    await userEvent.keyboard('{Escape}')
    await chooseOption('Công đoạn kế hoạch', 'C')
    const picked = () => screen.getByRole('combobox', { name: 'Công đoạn kế hoạch' }).closest('.ant-select')
    expect(picked()).toHaveTextContent('C')
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Bản vẽ' })).getByText('Tất cả'))
    expect(picked()).toHaveTextContent('C')
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Bản vẽ' })).getByText('Mặt trên'))
    expect(picked()).toHaveTextContent('A')
  })

  it('re-reads the steps once when a bay arrives at a step it does not know, and then colours it', async () => {
    await openAll()
    await waitFor(() => expect(bayAt(0, 'R1C1')).toHaveAttribute('data-color', '#222222'))
    const reads = listDeckWorks.mock.calls.length
    listDeckWorks.mockResolvedValue([entry(TOP, [...BOTTOM, step('d2', 3, 'D', '#555555')])])
    act(() => { liveHandlers!.onStateChange({ cellId: 'c4', workId: 'w1', stageId: 'd2', note: '' }) })
    await waitFor(() => expect(bayAt(1, 'R1C2')).toHaveAttribute('data-color', '#555555'))
    expect(listDeckWorks.mock.calls.length).toBe(reads + 1)

    // Still unknown after the read (removed meanwhile): asked once, never in a loop.
    act(() => { liveHandlers!.onStateChange({ cellId: 'c4', workId: 'w1', stageId: 'gone', note: '' }) })
    await waitFor(() => expect(listDeckWorks.mock.calls.length).toBe(reads + 2))
    act(() => { liveHandlers!.onStateChange({ cellId: 'c2', workId: 'w1', stageId: 'gone', note: '' }) })
    await act(async () => { await Promise.resolve() })
    expect(listDeckWorks.mock.calls.length).toBe(reads + 2)
  })

  it('asks again for an unknown step when the read failed', async () => {
    await openAll()
    await waitFor(() => expect(bayAt(0, 'R1C1')).toHaveAttribute('data-color', '#222222'))
    const reads = listDeckWorks.mock.calls.length
    listDeckWorks.mockRejectedValueOnce(new Error('offline'))
    await act(async () => { liveHandlers!.onStateChange({ cellId: 'c4', workId: 'w1', stageId: 'd2', note: '' }) })
    expect(listDeckWorks.mock.calls.length).toBe(reads + 1)
    listDeckWorks.mockResolvedValue([entry(TOP, [...BOTTOM, step('d2', 3, 'D', '#555555')])])
    act(() => { liveHandlers!.onStateChange({ cellId: 'c3', workId: 'w1', stageId: 'd2', note: '' }) })
    await waitFor(() => expect(bayAt(1, 'R1C1')).toHaveAttribute('data-color', '#555555'))
  })

  describe('with two step reads under way', () => {
    const WITH_D = () => [entry(TOP, [...BOTTOM, step('d2', 3, 'D', '#555555')])]
    /** An unknown step asks for the steps; the answer is held back. */
    const askHeld = async () => {
      await openAll()
      await waitFor(() => expect(bayAt(0, 'R1C1')).toHaveAttribute('data-color', '#222222'))
      let answer: (rows: unknown) => void = () => {}
      listDeckWorks.mockImplementationOnce(() => new Promise((r) => { answer = r }))
      act(() => { liveHandlers!.onStateChange({ cellId: 'c4', workId: 'w1', stageId: 'd2', note: '' }) })
      return async (rows: unknown) => { await act(async () => { answer(rows) }) }
    }
    const showTab = async () => { await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }) }

    it('takes the first answer when the later read failed', async () => {
      const answer = await askHeld()
      listDeckWorks.mockRejectedValueOnce(new Error('offline'))
      loadGsProject.mockRejectedValueOnce(new Error('offline'))
      await showTab()
      await answer(WITH_D())
      expect(bayAt(1, 'R1C2')).toHaveAttribute('data-color', '#555555')
    })

    it('drops the first answer once a later one has landed', async () => {
      const answer = await askHeld()
      listDeckWorks.mockResolvedValueOnce(WITH_D())
      listDeckStates.mockResolvedValue({ w1: { c1: { stageId: 'b1', note: '' }, c4: { stageId: 'd2', note: '' } } })
      await showTab()
      await waitFor(() => expect(bayAt(1, 'R1C2')).toHaveAttribute('data-color', '#555555'))
      await answer([entry()])
      expect(bayAt(1, 'R1C2')).toHaveAttribute('data-color', '#555555')
    })
  })
})

describe('GsScreen on a deck with one drawing (5.0.0 schema, 4.1.0 screen)', () => {
  it('shows no picker and no layout figures, and draws the layout\'s image', async () => {
    const only = layout('L1', 1, 'Bản vẽ 1', { imagePath: 'p1/d1.png' })
    loadGsProject.mockResolvedValue({
      decks: [{ ...DECK, totalAreaM2: 1000, layouts: [only] }], isMember: true, name: 'BlockB1', layoutWeights: [],
    })
    listDeckCells.mockResolvedValue(CELLS.slice(0, 2).map(({ layoutId: _l, ...c }) => c))
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    expect(imageOf(canvases()[0])).toBe('https://signed/p1/d1.png')
    expect(screen.queryByRole('radiogroup', { name: 'Bản vẽ' })).toBeNull()
    expect(screen.queryByTestId('layout-stats')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Cellar Deck' })).toBeInTheDocument()
    await waitFor(() => expect(within(screen.getByTestId('gs-deck-progress')).getByText('50,00%')).toBeInTheDocument())
  })
})

describe('GsScreen when the admin adds a layout while the deck is open', () => {
  it('re-reads the deck model on a bay of an unknown layout, and puts the bay on its new layout', async () => {
    loadGsProject.mockResolvedValueOnce({
      decks: [{ ...DECK, totalAreaM2: 1000, layouts: [L1] }], isMember: true, name: 'BlockB1', layoutWeights: [],
    })
    listDeckCells.mockResolvedValue(CELLS.slice(0, 2))
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    expect(screen.queryByRole('radiogroup', { name: 'Bản vẽ' })).toBeNull()
    const reads = loadGsProject.mock.calls.length
    const c5 = { id: 'c5', code: 'R2C1', x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 0, stageId: null, note: '', layoutId: 'L2' }
    // The server now holds the new layout's bay too.
    listDeckCells.mockResolvedValue([...CELLS.slice(0, 2), c5])
    act(() => { liveHandlers!.onCellChange(c5) })
    await waitFor(() => expect(loadGsProject.mock.calls.length).toBe(reads + 1))
    // Its steps come with it: they are not on realtime either (0065).
    expect(listDeckWorks).toHaveBeenCalledTimes(2)
    const picker = await screen.findByRole('radiogroup', { name: 'Bản vẽ' })
    // Layout 1 never takes the new layout's bay (both drawings re-signed for the new set first).
    await waitFor(() => expect(canvases()).toHaveLength(1))
    expect(within(canvases()[0]).queryByRole('button', { name: 'ô R2C1' })).toBeNull()
    await userEvent.click(within(picker).getByText('Mặt dưới'))
    await waitFor(() => expect(imageOf(canvases()[0])).toBe('https://signed/p1/d1/L2.png'))
    expect(within(canvases()[0]).getByRole('button', { name: 'ô R2C1' })).toBeInTheDocument()
  })

  it('does not re-read for a bay of a layout it knows', async () => {
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    const reads = loadGsProject.mock.calls.length
    act(() => {
      liveHandlers!.onCellChange({
        id: 'c6', code: 'R3C1', x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 0, stageId: null, note: '', layoutId: 'L1',
      })
    })
    expect(loadGsProject.mock.calls.length).toBe(reads)
  })
})

describe('GsScreen keeps the deck model fresh (layouts and weights are not on realtime)', () => {
  const single = () => ({
    decks: [{ ...DECK, totalAreaM2: 1000, layouts: [L1] }], isMember: true, name: 'BlockB1', layoutWeights: [],
  })
  const setVisibility = (state: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  }
  afterEach(() => {
    Reflect.deleteProperty(document, 'visibilityState')
  })

  it('re-reads layouts and weights when the realtime channel reconnects', async () => {
    loadGsProject.mockResolvedValueOnce(single())
    listDeckCells.mockResolvedValue(CELLS)
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    expect(screen.queryByRole('radiogroup', { name: 'Bản vẽ' })).toBeNull()
    act(() => { liveHandlers!.onStatus('disconnected') })
    act(() => { liveHandlers!.onStatus('subscribed') })
    expect(await screen.findByRole('radiogroup', { name: 'Bản vẽ' })).toBeInTheDocument()
  })

  it('re-reads the deck model and its bays when the tab is shown again', async () => {
    loadGsProject.mockResolvedValueOnce(single())
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    const cellReads = listDeckCells.mock.calls.length
    setVisibility('hidden')
    expect(loadGsProject).toHaveBeenCalledTimes(1)
    setVisibility('visible')
    expect(await screen.findByRole('radiogroup', { name: 'Bản vẽ' })).toBeInTheDocument()
    await waitFor(() => expect(listDeckCells.mock.calls.length).toBeGreaterThan(cellReads))
  })

  it('asks once more after a re-read that was under way when it was asked again', async () => {
    loadGsProject.mockResolvedValueOnce(single())
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    let answer: (project: ReturnType<typeof single>) => void = () => {}
    loadGsProject.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    setVisibility('visible')
    // Asked twice more meanwhile: the answer on its way may be older than what they ask about.
    setVisibility('visible')
    setVisibility('visible')
    expect(loadGsProject).toHaveBeenCalledTimes(2)
    await act(async () => answer(single()))
    expect(await screen.findByRole('radiogroup', { name: 'Bản vẽ' })).toBeInTheDocument()
    expect(loadGsProject).toHaveBeenCalledTimes(3)
  })

  it('takes a new drawing only together with its steps', async () => {
    loadGsProject.mockResolvedValueOnce(single())
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    // The steps cannot be read: the drawing would offer its bays the other one's.
    listDeckWorks.mockRejectedValueOnce(new Error('offline'))
    setVisibility('visible')
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    expect(loadGsProject).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('radiogroup', { name: 'Bản vẽ' })).toBeNull()
    // The next trigger brings both.
    setVisibility('visible')
    expect(await screen.findByRole('radiogroup', { name: 'Bản vẽ' })).toBeInTheDocument()
  })

  it('takes everything else when the steps cannot be read', async () => {
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    listDeckWorks.mockRejectedValueOnce(new Error('offline'))
    loadGsProject.mockResolvedValue({
      decks: [{ ...DECK, layouts: [{ ...L1, name: 'Mặt trên cùng' }, L2] }], isMember: true, name: 'BlockB1', layoutWeights: WEIGHTS,
    })
    setVisibility('visible')
    expect(await screen.findByRole('radio', { name: 'Mặt trên cùng' })).toBeInTheDocument()
  })

  it('reads the model once while a re-read is in flight', async () => {
    renderScreen()
    await waitFor(() => expect(canvases()).toHaveLength(1))
    let release: (v: unknown) => void = () => {}
    loadGsProject.mockImplementation(() => new Promise((r) => { release = r }))
    setVisibility('visible')
    setVisibility('visible')
    act(() => { liveHandlers!.onStatus('disconnected') })
    act(() => { liveHandlers!.onStatus('subscribed') })
    expect(loadGsProject).toHaveBeenCalledTimes(2)
    await act(async () => { release({ decks: [DECK], isMember: true, name: 'BlockB1', layoutWeights: WEIGHTS }) })
  })

  it('falls back to the opening layout when the picked one is gone', async () => {
    renderScreen()
    await userEvent.click(await screen.findByText('Mặt dưới'))
    await waitFor(() => expect(imageOf(canvases()[0])).toBe('https://signed/p1/d1/L2.png'))
    // The admin deleted «Mặt dưới» and added «Mặt bên».
    const L3 = layout('L3', 2, 'Mặt bên')
    loadGsProject.mockResolvedValue({
      decks: [{ ...DECK, layouts: [L1, L3] }], isMember: true, name: 'BlockB1', layoutWeights: [],
    })
    listDeckCells.mockResolvedValue(CELLS.slice(0, 2))
    setVisibility('visible')
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Mặt trên' })).toBeChecked())
    await waitFor(() => expect(imageOf(canvases()[0])).toBe('https://signed/p1/d1/L1.png'))
  })
})
