import { describe, expect, it, vi } from 'vitest'
import { computeWorkProgress } from '../domain/progress'
import { assembleProjectModel, layoutRowsOf, mapCellGeometry, weightRowsOf, withCells } from './workModel'
import { CELL_SELECT } from './progressApi'

vi.mock('./supabase', () => ({ supabase: {} }))

/** PostgREST-shaped rows: numerics as strings, snake_case. */
const WORKS = [
  { id: 'wB', project_id: 'p1', seq: 2, name: 'Tháo giáo', kind: 'bays', weight: '0.35', counts: true, manual_progress: '0' },
  { id: 'wA', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '0.35', counts: true, manual_progress: '0' },
  { id: 'wM', project_id: 'p1', seq: 3, name: 'Marking', kind: 'manual', weight: '0', counts: false, manual_progress: '0.12' },
]
const WORK_DECKS = [
  { work_id: 'wA', deck_id: 'd2', weight: '0.4' },
  { work_id: 'wA', deck_id: 'd1', weight: '0.6' },
  { work_id: 'wB', deck_id: 'd1', weight: '1' },
  { work_id: 'wB', deck_id: 'gone', weight: '0' },
]
const DECKS = [
  {
    id: 'd2', seq: 2, code: 'MD', name: 'Main Deck', total_area_m2: '200', image_path: null, image_w: null, image_h: null, area_source: 'guides',
    cells: [{ id: 'c9', code: 'R1C1', x: '0', y: '0', w: '1', h: '1', area_m2: '200' }],
    deck_stages: [{ id: 'a2', work_id: 'wA', deck_id: 'd2', seq: 1, name: 'Coat 1', color: '#111111', weight: '1' }],
  },
  {
    id: 'd1', seq: 1, code: 'CD', name: 'Cellar Deck', total_area_m2: '100', image_path: 'p1/d1.png', image_w: 2000, image_h: 1600, area_source: 'prorated',
    kpi_plan_color: '#8698aa', kpi_actual_color: '#0a8175',
    cells: [
      { id: 'c1', code: 'R1C1', x: '0', y: '0', w: '0.5', h: '1', area_m2: '50' },
      { id: 'c2', code: 'R1C2', x: '0.5', y: '0', w: '0.5', h: '1', area_m2: '50' },
    ],
    deck_stages: [
      { id: 'a1b', work_id: 'wA', deck_id: 'd1', seq: 2, name: 'Coat 2', color: '#222222', weight: '0.5' },
      { id: 'a1a', work_id: 'wA', deck_id: 'd1', seq: 1, name: 'Coat 1', color: '#111111', weight: '0.5' },
      { id: 'b1', work_id: 'wB', deck_id: 'd1', seq: 1, name: 'Tháo giáo lửng', color: '#333333', weight: '1' },
    ],
  },
]
const STATES = [
  { cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: 'a1b', note: 'ẩm', updated_at: '2026-09-01T00:00:00Z', updated_by: 'u1' },
  { cell_id: 'c1', work_id: 'wB', deck_id: 'd1', stage_id: null, note: '', updated_at: '2026-09-01T00:00:00Z', updated_by: null },
  { cell_id: 'c9', work_id: 'wA', deck_id: 'd2', stage_id: 'a2', note: '', updated_at: '2026-09-01T00:00:00Z', updated_by: 'u1' },
]

const model = () => assembleProjectModel({ works: WORKS, workDecks: WORK_DECKS, decks: DECKS, states: STATES })

