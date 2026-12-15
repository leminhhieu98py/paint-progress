import {
  parseGtMaterials,
  previewGtMaterials,
  type GtMaterialImportContext,
  type GtMaterialImportRow,
} from '../../../domain/goithau/imports/materials'
import { importMaterials } from '../../../lib/goithauApi/materials'
import type { VtImportSpec } from '../../vattu/components/vtImport'

export type GtMaterialImportResult = { inserted: number; updated: number }

/**
 * The materials import of one package (GT-MAT-1, CR3-1), as `VtImportFlow`
 * runs it: its own template (a Vật tư one otherwise), the parser and the
 * preview by normalised name, and the write of the whole file to the package.
 * Gói thầu keeps no import log, so the preview claims none.
 */
export function gtMaterialImportSpec(
  packageId: string,
): VtImportSpec<GtMaterialImportRow, GtMaterialImportResult, GtMaterialImportContext> {
  return {
    kind: 'gt_materials',
    template: async () => {
      const { buildGtMaterialTemplate } = await import('../../../lib/goithau/materialTemplate')
      return buildGtMaterialTemplate()
    },
    title: 'Vật tư',
    importText: 'Nhập Excel',
    logged: false,
    parse: (wb, ctx) => parseGtMaterials(wb, ctx),
    preview: (rows, ctx) => previewGtMaterials(rows, ctx),
    commit: ({ rows }) => importMaterials(packageId, rows),
  }
}
