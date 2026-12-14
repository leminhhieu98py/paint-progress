import { computeDeckProgress } from '../progress'
import type { Cell, StageProgress } from '../types'
import { stepsToStages, zoneToCell } from './mapping'
import { buildItemTree, leafNodes, type GtItemNode } from './tree'
import type { GtItem, GtItemMode, GtProgressInputs, GtStep, GtZone, GtZoneState } from './types'

/**
 * Progress of a package (GT-CALC-1..3, 6), on the main module's maths: a
 * zones leaf is a deck whose cells are its zones (computeDeckProgress as is);
 * a percent leaf is the same shape built from its entered percentages
 * (R-PCT), so StageRollupCard and buildStageSlices take either.
 */

export interface LeafProgress {
  itemId: string
  mode: GtItemMode
  /** Σ zone areas (zones), the item's own area (percent; 0 when unknown). */
  areaM2: number
  /** 0..1. */
  progress: number
  stages: StageProgress[]
  /** m² quy đổi, Σ wᵢ·Aᵢ (GT-CALC-6). */
  convertedM2: number
  /** The zones as cells, or the percent pseudo-cells. */
  cells: Cell[]
}

const weighted = (stages: StageProgress[]): number =>
  stages.reduce((sum, sp) => sum + sp.stage.weight * sp.cumulativeAreaM2, 0)

/** GT-CALC-1: `computeDeckProgress` over the item's zones, the deck area being their sum. */
export function zonesLeafProgress(
  item: GtItem,
  steps: GtStep[],
  zones: GtZone[],
  states: Map<string, GtZoneState>,
): LeafProgress {
  const cells = zones.map((z) => zoneToCell(z, states.get(z.id)))
  const areaM2 = zones.reduce((sum, z) => sum + z.areaM2, 0)
  const deck = computeDeckProgress({ id: item.id, code: '', name: item.name, totalAreaM2: areaM2, cells }, stepsToStages(steps))
  return { itemId: item.id, mode: 'zones', areaM2, progress: deck.progress, stages: deck.stages, convertedM2: weighted(deck.stages), cells }
}

/**
 * GT-CALC-2: `Aᵢ = area × pctᵢ / 100`, progress `Σ wᵢ·pctᵢ / 100` -- which
 * does not depend on the area, so an item whose area is not entered yet
 * still shows its progress. A step without a row is at 0%.
 */
export function percentLeafProgress(item: GtItem, steps: GtStep[], pcts: Record<string, number>): LeafProgress {
  const areaM2 = item.areaM2 ?? 0
  const stages: StageProgress[] = stepsToStages(steps).map((stage) => {
    const pct = pcts[stage.id] ?? 0
    return { stage, cumulativeAreaM2: (areaM2 * pct) / 100, ratio: pct / 100 }
  })
  return {
    itemId: item.id,
    mode: 'percent',
    areaM2,
    progress: stages.reduce((sum, sp) => sum + sp.stage.weight * sp.ratio, 0),
    stages,
    convertedM2: weighted(stages),
    cells: percentPseudoCells(item.id, areaM2, steps, pcts),
  }
}

/**
 * R-PCT: the percentages are cumulative and non-increasing by seq, so the
 * area splits into the part at step k exactly, `A·(p_k − p_{k+1})`, and the
 * part not started, `A·(100 − p_1)`. These are the cells a deck of that
 * percent item would have: computeDeckProgress and buildStageSlices over them
 * give the figures of `percentLeafProgress`, and the same partition is the
 * band of each step (GT-VIEW-3). Empty parts are left out.
 *
 * The equality with `percentLeafProgress` holds only for an area > 0: at area
 * 0 there are no cells and computeDeckProgress reads 0, while the percent
 * progress (Σ wᵢ·pctᵢ/100) does not depend on the area -- use
 * `percentLeafProgress` for the figures, these cells for slices and bands.
 */
