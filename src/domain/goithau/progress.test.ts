import { describe, expect, it } from 'vitest'
import { computeDeckProgress } from '../progress'
import { DAILY_RP, RP_ITEMS, RP_STATES, RP_STEPS, RP_ZONES } from './__fixtures__/dailyRp'
import { stepsToStages, zoneToCell } from './mapping'
import {
  convertedM2, leafProgressOf, packageProgress, packageProgressById, percentLeafProgress, percentPseudoCells,
  treeProgress, zonesLeafProgress, type LeafProgress,
} from './progress'
import { buildItemTree, leafNodes } from './tree'
import type { GtItem, GtProgressInputs } from './types'

const byId = new Map(RP_ITEMS.map((i) => [i.id, i]))
const stepsOf = (itemId: string) => RP_STEPS.filter((s) => s.itemId === itemId)
const zonesOf = (itemId: string) => RP_ZONES.filter((z) => z.itemId === itemId)
const states = new Map(RP_STATES.map((s) => [s.zoneId, s]))
const FLOOR_PCTS = { 'st-f1': 80, 'st-f2': 60, 'st-f3': 40, 'st-f4': 20 }

function rpLeaves(): Map<string, LeafProgress> {
  const tree = buildItemTree(DAILY_RP.items)
  return new Map(leafNodes(tree).map((n) => [n.item.id, leafProgressOf(n, DAILY_RP)]))
}

describe('zonesLeafProgress (GT-CALC-1)', () => {
  it('works the DailyRP Structure and Truss Row leaves by hand', () => {
    const structure = zonesLeafProgress(byId.get('it-struct')!, stepsOf('it-struct'), zonesOf('it-struct'), states)
    expect(structure.mode).toBe('zones')
    expect(structure.areaM2).toBe(500)
    expect(structure.stages.map((s) => s.cumulativeAreaM2)).toEqual([400, 300, 300, 100, 100])
    expect(structure.progress).toBeCloseTo(0.55, 12)
    expect(structure.convertedM2).toBeCloseTo(275, 9)
    expect(structure.cells).toHaveLength(4)

    const truss = zonesLeafProgress(byId.get('it-truss')!, stepsOf('it-truss'), zonesOf('it-truss'), states)
    expect(truss.stages.map((s) => s.cumulativeAreaM2)).toEqual([50, 50, 0, 0, 0])
    expect(truss.progress).toBeCloseTo(0.275, 12)
    expect(truss.convertedM2).toBeCloseTo(27.5, 9)
  })

  it('equals computeDeckProgress on the mapped deck', () => {
    const item = byId.get('it-struct')!
    const zones = zonesOf('it-struct')
    const leaf = zonesLeafProgress(item, stepsOf('it-struct'), zones, states)
    const deck = computeDeckProgress(
      { id: item.id, code: '', name: item.name, totalAreaM2: 500, cells: zones.map((z) => zoneToCell(z, states.get(z.id))) },
      stepsToStages(stepsOf('it-struct')),
    )
    expect(leaf.progress).toBe(deck.progress)
    expect(leaf.stages).toEqual(deck.stages)
  })

  it('is 0 with no zones', () => {
    const leaf = zonesLeafProgress(byId.get('it-struct')!, stepsOf('it-struct'), [], states)
    expect(leaf).toMatchObject({ areaM2: 0, progress: 0, convertedM2: 0, cells: [] })
  })
})

describe('percentLeafProgress (GT-CALC-2, R-PCT)', () => {
  it('works the DailyRP Floor CD leaf by hand', () => {
    const floor = percentLeafProgress(byId.get('it-floor')!, stepsOf('it-floor'), FLOOR_PCTS)
    expect(floor.mode).toBe('percent')
    expect(floor.areaM2).toBe(4500)
    expect(floor.stages.map((s) => s.ratio)).toEqual([0.8, 0.6, 0.4, 0.2, 0])
    expect(floor.stages.map((s) => s.cumulativeAreaM2)).toEqual([3600, 2700, 1800, 900, 0])
    expect(floor.progress).toBeCloseTo(0.54, 12)
    expect(floor.convertedM2).toBeCloseTo(2430, 9)
  })

  it('keeps the progress when the area is 0 or unknown (independent of area)', () => {
    const noArea = percentLeafProgress({ ...byId.get('it-floor')!, areaM2: null }, stepsOf('it-floor'), FLOOR_PCTS)
    expect(noArea.progress).toBeCloseTo(0.54, 12)
    expect(noArea.areaM2).toBe(0)
    expect(noArea.convertedM2).toBe(0)
    expect(noArea.stages.map((s) => s.cumulativeAreaM2)).toEqual([0, 0, 0, 0, 0])
    expect(noArea.cells).toEqual([])
  })

  it('reads a step without a row as 0%', () => {
    expect(percentLeafProgress(byId.get('it-floor')!, stepsOf('it-floor'), {}).progress).toBe(0)
  })
})

