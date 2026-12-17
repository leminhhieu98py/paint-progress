import { MISSING } from '../../lib/format'
import { formatPctValue } from './format'
import { flattenTree, itemLabel, type GtItemNode } from './tree'
import type { DayKey, GtPackageData, GtPctEvent, GtZoneEvent } from './types'

/**
 * Waste hours of progress entry (R8-WASTE, contract-rel5 §3.2, §4.3). Each
 * event carries its share of the entered hours (a multi-zone save split by
 * area, a percent save on its first event), so summing live events is
 * exact; an undone event's waste leaves every total. Productivity is not
 * reduced by waste (R8-WASTE-3).
 */

type WasteEvent = Pick<GtZoneEvent | GtPctEvent, 'itemId' | 'workDate' | 'undoneAt' | 'wasteHours'>

/** Hours are numeric(8,2): sums are rounded back to cents so 0,1 + 0,2 reads 0,3. */
const cents = (h: number): number => Math.round(h * 100) / 100

function liveWaste(data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>): WasteEvent[] {
  return [...data.zoneEvents, ...data.pctEvents].filter((e) => e.undoneAt === null && (e.wasteHours ?? 0) > 0)
}

/** The Hôm nay card's figures: waste of `day`, and up to `day`; `itemIds` keeps those items only. */
export function wasteTotals(
  data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>,
  day: DayKey,
  itemIds?: ReadonlySet<string>,
): { dayHours: number; totalHours: number } {
  let dayHours = 0
  let totalHours = 0
  for (const e of liveWaste(data)) {
    if (e.workDate > day || (itemIds && !itemIds.has(e.itemId))) continue
    const h = e.wasteHours ?? 0
    totalHours += h
    if (e.workDate === day) dayHours += h
  }
  return { dayHours: cents(dayHours), totalHours: cents(totalHours) }
}

/** Năng suất's «Giờ hao phí» column: each item's live waste up to `upTo` (items without waste absent). */
export function wasteByLeaf(data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>, upTo: DayKey): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of liveWaste(data)) {
    if (e.workDate > upTo) continue
    out.set(e.itemId, cents((out.get(e.itemId) ?? 0) + (e.wasteHours ?? 0)))
  }
  return out
}

/** A row of the Excel «Hao phí» sheet. */
export interface GtWasteRow {
  day: DayKey
  itemLabel: string
  /** The zone code, or «<step> <to %>» for a percent update. */
  target: string
  hours: number
  reason: string
  /** «-» for a hidden (admin) name. */
  who: string
}

/** Live events with waste, by work date then entry time (then zone before percent, then id). */
export function wasteRows(data: Pick<GtPackageData, 'zones' | 'zoneEvents' | 'pctEvents'>, nodes: GtItemNode[]): GtWasteRow[] {
  const nodeById = new Map(flattenTree(nodes).map((n) => [n.item.id, n]))
  const codeOf = new Map(data.zones.map((z) => [z.id, z.code]))
  const labelOf = (id: string) => {
    const node = nodeById.get(id)
    return node ? itemLabel(node) : MISSING
  }
  type Keyed = GtWasteRow & { createdAt: string; rank: number; id: number }
  const live = (e: { undoneAt: string | null; wasteHours?: number }) => e.undoneAt === null && (e.wasteHours ?? 0) > 0
  const rows: Keyed[] = [
    ...data.zoneEvents.filter(live).map((e): Keyed => ({
      day: e.workDate,
      itemLabel: labelOf(e.itemId),
      target: codeOf.get(e.zoneId) ?? e.zoneCode,
      hours: e.wasteHours ?? 0,
      reason: e.wasteReason ?? MISSING,
      who: e.createdByName ?? MISSING,
      createdAt: e.createdAt,
      rank: 0,
      id: e.id,
    })),
    ...data.pctEvents.filter(live).map((e): Keyed => ({
      day: e.workDate,
      itemLabel: labelOf(e.itemId),
      target: `${e.stepName} ${formatPctValue(e.toPct)}`,
      hours: e.wasteHours ?? 0,
      reason: e.wasteReason ?? MISSING,
      who: e.createdByName ?? MISSING,
      createdAt: e.createdAt,
      rank: 1,
      id: e.id,
    })),
  ]
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return rows
    .sort((a, b) => cmp(a.day, b.day) || cmp(a.createdAt, b.createdAt) || a.rank - b.rank || a.id - b.id)
    .map(({ day, itemLabel: label, target, hours, reason, who }) => ({ day, itemLabel: label, target, hours, reason, who }))
}
