import { outsideBudget } from './calc'
import type { BudgetLine, Material, ProjectFigures } from './types'

/**
 * The warnings of a draft Cấp phát (C15, ISS-3), shown per line before the
 * save and again after it. Each is the alert of the same name evaluated as
 * if the draft were already issued: ALR-11, ALR-2, ALR-5, ALR-3, ALR-6, and
 * B6's "Ngoài budget". A line sees the lines above it of the same material
 * (cumulative), the order the RPC writes them in (B24).
 *
 * The figures and stock passed in MUST exclude the draft lines, since the
 * draft is added here. "After save": reuse the pre-save context rather than
 * re-reading. Admin edit of an issue: subtract that issue's old lines from
 * `issued` and add them back to `stock` first.
 */

export type IssueWarningKind =
  | 'below_threshold' | 'over_request' | 'over_budget' | 'over_received' | 'workshop_over' | 'outside_budget'

export const ISSUE_WARNING_LABEL: Record<IssueWarningKind, string> = {
  below_threshold: 'Tồn ≤ ngưỡng',
  over_request: 'Vượt Budget',
  over_budget: 'Vượt dự trù',
  over_received: 'Vượt số lượng mua',
  workshop_over: 'Toàn xưởng vượt dự kiến',
  outside_budget: 'Ngoài budget',
}

/** A line being typed: an asset line counts 1, an asset without a material has no figures. */
export interface DraftIssueLine { materialId: string | null; qty: number }

const round2 = (n: number): number => {
  const r = Math.round(n * 100) / 100
  return r === 0 ? 0 : r
}

/** Per line, the warnings in `IssueWarningKind` order. */
export function issueWarnings(
  projectId: string,
  lines: DraftIssueLine[],
  ctx: { figures: ProjectFigures[]; budgetLines: BudgetLine[]; materials: Material[]; stock: Map<string, number> },
): IssueWarningKind[][] {
  const materials = new Map(ctx.materials.map((m) => [m.id, m]))
  const own = new Map<string, ProjectFigures>()
  const workshop = new Map<string, { budget: number; issued: number }>()
  for (const f of ctx.figures) {
    if (f.projectId === projectId) own.set(f.materialId, f)
    const w = workshop.get(f.materialId) ?? { budget: 0, issued: 0 }
    w.budget += f.budget ?? 0
    w.issued += f.issued
    workshop.set(f.materialId, w)
  }
  const budgetLine = new Map(
    ctx.budgetLines.filter((b) => b.projectId === projectId).map((b) => [b.materialId, b]),
  )

  const drafted = new Map<string, number>()
  return lines.map((line) => {
    const m = line.materialId
    if (m === null) return []
    const cum = (drafted.get(m) ?? 0) + line.qty
    drafted.set(m, cum)

    const out: IssueWarningKind[] = []
    const material = materials.get(m)
    const left = round2((ctx.stock.get(m) ?? 0) - cum)
    if (material && material.active && material.warnThreshold !== null && left <= material.warnThreshold) {
      out.push('below_threshold')
    }
    const f = own.get(m)
    const issued = (f?.issued ?? 0) + cum
    if (round2(issued - (f?.requested ?? 0)) > 0) out.push('over_request')
    const b = f?.budget ?? null
    if (b !== null && b > 0 && round2(issued - b) > 0) out.push('over_budget')
    if (round2(issued - (f?.delivered ?? 0)) > 0) out.push('over_received')
    const w = workshop.get(m) ?? { budget: 0, issued: 0 }
    if (round2(w.budget) > 0 && round2(w.issued + cum - w.budget) > 0) out.push('workshop_over')
    if (outsideBudget(budgetLine.get(m))) out.push('outside_budget')
    return out
  })
}
