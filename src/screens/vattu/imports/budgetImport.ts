import { diffBudget, parseBudget, type BudgetImportMode } from '../../../domain/vattu/imports/budget'
import type { BudgetImportRow } from '../../../domain/vattu/imports/types'
import { formatQty } from '../../../domain/vattu/format'
import { importBudget, listBudgetLines, type VtImportResult } from '../../../lib/vattuApi'
import type { VtImportSpec } from '../components/vtImport'
import { upsertCounts } from './previewParts'

const COUNT = new Intl.NumberFormat('vi-VN')

const modeOf = (mode: string | null): BudgetImportMode => (mode === 'update' ? 'update' : 'replace')

/**
 * Budget import (BUD-3): "Plan" replaces every line of the file's projects
 * -- the lines the file drops are removed, which needs XOÁ typed -- and
 * "Update Plan" upserts and keeps the rest.
 */
export const budgetSpec: VtImportSpec<BudgetImportRow, VtImportResult> = {
  kind: 'budget',
  title: 'Budget',
  importText: 'Nhập Budget',
  modes: [{ value: 'replace', label: 'Plan' }, { value: 'update', label: 'Update Plan' }],
  parse: (wb, ctx, mode) => parseBudget(wb, ctx, modeOf(mode)),
  preview: async (rows, ctx, mode) => {
    const lines = ctx.budgetLines ?? await listBudgetLines()
    const d = diffBudget(rows, lines, modeOf(mode))
    const projects = new Map(ctx.projects.map((p) => [p.id, `${p.name} (${p.code})`]))
    const materials = new Map(ctx.materials.map((m) => [m.id, m.code]))
    const label = (projectId: string, materialId: string) => `${projects.get(projectId) ?? projectId} · ${materials.get(materialId) ?? materialId}`
    const key = (projectId: string, materialId: string) => `${projectId}|${materialId}`
    return {
      counts: [
        ...upsertCounts(d.added.length, d.changed.length, d.unchanged.length),
        ...(modeOf(mode) === 'replace' ? [{ label: 'xoá', value: d.removed.length, tone: 'warn' as const }] : []),
      ],
      lines: [
        ...d.added.map((r) => ({
          key: `add:${key(r.projectId, r.materialId)}`, change: 'added' as const, label: label(r.projectId, r.materialId), from: null, to: formatQty(r.qty),
        })),
        // The quantity when it changes, else the note (the only other field a file sets).
        ...d.changed.map(({ row, line }) => ({
          key: `chg:${key(row.projectId, row.materialId)}`,
          change: 'changed' as const,
          label: label(row.projectId, row.materialId),
          from: row.qty !== line.qty ? formatQty(line.qty) : line.note,
          to: row.qty !== line.qty ? formatQty(row.qty) : row.note,
        })),
        ...d.removed.map((l) => ({
          key: `del:${key(l.projectId, l.materialId)}`, change: 'removed' as const, label: label(l.projectId, l.materialId), from: formatQty(l.qty), to: null,
        })),
      ],
      warnings: [],
      notes: [],
      dangers: d.removed.length > 0 ? [`Xoá ${COUNT.format(d.removed.length)} dòng budget không có trong file`] : [],
    }
  },
  commit: ({ rows, mode, fileName, summary }) => importBudget({ rows, mode: modeOf(mode), fileName, summary }),
}
