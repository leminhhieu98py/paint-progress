import { cellsOfLayout, layoutDenominator } from './layouts'
import { effectiveLayoutWeights, groupSteps, stagesOfLayout } from './layoutStages'
import type {
  AreaWeightedProjectProgress,
  Deck,
  DeckProgress,
  DeckSummary,
  LayoutProgress,
  ProjectProgress,
  Stage,
  StageProgress,
  WeightedDeckProgress,
  WorkDeckEntry,
  WorkModel,
  WorkProgress,
} from './types'

/**
 * Sequence number of a cell's current stage. 0 means not started, which is also
 * the answer for a stage id that no longer exists — a deleted stage should read
 * as "not started" rather than crash a screen.
 */
export function stageSeqOf(stages: Stage[], stageId: string | null): number {
  if (stageId === null) return 0
  return stages.find((s) => s.id === stageId)?.seq ?? 0
}

/**
 * One deck's progress in one work's coats.
 *
 * A deck without `layouts` is the 4.1.0 maths, untouched. With layouts
 * (5.0.0, contract §4.5) each layout L is a pseudo-deck -- its bays over its
 * own denominator D_L (`layoutDenominator`) -- and P = Σ w_L·P_L, the weights
 * being `layoutWeights` (this work's, Σ 1) or, when absent or not covering
 * every layout, the default quantity shares. A deck with one layout gives it
 * every bay whatever its `layoutId` and is the legacy maths over D_L exactly.
 *
 * Each layout is computed in its own steps (5.1.0): its list in `layoutStages`,
 * or `stages` for all of them when there is none. The deck's stage rows group
 * those steps by name (`groupSteps`), with W_s = Σ w_L·ω_Ls and the ratio
 * Σ w_L·ω_Ls·r_Ls / W_s, so Σ row weight × ratio is still the progress; m² sums,
 * against the Σ D_L of the layouts that have the step. A row of weight 0 adds
 * nothing either way and reads Σ w_L·r_Ls / Σ w_L. When every layout has the
 * same list, every figure is 5.0.0's to the last digit.
 */
export function computeDeckProgress(
  deck: Deck, stages: Stage[], layoutWeights?: ReadonlyMap<string, number>,
  layoutStages?: ReadonlyMap<string, Stage[]>,
): DeckProgress {
  if (!deck.layouts || deck.layouts.length === 0) return legacyDeckProgress(deck, stages)
  const layouts = [...deck.layouts].sort((a, b) => a.seq - b.seq)

  if (layouts.length === 1) {
    const [only] = layouts
    const denominator = layoutDenominator(only, deck.cells.map(({ areaM2 }) => ({ areaM2 })))
    const own = stagesOfLayout({ stages, layoutStages }, only.id)
    const result = legacyDeckProgress({ ...deck, totalAreaM2: denominator }, own)
    return {
      ...result,
      layouts: [{
        layoutId: only.id, denominator, weight: 1, progress: result.progress,
        doneQty: denominator * result.progress, stages: result.stages,
      }],
    }
  }

  const weights = effectiveLayoutWeights(layouts, deck.cells, layoutWeights)
  const lists = layouts.map((layout) => ({
    layoutId: layout.id,
    weight: weights.get(layout.id) ?? 0,
    stages: stagesOfLayout({ stages, layoutStages }, layout.id),
  }))
  const layoutProgress: LayoutProgress[] = layouts.map((layout, i) => {
    const cells = cellsOfLayout(deck, layout.id)
    const denominator = layoutDenominator(layout, cells)
    const result = legacyDeckProgress({ ...deck, totalAreaM2: denominator, cells }, lists[i].stages)
    return {
      layoutId: layout.id,
      denominator,
      weight: lists[i].weight,
      progress: result.progress,
      doneQty: denominator * result.progress,
      stages: result.stages,
    }
  })
  const stageProgress: StageProgress[] = groupSteps(lists).map(({ row, members, uniform }) => {
    // The step on each drawing that has it: that drawing's figures and its own r_Ls.
    const parts = members.map(({ index, stage }) => {
      const layout = layoutProgress[index]
      return { layout, step: layout.stages.find((sp) => sp.stage.id === stage.id)! }
    })
    const plain = parts.reduce((sum, p) => sum + p.layout.weight * p.step.ratio, 0)
    const held = parts.reduce((sum, p) => sum + p.layout.weight, 0)
    let ratio = 0
    if (uniform) ratio = plain
    else if (row.weight > 0) {
      ratio = parts.reduce((sum, p) => sum + p.layout.weight * p.step.stage.weight * p.step.ratio, 0) / row.weight
    } else if (held > 0) ratio = plain / held
    return {
      stage: row,
      cumulativeAreaM2: parts.reduce((sum, p) => sum + p.step.cumulativeAreaM2, 0),
      ratio,
      totalM2: parts.reduce((sum, p) => sum + p.layout.denominator, 0),
    }
  })
  return {
    deckId: deck.id,
    stages: stageProgress,
    progress: layoutProgress.reduce((sum, l) => sum + l.weight * l.progress, 0),
    layouts: layoutProgress,
  }
}

