import type { GtPackage, GtRole } from './types'

/**
 * Colours of a package (R8-MP-4, R8-KPI-4, contract-rel5 §2.1, §4.3). The
 * domain never imports the theme: the role palette is held here exactly as
 * `gt_role_default_color` holds it (the categorical palette, lowercased), and
 * the KPI defaults come from the caller (`KPI_COLOR_DEFAULTS`).
 */

export const GT_ROLE_PALETTE = [
  '#0a8175', '#88690b', '#2563eb', '#8f1d21', '#a13a97', '#d22766', '#cf813a', '#1e9dd1',
] as const

/** The palette colour of a role's seq: index `(seq − 1) % 8`, as the 0061 trigger assigns it. */
export function roleDefaultColor(seq: number): string {
  const n = GT_ROLE_PALETTE.length
  return GT_ROLE_PALETTE[(((seq - 1) % n) + n) % n]
}

/** A role's stored colour, else the default of its seq. */
export function roleColorOf(role: Pick<GtRole, 'seq' | 'color'>): string {
  return role.color ?? roleDefaultColor(role.seq)
}

/** The package's KPI chart pair: each stored colour, else the caller's default. */
export function gtKpiColors(
  pkg: Pick<GtPackage, 'kpiPlanColor' | 'kpiActualColor'>,
  defaults: { plan: string; actual: string },
): { plan: string; actual: string } {
  return { plan: pkg.kpiPlanColor ?? defaults.plan, actual: pkg.kpiActualColor ?? defaults.actual }
}
