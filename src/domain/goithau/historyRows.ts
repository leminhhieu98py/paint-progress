import { MISSING } from '../../lib/format'
import { formatPctValue } from './format'
import { flattenTree, itemLabel, type GtItemNode } from './tree'
import type { DayKey, GtPackageData, GtPctEvent, GtZoneEvent } from './types'

/** A step before any: the zone was not started. */
export const NOT_STARTED_LABEL = 'Chưa bắt đầu'

/** The event a history row was built from. */
export type GtHistorySource = { kind: 'zone'; event: GtZoneEvent } | { kind: 'pct'; event: GtPctEvent }

/** One update of a package as Lịch sử and its Excel sheet list it (GT-UPD-8). */
export interface GtHistoryRow {
  /** `z<id>` for a zone update, `p<id>` for a percent step. */
  key: string
  id: number
  createdAt: string
  workDate: DayKey
  itemId: string
  /** A zone's drawing; a percent item's own and those holding its zones (as Tiến độ shows it). */
  drawingIds: string[]
  /** «S2 · 1.1.1 Structure» for a zone, the item for a percent step. */
  target: string
  change: string
  areaM2: number
  /** The author's name; «-» when it is hidden (an admin, R8-NAME) or missing. */
  who: string | null
  /** Who, as a filter key: the author's id, or the name when there is none; every hidden name is one group `name:-`. */
  whoKey: string
  note: string
  undone: boolean
  source: GtHistorySource
}

/**
 * Every progress update of a package, zones and percent steps together,
 * newest first (ties: the higher id first). Figures use the current areas
 * (CR-14): a zone's area, a percent step's change × the item's area; a zone
 * or item no longer there falls back to the event's snapshot.
 */
export function historyRows(
  data: Pick<GtPackageData, 'zones' | 'zoneEvents' | 'pctEvents'>,
  nodes: GtItemNode[],
): GtHistoryRow[] {
  const nodeById = new Map(flattenTree(nodes).map((n) => [n.item.id, n]))
  const zoneById = new Map(data.zones.map((z) => [z.id, z]))
  const labelOf = (id: string) => {
    const node = nodeById.get(id)
    return node ? itemLabel(node) : MISSING
  }
  const drawingsOfItem = (id: string, own: string | null): string[] => [...new Set([
    ...(own === null ? [] : [own]),
    ...data.zones.filter((z) => z.itemId === id).map((z) => z.drawingId),
  ])]
  const whoKeyOf = (e: { createdById: string | null; createdByName: string | null }) =>
    (e.createdByName === null ? `name:${MISSING}` : e.createdById ?? `name:${e.createdByName}`)

  const zoneRows = data.zoneEvents.map((e): GtHistoryRow => {
    const zone = zoneById.get(e.zoneId)
    return {
      key: `z${e.id}`,
      id: e.id,
      createdAt: e.createdAt,
      workDate: e.workDate,
      itemId: e.itemId,
      drawingIds: zone ? [zone.drawingId] : [],
      target: `${zone?.code ?? e.zoneCode} · ${labelOf(e.itemId)}`,
      change: `${e.fromStepName ?? NOT_STARTED_LABEL} → ${e.toStepName ?? NOT_STARTED_LABEL}`,
      areaM2: zone?.areaM2 ?? e.areaM2,
      who: e.createdByName ?? MISSING,
      whoKey: whoKeyOf(e),
      note: e.note,
      undone: e.undoneAt !== null,
      source: { kind: 'zone', event: e },
    }
  })
  const pctRows = data.pctEvents.map((e): GtHistoryRow => {
    const item = nodeById.get(e.itemId)?.item
    return {
      key: `p${e.id}`,
      id: e.id,
      createdAt: e.createdAt,
      workDate: e.workDate,
      itemId: e.itemId,
      drawingIds: drawingsOfItem(e.itemId, item?.drawingId ?? null),
      target: labelOf(e.itemId),
      change: `${e.stepName}: ${formatPctValue(e.fromPct)} → ${formatPctValue(e.toPct)}`,
      areaM2: ((e.toPct - e.fromPct) / 100) * (item?.areaM2 ?? e.areaM2 ?? 0),
      who: e.createdByName ?? MISSING,
      whoKey: whoKeyOf(e),
      note: e.note,
      undone: e.undoneAt !== null,
      source: { kind: 'pct', event: e },
    }
  })
  return [...zoneRows, ...pctRows].sort((a, b) => (
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id
  ))
}
