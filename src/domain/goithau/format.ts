import type { GtForecastBasis } from './forecast'
import type { GtPaintStatus, GtThinnerStatus } from './paint'
import type { GtReceiptStatus } from './stock'
import type { GtItemMode, GtMaterialGroup, GtPackageStatus, GtRoleKind, GtShift } from './types'

/** Gói thầu labels and the one number shape of its own (a 0..100 percentage). */

export const PACKAGE_STATUS_LABEL: Record<GtPackageStatus, string> = { active: 'Đang thi công', done: 'Hoàn thành' }

export const ITEM_MODE_LABEL: Record<GtItemMode, string> = { zones: 'Theo zone', percent: 'Theo %' }

export const CONTRACTOR_STATUS_LABEL = (active: boolean): string => (active ? 'Đang hợp tác' : 'Ngưng hợp tác')

/** Rounded as a numeric(…, 2) column keeps it (areas, % values). */
export const round2 = (n: number): number => Math.round(n * 100) / 100

/** Rounded as a numeric(…, 6) column keeps it (weights). */
export const round6 = (n: number): number => Math.round(n * 1e6) / 1e6

const PCT_VALUE = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** A percentage already on the 0..100 scale (a step's entered %): 60 → "60,00%". */
export function formatPctValue(pct: number): string {
  return `${PCT_VALUE.format(pct)}%`
}

// 4.1.0 labels (contract-p23 §3.2).

export const SHIFT_LABEL: Record<GtShift, string> = { day: 'Ca ngày', night: 'Ca đêm' }

export const ROLE_KIND_LABEL: Record<GtRoleKind, string> = { direct: 'Trực tiếp', indirect: 'Gián tiếp' }

export const ACTIVE_LABEL = (active: boolean): string => (active ? 'Đang dùng' : 'Ngưng dùng')

export const MATERIAL_GROUP_LABEL: Record<GtMaterialGroup, string> = {
  paint: 'Sơn', thinner: 'Thinner', solvent: 'Dung môi', other: 'Khác',
}

export const PAINT_STATUS_LABEL: Record<GtPaintStatus, string> = {
  noIssue: 'Chưa có phiếu xuất',
  beforeWork: 'Xuất trước khi có KL',
  over: 'Vượt định mức',
  under: 'Dưới định mức',
  within: 'Trong định mức',
}

export const THINNER_STATUS_LABEL: Record<GtThinnerStatus, string> = {
  noIssue: 'Chưa có phiếu xuất',
  thinnerOnly: 'Chưa xuất sơn',
  over: 'Vượt định mức thinner',
  under: 'Dưới định mức thinner',
  within: 'Trong định mức',
}

export const RECEIPT_STATUS_LABEL: Record<GtReceiptStatus, string> = {
  none: 'Chưa nhận', partial: 'Đang nhận', full: 'Đã nhận đủ', over: 'Nhận vượt dự kiến',
}

export const FORECAST_BASIS_LABEL: Record<GtForecastBasis, string> = {
  hours: 'Giờ công', speed: 'Tốc độ', none: 'Chưa đủ dữ liệu', done: 'Hoàn thành',
}

/** The target of an issue without a leaf. */
export const COMMON_TARGET_LABEL = 'Chung cả gói'

/** A difference in percentage points, signed (U+2212 minus), two decimals: «+26,96 điểm», «0,00 điểm». */
export function formatPoints(points: number): string {
  const rounded = round2(points)
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${PCT_VALUE.format(Math.abs(rounded))} điểm`
}
