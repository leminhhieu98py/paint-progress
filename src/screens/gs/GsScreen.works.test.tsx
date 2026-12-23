import { App as AntApp } from 'antd'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MISSING } from '../../lib/format'
import { endSession } from '../../lib/sessionCache'
import { chooseOption, openDropdown, optionTitles } from '../../test/select'
import { setViewport } from '../../test/viewport'
import { GsScreen } from './GsScreen'
import { lastDeckKey } from './lastDeck'
import { NO_WORK, lastWorkKey } from './lastWork'

/*
  Choosing the work on Sàn (R9B-WORK). Every double answers from ONE model, so
  a figure that differs between the select and the card is the screen's doing.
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
  loadGsProject: (projectId: string, seesEveryWork?: boolean) => loadGsProject(projectId, seesEveryWork),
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
  DeckEditor: ({ layout, mode, deck, onSaved, onDirtyChange }: {
    layout: { id: string }
    mode?: string
    deck: { id: string; projectId: string }
    onSaved?: () => void
    onDirtyChange?: (dirty: boolean) => void
  }) => (
    <div data-testid="gs-deck-editor" data-layout={layout.id} data-mode={mode} data-deck={`${deck.projectId}/${deck.id}`}>
      <button type="button" onClick={() => onDirtyChange?.(true)}>make dirty</button>
      <button type="button" onClick={() => onSaved?.()}>saved</button>
    </div>
  ),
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

/** Every bay is 25 of its deck's 100 m², and each work has one coat at weight 1. */
interface ModelWork { id: string; name: string; seq: number; kind?: 'bays' | 'manual'; counts?: boolean; weight?: number; manualProgress?: number; done: Record<string, number> }
const DECK_NAMES: Record<string, string> = { d1: 'Cellar Deck', d2: 'Main Deck', d3: 'Roof', d4: 'Helideck' }
/** `done`: the work's decks, with how many of their four bays are painted. */
const WORKS: ModelWork[] = [
  { id: 'm', seq: 1, name: 'Vệ sinh', kind: 'manual', manualProgress: 0.35, done: {} },
  { id: 'u', seq: 2, name: 'Giàn giáo', counts: false, done: { d2: 3 } },
  { id: 'a', seq: 3, name: 'Sơn', done: { d1: 1, d2: 2 } },
  { id: 'b', seq: 4, name: 'Bọc', done: { d2: 4, d3: 2 } },
  { id: 'e', seq: 5, name: 'Cách nhiệt', done: {} },
]
let works: ModelWork[] = WORKS
let deckIds: string[] = []

const workOf = (w: ModelWork) => ({
  id: w.id, projectId: 'p1', seq: w.seq, name: w.name, kind: w.kind ?? 'bays', weight: w.weight ?? 0.5,
  counts: w.counts ?? true, manualProgress: w.manualProgress ?? 0, quantityLabel: 'Diện tích', unit: 'm²',
})
const stagesOf = (w: ModelWork) => [{ id: `s-${w.id}`, seq: 1, name: `Lớp ${w.name}`, color: '#fadb14', weight: 1 }]
const deckOf = (id: string) => ({
  id, seq: Number(id.slice(1)), name: DECK_NAMES[id], code: id.toUpperCase(), imagePath: `p1/${id}.png`, imageW: 2000, imageH: 1600,
  totalAreaM2: 100, areaSource: 'guides' as const,
})
const cellsOf = (deckId: string) => [0, 1, 2, 3].map((i) => ({
  id: `${deckId}-c${i}`, code: `R1C${i + 1}`, x: i / 4, y: 0, w: 0.25, h: 1, areaM2: 25, stageId: null as string | null, note: '',
}))
const project = () => ({
  decks: deckIds.map(deckOf), isMember: true, name: 'BlockB1', layoutWeights: [],
  works: works.map((w) => ({ ...workOf(w), deckIds: Object.keys(w.done) })),
})
const rowsOf = (deckId: string) => works.filter((w) => deckId in w.done)
  .map((w) => ({ work: workOf(w), weight: 1, stages: stagesOf(w), layoutStages: undefined }))
