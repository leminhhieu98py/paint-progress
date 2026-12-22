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

/** What deleting an item takes, counted over the item and everything under it (R9B-DEL). */
export interface ItemDeleteImpact {
  items: number
  /** Zones of the items: they stay on the drawing, unassigned. */
  zones: number
  zonesWithProgress: number
  /** Zone and % updates, the undone ones too. */
  progressEvents: number
  wasteHours: number
  manpowerRows: number
  /** Without overtime. */
  manpowerHours: number
  overtimeRows: number
  overtimeHours: number
  issues: number
  /** Plans by step, plan zones, and the paint systems of the steps: settings, not data that asks for the name. */
  plans: number
  planZones: number
  paintSystems: number
}

/** Reads what deleting the item would take (`gt_item_delete_impact`), for the confirm; a key not sent is 0. */
export async function itemDeleteImpact(id: string): Promise<ItemDeleteImpact> {
  const row = await callRpc<Record<string, unknown>>('gt_item_delete_impact', { p_id: id })
  return {
    items: Number(row.items ?? 0),
    zones: Number(row.zones ?? 0),
    zonesWithProgress: Number(row.zones_with_progress ?? 0),
    progressEvents: Number(row.progress_events ?? 0),
    wasteHours: Number(row.waste_hours ?? 0),
    manpowerRows: Number(row.manpower_rows ?? 0),
    manpowerHours: Number(row.manpower_hours ?? 0),
    overtimeRows: Number(row.overtime_rows ?? 0),
    overtimeHours: Number(row.overtime_hours ?? 0),
    issues: Number(row.issues ?? 0),
    plans: Number(row.plans ?? 0),
    planZones: Number(row.plan_zones ?? 0),
    paintSystems: Number(row.paint_systems ?? 0),
  }
}

/**
 * Deletes an item and its subtree. An item with progress, manpower or issues
 * is refused unless `confirmName` is its name, sent as stored (the server
 * normalises both sides); with it, that data goes too.
 */
export async function deleteItem(id: string, confirmName?: string): Promise<void> {
  await callRpc('gt_delete_item', { p_id: id, ...(confirmName === undefined ? {} : { p_confirm_name: confirmName }) })
}
