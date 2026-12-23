import { App as AntApp } from 'antd'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { groupStages } from '../../domain/layoutStages'
import { EMPTY_EFFORT, type Cell, type DeckEvent, type Stage, type WorkModel } from '../../domain/types'
import type { StoredStagePlan } from '../../lib/kpiApi'
import { pageSubtitle } from '../../test/copy'
import { chooseOption, openDropdown } from '../../test/select'
import { setViewport } from '../../test/viewport'
import { KpiScreen } from './KpiScreen'
import { endSession } from '../../lib/sessionCache'
import type { DeckKpiColorRow, DeckKpiColors } from './DeckKpiColorTable'
import type { KpiEntry } from './KpiDashboard'
import type { StagePlanRow } from './StagePlanTable'

const loadProjectModel = vi.hoisted(() => vi.fn())
const listProjectEvents = vi.hoisted(() => vi.fn())
const listProjectNames = vi.hoisted(() => vi.fn())
const listStagePlans = vi.hoisted(() => vi.fn())
const saveStagePlan = vi.hoisted(() => vi.fn())
const clearStagePlanArea = vi.hoisted(() => vi.fn())
const setDeckKpiColors = vi.hoisted(() => vi.fn())
const navigate = vi.hoisted(() => vi.fn())

vi.mock('../../lib/progressApi', () => ({
  loadProjectModel: (id: string) => loadProjectModel(id),
  listProjectEvents: (id: string) => listProjectEvents(id),
}))
vi.mock('../../lib/projectsApi', () => ({
  listProjectNames: (o?: unknown) => listProjectNames(o),
}))
// The field header asks whether the project has Piping (piping spec §2, R-1): none here.
vi.mock('../../lib/pipingApi/settingsRead', () => ({
  getPipingSettings: () => Promise.resolve(null),
}))
vi.mock('../../lib/kpiApi', () => ({
  listStagePlans: (id: string) => listStagePlans(id),
  saveStagePlan: (row: unknown) => saveStagePlan(row),
  clearStagePlanArea: (id: string, layoutId: string | null) => clearStagePlanArea(id, layoutId),
}))
vi.mock('../../lib/decksApi', () => ({
  setDeckKpiColors: (id: string, colors: unknown) => setDeckKpiColors(id, colors),
}))
// The field header (GS-06) on the gs variant: who is signed in.
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({
    profile: { id: 'u1', username: 'gs1', fullName: 'Nguyễn Văn A', role: 'gs', active: true },
    signOut: vi.fn(),
  }),
}))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})

// Both children are covered by their own suites. What this file checks is the
// assembly between them: which coats reach the chart, which reach the entry
// table, and what the computed area comes out as -- so the stand-ins print
// exactly that and nothing else.
vi.mock('./KpiDashboard', () => ({
  KpiDashboard: ({ entries, decks, emptyDescription, filters }: {
    entries: KpiEntry[]; decks: DeckKpiColorRow[]; emptyDescription?: string; filters: { deckId: string; coat: string }
  }) => (
    <div data-testid="kpi-dashboard">
      {`PHẠM VI ${filters.deckId || 'tất cả'}/${filters.coat || 'tất cả'} | `}
      {emptyDescription !== undefined && `GỢI Ý ${emptyDescription} | `}
      {`CHART ${decks.map((d) => `${d.name}=${d.kpiPlanColor ?? '-'}/${d.kpiActualColor ?? '-'}`).join(',')} | `}
      {entries
        .map((e) => `${e.deckName}/${e.plan.stageName}@${e.plan.startDate} tt=${e.computedAreaM2} th=${e.actual.length} đv=${e.unit}`)
        .join(' ; ')}
    </div>
  ),
}))
vi.mock('./DeckKpiColorTable', () => ({
  DeckKpiColorTable: ({
    decks,
    onChange,
  }: {
    decks: DeckKpiColorRow[]
    onChange: (deckId: string, colors: DeckKpiColors) => void
  }) => (
    <div data-testid="deck-color-table">
      {`MÀU ${decks.map((d) => `${d.name}=${d.kpiPlanColor ?? '-'}/${d.kpiActualColor ?? '-'}`).join(' ; ')}`}
      <button type="button" onClick={() => onChange(decks[0].id, { plan: '#123abc', actual: null })}>
        đổi màu thử
      </button>
    </div>
  ),
}))
vi.mock('./StagePlanTable', () => ({
  StagePlanTable: ({
    rows,
    computedAreaFor,
    onSave,
    onClearArea,
    scopeKey,
  }: {
    rows: StagePlanRow[]
    computedAreaFor: (row: StagePlanRow, startDate: string | null) => number
    onSave: (row: StagePlanRow, w: { startDate: string; endDate: string; plannedAreaM2: number | null }) => void
    onClearArea: (stageId: string, row: StagePlanRow) => void
    scopeKey?: unknown
  }) => (
    <div data-testid="plan-table" data-scope={String(scopeKey)} data-keys={rows.map((r) => r.rowKey ?? '-').join(',')}>
      {`BẢNG ${rows.map((r) => `${r.layoutName ? `${r.deckName} · ${r.layoutName} · ` : ''}${r.stageName}${r.plan === null ? '(trống)' : '(đã có)'}=${computedAreaFor(r, '2026-09-20')} đv=${r.quantityLabel}/${r.unit}`).join(' ; ')}`}
      <button
        type="button"
        onClick={() => onSave(rows[0], { startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: null })}
      >
        lưu thử
      </button>
      <button type="button" onClick={() => onClearArea(rows[0].stageId, rows[0])}>xoá ghi đè</button>
    </div>
  ),
}))

