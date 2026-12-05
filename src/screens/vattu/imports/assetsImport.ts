import { parseAssets } from '../../../domain/vattu/imports/assets'
import { findEmployeeCode, findPerson } from '../../../domain/vattu/imports/common'
import { buildProjectMap } from '../../../domain/vattu/imports/mapping'
import type { AssetImportRow } from '../../../domain/vattu/imports/types'
import { codeKey } from '../../../domain/vattu/text'
import type { Person } from '../../../domain/vattu/types'
import { importAssets, listVtProjects, type VtImportResult } from '../../../lib/vattuApi'
import type { VtImportSpec } from '../components/vtImport'
import { addPeopleConsequence, createProjectsConsequence } from './previewParts'

/** Where a row's asset ends: in stock (a KX… Dự án or returned) or issued. */
const inStock = (r: AssetImportRow) => r.kxWarehouseId !== null || r.returnedOn !== null

/**
 * The holder of an issued row as the server resolves it (R-PERSONCODE): by
 * Mã nhân viên, then by name; else the employee the import creates, kept as
 * "<code> - <name>" (or whichever is given).
 */
function holderOf(r: AssetImportRow, people: readonly Person[]): { name: string; created: boolean } | null {
  if (r.holderCode === null && r.holderName === null) return null
  const byCode = r.holderCode === null ? null : findEmployeeCode(r.holderCode, people, r.holderName)
  const found = byCode ?? (r.holderName === null ? null : findPerson(r.holderName, people, r.holderCode))
  if (found !== null && 'person' in found) return { name: found.person.name, created: false }
  const name = r.holderCode !== null && r.holderName !== null ? `${r.holderCode} - ${r.holderName}` : (r.holderName ?? r.holderCode ?? '')
  return { name, created: true }
}

/**
 * Tài sản import (AST-2, C11, CR-8, CR-10): Linh's DIM_MMTB register, for the
 * admin and the Thủ kho. Existing Mã quản lý are skipped; an issued asset's
 * holder is matched, or (admin only) added to Nhân lực.
 */
export const assetsSpec: VtImportSpec<AssetImportRow, VtImportResult> = {
  kind: 'assets',
  title: 'Tài sản',
  importText: 'Nhập Tài sản',
  parse: (wb, ctx) => parseAssets(wb, ctx),
  preview: (rows, ctx, _mode, mapping) => {
    const created: string[] = []
    const seen = new Set<string>()
    const lines = rows.map((r) => {
      const holder = inStock(r) ? null : holderOf(r, ctx.people)
      if (holder?.created && !seen.has(codeKey(holder.name))) {
        seen.add(codeKey(holder.name))
        created.push(holder.name)
      }
      return {
        key: r.mgmtCode,
        change: 'added' as const,
        label: `${r.mgmtCode} · ${r.name}`,
        from: null,
        to: inStock(r) ? 'Trong kho' : holder === null ? 'Đang cấp' : `Đang cấp · ${holder.name}`,
      }
    })
    const stocked = rows.filter(inStock).length
    return {
      counts: [
        { label: 'thêm', value: rows.length },
        { label: 'trong kho', value: stocked },
        { label: 'đang cấp', value: rows.length - stocked },
      ],
      lines,
      warnings: [],
      notes: [],
      consequences: [
        ...createProjectsConsequence(rows.flatMap((r) => (r.projectCode === null ? [] : [r.projectCode])), mapping),
        ...addPeopleConsequence(created),
      ],
    }
  },
  commit: async ({ rows, mapping, fileName, summary }) => {
    const codes = rows.flatMap((r) => (r.projectCode === null ? [] : [r.projectCode]))
    const projects = buildProjectMap(codes, mapping, await listVtProjects())
    return importAssets({ payload: { projects, rows }, fileName, summary })
  },
}