describe('assembleProjectModel', () => {
  it('orders works by seq and decks within a work by deck seq', () => {
    const { models } = model()
    expect(models.map((m) => m.work.id)).toEqual(['wA', 'wB', 'wM'])
    expect(models[0].decks.map((d) => d.deck.code)).toEqual(['CD', 'MD'])
  })

  it('projects each bay\'s state for the work it is listed under, and nothing else', () => {
    // The same bay reads Coat 2 under Sơn and not started under Tháo giáo:
    // one position per work is the whole point of 0024.
    const { models } = model()
    const sonCD = models[0].decks[0].deck
    const ggCD = models[1].decks[0].deck
    expect(sonCD.cells.find((c) => c.id === 'c1')).toMatchObject({ stageId: 'a1b', note: 'ẩm', areaM2: 50 })
    expect(ggCD.cells.find((c) => c.id === 'c1')).toMatchObject({ stageId: null, note: '' })
    // A bay with no state row for a work is simply not started.
    expect(sonCD.cells.find((c) => c.id === 'c2')).toMatchObject({ stageId: null, note: '' })
  })

  it('gives each (work, deck) only its own coats, in seq order', () => {
    const { models } = model()
    expect(models[0].decks[0].stages.map((s) => s.id)).toEqual(['a1a', 'a1b'])
    expect(models[1].decks[0].stages.map((s) => s.id)).toEqual(['b1'])
    expect(models[0].decks[0].stages[0].weight).toBe(0.5)
  })

  it('carries the admin\'s deck weight, not the m² share', () => {
    const { models } = model()
    expect(models[0].decks.map((d) => [d.deck.code, d.weight])).toEqual([['CD', 0.6], ['MD', 0.4]])
  })

  it('coerces every numeric and boolean column on the work', () => {
    const { models } = model()
    expect(models[2].work).toEqual({
      id: 'wM', projectId: 'p1', seq: 3, name: 'Marking', kind: 'manual', weight: 0, counts: false, manualProgress: 0.12,
      quantityLabel: 'Diện tích', unit: 'm²',
    })
    expect(models[2].decks).toEqual([])
  })

  it('skips a work_decks row whose deck is not in the deck list', () => {
    // RLS can hide a deck, and a stale row can outlive one. Neither should
    // become a deck with no geometry and a weight in the sum.
    const { models } = model()
    expect(models[1].decks.map((d) => d.deck.id)).toEqual(['d1'])
  })

  it('lists every deck once with its drawing fields and bay count, in seq order', () => {
    const { decks } = model()
    expect(decks.map((d) => d.code)).toEqual(['CD', 'MD'])
    expect(decks[0]).toEqual({
      id: 'd1', seq: 1, code: 'CD', name: 'Cellar Deck', totalAreaM2: 100,
      imagePath: 'p1/d1.png', imageW: 2000, imageH: 1600, areaSource: 'prorated', cellCount: 2,
      kpiPlanColor: '#8698aa', kpiActualColor: '#0a8175',
    })
    expect(decks[1].areaSource).toBe('guides')
    // A deck row from before 0035, or one nobody styled: the system defaults (RV6-30).
    expect(decks[1].kpiPlanColor).toBeNull()
    expect(decks[1].kpiActualColor).toBeNull()
  })

  it('keeps who last moved each bay, per work, for the report', () => {
    const { audit } = model()
    expect(audit.wA.c1).toEqual({ updatedAt: '2026-09-01T00:00:00Z', updatedBy: 'u1' })
    expect(audit.wB.c1).toEqual({ updatedAt: '2026-09-01T00:00:00Z', updatedBy: null })
  })

  it('assembles nothing from nothing', () => {
    expect(assembleProjectModel({ works: [], workDecks: [], decks: [], states: [] })).toEqual({
      models: [], decks: [], audit: {},
    })
  })
})

