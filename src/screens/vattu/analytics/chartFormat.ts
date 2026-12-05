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
