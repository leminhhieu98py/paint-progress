import { previewPeople, parseIssueHistory } from '../../../domain/vattu/imports/issueHistory'
import { buildProjectMap } from '../../../domain/vattu/imports/mapping'
import type { IssueHistoryIssue } from '../../../domain/vattu/imports/types'
import { formatDay, MISSING } from '../../../domain/vattu/format'
import { importIssueHistory, listVtProjects, type VtImportResult } from '../../../lib/vattuApi'
import type { VtImportSpec } from '../components/vtImport'
import { addPeopleConsequence, createProjectsConsequence, lineCount } from './previewParts'

/**
 * Lịch sử cấp phát import (ISS-5, B2/B3, CR-10): Linh's FACT_CapPhat as
 * historical issues. The names are matched to Nhân lực and the accounts;
 * the rest are added to Nhân lực. An issue identical to a historical one is
 * skipped by the server.
 */
export const issueHistorySpec: VtImportSpec<IssueHistoryIssue, VtImportResult> = {
  kind: 'issue_history',
  title: 'Lịch sử cấp phát',
  importText: 'Nhập lịch sử cấp phát',
  parse: (wb, ctx) => parseIssueHistory(wb, ctx),
  preview: (rows, ctx, _mode, mapping) => {
    const names = rows.flatMap((r) => [r.requesterName, r.issuerName, r.receiverName]).filter((n): n is string => n !== null)
    const people = previewPeople(names, ctx.people)
    return {
      counts: [
        { label: 'phiếu', value: rows.length },
        { label: 'dòng', value: rows.reduce((n, r) => n + r.lines.length, 0) },
        { label: 'người mới', value: people.toCreate.length },
      ],
      lines: rows.map((r, i) => ({
        key: String(i),
        change: 'added' as const,
        label: `${r.projectCode} · ${formatDay(r.issuedOn)} · ${r.receiverName ?? MISSING}`,
        from: null,
        to: lineCount(r.lines.length),
      })),
      warnings: [],
      notes: people.accounts.length > 0 ? [`Khớp tài khoản: ${people.accounts.map((a) => a.name).join(', ')}`] : [],
      consequences: [
        ...createProjectsConsequence(rows.map((r) => r.projectCode), mapping),
        ...addPeopleConsequence(people.toCreate),
      ],
    }
  },
  commit: async ({ rows, mapping, fileName, summary }) => {
    const projects = buildProjectMap(rows.map((r) => r.projectCode), mapping, await listVtProjects())
    return importIssueHistory({ payload: { projects, issues: rows }, fileName, summary })
  },
}