const STAGES: Stage[] = [
  { id: 's1', seq: 1, name: 'Lớp 1', color: '#fadb14', weight: 0.5 },
  { id: 's2', seq: 2, name: 'Lớp 2', color: '#bfbfbf', weight: 0.5 },
]

const cell = (code: string, stageId: string | null): Cell => ({
  id: code, code, x: 0, y: 0, w: 0, h: 0, areaM2: 250, stageId,
})

/** One bays work over one deck of 1000 m², two bays at coat 1, two untouched. */
const MODELS: WorkModel[] = [
  {
    work: { id: 'w1', projectId: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: 1, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²' },
    decks: [{
      deck: {
        id: 'd1', code: 'AD', name: 'Sàn A', totalAreaM2: 1000,
        cells: [cell('R1C1', 's1'), cell('R1C2', 's1'), cell('R1C3', null), cell('R1C4', null)],
      },
      stages: STAGES,
      layoutStages: undefined,
      weight: 1,
    }],
  },
  // A manual work has no bays and no coats, so it has nothing to plan.
  {
    work: { id: 'wm', projectId: 'p1', seq: 2, name: 'Marking', kind: 'manual', weight: 0, counts: false, manualProgress: 0.2, quantityLabel: 'Diện tích', unit: 'm²' },
    decks: [],
  },
]

const MODEL = {
  models: MODELS,
  decks: [{ id: 'd1', name: 'Sàn A', kpiPlanColor: '#aaaaaa', kpiActualColor: null }],
  audit: {},
}
/** Another project's model: its own deck, none of the first's. */
const MODEL_Z = { ...MODEL, decks: [{ id: 'd9', name: 'Sàn Z', kpiPlanColor: null, kpiActualColor: null }] }

const ev = (over: Partial<Omit<DeckEvent, 'effort'>> = {}): DeckEvent => ({
  id: 1, deckName: 'Sàn A', cellCode: 'R1C1', cellAreaM2: 250, workName: 'Sơn',
  toStageName: 'Lớp 1', at: '2026-09-02T03:00:00Z', byId: 'u1', note: '',
  reportNote: null, reportHidden: false, effortEditedAt: null, effortEditedByName: null,
  effort: { ...EMPTY_EFFORT },
  ...over,
})

const EVENTS: DeckEvent[] = [
  ev({ id: 1, cellCode: 'R1C1' }),
  ev({ id: 2, cellCode: 'R1C2', at: '2026-09-03T03:00:00Z' }),
  // Another deck's history must not reach this deck's scope.
  ev({ id: 3, deckName: 'Sàn B', cellCode: 'R9C9' }),
]

const PLANS: StoredStagePlan[] = [{
  stageId: 's1', workId: 'w1', deckId: 'd1', layoutId: 'L0', workName: 'Sơn', stageName: 'Lớp 1',
  startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: null,
}]

beforeEach(() => {
  loadProjectModel.mockReset()
  listProjectEvents.mockReset()
  listProjectNames.mockReset()
  listStagePlans.mockReset()
  saveStagePlan.mockReset()
  clearStagePlanArea.mockReset()
  setDeckKpiColors.mockReset()
  navigate.mockReset()
  // The field's Dự án switch keeps project names per session; every test is a new one.
  endSession()
  loadProjectModel.mockResolvedValue(MODEL)
  listProjectEvents.mockResolvedValue(EVENTS)
  listStagePlans.mockResolvedValue(PLANS)
  saveStagePlan.mockResolvedValue(undefined)
  clearStagePlanArea.mockResolvedValue(undefined)
  setDeckKpiColors.mockResolvedValue(undefined)
  listProjectNames.mockResolvedValue([
    { id: 'p1', name: 'Giàn A', code: 'GA' }, { id: 'p2', name: 'Giàn B', code: 'GB' },
  ])
})

const { Link, MemoryRouter, Route, Routes } = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')

const renderAdmin = (path = '/admin/kpi') =>
  render(
    <AntApp>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/kpi" element={<KpiScreen variant="admin" />} />
        </Routes>
      </MemoryRouter>
    </AntApp>,
  )

/**
 * The field page at `width` px: a tablet's by default, where the bar is
 * inline; a phone's puts it in a sheet (FLT-04).
 */
let restoreViewport = () => {}
afterEach(() => {
  restoreViewport()
  restoreViewport = () => {}
})
const renderField = (width = 1024) => {
  restoreViewport = setViewport(width)
  return render(
    <AntApp>
      <MemoryRouter initialEntries={['/gs/p2/kpi']}>
        {/* A real route change, as the viewer's project switch makes one. */}
        <Link to="/gs/p1/kpi">sang Giàn A</Link>
        <Routes>
          <Route path="/gs/:projectId/kpi" element={<KpiScreen variant="gs" />} />
        </Routes>
      </MemoryRouter>
    </AntApp>,
  )
}

/** The one filter bar under the title (FLT-01). */
const bar = () => screen.getByRole('search', { name: 'Bộ lọc' })
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
/** No Đặt lại and no Tìm: every control applies as it changes (RV7-3). */
const expectNoApplyButtons = (root: HTMLElement) => {
  expect(within(root).queryByRole('button', { name: 'Đặt lại' })).toBeNull()
  expect(within(root).queryByRole('button', { name: /Tìm/ })).toBeNull()
}

describe('KpiScreen — one filter bar (FLT-01)', () => {
  it('holds Dự án, Sàn and Công đoạn in one bar under the title, in that order, unlabelled', async () => {
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    const project = within(bar()).getByRole('combobox', { name: 'Dự án' })
    const deck = within(bar()).getByRole('combobox', { name: 'Sàn' })
    const coat = within(bar()).getByRole('combobox', { name: 'Công đoạn' })
    expect(before(project, deck) && before(deck, coat)).toBe(true)
    expect(bar().querySelector('label')).toBeNull()
    expectNoApplyButtons(bar())
  })

  it('narrows the chart by the deck picked in the bar, as soon as it changes (RV7-3)', async () => {
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
  })

  it('reads nothing on a filter change, and the project\'s data once when the project changes (RV7-3)', async () => {
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    expect(loadProjectModel).toHaveBeenCalledTimes(1)
    expect(listProjectEvents).toHaveBeenCalledTimes(1)
    await chooseOption('Dự án', 'Giàn B (GB)', bar())
    await waitFor(() => expect(loadProjectModel).toHaveBeenCalledTimes(2))
    expect(loadProjectModel).toHaveBeenLastCalledWith('p2')
    expect(listProjectEvents).toHaveBeenCalledTimes(2)
  })

  it('drops a deck the new project does not have, so going back does not restore it (RV7-3)', async () => {
    loadProjectModel.mockImplementation((id: string) => Promise.resolve(id === 'p2' ? MODEL_Z : MODEL))
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
    await chooseOption('Dự án', 'Giàn B (GB)', bar())
    await waitFor(() => expect(loadProjectModel).toHaveBeenLastCalledWith('p2'))
    expect(await screen.findByText(/PHẠM VI tất cả\/tất cả/)).toBeInTheDocument()
    expect(within(bar()).getByTitle('Tất cả sàn')).toBeInTheDocument()
    await userEvent.click(within(bar()).getByRole('combobox', { name: 'Sàn' }))
    expect(await screen.findByTitle('Sàn Z')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await chooseOption('Dự án', 'Giàn A (GA)', bar())
    await waitFor(() => expect(loadProjectModel).toHaveBeenLastCalledWith('p1'))
    expect(await screen.findByText(/PHẠM VI tất cả\/tất cả/)).toBeInTheDocument()
  })

  it('shows Tất cả sàn, never the old project\'s deck id, while the new project loads (RV7-3)', async () => {
    loadProjectModel.mockImplementation((id: string) => (id === 'p2' ? new Promise(() => {}) : Promise.resolve(MODEL)))
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    await chooseOption('Dự án', 'Giàn B (GB)', bar())
    await waitFor(() => expect(loadProjectModel).toHaveBeenLastCalledWith('p2'))
    const deck = within(bar()).getByRole('combobox', { name: 'Sàn' }).closest('.ant-select') as HTMLElement
    expect(within(deck).getByTitle('Tất cả sàn')).toBeInTheDocument()
    expect(within(deck).queryByText('d1')).toBeNull()
  })

  it('shows the last project picked when an earlier pick answers after it (RV7-3)', async () => {
    let resolveP2: (v: typeof MODEL | typeof MODEL_Z) => void = () => {}
    loadProjectModel.mockImplementation((id: string) =>
      (id === 'p2' ? new Promise((r) => { resolveP2 = r }) : Promise.resolve(MODEL)))
    renderAdmin()
    await screen.findByText(/CHART Sàn A=/)
    await chooseOption('Dự án', 'Giàn B (GB)', bar())
    await waitFor(() => expect(loadProjectModel).toHaveBeenLastCalledWith('p2'))
    await chooseOption('Dự án', 'Giàn A (GA)', bar())
    await waitFor(() => expect(loadProjectModel).toHaveBeenLastCalledWith('p1'))
    expect(await screen.findByText(/CHART Sàn A=/)).toBeInTheDocument()
    await act(async () => resolveP2(MODEL_Z))
    expect(screen.getByText(/CHART Sàn A=/)).toBeInTheDocument()
    expect(screen.queryByText(/Sàn Z/)).toBeNull()
  })

  it('keeps a deck the new project has too (RV7-3)', async () => {
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    await chooseOption('Dự án', 'Giàn B (GB)', bar())
    await waitFor(() => expect(loadProjectModel).toHaveBeenLastCalledWith('p2'))
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
  })

  it('applies the field\'s filters as they change too (RV7-3)', async () => {
    renderField()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('gives the field the same bar, the project first, and no Đặt lại or Tìm (GS-07, RV7-3)', async () => {
    renderField()
    await screen.findByTestId('kpi-dashboard')
    expect(within(bar()).getAllByRole('combobox').map((c) => c.getAttribute('aria-label')))
      .toEqual(['Dự án', 'Sàn', 'Công đoạn'])
    expectNoApplyButtons(bar())
  })

  /** Picks the field bar's project. */
  const pickProject = async (name: string) => {
    await userEvent.click(within(bar()).getByRole('combobox', { name: 'Dự án' }))
    await userEvent.click(await screen.findByTitle(name))
  }

  it('opens this page of the picked project at once, once (RV7-3, I-1)', async () => {
    renderField()
    await screen.findByTestId('kpi-dashboard')
    await pickProject('Giàn A')
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/gs/p1/kpi')
  })

  it('carries the applied filters to the picked project, which keeps those it has (I-1)', async () => {
    renderField()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
    await pickProject('Giàn A')
    expect(navigate).toHaveBeenCalledWith('/gs/p1/kpi')

    await userEvent.click(screen.getByRole('link', { name: 'sang Giàn A' }))
    await waitFor(() => expect(listStagePlans).toHaveBeenCalledWith('p1'))
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
  })

  it('shows Tất cả sàn on the picked project\'s page while it loads, not the carried deck id (RV7-3)', async () => {
    loadProjectModel.mockImplementation((id: string) => (id === 'p1' ? new Promise(() => {}) : Promise.resolve(MODEL)))
    renderField()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    await pickProject('Giàn A')
    await userEvent.click(screen.getByRole('link', { name: 'sang Giàn A' }))
    await waitFor(() => expect(loadProjectModel).toHaveBeenCalledWith('p1'))
    const deck = within(bar()).getByRole('combobox', { name: 'Sàn' }).closest('.ant-select') as HTMLElement
    expect(within(deck).getByTitle('Tất cả sàn')).toBeInTheDocument()
    expect(within(deck).queryByText('d1')).toBeNull()
  })

  it('carries them and drops the deck the picked project does not have (I-1)', async () => {
    loadProjectModel.mockImplementation((id: string) => Promise.resolve(id === 'p1' ? MODEL_Z : MODEL))
    renderField()
    await screen.findByTestId('kpi-dashboard')
    await chooseOption('Sàn', 'Sàn A', bar())
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
    await pickProject('Giàn A')
    await userEvent.click(screen.getByRole('link', { name: 'sang Giàn A' }))
    await waitFor(() => expect(loadProjectModel).toHaveBeenCalledWith('p1'))
    expect(await screen.findByText(/PHẠM VI tất cả\/tất cả/)).toBeInTheDocument()
  })
})

describe('KpiScreen (admin)', () => {
  it('hands the plan table a new scope on a project change only: its rows do not follow the chart\'s filters (M10, RV7-3)', async () => {
    renderAdmin()
    const table = await screen.findByTestId('plan-table')
    expect(table.getAttribute('data-scope')).toBe('p1')
    // A chart filter keeps the page and the unsaved edits.
    await chooseOption('Sàn', 'Sàn A', bar())
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
    expect(screen.getByTestId('plan-table').getAttribute('data-scope')).toBe('p1')
    await chooseOption('Dự án', 'Giàn B (GB)', bar())
    await waitFor(() => expect(screen.getByTestId('plan-table').getAttribute('data-scope')).toBe('p2'))
  })

  it('opens on the first project and makes its three reads', async () => {
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    expect(loadProjectModel).toHaveBeenCalledWith('p1')
    expect(listProjectEvents).toHaveBeenCalledWith('p1')
    expect(listStagePlans).toHaveBeenCalledWith('p1')
    // No subtitle: the card title and the Dự án select say it (CPY-01, CPY-03).
    expect(pageSubtitle()).toBeNull()
    expect(screen.queryByText(/kế hoạch so với thực hiện theo ngày/)).toBeNull()
  })

  it('tells the admin, and only the admin, where the plan is entered when the chart is empty (CPY-01)', async () => {
    renderAdmin()
    const chart = await screen.findByTestId('kpi-dashboard')
    expect(chart.textContent).toContain('GỢI Ý Admin nhập kế hoạch ở bảng Kế hoạch KPI theo công đoạn.')
    expect(chart.textContent).not.toContain('Biểu đồ vẽ theo')
  })

  it('honours ?project= when it names a project that exists', async () => {
    renderAdmin('/admin/kpi?project=p2')
    await screen.findByTestId('kpi-dashboard')
    expect(listStagePlans).toHaveBeenCalledWith('p2')
    expect(listStagePlans).not.toHaveBeenCalledWith('p1')
  })

  it('puts every coat in the entry table, planned or not', async () => {
    // A coat with no window still gets a row: the table is where an unplanned
    // coat is visible, and an absent row would read as "no such coat".
    renderAdmin()
    const table = await screen.findByTestId('plan-table')
    expect(table.textContent).toContain('Lớp 1(đã có)')
    expect(table.textContent).toContain('Lớp 2(trống)')
  })

  it('puts only the planned coats on the chart', async () => {
    // RV5-26 divides by the summed planned area of the coats in scope. An
    // unplanned coat adds nothing to that denominator, so its actual m² would
    // push the actual curve above a plan that never included it.
    renderAdmin()
    const chart = await screen.findByTestId('kpi-dashboard')
    expect(chart.textContent).toContain('Sàn A/Lớp 1@2026-09-01')
    expect(chart.textContent).not.toContain('Lớp 2')
  })

  it('computes the remaining area for the start date, off the deck state', async () => {
    // 500 of 1000 m² is at coat 1, so 500 is left for coat 1 and the whole
    // 1000 for coat 2. The start date is in the future here, so this is the
    // cell_states path -- the same figure computeDeckProgress produces.
    renderAdmin()
    const table = await screen.findByTestId('plan-table')
    expect(table.textContent).toContain('Lớp 1(đã có)=500')
    expect(table.textContent).toContain('Lớp 2(trống)=1000')
  })

  it('keeps another deck\'s events out of this deck\'s actual', async () => {
    renderAdmin()
    const chart = await screen.findByTestId('kpi-dashboard')
    // Two bays reached Lớp 1, on two different days: two actual rows. The
    // Sàn B event contributes nothing.
    expect(chart.textContent).toContain('th=2')
  })

  it('saves a window and reloads', async () => {
    renderAdmin()
    await screen.findByTestId('plan-table')
    await userEvent.click(screen.getByRole('button', { name: 'lưu thử' }))

    await waitFor(() => expect(saveStagePlan).toHaveBeenCalledWith({
      // A deck read without its layouts: the only layout, filled in by the database.
      stageId: 's1', workId: 'w1', deckId: 'd1', layoutId: null,
      startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: null,
    }))
    // Reloaded, so the row the admin just wrote is read back rather than
    // assumed: four reads in total across the two loads.
    await waitFor(() => expect(listStagePlans).toHaveBeenCalledTimes(2))
  })

  it('clears an override and reloads', async () => {
    renderAdmin()
    await screen.findByTestId('plan-table')
    await userEvent.click(screen.getByRole('button', { name: 'xoá ghi đè' }))

    await waitFor(() => expect(clearStagePlanArea).toHaveBeenCalledWith('s1', null))
    await waitFor(() => expect(listStagePlans).toHaveBeenCalledTimes(2))
  })

  it('reports a failed save without losing the screen', async () => {
    saveStagePlan.mockRejectedValueOnce(new Error('không có quyền sửa'))
    renderAdmin()
    await screen.findByTestId('plan-table')
    await userEvent.click(screen.getByRole('button', { name: 'lưu thử' }))

    expect(await screen.findByText('không có quyền sửa')).toBeInTheDocument()
    expect(screen.getByTestId('plan-table')).toBeInTheDocument()
  })

  // ---------------------------------------------------------------------
  // RV6-28 -- the per-deck colour table, under the plan table
  // ---------------------------------------------------------------------

  it('hands the colour table every deck with its stored colours, under the chart and the plan table', async () => {
    // UX-01: the chart is the reason for the screen and goes first; the plan
    // table (20+ rows) and the colour table go under it.
    renderAdmin()
    const colors = await screen.findByTestId('deck-color-table')
    expect(colors.textContent).toContain('MÀU Sàn A=#aaaaaa/-')
    const table = screen.getByTestId('plan-table')
    const chart = screen.getByTestId('kpi-dashboard')
    expect(chart.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(table.compareDocumentPosition(colors) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('writes a colour change and reloads so the chart reflects it', async () => {
    renderAdmin()
    await screen.findByTestId('deck-color-table')
    await userEvent.click(screen.getByRole('button', { name: 'đổi màu thử' }))

    await waitFor(() => expect(setDeckKpiColors).toHaveBeenCalledWith('d1', { plan: '#123abc', actual: null }))
    await waitFor(() => expect(loadProjectModel).toHaveBeenCalledTimes(2))
  })

  it('reports a failed colour write without losing the screen', async () => {
    setDeckKpiColors.mockRejectedValueOnce(new Error('không có quyền sửa màu'))
    renderAdmin()
    await screen.findByTestId('deck-color-table')
    await userEvent.click(screen.getByRole('button', { name: 'đổi màu thử' }))

    expect(await screen.findByText('không có quyền sửa màu')).toBeInTheDocument()
    expect(screen.getByTestId('deck-color-table')).toBeInTheDocument()
    expect(loadProjectModel).toHaveBeenCalledTimes(1)
  })

  it('reports a failed read and retries on request', async () => {
    listStagePlans.mockRejectedValueOnce(new Error('mất kết nối'))
    renderAdmin()
    expect(await screen.findByText('Không tải được số liệu KPI')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByTestId('kpi-dashboard')).toBeInTheDocument()
  })
})


/**
 * listProjectNames as the API answers it (R-INACTIVE): under `activeOnly` a
 * Ngưng project is left out unless it is `includeId`. 'A cũ' sorts first by
 * name, so a screen that defaulted to the raw first row would open it.
 */
const ALL_PROJECTS = [
  { id: 'p0', name: 'A cũ', code: 'AC', active: false },
  { id: 'p1', name: 'Giàn A', code: 'GA', active: true },
  { id: 'p2', name: 'Giàn B', code: 'GB', active: true },
]
const projectNamesAsApi = (o: { activeOnly?: boolean; includeId?: string } = {}) =>
  Promise.resolve(o.activeOnly ? ALL_PROJECTS.filter((p) => p.active || p.id === o.includeId) : ALL_PROJECTS)

describe('KpiScreen (admin) — Ngưng projects (R-INACTIVE)', () => {
  beforeEach(() => {
    listProjectNames.mockImplementation(projectNamesAsApi)
  })

  it('hides a Ngưng project and opens the first active one', async () => {
    renderAdmin()
    await screen.findByTestId('kpi-dashboard')
    expect(listStagePlans).toHaveBeenCalledWith('p1')
    expect(listProjectNames).toHaveBeenCalledWith(expect.objectContaining({ activeOnly: true }))

    await userEvent.click(within(bar()).getByRole('combobox', { name: 'Dự án' }))
    expect(await screen.findByTitle('Giàn B (GB)')).toBeInTheDocument()
    expect(screen.queryByTitle('A cũ (AC)')).toBeNull()
  })

  it('keeps the linked Ngưng project, selected', async () => {
    renderAdmin('/admin/kpi?project=p0')
    await screen.findByTestId('kpi-dashboard')
    expect(listStagePlans).toHaveBeenCalledWith('p0')
    expect(listStagePlans).not.toHaveBeenCalledWith('p1')
    expect(listProjectNames).toHaveBeenCalledWith({ activeOnly: true, includeId: 'p0' })
  })
})

describe('KpiScreen (gs)', () => {
  it('shows the chart alone: the plan dates are the admin\'s (RV5-28)', async () => {
    renderField()
    expect(await screen.findByTestId('kpi-dashboard')).toBeInTheDocument()
    // No entry table for the field, in either role that reaches this route.
    expect(screen.queryByTestId('plan-table')).toBeNull()
    // And no colour table either (RV6-28: admin only); the colours still reach
    // the chart through `decks`.
    expect(screen.queryByTestId('deck-color-table')).toBeNull()
  })

  it('gives the field chart no empty-state hint: the title is enough there (CPY-01)', async () => {
    renderField()
    const chart = await screen.findByTestId('kpi-dashboard')
    expect(chart.textContent).not.toContain('GỢI Ý')
  })

  it('still hands the chart the deck colours, so the field sees the admin\'s choice (RV6-29)', async () => {
    renderField()
    const chart = await screen.findByTestId('kpi-dashboard')
    expect(chart.textContent).toContain('CHART Sàn A=#aaaaaa/-')
  })

  it('reads the project from the path, under the field header with KPI current (GS-01)', async () => {
    renderField()
    await screen.findByTestId('kpi-dashboard')
    expect(listStagePlans).toHaveBeenCalledWith('p2')
    const nav = screen.getByRole('navigation', { name: 'Điều hướng' })
    expect(within(nav).getByRole('link', { name: 'KPI' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Sàn' })).toHaveAttribute('href', '/gs/p2')
    expect(await within(bar()).findByText('Giàn B', { selector: '.ant-select-selection-item' })).toBeInTheDocument()
  })

  it('has no back button and no title bar of its own: the Sàn tab is the way back (GS-02)', async () => {
    renderField()
    await screen.findByTestId('kpi-dashboard')
    expect(screen.queryByRole('button', { name: 'Về bản vẽ' })).toBeNull()
    // "KPI" only in the field header: the tab, and on a phone the top
    // bar's title (GS-06); the page draws no title of its own.
    expect(screen.getAllByText('KPI').every((e) => e.closest('header, nav') !== null)).toBe(true)
    const content = bar().closest('.ant-layout-content') as HTMLElement
    expect(content.firstElementChild).toBe(bar())
    expect(before(screen.getByRole('navigation', { name: 'Điều hướng' }), bar())).toBe(true)
  })

  it('starts another project on its own defaults, not the last project\'s applied filters', async () => {
    renderField()
    await screen.findByTestId('kpi-dashboard')
    await userEvent.click(within(bar()).getByRole('combobox', { name: 'Sàn' }))
    await userEvent.click(await screen.findByTitle('Sàn A'))
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: 'sang Giàn A' }))
    await waitFor(() => expect(listStagePlans).toHaveBeenCalledWith('p1'))
    expect(await screen.findByText(/PHẠM VI tất cả\/tất cả/)).toBeInTheDocument()
  })
})

describe('KpiScreen (gs) on a phone (FLT-04)', () => {
  const summary = (text: string) => within(bar()).findByRole('button', { name: text })

  it('is one row: what is applied, in one line, and the Bộ lọc button', async () => {
    renderField(390)
    await screen.findByTestId('kpi-dashboard')
    expect(await summary('GB · Tất cả sàn · Tất cả công đoạn')).toBeInTheDocument()
    expect(within(bar()).queryByRole('combobox')).toBeNull()
    expect(bar().querySelector('.ant-badge-count')).toBeNull()
  })

  it('keeps what was applied when the sheet closes: reopened, it shows it (RV7-3)', async () => {
    renderField(390)
    await screen.findByTestId('kpi-dashboard')
    await userEvent.click(within(bar()).getByRole('button', { name: 'Bộ lọc' }))
    const sheet = await screen.findByRole('dialog', { name: 'Bộ lọc' })
    await chooseOption('Sàn', 'Sàn A', sheet)
    await userEvent.click(document.querySelector('.ant-drawer-mask') as HTMLElement)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Bộ lọc' })).toBeNull())
    await userEvent.click(within(bar()).getByRole('button', { name: 'Bộ lọc' }))
    const again = await screen.findByRole('dialog', { name: 'Bộ lọc' })
    expect(within(again).getByTitle('Sàn A')).toBeInTheDocument()
  })

  it('opens every select of the sheet with its options in full', async () => {
    renderField(390)
    await screen.findByTestId('kpi-dashboard')
    await userEvent.click(within(bar()).getByRole('button', { name: 'Bộ lọc' }))
    const sheet = await screen.findByRole('dialog', { name: 'Bộ lọc' })
    for (const name of ['Dự án', 'Sàn', 'Công đoạn']) {
      expect((await openDropdown(name, sheet)).style.maxWidth).toBe('calc(100vw - 32px)')
    }
  })

  it('holds Dự án, Sàn and Công đoạn in the sheet, full width, each applied as it changes, with no footer (RV7-3)', async () => {
    renderField(390)
    await screen.findByTestId('kpi-dashboard')
    await userEvent.click(within(bar()).getByRole('button', { name: 'Bộ lọc' }))
    const sheet = await screen.findByRole('dialog', { name: 'Bộ lọc' })
    const boxes = within(sheet).getAllByRole('combobox')
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(['Dự án', 'Sàn', 'Công đoạn'])
    for (const box of boxes) expect(box.closest('.ant-select')).toHaveStyle({ width: '100%' })

    expect(sheet.querySelector('.ant-drawer-footer')).toBeNull()
    expectNoApplyButtons(sheet)

    await chooseOption('Sàn', 'Sàn A', sheet)
    expect(await screen.findByText(/PHẠM VI d1\/tất cả/)).toBeInTheDocument()
    // Still open: it closes with its X, Esc or a tap on the mask.
    expect(screen.getByRole('dialog', { name: 'Bộ lọc' })).toBeInTheDocument()
    expect(await summary('GB · Sàn A · Tất cả công đoạn')).toBeInTheDocument()
    expect(bar().querySelector('.ant-badge-count')).toHaveTextContent('1')
    expect(loadProjectModel).toHaveBeenCalledTimes(1)
  })
})

describe('KpiScreen: the work\'s quantity and unit (RV6-35)', () => {
  it('hands each coat its work\'s quantity label and unit to the table and the chart', async () => {
    loadProjectModel.mockResolvedValue({
      ...MODEL,
      models: [{ ...MODELS[0], work: { ...MODELS[0].work, quantityLabel: 'Khối lượng', unit: 'tấn' } }, MODELS[1]],
    })
    renderAdmin()
    const table = await screen.findByTestId('plan-table')
    expect(table).toHaveTextContent('Lớp 1(đã có)=500 đv=Khối lượng/tấn')
    expect(screen.getByTestId('kpi-dashboard')).toHaveTextContent('đv=tấn')
  })
})

describe('KpiScreen: a 5.0.0 deck of one drawing', () => {
  // The shape the loaders give every deck since 0063: one layout, its bays naming it.
  const ONE = {
    id: 'L0', deckId: 'd1', seq: 1, name: 'Bản vẽ 1', imagePath: null, imageW: null, imageH: null, drawingName: null,
    drawingPage: null, totalQty: 1000, qtyMode: 'area' as const, gsEdit: false, gsCeilingQty: null,
  }
  beforeEach(() => {
    const entry = MODELS[0].decks[0]
    loadProjectModel.mockResolvedValue({
      ...MODEL,
      models: [{
        ...MODELS[0],
        decks: [{ ...entry, deck: { ...entry.deck, layouts: [ONE], cells: entry.deck.cells.map((c) => ({ ...c, layoutId: 'L0' })) } }],
      }, MODELS[1]],
    })
    listProjectEvents.mockResolvedValue(EVENTS.map((e) => ({ ...e, layoutId: 'L0' })))
  })

  it('keeps one row per coat, labelled as in 4.1.0, with the 4.1.0 figures', async () => {
    renderAdmin()
    const table = await screen.findByTestId('plan-table')
    expect(table).toHaveTextContent('BẢNG Lớp 1(đã có)=500 đv=Diện tích/m² ; Lớp 2(trống)=1000 đv=Diện tích/m²')
    // Keyed by the coat alone, as in 4.1.0.
    expect(table).toHaveAttribute('data-keys', 's1,s2')
    expect(screen.getByTestId('kpi-dashboard')).toHaveTextContent('Sàn A/Lớp 1@2026-09-01 tt=1000 th=2 đv=m²')
  })

  it('saves and clears the window of its one layout', async () => {
    renderAdmin()
    await screen.findByTestId('plan-table')
    await userEvent.click(screen.getByRole('button', { name: 'lưu thử' }))
    await waitFor(() => expect(saveStagePlan).toHaveBeenCalledWith({
      stageId: 's1', workId: 'w1', deckId: 'd1', layoutId: 'L0',
      startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: null,
    }))
    await userEvent.click(screen.getByRole('button', { name: 'xoá ghi đè' }))
    await waitFor(() => expect(clearStagePlanArea).toHaveBeenCalledWith('s1', 'L0'))
  })
})

describe('KpiScreen: a deck of several drawings plans per (coat, layout) (R8-SAN-8)', () => {
  const layout = (id: string, seq: number, name: string, totalQty: number) => ({
    id, deckId: 'd2', seq, name, imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
    totalQty, qtyMode: 'area' as const, gsEdit: false, gsCeilingQty: null,
  })
  const bay = (id: string, code: string, layoutId: string, areaM2: number, stageId: string | null): Cell => ({
    id, code, x: 0, y: 0, w: 0, h: 0, areaM2, stageId, layoutId,
  })
  // R1C1 is on both faces (codes are unique per layout only, R8-SAN-7).
  const TWO_MODEL = {
    models: [{
      ...MODELS[0],
      decks: [{
        deck: {
          id: 'd2', code: 'BD', name: 'Sàn B', totalAreaM2: 1600,
          layouts: [layout('L1', 1, 'Mặt trên', 1000), layout('L2', 2, 'Mặt dưới', 600)],
          cells: [
            bay('a1', 'R1C1', 'L1', 500, 's1'), bay('a2', 'R1C2', 'L1', 500, null),
            bay('b1', 'R1C1', 'L2', 300, 's1'), bay('b2', 'R1C2', 'L2', 300, null),
          ],
        },
        stages: STAGES,
        weight: 1,
      }],
    }],
    decks: [{ id: 'd2', name: 'Sàn B', kpiPlanColor: null, kpiActualColor: null }],
    audit: {},
  }
  const TWO_EVENTS = [
    ev({ id: 1, deckName: 'Sàn B', cellCode: 'R1C1', layoutId: 'L1', cellAreaM2: 500, at: '2026-09-02T03:00:00Z' }),
    ev({ id: 2, deckName: 'Sàn B', cellCode: 'R1C1', layoutId: 'L2', cellAreaM2: 300, at: '2026-09-03T03:00:00Z' }),
  ]
  const L2_PLAN: StoredStagePlan = {
    stageId: 's1', workId: 'w1', deckId: 'd2', layoutId: 'L2', workName: 'Sơn', stageName: 'Lớp 1',
    startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: null,
  }

  beforeEach(() => {
    loadProjectModel.mockResolvedValue(TWO_MODEL)
    listProjectEvents.mockResolvedValue(TWO_EVENTS)
    listStagePlans.mockResolvedValue([L2_PLAN])
  })

  it('lists one row per (coat, layout), labelled «sàn · bản vẽ · công đoạn», each computed off its own layout', async () => {
    renderAdmin()
    const table = await screen.findByTestId('plan-table')
    // As of 20/09: the L1 bay R1C1 (500) and the L2 bay R1C1 (300) are at Lớp 1.
    expect(table).toHaveTextContent(
      'BẢNG Sàn B · Mặt trên · Lớp 1(trống)=500 đv=Diện tích/m² ; Sàn B · Mặt trên · Lớp 2(trống)=1000 đv=Diện tích/m²'
      + ' ; Sàn B · Mặt dưới · Lớp 1(đã có)=300 đv=Diện tích/m² ; Sàn B · Mặt dưới · Lớp 2(trống)=600 đv=Diện tích/m²',
    )
  })

  it('charts the planned layout from its own denominator and history', async () => {
    renderAdmin()
    const chart = await screen.findByTestId('kpi-dashboard')
    // On 01/09 nothing of Mặt dưới was done: its whole 600; one actual day (03/09), not the Mặt trên bay of the same code.
    expect(chart).toHaveTextContent('Sàn B/Lớp 1@2026-09-01 tt=600 th=1 đv=m²')
  })

  it('saves and clears the window of the row\'s layout', async () => {
    renderAdmin()
    await screen.findByTestId('plan-table')
    await userEvent.click(screen.getByRole('button', { name: 'lưu thử' }))
    await waitFor(() => expect(saveStagePlan).toHaveBeenCalledWith({
      stageId: 's1', workId: 'w1', deckId: 'd2', layoutId: 'L1',
      startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: null,
    }))
    await userEvent.click(screen.getByRole('button', { name: 'xoá ghi đè' }))
    await waitFor(() => expect(clearStagePlanArea).toHaveBeenCalledWith('s1', 'L1'))
  })
  it('plans each drawing\'s own steps, each at its own seq, and never one a drawing lacks (0065)', async () => {
    // A,B and A,C: neither a prefix of the other; the grouped C is seq 3, drawing 2's is seq 2.
    const top = [{ ...STAGES[0], id: 'a1', name: 'A' }, { ...STAGES[1], id: 'b1', name: 'B' }]
    const bottom = [{ ...STAGES[0], id: 'a2', name: 'A' }, { ...STAGES[1], id: 'c2', name: 'C' }]
    const entry = TWO_MODEL.models[0].decks[0]
    loadProjectModel.mockResolvedValue({
      ...TWO_MODEL,
      models: [{
        ...TWO_MODEL.models[0],
        decks: [{
          ...entry,
          deck: {
            ...entry.deck,
            cells: [
              bay('a1', 'R1C1', 'L1', 500, 'b1'), bay('a2', 'R1C2', 'L1', 500, null),
              bay('b1', 'R1C1', 'L2', 300, 'c2'), bay('b2', 'R1C2', 'L2', 300, 'a2'),
            ],
          },
          stages: groupStages([{ layoutId: 'L1', weight: 0.5, stages: top }, { layoutId: 'L2', weight: 0.5, stages: bottom }]),
          layoutStages: new Map([['L1', top], ['L2', bottom]]),
        }],
      }],
    })
    listStagePlans.mockResolvedValue([])
    const moved = (id: number, layoutId: string, cellCode: string, toStageName: string) =>
      ev({ id, deckName: 'Sàn B', cellCode, layoutId, toStageName, at: '2026-09-02T03:00:00Z' })
    listProjectEvents.mockResolvedValue([
      moved(1, 'L1', 'R1C1', 'B'), moved(2, 'L2', 'R1C1', 'C'), moved(3, 'L2', 'R1C2', 'A'),
    ])
    renderAdmin()
    const table = await screen.findByTestId('plan-table')
    expect(table).toHaveAttribute('data-keys', 'a1|L1,b1|L1,a2|L2,c2|L2')
    expect(table).toHaveTextContent('Sàn B · Mặt trên · B(trống)=500')
    expect(table).toHaveTextContent('Sàn B · Mặt dưới · A(trống)=0')
    expect(table).toHaveTextContent('Sàn B · Mặt dưới · C(trống)=300')
  })
})
