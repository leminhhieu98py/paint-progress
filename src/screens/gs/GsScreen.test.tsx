import { App as AntApp } from 'antd'
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endSession } from '../../lib/sessionCache'
import { chooseOption, openDropdown } from '../../test/select'
import { setViewport } from '../../test/viewport'
import { keyFactTexts } from '../../test/copy'
import { FieldHeader } from './FieldHeader'
import { GsScreen } from './GsScreen'

const loadGsProject = vi.hoisted(() => vi.fn())
const listDeckCells = vi.hoisted(() => vi.fn())
const listProjectIndex = vi.hoisted(() => vi.fn())
const listDeckStates = vi.hoisted(() => vi.fn())
const listDeckWorks = vi.hoisted(() => vi.fn())
const listDeckZones = vi.hoisted(() => vi.fn())
const setCellState = vi.hoisted(() => vi.fn())
const subscribeDeckStates = vi.hoisted(() => vi.fn())
const getDrawingUrl = vi.hoisted(() => vi.fn())
const signOut = vi.hoisted(() => vi.fn())
const listCoworkerNames = vi.hoisted(() => vi.fn())
const listCellNotes = vi.hoisted(() => vi.fn())
const loadGsProjectIdentity = vi.hoisted(() => vi.fn())
const loadDeckWorks = vi.hoisted(() => vi.fn())
const listDeckEvents = vi.hoisted(() => vi.fn())
const buildReportWorkbook = vi.hoisted(() => vi.fn())
const renderDeckDrawing = vi.hoisted(() => vi.fn())
const renderDeckPie = vi.hoisted(() => vi.fn())

vi.mock('../../lib/gsApi', () => ({
  loadGsProject: (projectId: string) => loadGsProject(projectId),
  listDeckCells: (deckId: string) => listDeckCells(deckId),
  listDeckStates: (deckId: string) => listDeckStates(deckId),
  listDeckWorks: (deckId: string) => listDeckWorks(deckId),
  listProjectIndex: (projectId: string, ids: string[]) => listProjectIndex(projectId, ids),
  setCellState: (
    cellId: string, workId: string, deckId: string, stageId: string | null, note: string, effort: unknown,
  ) => setCellState(cellId, workId, deckId, stageId, note, effort),
  subscribeDeckStates: (deckId: string, handlers: Handlers) =>
    subscribeDeckStates(deckId, handlers),
  listCoworkerNames: () => listCoworkerNames(),
  loadGsProjectIdentity: (projectId: string) => loadGsProjectIdentity(projectId),
}))
const loadProjectModel = vi.hoisted(() => vi.fn())
vi.mock('../../lib/progressApi', () => ({
  listCellNotes: (cellId: string) => listCellNotes(cellId),
  loadDeckWorks: (deckId: string) => loadDeckWorks(deckId),
  listDeckEvents: (deckId: string) => listDeckEvents(deckId),
  loadProjectModel: (projectId: string) => loadProjectModel(projectId),
}))
const buildProjectReport = vi.hoisted(() => vi.fn())
const downloadWorkbook = vi.hoisted(() => vi.fn())
vi.mock('../../lib/projectReport', async (importOriginal) => ({
  // The deck export's picture helpers are real: they render through the
  // deckSnapshot and decksApi doubles below.
  ...await importOriginal<typeof import('../../lib/projectReport')>(),
  buildProjectReport: (input: unknown) => buildProjectReport(input),
  downloadWorkbook: (blob: unknown, name: string) => downloadWorkbook(blob, name),
}))
vi.mock('../../lib/reportXlsx', () => ({
  buildReportWorkbook: (i: unknown) => buildReportWorkbook(i),
  reportFileName: (c: string, d: string) => `tien-do-${c}-${d}.xlsx`,
}))
// jsdom implements no canvas, so the snapshot module cannot run here.
const renderPlanDrawing = vi.hoisted(() => vi.fn())
vi.mock('../../canvas/deckSnapshot', () => ({
  renderDeckDrawing: (...a: unknown[]) => renderDeckDrawing(...a),
  renderDeckPie: (...a: unknown[]) => renderDeckPie(...a),
  renderPlanDrawing: (...a: unknown[]) => renderPlanDrawing(...a),
}))
const listEmployees = vi.hoisted(() => vi.fn())
vi.mock('../../lib/employeesApi', () => ({
  listEmployees: () => listEmployees(),
}))
vi.mock('../../lib/zonesApi', () => ({
  listDeckZones: (deckId: string) => listDeckZones(deckId),
}))
vi.mock('../../lib/decksApi', () => ({
  getDrawingUrl: (path: string) => getDrawingUrl(path),
}))
// The Dự án switch of the bar (RV6-24, GS-07) reads the projects this account can open.
const listProjectNames = vi.hoisted(() => vi.fn())
vi.mock('../../lib/projectsApi', () => ({
  listProjectNames: () => listProjectNames(),
}))
// The field header asks whether the project has Piping (piping spec §2, R-1): none here.
vi.mock('../../lib/pipingApi/settingsRead', () => ({
  getPipingSettings: () => Promise.resolve(null),
}))
// react-router's navigate, so the test can see WHERE signing out sends the
// foreman -- not merely that signOut was called.
const navigate = vi.hoisted(() => vi.fn())
vi.mock('react-router-dom', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-router-dom')>(),
  useNavigate: () => navigate,
}))
// Mutable so one test can sign in as a viewer (0028); reset to gs before each.
const authRole = vi.hoisted(() => ({ value: 'gs' as 'gs' | 'viewer' }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({
    profile: { id: 'u1', username: 'gs1', fullName: 'Nguyễn Văn A', role: authRole.value, active: true },
    signOut,
  }),
}))
// One button per cell, exposing the colour the screen assigned it. Konva renders
// to a canvas, which jsdom does not implement, so the real component cannot run
// here; what it renders for real was established by driving it in Chrome.
const canvasRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../canvas/DrawingCanvas', () => ({
  DrawingCanvas: ({
    imageUrl, cells, cellColors, cellOpacities, outlineColors, zoneLabels,
    panZoom, onCellClick, onCellHover,
  }: {
    imageUrl: string
    cells: { code: string }[]
    cellColors?: Record<string, string>
    cellOpacities?: Record<string, number>
    outlineColors?: Record<string, string>
    zoneLabels?: { id: string; name: string; range: string }[]
    panZoom?: boolean
    onCellClick?: (code: string, additive: boolean) => void
    onCellHover?: (code: string | null) => void
  }) => {
    canvasRenders.count += 1
    return (
    <div
      data-testid="canvas"
      data-image={imageUrl}
      data-panzoom={String(Boolean(panZoom))}
      data-zone-labels={(zoneLabels ?? []).map((z) => `${z.name}|${z.range}`).join(';')}
    >
      {cells.map((c) => (
        <button
          key={c.code}
          data-color={cellColors?.[c.code] ?? ''}
          data-opacity={String(cellOpacities?.[c.code] ?? '')}
          data-outline={outlineColors?.[c.code] ?? ''}
          onClick={() => onCellClick?.(c.code, false)}
          onMouseEnter={() => onCellHover?.(c.code)}
          onMouseLeave={() => onCellHover?.(null)}
        >
          ô {c.code}
        </button>
      ))}
    </div>
    )
  },
}))

const STAGES = [
  { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.25 },
  { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.15 },
  { id: 's3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
  { id: 's4', seq: 4, name: 'Coat 4', color: '#1677ff', weight: 0.15 },
  { id: 's5', seq: 5, name: 'Tháo giáo', color: '#722ed1', weight: 0.1 },
]

/** The one bays work both decks are in by default; a second one appears where a test needs it. */
const WORK = {
  id: 'w1', projectId: 'p1', seq: 1, name: 'Sơn', kind: 'bays' as const, weight: 1, counts: true,
  manualProgress: null, quantityLabel: 'Diện tích', unit: 'm²',
}
const WORK2 = { ...WORK, id: 'w2', seq: 2, name: 'Tháo giáo' }
const TG_STAGES = [{ id: 't1', seq: 1, name: 'Tháo giáo lửng', color: '#8B5CF6', weight: 1 }]

const DECKS = [
  {
    id: 'd1', seq: 1, name: 'Cellar Deck', code: 'CD',
    imagePath: 'p1/d1.png', imageW: 2000, imageH: 1600,
    totalAreaM2: 1000, areaSource: 'guides' as const,
  },
  {
    id: 'd2', seq: 2, name: 'Main Deck', code: 'MD',
    imagePath: 'p1/d2.png', imageW: 2000, imageH: 1600,
    totalAreaM2: 500, areaSource: 'guides' as const,
  },
]

// Geometry only (0024): where a bay stands is in D1_STATES, per work.
const D1_CELLS = [
  { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 0.5, areaM2: 300, stageId: null, note: '' },
  { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 0.5, areaM2: 200, stageId: null, note: '' },
  { id: 'c3', code: 'R2C1', x: 0, y: 0.5, w: 0.5, h: 0.5, areaM2: 100, stageId: null, note: '' },
]
const D1_STATES = {
  w1: { c1: { stageId: 's1', note: '' }, c2: { stageId: 's2', note: '' } },
}

const D2_CELLS = [
  { id: 'c9', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 500, stageId: null, note: '' },
]
const D2_STATES = { w1: { c9: { stageId: 's5', note: '' } } }

// Wrapped in antd's App because src/App.tsx wraps the whole tree in it, and
// because App.useApp()'s `message` is how the screen reports a failed write:
// outside an <App> provider antd falls back to a static instance that renders
// outside this tree, and Task 6's rollback assertion would find nothing.
const renderScreen = () =>
  render(
    <AntApp>
      <MemoryRouter initialEntries={['/gs/p1']}>
        <Routes>
          <Route path="/gs/:projectId" element={<GsScreen />} />
        </Routes>
      </MemoryRouter>
    </AntApp>,
  )

interface Handlers {
  onStateChange: (change: unknown) => void
  onCellChange: (cell: unknown) => void
  onCellDelete: (cellId: string) => void
  onStatus: (status: string) => void
}

/**
 * Captures the handlers the screen registers, and models the constraints of the
 * real subscription that the screen's correctness depends on:
 *
 * - exactly one live subscription at a time (the returned function must be
 *   called before a new one is opened);
 * - status callbacks that arrive as the two states gsApi maps to, never as a
 *   boolean;
 * - leaving a channel calls that channel's OWN status callback with the
 *   disconnected state, after the caller has already torn down. See the teardown
 *   comment below -- this used to be a bare `vi.fn()`, which is the whole reason
 *   no test in this repo could see the defect it now reproduces.
 */
let liveHandlers: Handlers | null = null
/**
 * Every handler set registered so far, newest last, so a test can address a
 * subscription the screen has already left.
 */
const allHandlers: Handlers[] = []
const subscribedDecks: string[] = []
const unsubscribe = vi.fn()

beforeEach(() => {
  // The last deck per project lives here (GS-02); every test opens a fresh tab.
  sessionStorage.clear()
  // And the field's project names are kept per session.
  endSession()
  loadGsProject.mockReset()
  listDeckCells.mockReset()
  listProjectIndex.mockReset()
  listProjectIndex.mockResolvedValue({})
  listDeckStates.mockReset()
  listDeckStates.mockImplementation((deckId: string) =>
    Promise.resolve(deckId === 'd1' ? D1_STATES : D2_STATES))
  listDeckZones.mockReset()
  listDeckZones.mockResolvedValue([])
  authRole.value = 'gs'
  setCellState.mockReset()
  getDrawingUrl.mockReset()
  listDeckWorks.mockReset()
  // Both decks are in the one work, with the same coat system. Per-deck coat
  // lists and a deck in several works are covered by their own tests below.
  listDeckWorks.mockResolvedValue([{ work: WORK, weight: 1, stages: STAGES }])
  signOut.mockReset()
  listCoworkerNames.mockReset()
  listCoworkerNames.mockResolvedValue({})
  loadProjectModel.mockReset()
  loadProjectModel.mockResolvedValue({ models: [], decks: [{ id: 'd1' }], audit: {} })
  buildProjectReport.mockReset()
  buildProjectReport.mockResolvedValue(new Blob(['x']))
  downloadWorkbook.mockReset()
  listEmployees.mockReset()
  listEmployees.mockResolvedValue([
    { id: 'e1', fullName: 'Lê Văn A', active: true },
    { id: 'e2', fullName: 'Nguyễn Văn B', active: true },
  ])
  listCellNotes.mockReset()
  // Pending by default, so a modal opened by an unrelated test never lands a
  // state update after that test has finished.
  listCellNotes.mockReturnValue(new Promise(() => {}))
  loadGsProjectIdentity.mockReset()
  loadGsProjectIdentity.mockResolvedValue({ code: 'BB1', name: 'BlockB1_CPPTS' })
  listProjectNames.mockReset()
  listProjectNames.mockResolvedValue([
    { id: 'p1', name: 'BlockB1_CPPTS', code: 'BB1' },
    { id: 'p2', name: 'Đại Hùng', code: 'DH' },
  ])
  loadDeckWorks.mockReset()
  loadDeckWorks.mockImplementation((deckId: string) => Promise.resolve({
    seq: 1,
    deck: {
      id: deckId, code: deckId === 'd1' ? 'CD' : 'MD', name: 'Cellar Deck', totalAreaM2: 1000,
      cells: D1_CELLS,
    },
    imagePath: 'p1/d1.png', imageW: 2000, imageH: 1600, areaSource: 'guides',
    works: [{ work: WORK, weight: 1, stages: STAGES, cells: D1_CELLS, audit: {} }],
  }))
  listDeckEvents.mockReset()
  listDeckEvents.mockResolvedValue([])
  buildReportWorkbook.mockReset()
  buildReportWorkbook.mockResolvedValue(new Blob(['x']))
  renderDeckDrawing.mockReset()
  renderDeckDrawing.mockResolvedValue('PNGDATA')
  renderDeckPie.mockReset()
  renderDeckPie.mockReturnValue('PIEDATA')
  renderPlanDrawing.mockReset()
  renderPlanDrawing.mockResolvedValue('PLANPNG')
  signOut.mockResolvedValue(undefined)
  navigate.mockReset()
  subscribeDeckStates.mockReset()
  unsubscribe.mockReset()
  subscribedDecks.length = 0
  allHandlers.length = 0
  liveHandlers = null
  subscribeDeckStates.mockImplementation((deckId: string, handlers: Handlers) => {
    subscribedDecks.push(deckId)
    allHandlers.push(handlers)
    liveHandlers = handlers
    return () => {
      unsubscribe(deckId)
      // What the real client does, and it is not incidental: RealtimeChannel's
      // `unsubscribe` does not remove the `_onClose` hook `subscribe` registered
      // (RealtimeChannel.js:159), so leaving a channel drives that channel's own
      // status callback with CLOSED -- which gsApi maps to 'disconnected' --
      // AFTER the effect that owns it has finished cleaning up. Fired on
      // `handlers`, not on `liveHandlers`, because the point is that it reaches
      // the OLD subscription's handlers and not the new one's.
      handlers.onStatus('disconnected')
    }
  })
  setCellState.mockResolvedValue(undefined)
  loadGsProject.mockResolvedValue({ decks: DECKS, isMember: true, name: 'BlockB1_CPPTS' })
  listDeckCells.mockImplementation((deckId: string) =>
    Promise.resolve(deckId === 'd1' ? D1_CELLS : D2_CELLS))
  getDrawingUrl.mockImplementation((path: string) => Promise.resolve(`https://signed/${path}`))
})

/**
 * Picks an option in the dropdown of ONE named Select.
 *
 * antd leaves every dropdown it has opened in the DOM (hidden, and
 * `pointer-events: none`), so with four Selects in the dialog a plain
 * `findByTitle` reaches into a closed list. Each input names its own listbox
 * through `aria-controls`; that is the only reliable link.
 */
const chooseIn = async (name: string, option: string | RegExp) => {
  // getByRole, not getByLabelText: antd puts the aria-label on both the
  // wrapper and the inner input, so getByLabelText finds two elements.
  const box = await screen.findByRole('combobox', { name })
  await userEvent.click(box)
  const listId = box.getAttribute('aria-controls')
  const dropdown = listId
    ? (document.getElementById(listId)?.closest('.ant-select-dropdown') as HTMLElement | null)
    : null
  if (!dropdown) throw new Error(`Select "${name}" opened no dropdown`)
  await userEvent.click(await within(dropdown).findByTitle(option))
}

/** Đăng xuất, from the field header's account menu (GS-06). */
const chooseLogout = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /^Nguyễn Văn A \(gs1\)/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: /Đăng xuất/ }))
}
/**
 * An export, the way a phone reaches it: jsdom answers every width query as a
 * phone, where both exports sit in the bar's ⋯ menu (GS-09).
 */
const chooseExport = async (name: 'Report' | 'Project Report') => {
  await userEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }))
  await userEvent.click(await screen.findByRole('menuitem', { name }))
}
/**
 * The phone's Bộ lọc sheet, opened (FLT-04). jsdom answers every width query
 * as a phone, where the loaded Sàn page keeps Sàn in its one-row bar and puts
 * Dự án and the work in the sheet, each applied as it changes (RV7-3).
 */
const openFilterSheet = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Bộ lọc' }))
  return screen.findByRole('dialog', { name: 'Bộ lọc' })
}
const sheetGone = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Bộ lọc' })).toBeNull())
/** The sheet's X: the sheet gone, what was picked in it still applied. */
const dismissFilterSheet = async () => {
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Bộ lọc' })).getByRole('button', { name: /Close|Đóng/ }))
  await sheetGone()
}
/**
 * The Dự án switch, first in the Sàn page's bar (GS-07): in the bar while the
 * project loads or fails to, in the sheet of a loaded page on a phone.
 */
const projectSwitch = async () => {
  if (screen.queryByRole('button', { name: 'Bộ lọc' }) === null) return screen.findByRole('combobox', { name: 'Dự án' })
  return within(await openFilterSheet()).findByRole('combobox', { name: 'Dự án' })
}
/** The work, from its searchable select (FLT-03), in the phone's sheet, applied as it changes (RV7-3). */
const pickWork = async (name: string) => {
  await chooseOption('Công việc', name, await openFilterSheet())
  await dismissFilterSheet()
}

