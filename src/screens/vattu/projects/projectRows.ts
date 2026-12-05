import type { StatusTone } from '../../../components/StatusPill'
import { lineLateDays } from '../../../domain/vattu/calc'
import { MISSING, PROJECT_STATUS_LABEL } from '../../../domain/vattu/format'
import { PHASE_LABEL, splitManagers } from '../../../domain/vattu/phase'
import type {
  DayKey, LineProgress, Material, ProjectFigures, ProjectPhase, Request, RequestLine, VtProject,
} from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'

/** The rows of Dự án (VT-PRJ-1), pure: the project, its figures as values, its late lines. */

/** The Trạng thái filter: Đang hoạt động by default. */
export type ProjectStatusFilter = 'active' | 'inactive' | 'all'

export interface ProjectFilters {
  search: string
  status: ProjectStatusFilter
  phase: ProjectPhase | null
  /** One name of Giám sát trưởng (B40). */
  manager: string | null
}

export const DEFAULT_PROJECT_FILTERS: ProjectFilters = { search: '', status: 'active', phase: null, manager: null }

export interface ProjectRowView {
  project: VtProject
  /** Values (VND) of the priced materials (B38). */
  budget: number
  requested: number
  delivered: number
  issued: number
  /** Issued value over budget value; null when the budget value is 0 (B38). */
  pctUsed: number | null
  lateLines: number
  /** The project's materials without a price, left out of its values. */
  unpriced: string[]
}

/** Open request lines past their need-by day (ALR-1), counted per project. */
export function lateLinesByProject(
  requests: readonly Request[],
  lines: readonly RequestLine[],
  progress: ReadonlyMap<string, LineProgress>,
  today: DayKey,
): Map<string, number> {
  const projectOf = new Map(requests.map((r) => [r.id, r.projectId]))
  const out = new Map<string, number>()
  for (const l of lines) {
    const projectId = projectOf.get(l.requestId)
    if (projectId === undefined || lineLateDays(l, progress.get(l.id), today) === null) continue
    out.set(projectId, (out.get(projectId) ?? 0) + 1)
  }
  return out
}

/** Every name of Giám sát trưởng across the projects, split and deduplicated (B40), in order. */
export function managerOptions(projects: readonly VtProject[]): string[] {
  return [...new Set(projects.flatMap((p) => splitManagers(p.manager)))].sort(compareVt)
}

const round2 = (n: number): number => Math.round(n * 100) / 100

/**
 * The table's rows under the filters, by code: search on code and name
 * (tone-insensitive), Trạng thái, Giai đoạn, Giám sát trưởng. Values sum
 * qty × unit price over the project's materials that have a price.
 */
export function buildProjectRows(i: {
  projects: readonly VtProject[]
  figures: readonly ProjectFigures[]
  materials: readonly Material[]
  late: ReadonlyMap<string, number>
  filters: ProjectFilters
}): ProjectRowView[] {
  const f = i.filters
  const price = new Map(i.materials.map((m) => [m.id, m.unitPrice]))
  const byProject = new Map<string, ProjectFigures[]>()
  for (const x of i.figures) {
    const list = byProject.get(x.projectId)
    if (list) list.push(x)
    else byProject.set(x.projectId, [x])
  }
  return i.projects
    .filter((p) => (f.status === 'all' || p.active === (f.status === 'active'))
      && (f.phase === null || p.phase === f.phase)
      && (f.manager === null || splitManagers(p.manager).includes(f.manager))
      && matchesSearch(`${p.code} ${p.name}`, f.search))
    .sort((a, b) => compareVt(a.code, b.code))
    .map((project) => {
      let budget = 0
      let requested = 0
      let delivered = 0
      let issued = 0
      const unpriced = new Set<string>()
      for (const x of byProject.get(project.id) ?? []) {
        const p = price.get(x.materialId)
        if (p === undefined) continue
        if (p === null) {
          unpriced.add(x.materialId)
          continue
        }
        budget += (x.budget ?? 0) * p
        requested += x.requested * p
        delivered += x.delivered * p
        issued += x.issued * p
      }
      return {
        project,
        budget: round2(budget),
        requested: round2(requested),
        delivered: round2(delivered),
        issued: round2(issued),
        pctUsed: budget > 0 ? issued / budget : null,
        lateLines: i.late.get(project.id) ?? 0,
        unpriced: [...unpriced],
      }
    })
}

/** Sắp thi công, Đang thi công, Đã thi công as badges (UI-03). */
export const PHASE_TONE: Record<ProjectPhase, StatusTone> = { upcoming: 'info', ongoing: 'accent', done: 'off' }

export const phaseText = (p: VtProject): string => (p.phase === null ? MISSING : PHASE_LABEL[p.phase])

/** The export of the rows shown (VT-XLS); `dayCell` is the export helper's `vtDayCell`, loaded with it. */
export function projectExportColumns(dayCell: (day: DayKey | null) => Date | null): VtExportColumn<ProjectRowView>[] {
  return [
    { header: 'Mã dự án', value: (r) => r.project.code, width: 16 },
    { header: 'Tên dự án', value: (r) => r.project.name, width: 36 },
    { header: 'Giám sát trưởng', value: (r) => r.project.manager, width: 30 },
    { header: 'Ngày bắt đầu', value: (r) => dayCell(r.project.startDate) },
    { header: 'Ngày kết thúc', value: (r) => dayCell(r.project.endDate) },
    { header: 'Giai đoạn', value: (r) => phaseText(r.project), width: 16 },
    { header: 'Trạng thái', value: (r) => PROJECT_STATUS_LABEL[String(r.project.active) as 'true' | 'false'], width: 16 },
    { header: 'Budget (VND)', value: (r) => (r.budget === 0 ? null : r.budget), width: 18 },
    { header: 'Đã đề xuất (VND)', value: (r) => r.requested, width: 18 },
    { header: 'Đã giao (VND)', value: (r) => r.delivered, width: 18 },
    { header: 'Đã cấp phát (VND)', value: (r) => r.issued, width: 18 },
    { header: '% sử dụng', value: (r) => r.pctUsed, numFmt: '0.0%' },
    { header: 'Dòng trễ', value: (r) => r.lateLines },
  ]
}
