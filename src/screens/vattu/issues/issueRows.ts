import { formatDay } from '../../../domain/vattu/format'
import type {
  Asset, Batch, DayKey, Issue, IssueLine, Material, MaterialGroup, VtProject,
} from '../../../domain/vattu/types'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'
import type { VtMasters } from '../vtMasters'

/**
 * The rows of the Cấp phát list (ISS-5): one per line an issue holds now,
 * with what was issued (material, or the asset by Mã quản lý), from where,
 * its batch, the workshop stock before and after (ISS-2), and whether the
 * issue was edited or cancelled (ISS-4). Pure, so the table, its filters
 * and the export read the same rows.
 */

export interface IssueData {
  issues: Issue[]
  lines: IssueLine[]
  batches: Batch[]
  assets: Asset[]
}

export type IssueRowStatus = 'Đã sửa' | 'Đã huỷ'

export interface IssueRow {
  key: string
  issue: Issue
  line: IssueLine
  project: VtProject | null
  projectLabel: string | null
  material: Material | null
  asset: Asset | null
  batch: Batch | null
  code: string | null
  name: string | null
  unit: string | null
  /** "Kho / Vị trí" the line took from. */
  place: string | null
  /** The batch ("L-01 · HSD 31/03/2027") or the Mã quản lý. */
  lot: string | null
  status: IssueRowStatus | null
}

/**
 * The lines an issue holds now. A live issue: its lines not cancelled. A
 * cancelled one: the lines it was cancelled with, found by the header.
 * Invariant (0047 vt_create_issue / vt_edit_issue): one call writes the
 * header stamp and its lines in one transaction, and now() is the
 * transaction's time -- so the lines of the last write carry exactly the
 * header's edited_at (or, never edited, its created_at), to the
 * microsecond, and both come back as the same timestamptz text.
 */
export function currentLines(issue: Issue, lines: IssueLine[]): IssueLine[] {
  if (!issue.cancelled) return lines.filter((l) => !l.cancelled)
  const stamp = issue.editedAt ?? issue.createdAt
  return lines.filter((l) => l.createdAt === stamp)
}

export function buildIssueRows(data: IssueData, masters: VtMasters): IssueRow[] {
  const projects = new Map(masters.projects.map((p) => [p.id, p]))
  const materials = new Map(masters.materials.map((m) => [m.id, m]))
  const warehouses = new Map(masters.warehouses.map((w) => [w.id, w.name]))
  const locations = new Map(masters.locations.map((l) => [l.id, l.name]))
  const batches = new Map(data.batches.map((b) => [b.id, b]))
  const assets = new Map(data.assets.map((a) => [a.id, a]))
  const byIssue = new Map<string, IssueLine[]>()
  for (const l of data.lines) {
    const list = byIssue.get(l.issueId)
    if (list) list.push(l)
    else byIssue.set(l.issueId, [l])
  }

  const issues = [...data.issues].sort((a, b) =>
    b.issuedOn.localeCompare(a.issuedOn) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  return issues.flatMap((issue) => {
    const project = projects.get(issue.projectId) ?? null
    const status: IssueRowStatus | null = issue.cancelled ? 'Đã huỷ' : issue.editedAt !== null ? 'Đã sửa' : null
    return currentLines(issue, byIssue.get(issue.id) ?? [])
      .sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id))
      .map((line): IssueRow => {
        const material = line.materialId === null ? null : materials.get(line.materialId) ?? null
        const asset = line.assetId === null ? null : assets.get(line.assetId) ?? null
        const batch = line.batchId === null ? null : batches.get(line.batchId) ?? null
        const warehouse = line.warehouseId === null ? null : warehouses.get(line.warehouseId) ?? null
        const location = line.locationId === null ? null : locations.get(line.locationId) ?? null
        return {
          key: line.id,
          issue,
          line,
          project,
          projectLabel: project === null ? null : `${project.name} (${project.code})`,
          material,
          asset,
          batch,
          code: material?.code ?? null,
          name: material?.name ?? asset?.name ?? null,
          unit: material?.unit ?? asset?.unit ?? null,
          place: warehouse === null ? null : location === null ? warehouse : `${warehouse} / ${location}`,
          lot: batch !== null ? `${batch.batchNo} · HSD ${formatDay(batch.expiryDate)}` : asset?.mgmtCode ?? null,
          status,
        }
      })
  })
}

export type PersonRole = 'requester' | 'issuer' | 'receiver'

export interface IssueFilters {
  projectId: string | null
  search: string
  from: DayKey | null
  to: DayKey | null
  requester: string | null
  issuer: string | null
  receiver: string | null
  usageLocationId: string | null
  group: MaterialGroup | null
}

export const NO_FILTERS: IssueFilters = {
  projectId: null, search: '', from: null, to: null, requester: null, issuer: null, receiver: null,
  usageLocationId: null, group: null,
}

export function filterIssueRows(rows: IssueRow[], f: IssueFilters): IssueRow[] {
  return rows.filter((r) => {
    const i = r.issue
    if (f.projectId !== null && i.projectId !== f.projectId) return false
    if (f.from !== null && i.issuedOn < f.from) return false
    if (f.to !== null && i.issuedOn > f.to) return false
    if (f.requester !== null && i.requester?.name !== f.requester) return false
    if (f.issuer !== null && i.issuer?.name !== f.issuer) return false
    if (f.receiver !== null && i.receiver?.name !== f.receiver) return false
    if (f.usageLocationId !== null && i.usageLocationId !== f.usageLocationId) return false
    if (f.group !== null && r.material?.grp !== f.group) return false
    return matchesSearch([r.code, r.name, r.asset?.mgmtCode, r.batch?.batchNo].filter(Boolean).join(' '), f.search)
  })
}

/** How many filters are off their defaults (the phone's `Bộ lọc` badge). */
export function filterCount(f: IssueFilters): number {
  return [
    f.projectId !== null, f.search.trim() !== '', f.from !== null || f.to !== null, f.requester !== null,
    f.issuer !== null, f.receiver !== null, f.usageLocationId !== null, f.group !== null,
  ].filter(Boolean).length
}

/** The names stored as `role`, each once, for that person's filter. */
export function personNames(issues: Issue[], role: PersonRole): string[] {
  const names = new Set(issues.flatMap((i) => (i[role] === null ? [] : [i[role].name])))
  return [...names].sort(compareVt)
}