/** One (work, deck) entry's progress, in that work's steps per drawing and layout weights. Every consumer reads it so. */
export function deckProgressOf(entry: WorkDeckEntry): DeckProgress {
  return computeDeckProgress(entry.deck, entry.stages, entry.layoutWeights, entry.layoutStages)
}

/**
 * The per-layout figures of one (work, deck) (CR5-22): per layout total D_L,
 * done D_L × P_L and P_L; «Cả sàn» total Σ D_L, done Σ done_L and the
 * WEIGHTED Σ w_L·P_L -- not done / total, which is why the screens label it
 * «Tiến độ (theo tỷ trọng)». A legacy deck has no layout rows and reads its
 * own total.
 */
export function layoutStats(entry: WorkDeckEntry): {
  layouts: { layoutId: string; total: number; done: number; pct: number }[]
  deck: { total: number; done: number; pct: number }
} {
  const p = deckProgressOf(entry)
  if (!p.layouts) {
    const total = entry.deck.totalAreaM2
    return { layouts: [], deck: { total, done: total * p.progress, pct: p.progress } }
  }
  const layouts = p.layouts.map((l) => ({ layoutId: l.layoutId, total: l.denominator, done: l.doneQty, pct: l.progress }))
  return {
    layouts,
    deck: {
      total: layouts.reduce((s, l) => s + l.total, 0),
      done: layouts.reduce((s, l) => s + l.done, 0),
      pct: p.progress,
    },
  }
}

/** The 4.1.0 deck maths: Σ stage weight × (Σ area at or past the stage / deck.totalAreaM2). */
function legacyDeckProgress(deck: Deck, stages: Stage[]): DeckProgress {
  const ordered = [...stages].sort((a, b) => a.seq - b.seq)
  const total = deck.totalAreaM2

  const stageProgress: StageProgress[] = ordered.map((stage) => {
    // A_i — cumulative by construction: a cell at Coat 3 also counts for Coat 2.
    const cumulativeAreaM2 = deck.cells.reduce(
      (sum, cell) =>
        stageSeqOf(stages, cell.stageId) >= stage.seq ? sum + cell.areaM2 : sum,
      0,
    )
    return {
      stage,
      cumulativeAreaM2,
      ratio: total > 0 ? cumulativeAreaM2 / total : 0,
    }
  })

  const progress = stageProgress.reduce((sum, sp) => sum + sp.stage.weight * sp.ratio, 0)

  return { deckId: deck.id, stages: stageProgress, progress }
}

/**
 * The rollup before work items: every deck weighted by its share of the
 * project's declared area. Still read by the project list, the deck list and
 * the report until each moves to `computeProjectProgress` over works; the
 * 0024 backfill creates the one-work model that reproduces this exactly (see
 * the equivalence test).
 */
