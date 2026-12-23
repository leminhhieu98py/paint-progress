import { describe, expect, it } from 'vitest'
import { WORKBOOK_DECKS, WORKBOOK_STAGES, deckFromCumulative } from './fixtures'
import {
  computeDeckProgress, computeProjectProgress, computeWorkProgress, deckProgressOf, layoutStats, stageSeqOf,
  summariseDeck,
} from './progress'
import type { Cell, Deck, DeckLayout, Stage, Work, WorkDeckEntry, WorkModel } from './types'

const stages: Stage[] = WORKBOOK_STAGES

const work = (over: Partial<Work> = {}): Work => ({
  id: 'w1', projectId: 'p1', seq: 1, name: 'Công việc chính', kind: 'bays',
  weight: 1, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²', ...over,
})

/** Every deck under one bays work of weight 1 with D = m² share -- what the
 *  0024 backfill creates for every existing project. */
const singleWork = (decks: Deck[]): WorkModel => {
  const total = decks.reduce((sum, d) => sum + d.totalAreaM2, 0)
  return {
    work: work(),
    decks: decks.map((deck) => ({ deck, stages, layoutStages: undefined, weight: total > 0 ? deck.totalAreaM2 / total : 0 })),
  }
}

/** The formula work items replace, kept as the reference the migration must
 *  reproduce: each deck weighted by its share of the project's declared area. */
function legacyProjectProgress(entries: { deck: Deck; stages: Stage[] }[]): number {
  const totalArea = entries.reduce((sum, e) => sum + e.deck.totalAreaM2, 0)
  return entries.reduce(
    (sum, e) =>
      sum + (totalArea > 0 ? e.deck.totalAreaM2 / totalArea : 0) * computeDeckProgress(e.deck, e.stages).progress,
    0,
  )
}

describe('stageSeqOf', () => {
  it('returns 0 for a cell that has not started', () => {
    expect(stageSeqOf(stages, null)).toBe(0)
  })

  it('returns the stage seq for a known stage id', () => {
    expect(stageSeqOf(stages, 'coat3')).toBe(3)
  })

  it('returns 0 for an unknown stage id rather than throwing', () => {
    expect(stageSeqOf(stages, 'nope')).toBe(0)
  })
})

describe('computeDeckProgress — golden fixture from THEO DÕI CÔNG VIỆC CPP-TS.xlsx', () => {
  const expected: Record<string, number> = {
    SCD: 0.066807790008467,
    CD: 0.599552044306890,
    MEZZ: 0.501091297163316,
    MD: 0.479181325473044,
    WD: 0.455505210693249,
  }

  for (const deck of WORKBOOK_DECKS) {
    it(`reproduces the sheet's % Progress for ${deck.name}`, () => {
      const result = computeDeckProgress(deck, stages)
      expect(result.progress).toBeCloseTo(expected[deck.code], 9)
    })
  }

  it('reproduces the cumulative stage areas for Cellar Deck', () => {
    const cd = WORKBOOK_DECKS.find((d) => d.code === 'CD')!
    const areas = computeDeckProgress(cd, stages).stages.map((s) => s.cumulativeAreaM2)
    expect(areas).toEqual([5571, 5511, 2922.5, 2922.5, 0])
  })

  it('reproduces the sheet ratio for Cellar Deck Blast+Coat 1', () => {
    const cd = WORKBOOK_DECKS.find((d) => d.code === 'CD')!
    expect(computeDeckProgress(cd, stages).stages[0].ratio).toBeCloseTo(0.90747678775044793, 12)
  })

  it('divides by totalAreaM2 even when cells cover only part of the deck', () => {
    // Built as a literal on purpose: deckFromCumulative always emits a
    // leftover not-started cell, so every deck it builds has
    // sum(cell.areaM2) === totalAreaM2 and cannot distinguish the two
    // denominators. Real decks under-cover: openings and the E-house are
    // not cells at all.
    const deck: Deck = {
      id: 'partial',
      code: 'PART',
      name: 'Partially mapped deck',
      totalAreaM2: 1000,
      cells: [
        { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0, h: 0, areaM2: 500, stageId: 'coat1' },
      ],
    }
    const result = computeDeckProgress(deck, stages)
    // 500 of 1000 m² reached stage 1. A sum-of-cells denominator would say 1.0.
    expect(result.stages[0].ratio).toBeCloseTo(0.5, 12)
    expect(result.progress).toBeCloseTo(0.25 * 0.5, 12)
  })

  it('returns zero ratios for a deck with no area rather than dividing by zero', () => {
    const deck = deckFromCumulative('Z', 'Z', 0, [0, 0, 0, 0, 0], stages)
    const result = computeDeckProgress(deck, stages)
    expect(result.progress).toBe(0)
    expect(result.stages.every((s) => s.ratio === 0)).toBe(true)
  })
})

