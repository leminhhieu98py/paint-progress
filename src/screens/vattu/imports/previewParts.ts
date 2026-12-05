import { codeKey } from '../../../domain/vattu/text'
import type { ProjectMapping } from '../../../domain/vattu/imports/common'
import type { VtImportPreview } from '../components/vtImport'

/**
 * Pieces the import previews share: the three counts of an upsert, one line
 * per changed field, and the "Tạo dự án cũ (Ngưng)" answers said as a
 * consequence (C17).
 */

const COUNT = new Intl.NumberFormat('vi-VN')

export function upsertCounts(added: number, changed: number, unchanged: number): VtImportPreview['counts'] {
  return [{ label: 'thêm', value: added }, { label: 'sửa', value: changed }, { label: 'không đổi', value: unchanged }]
}

/** "N dòng", vi format. */
export function lineCount(n: number): string {
  return `${COUNT.format(n)} dòng`
}

/** The unknown codes the answers turn into old, inactive projects, first spelling met, once each. */
export function projectsToCreate(codes: string[], mapping: ProjectMapping): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const code of codes) {
    const k = codeKey(code)
    const answer = mapping[k]
    if (seen.has(k) || answer === undefined || !('create' in answer)) continue
    seen.add(k)
    out.push(code)
  }
  return out
}

export function createProjectsConsequence(codes: string[], mapping: ProjectMapping): string[] {
  const created = projectsToCreate(codes, mapping)
  return created.length > 0 ? [`Tạo dự án cũ (Ngưng): ${created.join(', ')}`] : []
}

export function addPeopleConsequence(names: string[]): string[] {
  return names.length > 0 ? [`Thêm vào Nhân lực: ${names.join(', ')}`] : []
}
