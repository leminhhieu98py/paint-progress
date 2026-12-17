import type { CSSProperties, ReactNode } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { MATERIAL_GROUP_LABEL } from '../../../domain/goithau/format'
import { formatGtQty } from '../../../domain/goithau/stock'
import type { DayKey, GtMaterial, GtMaterialGroup } from '../../../domain/goithau/types'
import { MISSING, formatPercent } from '../../../lib/format'

/**
 * What the Vật tư sections and forms share: cells, the lists' order and day
 * filter, a material as the forms offer it. Kept apart from the components
 * so each of their files exports components only.
 */

/** «Tất cả …» of a filter. */
export const ALL = 'all'

/** The one column fixed on a phone (MOB-01) stays under half the card; its full text is the tooltip. */
const PHONE_FIXED: CSSProperties = {
  display: 'inline-block', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle',
}

/** The text of the column a Vật tư table fixes on a phone: narrow, the full text as its tooltip. */
export function fixedText(text: string, phone: boolean): ReactNode {
  return phone ? <span title={text} style={PHONE_FIXED}>{text}</span> : text
}

/** A quantity, "-" for none. */
export const qtyText = (n: number | null | undefined): string => (n === null || n === undefined ? MISSING : formatGtQty(n))

/** A share, "-" for none. */
export const pctText = (n: number | null): string => (n === null ? MISSING : formatPercent(n))

/** A material's group as its badge. */
export function groupBadge(grp: GtMaterialGroup): ReactNode {
  return <CategoryBadge category="gtMaterialGroup" value={MATERIAL_GROUP_LABEL[grp] as CategoryValue<'gtMaterialGroup'>} />
}

/** A material as the entry forms offer it: «<tên> (<ĐVT>)». */
export const materialOption = (m: GtMaterial) => ({ value: m.id, label: `${m.name} (${m.unit})` })

/** What a list's «Vật tư» filter reads: «Tất cả vật tư» / «N vật tư» (RV8-7). */
export function materialSummary(ids: string[], materials: GtMaterial[]): string {
  return ids.length === 0 || ids.length === materials.length ? 'Tất cả vật tư' : `${ids.length} vật tư`
}

/** The lists' order: the newest work date first, then the latest entered; the id keeps it total. */
export function newestFirst<T extends { workDate: DayKey; createdAt: string; id: string }>(a: T, b: T): number {
  if (a.workDate !== b.workDate) return a.workDate < b.workDate ? 1 : -1
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** The day bounds of a list's «Khoảng ngày»; null = open. */
export interface DayRange {
  from: DayKey | null
  to: DayKey | null
}

export const inRange = (day: DayKey, r: DayRange): boolean =>
  (r.from === null || day >= r.from) && (r.to === null || day <= r.to)