/** The deck picker, the first row of the Sàn page (GS-03). */
const deckPicker = () => screen.findByRole('combobox', { name: 'Sàn' })
/** Opens a deck the way a foreman does: by its name in the Sàn picker. */
const pickDeck = (name: string) => chooseIn('Sàn', new RegExp(`^${name} · `))
/** The picker's option labels, in order, read off its open dropdown. */
const deckOptionTitles = async () => {
  const box = await deckPicker()
  await userEvent.click(box)
  const listId = box.getAttribute('aria-controls')
  const dropdown = listId
    ? (document.getElementById(listId)?.closest('.ant-select-dropdown') as HTMLElement | null)
    : null
  if (!dropdown) throw new Error('The Sàn picker opened no dropdown')
  await waitFor(() => expect(dropdown.querySelector('.ant-select-item-option')).not.toBeNull())
  return [...dropdown.querySelectorAll('.ant-select-item-option')].map((o) => o.getAttribute('title'))
}

/** Everything Feedback Rv4 made compulsory, apart from the coat. */
const fillRequired = async () => {
  await chooseIn('Nhóm trưởng', 'Lê Văn A')
  await chooseIn('Thợ chính', 'Nguyễn Văn B')
  await userEvent.type(screen.getByLabelText(/Số giờ công \(Mhr\)/), '4')
  await userEvent.type(screen.getByLabelText(/Giờ hao phí \(Mhr\)/), '0')
}

/** What `fillRequired` produces, for the assertions. */
const FILLED = {
  leadName: 'Lê Văn A', painterName: 'Nguyễn Văn B',
  workHours: 4, wasteHours: 0, wasteReason: '', wasteOrder: '',
}


