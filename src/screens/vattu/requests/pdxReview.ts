import type { ImportIssue } from '../../../domain/vattu/imports/common'
import { diffRequest } from '../../../domain/vattu/imports/pdx'
import type { PdxLine, PdxParseResult, RequestDiff } from '../../../domain/vattu/imports/types'
import { formatDay, formatQty } from '../../../domain/vattu/format'
import { codeKey, requestNumberKey } from '../../../domain/vattu/text'
import type {
  DayKey, LineProgress, Material, Request, RequestLine, VtProject,
} from '../../../domain/vattu/types'
import type { VtImportPreview } from '../components/vtImport'
import { projectLabel } from './requestRows'

/**
 * What an uploaded purchase-request document would do (PDX-3, C5, B15,
 * B32), before anything is written: the stored request of the same number,
 * the per-material diff as the import preview shows it, the errors that
 * block it, and the project checks that follow the user's pick.
 */

/** The stored request of a number, matched as `number_key` matches (B15). */
export function findRequest(number: string, requests: Request[]): Request | null {
  const key = requestNumberKey(number)
  return requests.find((r) => requestNumberKey(r.number) === key) ?? null
}

/** The project the preview starts on: the one picked before the file, else the stored request's, else the suggestion (C5). */
export function initialProjectId(chosen: string | null, parsed: PdxParseResult, existing: Request | null): string | null {
  return chosen ?? existing?.projectId ?? parsed.suggestedProjectId
}

/** The token after "YCDX-" in a request number (BB1 of 2675-2026-YCDX-BB1). */
function numberToken(number: string): string | null {
  const m = /YCDX-([\p{L}\p{N}_]+)/iu.exec(number)
  return m ? m[1] : null
}

/** The amber warning of C5: the number names another project than the one picked. */
export function projectWarning(number: string, project: VtProject | null): string | null {
  const token = numberToken(number)
  if (project === null || token === null || codeKey(project.code).startsWith(codeKey(token))) return null
  return `Số phiếu mang mã ${token}, không khớp dự án đã chọn ${projectLabel(project)}`
}

/** A stored number belongs to its project for good (B32): the server's own refusal, said before the write. */
export function projectConflict(existing: Request | null, projectId: string | null, projects: VtProject[]): string | null {
  if (existing === null || projectId === null || existing.projectId === projectId) return null
  const owner = projects.find((p) => p.id === existing.projectId) ?? null
  return `Phiếu ${existing.number} đã thuộc dự án khác (${projectLabel(owner) ?? existing.projectId})`
}

export interface PdxReview {
  existing: Request | null
  diff: RequestDiff
  /** What blocks the upload (PDX-3): a removed line with deliveries, a quantity below the delivered one. */
  errors: ImportIssue[]
  /** A re-upload that changes no line ("không đổi", AC-5). */
  unchanged: boolean
  preview: VtImportPreview
}

function describe(qty: number, unit: string, needBy: DayKey | null): string {
  const amount = `${formatQty(qty)} ${unit}`
  return needBy === null ? amount : `${amount} · cần ${formatDay(needBy)}`
}

export function reviewRequest(
  parsed: PdxParseResult,
  stored: { requests: Request[]; lines: RequestLine[]; progress: LineProgress[]; materials: Material[] },
): PdxReview {
  const number = parsed.number ?? ''
  const existing = findRequest(number, stored.requests)
  const diff = diffRequest(parsed, {
    request: existing,
    lines: stored.lines,
    progress: new Map(stored.progress.map((p) => [p.lineId, p])),
    materials: stored.materials,
  })
  const materials = new Map(stored.materials.map((m) => [m.id, m]))
  const label = (materialId: string, code?: string) => {
    const m = materials.get(materialId)
    return `${m?.code ?? code ?? ''} · ${m?.name ?? ''}`
  }
  const unitOf = (materialId: string) => materials.get(materialId)?.unit ?? ''
  const storedLine = new Map(stored.lines.map((l) => [l.id, l]))
  const added = (l: PdxLine) => ({
    key: `a:${l.materialId}`, change: 'added' as const, label: label(l.materialId, l.code), from: null,
    to: describe(l.qty, l.unit, l.needBy),
  })
  const lines: VtImportPreview['lines'] = [
    ...diff.added.map(added),
    ...diff.changed.map((c) => ({
      key: `c:${c.lineId}`,
      change: 'changed' as const,
      label: label(c.to.materialId, c.to.code),
      from: describe(c.from.qty, unitOf(c.from.materialId), c.from.needBy),
      // A file without a need-by keeps the stored one (diffRequest).
      to: describe(c.to.qty, c.to.unit, c.to.needBy ?? c.from.needBy),
    })),
    ...diff.removed.flatMap((r) => {
      const l = storedLine.get(r.lineId)
      if (!l) return []
      return [{
        key: `r:${r.lineId}`, change: 'cancelled' as const, label: label(l.materialId),
        from: describe(l.qty, unitOf(l.materialId), l.needBy), to: 'Huỷ dòng',
      }]
    }),
  ]
  if (existing === null) {
    return {
      existing,
      diff,
      errors: diff.errors,
      unchanged: false,
      preview: {
        counts: [{ label: 'thêm', value: diff.added.length }],
        lines,
        warnings: [],
        notes: [],
        consequences: [`Tạo phiếu ${number} với ${diff.added.length} dòng`],
      },
    }
  }
  const unchanged = lines.length === 0
  return {
    existing,
    diff,
    errors: diff.errors,
    unchanged,
    preview: {
      counts: [
        { label: 'thêm', value: diff.added.length },
        { label: 'sửa', value: diff.changed.length },
        { label: 'huỷ', value: diff.removed.length, tone: 'warn' },
        { label: 'không đổi', value: diff.unchanged.length },
      ],
      lines,
      warnings: [],
      notes: unchanged ? [`Phiếu ${existing.number} không đổi`] : [],
      consequences: unchanged ? [] : [
        `Cập nhật phiếu ${existing.number}`,
        ...(diff.removed.length > 0 ? [`${diff.removed.length} dòng không còn trong file sẽ bị huỷ`] : []),
      ],
    },
  }
}
