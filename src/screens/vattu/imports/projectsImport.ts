import { diffProjects, parseProjects } from '../../../domain/vattu/imports/projects'
import type { FieldChange, ProjectImportRow } from '../../../domain/vattu/imports/types'
import { formatDay, MISSING } from '../../../domain/vattu/format'
import { importProjects, type VtImportResult } from '../../../lib/vattuApi'
import type { VtImportSpec } from '../components/vtImport'
import { upsertCounts } from './previewParts'

function fieldText(field: string, v: FieldChange['from']): string {
  if (v === null) return MISSING
  return field.startsWith('Ngày') ? formatDay(String(v)) : String(v)
}

/** Dự án import (PRJ-4): upsert by code; a known code keeps its name, gets its Giám sát trưởng and dates. */
export const projectsSpec: VtImportSpec<ProjectImportRow, VtImportResult> = {
  kind: 'projects',
  title: 'Dự án',
  importText: 'Nhập Dự án',
  parse: (wb, ctx) => parseProjects(wb, ctx),
  preview: (rows, ctx) => {
    const d = diffProjects(rows, ctx.projects)
    return {
      counts: upsertCounts(d.added.length, d.changed.length, d.unchanged.length),
      lines: [
        ...d.added.map((r) => ({ key: `add:${r.code}`, change: 'added' as const, label: `${r.name} (${r.code})`, from: null, to: null })),
        ...d.changed.flatMap(({ project, fields }) => fields.map((f) => ({
          key: `chg:${project.code}:${f.field}`,
          change: 'changed' as const,
          label: `${project.name} (${project.code}) · ${f.field}`,
          from: fieldText(f.field, f.from),
          to: fieldText(f.field, f.to),
        }))),
      ],
      warnings: d.warnings,
      notes: [],
    }
  },
  commit: ({ rows, fileName, summary }) => importProjects({ rows, fileName, summary }),
}
