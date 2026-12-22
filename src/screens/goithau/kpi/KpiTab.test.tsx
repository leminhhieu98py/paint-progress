import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_PLAN_ZONES, RP_PLANS, RP_STEPS, RP_TODAY } from '../../../domain/goithau/__fixtures__/dailyRp'
import { kpiRangeForScope, stepKpiEntries } from '../../../domain/goithau/kpi'
import { stepDayFigures } from '../../../domain/goithau/stepAreas'
import { leafNodes } from '../../../domain/goithau/tree'
import type { GtPackageData, GtPlan, GtPlanSlice } from '../../../domain/goithau/types'
import { kpiSeries, type KpiDay } from '../../../domain/kpi'
import { expectNoSpecIds, keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { KPI_COLOR_DEFAULTS } from '../../../theme/kpiColors'
import type { StagePlanRow, StagePlanWindow } from '../../kpi/StagePlanTable'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { KpiTab } from './KpiTab'

const role = vi.hoisted(() => ({ value: 'viewer' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'u', fullName: 'U', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ loadPlanSlice: vi.fn(), savePlan: vi.fn(), clearPlanArea: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  loadPlanSlice: (p: string) => api.loadPlanSlice(p),
  savePlan: (input: unknown) => api.savePlan(input),
  clearPlanArea: (stepId: string) => api.clearPlanArea(stepId),
}))

// jsdom gives Recharts no size; the figures are domain/goithau/kpi.test.ts's.
// What this file checks is what reaches the chart, so the stand-in keeps its props.
interface ChartProps {
  data: KpiDay[]
  unit?: string
  barFormat?: (v: number) => string
  colors?: unknown
}
const charts = vi.hoisted(() => ({ props: [] as ChartProps[] }))
vi.mock('../../dashboard/charts', () => ({
  KpiComboChart: (props: ChartProps) => {
    charts.props.push(props)
    return <div data-testid="kpi-chart">{props.data.length}</div>
  },
}))
// The admin's plan table is the main module's (its own suite); here only that the tab shows it under the KPI.
const table = vi.hoisted(() => ({
  props: null as { onSave: (row: StagePlanRow, w: StagePlanWindow) => Promise<void>; rows: StagePlanRow[] } | null,
}))
vi.mock('../../kpi/StagePlanTable', () => ({
  StagePlanTable: (props: NonNullable<typeof table.props>) => {
    table.props = props
    return <div data-testid="stage-plan-table" />
  },
}))

const SLICE: GtPlanSlice = { plans: RP_PLANS, planZones: RP_PLAN_ZONES }

function renderTab(data: GtPackageData = DAILY_RP) {
  return renderApp(
    <MemoryRouter initialEntries={['/goi-thau/pk-rp/kpi']}>
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
        <KpiTab />
      </GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

/**
 * Picks an option of the named Select. jsdom never ends antd's leave motion,
 * so the dropdown of a Select picked before stays in the DOM, not hidden but
 * leaving; the one just opened is the one that is neither.
 */
async function choose(name: string, option: string, root?: HTMLElement) {
  await userEvent.click(await (root ? within(root) : screen).findByRole('combobox', { name }))
  let dropdown: HTMLElement | undefined
  await waitFor(() => {
    dropdown = [...document.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')]
      .filter((d) => !/-leave\b/.test(d.className))
      .at(-1)
    if (!dropdown) throw new Error(`Select "${name}" opened no dropdown`)
  })
  await userEvent.click(await within(dropdown as HTMLElement).findByTitle(option))
}

const lastChart = () => charts.props.at(-1) as ChartProps
const chartName = () => screen.getByTestId('kpi-chart-title').textContent
const card = () => screen.getByRole('heading', { name: 'KPI kế hoạch so với thực hiện' }).closest('section') as HTMLElement
const span = (data: KpiDay[]) => ({ from: data[0].day, to: data.at(-1)?.day })
const DEFAULT_COLORS = { plan: KPI_COLOR_DEFAULTS.plan, actual: KPI_COLOR_DEFAULTS.actual }

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-15 10:00 in UTC+7 (RP_TODAY).
  vi.setSystemTime(new Date('2026-12-15T03:00:00Z'))
  role.value = 'viewer'
  charts.props = []
  table.props = null
  api.loadPlanSlice.mockReset()
  api.loadPlanSlice.mockResolvedValue(SLICE)
  api.savePlan.mockReset().mockResolvedValue('pl-new')
  api.clearPlanArea.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('KpiTab (R8-KPI-1..4, GT-KPI-1..3, R3-ACTUAL)', () => {
  it('reads the plan slice once and opens on «Cả gói» with the weighted facts, «thực hiện» named so', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    expect(api.loadPlanSlice).toHaveBeenCalledTimes(1)
    expect(api.loadPlanSlice).toHaveBeenCalledWith('pk-rp')
    // The scope select sits in the KPI card's header (the tab's one filter bar).
    expect(within(card()).getByRole('combobox', { name: 'Phạm vi' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Bước' })).toBeNull()
    expect(keyFactTexts(card())).toEqual([
      'kế hoạch đến hôm nay 26,08%',
      'thực hiện 53,04%',
      'chênh lệch +26,96 điểm',
    ])
    expect(chartName()).toBe('Cả gói')
    expect(screen.getByText('Thực hiện theo ngày thi công')).toBeInTheDocument()
    expectNoSpecIds()
  })

  it('gives the chart the weighted % series over the plans\' span, unit «%», a % tooltip and the default colours', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    const chart = lastChart()
    expect(chart.unit).toBe('%')
    // R8-KPI-3: the first plan start (09/12), not the package start (01/12), to the last plan end.
    expect(chart.data).toHaveLength(12)
    expect(span(chart.data)).toEqual({ from: '2026-12-09', to: '2026-12-20' })
    const at = (day: string) => chart.data.find((d) => d.day === day) as KpiDay
    expect(at('2026-12-09').planM2).toBeCloseTo(4.275, 10)
    expect(at('2026-12-15').planCumShare).toBeCloseTo(0.26075, 12)
    expect(at('2026-12-15').actualCumShare).toBeCloseTo(0.530375, 12)
    expect(at('2026-12-16').actualCumShare).toBeNull()
    // Percentage points on the bars: 12,5 points reads as 12,50%.
    expect(chart.barFormat?.(12.5)).toBe('12,50%')
    expect(chart.colors).toEqual(DEFAULT_COLORS)
  })

  it('spans a group\'s axis over its own leaves\' plans only, and stretches it to a later actual', async () => {
    const later: GtPlan = { ...RP_PLANS[2], id: 'pl-f2', stepId: 'st-f2', startDate: '2027-01-10', endDate: '2027-01-20' }
    api.loadPlanSlice.mockResolvedValue({ plans: [...RP_PLANS, later], planZones: [] })
    const view = renderTab()
    await screen.findByTestId('kpi-chart')
    expect(span(lastChart().data)).toEqual({ from: '2026-12-09', to: '2027-01-20' })
    await choose('Phạm vi', '1.1 Structure & Truss Row')
    await waitFor(() => expect(chartName()).toBe('1.1 Structure & Truss Row'))
    expect(span(lastChart().data)).toEqual({ from: '2026-12-09', to: '2026-12-20' })
    view.unmount()

    // Truss planned 02–05/12 only; the group's last actual is 11/12.
    const early: GtPlan = { ...RP_PLANS[1], startDate: '2026-12-02', endDate: '2026-12-05' }
    api.loadPlanSlice.mockResolvedValue({ plans: [early, RP_PLANS[2]], planZones: [] })
    renderTab()
    await screen.findByTestId('kpi-chart')
    await choose('Phạm vi', '1.1 Structure & Truss Row')
    await waitFor(() => expect(chartName()).toBe('1.1 Structure & Truss Row'))
    expect(span(lastChart().data)).toEqual({ from: '2026-12-02', to: '2026-12-11' })
  })

  it('paints the package\'s stored KPI colours, the default for the one not set (R8-KPI-4)', async () => {
    renderTab({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, kpiPlanColor: '#123456', kpiActualColor: null } })
    await screen.findByTestId('kpi-chart')
    expect(lastChart().colors).toEqual({ plan: '#123456', actual: KPI_COLOR_DEFAULTS.actual })
    await choose('Phạm vi', '1.1.1 Structure')
    await waitFor(() => expect(chartName()).toBe('1.1.1 Structure'))
    expect(lastChart().colors).toEqual({ plan: '#123456', actual: KPI_COLOR_DEFAULTS.actual })
  })

  it('offers «Cả gói» and every item in tree order, applies a group on change, and keys the chart by scope', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    expect(await optionTitles('Phạm vi')).toEqual([
      'Cả gói', '1 DailyRP', '1.1 Structure & Truss Row', '1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD',
    ])
    await userEvent.keyboard('{Escape}')
    await choose('Phạm vi', '1 DailyRP')
    await waitFor(() => expect(chartName()).toBe('1 DailyRP'))
    // The one level-1 item weighs 1: the package's own figures.
    expect(keyFactTexts(card())).toEqual(['kế hoạch đến hôm nay 26,08%', 'thực hiện 53,04%', 'chênh lệch +26,96 điểm'])
    expect(lastChart().unit).toBe('%')
    expect(screen.queryByRole('combobox', { name: 'Bước' })).toBeNull()
    await choose('Phạm vi', '1.1 Structure & Truss Row')
    await waitFor(() => expect(chartName()).toBe('1.1 Structure & Truss Row'))
    // 0,9 × 0,25 + 0,1 × 0,2 at 15/12.
    expect(keyFactTexts(card())[0]).toBe('kế hoạch đến hôm nay 24,50%')
  })

  it('shows a leaf in m² through the main KPI series with m² · % facts, «Tất cả bước» first, then one step', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    await choose('Phạm vi', '1.1.1 Structure')
    await waitFor(() => expect(chartName()).toBe('1.1.1 Structure'))
    expect(within(card()).getByRole('combobox', { name: 'Bước' })).toBeInTheDocument()
    expect(await optionTitles('Bước')).toEqual(['Tất cả bước', 'Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Final'])
    await userEvent.keyboard('{Escape}')

    const node = leafNodes(derivePackage(DAILY_RP).nodes).find((n) => n.item.id === 'it-struct')!
    const rows = stepDayFigures(DAILY_RP, node.item)
    const expected = kpiSeries(
      stepKpiEntries({ node, steps: RP_STEPS, plans: RP_PLANS, rows, leafAreaM2: 500, stepId: null }),
      RP_TODAY,
    )
    expect(lastChart().data).toEqual(expected)
    expect(lastChart().data.map((d) => d.actualM2)).toEqual([100, 300, 0, 0, 0])
    // The leaf's axis is the scope's (R8-KPI-3): its plans, stretched by a later actual.
    expect(span(lastChart().data)).toEqual(kpiRangeForScope({
      pkg: DAILY_RP.pkg, plans: RP_PLANS, leafIds: new Set(['it-struct']), stepId: null, lastActualDay: rows.at(-1)!.day, today: RP_TODAY,
    }))
    // Default m² formats: no unit and no bar format given.
    expect(lastChart().unit).toBeUndefined()
    expect(lastChart().barFormat).toBeUndefined()
    expect(lastChart().colors).toEqual(DEFAULT_COLORS)
    // R8-KPI-2: m² up to today, and its share of the leaf's planned 500 m².
    expect(keyFactTexts(card())).toEqual([
      'kế hoạch đến hôm nay 500,00 m² · 100,00%',
      'thực hiện 400,00 m² · 80,00%',
    ])

    await choose('Bước', 'Lớp 1')
    await waitFor(() => expect(chartName()).toBe('1.1.1 Structure - Lớp 1'))
    expect(lastChart().data).toEqual(expected)
    expect(screen.getByText('Thực hiện theo ngày thi công')).toBeInTheDocument()
  })

  it('stretches a leaf\'s axis to a later actual on a step without a plan, not the chosen step\'s', async () => {
    // S3 goes Lớp 1 → Lớp 2 on 14/12; Lớp 2 has no plan, Lớp 1's ends on 13/12.
    const late = {
      ...DAILY_RP.zoneEvents[3], id: 8, batchId: 'b-z8', fromStepId: 'st-s1', toStepId: 'st-s2',
      fromStepName: 'Lớp 1', toStepName: 'Lớp 2', fromSeq: 1, toSeq: 2, workDate: '2026-12-14',
      createdAt: '2026-12-14T03:00:00Z',
    }
    renderTab({ ...DAILY_RP, zoneEvents: [...DAILY_RP.zoneEvents, late] })
    await screen.findByTestId('kpi-chart')
    await choose('Phạm vi', '1.1.1 Structure')
    await waitFor(() => expect(chartName()).toBe('1.1.1 Structure'))
    const data = lastChart().data
    expect(span(data)).toEqual({ from: '2026-12-09', to: '2026-12-14' })
    // The added day carries the curves on: nothing planned or done on Lớp 1 that day.
    expect(data.at(-1)).toEqual({ ...data.at(-2)!, day: '2026-12-14', planM2: 0, actualM2: 0 })
    expect(keyFactTexts(card())).toEqual([
      'kế hoạch đến hôm nay 500,00 m² · 100,00%',
      'thực hiện 400,00 m² · 80,00%',
    ])
    // Lớp 1 alone: its own last actual (10/12) is inside its plan.
    await choose('Bước', 'Lớp 1')
    await waitFor(() => expect(chartName()).toBe('1.1.1 Structure - Lớp 1'))
    expect(span(lastChart().data)).toEqual({ from: '2026-12-09', to: '2026-12-13' })
  })

  it('counts a leaf\'s plan only up to today: Truss Row half planned, half done', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    await choose('Phạm vi', '1.1.2 Truss Row')
    await waitFor(() => expect(chartName()).toBe('1.1.2 Truss Row'))
    // 100 m² over 11–20/12: five days by 15/12; T1 passed Lớp 1 on 11/12 (50 m²).
    expect(keyFactTexts(card())).toEqual([
      'kế hoạch đến hôm nay 50,00 m² · 50,00%',
      'thực hiện 50,00 m² · 50,00%',
    ])
  })

  it('says «-» for the % of a leaf whose planned m² total 0', async () => {
    api.loadPlanSlice.mockResolvedValue({ plans: [{ ...RP_PLANS[0], plannedAreaM2: 0 }], planZones: [] })
    renderTab()
    await screen.findByTestId('kpi-chart')
    await choose('Phạm vi', '1.1.1 Structure')
    await waitFor(() => expect(chartName()).toBe('1.1.1 Structure'))
    expect(keyFactTexts(card())).toEqual(['kế hoạch đến hôm nay 0,00 m² · -', 'thực hiện 400,00 m² · -'])
  })

  it('goes back to «Tất cả bước» when another leaf is chosen and hides «Bước» for a group', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    await choose('Phạm vi', '1.1.1 Structure')
    await choose('Bước', 'Lớp 1')
    await waitFor(() => expect(chartName()).toBe('1.1.1 Structure - Lớp 1'))
    await choose('Phạm vi', '1.1.2 Truss Row')
    await waitFor(() => expect(chartName()).toBe('1.1.2 Truss Row'))
    expect(screen.getByRole('combobox', { name: 'Bước' }).closest('.ant-select')?.textContent).toBe('Tất cả bước')
    await choose('Phạm vi', 'Cả gói')
    await waitFor(() => expect(chartName()).toBe('Cả gói'))
    expect(screen.queryByRole('combobox', { name: 'Bước' })).toBeNull()
  })

  it('says «Chưa có kế hoạch trong phạm vi này» for a step without a plan, with no chart and no facts', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    await choose('Phạm vi', '1.1.1 Structure')
    await choose('Bước', 'Lớp 2')
    expect(await screen.findByText('Chưa có kế hoạch trong phạm vi này')).toBeInTheDocument()
    expect(screen.queryByTestId('kpi-chart')).toBeNull()
    expect(keyFactTexts(card())).toEqual([])
  })

  it('has no «Mở Kế hoạch» any more: the plans are typed in the table under the chart', async () => {
    api.loadPlanSlice.mockResolvedValue({ plans: [], planZones: [] })
    role.value = 'admin'
    renderTab()
    expect(await screen.findByText('Chưa có kế hoạch trong phạm vi này')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByTestId('stage-plan-table')).toBeInTheDocument()
  })

  it('puts the plan table under the KPI card: the admin\'s StagePlanTable, everyone else\'s read table', async () => {
    role.value = 'admin'
    const view = renderTab()
    await screen.findByTestId('kpi-chart')
    const admin = screen.getByTestId('stage-plan-table')
    expect(card().compareDocumentPosition(admin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    view.unmount()

    for (const r of ['contractor', 'gs', 'viewer', 'storekeeper'] as Role[]) {
      role.value = r
      const v = renderTab()
      await screen.findByTestId('kpi-chart')
      expect(screen.queryByTestId('stage-plan-table')).toBeNull()
      const plans = screen.getByRole('heading', { name: 'Kế hoạch theo bước' }).closest('section') as HTMLElement
      expect(card().compareDocumentPosition(plans) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(keyFactTexts(plans)).toEqual(['3 bước có kế hoạch'])
      // Read-only: no button, no link (AC-2).
      expect(screen.queryAllByRole('button')).toEqual([])
      expect(screen.queryByRole('link')).toBeNull()
      v.unmount()
    }
  })

  it('admin: a saved plan reads the plans again and the chart follows them', async () => {
    role.value = 'admin'
    renderTab()
    await screen.findByTestId('kpi-chart')
    api.loadPlanSlice.mockResolvedValue({ plans: [], planZones: [] })
    const row = table.props!.rows.find((r) => r.stageId === 'st-s2')!
    await table.props!.onSave(row, { startDate: '2026-12-11', endDate: '2026-12-20', plannedAreaM2: null })
    await waitFor(() => expect(api.loadPlanSlice).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Chưa có kế hoạch trong phạm vi này')).toBeInTheDocument()
  })

  it('never says «Chậm» or «Đạt» (R3-1)', async () => {
    renderTab()
    await screen.findByTestId('kpi-chart')
    for (const scope of ['1.1 Structure & Truss Row', '1.1.1 Structure', '1.2 Floor CD']) {
      await choose('Phạm vi', scope)
      await waitFor(() => expect(chartName()).toBe(scope))
      expect(document.body.textContent).not.toMatch(/Chậm|Đạt/)
    }
  })

  it('spins in both cards while the plans are read, then says why once, in the KPI card', async () => {
    let fail: (e: Error) => void = () => {}
    api.loadPlanSlice.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    renderTab()
    expect(card().querySelector('.ant-spin')).not.toBeNull()
    const plans = screen.getByRole('heading', { name: 'Kế hoạch theo bước' }).closest('section') as HTMLElement
    expect(plans.querySelector('.ant-spin')).not.toBeNull()
    expect(screen.queryByTestId('kpi-chart')).toBeNull()
    fail(new Error('Mất kết nối'))
    expect(await within(card()).findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getAllByText('Mất kết nối')).toHaveLength(1)
    // The scope select stays where it was.
    expect(within(card()).getByRole('combobox', { name: 'Phạm vi' })).toBeInTheDocument()
  })

  it.each([1512, 1024, 768])('at %i px the scope and step selects stay in the card header', async (width) => {
    restore()
    restore = setViewport(width)
    renderTab()
    await screen.findByTestId('kpi-chart')
    expect(screen.queryByRole('search', { name: 'Bộ lọc' })).toBeNull()
    await choose('Phạm vi', '1.1.1 Structure')
    expect(within(card()).getByRole('combobox', { name: 'Bước' })).toBeInTheDocument()
    expect(keyFactTexts(card())).toHaveLength(2)
  })

  describe('on a phone (390 px)', () => {
    beforeEach(() => {
      restore()
      restore = setViewport(390)
    })

    it('folds the selects into the card\'s «Bộ lọc» with the scope as the summary, and applies them from the sheet', async () => {
      renderTab()
      await screen.findByTestId('kpi-chart')
      expect(screen.queryByRole('combobox', { name: 'Phạm vi' })).toBeNull()
      const bar = within(card()).getByRole('search', { name: 'Bộ lọc' })
      expect(within(bar).getByText('Cả gói')).toBeInTheDocument()
      await userEvent.click(within(bar).getByRole('button', { name: 'Bộ lọc' }))
      const sheet = await screen.findByRole('dialog')
      await choose('Phạm vi', '1.1.1 Structure', sheet)
      await choose('Bước', 'Lớp 1', sheet)
      await waitFor(() => expect(chartName()).toBe('1.1.1 Structure - Lớp 1'))
      expect(within(bar).getByText('1.1.1 Structure - Lớp 1')).toBeInTheDocument()
    })

    it('sets the facts two to a row under the title', async () => {
      renderTab()
      await screen.findByTestId('kpi-chart')
      const grid = screen.getByTestId('gt-kpi-facts')
      expect(grid.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))')
      expect(keyFactTexts(grid)).toEqual(['kế hoạch đến hôm nay 26,08%', 'thực hiện 53,04%', 'chênh lệch +26,96 điểm'])
      expect(screen.getByText('Thực hiện theo ngày thi công')).toBeInTheDocument()
    })
  })
})