describe('assembleProjectModel with layouts (5.0.0, contract §4.6)', () => {
  const LDECK = {
    id: 'd1', seq: 1, code: 'MD', name: 'Main Deck', total_area_m2: '2000.00',
    cells: [
      { id: 'c1', deck_id: 'd1', layout_id: 'L1', code: 'A1', area_m2: '500', qty_manual: false },
      { id: 'c2', deck_id: 'd1', layout_id: 'L1', code: 'A2', area_m2: '500', qty_manual: true },
      { id: 'c3', deck_id: 'd1', layout_id: 'L2', code: 'A1', area_m2: '800', qty_manual: true },
      { id: 'c4', deck_id: 'd1', layout_id: 'L2', code: 'A2', area_m2: '150.5', qty_manual: true },
    ],
    deck_stages: [{ id: 's1', work_id: 'wA', deck_id: 'd1', seq: 1, name: 'Sơn', color: '#111111', weight: '1' }],
  }
  const LAYOUTS = [
    { id: 'L2', deck_id: 'd1', seq: 2, name: 'Mặt dưới', image_path: 'p1/d1/L2.png', image_w: 800, image_h: 600,
      drawing_name: 'B.pdf', drawing_page: 2, total_qty: '0', qty_mode: 'manual', gs_edit: true, gs_ceiling_qty: '2000' },
    { id: 'L1', deck_id: 'd1', seq: 1, name: 'Mặt trên', image_path: null, image_w: null, image_h: null,
      drawing_name: null, drawing_page: null, total_qty: '1000.000', qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null },
  ]
  const WEIGHTS = [
    { work_id: 'wA', deck_id: 'd1', layout_id: 'L1', weight: '0.6000000000' },
    { work_id: 'wA', deck_id: 'd1', layout_id: 'L2', weight: '0.4000000000' },
  ]
  const input = {
    works: [WORKS[1]],
    workDecks: [{ work_id: 'wA', deck_id: 'd1', weight: '1' }],
    decks: [LDECK],
    states: [
      { cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: 's1' },
      { cell_id: 'c3', work_id: 'wA', deck_id: 'd1', stage_id: 's1' },
    ],
    layouts: LAYOUTS,
    layoutWeights: WEIGHTS,
  }

  it('hangs the layouts on the deck in seq order, numbers coerced', () => {
    const { models, decks } = assembleProjectModel(input)
    const deck = models[0].decks[0].deck
    expect(deck.layouts?.map((l) => l.id)).toEqual(['L1', 'L2'])
    expect(deck.layouts?.[1]).toEqual({
      id: 'L2', deckId: 'd1', seq: 2, name: 'Mặt dưới', imagePath: 'p1/d1/L2.png', imageW: 800, imageH: 600,
      drawingName: 'B.pdf', drawingPage: 2, totalQty: 0, qtyMode: 'manual', gsEdit: true, gsCeilingQty: 2000, gsAreaSplit: false,
    })
    expect(decks[0].layouts?.map((l) => l.id)).toEqual(['L1', 'L2'])
  })

  it('sets the deck total to the ceiling of a GS layout that shares by area, however much is drawn', () => {
    const layouts = LAYOUTS.map((l) => (l.id === 'L2' ? { ...l, gs_area_split: true } : l))
    const { models } = assembleProjectModel({ ...input, layouts })
    expect(models[0].decks[0].deck.layouts?.[1].gsAreaSplit).toBe(true)
    expect(models[0].decks[0].deck.totalAreaM2).toBe(1000 + 2000)
  })

  it('sets the deck total to Σ D_L: the admin total plus the GS layout\'s Σ cells', () => {
    const { models, decks } = assembleProjectModel(input)
    expect(models[0].decks[0].deck.totalAreaM2).toBe(1950.5)
    expect(decks[0].totalAreaM2).toBe(1950.5)
  })

  it('carries each bay\'s layout and manual flag', () => {
    const cells = assembleProjectModel(input).models[0].decks[0].deck.cells
    expect(cells.map((c) => [c.id, c.layoutId, c.qtyManual])).toEqual([
      ['c1', 'L1', false], ['c2', 'L1', true], ['c3', 'L2', true], ['c4', 'L2', true],
    ])
  })

  it('gives each (work, deck) entry its own layout weights, and P_wd = Σ w × P_wdL', () => {
    const entry = assembleProjectModel(input).models[0].decks[0]
    expect([...(entry.layoutWeights ?? [])]).toEqual([['L1', 0.6], ['L2', 0.4]])
    // L1 500/1000; L2 800/950,5.
    expect(computeWorkProgress(assembleProjectModel(input).models[0]).progress)
      .toBeCloseTo(0.6 * 0.5 + 0.4 * (800 / 950.5), 12)
  })

  it('leaves the weights out where the (work, deck) has none, so the default shares apply', () => {
    const entry = assembleProjectModel({ ...input, layoutWeights: [] }).models[0].decks[0]
    expect(entry.layoutWeights).toBeUndefined()
  })

  it('stays the 4.1.0 shape when no layouts are passed', () => {
    const deck = assembleProjectModel({ ...input, layouts: undefined, layoutWeights: undefined }).models[0].decks[0].deck
    expect(deck.layouts).toBeUndefined()
    expect(deck.totalAreaM2).toBe(2000)
  })
})

