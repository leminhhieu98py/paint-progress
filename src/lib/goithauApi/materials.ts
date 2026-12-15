import type { GtMaterialImportRow } from '../../domain/goithau/imports/materials'
import { GT_MSG } from '../../domain/goithau/messages'
import type { GtMaterial, GtMaterialGroup, GtMaterialsSlice, GtPaintSystem } from '../../domain/goithau/types'
import {
  MATERIAL_COLUMNS, PAINT_SYSTEM_COLUMNS, callRpc, materialFromRow, paintSystemFromRow, readTable, toNumber,
} from './shared'

/**
 * Materials, their import and the paint systems (GT-MAT-1, GT-PS-1,
 * contract-p23 §2.7-§2.8). Plan figures reach screens only through
 * `materialPlans` (AC-9): nothing here derives one.
 */

export async function listMaterials(packageId: string): Promise<GtMaterial[]> {
  const rows = await readTable('gt_materials', MATERIAL_COLUMNS, ['seq', 'id'], (q) => q.eq('package_id', packageId))
  return rows.map(materialFromRow)
}

export async function listPaintSystems(packageId: string): Promise<GtPaintSystem[]> {
  const rows = await readTable('gt_paint_systems', PAINT_SYSTEM_COLUMNS, ['item_id', 'step_id'], (q) => q.eq('package_id', packageId))
  return rows.map(paintSystemFromRow)
}

export async function loadMaterialsSlice(packageId: string): Promise<GtMaterialsSlice> {
  const [materials, systems] = await Promise.all([listMaterials(packageId), listPaintSystems(packageId)])
  return { materials, systems }
}

export async function saveMaterial(input: {
  id: string | null
  packageId: string
  code: string | null
  name: string
  unit: string
  grp: GtMaterialGroup
  thinnerId: string | null
  planQty: number | null
  active: boolean
}): Promise<string> {
  return callRpc<string>(
    'gt_save_material',
    {
      p_id: input.id,
      p_package: input.packageId,
      p_code: input.code,
      p_name: input.name,
      p_unit: input.unit,
      p_grp: input.grp,
      p_thinner: input.thinnerId,
      p_plan_qty: input.planQty,
      p_active: input.active,
    },
    { unique: GT_MSG.uniqueMaterial },
  )
}

/** The package's whole material set in its new order. */
export async function reorderMaterials(packageId: string, ids: string[]): Promise<void> {
  await callRpc('gt_reorder_materials', { p_package: packageId, p_ids: ids })
}

export async function deleteMaterial(id: string): Promise<void> {
  await callRpc('gt_delete_material', { p_id: id })
}

/** The parsed file, all or nothing (CR3-15); thinners by name. */
export async function importMaterials(packageId: string, rows: GtMaterialImportRow[]): Promise<{ inserted: number; updated: number }> {
  const data = await callRpc<{ inserted: unknown; updated: unknown } | null>(
    'gt_import_materials',
    {
      p_package: packageId,
      p_rows: rows.map((r) => ({
        row: r.row, code: r.code, name: r.name, unit: r.unit, grp: r.grp, thinner: r.thinner, plan_qty: r.planQty,
      })),
    },
    { unique: GT_MSG.uniqueMaterial },
  )
  return { inserted: toNumber(data?.inserted ?? 0), updated: toNumber(data?.updated ?? 0) }
}

export async function savePaintSystem(input: {
  stepId: string
  paintId: string
  thinnerId: string | null
  ndftUm: number
  vsPct: number
  lfPct: number
  coefPct: number
  thinnerNormPct: number | null
}): Promise<string> {
  return callRpc<string>('gt_save_paint_system', {
    p_step: input.stepId,
    p_paint: input.paintId,
    p_thinner: input.thinnerId,
    p_ndft: input.ndftUm,
    p_vs: input.vsPct,
    p_lf: input.lfPct,
    p_coef: input.coefPct,
    p_thinner_norm: input.thinnerNormPct,
  })
}

export async function deletePaintSystem(stepId: string): Promise<void> {
  await callRpc('gt_delete_paint_system', { p_step: stepId })
}
