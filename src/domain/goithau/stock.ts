import { GT_MSG } from './messages'
import type { GtMaterialPlan } from './paint'
import type { DayKey, GtIssue, GtMaterial, GtPaintSystem, GtStep, GtStockRow } from './types'

/**
 * Stock, receipts and issues (GT-CALC-P7, GT-STK-3/5). Stock = Σ received −
 * Σ issued over every date (R3-STOCK); an issue above it is blocked by the
 * server, and the forms say so before calling.
 */

const QTY = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 })

/** A quantity as gt_fmt_qty prints it: «1.234,5», «32». */
export function formatGtQty(n: number): string {
  return QTY.format(n)
}

export type GtReceiptStatus = 'none' | 'partial' | 'full' | 'over'

export interface GtStockSummaryRow {
  materialId: string
  /** The effective plan (AC-9). */
  plan: number | null
  received: number
  receivedPct: number | null
  issued: number
  stock: number
  /** «Còn phải cấp»: max(0, plan − received). */
  toSupply: number | null
  status: GtReceiptStatus | null
}

const ZERO = 1e-9

function receiptStatus(plan: number, received: number): GtReceiptStatus {
  if (received <= ZERO) return 'none'
  if (Math.abs(received - plan) <= ZERO) return 'full'
  return received < plan ? 'partial' : 'over'
}

/** «Tổng hợp» (GT-STK-6): one row per material in seq order; no plan → no status. */
export function stockSummary(
  materials: GtMaterial[],
  stock: GtStockRow[],
  plans: Map<string, GtMaterialPlan>,
): GtStockSummaryRow[] {
  const stockOf = new Map(stock.map((s) => [s.materialId, s]))
  return [...materials].sort((a, b) => a.seq - b.seq).map((m) => {
    const plan = plans.get(m.id)?.effective ?? null
    const received = stockOf.get(m.id)?.received ?? 0
    const issued = stockOf.get(m.id)?.issued ?? 0
    return {
      materialId: m.id,
      plan,
      received,
      receivedPct: plan !== null && plan > 0 ? received / plan : null,
      issued,
      stock: received - issued,
      toSupply: plan === null ? null : Math.max(0, plan - received),
      status: plan === null ? null : receiptStatus(plan, received),
    }
  })
}

/** A row of «Bảng vật tư» (R8-VT-2): the summary row plus what the table names and groups by. */
export interface GtMaterialTableRow extends GtStockSummaryRow {
  name: string
  unit: string
  grp: GtMaterial['grp']
  /** Admin only, as `materialPlans` gives them (AC-9): «Tính theo định mức» and «PMC chốt»; absent for anyone else. */
  computed?: number | null
  override?: number | null
  /** «SL còn phải cấp»: max(0, PMC dự kiến cấp − Đã nhận); null without a plan. */
  remaining: number | null
}

/**
 * «Bảng vật tư» (R8-VT-2): one list for paint, thinner, solvent and other
 * materials in material seq, from the same inputs as `stockSummary`.
 */
export function materialTableRows(
  materials: GtMaterial[],
  stock: GtStockRow[],
  plans: Map<string, GtMaterialPlan>,
): GtMaterialTableRow[] {
  const byId = new Map(materials.map((m) => [m.id, m]))
  return stockSummary(materials, stock, plans).map((row) => {
    const m = byId.get(row.materialId) as GtMaterial
    const plan = plans.get(row.materialId)
    const split = plan !== undefined && 'computed' in plan ? { computed: plan.computed ?? null, override: plan.override ?? null } : {}
    return {
      ...row,
      name: m.name,
      unit: m.unit,
      grp: m.grp,
      ...split,
      remaining: row.plan === null ? null : Math.max(0, row.plan - row.received),
    }
  })
}

/**
 * The totals under a ledger (Sổ nhận / Sổ xuất): Σ qty per material of the
 * listed rows, in material seq; `selected` empty = every material present,
 * else the selected ones (0 without a line). Rounded to numeric(14,3).
 */
export function ledgerTotals(
  rows: { materialId: string; qty: number }[],
  materials: GtMaterial[],
  selected: string[],
): { materialId: string; name: string; unit: string; total: number }[] {
  const sum = new Map<string, number>()
  for (const r of rows) sum.set(r.materialId, (sum.get(r.materialId) ?? 0) + r.qty)
  const wanted = new Set(selected.length > 0 ? selected : sum.keys())
  return [...materials]
    .filter((m) => wanted.has(m.id))
    .sort((a, b) => a.seq - b.seq)
    .map((m) => ({ materialId: m.id, name: m.name, unit: m.unit, total: Math.round((sum.get(m.id) ?? 0) * 1000) / 1000 }))
}

/**
 * «Vật tư khác» (GT-CALC-P7): solvents, other materials and the paints no
 * paint system computes, plan against what the package issued up to `upTo`.
 */
