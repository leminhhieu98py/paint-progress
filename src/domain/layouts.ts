import { formatGtQty } from './goithau/stock'
import { shapeUnits } from './shape'
import type { Cell, DeckLayout, LayoutQtyMode, Point, WorkLayout } from './types'

/**
 * A deck's drawings (layouts, 5.0.0 / R8-SAN): the denominator of each, the
 * split of a layout's total over its bays, the per-work weights and their
 * rounding (R8-RUL-4), and the texts the 0064 functions raise. Pure; the
 * progress maths over layouts lives in `progress.ts`.
 */

/**
 * Every text the Sàn functions of 0063/0064 raise (contract §2.4, §3.4-§3.6),
 * verbatim. The API shows server errors as they come; these are for the
 * client pre-checks, which must say exactly what the server would. `%s` is
 * filled in order by `fillMsg`; quantities are printed by `formatGtQty`
 * (= `gt_fmt_qty`).
 */
export const LAYOUT_MSG = {
  adminOnly: 'Chỉ admin được cấu hình sàn',
  gsCannotDraw: 'Bạn không có quyền vẽ ô trên bản vẽ này',
  layoutMissing: 'Không tìm thấy bản vẽ của sàn',
  deckMissing: 'Không tìm thấy sàn',
  qtyInvalid: 'Khối lượng không hợp lệ',
  cellQtyInvalid: 'Ô %s: khối lượng không hợp lệ',
  nameRequired: 'Nhập tên bản vẽ',
  nameTooLong: 'Tên bản vẽ tối đa 100 ký tự',
  nameDuplicate: 'Bản vẽ «%s» đã có trong sàn',
  qtyModeInvalid: 'Cách chia khối lượng không hợp lệ',
  ceilingRequired: 'Nhập khối lượng trần khi cho Giám sát tự vẽ ô',
  ceilingBelowCells: 'Khối lượng trần nhỏ hơn tổng khối lượng các ô hiện có (%s)',
  imagePathInvalid: 'Đường dẫn bản vẽ không hợp lệ',
  imageSizeInvalid: 'Kích thước bản vẽ không hợp lệ',
  listChanged: 'Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại',
  lastLayout: 'Sàn phải có ít nhất một bản vẽ',
  confirmName: 'Gõ đúng tên bản vẽ để xác nhận xoá',
  deckNotInWork: 'Sàn không thuộc công việc này',
  weightRange: 'Tỷ trọng phải từ 0% đến 100%',
  weightSum: 'Tổng tỷ trọng các bản vẽ phải bằng 100%',
  gsQtyAdminOnly: 'Chỉ admin được đổi khối lượng bản vẽ',
  cellsInvalid: 'Dữ liệu không hợp lệ (cells)',
  inheritInvalid: 'Dữ liệu không hợp lệ (inherit)',
  tooManyCells: 'Tối đa 5000 ô một lần',
  cellCodeRequired: 'Mã ô không được trống',
  cellCodeTooLong: 'Mã ô tối đa 50 ký tự',
  cellCodeDuplicate: 'Mã ô %s bị trùng',
  cellPositionInvalid: 'Ô %s: vị trí không hợp lệ',
  manualOverTotal: 'Tổng khối lượng nhập tay (%s) vượt tổng khối lượng bản vẽ (%s)',
  cellHasProgressDelete: 'Ô %s đã có tiến độ, không xoá được',
  cellHasProgressReshape: 'Ô %s đã có tiến độ, không sửa hình được',
  overCeiling: 'Tổng khối lượng các ô (%s) vượt khối lượng trần (%s)',
  gtDrawingMissing: 'Không tìm thấy bản vẽ gói thầu',
  gtDrawingNoImage: 'Bản vẽ gói thầu chưa có ảnh',
  gtDrawingNoZone: 'Bản vẽ gói thầu chưa có zone',
  gtCopyPickLayout: 'Sàn có nhiều bản vẽ, chọn bản vẽ cần sao chép',
  deckNoDrawing: 'Sàn chưa có bản vẽ',
  deckTotalTooLarge: 'Tổng khối lượng của sàn quá lớn',
  deckColumnsMoved: 'Sàn đã chuyển sang nhiều bản vẽ: tải lại trang để dùng bản mới',
  deckHasLayouts: 'Sàn có nhiều bản vẽ: tải lại trang để dùng bản mới',
  cellNotInZoneLayout: 'Ô không thuộc bản vẽ của zone',
} as const

/** `template` with each `%s` replaced, in order, by the next argument. */
export function fillMsg(template: string, ...args: string[]): string {
  let i = 0
  return template.replace(/%s/g, () => args[i++] ?? '')
}

/** A cell that belongs to `layout`: it names it, or it names none (the single-layout rule). */
const isOf = (layout: DeckLayout) => (c: Pick<Cell, 'layoutId'>): boolean =>
  c.layoutId === undefined || c.layoutId === layout.id

