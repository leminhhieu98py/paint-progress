import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_ITEMS } from './__fixtures__/dailyRp'
import {
  WEIGHT_TOLERANCE, buildItemTree, canAddChild, flattenTree, itemFacts, itemLabel, leafNodes, siblingGroups,
  sumOverLeaves,
} from './tree'
import type { GtItem } from './types'

const item = (over: Partial<GtItem> & Pick<GtItem, 'id'>): GtItem => ({
  packageId: 'p', parentId: null, seq: 1, name: over.id, weight: 1, level: 1, mode: null, drawingId: null, areaM2: null,
  ...over,
})

describe('buildItemTree', () => {
  it('nests by parent, orders siblings by (seq, id) and numbers STT from position', () => {
    const tree = buildItemTree(RP_ITEMS)
    expect(flattenTree(tree).map((n) => [n.stt, n.item.name, n.isLeaf])).toEqual([
      ['1', 'DailyRP', false],
      ['1.1', 'Structure & Truss Row', false],
      ['1.1.1', 'Structure', true],
      ['1.1.2', 'Truss Row', true],
      ['1.2', 'Floor CD', true],
    ])
  })

  it('breaks a seq tie by id and numbers from position, not seq', () => {
    const tree = buildItemTree([item({ id: 'b', seq: 5 }), item({ id: 'a', seq: 5 }), item({ id: 'c', seq: 9 })])
    expect(tree.map((n) => [n.stt, n.item.id])).toEqual([['1', 'a'], ['2', 'b'], ['3', 'c']])
  })

  it('treats an item without a mode as a group even with no child (R-GROUP)', () => {
    const [group, leaf] = buildItemTree([item({ id: 'g', seq: 1 }), item({ id: 'l', seq: 2, mode: 'zones' })])
    expect(group.isLeaf).toBe(false)
    expect(group.children).toEqual([])
    expect(leaf.isLeaf).toBe(true)
  })
})

describe('flattenTree / leafNodes / itemLabel', () => {
  it('lists leaves in pre-order and labels them "<stt> <name>"', () => {
    const tree = buildItemTree(RP_ITEMS)
    expect(leafNodes(tree).map(itemLabel)).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD'])
  })
})

describe('sumOverLeaves', () => {
  it('sums a per-leaf figure up every group and the package, a leaf absent reading 0', () => {
    const tree = buildItemTree(RP_ITEMS)
    const { byItem, total } = sumOverLeaves(tree, new Map([['it-struct', 0.1], ['it-floor', 0.2]]))
    expect(byItem.get('it-struct')).toBe(0.1)
    expect(byItem.get('it-truss')).toBe(0)
    expect(byItem.get('it-11')).toBe(0.1)
    expect(byItem.get('it-floor')).toBe(0.2)
    // Unrounded: the package adds its leaves, 0,1 + 0,2 as the float it is.
    expect(byItem.get('it-root')).toBe(0.1 + 0.2)
    expect(total).toBe(0.1 + 0.2)
  })

  it('reads 0 on a group without a child and on an empty tree', () => {
    const { byItem, total } = sumOverLeaves(buildItemTree([item({ id: 'g' })]), new Map([['g', 5]]))
    expect(byItem.get('g')).toBe(0)
    expect(total).toBe(0)
    expect(sumOverLeaves([], new Map()).total).toBe(0)
  })
})

describe('siblingGroups (GT-CALC-3, GT-CFG-2)', () => {
  it('sums each sibling set and flags the ones off 100%', () => {
    const groups = siblingGroups([
      ...RP_ITEMS,
      item({ id: 'x1', parentId: 'it-floor-group', seq: 1, weight: 0.3 }),
      item({ id: 'x2', parentId: 'it-floor-group', seq: 2, weight: 0.3 }),
    ])
    const byParent = new Map(groups.map((g) => [g.parentId, g]))
    expect(byParent.get(null)).toEqual({ parentId: null, sum: 1, balanced: true, itemIds: ['it-root'] })
    expect(byParent.get('it-root')?.itemIds).toEqual(['it-11', 'it-floor'])
    expect(byParent.get('it-root')?.balanced).toBe(true)
    expect(byParent.get('it-11')?.sum).toBeCloseTo(1, 12)
    expect(byParent.get('it-floor-group')).toMatchObject({ sum: 0.6, balanced: false, itemIds: ['x1', 'x2'] })
  })

  it('accepts a sum within the tolerance', () => {
    expect(WEIGHT_TOLERANCE).toBe(0.000001)
    const [g] = siblingGroups([item({ id: 'a', weight: 0.333333 }), item({ id: 'b', seq: 2, weight: 0.666667 })])
    expect(g.balanced).toBe(true)
    const [h] = siblingGroups([item({ id: 'a', weight: 0.333333 }), item({ id: 'b', seq: 2, weight: 0.666665 })])
    expect(h.balanced).toBe(false)
  })
})

describe('itemFacts / canAddChild', () => {
  it('counts children, zones, steps and progress (undone events included, CR-16)', () => {
    const facts = itemFacts(DAILY_RP)
    expect(facts.get('it-root')).toEqual({ hasChildren: true, zoneCount: 0, stepCount: 0, hasProgress: false })
    expect(facts.get('it-struct')).toEqual({ hasChildren: false, zoneCount: 4, stepCount: 5, hasProgress: true })
    expect(facts.get('it-floor')).toEqual({ hasChildren: false, zoneCount: 1, stepCount: 5, hasProgress: true })
    // T2's only event is undone; the item still has progress through T1, and
    // an item whose only event is undone keeps it too.
    const onlyUndone = itemFacts({ ...DAILY_RP, zoneEvents: DAILY_RP.zoneEvents.filter((e) => e.id === 7) })
    expect(onlyUndone.get('it-truss')?.hasProgress).toBe(true)
  })

  it('adds a child only below level 4 to an item with no zone, step or progress', () => {
    const facts = itemFacts(DAILY_RP)
    const byId = new Map(RP_ITEMS.map((i) => [i.id, i]))
    expect(canAddChild(byId.get('it-root')!, facts)).toBe(true)
    expect(canAddChild(byId.get('it-11')!, facts)).toBe(true)
    expect(canAddChild(byId.get('it-struct')!, facts)).toBe(false)
    expect(canAddChild(item({ id: 'deep', level: 4 }), facts)).toBe(false)
    expect(canAddChild(item({ id: 'fresh', level: 3 }), facts)).toBe(true)
    const stepped = itemFacts({ items: [item({ id: 's', mode: 'zones' })], steps: [], zones: [], zoneEvents: [], pctEvents: [] })
    expect(canAddChild(item({ id: 's', mode: 'zones' }), stepped)).toBe(true)
  })
})
