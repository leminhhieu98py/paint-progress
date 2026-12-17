import { round6 } from './format'
import { GT_MSG } from './messages'
import type { GtStep, StepDraft } from './types'

/**
 * The server's checks of a form, run before the round trip so the message
 * sits beside the field (§2.3, §2.5). Same order and text as 0055/0056; the
 * server still decides.
 */

/** A text as the server keeps it: btrim(normalize(x, NFC)). */
export const normalizeText = (s: string): string => (s ?? '').normalize('NFC').trim()

/** The server's length() of a text: code points of its normalized form, not UTF-16 units. */
export const textLength = (s: string): number => [...normalizeText(s)].length

/** btrim(normalize(x, NFC)), blank → null. */
const clean = (s: string): string | null => {
  const t = normalizeText(s)
  return t === '' ? null : t
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/

/**
 * A leaf's steps in display order (gt_save_item step 9). With `ctx` (an
 * existing item): ids must be the item's, a left-out step with progress
 * cannot go, and an item with progress keeps its steps first and in order.
 */
export function stepsError(
  steps: StepDraft[],
  ctx?: { persisted: GtStep[]; lockedStepIds: Set<string>; hasProgress: boolean },
): string | null {
  if (steps.length === 0) return GT_MSG.stepsRequired
  if (steps.length > 20) return GT_MSG.stepsTooMany

  const names: string[] = []
  const colors: string[] = []
  let sum = 0
  for (const step of steps) {
    const name = clean(step.name)
    if (name === null) return GT_MSG.stepNameRequired
    if (name.length > 100) return GT_MSG.stepNameTooLong
    if (names.some((n) => n.toLowerCase() === name.toLowerCase())) return GT_MSG.stepNameDuplicate(name)
    const color = clean(step.color)
    if (color === null || !HEX_COLOR.test(color)) return GT_MSG.stepColorInvalid(name)
    const clash = colors.findIndex((c) => c.toLowerCase() === color.toLowerCase())
    if (clash >= 0) return GT_MSG.stepColorDuplicate(name, names[clash])
    const weight = Number.isFinite(step.weight) ? round6(step.weight) : Number.NaN
    if (!(weight >= 0 && weight <= 1)) return GT_MSG.stepWeightInvalid(name)
    names.push(name)
    colors.push(color)
    sum += weight
  }
  if (Math.abs(sum - 1) > 0.000001) return GT_MSG.stepsSum(sum)

  if (!ctx) return null
  const persisted = new Map(ctx.persisted.map((s) => [s.id, s]))
  if (steps.some((s) => s.id !== null && !persisted.has(s.id))) return GT_MSG.stepNotFound
  const kept = new Set(steps.map((s) => s.id))
  const removedLocked = [...ctx.persisted]
    .sort((a, b) => a.seq - b.seq)
    .find((s) => !kept.has(s.id) && ctx.lockedStepIds.has(s.id))
  if (removedLocked) return GT_MSG.stepHasProgress(removedLocked.name)
  if (ctx.hasProgress) {
    let newSeen = false
    let last = 0
    for (const s of steps) {
      if (s.id === null) {
        newSeen = true
        continue
      }
      const seq = persisted.get(s.id)!.seq
      if (newSeen || seq <= last) return GT_MSG.stepOrderLocked
      last = seq
    }
  }
  return null
}

/**
 * A percent item's entry (GT-UPD-5): every step, 0..100 with ≤ 2 decimals,
 * non-increasing by seq (R-PCT). Same order as gt_set_item_pcts: every step
 * is checked for a missing % before any value is checked for its range.
 */
export function pctsError(steps: GtStep[], pcts: Record<string, number | null>): string | null {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const missing = ordered.find((s) => pcts[s.id] === null || pcts[s.id] === undefined)
  if (missing) return GT_MSG.pctMissing(missing.name)
  for (const step of ordered) {
    const pct = pcts[step.id] as number
    const cents = pct * 100
    if (!Number.isFinite(pct) || pct < 0 || pct > 100 || Math.abs(cents - Math.round(cents)) > 1e-6) {
      return GT_MSG.pctRange(step.name)
    }
  }
  for (let i = 1; i < ordered.length; i += 1) {
    if ((pcts[ordered[i].id] as number) > (pcts[ordered[i - 1].id] as number)) {
      return GT_MSG.pctOrder(ordered[i].name, ordered[i - 1].name)
    }
  }
  return null
}

/** The item form: a name and a weight in (0, 100]% (gt_save_item steps 3-4; the sibling clash is the server's). */
export function itemFormError(input: { name: string; weightPct: number | null }): string | null {
  const name = clean(input.name)
  if (name === null) return GT_MSG.itemNameRequired
  if (name.length > 200) return GT_MSG.itemNameTooLong
  if (input.weightPct === null || !Number.isFinite(input.weightPct)) return GT_MSG.itemWeight
  const weight = round6(input.weightPct / 100)
  if (weight <= 0 || weight > 1) return GT_MSG.itemWeight
  return null
}

/**
 * The waste fields of a progress dialog (R8-WASTE-1), in the server's order
 * (§3.2): empty hours (client-only), hours outside 0..9999,99 or with more
 * than two decimals, then hours above 0 without a reason.
 */
export function wasteDraftError(hours: number | null, reason: string): string | null {
  if (hours === null) return GT_MSG.wasteHours
  if (!Number.isFinite(hours) || hours < 0 || hours > 9999.99 || Math.round(hours * 100) / 100 !== hours) {
    return GT_MSG.wasteHoursRange
  }
  if (hours > 0 && normalizeText(reason) === '') return GT_MSG.wasteReason
  return null
}
