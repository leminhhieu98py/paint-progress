import { codeKey } from '../text'
import type { VtProject } from '../types'
import type { ProjectMapping } from './common'
import type { ProjectMapEntry } from './types'

/**
 * The "Mã dự án lạ" step of the history imports (C17, R-OLDPROJ, contract
 * §3.3): every project code of the file that no project has is mapped to an
 * existing project or to "Tạo dự án cũ (Ngưng)". Codes compare by `codeKey`.
 */

/** The unknown codes of `codes`, once each (first spelling), in order. */
function unknownCodes(codes: string[], projects: VtProject[]): string[] {
  const known = new Set(projects.map((p) => codeKey(p.code)))
  const seen = new Set<string>()
  const out: string[] = []
  for (const code of codes) {
    const k = codeKey(code)
    if (known.has(k) || seen.has(k)) continue
    seen.add(k)
    out.push(code)
  }
  return out
}

/** The default answers: every unknown code becomes an old project (C17). */
export function defaultMapping(codes: string[], projects: VtProject[]): ProjectMapping {
  const out: ProjectMapping = {}
  for (const code of unknownCodes(codes, projects)) out[codeKey(code)] = { create: true }
  return out
}

/**
 * The `projects` map a history RPC takes: one entry per unknown code, its
 * chosen project, or null = create. A choice naming a project that is not in
 * `projects` (deleted since) throws: creating an old project instead would
 * be a silent change of the user's answer.
 */
export function buildProjectMap(codes: string[], mapping: ProjectMapping, projects: VtProject[]): ProjectMapEntry[] {
  const ids = new Set(projects.map((p) => p.id))
  return unknownCodes(codes, projects).map((code) => {
    const choice = mapping[codeKey(code)]
    if (!choice || !('projectId' in choice)) return { code, projectId: null }
    if (!ids.has(choice.projectId)) throw new Error(`Dự án đã chọn cho mã ${code} không còn, hãy chọn lại`)
    return { code, projectId: choice.projectId }
  })
}