describe('GsScreen', () => {
  it('loads the project named in the route', async () => {
    renderScreen()
    await waitFor(() => expect(loadGsProject).toHaveBeenCalledWith('p1'))
  })

  it('offers every deck in the Sàn picker and opens the first one', async () => {
    renderScreen()

    expect(await deckOptionTitles()).toEqual(['Cellar Deck · 0,00%', 'Main Deck · 0,00%'])
    // The first deck's cells, not the second's: c3 exists only on d1.
    await waitFor(() => expect(screen.getByRole('button', { name: 'ô R2C1' })).toBeInTheDocument())
  })

  it('loads the selected deck\'s cells and drawing when the deck changes', async () => {
    renderScreen()
    await deckPicker()

    await pickDeck('Main Deck')

    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))
    // The drawing has to change with the deck. Asserting the URL, not just that
    // getDrawingUrl was called: a screen that fetched the new deck's cells and
    // kept the old deck's image would put the right colours on the wrong plan.
    await waitFor(() =>
      expect(screen.getByTestId('canvas')).toHaveAttribute('data-image', 'https://signed/p1/d2.png'))
    expect(getDrawingUrl).toHaveBeenCalledWith('p1/d2.png')
  })

  it('reads each deck\'s own paint stages, not one list for the project', async () => {
    // The point of moving stages onto the deck: a cellar deck and a main deck on
    // one platform carry different coat systems. A project-wide list put the
    // wrong legend, the wrong colours and the wrong weights on whichever deck
    // did not match it -- and the percentage those weights produce is what the
    // money is paid against.
    listDeckWorks.mockImplementation((deckId: string) =>
      Promise.resolve([{
        work: WORK,
        weight: 1,
        stages: deckId === 'd1'
          ? STAGES
          : [{ id: 'm1', seq: 1, name: 'Sơn sàn chính', color: '#eb2f96', weight: 1 }],
      }]))

    renderScreen()
    // findAllByText: a stage name appears both in the legend and in the spec
    // table, so the singular query is ambiguous here rather than absent.
    expect(await screen.findAllByText('Blast + Coat 1')).not.toHaveLength(0)

    await pickDeck('Main Deck')

    expect(await screen.findAllByText('Sơn sàn chính')).not.toHaveLength(0)
    expect(screen.queryAllByText('Blast + Coat 1')).toHaveLength(0)
    expect(listDeckWorks).toHaveBeenCalledWith('d2')
  })

  it('says so when a deck\'s stages cannot be read, instead of showing 0%', async () => {
    // An empty stage list is not an error anywhere downstream: every percentage
    // reduces over it and comes out 0%, which reads as "nothing has been
    // painted" -- the same "a refusal must never render as missing data" rule
    // the not-a-member banner exists for.
    listDeckWorks.mockRejectedValue(new Error('Failed to fetch'))

    renderScreen()

    expect(await screen.findByText('Không tải được lớp sơn của sàn')).toBeInTheDocument()
  })

  it('prints no figure and blames no admin when the stages cannot be read (I2)', async () => {
    listDeckWorks.mockRejectedValue(new Error('Failed to fetch'))

    renderScreen()
    await screen.findByText('Không tải được lớp sơn của sàn')

    const progress = await screen.findByTestId('gs-deck-progress')
    await waitFor(() => expect(within(progress).queryByText('Đang tải tiến độ sàn')).toBeNull())
    expect(progress.textContent).not.toMatch(/0,00%/)
    const today = screen.getByTestId('gs-deck-today')
    expect(within(today).getByText('Không tải được công đoạn.')).toBeInTheDocument()
    expect(today.textContent).not.toMatch(/Quản trị viên/)
  })

  it('says a deck in no work is in no work, not that it has no coats (I2)', async () => {
    listDeckWorks.mockResolvedValue([])

    renderScreen()
    await screen.findByText('Sàn này chưa được gán công việc nào', { selector: '.ant-alert-message' })

    const today = await screen.findByTestId('gs-deck-today')
    await waitFor(() =>
      expect(within(today).getByText('Sàn này chưa được gán công việc nào.')).toBeInTheDocument())
    expect(today.textContent).not.toMatch(/Quản trị viên/)
  })

  it('drops a slow answer for the deck the foreman has already left', async () => {
    // Task 9 moved this fetch out of the effect and into a shared callback, so
    // the effect's own `cancelled` closure is gone and the guard is now a ref on
    // the wanted deck id. Same defect either way: the Cellar Deck's cells land
    // on the Main Deck's drawing, colouring bays that are not there and being
    // divided by the wrong deck's 500 m².
    let resolveD1: (cells: typeof D1_CELLS) => void = () => {}
    listDeckCells.mockImplementation((deckId: string) =>
      deckId === 'd1'
        ? new Promise((res) => { resolveD1 = res })
        : Promise.resolve(D2_CELLS))

    renderScreen()
    await pickDeck('Main Deck')
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))

    resolveD1(D1_CELLS)

    // d2 has one cell, R1C1 at Tháo giáo. R2C1 exists only on d1.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#722ed1'))
    expect(screen.queryByRole('button', { name: 'ô R2C1' })).toBeNull()
  })

  it('offers none of the previous deck\'s bays, nor its drawing, while the next deck loads (I1)', async () => {
    // A tap in that window opened the Cellar Deck's bay under the Main Deck's
    // title, and its write went out as (old bay, new deck).
    listDeckCells.mockImplementation((deckId: string) =>
      deckId === 'd1' ? Promise.resolve(D1_CELLS) : new Promise(() => {}))
    let resolveDrawing2: (url: string) => void = () => {}
    getDrawingUrl.mockImplementation((path: string) =>
      path === 'p1/d1.png'
        ? Promise.resolve(`https://signed/${path}`)
        : new Promise((res) => { resolveDrawing2 = res }))

    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R2C1' })).toBeInTheDocument()
    await pickDeck('Main Deck')
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))
    await waitFor(() => expect(listDeckWorks).toHaveBeenCalledWith('d2'))

    // The old drawing is gone with the old deck, not left under the new title.
    await waitFor(() => expect(screen.queryByTestId('canvas')).toBeNull())
    resolveDrawing2('https://signed/p1/d2.png')
    await waitFor(() =>
      expect(screen.getByTestId('canvas')).toHaveAttribute('data-image', 'https://signed/p1/d2.png'))
    expect(screen.queryByRole('button', { name: 'ô R2C1' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'ô R1C1' })).toBeNull()
  })

  it('shows the skeleton, never 0,00%, on a deck opened again before its re-read lands (R1)', async () => {
    // A -> B -> A: A's first read named A, the reset emptied its bays, and the
    // stale "read" made the empty deck print as 0,00% until the re-read landed.
    let d1Reads = 0
    listDeckCells.mockImplementation((deckId: string) => {
      if (deckId === 'd1' && d1Reads++ === 0) return Promise.resolve(D1_CELLS)
      return new Promise(() => {})
    })
    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R2C1' })).toBeInTheDocument()
    await pickDeck('Main Deck')
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))
    await pickDeck('Cellar Deck')
    await waitFor(() => expect(d1Reads).toBe(2))
    const progress = screen.getByTestId('gs-deck-progress')
    expect(within(progress).getByRole('status', { name: 'Đang tải tiến độ sàn' })).toBeInTheDocument()
    expect(progress.textContent).not.toMatch(/0,00%/)
  })

  it('opens no bay before the deck\'s own read has landed (I1)', async () => {
    // A bay can reach the drawing ahead of the read, over realtime. Its states
    // are not read yet, so a tap would record over a stage it cannot show.
    let resolveD2: (cells: typeof D2_CELLS) => void = () => {}
    listDeckCells.mockImplementation((deckId: string) =>
      deckId === 'd1'
        ? Promise.resolve(D1_CELLS)
        : new Promise((res) => { resolveD2 = res }))

    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R2C1' })).toBeInTheDocument()
    await pickDeck('Main Deck')
    await waitFor(() => expect(subscribedDecks).toEqual(['d1', 'd2']))
    await waitFor(() =>
      expect(screen.getByTestId('canvas')).toHaveAttribute('data-image', 'https://signed/p1/d2.png'))
    act(() => liveHandlers?.onCellChange(D2_CELLS[0]))

    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C1' }))
    expect(screen.queryByText('Ô R1C1 · Sơn')).toBeNull()

    await act(async () => { resolveD2(D2_CELLS) })
    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C1' }))
    expect(await screen.findByText('Ô R1C1 · Sơn')).toBeInTheDocument()
    expect(setCellState).not.toHaveBeenCalled()
  })

  it('colours each cell with its current stage colour', async () => {
    renderScreen()

    const cell1 = await screen.findByRole('button', { name: 'ô R1C1' })
    expect(cell1).toHaveAttribute('data-color', '#fadb14')
    expect(screen.getByRole('button', { name: 'ô R1C2' })).toHaveAttribute('data-color', '#bfbfbf')
    // A cell that has not started must carry NO colour -- an unfilled cell is
    // how a foreman sees what is left to do.
    expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', '')
  })

  it('gives the foreman pan and zoom', async () => {
    renderScreen()
    // Spec §8.1 requires it, and the drawing is larger than the tablet.
    await waitFor(() =>
      expect(screen.getByTestId('canvas')).toHaveAttribute('data-panzoom', 'true'))
  })

  it('reports the deck\'s progress from the deck\'s own declared area', async () => {
    renderScreen()
    // A_1 = 300 + 200 = 500, A_2 = 200, rest 0; p = 0.5, 0.2, 0, 0, 0.
    // prog = 0.25*0.5 + 0.15*0.2 = 0.155. Divided by the deck's 1000 m², NOT by
    // the 600 m² its cells cover -- that is the whole of spec §3.2's
    // denominator rule, and the number the customer is billed against.
    expect(await screen.findByText('15,50%')).toBeInTheDocument()
  })

  it('shows the deck\'s declared area beside the figure it is the denominator of', async () => {
    // It used to live in a sticky strip along the bottom, away from the
    // percentage it explains. The two belong in one card: the area is what the
    // percentage is OF, and reading one without the other says nothing.
    renderScreen()
    // Waits on the CONTENT, not the card. The card renders immediately, at
    // 0,00% of 0,00 m², and only fills in once the cells and stages land --
    // so awaiting the container and asserting on its text is a race that
    // passes or fails on how busy the machine is.
    const card = await screen.findByTestId('gs-deck-progress')
    await waitFor(() => expect(card).toHaveTextContent('15,50%'))
    expect(card).toHaveTextContent('1.000,00')
  })

  it('stacks the drawing and the numbers on anything narrower than a laptop', async () => {
    // jsdom reports no width, so antd's breakpoints all read false -- which is
    // the narrow case, and the one that matters: squeezing a rail beside the
    // drawing on a tablet costs the drawing exactly the pixels the foreman taps
    // through a glove.
    renderScreen()
    await screen.findByTestId('canvas')
    const body = screen.getByTestId('canvas').closest('.ant-layout-content') as HTMLElement
    expect(body).toHaveStyle({ gridTemplateColumns: 'minmax(0,1fr)' })
  })

  it('scores each deck option against its own deck\'s coats, not the open deck\'s', async () => {
    // Every deck declares its own stage list with its own ids (spec §3.1).
    // Reading deck 2's bays against deck 1's stages counts every bay as not
    // started, and a deck well along reads 0,00% on the control the foreman
    // picks a deck by -- which is worse than no figure, because he believes it.
    const bay = (id: string, areaM2: number, stageId: string) => ({
      id, code: id, x: 0, y: 0, w: 1, h: 1, areaM2, stageId, note: '',
    })
    listProjectIndex.mockResolvedValue({
      d1: [{
        work: WORK,
        decks: [{
          deck: { id: 'd1', code: 'CD', name: 'Cellar Deck', totalAreaM2: 1000, cells: [bay('a', 1000, 'own-1')] },
          stages: [{ id: 'own-1', seq: 1, name: 'Coat 1', color: '#111111', weight: 1 }],
          weight: 1,
        }],
      }],
      d2: [{
        work: WORK,
        decks: [{
          deck: { id: 'd2', code: 'MD', name: 'Main Deck', totalAreaM2: 500, cells: [bay('b', 500, 'other-1')] },
          stages: [{ id: 'other-1', seq: 1, name: 'Lót', color: '#222222', weight: 1 }],
          weight: 1,
        }],
      }],
    })
    renderScreen()

    // d1 is Cellar Deck: 1000 m² declared, 1000 m² of bays at its OWN Coat 1.
    // d2 is Main Deck: 500 m² declared, 500 m² of bays at ITS own Coat 1, whose
    // id shares nothing with d1's. Against one shared stage list one of the two
    // reads 0,00%; against their own, both read 100,00%.
    expect(await screen.findByText('Cellar Deck · 100,00%', { selector: '.ant-select-selection-item' }))
      .toBeInTheDocument()
    expect(await deckOptionTitles()).toEqual(['Cellar Deck · 100,00%', 'Main Deck · 100,00%'])
  })

  it('names each deck alone, the picker spinning, while the figures are on the way', async () => {
    // A wrong figure on the control you are choosing by is worse than none --
    // and so is the missing mark "-" that reads as "this deck has no figure" when it
    // simply has not arrived yet.
    listProjectIndex.mockReturnValue(new Promise(() => {}))
    renderScreen()
    expect(await deckOptionTitles()).toEqual(['Cellar Deck', 'Main Deck'])
    expect((await deckPicker()).closest('.ant-select')?.querySelector('.anticon-loading')).not.toBeNull()
  })

  it('shows the missing mark "-" on a deck whose figure could not be read', async () => {
    listProjectIndex.mockRejectedValue(new Error('Failed to fetch'))
    renderScreen()
    await waitFor(async () =>
      expect(await deckOptionTitles()).toEqual(['Cellar Deck · -', 'Main Deck · -']))
    expect((await deckPicker()).closest('.ant-select')?.querySelector('.anticon-loading')).toBeNull()
  })

  it('draws the stats cards as skeletons while the restored deck loads, never 0,00%', async () => {
    // The last deck opened, restored on a site tether: its cells, states,
    // works and events arrive seconds after the page. Meanwhile the cards used
    // to read "Tiến độ sàn 0,00%" and 0,0 Mhr -- figures, not a load.
    sessionStorage.setItem('pp:lastDeck:p1', 'd2')
    let landCells = () => {}
    listDeckCells.mockReturnValue(new Promise((res) => { landCells = () => res(D2_CELLS) }))
    let landWorks = () => {}
    listDeckWorks.mockReturnValue(new Promise((res) => {
      landWorks = () => res([{ work: WORK, weight: 1, stages: STAGES }])
    }))
    let landEvents = () => {}
    listDeckEvents.mockReturnValue(new Promise((res) => { landEvents = () => res([]) }))
    renderScreen()
    await deckPicker()
    const progress = screen.getByTestId('gs-deck-progress')
    const today = screen.getByTestId('gs-deck-today')
    expect(within(progress).getByRole('status', { name: 'Đang tải tiến độ sàn' })).toBeInTheDocument()
    expect(progress).not.toHaveTextContent('%')
    expect(within(today).getByRole('status', { name: 'Đang tải thông tin hôm nay' })).toBeInTheDocument()
    expect(today).not.toHaveTextContent('0,00')

    // The works alone are not the deck: its bays are still on the way.
    await act(async () => { landWorks() })
    expect(within(progress).getByRole('status', { name: 'Đang tải tiến độ sàn' })).toBeInTheDocument()

    await act(async () => { landCells() })
    await waitFor(() => expect(progress).toHaveTextContent('100,00%'))
    expect(within(progress).queryByRole('status')).toBeNull()
    // The day's figures are their own read, and still loading.
    expect(within(today).getByRole('status', { name: 'Đang tải thông tin hôm nay' })).toBeInTheDocument()

    await act(async () => { landEvents() })
    await waitFor(() => expect(within(today).queryByRole('status')).toBeNull())
    expect(within(today).getByText('Mhr thực hiện hôm nay')).toBeInTheDocument()
  })

  it('reads the missing mark "-", not 0,00%, when the deck could not be read at all', async () => {
    listDeckCells.mockRejectedValue(new Error('Failed to fetch'))
    renderScreen()
    const progress = await screen.findByTestId('gs-deck-progress')
    await waitFor(() => expect(within(progress).queryByRole('status')).toBeNull())
    expect(within(progress).getByText('-')).toBeInTheDocument()
    expect(progress).not.toHaveTextContent('%')
  })

  it('reads the missing mark "-" for the day\'s figures when its updates could not be read', async () => {
    listDeckEvents.mockRejectedValue(new Error('Failed to fetch'))
    renderScreen()
    const today = await screen.findByTestId('gs-deck-today')
    await waitFor(() => expect(within(today).queryByRole('status')).toBeNull())
    expect(within(today).getByText('Mhr thực hiện hôm nay')).toBeInTheDocument()
    expect(today).not.toHaveTextContent('0,00')
    expect(within(today).getAllByText('-').length).toBeGreaterThan(0)
  })

  it('offers logout and nothing else about the account', async () => {
    renderScreen()

    await userEvent.click(await screen.findByRole('button', { name: /^Nguyễn Văn A \(gs1\)/ }))
    // Spec §8.1: "No account UI. Logout only." GS accounts have no
    // self-service by design (spec §2), so any other entry would be a dead
    // end: the account menu (GS-06) says who is signed in and offers logout.
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Đăng xuất'])
    expect(screen.queryByRole('button', { name: /đổi mật khẩu/i })).toBeNull()

    await userEvent.click(within(menu).getByRole('menuitem', { name: /Đăng xuất/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đăng xuất' }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })

  it('explains a failed project load instead of rendering an empty screen', async () => {
    loadGsProject.mockRejectedValue(new Error('permission denied'))
    renderScreen()
    expect(await screen.findByText('Không tải được dữ liệu dự án')).toBeInTheDocument()
    // Outside a table cell a control is the default size (CTL-01 via GS-10).
    expect(screen.getByRole('button', { name: 'Thử lại' })).not.toHaveClass('ant-btn-sm')
  })

  it('explains a failed drawing load but still shows the numbers', async () => {
    // The signed URL is a separate round trip against Storage and fails
    // separately -- a tether drop mid-load, or an expired signature. The
    // percentages come from the database and are still correct, so losing the
    // picture must not blank the screen.
    getDrawingUrl.mockRejectedValue(new Error('object not found'))
    renderScreen()
    expect(await screen.findByText('Không tải được bản vẽ')).toBeInTheDocument()
    expect(screen.getByText('15,50%')).toBeInTheDocument()
  })

  it('tells a foreman when a deck has no drawing yet', async () => {
    loadGsProject.mockResolvedValue({
      decks: [{ ...DECKS[0], imagePath: null, imageW: null, imageH: null }],
      isMember: true,
    })
    renderScreen()
    expect(await screen.findByText('Sàn này chưa có bản vẽ')).toBeInTheDocument()
    // Who has to act, without the obvious consequence after it (CPY-01).
    expect(screen.getByText('Quản trị viên cần tải bản vẽ lên trước khi ghi tiến độ.')).toBeInTheDocument()
    expect(getDrawingUrl).not.toHaveBeenCalled()
  })

  it('tells a foreman who can put the deck in a work, without explaining the model (CPY-01)', async () => {
    listDeckWorks.mockResolvedValue([])
    renderScreen()
    expect(await screen.findByText('Sàn này chưa được gán công việc nào')).toBeInTheDocument()
    expect(screen.getByText('Nhờ quản trị viên gán sàn vào một công việc ở mục Công việc; tới lúc đó bản vẽ chỉ để xem.')).toBeInTheDocument()
  })

  it('refuses a project the foreman is not in, instead of showing it empty', async () => {
    // `/gs/:projectId` gates on role alone, so a GS can reach a project they are
    // not assigned to -- a mistyped id, or a link to another platform. RLS then
    // answers every query with zero rows and NO error, so the screen used to
    // render "Sàn này chưa có bản vẽ" over "Tổng diện tích sàn: 0,00 m²":
    // byte-for-byte what a project awaiting its drawings looks like. The foreman
    // would wait for an upload that was never coming. This codebase's rule,
    // adopted after a Phase 1 defect of the same class, is that a refusal must
    // never render as missing data.
    loadGsProject.mockResolvedValue({ decks: [], isMember: false })
    renderScreen()

    expect(await screen.findByText('Không xem được dự án này')).toBeInTheDocument()
    expect(
      screen.getByText(/Liên hệ quản trị viên để được thêm vào dự án/),
    ).toBeInTheDocument()
    expect(screen.queryByText('Sàn này chưa có bản vẽ')).toBeNull()
    // And none of the plausible-empty-deck furniture: no 0,00 m² total, no pie.
    expect(screen.queryByTestId('gs-chart-region')).toBeNull()
  })

  it('still shows the empty-drawing state to a member whose project has no decks', async () => {
    // The negative control, and the reason this needed a membership read rather
    // than "zero decks means refused": a member of a project the admin has not
    // finished setting up must not be sent to ask for access they already have.
    loadGsProject.mockResolvedValue({ decks: [], isMember: true })
    renderScreen()

    expect(await screen.findByText('Sàn này chưa có bản vẽ')).toBeInTheDocument()
    expect(screen.queryByText('Không xem được dự án này')).toBeNull()
  })
})

describe('GsScreen: the deck picker (GS-03)', () => {
  it('is the first row of the page, above the drawing, and the deck tabs are gone', async () => {
    renderScreen()
    const box = await deckPicker()
    const canvas = await screen.findByTestId('canvas')
    const content = canvas.closest('.ant-layout-content') as HTMLElement
    expect(content.firstElementChild).toContainElement(box)
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('shows the open deck with its figure', async () => {
    renderScreen()
    await deckPicker()
    expect(await screen.findByText('Cellar Deck · 0,00%', { selector: '.ant-select-selection-item' }))
      .toBeInTheDocument()
  })

  it('finds a deck by its name, folded the way a foreman types it', async () => {
    renderScreen()
    await userEvent.type(await deckPicker(), 'main')
    const box = await deckPicker()
    const dropdown = document.getElementById(box.getAttribute('aria-controls') as string)
      ?.closest('.ant-select-dropdown') as HTMLElement
    await waitFor(() => expect([...dropdown.querySelectorAll('.ant-select-item-option')]
      .map((o) => o.getAttribute('title'))).toEqual(['Main Deck · 0,00%']))
  })

  it('does not match the figure: search is on the name only', async () => {
    renderScreen()
    await userEvent.type(await deckPicker(), '0,00')
    expect(await screen.findByText('Không có kết quả')).toBeInTheDocument()
  })

  it('opens the chosen deck: its cells, its drawing and its own subscription', async () => {
    renderScreen()
    await waitFor(() => expect(subscribedDecks).toEqual(['d1']))
    await pickDeck('Main Deck')
    await waitFor(() =>
      expect(screen.getByTestId('canvas')).toHaveAttribute('data-image', 'https://signed/p1/d2.png'))
    expect(listDeckCells).toHaveBeenCalledWith('d2')
    expect(listDeckWorks).toHaveBeenCalledWith('d2')
    expect(listDeckZones).toHaveBeenCalledWith('d2')
    await waitFor(() => expect(subscribedDecks).toEqual(['d1', 'd2']))
    expect(unsubscribe).toHaveBeenCalledWith('d1')
    expect(await screen.findByText('Main Deck · 0,00%', { selector: '.ant-select-selection-item' }))
      .toBeInTheDocument()
  })

  // Linh (RV7-8): an icon alone was hard to read for a control used this
  // often, so the button says Kế hoạch on every width.
  it.each([['a tablet', 1280], ['a phone', 390]])('labels the plan button Kế hoạch on %s, pressed or not (RV7-8)', async (_, width) => {
    const restore = setViewport(width)
    try {
      renderScreen()
      await screen.findByTestId('canvas')
      const plan = screen.getByRole('button', { name: 'Hiện kế hoạch' })
      expect(plan).not.toHaveClass('ant-btn-icon-only')
      expect(plan).toHaveTextContent(/^Kế hoạch$/)
      expect(plan).toHaveAttribute('aria-pressed', 'false')
      await userEvent.click(plan)
      expect(screen.getByRole('button', { name: 'Hiện kế hoạch' })).toHaveAttribute('aria-pressed', 'true')
    } finally {
      restore()
    }
  })

  it('puts the plan back on the first coat of the deck it opens', async () => {
    renderScreen()
    await screen.findByTestId('canvas')
    await userEvent.click(screen.getByRole('button', { name: 'Hiện kế hoạch' }))
    await chooseIn('Công đoạn kế hoạch', 'Coat 4')
    expect(screen.getByText('Coat 4', { selector: '.ant-select-selection-item' })).toBeInTheDocument()

    await pickDeck('Main Deck')
    await waitFor(() =>
      expect(screen.getByTestId('canvas')).toHaveAttribute('data-image', 'https://signed/p1/d2.png'))
    expect(await screen.findByText('Blast + Coat 1', { selector: '.ant-select-selection-item' }))
      .toBeInTheDocument()
  })
})

describe('GsScreen: the deck last opened in the project (GS-02)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const openDeckImage = () => screen.getByTestId('canvas').getAttribute('data-image')

  it('opens the first deck in a fresh session, as a deep link always has', async () => {
    renderScreen()
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d1.png'))
  })

  it('remembers the deck chosen, for this project', async () => {
    renderScreen()
    await pickDeck('Main Deck')
    expect(sessionStorage.getItem('pp:lastDeck:p1')).toBe('d2')
  })

  it('reopens the remembered deck', async () => {
    sessionStorage.setItem('pp:lastDeck:p1', 'd2')
    renderScreen()
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d2.png'))
    expect(screen.getByText('Main Deck · 0,00%', { selector: '.ant-select-selection-item' })).toBeInTheDocument()
    expect(listDeckCells).not.toHaveBeenCalledWith('d1')
  })

  it('ignores another project\'s deck', async () => {
    sessionStorage.setItem('pp:lastDeck:p9', 'd2')
    renderScreen()
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d1.png'))
  })

  it('falls back to the first deck when the remembered one is not offered any more', async () => {
    sessionStorage.setItem('pp:lastDeck:p1', 'gone')
    renderScreen()
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d1.png'))
  })

  it('carries on with the first deck when the browser refuses storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    renderScreen()
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d1.png'))
    await pickDeck('Main Deck')
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d2.png'))
  })

  it('is what the Sàn tab brings the foreman back to', async () => {
    // The real round trip: another field page under the same header, then Sàn.
    // GsScreen unmounts on the way out, so only the session remembers the deck.
    function OtherPage() {
      return (
        <>
          <FieldHeader projectId="p1" />
          <div data-testid="other-page">{useLocation().pathname}</div>
        </>
      )
    }
    render(
      <AntApp>
        <MemoryRouter initialEntries={['/gs/p1']}>
          <Routes>
            <Route path="/gs/:projectId" element={<GsScreen />} />
            <Route path="/gs/:projectId/kpi" element={<OtherPage />} />
          </Routes>
        </MemoryRouter>
      </AntApp>,
    )
    await pickDeck('Main Deck')
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d2.png'))

    await userEvent.click(screen.getByRole('link', { name: 'KPI' }))
    expect(await screen.findByTestId('other-page')).toHaveTextContent('/gs/p1/kpi')
    expect(screen.queryByTestId('canvas')).toBeNull()

    await userEvent.click(screen.getByRole('link', { name: 'Sàn' }))
    await waitFor(() => expect(openDeckImage()).toBe('https://signed/p1/d2.png'))
  })
})

describe('GsScreen: the header in every state (M-4)', () => {
  const nav = () => screen.getByRole('navigation', { name: 'Điều hướng' })

  it('keeps the header, tabs, the account and the Dự án switch while the project loads', async () => {
    loadGsProject.mockReturnValue(new Promise(() => {}))
    renderScreen()
    expect(await screen.findByRole('navigation', { name: 'Điều hướng' })).toBeInTheDocument()
    expect(within(nav()).getByRole('link', { name: 'KPI' })).toHaveAttribute('href', '/gs/p1/kpi')
    expect(screen.getByRole('button', { name: /^Nguyễn Văn A \(gs1\)/ })).toBeInTheDocument()
    expect(document.querySelector('.ant-spin-spinning')).not.toBeNull()
    expect(await projectSwitch()).toBeInTheDocument()
    expect(await screen.findByText('BlockB1_CPPTS', { selector: '.ant-select-selection-item' })).toBeInTheDocument()
    expect(loadGsProjectIdentity).not.toHaveBeenCalled()
  })

  it('keeps it over a failed project load, with a way to another project', async () => {
    loadGsProject.mockRejectedValue(new Error('permission denied'))
    renderScreen()
    expect(await screen.findByText('Không tải được dữ liệu dự án')).toBeInTheDocument()
    // Longhands only, the same inset as the loaded page's bar: a padding
    // shorthand beside paddingBottom loses the 0 when the breakpoint re-renders (M-1).
    const wrap = screen.getByRole('search', { name: 'Bộ lọc' }).parentElement as HTMLElement
    expect(wrap.style.padding).toBe('')
    expect(wrap.style.paddingTop).toBe('12px')
    expect(wrap.style.paddingInline).toBe('12px')
    expect(wrap.style.paddingBottom).toBe('')
    expect(nav()).toBeInTheDocument()
    expect(await projectSwitch()).toBeInTheDocument()
    await chooseLogout()
    expect(await screen.findByRole('button', { name: 'Vẫn đăng xuất' })).toBeInTheDocument()
  })

  it('gives "Không xem được dự án này" a way out: the header, its logout and the Dự án switch', async () => {
    loadGsProject.mockResolvedValue({ decks: [], isMember: false, name: null })
    renderScreen()
    expect(await screen.findByText('Không xem được dự án này')).toBeInTheDocument()
    expect(nav()).toBeInTheDocument()
    await userEvent.click(await projectSwitch())
    await userEvent.click(await screen.findByTitle('Đại Hùng'))
    expect(navigate).toHaveBeenCalledWith('/gs/p2')
    await chooseLogout()
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đăng xuất' }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })

  it('never names the previous project over the next one\'s failed load (M-4b)', async () => {
    render(
      <AntApp>
        <MemoryRouter initialEntries={['/gs/p1']}>
          <Link to="/gs/p2">sang dự án khác</Link>
          <Routes>
            <Route path="/gs/:projectId" element={<GsScreen />} />
          </Routes>
        </MemoryRouter>
      </AntApp>,
    )
    const shown = () => document.querySelector('.ant-select-selection-item[title]')?.getAttribute('title')
    await screen.findByTestId('canvas')
    // On a phone the loaded page keeps the switch in its Bộ lọc sheet (FLT-04).
    const sheet = await openFilterSheet()
    await waitFor(() => expect(within(sheet).getByText('BlockB1_CPPTS')).toBeInTheDocument())
    await dismissFilterSheet()
    loadGsProject.mockRejectedValue(new Error('Failed to fetch'))

    await userEvent.click(screen.getByRole('link', { name: 'sang dự án khác' }))

    expect(await screen.findByText('Không tải được dữ liệu dự án')).toBeInTheDocument()
    // The switch shows the route's project, p2, never the one before it.
    await waitFor(() => expect(shown()).toBe('Đại Hùng'))
    expect(screen.queryByText('BlockB1_CPPTS')).toBeNull()
    expect(within(nav()).getByRole('link', { name: 'Sàn' })).toHaveAttribute('href', '/gs/p2')
  })

  it('keeps the same header on screen while a viewer\'s next project loads', async () => {
    authRole.value = 'viewer'
    render(
      <AntApp>
        <MemoryRouter initialEntries={['/gs/p1']}>
          {/* A real route change, as the Dự án switch makes one. */}
          <Link to="/gs/p2">sang Đại Hùng</Link>
          <Routes>
            <Route path="/gs/:projectId" element={<GsScreen />} />
          </Routes>
        </MemoryRouter>
      </AntApp>,
    )
    await screen.findByTestId('canvas')
    const before = nav()
    loadGsProject.mockReturnValue(new Promise(() => {}))

    await userEvent.click(screen.getByRole('link', { name: 'sang Đại Hùng' }))

    await waitFor(() => expect(loadGsProject).toHaveBeenCalledWith('p2'))
    expect(document.querySelector('.ant-spin-spinning')).not.toBeNull()
    expect(screen.queryByTestId('canvas')).toBeNull()
    // The same element, not a new header drawn after a blank: it never unmounted.
    expect(nav()).toBe(before)
    expect(within(nav()).getByRole('link', { name: 'Sàn' })).toHaveAttribute('href', '/gs/p2')
  })
})

describe('GsScreen: recording a stage', () => {
  /** A promise whose settlement the test controls, so the window between the
   *  optimistic update and the server's answer can be inspected. */
  function deferred() {
    let resolve: () => void = () => {}
    let reject: (e: Error) => void = () => {}
    const promise = new Promise<void>((res, rej) => {
      resolve = () => res()
      reject = rej
    })
    return { promise, resolve, reject }
  }

  const tapCellAndChoose = async (cellCode: string, stageLabel: string) => {
    await userEvent.click(await screen.findByRole('button', { name: `ô ${cellCode}` }))
    await chooseIn('Công đoạn', stageLabel)
    await fillRequired()
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))
  }

  it('draws the field header with Sàn as the current page (GS-01)', async () => {
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C2' })
    const nav = screen.getByRole('navigation', { name: 'Điều hướng' })
    expect(within(nav).getByRole('link', { name: 'Sàn' })).toHaveAttribute('aria-current', 'page')
    // The field header is the screen's only header: nothing else draws a bar.
    expect(document.querySelectorAll('header')).toHaveLength(1)
  })

  it('links the productivity dashboard of this project from the header (Feedback Rv2, item 12)', async () => {
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C2' })
    const nav = screen.getByRole('navigation', { name: 'Điều hướng' })
    expect(within(nav).getByRole('link', { name: 'Năng suất' })).toHaveAttribute('href', '/gs/p1/dashboard')
  })

  it('gives a viewer a project switch in the bar that opens the chosen project (RV6-24, GS-07)', async () => {
    // 0034: the viewer reads every project, so the switch names the one on
    // screen and offers the rest. Changing it is a navigation, not a filter --
    // the whole screen is one project's.
    authRole.value = 'viewer'
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C2' })

    const box = await projectSwitch()
    expect(screen.getByText('BlockB1_CPPTS', { selector: '.ant-select-selection-item' })).toBeInTheDocument()
    await userEvent.click(box)
    await userEvent.click(await screen.findByTitle('Đại Hùng'))
    // At once, from the phone's sheet too (RV7-3).
    expect(navigate).toHaveBeenCalledWith('/gs/p2')
  })

  it('gives a foreman the same Dự án switch, over his memberships, and no project in the header (GS-06, GS-07)', async () => {
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C2' })
    const box = await projectSwitch()
    // First of the bar's controls, in the phone's sheet as in the bar (GS-07, FLT-04).
    expect(within(screen.getByRole('dialog', { name: 'Bộ lọc' })).getAllByRole('combobox')[0]).toBe(box)
    expect(await screen.findByText('BlockB1_CPPTS', { selector: '.ant-select-selection-item' })).toBeInTheDocument()
    expect(within(document.querySelector('header') as HTMLElement).queryByText('BlockB1_CPPTS')).toBeNull()
    // RLS answers the one list read with his memberships; no read of the name of its own (M-1).
    expect(listProjectNames).toHaveBeenCalledTimes(1)
    expect(loadGsProjectIdentity).not.toHaveBeenCalled()
  })

  it('links the KPI chart of this project from the header (Feedback Rv5, item 9)', async () => {
    // Beside Năng suất and reached the same way. Read-only for the field: the
    // plan dates are the admin's (RV5-28).
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C2' })
    const nav = screen.getByRole('navigation', { name: 'Điều hướng' })
    expect(within(nav).getByRole('link', { name: 'KPI' })).toHaveAttribute('href', '/gs/p1/kpi')
  })

  it('opens the modal for the tapped cell', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C2' }))

    expect(await screen.findByText('Ô R1C2 · Sơn')).toBeInTheDocument()
    // Its own area and its own current stage, not the first cell's. Scoped to
    // the modal's info rows: Task 7's pie legend also shows "200,00 m²" for the
    // Coat 2 slice, which happens to hold exactly this one cell -- an unscoped
    // query would find both.
    expect(
      within(screen.getByTestId('cell-stage-info')).getByText('200,00 m²'),
    ).toBeInTheDocument()
  })

  it('offers the shared roster in the bay dialog (Feedback Rv4)', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'ô R2C1' }))
    await waitFor(() => expect(listEmployees).toHaveBeenCalled())
    // No coat picked first: R2C1 has not started, and an untouched bay is not a
    // removal (Feedback Rv5, RV5-34), so the roster is on screen the moment the
    // dialog opens -- which is what this test was written to check.
    await chooseIn('Nhóm trưởng', 'Lê Văn A')
    expect(within(screen.getByTestId('cell-effort')).getByTitle('Lê Văn A')).toBeInTheDocument()
  })

  it('sends the crew and the hours with the stage, and remembers the crew for the next bay', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'ô R2C1' }))
    await chooseIn('Công đoạn', 'Coat 3')
    await chooseIn('Nhóm trưởng', 'Lê Văn A')
    await chooseIn('Thợ chính', 'Nguyễn Văn B')
    await userEvent.type(screen.getByLabelText(/Số giờ công \(Mhr\)/), '2.5')
    await userEvent.type(screen.getByLabelText(/Giờ hao phí \(Mhr\)/), '0')
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))

    expect(setCellState).toHaveBeenCalledWith('c3', 'w1', 'd1', 's3', '', {
      leadName: 'Lê Văn A', painterName: 'Nguyễn Văn B',
      workHours: 2.5, wasteHours: 0, wasteReason: '', wasteOrder: '',
    })

    await userEvent.click(screen.getByRole('button', { name: 'ô R1C2' }))
    expect(await screen.findByText('Ô R1C2 · Sơn')).toBeInTheDocument()
    const block = within(screen.getByTestId('cell-effort'))
    expect(block.getByTitle('Lê Văn A')).toBeInTheDocument()
    expect(screen.getByLabelText(/Số giờ công \(Mhr\)/)).toHaveValue('')
  })

  it('writes the bay\'s stage for the work on screen, and nothing else', async () => {
    renderScreen()
    await tapCellAndChoose('R2C1', 'Coat 3')

    expect(setCellState).toHaveBeenCalledWith('c3', 'w1', 'd1', 's3', '', FILLED)
  })

  it('moves the reported progress before the write comes back', async () => {
    const pending = deferred()
    setCellState.mockReturnValue(pending.promise)

    renderScreen()
    expect(await screen.findByText('15,50%')).toBeInTheDocument()

    await tapCellAndChoose('R2C1', 'Tháo giáo')

    // R2C1 is 100 m² of a 1000 m² deck, moving from not started to the last
    // stage: every A_i gains 100, so prog goes to
    // p = 0.6, 0.3, 0.1, 0.1, 0.1, so
    // 0.25*0.6 + 0.15*0.3 + 0.35*0.1 + 0.15*0.1 + 0.10*0.1
    //   = 0.15 + 0.045 + 0.035 + 0.015 + 0.01 = 0.255.
    // Asserted while `pending` is STILL UNRESOLVED -- that is the whole test.
    // An implementation that awaits the write before setState shows 15,50%
    // here and 25,50% only later, and no assertion on the final state can
    // tell the two apart.
    expect(await screen.findByText('25,50%')).toBeInTheDocument()

    pending.resolve()
    await waitFor(() => expect(screen.getByText('25,50%')).toBeInTheDocument())
  })

  it('keeps the deck on screen when a re-read fails', async () => {
    // A re-read failing on a site tether is the common case, not the edge one.
    // Clearing the cells there would take the drawing, the pie and both table
    // rows away from a foreman whose data is still perfectly valid -- and the
    // load effect, not this path, owns the genuine empty state.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderScreen()
      expect(await screen.findByText('15,50%')).toBeInTheDocument()

      listDeckCells.mockRejectedValueOnce(new Error('network'))
      act(() => { liveHandlers?.onStatus('subscribed') })
      await act(async () => {
        vi.advanceTimersByTime(6_000)
      })

      expect(screen.getByText('15,50%')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'ô R1C1' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not let the post-subscribe re-read undo a write still in flight', async () => {
    // The PATCH and the re-read race, and the re-read can answer first. When it
    // does, the server still reports the PRE-write row, so a whole-array
    // replace puts the old value back on screen -- and no error fires, because
    // the write did not fail. The foreman watches their own tap get undone with
    // nothing explaining it. This is the guard on the fix for that.
    const pending = deferred()
    setCellState.mockReturnValue(pending.promise)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderScreen()
      expect(await screen.findByText('15,50%')).toBeInTheDocument()

      await tapCellAndChoose('R2C1', 'Tháo giáo')
      expect(await screen.findByText('25,50%')).toBeInTheDocument()

      // The re-read answers with the deck as the server still has it: R2C1 not
      // started. Exactly what the grace re-read fetches mid-write.
      act(() => { liveHandlers?.onStatus('subscribed') })
      await act(async () => {
        vi.advanceTimersByTime(6_000)
      })

      // Still the optimistic value. A plain setCells(next) here shows 15,50%.
      expect(screen.getByText('25,50%')).toBeInTheDocument()

      pending.resolve()
      await waitFor(() => expect(screen.getByText('25,50%')).toBeInTheDocument())
    } finally {
      vi.useRealTimers()
    }
  })

  it('rolls the cell back and says so when the write fails', async () => {
    const pending = deferred()
    setCellState.mockReturnValue(pending.promise)

    renderScreen()
    await tapCellAndChoose('R2C1', 'Tháo giáo')
    expect(await screen.findByText('25,50%')).toBeInTheDocument()

    // Injected AT THE WRITE, and nowhere else: an error thrown from the mocked
    // listDeckCells or from the canvas would exercise a different path and
    // prove nothing about this one.
    pending.reject(new Error('Failed to fetch'))

    expect(await screen.findByText('15,50%')).toBeInTheDocument()
    expect(
      await screen.findByText('Không lưu được tiến độ. Kiểm tra kết nối rồi thử lại.'),
    ).toBeInTheDocument()
    // And the cell's colour goes back with it -- the canvas is what the foreman
    // is actually looking at.
    expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', '')
  })

  it('leaves the other cells alone when it rolls back', async () => {
    const pending = deferred()
    setCellState.mockReturnValue(pending.promise)

    renderScreen()
    await tapCellAndChoose('R2C1', 'Tháo giáo')
    pending.reject(new Error('Failed to fetch'))

    // Nothing else was touched, so the untouched cells must be untouched. Note
    // that this passes for a snapshot rollback too -- see the next test, which
    // is the one that can tell them apart.
    expect(await screen.findByText('15,50%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#fadb14')
    expect(screen.getByRole('button', { name: 'ô R1C2' })).toHaveAttribute('data-color', '#bfbfbf')
  })

  it('keeps a second cell\'s write when the first one rolls back', async () => {
    // THE test for "restore one cell by id, not a snapshot of the array": two
    // writes overlap, and the first one fails. A rollback that restored the
    // snapshot it took before R1C1 was recorded would silently un-record it --
    // and every other assertion in this file passes while it does. With realtime
    // wired up (Task 9) the discarded write is another foreman's, arriving over
    // the socket rather than from this tablet, and nothing on screen says it went.
    const failing = deferred()
    const stillInFlight = deferred()
    setCellState.mockImplementation((cellId: string) =>
      cellId === 'c3' ? failing.promise : stillInFlight.promise)

    renderScreen()
    await tapCellAndChoose('R2C1', 'Tháo giáo')
    await tapCellAndChoose('R1C1', 'Coat 4')
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#1677ff')

    failing.reject(new Error('Failed to fetch'))

    // R2C1 goes back, because its own write failed...
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', ''))
    // ...and R1C1 keeps the coat it was given while that write was in flight.
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#1677ff')
    // R1C1 at s4, R1C2 at s2, R2C1 rolled back to not started: A = 500, 500,
    // 300, 300, 0, so prog = 0.125 + 0.075 + 0.105 + 0.045 = 0.35. The headline
    // number keeps the surviving write too, not just the canvas; a snapshot
    // rollback reads 15,50% here, the value from before either write.
    expect(screen.getByText('35,00%')).toBeInTheDocument()
  })

  it('does not put a remembered value back over another foreman\'s newer write', async () => {
    // Two foremen, one bay. This tablet taps Tháo giáo; the other commits Coat 3
    // and it arrives over realtime, so the screen correctly reads 23,00%. Then
    // this tablet's write fails. A rollback to the value remembered at tap time
    // -- "not started" -- leaves the screen contradicting the database with
    // nothing coming to correct it: realtime has already delivered the only
    // notification of that cell it is going to send, and the next full re-read is
    // a reconnect or a deck change away.
    const pending = deferred()
    setCellState.mockReturnValue(pending.promise)

    renderScreen()
    await tapCellAndChoose('R2C1', 'Tháo giáo')
    expect(await screen.findByText('25,50%')).toBeInTheDocument()

    act(() => {
      liveHandlers?.onStateChange({ cellId: 'c3', workId: 'w1', stageId: 's3', note: '' })
    })
    // A_1 = 600, A_2 = 300, A_3 = 100: 0.15 + 0.045 + 0.035 = 0.23.
    expect(await screen.findByText('23,00%')).toBeInTheDocument()

    pending.reject(new Error('Failed to fetch'))

    // The failure is still reported -- this tablet's tap did not land, and the
    // foreman has to know that whatever else is on screen...
    expect(
      await screen.findByText('Không lưu được tiến độ. Kiểm tra kết nối rồi thử lại.'),
    ).toBeInTheDocument()
    // ...but the newer truth stays. A remembered-value rollback reads 15,50%
    // here, with the bay back to uncoloured over a database that holds Coat 3.
    expect(screen.getByText('23,00%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', '#52c41a')
  })

  it('does not let a failed write undo the next tap on the same cell', async () => {
    // One foreman, double tap: Coat 2, then Coat 3 on the same bay before the
    // first write comes back. The first write fails, and its rollback wipes the
    // second tap's optimistic value -- while the second write, which is about to
    // succeed, has already gone out. The screen then disagrees with the database
    // in the direction that under-reports paid work.
    const first = deferred()
    const second = deferred()
    setCellState.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    renderScreen()
    await tapCellAndChoose('R2C1', 'Coat 2')
    await tapCellAndChoose('R2C1', 'Coat 3')
    expect(await screen.findByText('23,00%')).toBeInTheDocument()

    first.reject(new Error('Failed to fetch'))
    await screen.findByText('Không lưu được tiến độ. Kiểm tra kết nối rồi thử lại.')

    // A rollback not gated on this cell's write generation reads 15,50% here.
    expect(screen.getByText('23,00%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', '#52c41a')

    second.resolve()
    await waitFor(() => expect(screen.getByText('23,00%')).toBeInTheDocument())
  })

  it('rolls a double tap back to the last CONFIRMED value, not the first tap\'s', async () => {
    // Both writes fail, so the cell does have to roll back -- to what the server
    // last confirmed, which is "not started". Coat 2 existed only as the first
    // tap's optimistic value on this one screen; landing there would leave the
    // deck reporting progress the database never recorded, permanently, because
    // nothing else on this path ever re-reads that cell.
    const first = deferred()
    const second = deferred()
    setCellState.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    renderScreen()
    await tapCellAndChoose('R2C1', 'Coat 2')
    await tapCellAndChoose('R2C1', 'Coat 3')
    expect(await screen.findByText('23,00%')).toBeInTheDocument()

    first.reject(new Error('Failed to fetch'))
    second.reject(new Error('Failed to fetch'))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', ''))
    // 15,50%, the value before either tap -- not 19,50%, which is where a
    // baseline read from render scope at the second tap would leave it.
    expect(screen.getByText('15,50%')).toBeInTheDocument()
  })

  it('subscribes to the deck on screen', async () => {
    renderScreen()
    await waitFor(() => expect(subscribedDecks).toEqual(['d1']))
  })

  it('closes the old subscription before opening the new one on a deck change', async () => {
    renderScreen()
    await deckPicker()
    await pickDeck('Main Deck')

    await waitFor(() => expect(subscribedDecks).toEqual(['d1', 'd2']))
    // Without this every visited deck leaves a live socket subscription behind,
    // and the Cellar Deck's cells keep arriving into the Main Deck's state.
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('folds another client\'s write into the drawing and the numbers', async () => {
    renderScreen()
    expect(await screen.findByText('15,50%')).toBeInTheDocument()

    act(() => {
      liveHandlers?.onStateChange({ cellId: 'c1', workId: 'w1', stageId: 's3', note: '' })
    })

    // R1C1 moves from Blast + Coat 1 to Coat 3: A_1 = 500, A_2 = 500, A_3 = 300,
    // so prog = 0.25*0.5 + 0.15*0.5 + 0.35*0.3 = 0.305.
    expect(await screen.findByText('30,50%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#52c41a')
  })

  it('adds a cell it has never seen', async () => {
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })

    act(() => {
      liveHandlers?.onCellChange({
        id: 'c4', code: 'R2C2', x: 0.5, y: 0.5, w: 0.5, h: 0.5, areaM2: 50, stageId: 's1',
      })
    })

    // The admin can add cells to a deck a foreman is looking at. Merging only
    // known ids would drop it silently -- the foreman would tap a bay that is
    // not on their screen.
    expect(await screen.findByRole('button', { name: 'ô R2C2' })).toBeInTheDocument()
  })

  it('drops a cell the admin deleted, and the deck total with it', async () => {
    renderScreen()
    expect(await screen.findByText('15,50%')).toBeInTheDocument()

    act(() => { liveHandlers?.onCellDelete('c2') })

    // R1C2 was 200 m² at Coat 2, so its area has to leave every A_i: A_1 = 300,
    // A_2 = 0, prog = 0.25*0.3 = 0.075. The DENOMINATOR does not move -- the
    // deck still declares 1000 m² whether or not a bay is mapped (spec §3.2).
    expect(await screen.findByText('7,50%')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ô R1C2' })).toBeNull()
  })

  it('keeps a merged-away cell\'s area out of the total', async () => {
    // The reproduced failure this branch exists for. mergeCells returns
    // `code: topLeft.code`, so a merge in the admin's deck editor is ONE update
    // of the survivor to the union area plus a DELETE of each absorbed cell.
    // Subscribed to INSERT and UPDATE only, the survivor grows here while the
    // absorbed cell stays -- its 200 m² counted twice, in every A_i and therefore
    // in the percentage the customer makes schedule and payment decisions from,
    // until the foreman happens to change deck tab.
    renderScreen()
    expect(await screen.findByText('15,50%')).toBeInTheDocument()

    act(() => {
      // R1C1 absorbs R1C2: 300 + 200 = 500 m², keeping the survivor's own stage.
      liveHandlers?.onCellChange({
        id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 0.5, areaM2: 500, stageId: 's1',
      })
      liveHandlers?.onCellDelete('c2')
    })

    // Truth: A_1 = 500 of 1000 and nothing beyond it, so prog = 0.25*0.5.
    expect(await screen.findByText('12,50%')).toBeInTheDocument()
    // Without the delete branch this reads 20,50% -- A_1 = 700, A_2 = 200 -- and
    // on the real 6139 m² Cellar Deck four merged bays are about +3.9 points.
    expect(screen.queryByText('20,50%')).toBeNull()
  })

  it('ignores a delete for a cell it never held', async () => {
    renderScreen()
    expect(await screen.findByText('15,50%')).toBeInTheDocument()

    act(() => { liveHandlers?.onCellDelete('c-not-on-this-deck') })

    // A no-op, not a throw and not a cleared deck. An unknown id is reachable:
    // a row this tablet has already dropped, or one it never read because the
    // deck load and the delete crossed.
    expect(screen.getByText('15,50%')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^ô / })).toHaveLength(3)
  })

  describe('a burst of cell changes (an area split re-shares the whole drawing, 0066)', () => {
    /** 300 bays over the deck's 1000 m², c1 and c2 among them at their steps. */
    const SHARED = Array.from({ length: 300 }, (_, i) => ({
      id: `c${i + 1}`, code: `S${i + 1}`, x: 0, y: 0, w: 0.01, h: 0.01, areaM2: 3, stageId: null, note: '',
    }))

    it('re-reads the deck once for 300 events, renders a bounded number of times and ends right', async () => {
      renderScreen()
      expect(await screen.findByText('15,50%')).toBeInTheDocument()
      const reads = listDeckCells.mock.calls.length
      const renders = canvasRenders.count
      listDeckCells.mockResolvedValue(SHARED)

      act(() => { for (const c of SHARED) liveHandlers?.onCellChange(c) })

      await waitFor(() => expect(screen.getAllByRole('button', { name: /^ô S/ })).toHaveLength(300), { timeout: 4000 })
      expect(listDeckCells.mock.calls.length).toBe(reads + 1)
      expect(canvasRenders.count - renders).toBeLessThan(15)
      // Coat 1 on 6 of 1000 m², Coat 2 on 3: 0,25 × 0,006 + 0,15 × 0,003.
      expect(screen.getByText('0,20%')).toBeInTheDocument()
    })

    it('keeps a stage saved while the re-read was on its way, whose answer is older', async () => {
      const write = deferred()
      setCellState.mockReturnValue(write.promise)
      renderScreen()
      expect(await screen.findByText('15,50%')).toBeInTheDocument()
      await tapCellAndChoose('R2C1', 'Tháo giáo')
      expect(await screen.findByText('25,50%')).toBeInTheDocument()

      // The read starts before the save lands and answers after it, with the
      // row as it was before.
      let answer: (v: unknown) => void = () => {}
      const before = listDeckStates.mock.calls.length
      listDeckStates.mockReturnValue(new Promise((r) => { answer = r }))
      act(() => {
        for (let i = 0; i < 60; i += 1) liveHandlers?.onCellChange({ ...SHARED[i], id: `n${i}` })
      })
      await waitFor(() => expect(listDeckStates.mock.calls.length).toBe(before + 1), { timeout: 4000 })
      await act(async () => { write.resolve() })
      await act(async () => { answer(D1_STATES) })
      expect(screen.getByText('25,50%')).toBeInTheDocument()
    })

    it('keeps another foreman\'s stage that arrived while the re-read was on its way', async () => {
      renderScreen()
      expect(await screen.findByText('15,50%')).toBeInTheDocument()
      let answer: (v: unknown) => void = () => {}
      const before = listDeckStates.mock.calls.length
      listDeckStates.mockReturnValue(new Promise((r) => { answer = r }))
      act(() => {
        for (let i = 0; i < 60; i += 1) liveHandlers?.onCellChange({ ...SHARED[i], id: `n${i}` })
      })
      await waitFor(() => expect(listDeckStates.mock.calls.length).toBe(before + 1), { timeout: 4000 })
      act(() => { liveHandlers?.onStateChange({ cellId: 'c3', workId: 'w1', stageId: 's5', note: '' }) })
      await act(async () => { answer(D1_STATES) })
      expect(screen.getByText('25,50%')).toBeInTheDocument()
    })

    it('is safe to leave with the buffer full', async () => {
      const { unmount } = renderScreen()
      await screen.findByText('15,50%')
      const reads = listDeckCells.mock.calls.length
      vi.useFakeTimers()
      try {
        for (const c of SHARED) liveHandlers?.onCellChange(c)
        unmount()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(listDeckCells.mock.calls.length).toBe(reads)
      } finally {
        vi.useRealTimers()
      }
    })

    it('puts none of it on the deck opened next', async () => {
      renderScreen()
      await screen.findByText('15,50%')
      act(() => { for (const c of SHARED.slice(0, 20)) liveHandlers?.onCellChange(c) })
      await pickDeck('Main Deck')
      await waitFor(() => expect(screen.getAllByRole('button', { name: /^ô / })).toHaveLength(1))
      await act(async () => { await new Promise((r) => setTimeout(r, 120)) })
      expect(screen.getAllByRole('button', { name: /^ô / })).toHaveLength(1)
    })
  })

  it('shows a banner while the connection is down', async () => {
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    expect(screen.queryByText('Mất kết nối, đang kết nối lại…')).toBeNull()

    act(() => { liveHandlers?.onStatus('disconnected') })

    expect(await screen.findByText('Mất kết nối, đang kết nối lại…')).toBeInTheDocument()
    // On the field scale (GS-10): the line that matters in bodyStrong, the reassurance a caption.
    expect(screen.getByText('Mất kết nối, đang kết nối lại…')).toHaveStyle({ fontSize: '14px', fontWeight: '600' })
    expect(screen.getByText(/Số liệu trên màn hình có thể chưa cập nhật/)).toHaveStyle({ fontSize: '12px' })
  })

  it('re-reads the deck shortly after subscribing, to cover the registration lag', async () => {
    // Probed against the live project: a write issued immediately after
    // SUBSCRIBED is not delivered, while the same write four seconds later is.
    // So the gap between the load effect's fetch and the subscription actually
    // being live loses another foreman's tap outright, and nothing on screen
    // would say so. One re-read after SUBSCRIBED closes it.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderScreen()
      await screen.findByRole('button', { name: 'ô R1C1' })
      const afterLoad = listDeckCells.mock.calls.length

      act(() => { liveHandlers?.onStatus('subscribed') })
      await act(async () => {
        vi.advanceTimersByTime(6_000)
      })

      expect(listDeckCells.mock.calls.length).toBe(afterLoad + 1)
      expect(listDeckCells.mock.calls.at(-1)?.[0]).toBe('d1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('warns when the channel never reaches subscribed at all', async () => {
    // realtimeStatus starts optimistically at 'subscribed', so a socket that
    // neither connects nor errors -- a captive portal, a proxy holding the
    // websocket open -- would otherwise leave the foreman reading numbers that
    // stopped updating, with nothing on screen saying so.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderScreen()
      await screen.findByRole('button', { name: 'ô R1C1' })
      expect(screen.queryByText('Mất kết nối, đang kết nối lại…')).toBeNull()

      await act(async () => {
        vi.advanceTimersByTime(10_000)
      })

      expect(screen.getByText('Mất kết nối, đang kết nối lại…')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not warn when the channel connects before the watchdog fires', async () => {
    // The other half of the pair: a slow tether must not flash a warning on
    // every deck change, so reaching subscribed has to cancel the watchdog.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderScreen()
      await screen.findByRole('button', { name: 'ô R1C1' })

      act(() => { liveHandlers?.onStatus('subscribed') })
      await act(async () => {
        vi.advanceTimersByTime(30_000)
      })

      expect(screen.queryByText('Mất kết nối, đang kết nối lại…')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refetches the deck\'s cells on reconnect, and only then', async () => {
    renderScreen()
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledTimes(1))

    // The initial SUBSCRIBED must NOT refetch: the load effect has just done it,
    // and a second read on every mount doubles the round trips on a tether.
    act(() => { liveHandlers?.onStatus('subscribed') })
    expect(listDeckCells).toHaveBeenCalledTimes(1)

    act(() => { liveHandlers?.onStatus('disconnected') })
    act(() => { liveHandlers?.onStatus('subscribed') })

    // A socket that was down may have missed any number of writes, so the only
    // safe recovery is a full re-read of the deck (spec §11 row 2).
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledTimes(2))
    expect(listDeckCells).toHaveBeenLastCalledWith('d1')
    expect(screen.queryByText('Mất kết nối, đang kết nối lại…')).toBeNull()
  })

  it('does not report a disconnect just because a deck was left', async () => {
    renderScreen()
    await deckPicker()
    await pickDeck('Main Deck')
    await waitFor(() => expect(subscribedDecks).toEqual(['d1', 'd2']))

    const readsOfD2 = () => listDeckCells.mock.calls.filter(([id]) => id === 'd2').length
    expect(readsOfD2()).toBe(1)

    // Leaving d1 drives d1's OWN status callback with CLOSED, after this screen's
    // cleanup has already run. Without the per-effect `disposed` flag the screen
    // takes that as an outage: measured at the tip, one deck tab change produced
    // listDeckCells calls ['d1','d2','d2','d2'] -- three full-deck reads for one
    // deck, on the exact site tether the whole design worries about -- and a
    // "Mất kết nối" banner when nothing was wrong. A banner that appears on every
    // tab change is one a foreman learns to ignore, which is how a real outage
    // gets missed.
    expect(screen.queryByText('Mất kết nối, đang kết nối lại…')).toBeNull()

    // And the new channel connecting must not trigger a recovery re-read either,
    // because there was nothing to recover from.
    act(() => { liveHandlers?.onStatus('subscribed') })
    expect(readsOfD2()).toBe(1)
  })

  it('ignores a payload from a channel it has already left', async () => {
    renderScreen()
    await deckPicker()
    await pickDeck('Main Deck')
    await waitFor(() => expect(subscribedDecks).toEqual(['d1', 'd2']))
    // getByTestId, not getByText: the Main Deck's one cell sits at the last
    // stage, so 100,00% is also every legend row and every spec-table cell.
    const headline = () => screen.getByTestId('gs-deck-progress')
    await waitFor(() => expect(headline()).toHaveTextContent('100,00%'))

    const [leftBehind] = allHandlers
    act(() => {
      leftBehind.onCellChange({
        id: 'c4', code: 'R2C2', x: 0.5, y: 0.5, w: 0.5, h: 0.5, areaM2: 50, stageId: 's1',
      })
      leftBehind.onCellDelete('c9')
    })

    // The same defect wantedDeckId guards on the read path: a payload for the
    // Cellar Deck must not land on the Main Deck, colouring a bay that is not
    // there and being divided by the wrong deck's 500 m². The delete half matters
    // as much -- a stale DELETE would take the Main Deck's only cell away.
    expect(screen.queryByRole('button', { name: 'ô R2C2' })).toBeNull()
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toBeInTheDocument()
    expect(headline()).toHaveTextContent('100,00%')
  })

  it('keeps the outage banner across a deck change', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderScreen()
      await deckPicker()
      act(() => { liveHandlers?.onStatus('disconnected') })
      expect(await screen.findByText('Mất kết nối, đang kết nối lại…')).toBeInTheDocument()

      await pickDeck('Main Deck')
      await waitFor(() => expect(subscribedDecks).toEqual(['d1', 'd2']))

      // The socket is shared across decks and its health does not change because
      // the foreman looked at another drawing. Resetting the status on teardown
      // hid the banner for the connect watchdog's full ten seconds -- reproduced
      // as shown, tab changed, absent at +9 s, back at +10,5 s -- during which
      // the screen looked healthy while showing whatever the last successful read
      // had left on it.
      expect(screen.getByText('Mất kết nối, đang kết nối lại…')).toBeInTheDocument()
      await act(async () => {
        vi.advanceTimersByTime(9_000)
      })
      expect(screen.getByText('Mất kết nối, đang kết nối lại…')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps another client\'s write when its own write is rolled back', async () => {
    let reject: (e: Error) => void = () => {}
    setCellState.mockReturnValue(new Promise<void>((_res, rej) => { reject = rej }))

    renderScreen()
    // With every field Feedback Rv4 made compulsory: without them Xác nhận
    // stops at validation, no write is made, and the rollback below is never
    // exercised -- the test then passes on R2C1's initial colour alone, and the
    // promise it rejects has no handler.
    await tapCellAndChoose('R2C1', 'Tháo giáo')
    expect(setCellState).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', '#722ed1'))

    // Another foreman's tick lands while this write is still in flight.
    act(() => {
      liveHandlers?.onStateChange({ cellId: 'c1', workId: 'w1', stageId: 's3', note: '' })
    })

    reject(new Error('Failed to fetch'))

    // The rollback must undo ONE cell. A snapshot-based rollback restores the
    // array as it was before this write and silently discards R1C1's realtime
    // update -- which is a lost write, reported to nobody, and the reason the
    // rollback is written by id.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R2C1' })).toHaveAttribute('data-color', ''))
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#52c41a')
  })
})

describe('GsScreen: one filter bar, the project first (GS-07)', () => {
  const bars = () => screen.getAllByRole('search', { name: 'Bộ lọc' })
  const TWO_WORKS = [
    { work: WORK, weight: 1, stages: STAGES },
    { work: WORK2, weight: 1, stages: TG_STAGES },
  ]
  // The inline bar, as a tablet has it; a phone's is below (FLT-04).
  let restoreViewport = () => {}
  afterEach(() => {
    restoreViewport()
    restoreViewport = () => {}
  })

  it('holds Dự án, Sàn and the work switch in that order, in one bar', async () => {
    restoreViewport = setViewport(1024)
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await screen.findByRole('combobox', { name: 'Công việc' })
    expect(bars()).toHaveLength(1)
    const bar = bars()[0]
    const project = within(bar).getByRole('combobox', { name: 'Dự án' })
    const deck = within(bar).getByRole('combobox', { name: 'Sàn' })
    const work = within(bar).getByRole('combobox', { name: 'Công việc' })
    const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    expect(follows(project, deck) && follows(deck, work)).toBe(true)
    // A searchable select, not a segmented (FLT-03).
    expect(within(bar).queryByRole('radiogroup')).toBeNull()
  })

  it('floats no Công việc label over the work switch (FLT-01)', async () => {
    restoreViewport = setViewport(1024)
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('combobox', { name: 'Công việc' })
    expect(screen.queryByText('Công việc', { exact: true })).toBeNull()
  })

  it('has no Đặt lại and no Tìm in the inline bar from 768 px (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('combobox', { name: 'Công việc' })
    expect(within(bars()[0]).queryByRole('button', { name: 'Đặt lại' })).toBeNull()
    expect(within(bars()[0]).queryByRole('button', { name: /Tìm/ })).toBeNull()
  })

  it('switches the deck at once from 768 px (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await pickDeck('Main Deck')
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))
    expect(sessionStorage.getItem('pp:lastDeck:p1')).toBe('d2')
  })

  it('keeps the work across a deck switch when the new deck has it (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    const GG = { ...WORK, id: 'w3', seq: 3, name: 'Giàn giáo' }
    listDeckWorks.mockImplementation((deckId: string) => Promise.resolve(deckId === 'd2'
      ? [{ work: GG, weight: 1, stages: TG_STAGES }, { work: WORK2, weight: 1, stages: TG_STAGES }]
      : TWO_WORKS))
    renderScreen()
    await screen.findByRole('combobox', { name: 'Công việc' })
    await chooseOption('Công việc', 'Tháo giáo', bars()[0])
    await chooseOption('Sàn', /^Main Deck · /, bars()[0])
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))
    // Not reset to the deck's first (Giàn giáo) by the deck load.
    await waitFor(() => expect(within(bars()[0]).getByTitle('Tháo giáo')).toBeInTheDocument())
    expect(within(bars()[0]).queryByTitle('Giàn giáo')).toBeNull()
  })

  it('settles the work on each deck: a work hidden by one deck does not come back on the next (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    const GG = { ...WORK, id: 'w3', seq: 3, name: 'Giàn giáo' }
    const D3 = { ...DECKS[1], id: 'd3', seq: 3, name: 'Helideck', code: 'HD' }
    loadGsProject.mockResolvedValue({ decks: [...DECKS, D3], isMember: true, name: 'BlockB1_CPPTS' })
    // A and C have Sơn and Tháo giáo; B has Sơn and Giàn giáo.
    listDeckWorks.mockImplementation((deckId: string) => Promise.resolve(deckId === 'd2'
      ? [{ work: WORK, weight: 1, stages: STAGES }, { work: GG, weight: 1, stages: TG_STAGES }]
      : TWO_WORKS))
    renderScreen()
    await screen.findByRole('combobox', { name: 'Công việc' })
    await chooseOption('Công việc', 'Tháo giáo', bars()[0])
    await chooseOption('Sàn', /^Main Deck/, bars()[0])
    await waitFor(() => expect(listDeckWorks).toHaveBeenCalledWith('d2'))
    await waitFor(() => expect(within(bars()[0]).getByTitle('Sơn')).toBeInTheDocument())
    await chooseOption('Sàn', /^Helideck/, bars()[0])
    await waitFor(() => expect(listDeckWorks).toHaveBeenCalledWith('d3'))
    // On the work B showed, not on the Tháo giáo picked two decks ago.
    await waitFor(() => expect(within(bars()[0]).getByTitle('Sơn')).toBeInTheDocument())
    expect(within(bars()[0]).queryByTitle('Tháo giáo')).toBeNull()
  })

  it('opens another project on its first work, and this one again on its first (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    const GG = { ...WORK, id: 'w3', seq: 3, name: 'Giàn giáo' }
    // Giàn B's one deck has Tháo giáo too, after its first work.
    loadGsProject.mockImplementation((projectId: string) => Promise.resolve(projectId === 'p2'
      ? { decks: [DECKS[1]], isMember: true, name: 'Đại Hùng' }
      : { decks: DECKS, isMember: true, name: 'BlockB1_CPPTS' }))
    listDeckWorks.mockImplementation((deckId: string) => Promise.resolve(deckId === 'd2'
      ? [{ work: GG, weight: 1, stages: TG_STAGES }, { work: WORK2, weight: 1, stages: TG_STAGES }]
      : TWO_WORKS))
    render(
      <AntApp>
        <MemoryRouter initialEntries={['/gs/p1']}>
          <Link to="/gs/p2">sang p2</Link>
          <Link to="/gs/p1">về p1</Link>
          <Routes>
            <Route path="/gs/:projectId" element={<GsScreen />} />
          </Routes>
        </MemoryRouter>
      </AntApp>,
    )
    await screen.findByRole('combobox', { name: 'Công việc' })
    await chooseOption('Công việc', 'Tháo giáo', bars()[0])
    await userEvent.click(screen.getByRole('link', { name: 'sang p2' }))
    await waitFor(() => expect(listDeckWorks).toHaveBeenCalledWith('d2'))
    await waitFor(() => expect(within(bars()[0]).getByTitle('Giàn giáo')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('link', { name: 'về p1' }))
    await waitFor(() => expect(loadGsProject).toHaveBeenLastCalledWith('p1'))
    await waitFor(() => expect(within(bars()[0]).getByTitle('Sơn')).toBeInTheDocument())
    expect(within(bars()[0]).queryByTitle('Tháo giáo')).toBeNull()
  })

  it('opens the new deck on its first work when it does not have the one applied (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    const GG = { ...WORK, id: 'w3', seq: 3, name: 'Giàn giáo' }
    listDeckWorks.mockImplementation((deckId: string) => Promise.resolve(deckId === 'd2'
      ? [{ work: GG, weight: 1, stages: TG_STAGES }, { work: WORK2, weight: 1, stages: TG_STAGES }]
      : TWO_WORKS))
    renderScreen()
    await screen.findByRole('combobox', { name: 'Công việc' })
    await pickDeck('Main Deck')
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))
    await waitFor(() => expect(within(bars()[0]).getByTitle('Giàn giáo')).toBeInTheDocument())
  })

  it('applies the work at once from 768 px (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    listDeckStates.mockResolvedValue({ w1: { c1: { stageId: 's1', note: '' } }, w2: { c1: { stageId: 't1', note: '' } } })
    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#fadb14')
    await chooseOption('Công việc', 'Tháo giáo', bars()[0])
    await waitFor(() => expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#8B5CF6'))
  })

  it('opens another project at once from 768 px (RV7-3)', async () => {
    restoreViewport = setViewport(1024)
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('combobox', { name: 'Công việc' })
    await chooseOption('Dự án', 'Đại Hùng', bars()[0])
    expect(navigate).toHaveBeenCalledWith('/gs/p2')
  })

  it('switches the deck at once on a phone: the inline Sàn has no Tìm and no Đặt lại (FLT-09)', async () => {
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    expect(within(bars()[0]).queryByRole('button', { name: /Tìm/ })).toBeNull()
    expect(within(bars()[0]).queryByRole('button', { name: 'Đặt lại' })).toBeNull()
  })

  it('still shows Dự án, with one option, to a foreman on one project', async () => {
    listProjectNames.mockResolvedValue([{ id: 'p1', name: 'BlockB1_CPPTS', code: 'BB1' }])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await userEvent.click(await projectSwitch())
    expect(await screen.findAllByRole('option')).toHaveLength(1)
  })
})