const statesOf = (deckId: string) => Object.fromEntries(works.filter((w) => deckId in w.done).map((w) => [
  w.id, Object.fromEntries(cellsOf(deckId).slice(0, w.done[deckId]).map((c) => [c.id, { stageId: `s-${w.id}`, note: '' }])),
]))
const indexOf = (ids: string[]) => Object.fromEntries(ids.map((deckId) => [deckId, works.filter((w) => deckId in w.done).map((w) => ({
  work: workOf(w),
  decks: [{
    deck: {
      ...deckOf(deckId),
      cells: cellsOf(deckId).map((c, i) => ({ ...c, stageId: i < w.done[deckId] ? `s-${w.id}` : null })),
    },
    stages: stagesOf(w), layoutStages: undefined, weight: 1,
  }],
}))]))

let liveHandlers: Handlers | null = null
let restoreViewport: (() => void) | null = null

beforeEach(() => {
  sessionStorage.clear()
  endSession()
  authRole.value = 'gs'
  works = WORKS
  deckIds = ['d1', 'd2', 'd3']
  for (const m of [loadGsProject, listDeckCells, listDeckStates, listDeckWorks, listProjectIndex, listDeckZones, setCellState,
    getDrawingUrl, listCoworkerNames, listCellNotes, listDeckEvents, subscribeDeckStates]) m.mockReset()
  loadGsProject.mockImplementation(() => Promise.resolve(project()))
  listDeckCells.mockImplementation((id: string) => Promise.resolve(cellsOf(id)))
  listDeckStates.mockImplementation((id: string) => Promise.resolve(statesOf(id)))
  listDeckWorks.mockImplementation((id: string) => Promise.resolve(rowsOf(id)))
  listProjectIndex.mockImplementation((_p: string, ids: string[]) => Promise.resolve(indexOf(ids)))
  listDeckZones.mockResolvedValue([])
  setCellState.mockResolvedValue(undefined)
  getDrawingUrl.mockImplementation((path: string) => Promise.resolve(`https://signed/${path}`))
  listCoworkerNames.mockResolvedValue({})
  listCellNotes.mockReturnValue(new Promise(() => {}))
  listDeckEvents.mockResolvedValue([])
  liveHandlers = null
  subscribeDeckStates.mockImplementation((_deckId: string, handlers: Handlers) => {
    liveHandlers = handlers
    return () => {}
  })
})
afterEach(() => {
  restoreViewport?.()
  restoreViewport = null
  Reflect.deleteProperty(document, 'visibilityState')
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
const NONE = 'Chưa thuộc công việc'
/** The tab woken: the model is read again. */
const showTab = async () => { await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }) }
const canvas = () => screen.findByTestId('canvas')
const selected = (name: string) => screen.getByRole('combobox', { name }).closest('.ant-select')
/**
 * `chooseOption` for a bar with several selects used in turn: jsdom ends no
 * leave motion, so a closed dropdown stays among those «not hidden». A work's
 * name is no deck's label, which tells them apart.
 */
const pick = async (select: string, title: string) => {
  await userEvent.click(await screen.findByRole('combobox', { name: select }))
  const option = await waitFor(() => {
    const found = [...document.querySelectorAll('.ant-select-item-option')].find((o) => o.getAttribute('title') === title)
    if (!found) throw new Error(`no option ${title}`)
    return found
  })
  await userEvent.click(option)
}
const cardFigure = () => screen.getByTestId('gs-deck-progress').textContent

