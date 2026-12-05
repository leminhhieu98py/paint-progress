import { describe, expect, it } from 'vitest'
import { compareVt } from './vtCompare'

describe('compareVt', () => {
  it('orders Vietnamese text numerically, case- and accent-blind', () => {
    expect(['VT10', 'vt2', 'Đá', 'Da', 'VT1'].sort(compareVt)).toEqual(['Da', 'Đá', 'VT1', 'vt2', 'VT10'])
    expect(compareVt('Sò', 'so')).toBe(0)
    expect(compareVt('SƠN', 'sơn')).toBe(0)
  })
})