describe('GsScreen: the phone\'s bar is one row, the rest in a sheet (FLT-04)', () => {
  const TWO_WORKS = [
    { work: WORK, weight: 1, stages: STAGES },
    { work: WORK2, weight: 1, stages: TG_STAGES },
  ]
  const barRow = () => screen.getByTestId('gs-bar-row')
  const bar = () => screen.getByRole('search', { name: 'Bộ lọc' })

  it('keeps Sàn in the row, then Bộ lọc, then ⋯, and nothing else of the bar', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    expect(barRow()).toHaveStyle({ flexWrap: 'nowrap', alignItems: 'center' })
    expect(within(bar()).getAllByRole('combobox').map((c) => c.getAttribute('aria-label'))).toEqual(['Sàn'])
    const sheetButton = within(bar()).getByRole('button', { name: 'Bộ lọc' })
    const more = within(barRow()).getByRole('button', { name: 'Thêm thao tác' })
    expect(sheetButton.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Sàn takes the row's width: it is the control used most.
    expect(within(bar()).getByRole('combobox', { name: 'Sàn' }).closest('.ant-select')).toHaveStyle({ width: '100%' })
  })

  it('holds Dự án and the work in the sheet, full width -- not Sàn, which stays in the row (I1)', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    const sheet = await openFilterSheet()
    const boxes = within(sheet).getAllByRole('combobox')
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(['Dự án', 'Công việc'])
    for (const box of boxes) expect(box.closest('.ant-select')).toHaveStyle({ width: '100%' })
    expect(screen.getAllByRole('combobox', { name: 'Sàn' })).toHaveLength(1)
  })

  it('applies the work at once from the sheet, which has no footer and stays open (RV7-3)', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    // R1C1 at Coat 1 in Sơn, at its one coat in Tháo giáo.
    listDeckStates.mockResolvedValue({ w1: { c1: { stageId: 's1', note: '' } }, w2: { c1: { stageId: 't1', note: '' } } })
    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#fadb14')
    const sheet = await openFilterSheet()
    expect(sheet.querySelector('.ant-drawer-footer')).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Đặt lại' })).toBeNull()
    expect(within(sheet).queryByRole('button', { name: /Tìm/ })).toBeNull()
    await chooseOption('Công việc', 'Tháo giáo', sheet)
    await waitFor(() => expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#8B5CF6'))
    expect(screen.getByRole('dialog', { name: 'Bộ lọc' })).toBeInTheDocument()
  })

  it('keeps the applied work when the sheet closes: reopened, it shows it (RV7-3)', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await pickWork('Tháo giáo')
    const again = await openFilterSheet()
    expect(within(again).getByTitle('Tháo giáo')).toBeInTheDocument()
  })

  it('closes the sheet when another project is picked in it, as Năng suất and KPI do (RV7-3)', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    render(
      <AntApp>
        <MemoryRouter initialEntries={['/gs/p1']}>
          <Link to="/gs/p2">sang p2</Link>
          <Routes>
            <Route path="/gs/:projectId" element={<GsScreen />} />
          </Routes>
        </MemoryRouter>
      </AntApp>,
    )
    await screen.findByRole('button', { name: 'ô R1C1' })
    await chooseOption('Dự án', 'Đại Hùng', await openFilterSheet())
    expect(navigate).toHaveBeenCalledWith('/gs/p2')
    // The route change that navigate makes.
    fireEvent.click(screen.getByRole('link', { name: 'sang p2' }))
    await sheetGone()
    await waitFor(() => expect(loadGsProject).toHaveBeenCalledWith('p2'))
    await screen.findByRole('button', { name: 'Bộ lọc' })
    expect(screen.queryByRole('dialog', { name: 'Bộ lọc' })).toBeNull()
  })

  it('opens another project at once from the sheet (RV7-3)', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await chooseOption('Dự án', 'Đại Hùng', await openFilterSheet())
    expect(navigate).toHaveBeenCalledWith('/gs/p2')
  })

  it('opens the deck picked in the row on its first work, as it always has (FLT-04)', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await pickWork('Tháo giáo')
    expect(bar().querySelector('.ant-badge-count')).toHaveTextContent('1')
    await pickDeck('Main Deck')
    await waitFor(() => expect(listDeckCells).toHaveBeenCalledWith('d2'))
    await waitFor(() => expect(bar().querySelector('.ant-badge-count[data-show="true"]')).toBeNull())
  })

  it('badges Bộ lọc while a work other than the first is applied (FLT-04)', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await pickWork('Tháo giáo')
    expect(bar().querySelector('.ant-badge-count')).toHaveTextContent('1')
    await pickWork('Sơn')
    await waitFor(() => expect(bar().querySelector('.ant-badge-count[data-show="true"]')).toBeNull())
  })

  it('opens every select of the row and the sheet with its options in full', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    expect((await openDropdown('Sàn', bar())).style.maxWidth).toBe('calc(100vw - 32px)')
    const sheet = await openFilterSheet()
    for (const name of ['Dự án', 'Công việc']) {
      expect((await openDropdown(name, sheet)).style.maxWidth).toBe('calc(100vw - 32px)')
    }
  })

  it('badges Bộ lọc with the work once it is not the first', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    expect(bar().querySelector('.ant-badge-count')).toBeNull()
    await pickWork('Tháo giáo')
    expect(bar().querySelector('.ant-badge-count')).toHaveTextContent('1')
    await pickWork('Sơn')
    await waitFor(() => expect(bar().querySelector('.ant-badge-count[data-show="true"]')).toBeNull())
  })
})

