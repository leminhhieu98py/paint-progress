import type { Material, MaterialGroup } from '../../domain/vattu/types'
import { supabase } from '../supabase'
import {
  STAMP_COLUMNS, callRpc, readAll, stampsOf, textOrNull, toNullableNumber, toNumber, vtImportResult, type VtImportResult,
} from './shared'

/** Danh mục (spec §6 VT-CAT, contract §3.1). */

/** What the material form sends: no id creates; an absent batch flag takes the group default on create. */
export interface MaterialInput {
  id?: string
  code: string
  name: string
  grp: MaterialGroup
  unit: string
  spec: string | null
  unitPrice: number | null
  warnThreshold: number | null
  batchTracked?: boolean
  active: boolean
}

/** One parsed catalogue row; a null optional value keeps the stored one for an existing code. */
export interface CatalogueRowPayload {
  row: number
  code: string
  name: string
  grp: MaterialGroup
  unit: string
  unitPrice: number | null
  warnThreshold: number | null
  spec: string | null
  active: boolean | null
  batchTracked: boolean | null
}

/** Every material, with whether it is in use and its opening quantity (`vt_material_list`). */
export async function listMaterials(): Promise<Material[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_material_list')
      .select(
        'id, code, name, grp, unit, spec, image_path, unit_price, warn_threshold, batch_tracked, active, in_use,'
        + ` opening_qty, ${STAMP_COLUMNS}`,
      )
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    grp: r.grp as MaterialGroup,
    unit: r.unit as string,
    spec: textOrNull(r.spec),
    imagePath: textOrNull(r.image_path),
    unitPrice: toNullableNumber(r.unit_price),
    warnThreshold: toNullableNumber(r.warn_threshold),
    batchTracked: Boolean(r.batch_tracked),
    active: Boolean(r.active),
    inUse: Boolean(r.in_use),
    openingQty: toNumber(r.opening_qty ?? 0),
    ...stampsOf(r),
  }))
}

/** Creates or edits a material; returns its id. Admin only. */
export async function saveMaterial(i: MaterialInput): Promise<string> {
  const p: Record<string, unknown> = {}
  if (i.id !== undefined) p.id = i.id
  Object.assign(p, {
    code: i.code, name: i.name, grp: i.grp, unit: i.unit, spec: i.spec, unit_price: i.unitPrice,
    warn_threshold: i.warnThreshold,
  })
  if (i.batchTracked !== undefined) p.batch_tracked = i.batchTracked
  p.active = i.active
  return callRpc<string>('vt_save_material', { p })
}

/** Records uploaded images (`materials/<id>.jpg`); returns the rows changed. Admin only. */
export async function setMaterialImages(items: Array<{ materialId: string; path: string }>): Promise<number> {
  return callRpc<number>('vt_set_material_images', {
    p_items: items.map((i) => ({ material_id: i.materialId, path: i.path })),
  })
}

/** Commits a catalogue import (upsert by code, never deletes); `ids` maps lower(code) → id for the images. Admin only. */
export async function importMaterials(i: {
  rows: CatalogueRowPayload[]
  fileName: string
  summary: Record<string, unknown>
}): Promise<VtImportResult & { ids: Record<string, string> }> {
  const data = await callRpc<Record<string, unknown> | null>('vt_import_materials', {
    p_rows: i.rows.map((r) => ({
      row: r.row, code: r.code, name: r.name, grp: r.grp, unit: r.unit, unit_price: r.unitPrice,
      warn_threshold: r.warnThreshold, spec: r.spec, active: r.active, batch_tracked: r.batchTracked,
    })),
    p_file_name: i.fileName,
    p_summary: i.summary,
  })
  const { ids, ...rest } = data ?? {}
  return { ...vtImportResult(rest), ids: ids && typeof ids === 'object' ? (ids as Record<string, string>) : {} }
}
