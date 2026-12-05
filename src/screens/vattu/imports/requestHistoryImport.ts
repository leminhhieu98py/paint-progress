import { buildProjectMap } from '../../../domain/vattu/imports/mapping'
import { parseRequestHistory } from '../../../domain/vattu/imports/requestHistory'
import type { RequestHistoryRequest } from '../../../domain/vattu/imports/types'
import { importRequestHistory, listVtProjects, type VtImportResult } from '../../../lib/vattuApi'
import type { VtImportSpec } from '../components/vtImport'
import { createProjectsConsequence, lineCount } from './previewParts'

/**
 * Lịch sử đề xuất import (RCV-2, B14, B31, C17, CR-10): Linh's FACT_Request
 * as historical requests with their deliveries. "Đóng các dòng lịch sử"
 * (on by default) closes every imported line. A request number that exists
 * is skipped whole. The project answers are checked against the projects
 * as they are when the import is confirmed.
 */
export const requestHistorySpec: VtImportSpec<RequestHistoryRequest, VtImportResult> = {
  kind: 'request_history',
  title: 'Lịch sử đề xuất',
  importText: 'Nhập lịch sử đề xuất',
  options: [{ key: 'closeLines', label: 'Đóng các dòng lịch sử', defaultValue: true }],
  parse: (wb, ctx) => parseRequestHistory(wb, ctx),
  preview: (rows, _ctx, _mode, mapping) => {
    const lines = rows.reduce((n, r) => n + r.lines.length, 0)
    const deliveries = rows.reduce((n, r) => n + r.lines.reduce((m, l) => m + l.deliveries.length, 0), 0)
    return {
      counts: [{ label: 'phiếu', value: rows.length }, { label: 'dòng', value: lines }, { label: 'lần giao', value: deliveries }],
      lines: rows.map((r) => ({
        key: r.number, change: 'added' as const, label: r.number, from: null, to: `${r.projectCode} · ${lineCount(r.lines.length)}`,
      })),
      warnings: [],
      notes: [],
      consequences: createProjectsConsequence(rows.map((r) => r.projectCode), mapping),
    }
  },
  commit: async ({ rows, mapping, options, fileName, summary }) => {
    const projects = buildProjectMap(rows.map((r) => r.projectCode), mapping, await listVtProjects())
    return importRequestHistory({
      payload: { projects, closeLines: options.closeLines ?? true, requests: rows },
      fileName,
      summary,
    })
  },
}