describe('percentPseudoCells (R-PCT)', () => {
  it('partitions the area by p_k − p_{k+1} plus the not-started rest, dropping empty parts', () => {
    const cells = percentPseudoCells('it-floor', 4500, stepsOf('it-floor'), FLOOR_PCTS)
    expect(cells.map((c) => [c.id, c.stageId, c.areaM2])).toEqual([
      ['it-floor:st-f1', 'st-f1', 900],
      ['it-floor:st-f2', 'st-f2', 900],
      ['it-floor:st-f3', 'st-f3', 900],
      ['it-floor:st-f4', 'st-f4', 900],
      ['it-floor:none', null, 900],
    ])
    expect(cells[0]).toMatchObject({ code: 'it-floor:st-f1', x: 0, y: 0, w: 0, h: 0 })
    expect(cells.reduce((s, c) => s + c.areaM2, 0)).toBeCloseTo(4500, 9)
  })

  it('sums to the area and gives computeDeckProgress the same figures', () => {
    const pcts = { 'st-f1': 100, 'st-f2': 100, 'st-f3': 37.5, 'st-f4': 12.25, 'st-f5': 0 }
    const cells = percentPseudoCells('it-floor', 1234.56, stepsOf('it-floor'), pcts)
    expect(cells.map((c) => c.stageId)).toEqual(['st-f2', 'st-f3', 'st-f4'])
    expect(cells.reduce((s, c) => s + c.areaM2, 0)).toBeCloseTo(1234.56, 9)
    const deck = computeDeckProgress(
      { id: 'd', code: '', name: '', totalAreaM2: 1234.56, cells }, stepsToStages(stepsOf('it-floor')),
    )
    const direct = percentLeafProgress({ ...byId.get('it-floor')!, areaM2: 1234.56 }, stepsOf('it-floor'), pcts)
    expect(deck.progress).toBeCloseTo(direct.progress, 12)
    deck.stages.forEach((s, i) => expect(s.cumulativeAreaM2).toBeCloseTo(direct.stages[i].cumulativeAreaM2, 9))
  })

  it('is one not-started cell at 0% and none at area 0', () => {
    expect(percentPseudoCells('i', 10, stepsOf('it-floor'), {}).map((c) => [c.id, c.areaM2])).toEqual([['i:none', 10]])
    expect(percentPseudoCells('i', 0, stepsOf('it-floor'), FLOOR_PCTS)).toEqual([])
  })
})

describe('leafProgressOf / treeProgress / packageProgress / convertedM2 (AC-3)', () => {
  it('rolls the DailyRP leaves up to 1.1, 1.2, the root and the package', () => {
    const tree = buildItemTree(DAILY_RP.items)
    const leaves = rpLeaves()
    const progress = treeProgress(tree, leaves)
    expect(progress.get('it-struct')).toBeCloseTo(0.55, 12)
    expect(progress.get('it-truss')).toBeCloseTo(0.275, 12)
    expect(progress.get('it-11')).toBeCloseTo(0.5225, 12)
    expect(progress.get('it-floor')).toBeCloseTo(0.54, 12)
    expect(progress.get('it-root')).toBeCloseTo(0.530375, 12)
    expect(packageProgress(tree, leaves)).toBeCloseTo(0.530375, 12)
    expect(convertedM2(leaves.values())).toBeCloseTo(2732.5, 9)
  })

  it('dispatches by mode and only reads the leaf’s own zones and steps', () => {
    const tree = buildItemTree(DAILY_RP.items)
    const [structure, truss, floor] = leafNodes(tree).map((n) => leafProgressOf(n, DAILY_RP))
    expect(structure.cells.map((c) => c.code)).toEqual(['S1', 'S2', 'S3', 'S4'])
    expect(truss.areaM2).toBe(100)
    expect(floor.mode).toBe('percent')
    expect(floor.cells.every((c) => c.id.startsWith('it-floor:'))).toBe(true)
  })

  it('counts an empty group as 0', () => {
    const group: GtItem = { ...byId.get('it-root')!, id: 'g2', seq: 2, weight: 0.5 }
    const items = [...DAILY_RP.items.map((i) => (i.id === 'it-root' ? { ...i, weight: 0.5 } : i)), group]
    const tree = buildItemTree(items)
    const progress = treeProgress(tree, rpLeaves())
    expect(progress.get('g2')).toBe(0)
    expect(packageProgress(tree, rpLeaves())).toBeCloseTo(0.5 * 0.530375, 12)
  })
})

describe('packageProgressById', () => {
  it('computes every package of the inputs separately', () => {
    const other: GtProgressInputs = {
      items: [{ ...byId.get('it-floor')!, id: 'o-1', packageId: 'pk-2', parentId: null, level: 1, weight: 1 }],
      steps: stepsOf('it-floor').map((s) => ({ ...s, id: `o-${s.id}`, itemId: 'o-1', packageId: 'pk-2' })),
      zones: [],
      states: [],
      pcts: [{ itemId: 'o-1', stepId: 'o-st-f1', packageId: 'pk-2', pct: 50, workDate: '2026-12-01', updatedAt: '', updatedByName: null }],
    }
    const inputs: GtProgressInputs = {
      items: [...DAILY_RP.items, ...other.items],
      steps: [...DAILY_RP.steps, ...other.steps],
      zones: DAILY_RP.zones,
      states: DAILY_RP.states,
      pcts: [...DAILY_RP.pcts, ...other.pcts],
    }
    const byPackage = packageProgressById(inputs)
    expect(byPackage.get('pk-rp')).toBeCloseTo(0.530375, 12)
    expect(byPackage.get('pk-2')).toBeCloseTo(0.2, 12)
    expect(byPackage.size).toBe(2)
  })
})
