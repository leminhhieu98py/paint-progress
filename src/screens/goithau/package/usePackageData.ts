import { createContext, useContext } from 'react'
import { leafProgressOf, type LeafProgress } from '../../../domain/goithau/progress'
import { buildItemTree, leafNodes, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtPackageData } from '../../../domain/goithau/types'

/**
 * One package as its pages read it (contract §6.2): the rows, a signed URL
 * per drawing with an image (by drawing id), the item tree and every leaf's
 * progress, and `reload()` for a page that has just written.
 */
export interface GtPackageContextValue {
  data: GtPackageData
  urls: Record<string, string>
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
  reload(): Promise<void>
}

export const GtPackageContext = createContext<GtPackageContextValue | null>(null)

/** The package of the page on screen; only under PackageDataProvider. */
export function useGtPackage(): GtPackageContextValue {
  const value = useContext(GtPackageContext)
  if (value === null) throw new Error('useGtPackage outside PackageDataProvider')
  return value
}

/** The item tree and every leaf's progress, computed once per read (`data` is a new object after each). */
export function derivePackage(data: GtPackageData): { nodes: GtItemNode[]; leaves: Map<string, LeafProgress> } {
  const nodes = buildItemTree(data.items)
  const leaves = new Map(leafNodes(nodes).map((n) => [n.item.id, leafProgressOf(n, data)]))
  return { nodes, leaves }
}
