import { describe, expect, it } from 'vitest'
import { palette } from '../../theme'
import { KPI_COLOR_DEFAULTS } from '../../theme/kpiColors'
import { GT_ROLE_PALETTE, gtKpiColors, roleColorOf, roleDefaultColor } from './colors'

describe('GT_ROLE_PALETTE / roleDefaultColor (R8-MP-4, contract-rel5 §2.1)', () => {
  it('is the categorical palette lowercased, as gt_role_default_color holds it', () => {
    expect(GT_ROLE_PALETTE).toEqual(palette.categorical.map((c) => c.toLowerCase()))
    expect(GT_ROLE_PALETTE).toEqual(['#0a8175', '#88690b', '#2563eb', '#8f1d21', '#a13a97', '#d22766', '#cf813a', '#1e9dd1'])
  })

  it('takes index (seq − 1) % 8, wrapping past eight', () => {
    expect(roleDefaultColor(1)).toBe('#0a8175')
    expect(roleDefaultColor(8)).toBe('#1e9dd1')
    expect(roleDefaultColor(9)).toBe('#0a8175')
    expect(roleDefaultColor(14)).toBe('#d22766')
  })

  it('reads a role’s stored colour, else the default of its seq', () => {
    expect(roleColorOf({ seq: 3, color: '#123abc' })).toBe('#123abc')
    expect(roleColorOf({ seq: 3 })).toBe('#2563eb')
  })
})

describe('gtKpiColors (R8-KPI-4)', () => {
  it('takes the stored pair, else the defaults the caller passes', () => {
    expect(gtKpiColors({ kpiPlanColor: '#111111', kpiActualColor: '#222222' }, KPI_COLOR_DEFAULTS))
      .toEqual({ plan: '#111111', actual: '#222222' })
    expect(gtKpiColors({ kpiPlanColor: null, kpiActualColor: '#222222' }, KPI_COLOR_DEFAULTS))
      .toEqual({ plan: '#8698AA', actual: '#222222' })
    expect(gtKpiColors({}, { plan: '#aaaaaa', actual: '#bbbbbb' })).toEqual({ plan: '#aaaaaa', actual: '#bbbbbb' })
  })
})
