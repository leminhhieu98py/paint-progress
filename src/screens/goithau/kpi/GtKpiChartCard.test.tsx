import { screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_PLAN_ZONES, RP_PLANS } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPlanSlice } from '../../../domain/goithau/types'
import type { KpiDay } from '../../../domain/kpi'
import { keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { KPI_COLOR_DEFAULTS } from '../../../theme/kpiColors'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import GtKpiChartCard from './GtKpiChartCard'

vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'u', fullName: 'U', role: 'viewer', active: true } }),
}))
const api = vi.hoisted(() => ({ loadPlanSlice: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  loadPlanSlice: (p: string) => api.loadPlanSlice(p),
}))
const charts = vi.hoisted(() => ({ props: [] as Array<{ data: KpiDay[]; colors?: unknown }> }))
vi.mock('../../dashboard/charts', () => ({
  KpiComboChart: (props: { data: KpiDay[]; colors?: unknown }) => {
    charts.props.push(props)
    return <div data-testid="kpi-chart" />
  },
}))

const SLICE: GtPlanSlice = { plans: RP_PLANS, planZones: RP_PLAN_ZONES }

function renderCard(ui: ReactNode) {
  return renderApp(
    <GtPackageContext.Provider value={{ data: DAILY_RP, urls: {}, ...derivePackage(DAILY_RP), reload: vi.fn() }}>
      {ui}
    </GtPackageContext.Provider>,
  )
}

const card = () => screen.getByRole('heading', { name: 'KPI kế hoạch so với thực hiện' }).closest('section') as HTMLElement

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-15T03:00:00Z'))
  charts.props = []
  api.loadPlanSlice.mockReset().mockResolvedValue(SLICE)
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('GtKpiChartCard (R8-KPI, for Tổng quan)', () => {
  it('reads its own plan slice and, without a scope select, shows the package', async () => {
    renderCard(<GtKpiChartCard scopeSelect={false} />)
    await screen.findByTestId('kpi-chart')
    expect(api.loadPlanSlice).toHaveBeenCalledWith('pk-rp')
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('search')).toBeNull()
    expect(screen.getByTestId('kpi-chart-title')).toHaveTextContent('Cả gói')
    expect(keyFactTexts(card())).toEqual(['kế hoạch đến hôm nay 26,08%', 'thực hiện 53,04%', 'chênh lệch +26,96 điểm'])
    expect(charts.props.at(-1)?.colors).toEqual({ plan: KPI_COLOR_DEFAULTS.plan, actual: KPI_COLOR_DEFAULTS.actual })
  })

  it('offers the scope select when asked', async () => {
    renderCard(<GtKpiChartCard scopeSelect />)
    await screen.findByTestId('kpi-chart')
    expect(screen.getByRole('combobox', { name: 'Phạm vi' })).toBeInTheDocument()
  })

  it('reads nothing itself when its page hands it the plans', async () => {
    renderCard(<GtKpiChartCard scopeSelect plans={{ data: SLICE, error: null }} />)
    await screen.findByTestId('kpi-chart')
    expect(api.loadPlanSlice).not.toHaveBeenCalled()
  })
})
