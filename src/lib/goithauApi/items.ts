import type { LeafDraft } from '../../domain/goithau/types'
import { callRpc } from './shared'

/**
 * Items and their steps (GT-CFG, §2.3). An item is saved as a GROUP
 * (`leaf: null`; R-GROUP) or as a LEAF with its mode, drawing, area and steps
 * in display order. The weight is a 0..1 fraction.
 */
export async function saveItem(input: {
  id: string | null
  packageId: string
  parentId: string | null
  name: string
  weight: number
  leaf: LeafDraft | null
}): Promise<string> {
  const { leaf } = input
  return callRpc<string>('gt_save_item', {
    p_id: input.id,
    p_package: input.packageId,
    p_parent: input.parentId,
    p_name: input.name,
    p_weight: input.weight,
    p_leaf: leaf === null ? null : {
      mode: leaf.mode,
      drawing_id: leaf.drawingId,
      area_m2: leaf.areaM2,
      steps: leaf.steps.map((s) => ({ id: s.id, name: s.name, weight: s.weight, color: s.color })),
    },
  })
}

/** The new order of one sibling set (`parentId` null = level 1); `ids` must be exactly that set. */
export async function reorderItems(packageId: string, parentId: string | null, ids: string[]): Promise<void> {
  await callRpc('gt_reorder_items', { p_package: packageId, p_parent: parentId, p_ids: ids })
}

/** Deletes an item and its subtree (refused once any of it has progress). */
export async function deleteItem(id: string): Promise<void> {
  await callRpc('gt_delete_item', { p_id: id })
}
