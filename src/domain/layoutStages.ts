import { cellsOfLayout, defaultLayoutQty, defaultLayoutWeights } from './layouts'
import type { Cell, DeckLayout, Stage, WorkDeckEntry } from './types'

/**
 * Steps per drawing (5.1.0, R9B-STEP). Since 0065 a step list belongs to a
 * (work, drawing), so on a deck with several drawings one step NAME stands for
 * a different `deck_stages` row, weight and seq on each of them. Three
 * questions, three helpers:
 *
 *  - which steps can THIS bay or zone take, and where does it stand?
 *    `stagesOfLayout`, by its drawing;
 *  - what are the deck's rows under «Tất cả»? the entry's grouped `stages`
 *    (`groupStages`);
 *  - which of THIS drawing's steps is the one picked elsewhere (a grouped row,
 *    another drawing)? `stepOnLayout`. A grouped row's `id` is only the first
 *    drawing's: compared with a cell's `stageId` directly, it misses every
 *    other drawing.
 */

export type StepLists = Pick<WorkDeckEntry, 'stages' | 'layoutStages'>

/** One drawing's step list with w_L, the drawing's weight in the work. */
export interface LayoutStageList {
  layoutId: string
  weight: number
  stages: Stage[]
}

const NO_STAGES: Stage[] = []

/**
 * What two drawings' steps are matched by: the exact name, trimmed. NFC because
 * `save_layout_stages` stores it so, while a name saved before 0065 may not be.
 */
export const stageNameKey = (name: string): string => name.trim().normalize('NFC')

const bySeq = (stages: Stage[]): Stage[] => [...stages].sort((a, b) => a.seq - b.seq)

/**
 * The steps of one drawing. No drawing («Tất cả») is the grouped rows; an entry
 * without lists per drawing (one drawing) has only `stages`; a drawing that has
 * no list is empty rather than somebody else's.
 */
export function stagesOfLayout(entry: StepLists, layoutId: string | null | undefined): Stage[] {
  if (!entry.layoutStages || layoutId === null || layoutId === undefined) return entry.stages
  return entry.layoutStages.get(layoutId) ?? NO_STAGES
}

/** Every drawing's own steps, in drawing order: where a cell's, zone's or plan's `stageId` is looked up. */
export function everyStep(entry: StepLists): Stage[] {
  return entry.layoutStages ? [...entry.layoutStages.values()].flat() : entry.stages
}

/**
 * The step of one drawing (null: the grouped rows) that is the step `id`: that
 * very row when the drawing has it, else the one of the same name, the nth with
 * the nth as in `groupSteps`. Null when the drawing lacks the step, which is
 * not «0 % done»: there is nothing to show for it there.
 */
export function stepOnLayout(entry: StepLists, id: string, layoutId: string | null | undefined): Stage | null {
  const list = stagesOfLayout(entry, layoutId)
  const own = list.find((s) => s.id === id)
  if (own) return own
  for (const from of entry.layoutStages?.values() ?? []) {
    const step = from.find((s) => s.id === id)
    if (!step) continue
    const named = (stages: Stage[]) => bySeq(stages).filter((s) => stageNameKey(s.name) === stageNameKey(step.name))
    return named(list)[named(from).indexOf(step)] ?? null
  }
  return null
}

/** A deck-level row and the drawings' own steps behind it. */
export interface StepGroup {
  row: Stage
  /** One per drawing that has the step, in drawing order; `index` is into the lists given. */
  members: { index: number; stage: Stage }[]
  /** Every drawing has the step, at one weight: the row IS that step, and its ratio the 5.0.0 Σ w_L·r_L. */
  uniform: boolean
}

/**
 * The deck-level rows behind `groupStages`, with what each is made of, for the
 * maths. `lists` are in drawing order.
 *
 * Steps group by `stageNameKey`. Two steps of one name in ONE drawing
 * (nothing in the database forbids it) stay two rows: the nth of a name pairs
 * with the nth on the other drawings, so no weight is lost or counted twice.
 * W_s = Σ w_L·ω_Ls. Colour and place come from the lowest seq, then drawing
 * order; the id from the first drawing that has the step.
 *
 * The row's seq is that lowest seq as long as the rows then rise strictly;
 * otherwise 1..n, because a tie would make each of two steps count the
 * other's bays.
 */
