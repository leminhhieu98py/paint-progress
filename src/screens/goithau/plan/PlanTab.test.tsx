import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useMemo, useState } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_PLANS, RP_PLAN_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { planTableRows } from '../../../domain/goithau/plan'
import type { GtPackageData, GtPlanSlice } from '../../../domain/goithau/types'
import { keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import type { StagePlanRow, StagePlanTableCopy, StagePlanWindow } from '../../kpi/StagePlanTable'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { PlanTab } from './PlanTab'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  loadPlanSlice: vi.fn(), savePlan: vi.fn(), clearPlanArea: vi.fn(), deletePlanZone: vi.fn(), setZoneSteps: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/plans', () => ({
  loadPlanSlice: (p: string) => api.loadPlanSlice(p),
  savePlan: (input: unknown) => api.savePlan(input),
  clearPlanArea: (stepId: string) => api.clearPlanArea(stepId),
  deletePlanZone: (id: string) => api.deletePlanZone(id),
}))
vi.mock('../../../lib/goithauApi/progress', () => ({
  setZoneSteps: (input: unknown) => api.setZoneSteps(input),
}))

interface PlanTableProps {
  rows: StagePlanRow[]
  computedAreaFor: (row: StagePlanRow, startDate: string | null) => number
  onSave: (row: StagePlanRow, window: StagePlanWindow) => void | Promise<void>
  onClearArea: (stageId: string) => void | Promise<void>
  saving?: boolean
  scopeKey?: unknown
  copy?: Partial<StagePlanTableCopy>
  hideGroup?: boolean
}
// The main module's table has its own suite (T25); here only what the tab hands it.
const table = vi.hoisted(() => ({ props: null as PlanTableProps | null }))
vi.mock('../../kpi/StagePlanTable', () => ({
  StagePlanTable: (props: PlanTableProps) => {
    table.props = props
    return <div data-testid="stage-plan-table">{props.saving ? 'saving' : 'idle'}</div>
  },
}))

const reload = vi.fn()
const SLICE: GtPlanSlice = { plans: RP_PLANS, planZones: RP_PLAN_ZONES }

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{`${pathname}${search}`}</div>
}

/** The package page around the tab: `reload` reads its rows again (new arrays, as a real read). */
function Package({ initial }: { initial: GtPackageData }) {
  const [data, setData] = useState(initial)
  reload.mockImplementation(async () => setData((d) => ({ ...d, states: [...d.states], zoneEvents: [...d.zoneEvents] })))
  const value = useMemo(() => ({ data, urls: {}, ...derivePackage(data), reload }), [data])
  return <GtPackageContext.Provider value={value}><PlanTab /></GtPackageContext.Provider>
}

