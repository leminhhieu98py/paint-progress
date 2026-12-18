import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_PLANS, RP_PLAN_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { planTableRows } from '../../../domain/goithau/plan'
import type { GtPlanSlice } from '../../../domain/goithau/types'
import { keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import type { StagePlanRow, StagePlanTableCopy, StagePlanWindow } from '../../kpi/StagePlanTable'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { PlanStepsCard } from './PlanStepsCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ savePlan: vi.fn(), clearPlanArea: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  savePlan: (input: unknown) => api.savePlan(input),
  clearPlanArea: (stepId: string) => api.clearPlanArea(stepId),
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
// The main module's table has its own suite (T25); here only what the card hands it.
const table = vi.hoisted(() => ({ props: null as PlanTableProps | null }))
vi.mock('../../kpi/StagePlanTable', () => ({
  StagePlanTable: (props: PlanTableProps) => {
    table.props = props
    return <div data-testid="stage-plan-table">{props.saving ? 'saving' : 'idle'}</div>
  },
}))

const reload = vi.fn()
const SLICE: GtPlanSlice = { plans: RP_PLANS, planZones: RP_PLAN_ZONES }

function renderCard(slice: GtPlanSlice | null = SLICE, error: string | null = null) {
  return renderApp(
    <GtPackageContext.Provider value={{ data: DAILY_RP, urls: {}, ...derivePackage(DAILY_RP), reload: vi.fn() }}>
      <PlanStepsCard slice={slice} error={error} reload={reload} />
    </GtPackageContext.Provider>,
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
  api.savePlan.mockResolvedValue('pl-new')
  api.clearPlanArea.mockResolvedValue(undefined)
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('PlanStepsCard (GT-PLAN-1, R8-KPI-1)', () => {
  it('admin: hands StagePlanTable the package\'s rows in Gói thầu words', () => {
    renderCard()
    expect(screen.getByTestId('stage-plan-table')).toBeInTheDocument()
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

  it('admin: the computed area is the leaf\'s area less the step\'s work before the start day (CR3-6)', () => {
    renderCard()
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
    renderCard()
    await table.props!.onSave(rowOf('st-t1'), { startDate: '2026-12-11', endDate: '2027-02-05', plannedAreaM2: null })
    expect(api.savePlan).toHaveBeenCalledWith({
      stepId: 'st-t1', startDate: '2026-12-11', endDate: '2027-02-05', plannedAreaM2: null,
    })
    expect(await screen.findByText('Đã lưu kế hoạch')).toBeInTheDocument()
    expect(await screen.findByText('Kế hoạch kết thúc sau ngày kết thúc gói (31/01/2027)')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('admin: no warning inside the package; a refusal is said as the server words it', async () => {
    renderCard()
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
    renderCard()
    const w = { startDate: '2026-12-11', endDate: '2026-12-20', plannedAreaM2: null }
    const first = table.props!.onSave(rowOf('st-s2'), w)
    await waitFor(() => expect(screen.getByTestId('stage-plan-table')).toHaveTextContent('saving'))
    await table.props!.onSave(rowOf('st-s2'), w)
    answer('pl-new')
    await first
    expect(api.savePlan).toHaveBeenCalledTimes(1)
  })

  it('admin: «Tự động tính» clears a stored typed area; a step with nothing stored calls nothing', async () => {
    renderCard()
    await table.props!.onClearArea('st-s1')
    expect(api.clearPlanArea).toHaveBeenCalledWith('st-s1')
    expect(await screen.findByText('Đã chuyển về tự động tính')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
    // Lớp 2 has no plan, Truss Lớp 1's area is already automatic: only the draft resets.
    await table.props!.onClearArea('st-s2')
    await table.props!.onClearArea('st-t1')
    expect(api.clearPlanArea).toHaveBeenCalledTimes(1)
  })

  it.each(['contractor', 'gs', 'viewer', 'storekeeper'] as Role[])('%s at 390 px: reads the plans, no plan controls (AC-9)', (who) => {
    restore()
    restore = setViewport(390)
    role.value = who
    renderCard()
    const plans = cardOf('Kế hoạch theo bước')
    expect(rowsOf(plans)).toHaveLength(3)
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
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('empty for a reader: «Chưa có kế hoạch»', () => {
    role.value = 'viewer'
    renderCard({ plans: [], planZones: [] })
    expect(screen.getByText('Chưa có kế hoạch')).toBeInTheDocument()
  })

  it('spins in the card while the plans are read; a failed read leaves the card out (the KPI card says it)', () => {
    const { unmount } = renderCard(null)
    expect(cardOf('Kế hoạch theo bước').querySelector('.ant-spin')).not.toBeNull()
    unmount()
    renderCard(null, 'Mất kết nối')
    expect(screen.queryByRole('heading', { name: 'Kế hoạch theo bước' })).toBeNull()
    expect(screen.queryByTestId('stage-plan-table')).toBeNull()
    expect(screen.queryByText('Mất kết nối')).toBeNull()
  })
})
