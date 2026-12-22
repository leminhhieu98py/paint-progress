import { describe, expect, it } from 'vitest'
import {
  draftFromLayout, effectiveLayoutWeights, everyStep, groupStages, stageIdsNamed, stagesOfLayout, stepOnLayout,
} from './layoutStages'
import type { DeckLayout, Stage } from './types'

const step = (id: string, seq: number, name: string, weight: number, color = '#111111', layoutId?: string): Stage => ({
  id, seq, name, color, weight, ...(layoutId ? { layoutId } : {}),
})

/** Drawing 1: A 0,6 + B 0,4. Drawing 2: A 0,5 + C 0,5. */
const L1 = [step('a1', 1, 'A', 0.6, '#aaaaaa', 'L1'), step('b1', 2, 'B', 0.4, '#bbbbbb', 'L1')]
const L2 = [step('a2', 1, 'A', 0.5, '#a2a2a2', 'L2'), step('c2', 2, 'C', 0.5, '#cccccc', 'L2')]
const ENTRY = {
  stages: groupStages([{ layoutId: 'L1', weight: 0.25, stages: L1 }, { layoutId: 'L2', weight: 0.75, stages: L2 }]),
  layoutStages: new Map([['L1', L1], ['L2', L2]]),
}

describe('stagesOfLayout', () => {
  it('is the drawing\'s own list', () => {
    expect(stagesOfLayout(ENTRY, 'L1')).toBe(L1)
    expect(stagesOfLayout(ENTRY, 'L2')).toBe(L2)
  })

  it('is the grouped rows for no drawing («Tất cả»)', () => {
    expect(stagesOfLayout(ENTRY, null)).toBe(ENTRY.stages)
    expect(stagesOfLayout(ENTRY, undefined)).toBe(ENTRY.stages)
  })

  it('is the deck\'s one list when there are no lists per drawing', () => {
    expect(stagesOfLayout({ stages: L1, layoutStages: undefined }, 'L1')).toBe(L1)
    expect(stagesOfLayout({ stages: L1, layoutStages: undefined }, 'other')).toBe(L1)
  })

  it('is empty, never another drawing\'s list, for a drawing that has none', () => {
    expect(stagesOfLayout(ENTRY, 'L9')).toEqual([])
  })
})

