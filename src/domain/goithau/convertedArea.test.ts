import { describe, expect, it } from 'vitest'
import { DAILY_RP } from './__fixtures__/dailyRp'
import { convertedByItem } from './convertedArea'
import { leafProgressOf } from './progress'
import { buildItemTree, leafNodes } from './tree'

describe('convertedByItem (GT-CALC-6 per item)', () => {
  it('gives a leaf its own m² quy đổi and a group the sum of the leaves under it', () => {
    const nodes = buildItemTree(DAILY_RP.items)
    const leaves = new Map(leafNodes(nodes).map((n) => [n.item.id, leafProgressOf(n, DAILY_RP)]))
    const out = convertedByItem(nodes, leaves)
    expect(out.get('it-struct')).toBeCloseTo(275, 9)
    expect(out.get('it-truss')).toBeCloseTo(27.5, 9)
    expect(out.get('it-floor')).toBeCloseTo(2430, 9)
    expect(out.get('it-11')).toBeCloseTo(302.5, 9)
    expect(out.get('it-root')).toBeCloseTo(2732.5, 9)
  })

  it('reads a leaf without figures and a group without children as 0', () => {
    const items = [
      { ...DAILY_RP.items[1], id: 'g', mode: null },
      { ...DAILY_RP.items[1], id: 'l', parentId: 'g', mode: 'zones' as const },
    ]
    const out = convertedByItem(buildItemTree(items), new Map())
    expect(out.get('l')).toBe(0)
    expect(out.get('g')).toBe(0)
    expect(convertedByItem(buildItemTree([{ ...DAILY_RP.items[1], id: 'e', mode: null }]), new Map()).get('e')).toBe(0)
  })
})