describe('computeWorkProgress', () => {
  it('weights each deck by its declared share within the work', () => {
    // Two decks, deliberately not weighted by area: D is the admin's number.
    const a = deckFromCumulative('A', 'A', 100, [50, 0, 0, 0, 0], stages)   // P = 0.25*0.5
    const b = deckFromCumulative('B', 'B', 100, [100, 100, 0, 0, 0], stages) // P = 0.25+0.15
    const result = computeWorkProgress({
      work: work(),
      decks: [{ deck: a, stages, layoutStages: undefined, weight: 0.7 }, { deck: b, stages, layoutStages: undefined, weight: 0.3 }],
    })
    expect(result.progress).toBeCloseTo(0.7 * 0.125 + 0.3 * 0.4, 12)
    expect(result.decks.map((d) => [d.deckId, d.weight])).toEqual([['A', 0.7], ['B', 0.3]])
  })

  it('is the typed percentage for a manual work', () => {
    // Marking, chứng từ, lên xà lan: no bays to colour, the admin types it.
    const result = computeWorkProgress({
      work: work({ kind: 'manual', manualProgress: 0.19 }), decks: [],
    })
    expect(result.progress).toBe(0.19)
    expect(result.decks).toEqual([])
  })

  it('is zero for a bays work that has no decks yet', () => {
    expect(computeWorkProgress({ work: work(), decks: [] }).progress).toBe(0)
  })
})

describe('computeProjectProgress', () => {
  it("reproduces the sheet's project rollup through one work of weight 1 with m² shares", () => {
    expect(computeProjectProgress([singleWork(WORKBOOK_DECKS)]).progress).toBeCloseTo(0.4846025, 6)
  })

  it('matches the formula it replaces to the last digit, on the migration shape', () => {
    // This is the promise 0024 makes: every existing percentage stays where
    // it was, because the backfill creates exactly this model.
    const entries = WORKBOOK_DECKS.map((deck) => ({ deck, stages }))
    expect(computeProjectProgress([singleWork(WORKBOOK_DECKS)]).progress)
      .toBeCloseTo(legacyProjectProgress(entries), 12)
  })

  it('still reports each deck\'s weight within its work', () => {
    const cd = computeProjectProgress([singleWork(WORKBOOK_DECKS)]).works[0].decks
      .find((d) => d.deckId === 'CD')!
    expect(cd.weight).toBeCloseTo(0.30728494058524, 11)
  })

  it('sums the counted works by weight and leaves the rest out of the total', () => {
    // Linh's example, Cellar Deck column: sơn .35 × .151, tháo giáo .35 × .166,
    // dọn dẹp .30 × .224; Marking is tracked but weight 0 / not counted.
    const result = computeProjectProgress([
      { work: work({ id: 'son', name: 'Sơn', kind: 'manual', weight: 0.35, manualProgress: 0.151 }), decks: [] },
      { work: work({ id: 'gg', name: 'Tháo giáo', kind: 'manual', weight: 0.35, manualProgress: 0.166 }), decks: [] },
      { work: work({ id: 'dd', name: 'Dọn dẹp', kind: 'manual', weight: 0.30, manualProgress: 0.224 }), decks: [] },
      { work: work({ id: 'mk', name: 'Marking', kind: 'manual', weight: 0, counts: false, manualProgress: 0.12 }), decks: [] },
    ])
    expect(result.progress).toBeCloseTo(0.35 * 0.151 + 0.35 * 0.166 + 0.30 * 0.224, 12)
    // Present, so the screens can show it, but not in the sum.
    expect(result.works.map((w) => [w.work.id, w.progress])).toEqual([
      ['son', 0.151], ['gg', 0.166], ['dd', 0.224], ['mk', 0.12],
    ])
  })

  it('returns zero for a project with no works', () => {
    expect(computeProjectProgress([]).progress).toBe(0)
  })
})

