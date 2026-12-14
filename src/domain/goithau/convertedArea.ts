import type { LeafProgress } from './progress'
import type { GtItemNode } from './tree'

/**
 * m² quy đổi per item (GT-CALC-6), keyed by item id: a leaf's own Σ wᵢ·Aᵢ, a
 * group's the plain sum of the leaves under it (unweighted by the item
 * weights, as `convertedM2`). A leaf without figures and a group without
 * children read 0.
 */
export function convertedByItem(nodes: GtItemNode[], leaves: Map<string, LeafProgress>): Map<string, number> {
  const out = new Map<string, number>()
  const visit = (node: GtItemNode): number => {
    const value = node.isLeaf
      ? (leaves.get(node.item.id)?.convertedM2 ?? 0)
      : node.children.reduce((sum, c) => sum + visit(c), 0)
    out.set(node.item.id, value)
    return value
  }
  nodes.forEach(visit)
  return out
}