/** A layout the GS draws whose bays share the ceiling by drawn area (R9B-SHAPE «GS area split»). */
export const sharesCeiling = (layout: Pick<DeckLayout, 'gsEdit' | 'gsAreaSplit'>): boolean =>
  layout.gsEdit && Boolean(layout.gsAreaSplit)

/**
 * D_L, the layout's denominator (contract §2.3, CR5-4): the admin's total;
 * for a layout the GS draws the ceiling when its bays share it by area, else
 * the sum of its bays' quantities. Cells naming another layout are left out.
 */
export function layoutDenominator(layout: DeckLayout, cells: readonly Pick<Cell, 'areaM2' | 'layoutId'>[]): number {
  if (!layout.gsEdit) return layout.totalQty
  if (sharesCeiling(layout)) return layout.gsCeilingQty ?? 0
  return cells.filter(isOf(layout)).reduce((sum, c) => sum + c.areaM2, 0)
}

/** q_L, the quantity a default weight share is taken of (R8-RUL-2): D_L; the ceiling for a GS layout with no bays. */
export function defaultLayoutQty(layout: DeckLayout, cells: readonly Pick<Cell, 'areaM2' | 'layoutId'>[]): number {
  if (layout.gsEdit && !cells.some(isOf(layout))) return layout.gsCeilingQty ?? 0
  return layoutDenominator(layout, cells)
}

/**
 * The bays of one layout. A deck with one layout (or none recorded) gives it
 * every bay whatever its `layoutId`, missing included; otherwise by `layoutId`.
 */
export function cellsOfLayout<C extends Pick<Cell, 'layoutId'>>(
  deck: { cells: C[]; layouts?: DeckLayout[] }, layoutId: string,
): C[] {
  if (!deck.layouts || deck.layouts.length <= 1) return deck.cells
  return deck.cells.filter((c) => c.layoutId === layoutId)
}

/** A bay code as the screens print it (R8-SAN-7): «<layout> · <code>» on a deck with several layouts. */
export function layoutCodeLabel(layoutName: string, code: string, multi: boolean): string {
  return multi ? `${layoutName} · ${code}` : code
}

/** What `splitLayoutQuantities` reads of a bay. */
export interface SplitCell {
  code: string
  w: number
  h: number
  poly?: Point[] | null
  qtyManual?: boolean
  areaM2: number
}

const toMilli = (x: number): number => Math.round(x * 1000)

/**
 * A layout's total over its bays (contract §4.5). Manual bays keep their
 * quantity; the rest R = total − Σ manual is divided by drawn area ('area')
 * or equally ('even'); 'manual' keeps every value. Rounded to 3 decimals in
 * integer thousandths, the residue on the largest share (ties: the lowest
 * code). When rounding up a tiny total over many bays would leave the largest
 * below zero, the shares are rounded down instead. R < 0 is refused with the
 * server's text and the cells come back unchanged. Every other field of a
 * cell is kept.
 *
 * The digits are those of 0066 `layout_area_shares`: whole numbers only, on
 * the coordinates as they are stored.
 */
export function splitLayoutQuantities<T extends SplitCell>(
  mode: LayoutQtyMode, total: number, cells: readonly T[],
): { cells: T[]; error: string | null } {
  if (mode === 'manual') return { cells: [...cells], error: null }
  const manualMilli = cells.filter((c) => c.qtyManual).reduce((s, c) => s + toMilli(c.areaM2), 0)
  const restMilli = toMilli(total) - manualMilli
  if (restMilli < 0) {
    return {
      cells: [...cells],
      error: fillMsg(LAYOUT_MSG.manualOverTotal, formatGtQty(manualMilli / 1000), formatGtQty(total)),
    }
  }
  const rest = cells.map((c, i) => ({ c, i })).filter(({ c }) => !c.qtyManual)
  if (rest.length === 0) return { cells: [...cells], error: null }

  let shares = rest.map(({ c }) => (mode === 'area' ? BigInt(shapeUnits(c)) : 1n))
  let whole = shares.reduce((s, a) => s + a, 0n)
  if (whole === 0n) {
    shares = rest.map(() => 1n)
    whole = BigInt(rest.length)
  }
  let largest = 0
  for (let k = 1; k < shares.length; k++) {
    if (shares[k] > shares[largest] || (shares[k] === shares[largest] && rest[k].c.code < rest[largest].c.code)) largest = k
  }
  const shared = BigInt(restMilli)
  const settled = (part: (a: bigint) => bigint): bigint[] => {
    const milli = shares.map(part)
    milli[largest] += shared - milli.reduce((s, m) => s + m, 0n)
    return milli
  }
  let milli = settled((a) => (2n * shared * a + whole) / (2n * whole))
  if (milli[largest] < 0n) milli = settled((a) => (shared * a) / whole)

  const out = [...cells]
  rest.forEach(({ i }, k) => {
    out[i] = { ...cells[i], areaM2: Number(milli[k]) / 1000 }
  })
  return { cells: out, error: null }
}