describe('summariseDeck', () => {
  // d1 is in work A (W .6, D .5) at 50% and in work B (W .4, D 1) at 100%.
  const oneCoat = (id: string): Stage[] => [{ id, seq: 1, name: id, color: '#000000', weight: 1 }]
  const d1ForA: Deck = {
    id: 'd1', code: 'D1', name: 'Deck 1', totalAreaM2: 100,
    cells: [{ id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0, h: 0, areaM2: 50, stageId: 'a1' }],
  }
  const d1ForB: Deck = {
    ...d1ForA,
    cells: [{ id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0, h: 0, areaM2: 100, stageId: 'b1' }],
  }
  const models: WorkModel[] = [
    { work: work({ id: 'A', weight: 0.6 }), decks: [{ deck: d1ForA, stages: oneCoat('a1'), layoutStages: undefined, weight: 0.5 }] },
    { work: work({ id: 'B', weight: 0.4 }), decks: [{ deck: d1ForB, stages: oneCoat('b1'), layoutStages: undefined, weight: 1 }] },
  ]

  it('averages the deck\'s per-work progress by W·D, and reports that weight', () => {
    const s = summariseDeck('d1', models)
    // (0.6·0.5)·0.5 + (0.4·1)·1  over  0.3 + 0.4
    expect(s.progress).toBeCloseTo((0.3 * 0.5 + 0.4 * 1) / 0.7, 12)
    expect(s.effectiveWeight).toBeCloseTo(0.7, 12)
    expect(s.perWork.map((p) => [p.work.id, p.weight, p.progress])).toEqual([['A', 0.5, 0.5], ['B', 1, 1]])
  })

  // R9B-PCT: a deck whose works weigh nothing in P reads its own %, still at weight 0.
  const inWork = (id: string, w: Partial<Work>, deck: Deck, weight: number): WorkModel =>
    ({ work: work({ id, ...w }), decks: [{ deck, stages: oneCoat(`${id.toLowerCase()}1`), layoutStages: undefined, weight }] })

  it('reads the work\'s own deck %, with zero weight, for a deck in one uncounted work', () => {
    const only = [inWork('A', { counts: false }, d1ForA, 1)]
    const s = summariseDeck('d1', only)
    expect(s.progress).toBeCloseTo(0.5, 12)
    expect(s.effectiveWeight).toBe(0)
    // Listed with its weight IN the work, as a counted one is; the work says it does not count.
    expect(s.perWork.map((p) => [p.work.id, p.work.counts, p.weight, p.progress])).toEqual([['A', false, 1, 0.5]])
    expect(computeProjectProgress(only).progress).toBe(0)
  })

  it('averages several uncounted works by the deck\'s weight in each', () => {
    const s = summariseDeck('d1', [
      inWork('A', { counts: false }, d1ForA, 0.35), inWork('B', { counts: false }, d1ForB, 0.65),
    ])
    expect(s.progress).toBeCloseTo(0.35 * 0.5 + 0.65 * 1, 12)
    expect(s.effectiveWeight).toBe(0)
  })

  it('shares equally when the deck weighs nothing in every one of them', () => {
    const s = summariseDeck('d1', [
      inWork('A', { counts: false }, d1ForA, 0), inWork('B', { counts: false }, d1ForB, 0),
    ])
    expect(s.progress).toBeCloseTo(0.75, 12)
    expect(s.effectiveWeight).toBe(0)
  })

  it('treats a counted work of weight 0 as an unweighted one', () => {
    const s = summariseDeck('d1', [inWork('A', { counts: true, weight: 0 }, d1ForA, 1)])
    expect(s.progress).toBeCloseTo(0.5, 12)
    expect(s.effectiveWeight).toBe(0)
  })

  it('reads the uncounted work\'s % when the deck weighs nothing in the counted one', () => {
    const s = summariseDeck('d1', [
      inWork('A', { counts: true, weight: 0.6 }, d1ForA, 0), inWork('B', { counts: false }, d1ForB, 1),
    ])
    expect(s.progress).toBeCloseTo(1, 12)
    expect(s.effectiveWeight).toBe(0)
  })

  it('leaves the uncounted works out as soon as one counted work carries weight', () => {
    const s = summariseDeck('d1', [
      inWork('A', { counts: true, weight: 0.6 }, d1ForA, 0.5), inWork('B', { counts: false }, d1ForB, 1),
    ])
    expect(s.progress).toBeCloseTo(0.5, 12)
    expect(s.effectiveWeight).toBeCloseTo(0.3, 12)
    expect(s.perWork).toHaveLength(2)
  })

  it('reads zero for a deck in no work at all', () => {
    expect(summariseDeck('d9', models)).toEqual({ deckId: 'd9', progress: 0, effectiveWeight: 0, perWork: [] })
  })
})