describe('assembleProjectModel with steps per drawing (0065, R9B-STEP)', () => {
  const layout = (id: string, seq: number, qty: string) => ({
    id, deck_id: 'd1', seq, name: id, total_qty: qty, qty_mode: 'manual', gs_edit: false,
  })
  const step = (id: string, layoutId: string, seq: number, name: string, weight: string, workId = 'wA') => ({
    id, work_id: workId, deck_id: 'd1', layout_id: layoutId, seq, name, color: '#111111', weight,
  })
  const STEPS = [
    step('c2', 'L2', 2, 'C', '0.5'), step('a2', 'L2', 1, 'A', '0.5'),
    step('b1', 'L1', 2, 'B', '0.4'), step('a1', 'L1', 1, 'A', '0.6'),
    step('other', 'L1', 1, 'Khác', '1', 'wB'),
  ]
  const input = {
    works: [WORKS[1]],
    workDecks: [{ work_id: 'wA', deck_id: 'd1', weight: '1' }],
    decks: [{
      id: 'd1', seq: 1, code: 'MD', name: 'Main', total_area_m2: '400',
      cells: [
        { id: 'k1', deck_id: 'd1', layout_id: 'L1', code: 'A1', area_m2: '100' },
        { id: 'k2', deck_id: 'd1', layout_id: 'L2', code: 'A1', area_m2: '300' },
      ],
      deck_stages: STEPS,
    }],
    states: [
      { cell_id: 'k1', work_id: 'wA', deck_id: 'd1', stage_id: 'a1' },
      { cell_id: 'k2', work_id: 'wA', deck_id: 'd1', stage_id: 'c2' },
    ],
    layouts: [layout('L2', 2, '300'), layout('L1', 1, '100')],
  }

  it('gives each drawing its own list, in drawing order, and the deck its grouped rows', () => {
    const entry = assembleProjectModel(input).models[0].decks[0]
    expect([...entry.layoutStages!].map(([id, list]) => [id, list.map((s) => [s.id, s.layoutId])])).toEqual([
      ['L1', [['a1', 'L1'], ['b1', 'L1']]], ['L2', [['a2', 'L2'], ['c2', 'L2']]],
    ])
    // Default shares 0,25 / 0,75: A 0,25 × 0,6 + 0,75 × 0,5.
    expect(entry.stages.map((s) => [s.id, s.name])).toEqual([['a1', 'A'], ['b1', 'B'], ['c2', 'C']])
    expect(entry.stages[0].weight).toBeCloseTo(0.525, 12)
    expect(computeWorkProgress(assembleProjectModel(input).models[0]).progress).toBeCloseTo(0.25 * 0.6 + 0.75, 12)
  })

  it('groups by the work\'s own drawing weights when it has them', () => {
    const entry = assembleProjectModel({ ...input, layoutWeights: [
      { work_id: 'wA', deck_id: 'd1', layout_id: 'L1', weight: '0.9' },
      { work_id: 'wA', deck_id: 'd1', layout_id: 'L2', weight: '0.1' },
    ] }).models[0].decks[0]
    expect(entry.stages[0].weight).toBeCloseTo(0.9 * 0.6 + 0.1 * 0.5, 12)
  })

  it('keeps a drawing without steps in the map, empty', () => {
    const entry = assembleProjectModel({
      ...input, decks: [{ ...input.decks[0], deck_stages: STEPS.filter((s) => s.layout_id === 'L1') }],
    }).models[0].decks[0]
    expect(entry.layoutStages?.get('L2')).toEqual([])
  })

  it('is the drawing\'s list itself, and no map, on a deck with one drawing', () => {
    const entry = assembleProjectModel({
      ...input, layouts: [layout('L1', 1, '100')],
      decks: [{ ...input.decks[0], deck_stages: STEPS.filter((s) => s.layout_id === 'L1') }],
    }).models[0].decks[0]
    expect(entry.layoutStages).toBeUndefined()
    expect(entry.stages).toEqual([
      { id: 'a1', seq: 1, name: 'A', color: '#111111', weight: 0.6, layoutId: 'L1' },
      { id: 'b1', seq: 2, name: 'B', color: '#111111', weight: 0.4, layoutId: 'L1' },
    ])
  })
})

describe('flattening the embedded layout rows', () => {
  it('reads deck_layouts off the deck rows and work_layouts off the work_decks rows', () => {
    expect(layoutRowsOf([
      { id: 'd1', code: 'A', name: 'A', total_area_m2: '1', deck_layouts: [{ id: 'L1', deck_id: 'd1', seq: 1, name: 'x', total_qty: '1', qty_mode: 'area', gs_edit: false }] },
      { id: 'd2', code: 'B', name: 'B', total_area_m2: '1' },
    ]).map((l) => l.id)).toEqual(['L1'])
    expect(weightRowsOf([
      { work_id: 'w1', deck_id: 'd1', weight: '1', work_layouts: [{ layout_id: 'L1', weight: '1' }] },
      { work_id: 'w1', deck_id: 'd2', weight: '0' },
    ])).toEqual([{ work_id: 'w1', deck_id: 'd1', layout_id: 'L1', weight: '1' }])
  })

  it('attaches paged cell rows to their decks, replacing any embed', () => {
    const decks = withCells(
      [{ id: 'd1', code: 'A', name: 'A', total_area_m2: '1', cells: [{ id: 'old', code: 'X', area_m2: '1' }] },
        { id: 'd2', code: 'B', name: 'B', total_area_m2: '1' }],
      [{ id: 'c1', deck_id: 'd1', code: 'A1', area_m2: '1' }, { id: 'c2', deck_id: 'd1', code: 'A2', area_m2: '1' }],
    )
    expect(decks.map((d) => (d.cells ?? []).map((c) => c.id))).toEqual([['c1', 'c2'], []])
  })
})

describe('mapCellGeometry with a shape (R9B-SHAPE)', () => {
  const row = { id: 'c1', code: 'X1', x: '0.1', y: '0.1', w: '0.4', h: '0.4', area_m2: '1' }

  it('carries the corners of a bay drawn free; the shared read asks for them', () => {
    const poly = [[0.1, 0.1], [0.5, 0.1], [0.1, 0.5]]
    expect(mapCellGeometry({ ...row, poly }).poly).toEqual(poly)
    expect(mapCellGeometry({ ...row, poly: null }).poly).toBeNull()
    expect(mapCellGeometry(row)).not.toHaveProperty('poly')
    expect(CELL_SELECT.split(', ')).toContain('poly')
  })
})
