import { describe, expect, it } from 'vitest'
import type { MeshCell } from '../types'
import { nextZoneCode, readingOrder, renumberCodes } from './zoneCodes'

const cell = (code: string, x: number, y: number, w = 0.1, h = 0.1): MeshCell => ({ code, x, y, w, h, areaM2: 0 })

describe('readingOrder', () => {
  it('reads rows top to bottom, each left to right, tolerating a ragged row', () => {
    const cells = [
      cell('d', 0.3, 0.32), cell('b', 0.2, 0.02), cell('a', 0.0, 0.0), cell('c', 0.0, 0.3), cell('e', 0.45, 0.0, 0.1, 0.12),
    ]
    expect(readingOrder(cells).map((c) => c.code)).toEqual(['a', 'b', 'e', 'c', 'd'])
  })

  it('starts a new row once the centres are half the smaller height apart', () => {
    expect(readingOrder([cell('low', 0, 0.05), cell('high', 0.5, 0)]).map((c) => c.code)).toEqual(['high', 'low'])
    expect(readingOrder([cell('right', 0.5, 0.049), cell('left', 0, 0)]).map((c) => c.code)).toEqual(['left', 'right'])
  })
})

describe('renumberCodes (GT-DRW-2)', () => {
  it('renames the chosen zones <prefix>1..n in reading order and keeps the others', () => {
    const cells = [cell('x', 0.5, 0), cell('y', 0, 0), cell('keep', 0, 0.5), cell('z', 0, 0.3)]
    const out = renumberCodes(cells, ['x', 'y', 'z'], 'A')
    expect(out.map((c) => c.code)).toEqual(['A2', 'A1', 'keep', 'A3'])
    expect(out[0]).toMatchObject({ x: 0.5, y: 0 })
  })

  it('refuses a new code an unchosen zone already has (case-insensitive)', () => {
    const cells = [cell('x', 0, 0), cell('y', 0.5, 0), cell('a2', 0, 0.5)]
    expect(() => renumberCodes(cells, ['x', 'y'], 'A')).toThrow('Mã zone «A2» bị trùng')
    expect(renumberCodes(cells, ['x', 'y', 'a2'], 'A').map((c) => c.code)).toEqual(['A1', 'A2', 'A3'])
  })
})

describe('nextZoneCode', () => {
  it('is the prefix and one past the highest number', () => {
    expect(nextZoneCode([])).toBe('Z1')
    expect(nextZoneCode([cell('Z1', 0, 0), cell('z9', 0, 0), cell('Z10a', 0, 0), cell('B20', 0, 0)])).toBe('Z10')
    expect(nextZoneCode([cell('B20', 0, 0)], 'B')).toBe('B21')
  })
})