describe('deckFromCumulative', () => {
  it('rejects a non-monotonic cumulative array', () => {
    expect(() => deckFromCumulative('BAD', 'Bad', 100, [10, 20, 0, 0, 0], stages)).toThrow(
      /non-increasing/,
    )
  })

  it('rejects a cumulative array shorter than the stage list', () => {
    // Without this guard the missing entries yield areaM2: NaN, which the
    // `<= 0` push guard does not filter, silently poisoning a fixture.
    expect(() => deckFromCumulative('SHORT', 'Short', 100, [10, 5], stages)).toThrow(
      /one entry per stage/,
    )
  })
})

// ---------------------------------------------------------------------------
// 5.0.0: a deck with many drawings (layouts), contract §4.4-§4.5.
// ---------------------------------------------------------------------------

const layoutOf = (id: string, seq: number, over: Partial<DeckLayout> = {}): DeckLayout => ({
  id, deckId: 'd1', seq, name: `Bản vẽ ${seq}`, imagePath: null, imageW: null, imageH: null,
  drawingName: null, drawingPage: null, totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, ...over,
})

const ONE_COAT: Stage[] = [{ id: 's1', seq: 1, name: 'Sơn', color: '#000000', weight: 1 }]

const bay = (id: string, layoutId: string | undefined, areaM2: number, stageId: string | null): Cell => ({
  id, code: id, x: 0, y: 0, w: 0.1, h: 0.1, areaM2, stageId, ...(layoutId ? { layoutId } : {}),
})

/** Linh's example (S8 §10): L1 1.000 at w 0,6 with 500 done; L2 1.000 at w 0,4 with 800 done. */
const linhDeck: Deck = {
  id: 'd1', code: 'MD', name: 'Main Deck', totalAreaM2: 2000,
  layouts: [layoutOf('L1', 1), layoutOf('L2', 2)],
  cells: [
    bay('a', 'L1', 500, 's1'), bay('b', 'L1', 500, null),
    bay('c', 'L2', 800, 's1'), bay('d', 'L2', 200, null),
  ],
}
const linhWeights = new Map([['L1', 0.6], ['L2', 0.4]])