export function otherMaterials(
  materials: GtMaterial[],
  issues: GtIssue[],
  plans: Map<string, GtMaterialPlan>,
  computedIds: Set<string>,
  upTo: DayKey,
): { materialId: string; plan: number | null; issued: number; remaining: number | null; pct: number | null }[] {
  const issued = new Map<string, number>()
  for (const i of issues) if (i.workDate <= upTo) issued.set(i.materialId, (issued.get(i.materialId) ?? 0) + i.qty)
  return [...materials]
    .filter((m) => m.grp === 'solvent' || m.grp === 'other' || (m.grp === 'paint' && !computedIds.has(m.id)))
    .sort((a, b) => a.seq - b.seq)
    .map((m) => {
      const plan = plans.get(m.id)?.effective ?? null
      const out = issued.get(m.id) ?? 0
      return {
        materialId: m.id,
        plan,
        issued: out,
        remaining: plan === null ? null : plan - out,
        pct: plan !== null && plan > 0 ? out / plan : null,
      }
    })
}

/** What may be issued of `materialId`: its stock, plus the edited issue's own qty when it is of the same material. */
export function availableFor(
  stock: GtStockRow | undefined,
  editing: { materialId: string; qty: number } | null | undefined,
  materialId: string,
): number {
  const own = editing && editing.materialId === materialId ? editing.qty : 0
  return (stock?.received ?? 0) - (stock?.issued ?? 0) + own
}

export type IssueStep =
  | { kind: 'none' }
  | { kind: 'auto'; stepId: string }
  | { kind: 'ask'; stepIds: string[] }
  | { kind: 'needLeaf' }
  | { kind: 'refused' }

/**
 * GT-STK-3, as gt_save_issue resolves it (§2.9 step 8): a SYSTEM paint (named
 * by any paint system of the package, CR3-20) needs a leaf, then the leaf's
 * steps whose system uses it decide -- none refused, one taken, several asked
 * (in step seq order). Any other material takes no step.
 */
export function issueStepOptions(
  itemId: string | null,
  material: GtMaterial,
  systems: GtPaintSystem[],
  steps: GtStep[],
): IssueStep {
  const isSystemPaint = material.grp === 'paint' && systems.some((s) => s.paintId === material.id)
  if (!isSystemPaint) return { kind: 'none' }
  if (itemId === null) return { kind: 'needLeaf' }
  const using = new Set(systems.filter((s) => s.itemId === itemId && s.paintId === material.id).map((s) => s.stepId))
  const stepIds = steps.filter((s) => using.has(s.id)).sort((a, b) => a.seq - b.seq).map((s) => s.id)
  if (stepIds.length === 0) return { kind: 'refused' }
  if (stepIds.length === 1) return { kind: 'auto', stepId: stepIds[0] }
  return { kind: 'ask', stepIds }
}

const MAX_QTY = 99_999_999_999.999

/** §2.9 step 7: > 0, at most 3 decimals, numeric(14,3). */
function qtyError(qty: number | null): string | null {
  if (qty === null || !Number.isFinite(qty) || qty <= 0) return GT_MSG.qtyInvalid
  if (Number(qty.toFixed(3)) !== qty) return GT_MSG.qtyDecimals
  if (qty > MAX_QTY) return GT_MSG.qtyTooLarge
  return null
}

/** The issue form's check: material, quantity, note, the step resolution, then the stock (GT-STK-5). */
export function issueDraftError(a: {
  itemId: string | null
  stepId: string | null
  material: GtMaterial | null
  qty: number | null
  available: number
  resolution: IssueStep
  note: string
}): string | null {
  if (a.material === null) return GT_MSG.materialRequired
  const qty = qtyError(a.qty)
  if (qty) return qty
  if (a.note.length > 1000) return GT_MSG.noteTooLong
  const r = a.resolution
  if (r.kind === 'needLeaf') return GT_MSG.issueNeedsLeaf
  if (r.kind === 'refused') return GT_MSG.issuePaintNotInSystem
  if (r.kind === 'ask' && a.stepId === null) return GT_MSG.issueStepRequired
  if (r.kind === 'ask' && !r.stepIds.includes(a.stepId as string)) return GT_MSG.issueStepInvalid
  if (r.kind === 'auto' && a.stepId !== null && a.stepId !== r.stepId) return GT_MSG.issueStepInvalid
  if (r.kind === 'none' && a.stepId !== null) return GT_MSG.issueStepNotAllowed
  if ((a.qty as number) > a.available + ZERO) return GT_MSG.overIssue(formatGtQty(a.available), a.material.unit)
  return null
}

/** The receipt form's check: material, quantity, slip number (≤ 50), note (≤ 1000). */
export function receiptDraftError(a: {
  material: GtMaterial | null
  qty: number | null
  slipNo: string | null
  note: string
}): string | null {
  if (a.material === null) return GT_MSG.materialRequired
  const qty = qtyError(a.qty)
  if (qty) return qty
  if (a.slipNo !== null && a.slipNo.trim().length > 50) return GT_MSG.slipTooLong
  if (a.note.length > 1000) return GT_MSG.noteTooLong
  return null
}