describe.each([['a desk', 1280], ['a phone', 390]])('GsScreen: choosing the work on %s (R9B-WORK)', (_name, width) => {
  const phone = width < 768
  beforeEach(() => { restoreViewport = setViewport(width) })

  /** Runs with the «Công việc» select on screen: in the bar, or in the phone's sheet, closed again after. */
  const inFilters = async <T,>(run: () => Promise<T>): Promise<T> => {
    if (!phone) return run()
    await userEvent.click(await screen.findByRole('button', { name: 'Bộ lọc' }))
    await screen.findByRole('dialog', { name: 'Bộ lọc' })
    const result = await run()
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Bộ lọc' })).getByRole('button', { name: /Close|Đóng/ }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Bộ lọc' })).toBeNull())
    return result
  }
  const chooseWork = (name: string) => inFilters(() => pick('Công việc', name))
  const workShown = (name: string) => inFilters(async () => {
    await waitFor(() => expect(selected('Công việc')).toHaveTextContent(name))
  })
  const deckLabels = async () => {
    const titles = await optionTitles('Sàn')
    await userEvent.keyboard('{Escape}')
    return titles
  }
  /** The open deck's figure, on its option and on «Tiến độ sàn». */
  const figureIs = async (deck: string, pct: string) => {
    await waitFor(() => expect(selected('Sàn')).toHaveTextContent(`${deck} · ${pct}`))
    await waitFor(() => expect(cardFigure()).toContain(pct))
  }

  it('lists every work in seq order, manual and uncounted ones too, and opens the first that counts', async () => {
    renderScreen()
    await canvas()
    await figureIs('Cellar Deck', '25,00%')
    await workShown('Sơn')
    expect(await inFilters(async () => {
      const titles = await optionTitles('Công việc')
      await userEvent.keyboard('{Escape}')
      return titles
    })).toEqual(['Vệ sinh', 'Giàn giáo', 'Sơn', 'Bọc', 'Cách nhiệt'])
    expect(await deckLabels()).toEqual(['Cellar Deck · 25,00%', 'Main Deck · 50,00%'])
  })

  it('stays with one work, and finds a work typed without tones', async () => {
    works = [WORKS[2]]
    deckIds = ['d1', 'd2']
    renderScreen()
    await canvas()
    await inFilters(async () => {
      const box = screen.getByRole('combobox', { name: 'Công việc' })
      await userEvent.type(box, 'son')
      expect(await optionTitles('Công việc')).toEqual(['Sơn'])
      await userEvent.keyboard('{Escape}')
    })
  })

  it('shows the decks of the work chosen, each with its % in that work, as the card does', async () => {
    renderScreen()
    await canvas()
    await chooseWork('Bọc')
    // Cellar Deck is not in Bọc: its first deck opens.
    await figureIs('Main Deck', '100,00%')
    expect(await deckLabels()).toEqual(['Main Deck · 100,00%', 'Roof · 50,00%'])
    await chooseWork('Giàn giáo')
    await figureIs('Main Deck', '75,00%')
    expect(await deckLabels()).toEqual(['Main Deck · 75,00%'])
  })

  it('keeps the open deck when the new work has it, without reading it again', async () => {
    renderScreen()
    await canvas()
    await chooseOption('Sàn', /^Main Deck/)
    await figureIs('Main Deck', '50,00%')
    const reads = [listDeckCells, listDeckWorks, loadGsProject].map((m) => m.mock.calls.length)
    await chooseWork('Bọc')
    await figureIs('Main Deck', '100,00%')
    expect([listDeckCells, listDeckWorks, loadGsProject].map((m) => m.mock.calls.length)).toEqual(reads)
  })

  it('goes back to the deck last opened in a work', async () => {
    renderScreen()
    await canvas()
    await chooseWork('Bọc')
    await figureIs('Main Deck', '100,00%')
    await chooseOption('Sàn', /^Roof/)
    await figureIs('Roof', '50,00%')
    await chooseWork('Sơn')
    await figureIs('Cellar Deck', '25,00%')
    await chooseWork('Bọc')
    await figureIs('Roof', '50,00%')
  })

  it('remembers the work for the tab, and falls back when it is no longer there', async () => {
    const first = renderScreen()
    await canvas()
    await chooseWork('Bọc')
    await figureIs('Main Deck', '100,00%')
    first.unmount()
    const second = renderScreen()
    await figureIs('Main Deck', '100,00%')
    await workShown('Bọc')
    second.unmount()
    // Deleted, or no longer one this GS may see: RLS leaves both out alike.
    works = WORKS.filter((w) => w.id !== 'b')
    deckIds = ['d1', 'd2']
    renderScreen()
    await figureIs('Main Deck', '50,00%')
    await workShown('Sơn')
  })

  it('follows the last deck to a work that has it', async () => {
    sessionStorage.setItem(lastWorkKey('p1'), 'a')
    sessionStorage.setItem(lastDeckKey('p1'), 'd3')
    renderScreen()
    await figureIs('Roof', '50,00%')
    await workShown('Bọc')
  })

  it.each([
    ['a manual work, with its %', 'Vệ sinh', ['Vệ sinh', 'Nhập tay', '35,00%']],
    ['a bays work without a deck', 'Cách nhiệt', ['Cách nhiệt', 'chưa có sàn']],
  ])('names %s and draws nothing', async (_what, name, texts) => {
    renderScreen()
    await canvas()
    await chooseWork(name)
    const empty = await screen.findByTestId('gs-work-empty')
    for (const t of texts) expect(empty).toHaveTextContent(t)
    expect(screen.queryByTestId('canvas')).toBeNull()
    expect(screen.queryByTestId('gs-deck-progress')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.querySelector('.ant-spin-spinning')).toBeNull()
    // There to choose from again, and back to where the foreman was.
    expect(screen.getByRole('combobox', { name: 'Sàn' })).toBeDisabled()
    await chooseWork('Sơn')
    await figureIs('Cellar Deck', '25,00%')
  })

  it('opens on the empty state when every work is manual', async () => {
    works = [WORKS[0]]
    deckIds = []
    renderScreen()
    expect(await screen.findByTestId('gs-work-empty')).toHaveTextContent('35,00%')
    expect(listDeckCells).not.toHaveBeenCalled()
  })

  it('offers the decks in no work last, only while there are any', async () => {
    deckIds = ['d1', 'd2', 'd3', 'd4']
    renderScreen()
    await canvas()
    expect((await inFilters(async () => {
      const titles = await optionTitles('Công việc')
      await userEvent.keyboard('{Escape}')
      return titles
    })).at(-1)).toBe(NONE)
    await chooseWork(NONE)
    // As such a deck has always been: a drawing to look at, and why it takes no progress.
    expect(await screen.findByText('Sàn này chưa được gán công việc nào')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-image', 'https://signed/p1/d4.png'))
    expect(await deckLabels()).toEqual(['Helideck · 0,00%'])
    expect(sessionStorage.getItem(lastWorkKey('p1'))).toBe(NO_WORK)
  })

  it('keeps the select, with nothing to choose, in a project without works', async () => {
    works = []
    deckIds = []
    renderScreen()
    await screen.findByText('Sàn này chưa có bản vẽ')
    await inFilters(async () => {
      expect(screen.getByRole('combobox', { name: 'Công việc' })).toBeDisabled()
      expect(selected('Công việc')).toHaveTextContent('Chưa có công việc')
    })
  })

  it('opens a project whose decks are all in no work', async () => {
    works = []
    deckIds = ['d4']
    renderScreen()
    await canvas()
    await workShown(NONE)
  })
})