describe('computeDeckProgress over layouts', () => {
  it('reproduces 4.1.0 to the last digit for a one-layout deck at weight 1 (golden fixture)', () => {
    for (const deck of WORKBOOK_DECKS) {
      const legacy = computeDeckProgress(deck, stages)
      const layouted: Deck = { ...deck, layouts: [layoutOf('L1', 1, { deckId: deck.id, totalQty: deck.totalAreaM2 })] }
      for (const result of [
        computeDeckProgress(layouted, stages),
        computeDeckProgress(layouted, stages, new Map([['L1', 1]])),
      ]) {
        expect(result.progress).toBe(legacy.progress)
        expect(result.stages).toEqual(legacy.stages)
        expect(result.layouts).toEqual([{
          layoutId: 'L1', denominator: deck.totalAreaM2, weight: 1, progress: legacy.progress,
          doneQty: deck.totalAreaM2 * legacy.progress, stages: legacy.stages,
        }])
      }
    }
  })

  it('gives the only layout every bay, whatever its layoutId says', () => {
    const deck: Deck = {
      id: 'd1', code: 'MD', name: 'Main', totalAreaM2: 0,
      layouts: [layoutOf('L1', 1, { totalQty: 100 })],
      cells: [bay('a', undefined, 30, 's1'), bay('b', 'stale', 20, 's1')],
    }
    expect(computeDeckProgress(deck, ONE_COAT).progress).toBeCloseTo(0.5, 12)
  })

  it('divides a GS-drawn layout by the sum of its bays', () => {
    const deck: Deck = {
      id: 'd1', code: 'MD', name: 'Main', totalAreaM2: 0,
      layouts: [layoutOf('L1', 1, { gsEdit: true, gsCeilingQty: 1000, totalQty: 0 })],
      cells: [bay('a', 'L1', 30, 's1'), bay('b', 'L1', 10, null)],
    }
    expect(computeDeckProgress(deck, ONE_COAT).progress).toBeCloseTo(0.75, 12)
  })

  it('is Σ w × P_L on Linh\'s example: 60 % × 50 % + 40 % × 80 % = 62 %', () => {
    const p = computeDeckProgress(linhDeck, ONE_COAT, linhWeights)
    expect(p.progress).toBeCloseTo(0.62, 12)
    expect(p.layouts?.map((l) => [l.layoutId, l.weight, l.denominator, l.progress, l.doneQty]))
      .toEqual([['L1', 0.6, 1000, 0.5, 500], ['L2', 0.4, 1000, 0.8, 800]])
    // The stage row sums m² across layouts and weights its ratio.
    expect(p.stages[0].cumulativeAreaM2).toBe(1300)
    expect(p.stages[0].ratio).toBeCloseTo(0.62, 12)
    // m² share, where m² is shown: 1.300 / 2.000 = 65 %.
    const totalQty = (p.layouts ?? []).reduce((s, l) => s + l.denominator, 0)
    expect(p.stages[0].cumulativeAreaM2 / totalQty).toBeCloseTo(0.65, 12)
  })

  it('keeps Σ stage weight × stage ratio equal to the progress across several coats', () => {
    const coats: Stage[] = [
      { id: 'k1', seq: 1, name: 'Lót', color: '#111111', weight: 0.7 },
      { id: 'k2', seq: 2, name: 'Phủ', color: '#222222', weight: 0.3 },
    ]
    const deck: Deck = {
      ...linhDeck,
      cells: [bay('a', 'L1', 500, 'k2'), bay('b', 'L1', 500, 'k1'), bay('c', 'L2', 250, 'k1'), bay('d', 'L2', 750, null)],
    }
    const p = computeDeckProgress(deck, coats, linhWeights)
    // L1: 0,7 × 1 + 0,3 × 0,5 = 0,85; L2: 0,7 × 0,25 = 0,175 -> 0,6 × 0,85 + 0,4 × 0,175 = 0,58.
    expect(p.progress).toBeCloseTo(0.58, 12)
    expect(p.stages.reduce((s, sp) => s + sp.stage.weight * sp.ratio, 0)).toBeCloseTo(p.progress, 12)
    expect(p.stages.map((sp) => sp.cumulativeAreaM2)).toEqual([1250, 500])
  })

  it('takes the default quantity shares when no weights are given', () => {
    const deck: Deck = {
      ...linhDeck,
      layouts: [layoutOf('L1', 1, { totalQty: 3000 }), layoutOf('L2', 2, { totalQty: 1000 })],
    }
    const p = computeDeckProgress(deck, ONE_COAT)
    expect(p.layouts?.map((l) => l.weight)).toEqual([0.75, 0.25])
    // L1 500/3000, L2 800/1000.
    expect(p.progress).toBeCloseTo(0.75 * (500 / 3000) + 0.25 * 0.8, 12)
  })

  it('reads 0 for a layout whose denominator is 0, rather than dividing by it', () => {
    const deck: Deck = { ...linhDeck, layouts: [layoutOf('L1', 1, { totalQty: 0 }), layoutOf('L2', 2)] }
    const p = computeDeckProgress(deck, ONE_COAT, new Map([['L1', 0.5], ['L2', 0.5]]))
    expect(p.layouts?.[0].progress).toBe(0)
    expect(p.progress).toBeCloseTo(0.4, 12)
  })
})

