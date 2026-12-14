import type { GtItem, GtItemPct, GtStep, GtZone, GtZoneState } from './types'

/** One coloured strip of a zone, `fraction` of its width (DrawingCanvas `cellBands`). */
export interface Band {
  color: string
  fraction: number
}

/**
 * GT-VIEW-3, left to right: the most advanced step first. Step k covers
 * `(p_k − p_{k+1})/100` of the width (the R-PCT partition), so 60/30/0 reads
 * step 2 on 0–30%, step 1 on 30–60%, and the rest empty. Empty bands are left
 * out; the fractions add up to p_1/100 ≤ 1.
 */
export function percentBands(steps: GtStep[], pcts: Record<string, number>): Band[] {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const p = ordered.map((s) => pcts[s.id] ?? 0)
  const bands: Band[] = []
  for (let k = ordered.length - 1; k >= 0; k -= 1) {
    const fraction = (p[k] - (p[k + 1] ?? 0)) / 100
    if (fraction > 0) bands.push({ color: ordered[k].color, fraction })
  }
  return bands
}

/**
 * How a drawing is painted (GT-VIEW-2/3), keyed by zone code: a zone of a
 * zones item takes its current step's colour and none before it starts (as
 * `paintLensColors`); a zone of a percent item takes the item's bands only;
 * an unassigned zone is hatched.
 */
export function drawingColors(
  zones: GtZone[],
  states: GtZoneState[],
  items: GtItem[],
  steps: GtStep[],
  pcts: GtItemPct[],
): { cellColors: Record<string, string>; cellBands: Record<string, Band[]>; hatchedCodes: string[] } {
  const itemById = new Map(items.map((i) => [i.id, i]))
  const stepById = new Map(steps.map((s) => [s.id, s]))
  const stateByZone = new Map(states.map((s) => [s.zoneId, s]))
  const bandsByItem = new Map<string, Band[]>()
  const bandsOf = (item: GtItem): Band[] => {
    let bands = bandsByItem.get(item.id)
    if (!bands) {
      const record: Record<string, number> = {}
      for (const p of pcts) if (p.itemId === item.id) record[p.stepId] = p.pct
      bands = percentBands(steps.filter((s) => s.itemId === item.id), record)
      bandsByItem.set(item.id, bands)
    }
    return bands
  }

  const cellColors: Record<string, string> = {}
  const cellBands: Record<string, Band[]> = {}
  const hatchedCodes: string[] = []
  for (const z of zones) {
    if (z.itemId === null) {
      hatchedCodes.push(z.code)
      continue
    }
    const item = itemById.get(z.itemId)
    if (!item) continue
    if (item.mode === 'percent') {
      const bands = bandsOf(item)
      if (bands.length > 0) cellBands[z.code] = bands
      continue
    }
    const stepId = stateByZone.get(z.id)?.stepId
    const step = stepId ? stepById.get(stepId) : undefined
    if (step && step.itemId === item.id) cellColors[z.code] = step.color
  }
  return { cellColors, cellBands, hatchedCodes }
}