function renderTab(pkg = DAILY_RP.pkg) {
  return renderApp(
    <MemoryRouter initialEntries={['/goi-thau/pk-rp/ke-hoach']}>
      <Routes>
        <Route
          path="/goi-thau/:packageId/ke-hoach"
          element={<Package initial={{ ...DAILY_RP, pkg }} />}
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const cardOf = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
const rowsOf = (card: HTMLElement) => [...card.querySelectorAll<HTMLElement>('.ant-table-tbody tr.ant-table-row')]
const cells = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent)
const headers = (card: HTMLElement) => [...card.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
const rowOf = (stepId: string) => planTableRows(
  derivePackage(DAILY_RP).nodes, DAILY_RP.steps, RP_PLANS, 'pk-rp',
).find((r) => r.stageId === stepId)!

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.value = 'admin'
  table.props = null
  for (const fn of Object.values(api)) fn.mockReset()
  reload.mockReset().mockResolvedValue(undefined)
  api.loadPlanSlice.mockResolvedValue(SLICE)
  api.savePlan.mockResolvedValue('pl-new')
  api.clearPlanArea.mockResolvedValue(undefined)
  api.deletePlanZone.mockResolvedValue(undefined)
  api.setZoneSteps.mockResolvedValue({ changed: 2, skipped: 0 })
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('PlanTab (GT-PLAN-1..5)', () => {
  it('admin: hands StagePlanTable the package\'s rows in Gói thầu words', async () => {
    renderTab()
    await screen.findByTestId('stage-plan-table')
    expect(api.loadPlanSlice).toHaveBeenCalledWith('pk-rp')
    const p = table.props!
    expect(p.rows).toEqual(planTableRows(derivePackage(DAILY_RP).nodes, DAILY_RP.steps, RP_PLANS, 'pk-rp'))
    expect(p.hideGroup).toBe(true)
    expect(p.scopeKey).toBe('pk-rp')
    expect(p.copy).toEqual({
      title: 'Kế hoạch theo bước',
      scopeLabel: 'Hạng mục',
      stageLabel: 'Bước',
      countLabel: 'bước',
      emptyTitle: 'Gói chưa có bước nào',
      emptyDescription: 'Thêm hạng mục lá và các bước ở Cấu hình trước.',
      rules: [
        { id: 'GT-PLAN-R1', text: 'Kế hoạch chia đều cho mọi ngày từ ngày bắt đầu đến ngày kết thúc, kể cả chủ nhật và ngày lễ.' },
        { id: 'GT-PLAN-R2', text: 'Để trống diện tích kế hoạch thì hệ thống tự tính phần còn lại của bước từ ngày bắt đầu.' },
        { id: 'GT-PLAN-R3', text: 'Số anh gõ ghi đè diện tích tự tính cho tới khi bấm Tự động tính cạnh Lưu.' },
        { id: 'GT-PLAN-R4', text: 'Gõ 0 nghĩa là không có diện tích kế hoạch, khác với để trống.' },
      ],
    })
    // No key the table would read as undefined (a key with undefined overrides its default).
    expect(Object.values(p.copy!).every((v) => v !== undefined)).toBe(true)
  })

  it('admin: the computed area is the leaf\'s area less the step\'s work before the start day (CR3-6)', async () => {
    renderTab()
    await screen.findByTestId('stage-plan-table')
    const { computedAreaFor } = table.props!
    // Structure 500 m²; Lớp 1 had 400 m² by 10/12 (S1 100, S2 200, S3 100).
    expect(computedAreaFor(rowOf('st-s1'), '2026-12-11')).toBe(100)
    expect(computedAreaFor(rowOf('st-s1'), '2026-12-09')).toBe(500)
    // Truss Row 100 m², nothing live on Lớp 1 before 11/12.
    expect(computedAreaFor(rowOf('st-t1'), '2026-12-11')).toBe(100)
    // Floor CD, a percent leaf of 4 500 m²: 50 % of Lớp 1 on 09/12.
    expect(computedAreaFor(rowOf('st-f1'), '2026-12-10')).toBe(2250)
    expect(computedAreaFor(rowOf('st-s1'), null)).toBe(0)
  })

  it('admin: saves a step\'s plan, warns when it ends after the package, reads the plans again', async () => {
    renderTab()
    await screen.findByTestId('stage-plan-table')
    const reads = api.loadPlanSlice.mock.calls.length
    await table.props!.onSave(rowOf('st-t1'), { startDate: '2026-12-11', endDate: '2027-02-05', plannedAreaM2: null })
    expect(api.savePlan).toHaveBeenCalledWith({
      stepId: 'st-t1', startDate: '2026-12-11', endDate: '2027-02-05', plannedAreaM2: null,
    })
    expect(await screen.findByText('Đã lưu kế hoạch')).toBeInTheDocument()
    expect(await screen.findByText('Kế hoạch kết thúc sau ngày kết thúc gói (31/01/2027)')).toBeInTheDocument()
    await waitFor(() => expect(api.loadPlanSlice).toHaveBeenCalledTimes(reads + 1))
  })

  it('admin: no warning inside the package; a refusal is said as the server words it', async () => {
    renderTab()
    await screen.findByTestId('stage-plan-table')
    await table.props!.onSave(rowOf('st-s2'), { startDate: '2026-12-11', endDate: '2026-12-20', plannedAreaM2: 0 })
    expect(api.savePlan).toHaveBeenCalledWith({ stepId: 'st-s2', startDate: '2026-12-11', endDate: '2026-12-20', plannedAreaM2: 0 })
    await screen.findByText('Đã lưu kế hoạch')
    expect(screen.queryByText(/Kế hoạch kết thúc sau/)).toBeNull()

    api.savePlan.mockRejectedValueOnce(new Error('Ngày bắt đầu kế hoạch không được trước ngày bắt đầu gói (01/12/2026)'))
    await table.props!.onSave(rowOf('st-s2'), { startDate: '2026-11-30', endDate: '2026-12-20', plannedAreaM2: null })
    expect(await screen.findByText('Ngày bắt đầu kế hoạch không được trước ngày bắt đầu gói (01/12/2026)')).toBeInTheDocument()
  })

  it('admin: a second save before the first answers is dropped', async () => {
    let answer: (id: string) => void = () => {}
    api.savePlan.mockReturnValueOnce(new Promise<string>((resolve) => { answer = resolve }))
    renderTab()
    await screen.findByTestId('stage-plan-table')
    const w = { startDate: '2026-12-11', endDate: '2026-12-20', plannedAreaM2: null }
    const first = table.props!.onSave(rowOf('st-s2'), w)
    await waitFor(() => expect(screen.getByTestId('stage-plan-table')).toHaveTextContent('saving'))
    await table.props!.onSave(rowOf('st-s2'), w)
    answer('pl-new')
    await first
    expect(api.savePlan).toHaveBeenCalledTimes(1)
  })

  it('admin: «Tự động tính» clears a stored typed area; a step with nothing stored calls nothing', async () => {
    renderTab()
    await screen.findByTestId('stage-plan-table')
    await table.props!.onClearArea('st-s1')
    expect(api.clearPlanArea).toHaveBeenCalledWith('st-s1')
    expect(await screen.findByText('Đã chuyển về tự động tính')).toBeInTheDocument()
    // Lớp 2 has no plan, Truss Lớp 1's area is already automatic: only the draft resets.
    await table.props!.onClearArea('st-s2')
    await table.props!.onClearArea('st-t1')
    expect(api.clearPlanArea).toHaveBeenCalledTimes(1)
  })

  it.each(['contractor', 'gs', 'viewer'] as Role[])('%s at 390 px: reads the plans, no plan controls (AC-9)', async (who) => {
    restore()
    restore = setViewport(390)
    role.value = who
    renderTab()
    await waitFor(() => expect(rowsOf(cardOf('Kế hoạch theo bước'))).toHaveLength(3))
    const plans = cardOf('Kế hoạch theo bước')
    expect(screen.queryByTestId('stage-plan-table')).toBeNull()
    expect(headers(plans)).toEqual(['Hạng mục', 'Bước', 'Bắt đầu', 'Kết thúc', 'Số ngày', 'Diện tích kế hoạch (m²)'])
    expect(rowsOf(plans).map(cells)).toEqual([
      ['1.1.1 Structure', 'Lớp 1', '09/12/2026', '13/12/2026', '5', '500,00'],
      ['1.1.2 Truss Row', 'Lớp 1', '11/12/2026', '20/12/2026', '10', 'Còn lại (100,00 m²)'],
      ['1.2 Floor CD', 'Lớp 1', '09/12/2026', '18/12/2026', '10', '4.500,00'],
    ])
    expect(keyFactTexts(plans)).toEqual(['3 bước có kế hoạch'])
    // MOB-01: the first column stays while the rest scrolls.
    expect(plans.querySelector('.ant-table-thead th')?.className).toContain('ant-table-cell-fix-left')

    const zones = cardOf('Zone kế hoạch')
    expect(headers(zones)).not.toContain('Thao tác')
    expect(within(zones).queryAllByRole('button')).toEqual([])
    expect(screen.queryByRole('button', { name: /Lưu|Xoá|Cập nhật|Mở bản vẽ/ })).toBeNull()
  })

  it('lists the plan zones with their colour, item, step, drawing, dates, zone count and live m²', async () => {
    role.value = 'contractor'
    renderTab()
    await waitFor(() => expect(rowsOf(cardOf('Zone kế hoạch'))).toHaveLength(1))
    const zones = cardOf('Zone kế hoạch')
    expect(headers(zones)).toEqual([
      'Tên zone kế hoạch', 'Hạng mục', 'Bước', 'Bản vẽ', 'Bắt đầu', 'Kết thúc', 'Số zone', 'Diện tích (m²)',
    ])
    expect(cells(rowsOf(zones)[0])).toEqual([
      'Khu A', '1.1.1 Structure', 'Lớp 3', 'Mặt bằng tầng 1', '12/12/2026', '16/12/2026', '3', '400,00',
    ])
    // The first palette colour no step of Structure wears.
    expect(zones.querySelector('[data-testid="plan-zone-color"]')?.getAttribute('data-color')).toBe('#eb2f96')
    expect(keyFactTexts(zones)).toEqual(['1 zone kế hoạch'])
  })

  it('empty: «Chưa có kế hoạch» and «Chưa có zone kế hoạch»', async () => {
    role.value = 'viewer'
    api.loadPlanSlice.mockResolvedValue({ plans: [], planZones: [] })
    renderTab()
    expect(await screen.findByText('Chưa có kế hoạch')).toBeInTheDocument()
    expect(screen.getByText('Chưa có zone kế hoạch')).toBeInTheDocument()
  })

  it('a failed read says so in the first card', async () => {
    api.loadPlanSlice.mockRejectedValue(new Error('Mất kết nối'))
    renderTab()
    expect(await screen.findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
    expect(screen.queryByTestId('stage-plan-table')).toBeNull()
  })

  it('admin: «Mở bản vẽ» opens the drawing editor in its Kế hoạch mode', async () => {
    renderTab()
    await waitFor(() => expect(rowsOf(cardOf('Zone kế hoạch'))).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Mở bản vẽ' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/goi-thau/pk-rp/cau-hinh/ban-ve/dr-1?che-do=ke-hoach')
  })

  it('admin: deletes a plan zone after a confirmation that says what stays', async () => {
    renderTab()
    await waitFor(() => expect(rowsOf(cardOf('Zone kế hoạch'))).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Xoá zone kế hoạch' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Xoá zone kế hoạch «Khu A»?')).toBeInTheDocument()
    const list = within(dialog.getByRole('list', { name: 'Hệ quả' }))
    expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Tiến độ đã ghi của các zone không đổi', 'Không hoàn tác được',
    ])
    const reads = api.loadPlanSlice.mock.calls.length
    await userEvent.click(dialog.getByRole('button', { name: 'Xoá zone kế hoạch' }))
    await waitFor(() => expect(api.deletePlanZone).toHaveBeenCalledWith('pz-a'))
    expect(await screen.findByText('Đã xoá zone kế hoạch')).toBeInTheDocument()
    await waitFor(() => expect(api.loadPlanSlice).toHaveBeenCalledTimes(reads + 1))
  })

  it('admin: «Cập nhật cả zone kế hoạch lên lớp này» sends the zones below the step, then reads the package', async () => {
    renderTab()
    await waitFor(() => expect(rowsOf(cardOf('Zone kế hoạch'))).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Cập nhật cả zone kế hoạch lên lớp này' }))
    const dialog = within(await screen.findByRole('dialog'))
    // The package is read again as the dialog opens; the count comes from that read.
    await dialog.findByRole('list', { name: 'Hệ quả' })
    expect(reload).toHaveBeenCalledTimes(1)
    await userEvent.click(dialog.getByRole('button', { name: 'Cập nhật' }))
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledWith({
      zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s3', workDate: '2026-12-14', note: '',
    }))
    // And again after the write.
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2))
  })
})