describe('GsScreen: the work and what depends on it (R9B-WORK)', () => {
  beforeEach(() => { restoreViewport = setViewport(1280) })
  const showsDeck = (label: string) => waitFor(() => expect(selected('Sàn')).toHaveTextContent(label))

  it('puts Công việc before Sàn in the bar', async () => {
    renderScreen()
    await canvas()
    expect(within(screen.getByRole('search')).getAllByRole('combobox').map((b) => b.getAttribute('aria-label')))
      .toEqual(['Dự án', 'Công việc', 'Sàn'])
  })

  it('moves the option and the card together as a bay is recorded elsewhere', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    // The batched read answers late, and as it was before the change.
    listProjectIndex.mockReturnValue(new Promise(() => {}))
    act(() => { liveHandlers!.onStateChange({ cellId: 'd1-c1', workId: 'a', stageId: 's-a', note: '' }) })
    await showsDeck('Cellar Deck · 50,00%')
    expect(cardFigure()).toContain('50,00%')
  })

  it('prints no figure on either while the deck\'s states cannot be read', async () => {
    listDeckStates.mockRejectedValue(new Error('offline'))
    renderScreen()
    await showsDeck(`Cellar Deck · ${MISSING}`)
    expect(cardFigure()).toBe(`Tiến độ sàn${MISSING}Diện tích sàn100,00 m²`)
  })

  it('asks for the same on opening, however many works there are', async () => {
    const all = [loadGsProject, listProjectIndex, listDeckWorks, listDeckCells, listDeckStates, listDeckEvents, listDeckZones, subscribeDeckStates]
    const count = async () => {
      for (const m of all) m.mockClear()
      sessionStorage.clear()
      const view = renderScreen()
      await showsDeck('Cellar Deck · 25,00%')
      const calls = all.map((m) => m.mock.calls.length)
      view.unmount()
      return calls
    }
    const few = await count()
    works = [...WORKS, ...Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, seq: 10 + i, name: `Việc ${i}`, done: { d2: 1, d3: 1 } }))]
    expect(await count()).toEqual(few)
    expect(few[0]).toBe(1)
  })

  it.each([['gs', false], ['viewer', true]] as const)('tells the loader whether a %s reads every work', async (role, every) => {
    authRole.value = role
    renderScreen()
    await canvas()
    expect(loadGsProject).toHaveBeenCalledWith('p1', every)
  })

  it('closes the bay dialog when its deck goes, never recording into another', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C2' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('R1C2')
    works = WORKS.map((w) => (w.id === 'a' ? { ...w, done: { d2: 2 } } : w))
    deckIds = ['d2', 'd3']
    await showTab()
    await showsDeck('Main Deck · 50,00%')
    await waitFor(() => expect(dialog.className).toMatch(/leave/))
  })

  it('closes the bay dialog when the work under it changes', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C2' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('R1C2')
    // The admin moved the deck from Sơn to Bọc.
    works = WORKS.map((w) => (w.id === 'a' ? { ...w, done: { d2: 2 } } : w.id === 'b' ? { ...w, done: { d1: 3, d2: 4 } } : w))
    await showTab()
    await showsDeck('Cellar Deck · 75,00%')
    expect(selected('Công việc')).toHaveTextContent('Bọc')
    await waitFor(() => expect(dialog.className).toMatch(/leave/))
    // Back in Sơn later: choosing it opens the deck, not the old dialog.
    works = WORKS.map((w) => (w.id === 'b' ? { ...w, done: { d1: 3, d2: 4 } } : w))
    await showTab()
    await pick('Công việc', 'Sơn')
    await showsDeck('Cellar Deck · 25,00%')
    expect(dialog.className).toMatch(/leave/)
  })

  it('reads the project again, once, when an opened deck has moved to another work', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    const reads = loadGsProject.mock.calls.length
    works = WORKS.map((w) => (w.id === 'a' ? { ...w, done: { d1: 1 } } : w))
    let answer = () => {}
    listDeckWorks.mockImplementationOnce((id: string) => new Promise((r) => { answer = () => r(rowsOf(id)) }))
    await chooseOption('Sàn', /^Main Deck/)
    // Not before the deck's own works are here: the last deck's say nothing of it.
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(loadGsProject.mock.calls.length).toBe(reads)
    await act(async () => { answer() })
    // Main Deck is no longer in Sơn: shown under the first work that has it.
    await showsDeck('Main Deck · 100,00%')
    await waitFor(() => expect(selected('Công việc')).toHaveTextContent('Bọc'))
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(loadGsProject.mock.calls.length).toBe(reads + 1)
  })

  it('reads no project again on a plain change of deck, between decks of different works', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    const [projects, rows] = [loadGsProject, listDeckWorks].map((m) => m.mock.calls.length)
    // Cellar Deck is in Sơn alone; Main Deck in Giàn giáo and Bọc too.
    await pick('Sàn', 'Main Deck · 50,00%')
    await showsDeck('Main Deck · 50,00%')
    await pick('Sàn', 'Cellar Deck · 25,00%')
    await showsDeck('Cellar Deck · 25,00%')
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(loadGsProject.mock.calls.length).toBe(projects)
    expect(listDeckWorks.mock.calls.length).toBe(rows + 2)
  })

  it('asks again about a moved deck when the project could not be read', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    const reads = loadGsProject.mock.calls.length
    works = WORKS.map((w) => (w.id === 'a' ? { ...w, done: { d1: 1 } } : w))
    loadGsProject.mockRejectedValueOnce(new Error('offline'))
    await pick('Sàn', 'Main Deck · 50,00%')
    await showsDeck('Main Deck · 100,00%')
    expect(loadGsProject.mock.calls.length).toBe(reads + 1)
    await pick('Sàn', 'Roof · 50,00%')
    await showsDeck('Roof · 50,00%')
    await pick('Sàn', 'Main Deck · 100,00%')
    await waitFor(() => expect(loadGsProject.mock.calls.length).toBe(reads + 2))
  })

  it('does not ask for ever when the two reads keep disagreeing', async () => {
    listDeckWorks.mockImplementation((id: string) => Promise.resolve(rowsOf(id).filter((r) => r.work.id !== 'a')))
    renderScreen()
    await canvas()
    await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
    expect(loadGsProject.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('settles a deck opened while a re-read for another deck was under way', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    works = WORKS.map((w) => (w.id === 'a' ? { ...w, done: { d1: 1 } } : w))
    let answer = () => {}
    loadGsProject.mockImplementationOnce(() => new Promise((r) => { answer = () => r(project()) }))
    await showTab()
    await pick('Sàn', 'Main Deck · 50,00%')
    await waitFor(() => expect(cardFigure()).toContain('100,00%'))
    const reads = loadGsProject.mock.calls.length
    await act(async () => { answer() })
    await waitFor(() => expect(selected('Công việc')).toHaveTextContent('Bọc'))
    await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
    expect(loadGsProject.mock.calls.length).toBe(reads + 1)
  })

  it('asks for a deck again when the GS left it and came back before its turn', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    works = WORKS.map((w) => (w.id === 'a' ? { ...w, done: { d1: 1 } } : w))
    let answer = () => {}
    loadGsProject.mockImplementationOnce(() => new Promise((r) => { answer = () => r(project()) }))
    await showTab()
    await pick('Sàn', 'Main Deck · 50,00%')
    await waitFor(() => expect(cardFigure()).toContain('100,00%'))
    await pick('Sàn', 'Roof · 50,00%')
    await showsDeck('Roof · 50,00%')
    // Takes the turn Main Deck was waiting for.
    await showTab()
    await pick('Sàn', 'Main Deck · 100,00%')
    await waitFor(() => expect(cardFigure()).toContain('100,00%'))
    const reads = loadGsProject.mock.calls.length
    await act(async () => { answer() })
    await waitFor(() => expect(loadGsProject.mock.calls.length).toBe(reads + 1))
    await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
    expect(selected('Công việc')).toHaveTextContent('Bọc')
    // The deck list is the project's as read now: Main Deck left Sơn.
    await pick('Công việc', 'Sơn')
    await showsDeck('Cellar Deck · 25,00%')
  })

  it('asks once more, not for ever, when that second read fails too', async () => {
    renderScreen()
    await showsDeck('Cellar Deck · 25,00%')
    works = WORKS.map((w) => (w.id === 'a' ? { ...w, done: { d1: 1 } } : w))
    let fail = () => {}
    loadGsProject.mockImplementationOnce(() => new Promise((_r, reject) => { fail = () => reject(new Error('offline')) }))
    await showTab()
    await pick('Sàn', 'Main Deck · 50,00%')
    await waitFor(() => expect(cardFigure()).toContain('100,00%'))
    const reads = loadGsProject.mock.calls.length
    loadGsProject.mockRejectedValue(new Error('offline'))
    await act(async () => { fail() })
    await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
    expect(loadGsProject.mock.calls.length).toBe(reads + 1)
  })

  it.each(['answers', 'fails'])('keeps the newer steps when the first read of them %s late', async (how) => {
    let end = () => {}
    const old = rowsOf('d1').map((r) => ({ ...r, stages: [{ ...r.stages[0], weight: 0.4 }] }))
    listDeckWorks.mockImplementationOnce(() => new Promise((resolve, reject) => {
      end = () => (how === 'fails' ? reject(new Error('offline')) : resolve(old))
    }))
    renderScreen()
    await canvas()
    await showTab()
    await showsDeck('Cellar Deck · 25,00%')
    await act(async () => { end() })
    expect(cardFigure()).toContain('25,00%')
  })

  it('reads a manual work\'s % again when the tab is shown', async () => {
    renderScreen()
    await canvas()
    await chooseOption('Công việc', 'Vệ sinh')
    expect(await screen.findByTestId('gs-work-empty')).toHaveTextContent('35,00%')
    works = WORKS.map((w) => (w.id === 'm' ? { ...w, manualProgress: 0.6 } : w))
    await showTab()
    await waitFor(() => expect(screen.getByTestId('gs-work-empty')).toHaveTextContent('60,00%'))
    // And opens the first deck the work was given.
    works = works.map((w) => (w.id === 'm' ? { ...w, kind: 'bays' as const, done: { d3: 1 } } : w))
    await showTab()
    await showsDeck('Roof · 25,00%')
  })

  it('offers no deck report without a deck, and says nothing of the connection', async () => {
    renderScreen()
    await canvas()
    act(() => { liveHandlers!.onStatus('disconnected') })
    expect(await screen.findByText('Mất kết nối, đang kết nối lại…')).toBeInTheDocument()
    await chooseOption('Công việc', 'Vệ sinh')
    await screen.findByTestId('gs-work-empty')
    expect(screen.getByRole('button', { name: 'Report' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Project Report' })).toBeEnabled()
    expect(screen.queryByText('Mất kết nối, đang kết nối lại…')).toBeNull()
  })

  it('says so when the project is taken away while it is open', async () => {
    renderScreen()
    await canvas()
    loadGsProject.mockResolvedValue({ decks: [], works: [], isMember: false, name: null, layoutWeights: [] })
    await showTab()
    expect(await screen.findByText('Không xem được dự án này')).toBeInTheDocument()
  })

  it('badges Bộ lọc on a phone while the work is not the one the page opens on', async () => {
    restoreViewport?.()
    restoreViewport = setViewport(390)
    sessionStorage.setItem(lastWorkKey('p1'), 'b')
    renderScreen()
    await canvas()
    const sheet = await screen.findByRole('button', { name: /Bộ lọc/ })
    expect(document.querySelector('.ant-badge-count')).toHaveTextContent('1')
    await userEvent.click(sheet)
    const names = within(await screen.findByRole('dialog', { name: 'Bộ lọc' })).getAllByRole('combobox').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Dự án', 'Công việc'])
    await openDropdown('Công việc')
  })
})
