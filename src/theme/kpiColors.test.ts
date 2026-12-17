import { describe, expect, it } from 'vitest'
import { KPI_COLOR_DEFAULTS as DASHBOARD_DEFAULTS } from '../screens/dashboard/kpiColors'
import { KPI_COLOR_DEFAULTS } from './kpiColors'

describe('KPI_COLOR_DEFAULTS (theme)', () => {
  it('holds the plan grey and the actual accent', () => {
    expect(KPI_COLOR_DEFAULTS).toEqual({ plan: '#8698AA', actual: '#0A8175' })
  })

  it('is what the dashboard module re-exports', () => {
    expect(DASHBOARD_DEFAULTS).toBe(KPI_COLOR_DEFAULTS)
  })
})