// ---------------------------------------------------------------------------
// Weights (R8-RUL-4, contract §3.5): bigint units of 1e-10, rounding half
// away from zero as Postgres round(numeric) does; the SQL of 0064 computes
// the same digits.
// ---------------------------------------------------------------------------

/** One layout's weight within a (work, deck); `seq` breaks residue ties. */
export interface LayoutWeight {
  layoutId: string
  seq: number
  weight: number
}

/** A layout's default-share quantity q (`defaultLayoutQty`). */
export interface LayoutQty {
  layoutId: string
  seq: number
  qty: number
}

const ONE = 10_000_000_000n
const HALF = 5_000_000_000n
const toUnits = (w: number): bigint => BigInt(Math.round(w * 1e10))
const fromUnits = (x: bigint): number => Number(x) / 1e10
const mulRound = (a: bigint, b: bigint): bigint => (a * b + HALF) / ONE
const divRound = (a: bigint, b: bigint): bigint => (a * ONE + b / 2n) / b

interface Units { layoutId: string; seq: number; units: bigint }

/** Residue 1 − Σ onto the largest weight (ties: lowest seq), then back to numbers. */
function settle(entries: Units[]): LayoutWeight[] {
  if (entries.length > 0) {
    const diff = ONE - entries.reduce((s, e) => s + e.units, 0n)
    if (diff !== 0n) {
      let top = entries[0]
      for (const e of entries) {
        if (e.units > top.units || (e.units === top.units && e.seq < top.seq)) top = e
      }
      top.units += diff
    }
  }
  return entries.map((e) => ({ layoutId: e.layoutId, seq: e.seq, weight: fromUnits(e.units) }))
}

/** Default shares (`layout_default_weights`): round(q_i / Σq, 10); Σq = 0 → 1/n; residue. */
export function defaultLayoutWeights(q: readonly LayoutQty[]): LayoutWeight[] {
  const milli = q.map((x) => BigInt(toMilli(x.qty)))
  const whole = milli.reduce((s, m) => s + m, 0n)
  const n = BigInt(q.length)
  return settle(q.map((x, i) => ({
    layoutId: x.layoutId,
    seq: x.seq,
    units: whole > 0n ? divRound(milli[i], whole) : divRound(1n, n),
  })))
}

/**
 * A layout added with share s (`create_deck_layout`, s = q_new / Σq over all
 * layouts including the new one, 0 when Σq = 0): s_r = round(s, 10), every
 * other weight × (1 − s_r) rounded, the new one s_r, residue.
 */
export function rescaleWeightsOnAdd(
  weights: readonly LayoutWeight[], newLayout: { layoutId: string; seq: number }, share: number,
): LayoutWeight[] {
  let s = toUnits(share)
  if (s < 0n) s = 0n
  if (s > ONE) s = ONE
  const factor = ONE - s
  return settle([
    ...weights.map((w) => ({ layoutId: w.layoutId, seq: w.seq, units: mulRound(toUnits(w.weight), factor) })),
    { layoutId: newLayout.layoutId, seq: newLayout.seq, units: s },
  ])
}

/**
 * A layout deleted (`delete_deck_layout`): the others divided by what they
 * held, R; R = 0 → the default shares of q over the remaining layouts (all
 * q = 0 → 1/n); residue.
 */
export function rescaleWeightsOnDelete(
  weights: readonly LayoutWeight[], deletedId: string, q: readonly LayoutQty[],
): LayoutWeight[] {
  const rest = weights.filter((w) => w.layoutId !== deletedId)
  const units = rest.map((w) => toUnits(w.weight))
  const held = units.reduce((s, u) => s + u, 0n)
  if (held > 0n) {
    return settle(rest.map((w, i) => ({ layoutId: w.layoutId, seq: w.seq, units: divRound(units[i], held) })))
  }
  const qty = new Map(q.map((x) => [x.layoutId, x.qty]))
  return defaultLayoutWeights(rest.map((w) => ({ layoutId: w.layoutId, seq: w.seq, qty: qty.get(w.layoutId) ?? 0 })))
}

/** Σ weights within 1e-5 of 1 (`abs(Σ − 1) ≤ 0.00001`, as `work_layouts_assert_sum`), each at 10 decimals. */
export function weightsSumOk(weights: ReadonlyArray<{ weight: number }> | ReadonlyMap<string, number>): boolean {
  const values = Array.isArray(weights)
    ? (weights as ReadonlyArray<{ weight: number }>).map((w) => w.weight)
    : [...(weights as ReadonlyMap<string, number>).values()]
  const total = values.reduce((s, w) => s + toUnits(w), 0n)
  const diff = total > ONE ? total - ONE : ONE - total
  return diff <= 100_000n
}

/** One (work, deck)'s weights by layout id, or undefined when there are none (then: default shares). */
export function layoutWeightMap(
  rows: readonly WorkLayout[], workId: string, deckId: string,
): Map<string, number> | undefined {
  const mine = rows.filter((r) => r.workId === workId && r.deckId === deckId)
  return mine.length > 0 ? new Map(mine.map((r) => [r.layoutId, r.weight])) : undefined
}
