import type { StatusTone } from '../../components/StatusPill'
import type { LineStatus } from './calc'
import type {
  AssetStatus, DayKey, ImportLogKind, MaterialGroup, MovementKind, PurchaseStatus, ReturnCondition,
} from './types'

/**
 * Vật tư display formats and labels: Vietnamese separators ("1.540",
 * "12,5"), DD/MM/YYYY days, and "-" for anything a row does not have (the
 * rule of `lib/format.ts`).
 */

export const MISSING = '-'

const QTY = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
const MONEY = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 })
const PCT = new Intl.NumberFormat('vi-VN', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })

const missing = (n: number | null): n is null => n === null || !Number.isFinite(n)

/** Rounded first so a value that rounds to zero never prints as "-0". */
function shown(n: number, places: number): number {
  const f = 10 ** places
  const r = Math.round(n * f) / f
  return r === 0 ? 0 : r
}

/** A quantity: at most two decimals, trailing zeros dropped. */
export function formatQty(n: number | null): string {
  return missing(n) ? MISSING : QTY.format(shown(n, 2))
}

/** Money in VND, no decimals. */
export function formatMoney(n: number | null): string {
  return missing(n) ? MISSING : MONEY.format(shown(n, 0))
}

/** A ratio as a percentage with one decimal: 0.485 → "48,5%". */
export function formatPct(ratio: number | null): string {
  return missing(ratio) ? MISSING : PCT.format(shown(ratio, 3))
}

/** `YYYY-MM-DD` → `DD/MM/YYYY`. */
export function formatDay(day: DayKey | null): string {
  if (!day) return MISSING
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
}

/** ALR-1 / Giao trễ copy. */
export function formatLate(days: number): string {
  return `trễ ${days} ngày`
}

export const GROUP_LABEL: Record<MaterialGroup, string> = {
  VTTH: 'VTTH',
  CCDC: 'CCDC',
  MMTB: 'MMTB',
  BHLD: 'BHLĐ',
  VTTH_SON: 'VTTH Sơn',
  HAT_MAI: 'Hạt mài',
}

export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  requested: 'Đã đề xuất',
  buying: 'Đang mua',
  shipping: 'Đang giao',
}

export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = {
  in_stock: 'Trong kho',
  issued: 'Đang cấp',
  repair: 'Chờ sửa',
  disposed: 'Đã thanh lý',
}

export const CONDITION_LABEL: Record<ReturnCondition, string> = {
  new: 'Mới',
  used: 'Đã sử dụng',
  good: 'Tốt',
  damaged: 'Hư hỏng – cần sửa chữa',
  disposed: 'Thanh lý – trả lại XTBTH',
}

/** By `String(project.active)`. */
export const PROJECT_STATUS_LABEL: Record<'true' | 'false', string> = {
  true: 'Đang hoạt động',
  false: 'Ngưng',
}

export const MOVEMENT_LABEL: Record<MovementKind, string> = {
  opening: 'Tồn đầu',
  putaway: 'Nhập kho',
  other_in: 'Nhập khác',
  issue: 'Cấp phát',
  adjust: 'Kiểm kê',
  transfer_out: 'Chuyển đi',
  transfer_in: 'Chuyển đến',
}

/** The import names of Cấu hình · Import lịch sử and the PDX upload (spec §16). */
export const IMPORT_KIND_LABEL: Record<ImportLogKind, string> = {
  catalogue: 'Danh mục',
  projects: 'Dự án',
  budget: 'Budget',
  request_doc: 'Phiếu đề xuất',
  request_history: 'Lịch sử đề xuất',
  issue_history: 'Lịch sử cấp phát',
  asset_history: 'Tài sản',
  opening_stock: 'Tồn đầu',
}

/** The tone of a request line's status (C6), in Đề xuất mua and Truy xuất alike. A type-only import: no UI here. */
export const LINE_STATUS_TONE: Record<LineStatus, StatusTone> = {
  'Đã đề xuất': 'slate',
  'Đang mua': 'info',
  'Đang giao': 'accent',
  'Nhận một phần': 'gold',
  'Đã nhận đủ': 'ok',
  'Đã nhập kho một phần': 'gold',
  'Đã nhập kho': 'ok',
  'Giao thiếu (đóng)': 'warn',
  Huỷ: 'off',
}