export function areaWeightedProjectProgress(
  entries: { deck: Deck; stages: Stage[] }[],
): AreaWeightedProjectProgress {
  const totalArea = entries.reduce((sum, e) => sum + e.deck.totalAreaM2, 0)

  const weighted: WeightedDeckProgress[] = entries.map(({ deck, stages }) => ({
    ...computeDeckProgress(deck, stages),
    weight: totalArea > 0 ? deck.totalAreaM2 / totalArea : 0,
  }))

  const progress = weighted.reduce((sum, d) => sum + d.weight * d.progress, 0)

  return { decks: weighted, progress }
}

/**
 * One work's progress.
 *
 * A bays work is the weighted average of its decks' own percentages, each deck
 * already expressed in that (work, deck)'s coats; the weights D are the
 * admin's, not the areas' -- Linh's workbook weights Cellar Deck at 0,35 for
 * scaffolding whatever its m² says. A manual work is the percentage she typed.
 */
export function computeWorkProgress(model: WorkModel): WorkProgress {
  if (model.work.kind === 'manual') {
    return { work: model.work, progress: model.work.manualProgress, decks: [] }
  }
  const decks: WeightedDeckProgress[] = model.decks.map((entry) => ({
    ...deckProgressOf(entry),
    weight: entry.weight,
  }))
  return {
    work: model.work,
    progress: decks.reduce((sum, d) => sum + d.weight * d.progress, 0),
    decks,
  }
}

/**
 * The project's progress: Σ over the works that COUNT of W·P_w.
 *
 * Works that do not count are computed and returned all the same -- Marking,
 * Chứng từ, Lên xà lan are tracked on every screen -- they are simply absent
 * from the sum. This is the number the customer is billed against.
 */
export function computeProjectProgress(models: WorkModel[]): ProjectProgress {
  const works = models.map(computeWorkProgress)
  const progress = works
    .filter((w) => w.work.counts)
    .reduce((sum, w) => sum + w.work.weight * w.progress, 0)
  return { works, progress }
}

/**
 * One deck's "tổng hợp": its per-work percentages averaged by what each
 * (work, deck) weighs in the project total, W·D, over the counted bays works
 * it is part of. A convenience figure for the deck header, the GS tab and the
 * deck list; the report and the rollup carry the real ones.
 *
 * A deck that weighs nothing in P (only uncounted works, or weights of 0)
 * still has work done on it (R9B-PCT): it reads the average over its bays
 * works by its weight D in each, equal shares when those are all 0.
 * `effectiveWeight` stays 0, so it adds nothing to P. A deck in no work at
 * all reads 0.
 *
 * `perWork` lists every work the deck is in, counted or not, so the screens
 * can show the uncounted ones too. Its `weight` is D, the deck's weight
 * within that work, never a share of P.
 */
export function summariseDeck(deckId: string, models: WorkModel[]): DeckSummary {
  const perWork: DeckSummary['perWork'] = []
  let weighted = 0
  let effectiveWeight = 0
  for (const model of models) {
    if (model.work.kind !== 'bays') continue
    const entry = model.decks.find((d) => d.deck.id === deckId)
    if (!entry) continue
    const progress = deckProgressOf(entry).progress
    perWork.push({ work: model.work, weight: entry.weight, progress })
    if (!model.work.counts) continue
    const share = model.work.weight * entry.weight
    weighted += share * progress
    effectiveWeight += share
  }
  if (effectiveWeight <= 0 && perWork.length > 0) {
    const total = perWork.reduce((sum, w) => sum + w.weight, 0)
    const progress = perWork.reduce((sum, w) => sum + (total > 0 ? w.weight / total : 1 / perWork.length) * w.progress, 0)
    return { deckId, progress, effectiveWeight: 0, perWork }
  }
  return {
    deckId,
    progress: effectiveWeight > 0 ? weighted / effectiveWeight : 0,
    effectiveWeight,
    perWork,
  }
}
