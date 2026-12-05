import { formatMoney, formatQty } from '../../../domain/vattu/format'

/**
 * How the Vật tư charts (`charts.tsx`) read their numbers and months, kept
 * apart from the components so a screen formats a figure the same way
 * without loading Recharts.
 */

/** Values in VND unless one material is shown, then its quantities (R-UNITS). */
export type VtChartUnit = 'value' | 'qty'

export function formatChartValue(unit: VtChartUnit, n: number): string {
  return unit === 'value' ? formatMoney(n) : formatQty(n)
}

/** `YYYY-MM` → `MM/YYYY`. */
export function monthLabel(month: string): string {
  return `${month.slice(5, 7)}/${month.slice(0, 4)}`
}

const SHORT = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

/**
 * A value short enough for a stat card or an axis tick (owner 2026-09-30:
 * shortened to fit, never shrunk): "1,23 tỷ", "456,7 triệu"; under a
 * million in full. Where it stands for a figure, the full one is said too.
 */
export function shortMoney(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1e9) return `${SHORT.format(Math.round(n / 1e7) / 100)} tỷ`
  if (abs >= 1e6) return `${SHORT.format(Math.round(n / 1e5) / 10)} triệu`
  return formatMoney(n)
}

/** An axis tick: a value shortened, a quantity in the app's tick format. */
export function chartTick(unit: VtChartUnit, axisTick: (n: number) => string): (n: number) => string {
  return unit === 'value' ? shortMoney : axisTick
}