describe('groupStages', () => {
  it('weights each row W_s = Σ w_L·ω_Ls, and the rows still sum to 1', () => {
    const rows = ENTRY.stages
    expect(rows.map((s) => s.name)).toEqual(['A', 'B', 'C'])
    expect(rows[0].weight).toBeCloseTo(0.25 * 0.6 + 0.75 * 0.5, 12)
    expect(rows[1].weight).toBeCloseTo(0.25 * 0.4, 12)
    expect(rows[2].weight).toBeCloseTo(0.75 * 0.5, 12)
    expect(rows.reduce((sum, s) => sum + s.weight, 0)).toBeCloseTo(1, 12)
  })

  it('takes the id of the first drawing that has the step, and belongs to no drawing', () => {
    expect(ENTRY.stages.map((s) => s.id)).toEqual(['a1', 'b1', 'c2'])
    expect(ENTRY.stages.every((s) => s.layoutId === undefined)).toBe(true)
  })

  it('gives rows a strictly rising seq when two drawings put different steps at one seq', () => {
    // B (drawing 1) and C (drawing 2) both sit at seq 2: a tie would make each count the other's bays.
    expect(ENTRY.stages.map((s) => s.seq)).toEqual([1, 2, 3])
  })

  it('orders and colours by the lowest seq, then by drawing, while the id stays the first drawing\'s', () => {
    const rows = groupStages([
      { layoutId: 'L1', weight: 0.5, stages: [step('p1', 1, 'Lót', 0.5, '#010101'), step('t1', 5, 'Phủ', 0.5, '#050505')] },
      { layoutId: 'L2', weight: 0.5, stages: [step('t2', 1, 'Phủ', 1, '#020202')] },
    ])
    expect(rows.map((s) => [s.id, s.name, s.color])).toEqual([['p1', 'Lót', '#010101'], ['t1', 'Phủ', '#020202']])
  })

  it('returns one list as it is, whatever its weight, gaps in seq included', () => {
    const list = [step('s3', 3, 'Phủ', 0.3), step('s1', 1, 'Lót', 0.7)]
    expect(groupStages([{ layoutId: 'L1', weight: 0.2, stages: list }])).toEqual([list[1], list[0]])
  })

  it('reproduces the shared list exactly when every drawing has the same one', () => {
    const list = (prefix: string) => [step(`${prefix}1`, 1, 'Lót', 0.33333), step(`${prefix}3`, 3, 'Phủ', 0.66667)]
    const rows = groupStages([
      { layoutId: 'L1', weight: 0.1, stages: list('x') },
      { layoutId: 'L2', weight: 0.2, stages: list('y') },
      { layoutId: 'L3', weight: 0.7, stages: list('z') },
    ])
    // No Σ w·ω noise in the weight, no renumbering.
    expect(rows).toEqual(list('x'))
  })

  it('matches names trimmed, case kept', () => {
    const rows = groupStages([
      { layoutId: 'L1', weight: 0.5, stages: [step('a', 1, 'Lót ', 1)] },
      { layoutId: 'L2', weight: 0.5, stages: [step('b', 1, ' Lót', 0.5), step('c', 2, 'lót', 0.5)] },
    ])
    expect(rows.map((s) => s.id)).toEqual(['a', 'c'])
  })

  it('matches a name saved before 0065 with its NFC form, which the save stores', () => {
    const rows = groupStages([
      { layoutId: 'L1', weight: 0.5, stages: [step('a', 1, 'Lót'.normalize('NFD'), 1)] },
      { layoutId: 'L2', weight: 0.5, stages: [step('b', 1, 'Lót'.normalize('NFC'), 1)] },
    ])
    expect(rows.map((s) => s.id)).toEqual(['a'])
  })

  it('keeps two steps of one name in one drawing apart, the nth pairing with the nth', () => {
    const rows = groupStages([
      { layoutId: 'L1', weight: 0.5, stages: [step('a', 1, 'Phủ', 0.3), step('b', 2, 'Phủ', 0.7)] },
      { layoutId: 'L2', weight: 0.5, stages: [step('c', 1, 'Phủ', 1)] },
    ])
    expect(rows.map((s) => s.id)).toEqual(['a', 'b'])
    expect(rows[0].weight).toBeCloseTo(0.65, 12)
    expect(rows[1].weight).toBeCloseTo(0.35, 12)
  })

  it('leaves out a drawing with no steps, and is empty for no lists', () => {
    expect(groupStages([
      { layoutId: 'L1', weight: 0.4, stages: [] },
      { layoutId: 'L2', weight: 0.6, stages: [step('a', 1, 'A', 1)] },
    ])).toEqual([step('a', 1, 'A', 0.6)])
    expect(groupStages([])).toEqual([])
  })
})

describe('stageIdsNamed', () => {
  it('finds the step in every drawing that has it, by trimmed name', () => {
    expect(stageIdsNamed(ENTRY, ' A ')).toEqual(['a1', 'a2'])
    expect(stageIdsNamed(ENTRY, 'C')).toEqual(['c2'])
    expect(stageIdsNamed(ENTRY, 'X')).toEqual([])
  })

  it('reads the one list of a deck without lists per drawing', () => {
    expect(stageIdsNamed({ stages: L1, layoutStages: undefined }, 'B')).toEqual(['b1'])
  })
})