describe('GsScreen: the drawing and the stats start on one line (GS-08)', () => {
  /** The grid's items that are not full-width rows: the two columns. */
  const columns = () => {
    const grid = screen.getByTestId('gs-chart-region').parentElement as HTMLElement
    return Array.from(grid.children).filter((c) => (c as HTMLElement).style.gridColumn !== '1 / -1')
  }

  it('puts the drawing card alone at the top of the left column, the stats beside it', async () => {
    renderScreen()
    const canvas = await screen.findByTestId('canvas')
    const [drawing, rail] = columns()
    expect(columns()).toHaveLength(2)
    expect(drawing.contains(canvas)).toBe(true)
    expect(drawing.children).toHaveLength(1)
    expect(rail).toBe(screen.getByTestId('gs-chart-region'))
  })

  it('gives a notice about the deck a full-width row, never a row above one column', async () => {
    listDeckWorks.mockResolvedValue([])
    renderScreen()
    const notice = await screen.findByText('Sàn này chưa được gán công việc nào')
    const row = Array.from((screen.getByTestId('gs-chart-region').parentElement as HTMLElement).children)
      .find((c) => c.contains(notice)) as HTMLElement
    expect(row.style.gridColumn).toBe('1 / -1')
    expect(columns()[0].children).toHaveLength(1)
  })
})

