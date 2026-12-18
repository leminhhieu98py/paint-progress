import type { GtItem, GtPackageData } from './types'

/**
 * The item tree of a package (GT-CFG-1/2, GT-CALC-3). An item with a mode is
 * a leaf; an item without one is a GROUP even before it has a child (R-GROUP,
 * AM-7): the server creates groups and leaves separately, and a group whose
 * last child is deleted stays a group.
 */

export interface GtItemNode {
  item: GtItem
  /** "1", "1.2", "1.2.3": the position among siblings, not the stored seq. */
  stt: string
  children: GtItemNode[]
  isLeaf: boolean
}

const bySeqThenId = (a: GtItem, b: GtItem): number => a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function childrenByParent(items: GtItem[]): Map<string | null, GtItem[]> {
  const out = new Map<string | null, GtItem[]>()
  for (const item of items) {
    const list = out.get(item.parentId) ?? []
    list.push(item)
    out.set(item.parentId, list)
  }
  for (const list of out.values()) list.sort(bySeqThenId)
  return out
}

/** Roots are the items without a parent; an item whose parent is not in the list is left out. */
export function buildItemTree(items: GtItem[]): GtItemNode[] {
  const byParent = childrenByParent(items)
  const build = (parentId: string | null, prefix: string): GtItemNode[] =>
    (byParent.get(parentId) ?? []).map((item, i) => {
      const stt = prefix === '' ? String(i + 1) : `${prefix}.${i + 1}`
      const children = build(item.id, stt)
      return { item, stt, children, isLeaf: item.mode !== null && children.length === 0 }
    })
  return build(null, '')
}

/** Every node, pre-order (a parent before its children). */
export function flattenTree(nodes: GtItemNode[]): GtItemNode[] {
  return nodes.flatMap((n) => [n, ...flattenTree(n.children)])
}

/** The leaves, pre-order. */
export function leafNodes(nodes: GtItemNode[]): GtItemNode[] {
  return flattenTree(nodes).filter((n) => n.isLeaf)
}

/** "1.1.1 Structure": the work name of the day card and of the history. */
export function itemLabel(node: GtItemNode): string {
  return `${node.stt} ${node.item.name}`
}

/**
 * Each item's sum of a per-leaf figure over its leaves (a leaf absent reads
 * 0), and the package's, unrounded: a group or the package adds its leaves,
 * not its children's rounded sums. Năng suất's tree and its Excel sheet.
 */
export function sumOverLeaves(nodes: GtItemNode[], own: Map<string, number>): { byItem: Map<string, number>; total: number } {
  const byItem = new Map<string, number>()
  const visit = (node: GtItemNode): number => {
    const value = node.isLeaf ? (own.get(node.item.id) ?? 0) : node.children.reduce((sum, c) => sum + visit(c), 0)
    byItem.set(node.item.id, value)
    return value
  }
  const total = nodes.reduce((sum, n) => sum + visit(n), 0)
  return { byItem, total }
}

/** Sibling weights must sum to 1 within this (GT-CALC-3); the server keeps weights to 6 places. */
export const WEIGHT_TOLERANCE = 0.000001

export interface SiblingGroup {
  parentId: string | null
  sum: number
  balanced: boolean
  itemIds: string[]
}

/**
 * Each set of siblings with its weight sum: the "Tỉ trọng chưa đủ 100%" pill
 * (GT-CFG-2). Not enforced by the server (CR-8): the tree is built one item at
 * a time, so a set is short of 100% while it is being entered.
 */
export function siblingGroups(items: GtItem[]): SiblingGroup[] {
  return [...childrenByParent(items)].map(([parentId, list]) => {
    const sum = list.reduce((s, i) => s + i.weight, 0)
    return { parentId, sum, balanced: Math.abs(sum - 1) <= WEIGHT_TOLERANCE, itemIds: list.map((i) => i.id) }
  })
}

export interface GtItemFacts {
  hasChildren: boolean
  zoneCount: number
  stepCount: number
  /** Any event row, undone ones included (CR-16). */
  hasProgress: boolean
}

const NO_FACTS: GtItemFacts = { hasChildren: false, zoneCount: 0, stepCount: 0, hasProgress: false }

/** What the configuration screen needs to know about each item before it offers an action. */
export function itemFacts(
  data: Pick<GtPackageData, 'items' | 'steps' | 'zones' | 'zoneEvents' | 'pctEvents'>,
): Map<string, GtItemFacts> {
  const facts = new Map<string, GtItemFacts>(data.items.map((i) => [i.id, { ...NO_FACTS }]))
  const of = (id: string | null) => (id === null ? undefined : facts.get(id))
  for (const i of data.items) {
    const parent = of(i.parentId)
    if (parent) parent.hasChildren = true
  }
  for (const z of data.zones) {
    const f = of(z.itemId)
    if (f) f.zoneCount += 1
  }
  for (const s of data.steps) {
    const f = of(s.itemId)
    if (f) f.stepCount += 1
  }
  for (const e of [...data.zoneEvents, ...data.pctEvents]) {
    const f = of(e.itemId)
    if (f) f.hasProgress = true
  }
  return facts
}

/** The server's rule for a new child (§2.3 step 2): below level 4, on an item with no zone, step or progress. */
export function canAddChild(item: GtItem, facts: Map<string, GtItemFacts>): boolean {
  const f = facts.get(item.id) ?? NO_FACTS
  return item.level < 4 && f.zoneCount === 0 && f.stepCount === 0 && !f.hasProgress
}
