import { daysBetween } from './alerts'
import type {
  Asset, BudgetLine, DayKey, Delivery, LineProgress, Material, Movement, ProjectFigures, RequestLine, StockRow,
} from './types'

/**
 * The Vật tư formulas (spec §4 VT-CALC, §21 B6/B37/B38/C6/C9), pure: the
 * screens, the dashboard and the exports all read their numbers from here.
 * Never imports React or antd.
 *
 * Quantities are `numeric(14,2)`; sums made here in binary floating point
 * are rounded back to the cent so 0.1 + 0.2 never shows as a stray 0,3 or
 * tips a comparison.
 */

const round2 = (n: number): number => {
  const r = Math.round(n * 100) / 100
  return r === 0 ? 0 : r
}

/** One row of the Budget / project tables. */
export interface CalcRow {
  budget: number | null
  requested: number
  pctRequested: number | null
  delivered: number
  undelivered: number
  issued: number
  returned: number
  pctUsed: number | null
  budgetLeft: number | null
  projectStock: number
  needToBuy: number
}

type Figures = Omit<ProjectFigures, 'projectId' | 'materialId'>

/**
 * B, R, D, U, I, T and what follows from them: the percentages only against
 * a budget above 0, "budget còn lại" B − R (negative allowed), "tồn kho theo
 * dự án" R − I + T (Q15), "nhu cầu mua thêm" max(B − R, 0) with no budget as 0.
 */
export function calcRow(f: Pick<ProjectFigures, 'budget' | 'requested' | 'delivered' | 'undelivered' | 'issued' | 'returned'>): CalcRow {
  const b = f.budget
  const hasBudget = b !== null && b > 0
  return {
    budget: b,
    requested: f.requested,
    pctRequested: hasBudget ? f.requested / b : null,
    delivered: f.delivered,
    undelivered: f.undelivered,
    issued: f.issued,
    returned: f.returned,
    pctUsed: hasBudget ? f.issued / b : null,
    budgetLeft: b === null ? null : round2(b - f.requested),
    projectStock: round2(f.requested - f.issued + f.returned),
    needToBuy: Math.max(round2((b ?? 0) - f.requested), 0),
  }
}

const FIGURE_KEYS = [
  'requested', 'delivered', 'undelivered', 'stored', 'issued', 'returned', 'returnedGood', 'returnedRepair',
  'returnedDisposed',
] as const

/** Totals of several rows; the budget sums the rows that have one, and is null when none has. */
export function sumFigures(rows: ProjectFigures[]): Figures {
  let budget: number | null = null
  const sums = Object.fromEntries(FIGURE_KEYS.map((k) => [k, 0])) as Record<(typeof FIGURE_KEYS)[number], number>
  for (const r of rows) {
    if (r.budget !== null) budget = (budget ?? 0) + r.budget
    for (const k of FIGURE_KEYS) sums[k] += r[k]
  }
  for (const k of FIGURE_KEYS) sums[k] = round2(sums[k])
  return { budget: budget === null ? null : round2(budget), ...sums }
}

/** "Toàn xưởng": every project's figures summed per material, in first-seen order. */
export function workshopRows(rows: ProjectFigures[]): Map<string, Figures> {
  const groups = new Map<string, ProjectFigures[]>()
  for (const r of rows) {
    const g = groups.get(r.materialId)
    if (g) g.push(r)
    else groups.set(r.materialId, [r])
  }
  return new Map([...groups].map(([m, g]) => [m, sumFigures(g)]))
}

/**
 * The workshop's physical stock of every material: the stock rows (expired
 * batches included, B35) plus one per active in-stock asset; assets under
 * repair are "Chờ sửa", not stock (B7).
 */
export function stockByMaterial(stock: StockRow[], assets: Asset[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const s of stock) out.set(s.materialId, (out.get(s.materialId) ?? 0) + s.qty)
  for (const a of assets) {
    if (a.materialId === null || !a.active || a.status !== 'in_stock') continue
    out.set(a.materialId, (out.get(a.materialId) ?? 0) + 1)
  }
  for (const [m, q] of out) out.set(m, round2(q))
  return out
}

/** "Tồn kho xưởng" of one material. */
export function physicalStock(materialId: string, stock: StockRow[], assets: Asset[]): number {
  return stockByMaterial(
    stock.filter((s) => s.materialId === materialId),
    assets.filter((a) => a.materialId === materialId),
  ).get(materialId) ?? 0
}

/** "Giá trị": qty × unit price, none without a price. */
export function valueOf(qty: number, unitPrice: number | null): number | null {
  return unitPrice === null ? null : qty * unitPrice
}

/** A value total that leaves unpriced items out and says how many it left (B38: "N mã chưa có đơn giá"). */
export function totalValue(items: Array<{ qty: number; unitPrice: number | null }>): { value: number; unpriced: number } {
  let value = 0
  let unpriced = 0
  for (const i of items) {
    if (i.unitPrice === null) unpriced += 1
    else value += i.qty * i.unitPrice
  }
  return { value, unpriced }
}