describe('deckProgressOf and the rollups over layouts', () => {
  const entry: WorkDeckEntry = { deck: linhDeck, stages: ONE_COAT, layoutStages: undefined, weight: 1, layoutWeights: linhWeights }

  it('passes the entry\'s own layout weights', () => {
    expect(deckProgressOf(entry).progress).toBeCloseTo(0.62, 12)
  })

  it('feeds computeWorkProgress, computeProjectProgress and summariseDeck', () => {
    const models: WorkModel[] = [{ work: work(), decks: [entry] }]
    expect(computeWorkProgress(models[0]).progress).toBeCloseTo(0.62, 12)
    expect(computeProjectProgress(models).progress).toBeCloseTo(0.62, 12)
    expect(summariseDeck('d1', models).progress).toBeCloseTo(0.62, 12)
  })

  it('reproduces the 4.1.0 project rollup exactly with one layout per deck at weight 1', () => {
    const legacy = computeProjectProgress([singleWork(WORKBOOK_DECKS)]).progress
    const base = singleWork(WORKBOOK_DECKS)
    const layouted: WorkModel = {
      ...base,
      decks: base.decks.map((e) => ({
        ...e,
        deck: { ...e.deck, layouts: [layoutOf(`L-${e.deck.id}`, 1, { deckId: e.deck.id, totalQty: e.deck.totalAreaM2 })] },
        layoutWeights: new Map([[`L-${e.deck.id}`, 1]]),
      })),
    }
    expect(computeProjectProgress([layouted]).progress).toBe(legacy)
  })
})

describe('layoutStats (CR5-22)', () => {
  it('reads Linh\'s example per layout and for «Cả sàn», weighted', () => {
    const stats = layoutStats({ deck: linhDeck, stages: ONE_COAT, layoutStages: undefined, weight: 1, layoutWeights: linhWeights })
    expect(stats.layouts).toEqual([
      { layoutId: 'L1', total: 1000, done: 500, pct: 0.5 },
      { layoutId: 'L2', total: 1000, done: 800, pct: 0.8 },
    ])
    expect(stats.deck.total).toBe(2000)
    expect(stats.deck.done).toBe(1300)
    expect(stats.deck.pct).toBeCloseTo(0.62, 12)
  })

  it('reads a legacy deck as one block on its own total', () => {
    const cd = WORKBOOK_DECKS.find((d) => d.code === 'CD')!
    const stats = layoutStats({ deck: cd, stages, layoutStages: undefined, weight: 1 })
    const p = computeDeckProgress(cd, stages).progress
    expect(stats.layouts).toEqual([])
    expect(stats.deck).toEqual({ total: cd.totalAreaM2, done: cd.totalAreaM2 * p, pct: p })
  })
})

// ---------------------------------------------------------------------------
// 5.1.0: each drawing has its own steps (R9B-STEP «Maths»).
// ---------------------------------------------------------------------------