describe('GsScreen: công việc', () => {
  const TWO_WORKS = [
    { work: WORK, weight: 1, stages: STAGES },
    { work: WORK2, weight: 1, stages: TG_STAGES },
  ]
  /** Sơn as in D1_STATES; Tháo giáo has only R1C1, at its one coat. */
  const TWO_WORK_STATES = {
    w1: { c1: { stageId: 's1', note: '' }, c2: { stageId: 's2', note: '' } },
    w2: { c1: { stageId: 't1', note: '' } },
  }

  it('offers no work picker when the deck is in one work', async () => {
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    const sheet = await openFilterSheet()
    expect(within(sheet).getByRole('combobox', { name: 'Dự án' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Công việc' })).toBeNull()
  })

  it('colours the bays and the coat list by the chosen work', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    listDeckStates.mockResolvedValue(TWO_WORK_STATES)
    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#fadb14')

    await pickWork('Tháo giáo')

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#8B5CF6'))
    // R1C2 is at Coat 2 in Sơn and untouched in Tháo giáo: one bay, two answers.
    expect(screen.getByRole('button', { name: 'ô R1C2' })).toHaveAttribute('data-color', '')
    const rollup = screen.getByTestId('gs-stage-rollup')
    expect(within(rollup).getByText('Tháo giáo lửng')).toBeInTheDocument()
    expect(within(rollup).queryByText('Coat 2')).toBeNull()
  })

  it('records the stage for the chosen work, and names it in the modal', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    listDeckStates.mockResolvedValue(TWO_WORK_STATES)
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C2' })
    await pickWork('Tháo giáo')

    await userEvent.click(screen.getByRole('button', { name: 'ô R1C2' }))
    expect(await screen.findByText('Ô R1C2 · Tháo giáo')).toBeInTheDocument()
    await chooseIn('Công đoạn', 'Tháo giáo lửng')
    await fillRequired()
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))

    expect(setCellState).toHaveBeenCalledWith('c2', 'w2', 'd1', 't1', '', FILLED)
  })

  it('heads the card with the deck tổng hợp, then a row per work', async () => {
    listDeckWorks.mockResolvedValue([
      { work: { ...WORK, weight: 0.6 }, weight: 1, stages: STAGES },
      { work: { ...WORK2, weight: 0.4 }, weight: 1, stages: TG_STAGES },
    ])
    listDeckStates.mockResolvedValue(TWO_WORK_STATES)
    renderScreen()

    // Sơn: .25·.5 + .15·.2 = 15,50%. Tháo giáo: 300 of 1000 m² at its one coat
    // = 30,00%. Tổng hợp with W .6/.4 and D 1/1: .6·.155 + .4·.3 = 21,30%.
    const card = await screen.findByTestId('gs-deck-progress')
    await waitFor(() => expect(within(card).getByText('21,30%')).toBeInTheDocument())
    // tổng hợp is the title's (?) now (round 4 via GS-10), not a caption.
    expect(within(card).getByRole('img', { name: 'Tổng hợp các công việc' })).toBeInTheDocument()
    expect(within(card).getByText('15,50%')).toBeInTheDocument()
    expect(within(card).getByText('30,00%')).toBeInTheDocument()
  })

  it('says so when the deck is in no work, and takes no tap', async () => {
    listDeckWorks.mockResolvedValue([])
    listDeckStates.mockResolvedValue({})
    renderScreen()

    expect(await screen.findByText('Sàn này chưa được gán công việc nào')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C1' }))
    expect(screen.queryByRole('combobox', { name: 'Công đoạn' })).toBeNull()
  })

  it('folds another work\'s state in without touching the one on screen', async () => {
    listDeckWorks.mockResolvedValue(TWO_WORKS)
    listDeckStates.mockResolvedValue(TWO_WORK_STATES)
    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#fadb14')

    act(() => {
      liveHandlers?.onStateChange({ cellId: 'c1', workId: 'w2', stageId: null, note: '' })
    })

    // Sơn's R1C1 is still at Blast + Coat 1; only Tháo giáo's copy moved.
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#fadb14')
    await pickWork('Tháo giáo')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', ''))
  })
})

describe('GsScreen: a deck its cells over-cover', () => {
  it('says nothing to the field about it, and still divides by the declared area', async () => {
    // Feedback Rv5, item 8: the banner told the reader to "nhờ quản trị viên
    // kiểm tra lại" on the one screen whose users are gs and viewer and never
    // an admin. The admin keeps their own warning, on DeckEditor at a 5%
    // threshold, which is where a person who can act on it will see it.
    loadGsProject.mockResolvedValue({ decks: [DECKS[1]], isMember: true })
    listDeckCells.mockResolvedValue([
      { id: 'x1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 300, stageId: null, note: '' },
      { id: 'x2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 400, stageId: null, note: '' },
    ])
    listDeckStates.mockResolvedValue({ w1: { x1: { stageId: 's3', note: '' } } })
    renderScreen()

    // The numbers are untouched: on a deck declaring 500 m² whose bays cover
    // 700, every share still divides by the 500 (spec §3.2), so Coat 3 reads
    // 300/500 = 60,00% and NOT a renormalised 300/700 = 42,86%. Only the
    // banner goes.
    const rollup = () => within(screen.getByTestId('gs-stage-rollup'))
    await waitFor(() =>
      expect(rollup().getAllByText('300,00 / 500,00 m²').length).toBeGreaterThan(0))
    expect(rollup().getAllByText('60,00%').length).toBeGreaterThan(0)
    expect(rollup().queryByText(/42,86%/)).toBeNull()
    expect(screen.queryByText('Diện tích các ô vượt diện tích sàn khai báo')).toBeNull()
    expect(screen.queryByText(/Các ô cộng lại/)).toBeNull()
  })

  it('names the deck by its area alone, with no bay count beside it', async () => {
    // Feedback Rv1: the count of bays "không mang nhiều ý nghĩa". The header
    // used to read "3 ô · 1.000,00 m²"; the office reads the m².
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    expect(screen.queryByText(/\d+ ô · /)).toBeNull()
    // The area is the deck card's one fact, a KeyFacts pill (HLT-01).
    const card = screen.getByRole('button', { name: 'ô R1C1' }).closest('section') as HTMLElement
    expect(keyFactTexts(card)).toEqual(['1.000,00 m²'])
  })

})

describe('GsScreen: Thông tin nhanh — Hôm nay (Feedback Rv5, item 7)', () => {
  /** Now, so the block's own effortDayKey of `new Date()` agrees with it. */
  const NOW = () => new Date().toISOString()
  let nextId = 1
  const event = (over: Record<string, unknown> = {}) => ({
    id: nextId++,
    deckName: 'Cellar Deck',
    cellCode: 'R1C1',
    cellAreaM2: 300,
    workName: 'Sơn',
    toStageName: 'Blast + Coat 1',
    at: NOW(),
    byId: 'u1',
    note: '',
    reportNote: null,
    reportHidden: false,
    effort: {
      leadName: 'Tổ 1', painterName: 'Nam', workHours: 4, wasteHours: 1,
      wasteReason: '', wasteOrder: '',
    },
    effortEditedAt: null,
    effortEditedByName: null,
    ...over,
  })

  const card = () => within(screen.getByTestId('gs-deck-today'))

  it('keeps the four man-hour figures when only the stage read fails (R2)', async () => {
    listDeckWorks.mockRejectedValue(new Error('Failed to fetch'))
    listDeckEvents.mockResolvedValue([event()])
    renderScreen()
    await screen.findByText('Không tải được lớp sơn của sàn')
    await waitFor(() => expect(card().getByText('Không tải được công đoạn.')).toBeInTheDocument())
    // 4 worked and 1 lost, today and all told.
    await waitFor(() => expect(card().getAllByText('4,00')).toHaveLength(2))
    expect(card().getAllByText('1,00')).toHaveLength(2)
    expect(card().queryByText('-')).toBeNull()
  })

  it('reads the deck\'s coats with today\'s m² and its four man-hour figures', async () => {
    listDeckEvents.mockResolvedValue([
      event(),
      event({
        cellCode: 'R1C2', cellAreaM2: 200, toStageName: 'Coat 2',
        effort: {
          leadName: 'Tổ 1', painterName: 'Nam', workHours: 2, wasteHours: 0,
          wasteReason: '', wasteOrder: '',
        },
      }),
      // Last year, so the cumulative figures differ from today's (RV5-19).
      event({
        cellCode: 'R2C1', cellAreaM2: 100, at: '2026-01-05T03:00:00Z',
        effort: {
          leadName: 'Tổ 1', painterName: 'Nam', workHours: 10, wasteHours: 3,
          wasteReason: '', wasteOrder: '',
        },
      }),
    ])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await waitFor(() => expect(listDeckEvents).toHaveBeenCalledWith('d1'))

    // Every coat of the deck, and a 0,00 m² row for the three nobody touched
    // (RV5-17). Coat 2's row proves it is today's output, not the rollup's
    // cumulative area.
    await waitFor(() => expect(card().getByText('300,00 m²')).toBeInTheDocument())
    expect(card().getByText('200,00 m²')).toBeInTheDocument()
    expect(card().getAllByText('0,00 m²')).toHaveLength(3)
    expect(card().getByText('Tháo giáo')).toBeInTheDocument()

    // 4 + 2 today of 16 all told; 1 + 0 lost today of 4 all told.
    expect(card().getByText('6,00')).toBeInTheDocument()
    expect(card().getByText('1,00')).toBeInTheDocument()
    expect(card().getByText('16,00')).toBeInTheDocument()
    expect(card().getByText('4,00')).toBeInTheDocument()
  })

  it('leaves hours booked against no coat out of its four figures (Feedback Rv5, RV5-35)', async () => {
    // Measured on dev: this card read `Tổng Mhr đã thực hiện đến hôm nay = 4,0`
    // on Main Deck while all five of that deck's coats read 0,0. Hours exist
    // only where a coat does (Q10), so a removal carrying hours belongs in this
    // aggregate no more than it belongs in a stage row.
    listDeckEvents.mockResolvedValue([
      event(),
      event({
        cellCode: 'R1C2', cellAreaM2: 200, toStageName: 'Coat 2',
        effort: {
          leadName: 'Tổ 1', painterName: 'Nam', workHours: 2, wasteHours: 0,
          wasteReason: '', wasteOrder: '',
        },
      }),
      // Last year, so the cumulative figures differ from today's (RV5-19).
      event({
        cellCode: 'R2C1', cellAreaM2: 100, at: '2026-01-05T03:00:00Z',
        effort: {
          leadName: 'Tổ 1', painterName: 'Nam', workHours: 10, wasteHours: 3,
          wasteReason: '', wasteOrder: '',
        },
      }),
      // The removal: today, with hours, and against no coat.
      event({
        cellCode: 'R2C2', cellAreaM2: 50, toStageName: null,
        effort: {
          leadName: 'Tổ 1', painterName: 'Nam', workHours: 7, wasteHours: 5,
          wasteReason: '', wasteOrder: '',
        },
      }),
    ])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await waitFor(() => expect(listDeckEvents).toHaveBeenCalledWith('d1'))

    // The same four figures as without the removal: 6,0 and 1,0 today, 16,0 and
    // 4,0 all told -- not 13,0 / 6,0 / 23,0 / 9,0.
    await waitFor(() => expect(card().getByText('6,00')).toBeInTheDocument())
    expect(card().getByText('1,00')).toBeInTheDocument()
    expect(card().getByText('16,00')).toBeInTheDocument()
    expect(card().getByText('4,00')).toBeInTheDocument()
    expect(card().queryByText('13,00')).toBeNull()
    expect(card().queryByText('23,00')).toBeNull()
  })

  it('is there for a viewer, who is who reads this screen without writing', async () => {
    // RV5-20: rendered for gs and viewer alike. It writes nothing.
    authRole.value = 'viewer'
    listDeckEvents.mockResolvedValue([event()])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await waitFor(() => expect(card().getByText('300,00 m²')).toBeInTheDocument())
  })

  it('does not follow the work picker: both works\' coats, before and after', async () => {
    // RV5-18, Linh's answer to Q4: "Bảng thông tin nhanh hiển thị theo sàn
    // không liên quan công việc nào." The drawing and the rollup are scoped to
    // the chosen work; this block is the deck's.
    listDeckWorks.mockResolvedValue([
      { work: WORK, weight: 1, stages: STAGES },
      { work: WORK2, weight: 1, stages: TG_STAGES },
    ])
    listDeckEvents.mockResolvedValue([
      event(),
      event({ cellCode: 'R1C2', cellAreaM2: 200, workName: 'Tháo giáo', toStageName: 'Tháo giáo lửng' }),
    ])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })

    await waitFor(() => expect(card().getByText('300,00 m²')).toBeInTheDocument())
    expect(card().getByText('Tháo giáo lửng')).toBeInTheDocument()
    expect(card().getByText('200,00 m²')).toBeInTheDocument()

    await pickWork('Tháo giáo')

    // Unchanged, and not refetched: the block is keyed on the deck.
    expect(card().getByText('300,00 m²')).toBeInTheDocument()
    expect(card().getByText('200,00 m²')).toBeInTheDocument()
    expect(listDeckEvents).toHaveBeenCalledTimes(1)
  })

  it('re-reads the day after the foreman records a bay, so the figures move', async () => {
    // A block whose whole subject is "what did we get done today" cannot sit
    // still while the foreman records today's work. The tap is optimistic on the
    // drawing; the day's m² and Mhr come from cell_events, so they need the read.
    listDeckEvents.mockResolvedValue([])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await waitFor(() => expect(listDeckEvents).toHaveBeenCalledTimes(1))

    listDeckEvents.mockResolvedValue([event()])
    // R2C1, which is at no coat in Sơn: the modal refuses a write that changes
    // nothing, so a bay already at the chosen coat would never reach the API.
    await userEvent.click(screen.getByRole('button', { name: 'ô R2C1' }))
    await chooseIn('Công đoạn', 'Blast + Coat 1')
    await fillRequired()
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))

    await waitFor(() => expect(setCellState).toHaveBeenCalled())
    await waitFor(() => expect(listDeckEvents).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(card().getByText('300,00 m²')).toBeInTheDocument())
  })

  it('keeps the block off a project the foreman is not a member of', async () => {
    // Same rule as the rest of the rail: a refusal must not render as a deck
    // that simply did nothing today.
    loadGsProject.mockResolvedValue({ decks: [], isMember: false })
    renderScreen()
    expect(await screen.findByText('Không xem được dự án này')).toBeInTheDocument()
    expect(screen.queryByTestId('gs-deck-today')).toBeNull()
  })
})