/** Ngoài budget (B5/B6): no line for the project and material, a removed line, or a line of 0. */
export function outsideBudget(line: BudgetLine | undefined): boolean {
  return line === undefined || line.removedAt !== null || line.qty === 0
}

/** "Còn thiếu" (STK-6, ALR-7): max(B − D, 0), no budget as 0. */
export function shortage(f: ProjectFigures): number {
  return Math.max(round2((f.budget ?? 0) - f.delivered), 0)
}

const isOpen = (l: RequestLine): boolean => !l.closed && !l.cancelled

function addTo(map: Map<string, number>, key: string, n: number): void {
  map.set(key, round2((map.get(key) ?? 0) + n))
}

/**
 * "Đã đặt mua" per material (B37): the quantity of open, non-cancelled
 * lines whose purchase status is Đang mua or Đang giao. The whole line
 * quantity, as B37 rules; what is still awaited is `pendingDelivery`.
 */
export function orderedOpen(lines: RequestLine[], _progress: Map<string, LineProgress>): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of lines) {
    if (isOpen(l) && (l.purchaseStatus === 'buying' || l.purchaseStatus === 'shipping')) addTo(out, l.materialId, l.qty)
  }
  return out
}

/** "Đang chờ giao" per material (B37): Σ max(qty − delivered, 0) over open, non-cancelled lines. */
export function pendingDelivery(lines: RequestLine[], progress: Map<string, LineProgress>): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of lines) {
    if (isOpen(l)) addTo(out, l.materialId, Math.max(l.qty - (progress.get(l.id)?.delivered ?? 0), 0))
  }
  return out
}

export type LineStatus =
  | 'Huỷ' | 'Giao thiếu (đóng)' | 'Đã nhập kho' | 'Đã nhập kho một phần' | 'Đã nhận đủ' | 'Nhận một phần'
  | 'Đang giao' | 'Đang mua' | 'Đã đề xuất'

const PURCHASE_STATUS: Record<RequestLine['purchaseStatus'], LineStatus> = {
  requested: 'Đã đề xuất',
  buying: 'Đang mua',
  shipping: 'Đang giao',
}

/**
 * A request line's status (PDX, C6), first match wins: cancelled; closed
 * short ("Giao thiếu"); put away in full or in part; received in full or in
 * part; else its purchase status.
 */
export function lineStatus(line: RequestLine, p: LineProgress | undefined): LineStatus {
  const delivered = p?.delivered ?? 0
  const putAway = p?.putAway ?? 0
  if (line.cancelled) return 'Huỷ'
  if (line.closed && delivered < line.qty) return 'Giao thiếu (đóng)'
  if (putAway >= line.qty) return 'Đã nhập kho'
  if (putAway > 0) return 'Đã nhập kho một phần'
  if (delivered >= line.qty) return 'Đã nhận đủ'
  if (delivered > 0) return 'Nhận một phần'
  return PURCHASE_STATUS[line.purchaseStatus]
}

/** Days an open line is past its need-by day while not fully delivered (ALR-1); null when it is not late. */
export function lineLateDays(line: RequestLine, p: LineProgress | undefined, today: DayKey): number | null {
  if (line.cancelled || line.closed || line.needBy === null) return null
  if ((p?.delivered ?? 0) >= line.qty || !(today > line.needBy)) return null
  return daysBetween(line.needBy, today)
}

/** "Giao trễ N ngày" of one delivery: delivered after the line's need-by day. */
export function deliveryLateDays(d: Delivery, line: RequestLine): number | null {
  if (line.needBy === null) return null
  const late = daysBetween(line.needBy, d.deliveredOn)
  return late > 0 ? late : null
}

/** Net use (C9, "Trend sử dụng", top materials): issued less what came back to good stock. */
export function netUsed(f: ProjectFigures): number {
  return round2(f.issued - f.returnedGood)
}

/**
 * The value of the quantity stock held at the end of each month (Phân tích):
 * every non-cancelled movement dated on or before that month's last day,
 * priced at today's unit price; unpriced materials left out (B38). Assets
 * are not movements (B7) and do not count here.
 */
export function monthlyStockValue(movements: Movement[], materials: Material[], months: string[]): Array<{ month: string; value: number }> {
  const price = new Map<string, number>()
  for (const m of materials) if (m.unitPrice !== null) price.set(m.id, m.unitPrice)
  const byMonth = new Map<string, number>()
  for (const mv of movements) {
    const p = price.get(mv.materialId)
    if (mv.cancelled || p === undefined) continue
    const k = mv.occurredOn.slice(0, 7)
    byMonth.set(k, (byMonth.get(k) ?? 0) + mv.qty * p)
  }
  const entries = [...byMonth].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return months.map((month) => {
    let value = 0
    for (const [k, v] of entries) {
      if (k > month) break
      value += v
    }
    return { month, value: round2(value) }
  })
}