export function percentPseudoCells(
  itemId: string,
  areaM2: number,
  steps: GtStep[],
  pcts: Record<string, number>,
): Cell[] {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const p = ordered.map((s) => pcts[s.id] ?? 0)
  const cell = (id: string, stageId: string | null, share: number): Cell => ({
    id, code: id, x: 0, y: 0, w: 0, h: 0, areaM2: (areaM2 * share) / 100, stageId,
  })
  const cells = ordered.map((s, k) => cell(`${itemId}:${s.id}`, s.id, p[k] - (p[k + 1] ?? 0)))
  cells.push(cell(`${itemId}:none`, null, 100 - (p[0] ?? 0)))
  return cells.filter((c) => c.areaM2 > 0)
}

interface InputIndex {
  steps: Map<string, GtStep[]>
  zones: Map<string, GtZone[]>
  states: Map<string, GtZoneState>
  pcts: Map<string, Record<string, number>>
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/**
 * One index per inputs object, so a tree of leaves reads its rows once. The
 * inputs are treated as immutable (React state): new rows come as a new object.
 */
const indexes = new WeakMap<GtProgressInputs, InputIndex>()

function indexOf(data: GtProgressInputs): InputIndex {
  let index = indexes.get(data)
  if (index) return index
  index = { steps: new Map(), zones: new Map(), states: new Map(), pcts: new Map() }
  for (const s of data.steps) push(index.steps, s.itemId, s)
  for (const z of data.zones) if (z.itemId !== null) push(index.zones, z.itemId, z)
  for (const st of data.states) index.states.set(st.zoneId, st)
  for (const p of data.pcts) {
    const record = index.pcts.get(p.itemId) ?? {}
    record[p.stepId] = p.pct
    index.pcts.set(p.itemId, record)
  }
  indexes.set(data, index)
  return index
}

/**
 * The progress of one leaf from the package's rows (a leaf without a mode --
 * never stored -- reads as zones). `data` must be treated as immutable: its
 * index is cached per object (WeakMap), so rows pushed into the same object
 * later are not seen. Pass a new object after a reload or a write.
 */
export function leafProgressOf(node: GtItemNode, data: GtProgressInputs): LeafProgress {
  const index = indexOf(data)
  const { item } = node
  const steps = index.steps.get(item.id) ?? []
  if (item.mode === 'percent') return percentLeafProgress(item, steps, index.pcts.get(item.id) ?? {})
  return zonesLeafProgress(item, steps, index.zones.get(item.id) ?? [], index.states)
}

/** GT-CALC-3: a leaf its own progress; a group Σ child weight × child progress (0 with no child). Keyed by item id. */
export function treeProgress(nodes: GtItemNode[], leaves: Map<string, LeafProgress>): Map<string, number> {
  const out = new Map<string, number>()
  const visit = (node: GtItemNode): number => {
    const value = node.isLeaf
      ? (leaves.get(node.item.id)?.progress ?? 0)
      : node.children.reduce((sum, c) => sum + c.item.weight * visit(c), 0)
    out.set(node.item.id, value)
    return value
  }
  nodes.forEach(visit)
  return out
}

/** The package: Σ level-1 weight × progress. */
export function packageProgress(nodes: GtItemNode[], leaves: Map<string, LeafProgress>): number {
  const progress = treeProgress(nodes, leaves)
  return nodes.reduce((sum, n) => sum + n.item.weight * (progress.get(n.item.id) ?? 0), 0)
}

/** GT-CALC-6 over a set of leaves: Σ wᵢ·Aᵢ, unweighted by the item weights. */
export function convertedM2(leaves: Iterable<LeafProgress>): number {
  let sum = 0
  for (const leaf of leaves) sum += leaf.convertedM2
  return sum
}

/**
 * Every package's progress for the list screen; a package without items is
 * absent. `inputs` must be treated as immutable (see `leafProgressOf`).
 */
export function packageProgressById(inputs: GtProgressInputs): Map<string, number> {
  const itemsByPackage = new Map<string, GtItem[]>()
  for (const item of inputs.items) push(itemsByPackage, item.packageId, item)
  const out = new Map<string, number>()
  for (const [packageId, items] of itemsByPackage) {
    const tree = buildItemTree(items)
    const leaves = new Map(leafNodes(tree).map((n) => [n.item.id, leafProgressOf(n, inputs)]))
    out.set(packageId, packageProgress(tree, leaves))
  }
  return out
}