describe('GsScreen: the plan overlay', () => {
  it('reads the plan once per deck, toggle or not', async () => {
    // Feedback Rv2 item 7: the bay dialog names the bay's zones whether the
    // overlay is on or off, so the zones are part of opening a deck. One read
    // per deck, not one per toggle press.
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await waitFor(() => expect(listDeckZones).toHaveBeenCalledWith('d1'))
    expect(listDeckZones).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('gs-zone-legend')).toBeNull()
  })

  it('shows one coat at a time and opens on the first (Feedback Rv2 item 8, Rv4)', async () => {
    // Rv2: with zones on every coat, "Hiện kế hoạch" drew all of them at once
    // and the foreman could not tell which window was whose. Rv4 removed the
    // "Tất cả" option that was left, so the plan is always one coat -- opening
    // on the deck's first, which is where the work starts.
    listDeckZones.mockResolvedValue([
      {
        id: 'z0', name: 'Khu A — Blast', stageId: 's1', color: null,
        startDate: '2026-08-01', finishDate: '2026-08-05', cellIds: ['c1'],
      },
      {
        id: 'z1', name: 'Khu A — Coat 4', stageId: 's4', color: null,
        startDate: '2026-08-13', finishDate: '2026-08-19', cellIds: ['c1'],
      },
    ])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    const legend = await screen.findByTestId('gs-zone-legend')
    expect(within(legend).getByText('Khu A — Blast')).toBeInTheDocument()
    // CLR-03, and names in body (TYP-02 via GS-10).
    const dot = legend.querySelector('[aria-hidden]') as HTMLElement
    expect(dot).toHaveStyle({ width: '15px', height: '15px', borderRadius: '50%' })
    expect(dot.style.boxShadow).toBe('')
    expect(within(legend).getByText('Khu A — Blast')).toHaveStyle({ fontSize: '14px', fontWeight: '400' })
    expect(within(legend).queryByText('Khu A — Coat 4')).toBeNull()

    await chooseIn('Công đoạn kế hoạch', 'Coat 4')

    await waitFor(() =>
      expect(within(screen.getByTestId('gs-zone-legend')).queryByText('Khu A — Blast')).toBeNull())
    expect(within(screen.getByTestId('gs-zone-legend')).getByText('Khu A — Coat 4')).toBeInTheDocument()
  })

  it('gives the plan\'s coat select the header row\'s free width on a phone, its options in full', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    const box = await screen.findByRole('combobox', { name: 'Công đoạn kế hoạch' })
    const select = box.closest('.ant-select') as HTMLElement
    expect(select).toHaveStyle({ flex: '1 1 auto', minWidth: '160px' })
    expect(select.style.width).toBe('')
    // Its row, the card header's extra, grows into what the title leaves.
    expect(select.parentElement?.parentElement).toHaveStyle({ flex: '1 1 auto', minWidth: '0px' })
    const popup = await openDropdown('Công đoạn kế hoạch')
    expect(popup.style.maxWidth).toBe('calc(100vw - 32px)')
    const option = within(popup).getByTitle('Blast + Coat 1').querySelector('.ant-select-item-option-content > span')
    expect(option).toHaveStyle({ whiteSpace: 'normal' })
  })

  it('keeps the plan\'s coat select at 180 from 768 px', async () => {
    const restore = setViewport(1024)
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    const box = await screen.findByRole('combobox', { name: 'Công đoạn kế hoạch' })
    expect(box.closest('.ant-select')).toHaveStyle({ width: '180px' })
    restore()
  })

  it('offers no "Tất cả" in the plan filter (Feedback Rv4)', async () => {
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Khu A', stageId: 's1', color: null,
      startDate: '2026-08-13', finishDate: '2026-08-19', cellIds: ['c1'],
    }])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    const box = await screen.findByRole('combobox', { name: 'Công đoạn kế hoạch' })
    await userEvent.click(box)
    const listId = box.getAttribute('aria-controls')
    const dropdown = document.getElementById(listId ?? '')?.closest('.ant-select-dropdown') as HTMLElement
    expect(within(dropdown).queryByTitle('Tất cả')).toBeNull()
    expect(within(dropdown).getByTitle('Blast + Coat 1')).toBeInTheDocument()
  })

  it('keeps a zone off the coats\' own colours', async () => {
    // Feedback Rv2 item 6: the first palette entry is magenta; make Coat 4 wear
    // it and the zone must step to the next one, on the GS screen as on A3.4.
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Khu A', stageId: 's5', color: null,
      startDate: '2026-08-13', finishDate: '2026-08-19', cellIds: ['c1'],
    }])
    listDeckWorks.mockResolvedValue([{
      work: WORK, weight: 1,
      stages: STAGES.map((st) => (st.id === 's4' ? { ...st, color: '#eb2f96' } : st)),
    }])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    await chooseIn('Công đoạn kế hoạch', 'Tháo giáo')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#13c2c2'))
  })

  it('marks a planned bay that has not reached the coat, and fills one that has (Feedback Rv3, item 2)', async () => {
    // The foreman's plan view used to paint every bay of a zone the same flat
    // colour, so it showed WHERE the plan was and never how much of it was
    // done. With a coat chosen it now reads exactly as the admin's A3.4: R1C1
    // is planned for Coat 2 and still on Coat 1, so it is faint under a dashed
    // frame; R1C2 has reached Coat 2 and is solid; R2C1 is neither.
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Khu A', stageId: 's2', color: null,
      startDate: '2026-08-13', finishDate: '2026-08-19', cellIds: ['c1'],
    }])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    await chooseIn('Công đoạn kế hoạch', 'Coat 2')

    const planned = await screen.findByRole('button', { name: 'ô R1C1' })
    await waitFor(() => expect(planned).toHaveAttribute('data-opacity', '0.18'))
    expect(planned).toHaveAttribute('data-color', '#eb2f96')
    expect(planned).toHaveAttribute('data-outline', '#eb2f96')

    const reached = screen.getByRole('button', { name: 'ô R1C2' })
    expect(reached).toHaveAttribute('data-color', '#bfbfbf')
    expect(reached).toHaveAttribute('data-opacity', '')
    expect(reached).toHaveAttribute('data-outline', '')

    const neither = screen.getByRole('button', { name: 'ô R2C1' })
    expect(neither).toHaveAttribute('data-color', '')
  })

  it('names the chosen coat\'s zones on the drawing itself (Feedback Rv3, item 4)', async () => {
    // Two zones over the SAME bay, one per coat -- which is how the real decks
    // are planned, and why only the coat on screen may be labelled: four zones
    // over one block would stack four labels on one spot.
    listDeckZones.mockResolvedValue([
      {
        id: 'z1', name: 'Zone (3) — Coat 2', stageId: 's2', color: null,
        startDate: '2026-10-06', finishDate: '2026-10-17', cellIds: ['c1'],
      },
      {
        id: 'z2', name: 'Zone (3) — Coat 3', stageId: 's3', color: null,
        startDate: '2026-10-18', finishDate: '2026-10-24', cellIds: ['c1'],
      },
    ])
    renderScreen()
    // Nothing until the plan is on: the drawing is a drawing.
    expect(await screen.findByTestId('canvas')).toHaveAttribute('data-zone-labels', '')

    await userEvent.click(screen.getByRole('button', { name: 'Hiện kế hoạch' }))
    await chooseIn('Công đoạn kế hoạch', 'Coat 2')
    await waitFor(() => expect(screen.getByTestId('canvas'))
      .toHaveAttribute('data-zone-labels', 'Zone (3) — Coat 2|06/10 – 17/10'))

    await chooseIn('Công đoạn kế hoạch', 'Coat 3')
    await waitFor(() => expect(screen.getByTestId('canvas'))
      .toHaveAttribute('data-zone-labels', 'Zone (3) — Coat 3|18/10 – 24/10'))
  })

  it('names the zone under the mouse while the plan is on', async () => {
    // Feedback Rv2 item 7, laptop side. Nothing for a bay outside every zone,
    // and nothing at all once the pointer leaves.
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Khu A — Tháo giáo', stageId: 's5', color: null,
      startDate: '2026-08-13', finishDate: '2026-08-19', cellIds: ['c1'],
    }])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    await chooseIn('Công đoạn kế hoạch', 'Tháo giáo')
    await screen.findByTestId('gs-zone-legend')

    await userEvent.hover(screen.getByRole('button', { name: 'ô R1C1' }))
    const hint = await screen.findByTestId('gs-zone-hint')
    // A zone's colour is a plain circle, as every swatch in the app (CLR-03).
    const dot = hint.querySelector('[aria-hidden]') as HTMLElement
    expect(dot).toHaveStyle({ width: '12px', height: '12px', borderRadius: '50%' })
    expect(dot.style.boxShadow).toBe('')
    expect(within(hint).getByText(/Khu A — Tháo giáo/)).toHaveStyle({ fontSize: '14px', fontWeight: '400' })
    expect(hint).toHaveTextContent('Khu A — Tháo giáo')
    expect(hint).toHaveTextContent('Tháo giáo')
    expect(hint).toHaveTextContent('13/08 – 19/08')

    await userEvent.hover(screen.getByRole('button', { name: 'ô R1C2' }))
    await waitFor(() => expect(screen.queryByTestId('gs-zone-hint')).toBeNull())
  })

  it('lists the bay\'s zones in its dialog, even with the plan hidden', async () => {
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Khu A — Tháo giáo', stageId: 's5', color: null,
      startDate: '2026-08-13', finishDate: '2026-08-19', cellIds: ['c1'],
    }])
    renderScreen()
    await waitFor(() => expect(listDeckZones).toHaveBeenCalledWith('d1'))
    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C1' }))

    const info = await screen.findByTestId('cell-stage-info')
    expect(within(info).getByText('Khu A — Tháo giáo · 13/08 – 19/08')).toBeInTheDocument()
  })

  it('colours the zone\'s bays and names the window once, when switched on', async () => {
    // It used to write the date range onto every bay of the zone. On a 184-bay
    // deck that is 184 copies of one answer, at a size nobody reads through a
    // glove -- and it buried the drawing the foreman is matching against the
    // paper one in his hand.
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Zone 1', stageId: 's5',
      startDate: '2026-08-13', finishDate: '2026-08-19',
      cellIds: ['c1'],
    }])

    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    await waitFor(() => expect(listDeckZones).toHaveBeenCalledWith('d1'))
    await chooseIn('Công đoạn kế hoạch', 'Tháo giáo')

    const legend = await screen.findByTestId('gs-zone-legend')
    expect(within(legend).getByText('Zone 1')).toBeInTheDocument()
    expect(within(legend).getByText('13/08 – 19/08')).toBeInTheDocument()

    // Only the zone's own bays are coloured: a deck with one zone must not
    // read as fully planned.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#eb2f96'))
    expect(screen.getByRole('button', { name: 'ô R1C2' })).toHaveAttribute('data-color', '')
  })

  it('shows nothing when the deck has no zones yet', async () => {
    // The state this ships in. It must be a quiet no-op, not an error and not
    // an empty legend box over the corner of the drawing.
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))

    await waitFor(() => expect(listDeckZones).toHaveBeenCalledWith('d1'))
    expect(screen.queryByTestId('gs-zone-legend')).toBeNull()
    // Blast + Coat 1 is where the filter opens, and R1C1 has reached it, so it
    // wears that coat's own colour rather than a zone's.
    expect(screen.getByRole('button', { name: 'ô R1C1' })).toHaveAttribute('data-color', '#fadb14')
  })

  it('lists the plan in the right rail under Thông tin nhanh, never over the drawing (RV7-8)', async () => {
    // Linh (RV7-8): the key fixed over the drawing's corner hid the bays under
    // it; the rail beside (or, on a narrow screen, under) the drawing has room.
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Zone 1', stageId: 's5',
      startDate: '2026-08-13', finishDate: '2026-08-19',
      cellIds: ['c1'],
    }])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    await chooseIn('Công đoạn kế hoạch', 'Tháo giáo')
    const legend = await screen.findByTestId('gs-zone-legend')
    const rail = screen.getByTestId('gs-chart-region')
    expect(rail).toContainElement(legend)
    expect(rail.lastElementChild).toContainElement(legend)
    expect(within(rail.lastElementChild as HTMLElement).getByText('Kế hoạch · Tháo giáo')).toBeInTheDocument()
    let node: HTMLElement | null = legend
    for (; node; node = node.parentElement) expect(node.style.position).not.toBe('fixed')
  })

  it('puts the coats back when switched off again', async () => {
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Zone 1', stageId: 's5',
      startDate: '2026-08-13', finishDate: '2026-08-19',
      cellIds: ['c1'],
    }])

    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Hiện kế hoạch' }))
    await chooseIn('Công đoạn kế hoạch', 'Tháo giáo')
    expect(await screen.findByTestId('gs-zone-legend')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Hiện kế hoạch' }))

    await waitFor(() => expect(screen.queryByTestId('gs-zone-legend')).toBeNull())
  })
})

