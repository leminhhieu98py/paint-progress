import { describe, expect, it } from 'vitest'
import { prorateItemZones } from './zoneAreas'
import type { GtEditorZone } from './types'

const zone = (code: string, itemId: string | null, w: number, areaM2 = 0, areaManual = false): GtEditorZone => ({
  id: null, code, x: 0, y: 0, w, h: 0.1, areaM2, itemId, areaManual, locked: false,
})

describe('prorateItemZones (GT-DRW-6)', () => {
  it('shares the total minus the typed areas across the item’s other zones by drawn area, to 2 decimals', () => {
    const zones = [
      zone('A', 'i1', 0.1), zone('B', 'i1', 0.2), zone('M', 'i1', 0.5, 40, true), zone('C', 'i1', 0.3),
      zone('X', 'i2', 0.4, 7), zone('U', null, 0.4, 3),
    ]
    const out = prorateItemZones(zones, 'i1', 100)
    expect(out.map((z) => [z.code, z.areaM2])).toEqual([
      ['A', 10], ['B', 20], ['M', 40], ['C', 30], ['X', 7], ['U', 3],
    ])
  })

  it('shares by the shape of a zone drawn free, not by its box', () => {
    const half: GtEditorZone = { ...zone('A', 'i', 0.2), poly: [[0, 0], [0.2, 0], [0, 0.1]] }
    expect(prorateItemZones([half, zone('B', 'i', 0.1)], 'i', 100).map((z) => z.areaM2)).toEqual([50, 50])
  })

  it('rounds so the shares add up to the remainder exactly', () => {
    const out = prorateItemZones([zone('A', 'i', 0.1), zone('B', 'i', 0.1), zone('C', 'i', 0.1)], 'i', 100)
    expect(out.map((z) => z.areaM2)).toEqual([33.34, 33.33, 33.33])
  })

  it('refuses a total below the typed areas', () => {
    expect(() => prorateItemZones([zone('A', 'i', 0.1), zone('M', 'i', 0.1, 50, true)], 'i', 49.99))
      .toThrow('Tổng m² nhỏ hơn diện tích các zone nhập tay')
    expect(prorateItemZones([zone('A', 'i', 0.1), zone('M', 'i', 0.1, 50, true)], 'i', 50).map((z) => z.areaM2)).toEqual([0, 50])
  })
})