describe('draftFromLayout', () => {
  const minted = () => {
    let n = 0
    return () => `new${++n}`
  }

  it('takes the source\'s steps, keeping the row of a step the drawing already has', () => {
    // A keeps a1 (and its progress) with drawing 2's weight and colour; C is new; B is gone.
    expect(draftFromLayout(L1, L2, minted())).toEqual([
      step('a1', 1, 'A', 0.5, '#a2a2a2', 'L1'), step('new1', 2, 'C', 0.5, '#cccccc', 'L1'),
    ])
  })

  it('never reuses an id of the source, nor one id twice', () => {
    const source = [step('x', 1, 'A', 0.5), step('y', 2, 'A', 0.5)]
    expect(draftFromLayout(L1, source, minted()).map((s) => s.id)).toEqual(['a1', 'new1'])
    expect(draftFromLayout([], source, minted()).map((s) => s.id)).toEqual(['new1', 'new2'])
  })

  it('changes neither list', () => {
    const before = JSON.stringify([L1, L2])
    draftFromLayout(L1, L2, minted())
    expect(JSON.stringify([L1, L2])).toBe(before)
  })
})

describe('effectiveLayoutWeights', () => {
  const layout = (id: string, seq: number, totalQty: number): DeckLayout => ({
    id, deckId: 'd1', seq, name: id, imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
    totalQty, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  })
  const layouts = [layout('L1', 1, 100), layout('L2', 2, 300)]

  it('is the work\'s own weights when they cover every drawing', () => {
    const given = new Map([['L1', 0.6], ['L2', 0.4]])
    expect(effectiveLayoutWeights(layouts, [], given)).toBe(given)
  })

  it('is the default quantity shares otherwise', () => {
    expect([...effectiveLayoutWeights(layouts, [])]).toEqual([['L1', 0.25], ['L2', 0.75]])
    expect([...effectiveLayoutWeights(layouts, [], new Map([['L1', 1]]))]).toEqual([['L1', 0.25], ['L2', 0.75]])
  })
})

describe('everyStep', () => {
  it('is every drawing\'s own rows, never the grouped ones', () => {
    expect(everyStep(ENTRY).map((s) => s.id)).toEqual(['a1', 'b1', 'a2', 'c2'])
    expect(everyStep({ stages: L1, layoutStages: undefined })).toBe(L1)
  })
})

describe('stepOnLayout', () => {
  it('finds a grouped row\'s step on each drawing by name, at that drawing\'s own seq', () => {
    const [a, , c] = ENTRY.stages
    expect(stepOnLayout(ENTRY, a.id, 'L1')?.id).toBe('a1')
    expect(stepOnLayout(ENTRY, a.id, 'L2')?.id).toBe('a2')
    // The grouped C is seq 3; on drawing 2 it is seq 2.
    expect(c.seq).toBe(3)
    expect(stepOnLayout(ENTRY, c.id, 'L2')).toMatchObject({ id: 'c2', seq: 2 })
  })

  it('follows a step picked on one drawing to another, and to the grouped rows', () => {
    expect(stepOnLayout(ENTRY, 'a2', 'L1')?.id).toBe('a1')
    expect(stepOnLayout(ENTRY, 'a2', null)?.id).toBe('a1')
  })

  it('is null where the drawing lacks the step, and for an unknown id', () => {
    expect(stepOnLayout(ENTRY, 'b1', 'L2')).toBeNull()
    expect(stepOnLayout(ENTRY, 'gone', 'L1')).toBeNull()
    expect(stepOnLayout({ stages: L1, layoutStages: undefined }, 'gone', 'L1')).toBeNull()
  })

  it('matches names trimmed and in NFC, whichever side was saved before 0065', () => {
    const old = [step('x1', 1, 'Lớp 1 '.normalize('NFD'), 1)]
    const now = [step('x2', 1, 'Lớp 1', 1)]
    const entry = { stages: old, layoutStages: new Map([['L1', old], ['L2', now]]) }
    expect(stepOnLayout(entry, 'x1', 'L2')?.id).toBe('x2')
    expect(stepOnLayout(entry, 'x2', 'L1')?.id).toBe('x1')
  })
})