describe('GsScreen: a viewer (0028)', () => {
  it('says it is read-only, opens bays without a write, and still exports', async () => {
    authRole.value = 'viewer'
    renderScreen()
    await deckPicker()
    // jsdom reads as a phone, where the header carries Visitor in the avatar
    // trigger's name (GS-06); the badge itself is FieldHeader's, tested at
    // tablet width there.
    expect(screen.getByRole('button', { name: 'Nguyễn Văn A (gs1) · Visitor' })).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C2' }))
    expect(await screen.findByText('Ô R1C2 · Sơn')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xác nhận' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Công đoạn' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Đóng' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }))
    expect(await screen.findByRole('menuitem', { name: 'Report' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('shows no read-only mark to a foreman', async () => {
    renderScreen()
    await deckPicker()
    expect(screen.queryByText('Visitor')).toBeNull()
    expect(screen.getByRole('button', { name: 'Nguyễn Văn A (gs1)' })).toBeInTheDocument()
  })
})

describe('signing out', () => {
  it('sends the foreman to the login page, not just away from their session', async () => {
    // Without the navigate the session goes but the URL stays on /gs/:id, so
    // the login form appears under a path they are no longer allowed on -- and
    // a refresh puts them straight back there.
    renderScreen()
    await deckPicker()

    await chooseLogout()
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đăng xuất' }))

    await waitFor(() => expect(signOut).toHaveBeenCalled())
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/login', { replace: true }))
  })

  it('replaces the entry rather than pushing one, so Back cannot return', async () => {
    renderScreen()
    await deckPicker()
    await chooseLogout()
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đăng xuất' }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(navigate.mock.calls[0][1]).toEqual({ replace: true })
  })
})

describe('GsScreen: note authors', () => {
  it('loads the names a tablet may show once per project, not per bay', async () => {
    // One round trip on open. Per bay would be one more request on a site
    // tether for every tap, for a list that does not change during a shift.
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    expect(listCoworkerNames).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'ô R1C1' }))
    await screen.findByRole('dialog')
    expect(listCoworkerNames).toHaveBeenCalledTimes(1)
  })

  it('hands those names to the bay modal, so a note by someone else is signed', async () => {
    listCoworkerNames.mockResolvedValue({ u2: 'Nguyễn Văn B' })
    listCellNotes.mockResolvedValue([{
      id: 1, at: '2026-08-29T11:47:00Z', stageName: 'Coat 2', note: 'Bề mặt còn ẩm',
      byName: null, byUsername: null, byId: 'u2',
      reportNote: null, reportHidden: false, reportEditedByName: null, reportEditedAt: null,
    }])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'ô R1C1' }))

    expect(await screen.findByText('Nguyễn Văn B')).toBeInTheDocument()
  })

  it('carries on with unsigned notes when the names cannot be loaded', async () => {
    // Attribution is context. A failed names read must not take the deck, the
    // drawing or the write with it -- the foreman still has to record a coat.
    listCoworkerNames.mockRejectedValue(new Error('mất kết nối'))
    renderScreen()
    expect(await screen.findByRole('button', { name: 'ô R1C1' })).toBeInTheDocument()
    expect(screen.queryByText(/Không tải được dự án/)).toBeNull()
  })
})

describe('GsScreen: exporting the open deck', () => {
  const EVENT = {
    id: 1, cellCode: 'R1C1', cellAreaM2: 300, toStageName: 'Blast + Coat 1',
    at: '2026-08-20T10:00:00+00:00', byId: 'u1', note: 'Bắt đầu',
    reportNote: null, reportHidden: false,
    // `effort` has been required on DeckEvent since 0030 and this fixture never
    // carried it. Thông tin nhanh — Hôm nay reads the same events the export
    // does, so a row without it now reaches deckEffortTotals as well.
    effort: {
      leadName: '', painterName: '', workHours: null, wasteHours: null, wasteReason: '', wasteOrder: '',
    },
  }
  /** jsdom has no object URLs and no navigation; capture the download instead. */
  const downloads: string[] = []
  beforeEach(() => {
    downloads.length = 0
    Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:x', configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: () => {}, configurable: true })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
  })

  it('exports the deck that is open, and only it, without the project overview', async () => {
    // Feedback Rv1, item 6. The same loaders and renderers the admin's export
    // uses, so the two files cannot describe one deck differently -- and
    // scoped to the deck, so no one-row "project total" is printed.
    listDeckEvents.mockResolvedValue([EVENT])
    listCoworkerNames.mockResolvedValue({ u1: 'Nguyễn Văn A' })
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })

    await chooseExport('Report')

    await waitFor(() => expect(buildReportWorkbook).toHaveBeenCalledTimes(1))
    const [input] = buildReportWorkbook.mock.calls[0]
    expect(input.scope).toBe('deck')
    expect(input.projectCode).toBe('BB1')
    expect(input.decks).toHaveLength(1)
    expect(input.decks[0].deck.id).toBe('d1')
    // The deck's works, as the Overview would see them -- one deck each.
    expect(input.works.map((w: { work: { id: string } }) => w.work.id)).toEqual(['w1'])
    expect(input.works[0].decks[0].deck.id).toBe('d1')
    expect(input.decks[0].events).toEqual([EVENT])
    expect(input.decks[0].userNames).toEqual({ u1: 'Nguyễn Văn A' })
    expect(input.images.d1.drawingPng).toBe('PNGDATA')
    expect(input.images.d1.piePng).toBe('PIEDATA')
    expect(loadDeckWorks).toHaveBeenCalledWith('d1')
    expect(listDeckEvents).toHaveBeenCalledWith('d1')
    // Named after the project AND the deck: two tabs exported the same day
    // must not overwrite each other in the downloads folder.
    expect(downloads).toHaveLength(1)
    expect(downloads[0]).toMatch(/^tien-do-BB1-CD-\d{4}-\d{2}-\d{2}\.xlsx$/)
    expect(await screen.findByText('Đã xuất báo cáo')).toBeInTheDocument()
  })

  it('pictures each drawing of a deck of several and keeps the work\'s layout weights (R8-SAN-13)', async () => {
    const layout = (id: string, seq: number, name: string) => ({
      id, deckId: 'd1', seq, name, imagePath: `p1/d1/${id}.png`, imageW: 1000, imageH: 500, drawingName: null,
      drawingPage: null, totalQty: 500, qtyMode: 'area' as const, gsEdit: false, gsCeilingQty: null,
    })
    const layouts = [layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới')]
    const cells = D1_CELLS.map((c, i) => ({ ...c, layoutId: i % 2 === 0 ? 'L1' : 'L2' }))
    const weights = new Map([['L1', 0.7], ['L2', 0.3]])
    loadDeckWorks.mockImplementation((deckId: string) => Promise.resolve({
      seq: 1,
      deck: { id: deckId, code: 'CD', name: 'Cellar Deck', totalAreaM2: 1000, cells, layouts },
      imagePath: null, imageW: null, imageH: null, areaSource: 'guides', layouts,
      works: [{ work: WORK, weight: 1, stages: STAGES, cells, audit: {}, layoutWeights: weights }],
    }))
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })

    await chooseExport('Report')

    await waitFor(() => expect(buildReportWorkbook).toHaveBeenCalledTimes(1))
    const [input] = buildReportWorkbook.mock.calls[0]
    expect(input.images.d1.drawingPng).toBeNull()
    expect(input.images.d1.layouts.map((l: { name: string; drawingPng: string }) => [l.name, l.drawingPng]))
      .toEqual([['Mặt trên', 'PNGDATA'], ['Mặt dưới', 'PNGDATA']])
    // Each layout's own image, not the (absent) legacy one.
    expect(getDrawingUrl).toHaveBeenCalledWith('p1/d1/L1.png')
    expect(getDrawingUrl).toHaveBeenCalledWith('p1/d1/L2.png')
    expect(input.works[0].decks[0].layoutWeights).toBe(weights)
    expect(input.decks[0].deck.layouts).toBe(layouts)
  })

  it('puts a layout picture of the deck\'s plan under the Plan table (Feedback Rv2, item 10)', async () => {
    listDeckZones.mockResolvedValue([{
      id: 'z1', name: 'Khu A — Tháo giáo', stageId: 's5', color: null,
      startDate: '2026-08-13', finishDate: '2026-08-19', cellIds: ['c1'],
    }])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })

    await chooseExport('Report')

    await waitFor(() => expect(buildReportWorkbook).toHaveBeenCalledTimes(1))
    const [input] = buildReportWorkbook.mock.calls[0]
    expect(input.planImages).toEqual([{
      deckName: 'Cellar Deck', workName: 'Sơn', lastStageName: 'Tháo giáo', png: 'PLANPNG',
      aspect: expect.any(Number),
    }])
    // Rendered for the work's LAST coat, with the work's zones and colours.
    const [, , , , , lastStage, zones, colors] = renderPlanDrawing.mock.calls[0]
    expect(lastStage.name).toBe('Tháo giáo')
    expect(zones.map((z: { id: string }) => z.id)).toEqual(['z1'])
    expect(colors.z1).toBe('#eb2f96')
  })

  it('surfaces a failed export instead of failing silently', async () => {
    buildReportWorkbook.mockRejectedValue(new Error('out of memory'))
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })

    await chooseExport('Report')

    expect(await screen.findByText(/out of memory/)).toBeInTheDocument()
  })
})

describe('GsScreen: the whole project in one file (Feedback Rv4)', () => {
  it('builds the project workbook and hands it over', async () => {
    // Linh: the bosses were asking for the admin build purely to download a
    // report over every deck. RLS decides what lands in it.
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await chooseExport('Project Report')

    await waitFor(() => expect(buildProjectReport).toHaveBeenCalled())
    expect(buildProjectReport.mock.calls[0][0]).toMatchObject({
      projectCode: 'BB1', projectName: 'BlockB1_CPPTS',
    })
    await waitFor(() => expect(downloadWorkbook).toHaveBeenCalled())
    expect(downloadWorkbook.mock.calls[0][1]).toMatch(/^tien-do-BB1-/)
  })

  it('says so when the account is on no deck of this project', async () => {
    loadProjectModel.mockResolvedValue({ models: [], decks: [], audit: {} })
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await chooseExport('Project Report')

    expect(
      (await screen.findAllByText('Chưa có sàn nào bạn được phân quyền trong dự án này.')).length,
    ).toBeGreaterThan(0)
    expect(downloadWorkbook).not.toHaveBeenCalled()
  })

  it('is there for a viewer too, which is who asked for it', async () => {
    authRole.value = 'viewer'
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    await userEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }))
    expect(await screen.findByRole('menuitem', { name: 'Project Report' })).toBeInTheDocument()
  })
})

describe('GsScreen: the exports are bar actions (GS-09)', () => {
  const original = window.matchMedia
  /** A viewport of `width` px for antd's breakpoints, as FieldHeader.test does it. */
  const setViewport = (width: number) => {
    window.matchMedia = ((query: string) => {
      const min = /min-width:\s*([\d.]+)px/.exec(query)
      const max = /max-width:\s*([\d.]+)px/.exec(query)
      return {
        matches: (!min || width >= Number(min[1])) && (!max || width <= Number(max[1])),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }
    }) as typeof window.matchMedia
  }
  afterEach(() => {
    window.matchMedia = original
  })
  /** The row that holds the filter bar and, at its right end, the page's actions. */
  const barRow = () => screen.getByTestId('gs-bar-row')
  const card = () => screen.getByTestId('canvas').closest('.pp-card')?.parentElement as HTMLElement

  it.each([1280, 768])('puts both as text buttons at the right end of the bar at %s px (RV8-1)', async (width) => {
    setViewport(width)
    renderScreen()
    await screen.findByTestId('canvas')
    const deck = within(barRow()).getByRole('button', { name: 'Report' })
    const project = within(barRow()).getByRole('button', { name: 'Project Report' })
    // Text buttons: the word on the button is its name, no icon beside it.
    expect(deck).toHaveTextContent(/^Report$/)
    expect(project).toHaveTextContent(/^Project Report$/)
    expect(deck.querySelector('.anticon')).toBeNull()
    expect(project.querySelector('.anticon')).toBeNull()
    // Outside the search landmark: they act, they do not filter.
    expect(within(screen.getByRole('search', { name: 'Bộ lọc' })).queryByRole('button', { name: /Report/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Thêm thao tác' })).toBeNull()
  })

  it('needs no tooltip: the word on the button names it (RV8-1)', async () => {
    setViewport(1280)
    renderScreen()
    await screen.findByTestId('canvas')
    await userEvent.hover(within(barRow()).getByRole('button', { name: 'Project Report' }))
    // antd opens a tooltip 100 ms after the pointer arrives; none comes.
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('leaves the card header with Hiện kế hoạch only', async () => {
    setViewport(1280)
    renderScreen()
    await screen.findByTestId('canvas')
    const header = card()
    expect(within(header).getByRole('button', { name: 'Hiện kế hoạch' })).toBeInTheDocument()
    expect(within(header).queryByRole('button', { name: /Report/ })).toBeNull()
  })

  it('exports the open deck and the project from the text buttons, as before', async () => {
    setViewport(1280)
    Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:x', configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: () => {}, configurable: true })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    renderScreen()
    await screen.findByTestId('canvas')
    await userEvent.click(within(barRow()).getByRole('button', { name: 'Report' }))
    await waitFor(() => expect(buildReportWorkbook).toHaveBeenCalledTimes(1))
    expect(buildReportWorkbook.mock.calls[0][0].scope).toBe('deck')
    await userEvent.click(within(barRow()).getByRole('button', { name: 'Project Report' }))
    await waitFor(() => expect(buildProjectReport).toHaveBeenCalledTimes(1))
  })

  it('keeps each button\'s name while its export runs (RV8-1)', async () => {
    setViewport(1280)
    buildReportWorkbook.mockReturnValue(new Promise(() => {}))
    buildProjectReport.mockReturnValue(new Promise(() => {}))
    renderScreen()
    await screen.findByTestId('canvas')
    await userEvent.click(within(barRow()).getByRole('button', { name: 'Report' }))
    await userEvent.click(within(barRow()).getByRole('button', { name: 'Project Report' }))
    await waitFor(() => expect(within(barRow()).getByRole('button', { name: 'Report' })).toHaveClass('ant-btn-loading'))
    expect(within(barRow()).getByRole('button', { name: 'Project Report' })).toHaveClass('ant-btn-loading')
  })

  it('folds both into one ⋯ menu on a phone, icon and word each (RV8-1)', async () => {
    setViewport(390)
    renderScreen()
    await screen.findByTestId('canvas')
    expect(within(barRow()).queryByRole('button', { name: 'Report' })).toBeNull()
    const more = within(barRow()).getByRole('button', { name: 'Thêm thao tác' })
    expect(more.querySelector('.anticon-ellipsis')).not.toBeNull()
    await userEvent.click(more)
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual(['Report', 'Project Report'])
    expect(items[0].querySelector('.anticon-file-excel')).not.toBeNull()
    expect(items[1].querySelector('.anticon-folder-open')).not.toBeNull()
  })

  const widthOf = (name: string) =>
    (within(barRow()).getByRole('combobox', { name }).closest('.ant-select') as HTMLElement).style.width

  it('lets the inline bar wrap by itself from 768 px: controls keep their width (C2, FLT-04)', async () => {
    setViewport(768)
    renderScreen()
    await screen.findByTestId('canvas')
    expect(widthOf('Dự án')).toBe('260px')
    expect(widthOf('Sàn')).toBe('320px')
    expect(within(barRow()).queryByRole('button', { name: 'Bộ lọc' })).toBeNull()
  })

  it('gives each control the full width in the phone\'s sheet instead (FLT-04)', async () => {
    setViewport(767)
    renderScreen()
    await screen.findByTestId('canvas')
    const inlineDeck = within(screen.getByRole('search', { name: 'Bộ lọc' })).getByRole('combobox', { name: 'Sàn' })
    expect((inlineDeck.closest('.ant-select') as HTMLElement).style.width).toBe('100%')
    const sheet = await openFilterSheet()
    expect((within(sheet).getByRole('combobox', { name: 'Dự án' }).closest('.ant-select') as HTMLElement).style.width).toBe('100%')
  })

  it('says whether the ⋯ menu is open, and stays openable while an export runs (M-3)', async () => {
    setViewport(390)
    Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:x', configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: () => {}, configurable: true })
    buildReportWorkbook.mockReturnValue(new Promise(() => {}))
    renderScreen()
    await screen.findByTestId('canvas')
    const more = within(barRow()).getByRole('button', { name: 'Thêm thao tác' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Report' }))
    await waitFor(() => expect(buildReportWorkbook).toHaveBeenCalled())

    // The deck export is still running: the button is not a spinner that
    // swallows the tap, the menu opens, and only the running item is held.
    expect(more).not.toHaveClass('ant-btn-loading')
    await userEvent.click(more)
    const menu = await screen.findByRole('menu')
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'Report' })).toHaveAttribute('aria-disabled', 'true'))
    expect(within(menu).getByRole('menuitem', { name: 'Project Report' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('opens the account menu above any tooltip still fading out (C3)', async () => {
    setViewport(1280)
    renderScreen()
    await screen.findByTestId('canvas')
    await userEvent.click(screen.getByRole('button', { name: /^Nguyễn Văn A \(gs1\)/ }))
    const dropdown = (await screen.findByRole('menu')).closest('.ant-dropdown') as HTMLElement
    // antd's tooltips sit at 1070.
    expect(Number(dropdown.style.zIndex)).toBeGreaterThan(1070)
  })
})

describe('GsScreen: the active work\'s quantity and unit (RV6-35)', () => {
  it('labels the header, the cards and the today rows in the active work\'s unit', async () => {
    listDeckWorks.mockResolvedValue([{ work: { ...WORK, quantityLabel: 'Khối lượng', unit: 'tấn' }, weight: 1, stages: STAGES }])
    renderScreen()
    await screen.findByRole('button', { name: 'ô R1C1' })
    // The section header under the drawing and the deck card both name the
    // deck's declared quantity: 1.000 tấn, not 1.000 m². The header's is a
    // KeyFacts pill (HLT-01), the card's one line.
    await waitFor(() => expect(keyFactTexts()).toContain('1.000,00 tấn'))
    expect(screen.getAllByText('1.000,00 tấn').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Khối lượng sàn')).toBeInTheDocument()
    expect(within(screen.getByTestId('gs-stage-rollup')).getByText('tấn sàn')).toBeInTheDocument()
    expect(within(screen.getByTestId('gs-deck-today')).getAllByText('0,00 tấn').length).toBeGreaterThan(0)
    expect(screen.queryByText(/m²/)).toBeNull()
  })
})
