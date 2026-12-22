import type { ConsequenceItem } from '../../../components/ConsequenceModal'
import {
  rescaleWeightsOnAdd, rescaleWeightsOnDelete, sharesCeiling, type LayoutQty, type LayoutWeight,
} from '../../../domain/layouts'
import type { DeckLayout, WorkLayout } from '../../../domain/types'
import { MISSING, formatPercent } from '../../../lib/format'

/**
 * What the admin deck screen shows before a layout is added or deleted: each
 * work's layout weights now and after (R8-RUL-4, contract §3.5), with the
 * same rounding the 0064 functions apply. Pure; the screen supplies the
 * deck's layouts, its stored weights and the sums of its bays.
 */

/** Σ quantity and count of the bays of each layout, by layout id (a layout with no bays may be absent). */
export type LayoutCellSums = ReadonlyMap<string, { qty: number; count: number }>

/** One layout's line in a work's preview; `layoutId` null is the layout about to be added. */
export interface WeightPreviewRow {
  layoutId: string | null
  name: string
  from: number | null
  to: number
}

export interface WorkWeightPreview {
  workId: string
  workName: string
  rows: WeightPreviewRow[]
}

const round3 = (x: number): number => Math.round(x * 1000) / 1000

/**
 * q_L, the quantity a default weight share is taken of (R8-RUL-2, as
 * `defaultLayoutQty`): the admin total; for a layout the GS draws, the sum of
 * its bays, or its ceiling while it has none or its bays share it.
 */
export function layoutQtyOf(layout: DeckLayout, cellSums: LayoutCellSums): number {
  if (!layout.gsEdit) return layout.totalQty
  if (sharesCeiling(layout)) return layout.gsCeilingQty ?? 0
  const sums = cellSums.get(layout.id)
  if (!sums || sums.count === 0) return layout.gsCeilingQty ?? 0
  return sums.qty
}

/** A layout's denominator (`layoutDenominator`) from the sums of its bays. */
export function denominatorOf(layout: DeckLayout, cellSums?: LayoutCellSums): number {
  if (!layout.gsEdit) return layout.totalQty
  return sharesCeiling(layout) ? (layout.gsCeilingQty ?? 0) : (cellSums?.get(layout.id)?.qty ?? 0)
}

/**
 * The deck's quantity = Σ of its layouts' denominators (R8-SAN-3): the admin
 * total, or for a GS layout the sum of its bays. Without the bays of a GS
 * layout (or without layouts at all) the stored `decks.total_area_m2`, which
 * the 0064 functions keep equal to that same sum, stands.
 */
export function deckRowQuantity(
  row: { totalAreaM2: number; layouts?: readonly DeckLayout[] }, cellSums?: LayoutCellSums,
): number {
  const layouts = row.layouts ?? []
  if (layouts.length === 0) return row.totalAreaM2
  if (layouts.some((l) => l.gsEdit && !sharesCeiling(l)) && !cellSums) return row.totalAreaM2
  return round3(layouts.reduce((sum, l) => sum + denominatorOf(l, cellSums), 0))
}

interface PreviewInput {
  layouts: readonly DeckLayout[]
  /** The deck's stored weights (`listWorkLayoutWeights`, any work). */
  weights: readonly WorkLayout[]
  /** The deck's works in display order; a work with no stored weights is left out. */
  works: readonly { id: string; name: string }[]
  cellSums: LayoutCellSums
}

/** The (work, deck) weights of `workId`, in layout seq order. */
function currentOf(input: PreviewInput, workId: string): LayoutWeight[] {
  const seqOf = new Map(input.layouts.map((l) => [l.id, l.seq]))
  return input.weights
    .filter((w) => w.workId === workId && seqOf.has(w.layoutId))
    .map((w) => ({ layoutId: w.layoutId, seq: seqOf.get(w.layoutId) ?? 0, weight: w.weight }))
    .sort((a, b) => a.seq - b.seq)
}

const NEW_ID = '\u0000new'

/**
 * Adding a layout of quantity `qty`: its share s = qty / Σq over every layout
 * including it (Σq = 0 → 0), every other weight × (1 − s), per work.
 */
export function previewAddWeights(
  input: PreviewInput & { newLayout: { name: string; qty: number } },
): WorkWeightPreview[] {
  const nameOf = new Map(input.layouts.map((l) => [l.id, l.name]))
  const whole = input.layouts.reduce((s, l) => s + layoutQtyOf(l, input.cellSums), 0) + input.newLayout.qty
  const share = whole > 0 ? input.newLayout.qty / whole : 0
  const nextSeq = input.layouts.reduce((m, l) => Math.max(m, l.seq), 0) + 1
  return input.works.flatMap((work) => {
    const current = currentOf(input, work.id)
    if (current.length === 0) return []
    const next = rescaleWeightsOnAdd(current, { layoutId: NEW_ID, seq: nextSeq }, share)
    const from = new Map(current.map((w) => [w.layoutId, w.weight]))
    return [{
      workId: work.id,
      workName: work.name,
      rows: next.map((w) => (w.layoutId === NEW_ID
        ? { layoutId: null, name: input.newLayout.name, from: null, to: w.weight }
        : { layoutId: w.layoutId, name: nameOf.get(w.layoutId) ?? '', from: from.get(w.layoutId) ?? null, to: w.weight })),
    }]
  })
}

/** Deleting `layoutId`: the remaining weights rescaled to 100 % per work (R = 0 → quantity shares). */
export function previewDeleteWeights(input: PreviewInput & { layoutId: string }): WorkWeightPreview[] {
  const nameOf = new Map(input.layouts.map((l) => [l.id, l.name]))
  const q: LayoutQty[] = input.layouts.map((l) => ({ layoutId: l.id, seq: l.seq, qty: layoutQtyOf(l, input.cellSums) }))
  return input.works.flatMap((work) => {
    const current = currentOf(input, work.id)
    if (current.length === 0) return []
    const next = rescaleWeightsOnDelete(current, input.layoutId, q)
    const from = new Map(current.map((w) => [w.layoutId, w.weight]))
    return [{
      workId: work.id,
      workName: work.name,
      rows: next.map((w) => ({
        layoutId: w.layoutId, name: nameOf.get(w.layoutId) ?? '', from: from.get(w.layoutId) ?? null, to: w.weight,
      })),
    }]
  })
}

/** A weight as the previews print it; "-" for a layout that has none yet. */
export const weightPct = (w: number | null): string => (w === null ? MISSING : formatPercent(w))

/** A preview as subject rows of a ConsequenceModal (the layout delete). */
export function weightPreviewItems(preview: readonly WorkWeightPreview[]): ConsequenceItem[] {
  return preview.flatMap((work) => work.rows.map((row) => ({
    label: `${work.workName} · ${row.name}`,
    meta: `${weightPct(row.from)} → ${weightPct(row.to)}`,
  })))
}