describe('computeDeckProgress with steps per drawing (R9B-STEP)', () => {
  const coat = (id: string, seq: number, name: string, weight: number): Stage => ({ id, seq, name, color: '#111111', weight })
  // D1 = 100 with A 0,6 + B 0,4; D2 = 300 with A 0,5 + C 0,5; w = the quantity shares 0,25 / 0,75.
  const own1 = [coat('a1', 1, 'A', 0.6), coat('b1', 2, 'B', 0.4)]
  const own2 = [coat('a2', 1, 'A', 0.5), coat('c2', 2, 'C', 0.5)]
  const lists = new Map([['L1', own1], ['L2', own2]])
  const deckWith = (cells: Cell[]): Deck => ({
    id: 'd1', code: 'MD', name: 'Main Deck', totalAreaM2: 400, cells,
    layouts: [layoutOf('L1', 1, { totalQty: 100 }), layoutOf('L2', 2, { totalQty: 300 })],
  })
  const entryOf = (cells: Cell[], over: Partial<WorkDeckEntry> = {}): WorkDeckEntry => ({
    deck: deckWith(cells), stages: own1, weight: 1, layoutStages: lists, ...over,
  })
  const rowSum = (p: ReturnType<typeof deckProgressOf>) => p.stages.reduce((s, sp) => s + sp.stage.weight * sp.ratio, 0)

  it('computes each drawing in its own steps, and the rows add up to the deck %', () => {
    const p = deckProgressOf(entryOf([
      bay('x', 'L1', 40, 'b1'), bay('y', 'L1', 60, 'a1'), bay('z', 'L2', 150, 'a2'), bay('u', 'L2', 90, 'c2'), bay('v', 'L2', 60, null),
    ]))
    // P1 = 0,6 × 1 + 0,4 × 0,4 = 0,76; P2 = 0,5 × 0,8 + 0,5 × 0,3 = 0,55; deck = 0,25 × 0,76 + 0,75 × 0,55.
    expect(p.layouts?.map((l) => l.weight)).toEqual([0.25, 0.75])
    expect(p.layouts?.[0].progress).toBeCloseTo(0.76, 12)
    expect(p.layouts?.[1].progress).toBeCloseTo(0.55, 12)
    expect(p.progress).toBeCloseTo(0.6025, 12)
    expect(rowSum(p)).toBeCloseTo(p.progress, 12)

    expect(p.stages.map((sp) => sp.stage.name)).toEqual(['A', 'B', 'C'])
    // Row A: weight 0,25 × 0,6 + 0,75 × 0,5 = 0,525; ratio (0,15 × 1 + 0,375 × 0,8) / 0,525.
    expect(p.stages[0].stage.weight).toBeCloseTo(0.525, 12)
    expect(p.stages[0].ratio).toBeCloseTo(0.45 / 0.525, 12)
    expect(p.stages[1].ratio).toBeCloseTo(0.4, 12)
    expect(p.stages[2].ratio).toBeCloseTo(0.3, 12)
    // m² done sum; the total is that of the drawings that HAVE the step.
    expect(p.stages.map((sp) => [sp.cumulativeAreaM2, sp.totalM2])).toEqual([[340, 400], [40, 100], [90, 300]])
  })

  it('reaches ratio 1 on a step of one drawing when that drawing is finished', () => {
    const p = deckProgressOf(entryOf([bay('x', 'L1', 100, null), bay('z', 'L2', 300, 'c2')]))
    const c = p.stages.find((sp) => sp.stage.name === 'C')!
    expect(c.ratio).toBeCloseTo(1, 12)
    expect(c.cumulativeAreaM2).toBe(c.totalM2)
    expect(p.progress).toBeCloseTo(0.75, 12)
  })

  it('keeps the rows adding up when a name moves in seq and weight between drawings', () => {
    const swapped = new Map([['L1', own1], ['L2', [coat('b2', 1, 'B', 0.9), coat('a3', 2, 'A', 0.1)]]])
    const p = deckProgressOf(entryOf([bay('x', 'L1', 70, 'b1'), bay('z', 'L2', 200, 'b2'), bay('u', 'L2', 100, 'a3')], {
      layoutStages: swapped, layoutWeights: new Map([['L1', 0.35], ['L2', 0.65]]),
    }))
    expect(p.progress).toBeCloseTo(0.35 * 0.7 + 0.65 * (0.9 + 0.1 / 3), 12)
    expect(rowSum(p)).toBeCloseTo(p.progress, 12)
  })

  it('neither loses nor doubles two steps of one name in one drawing', () => {
    const twice = new Map([['L1', [coat('p', 1, 'Phủ', 0.3), coat('q', 2, 'Phủ', 0.7)]], ['L2', [coat('r', 1, 'Phủ', 1)]]])
    const p = deckProgressOf(entryOf([bay('x', 'L1', 50, 'q'), bay('y', 'L1', 50, 'p'), bay('z', 'L2', 120, 'r')], { layoutStages: twice }))
    expect(p.stages).toHaveLength(2)
    expect(p.stages.reduce((s, sp) => s + sp.stage.weight, 0)).toBeCloseTo(1, 12)
    expect(p.progress).toBeCloseTo(0.25 * (0.3 + 0.35) + 0.75 * 0.4, 12)
    expect(rowSum(p)).toBeCloseTo(p.progress, 12)
  })

  it('reads a row of weight 0 as Σ w·r / Σ w over the drawings that have the step, 0 when those weigh 0', () => {
    const zero = new Map([['L1', [coat('m1', 1, 'M', 0), coat('a1', 2, 'A', 1)]], ['L2', own2]])
    const cells = [bay('x', 'L1', 50, 'm1'), bay('z', 'L2', 300, null)]
    const m = (weights: ReadonlyMap<string, number>) =>
      deckProgressOf(entryOf(cells, { layoutStages: zero, layoutWeights: weights })).stages.find((sp) => sp.stage.name === 'M')!
    expect(m(new Map([['L1', 0.4], ['L2', 0.6]])).ratio).toBeCloseTo(0.5, 12)
    expect(m(new Map([['L1', 0], ['L2', 1]])).ratio).toBe(0)
  })

  it('counts nothing for a drawing without steps, and the rows still add up', () => {
    const p = deckProgressOf(entryOf([bay('x', 'L1', 100, 'b1'), bay('z', 'L2', 300, null)], { layoutStages: new Map([['L1', own1]]) }))
    expect(p.progress).toBeCloseTo(0.25, 12)
    expect(rowSum(p)).toBeCloseTo(p.progress, 12)
    expect(p.stages.map((sp) => sp.totalM2)).toEqual([100, 100])
  })

  it('is 5.0.0 to the last digit when every drawing has the same list under ids of its own', () => {
    // What 0065 leaves behind: drawing 1 keeps the rows, drawing 2 gets clones.
    const shared = [coat('s1', 1, 'Lót', 0.33333), coat('s2', 3, 'Phủ', 0.66667)]
    const clones = shared.map((s) => ({ ...s, id: `${s.id}'` }))
    const weights = new Map([['L1', 0.3], ['L2', 0.7]])
    const bays = (second: string) => [
      bay('x', 'L1', 33.3, 's2'), bay('y', 'L1', 21.7, 's1'), bay('z', 'L2', 111.1, `s2${second}`), bay('u', 'L2', 77.7, `s1${second}`),
    ]
    const before = computeDeckProgress(deckWith(bays('')), shared, weights)
    const after = computeDeckProgress(deckWith(bays("'")), shared, weights, new Map([['L1', shared], ['L2', clones]]))
    expect(after.progress).toBe(before.progress)
    expect(after.stages).toEqual(before.stages)
    expect(after.layouts?.map((l) => [l.progress, l.doneQty])).toEqual(before.layouts?.map((l) => [l.progress, l.doneQty]))
    // The 5.0.0 formula itself: ratio = Σ w_L × r_L, the weight untouched.
    expect(after.stages.map((sp) => sp.stage.weight)).toEqual([0.33333, 0.66667])
    expect(after.stages[0].ratio).toBe(0 + 0.3 * ((33.3 + 21.7) / 100) + 0.7 * ((111.1 + 77.7) / 300))
  })

  it('finds the only drawing\'s own list too', () => {
    const deck: Deck = { ...deckWith([bay('z', 'L2', 150, 'c2')]), layouts: [layoutOf('L2', 2, { totalQty: 300 })] }
    expect(computeDeckProgress(deck, own1, undefined, lists).progress).toBeCloseTo(0.5, 12)
  })

  it('feeds layoutStats and the work rollup', () => {
    const entry = entryOf([bay('x', 'L1', 100, 'b1'), bay('z', 'L2', 300, 'a2')])
    expect(layoutStats(entry).layouts.map((l) => l.pct)).toEqual([1, 0.5])
    expect(computeWorkProgress({ work: work(), decks: [entry] }).progress).toBeCloseTo(0.25 + 0.75 * 0.5, 12)
  })
})
