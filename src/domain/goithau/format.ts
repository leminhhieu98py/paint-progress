import type { GtItemMode, GtPackageStatus } from './types'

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