export function groupSteps(lists: readonly LayoutStageList[]): StepGroup[] {
  const byKey = new Map<string, StepGroup['members']>()
  lists.forEach((list, index) => {
    const seen = new Map<string, number>()
    for (const stage of bySeq(list.stages)) {
      const name = stageNameKey(stage.name)
      const nth = seen.get(name) ?? 0
      seen.set(name, nth + 1)
      const key = `${nth}|${name}`
      const members = byKey.get(key) ?? []
      members.push({ index, stage })
      byKey.set(key, members)
    }
  })

  const groups = [...byKey.values()].map((members) => {
    const first = members[0].stage
    return {
      members,
      first,
      lowest: members.reduce((low, m) => (m.stage.seq < low.stage.seq ? m : low)),
      uniform: members.length === lists.length && members.every((m) => m.stage.weight === first.weight),
    }
  }).sort((a, b) => a.lowest.stage.seq - b.lowest.stage.seq || a.lowest.index - b.lowest.index)
  const rising = groups.every((g, i) => i === 0 || g.lowest.stage.seq > groups[i - 1].lowest.stage.seq)

  return groups.map(({ members, first, lowest, uniform }, i) => ({
    row: {
      id: first.id,
      seq: rising ? lowest.stage.seq : i + 1,
      name: first.name,
      color: lowest.stage.color,
      weight: uniform ? first.weight : members.reduce((sum, m) => sum + lists[m.index].weight * m.stage.weight, 0),
    },
    members,
    uniform,
  }))
}

/**
 * The deck-level step rows over its drawings' lists (in drawing order), as
 * `groupSteps` decides them. A deck with one drawing keeps that drawing's list
 * as it is; a grouped row has no `layoutId`.
 */
export function groupStages(lists: LayoutStageList[]): Stage[] {
  if (lists.length === 1) return bySeq(lists[0].stages)
  return groupSteps(lists).map((g) => g.row)
}

/**
 * Every `deck_stages` id that carries this step name on any of the deck's
 * drawings, in drawing order. A drawing with two steps of one name gives both
 * ids, and both of its grouped rows get the same answer: a name alone cannot
 * tell them apart. `stepOnLayout` does, from a row.
 */
export function stageIdsNamed(entry: StepLists, name: string): string[] {
  const wanted = stageNameKey(name)
  const lists = entry.layoutStages ? [...entry.layoutStages.values()] : [entry.stages]
  return lists.flatMap((stages) => stages.filter((s) => stageNameKey(s.name) === wanted).map((s) => s.id))
}

/**
 * «Chép từ bản vẽ khác»: `source`'s steps as a draft for the drawing whose list
 * is `target`. A step `target` already has (trimmed name, the nth with the nth)
 * keeps its row, and so the progress recorded on it; the others get `newId()`.
 * `target`'s remaining steps are simply absent: `stagesRemovedBy` names them.
 */
export function draftFromLayout(target: Stage[], source: Stage[], newId: () => string): Stage[] {
  const layoutId = target[0]?.layoutId
  const free = bySeq(target)
  return bySeq(source).map((step) => {
    const at = free.findIndex((t) => stageNameKey(t.name) === stageNameKey(step.name))
    const kept = at >= 0 ? free.splice(at, 1)[0] : null
    return {
      id: kept?.id ?? newId(),
      seq: step.seq,
      name: step.name,
      color: step.color,
      weight: step.weight,
      ...(layoutId ? { layoutId } : {}),
    }
  })
}

/** w_L per drawing: the work's own weights when they cover every drawing, else the default quantity shares. */
export function effectiveLayoutWeights(
  layouts: DeckLayout[], cells: Pick<Cell, 'areaM2' | 'layoutId'>[], given?: ReadonlyMap<string, number>,
): ReadonlyMap<string, number> {
  if (given !== undefined && layouts.every((l) => given.has(l.id))) return given
  return new Map(defaultLayoutWeights(layouts.map((l) => ({
    layoutId: l.id, seq: l.seq, qty: defaultLayoutQty(l, cellsOfLayout({ cells, layouts }, l.id)),
  }))).map((w) => [w.layoutId, w.weight]))
}
