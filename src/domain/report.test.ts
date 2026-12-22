import { describe, expect, it } from 'vitest'
import {
  buildEffortSheetRows, buildEventRows, buildLayoutBlocks, buildOverview, buildPlanRows, planImagePairs,
  reportStageColumns, type DeckReportInput,
} from './report'
import type { DeckEvent } from '../lib/progressApi'
import { NOT_STARTED_STAGE } from './effort'
import { groupStages } from './layoutStages'
import { EMPTY_EFFORT, type Cell, type DeckLayout, type Work, type WorkModel } from './types'

const STAGES = [
  { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.25 },
  { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.15 },
  { id: 's3', seq: 3, name: 'Tháo giáo', color: '#722ed1', weight: 0.6 },
]
const TG_STAGES = [{ id: 't1', seq: 1, name: 'Tháo giáo lửng', color: '#8B5CF6', weight: 1 }]

const bay = (id: string, code: string, areaM2: number, stageId: string | null): Cell => ({
  id, code, x: 0, y: 0, w: 0, h: 0, areaM2, stageId, note: '',
})
const CD_META = { id: 'd1', code: 'CD', name: 'Cellar Deck', totalAreaM2: 1000 }
const MD_META = { id: 'd2', code: 'MD', name: 'Main Deck', totalAreaM2: 1000 }
const work = (
  id: string, seq: number, name: string, kind: Work['kind'], weight: number, over: Partial<Work> = {},
): Work => ({ id, projectId: 'p1', seq, name, kind, weight, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²', ...over })

/**
 * Sơn (W .5): CD has 500 m² at Tháo giáo and 500 at Coat 2 of 1000 -> 70%;
 * MD has 250 at Blast of 1000 -> 6,25%. D .5 each -> P_w = 38,125%.
 */
const SON: WorkModel = {
  work: work('w1', 1, 'Sơn', 'bays', 0.5),
  decks: [
    { deck: { ...CD_META, cells: [bay('c1', 'R1C1', 500, 's3'), bay('c2', 'R1C2', 500, 's2')] }, stages: STAGES, layoutStages: undefined, weight: 0.5 },
    { deck: { ...MD_META, cells: [bay('c9', 'R1C1', 250, 's1')] }, stages: STAGES, layoutStages: undefined, weight: 0.5 },
  ],
}
/** Tháo giáo (W .3): CD only, 500 of 1000 at its one coat -> 50%. */
const TG: WorkModel = {
  work: work('w2', 2, 'Tháo giáo', 'bays', 0.3),
  decks: [
    { deck: { ...CD_META, cells: [bay('c1', 'R1C1', 500, 't1'), bay('c2', 'R1C2', 500, null)] }, stages: TG_STAGES, layoutStages: undefined, weight: 1 },
  ],
}
/** Chứng từ (W .2): a manual figure, 50%. */
const PAPER: WorkModel = {
  work: work('w3', 3, 'Chứng từ', 'manual', 0.2, { manualProgress: 0.5 }),
  decks: [],
}
/** P = .5·.38125 + .3·.5 + .2·.5 = 44,0625%. */
const MODELS = [SON, TG, PAPER]

const CD: DeckReportInput = {
  deck: { ...CD_META, cells: [bay('c1', 'R1C1', 500, null), bay('c2', 'R1C2', 500, null)] },
  zones: [],
  events: [],
}
const MD: DeckReportInput = {
  deck: { ...MD_META, cells: [bay('c9', 'R1C1', 250, null)] },
  zones: [],
  events: [],
}

describe('reportStageColumns', () => {
  it('lists the stages once, in sequence', () => {
    expect(reportStageColumns(SON.decks)).toEqual(['Blast + Coat 1', 'Coat 2', 'Tháo giáo'])
  })

  it('unions stages across decks that do not share one spec', () => {
    // A coat list belongs to a (work, deck), so two decks of one work can
    // carry different coat systems. The block keeps ONE row per deck -- that is
    // the habit the client already reads -- so the columns are the union, by
    // name. Keying on id would give near-duplicate columns for the same coat.
    const helideck = {
      ...SON.decks[1],
      stages: [
        { id: 'h1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.5 },
        { id: 'h2', seq: 2, name: 'Sơn chống trượt', color: '#eb2f96', weight: 0.5 },
      ],
    }
    expect(reportStageColumns([SON.decks[0], helideck])).toEqual([
      'Blast + Coat 1', 'Coat 2', 'Sơn chống trượt', 'Tháo giáo',
    ])
  })

  it('orders a stage by the earliest seq any deck gives it', () => {
    // Two decks can number the same coat differently. Sorting by name would put
    // "Tháo giáo" before "Blast", which is the reverse of the work.
    const odd = {
      ...SON.decks[1],
      stages: [{ id: 'x', seq: 1, name: 'Tháo giáo', color: '#722ed1', weight: 1 }],
    }
    expect(reportStageColumns([SON.decks[0], odd])[0]).toBe('Blast + Coat 1')
  })

  it('returns nothing for a work with no decks', () => {
    expect(reportStageColumns([])).toEqual([])
  })
})

describe('buildOverview', () => {
  it('makes one block per bays work, in seq order, and none for a manual work', () => {
    const { blocks } = buildOverview(MODELS)
    expect(blocks.map((b) => b.work.name)).toEqual(['Sơn', 'Tháo giáo'])
  })

  it('gives each participating deck its D, area, per-stage figures and P_wd', () => {
    const [son, tg] = buildOverview(MODELS).blocks
    const [cd, md] = son.rows

    expect(cd.name).toBe('Cellar Deck')
    expect(cd.code).toBe('CD')
    expect(cd.share).toBeCloseTo(0.5, 12)
    expect(cd.totalAreaM2).toBe(1000)
    // 500 at Tháo giáo has had all three; 500 at Coat 2 has had the first two.
    expect(cd.stageAreaM2).toEqual({ 'Blast + Coat 1': 1000, 'Coat 2': 1000, 'Tháo giáo': 500 })
    expect(cd.stageRatio['Tháo giáo']).toBeCloseTo(0.5, 12)
    // .25 + .15 + .6*.5 = .70
    expect(cd.progress).toBeCloseTo(0.7, 12)
    expect(cd.remain).toBeCloseTo(0.3, 12)
    expect(md.progress).toBeCloseTo(0.0625, 12)
    // Only the decks in the work: Tháo giáo has no Main Deck row.
    expect(tg.rows.map((r) => r.code)).toEqual(['CD'])
    expect(tg.rows[0].progress).toBeCloseTo(0.5, 12)
  })

  it('carries each block\'s own stage columns and weights', () => {
    const [son, tg] = buildOverview(MODELS).blocks
    expect(son.stageNames).toEqual(['Blast + Coat 1', 'Coat 2', 'Tháo giáo'])
    expect(son.weights['Tháo giáo']).toBe(0.6)
    expect(tg.stageNames).toEqual(['Tháo giáo lửng'])
    expect(tg.weights['Tháo giáo lửng']).toBe(1)
  })

  it('leaves a stage a deck does not declare blank, not zero', () => {
    // Blank and zero mean different things to somebody pricing the work: zero
    // says "declared and none done", blank says "not in this deck's spec".
    const helideck = {
      deck: { ...MD_META, cells: [bay('c9', 'R1C1', 250, 'h1')] },
      stages: [{ id: 'h1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 1 }],
      layoutStages: undefined,
      weight: 0.5,
    }
    const [block] = buildOverview([{ ...SON, decks: [SON.decks[0], helideck] }]).blocks
    const hd = block.rows[1]

    expect(hd.stageAreaM2['Blast + Coat 1']).toBe(250)
    expect('Coat 2' in hd.stageAreaM2).toBe(false)
    expect('Tháo giáo' in hd.stageAreaM2).toBe(false)
  })

  it('closes each block with the work subtotal P_w, weighted by D', () => {
    const [son, tg] = buildOverview(MODELS).blocks

    expect(son.subtotal.isTotal).toBe(true)
    expect(son.subtotal.share).toBeCloseTo(1, 12)         // Σ D
    expect(son.subtotal.totalAreaM2).toBe(2000)
    // .5·70% + .5·6,25%
    expect(son.subtotal.progress).toBeCloseTo(0.38125, 12)
    expect(son.subtotal.remain).toBeCloseTo(0.61875, 12)
    // The subtotal's stage areas are plain sums across the block's decks.
    expect(son.subtotal.stageAreaM2['Blast + Coat 1']).toBe(1250)
    expect(tg.subtotal.progress).toBeCloseTo(0.5, 12)
  })

  it('lists the manual works with their figure, then the project total P', () => {
    const { manual, total } = buildOverview(MODELS)
    expect(manual.map((m) => [m.work.name, m.progress])).toEqual([['Chứng từ', 0.5]])
    expect(total.progress).toBeCloseTo(0.440625, 12)
    expect(total.remain).toBeCloseTo(0.559375, 12)
  })

  it('keeps a work that does not count on the sheet, and out of P', () => {
    const { blocks, total } = buildOverview([SON, { ...TG, work: { ...TG.work, counts: false } }, PAPER])
    expect(blocks[1].work.counts).toBe(false)
    expect(blocks[1].subtotal.progress).toBeCloseTo(0.5, 12)
    // .5·.38125 + .2·.5, Tháo giáo left out.
    expect(total.progress).toBeCloseTo(0.290625, 12)
  })

  it('returns no blocks and a zero total for a project with no works, rather than throwing', () => {
    const { blocks, manual, total } = buildOverview([])
    expect(blocks).toEqual([])
    expect(manual).toEqual([])
    expect(total.progress).toBe(0)
  })
})

describe('buildPlanRows', () => {
  const planned: DeckReportInput = {
    ...CD,
    zones: [
      {
        id: 'z1', name: 'Khu A', stageId: 's3', color: null,
        startDate: '2026-09-01', finishDate: '2026-09-07',
        cellIds: ['c1'],
      },
    ],
  }

  it('gives each zone its deck, work, stage, area, dates and day count', () => {
    const [row] = buildPlanRows([planned], MODELS)

    expect(row).toMatchObject({
      deckName: 'Cellar Deck',
      zoneName: 'Khu A',
      workName: 'Sơn',
      stageName: 'Tháo giáo',
      areaM2: 500,
      startDate: '2026-09-01',
      finishDate: '2026-09-07',
    })
    // Inclusive of both ends: 1 Sep to 7 Sep is seven days, not six. The
    // customer's own sheet counts its zone rows by plain difference, and its
    // author confirmed those rows are wrong -- see buildPlanRows.
    expect(row.days).toBe(7)
  })

  it('finds the work through the coat the zone plans', () => {
    // A zone is planned against a coat, and a coat belongs to a (work, deck).
    const rows = buildPlanRows([{ ...planned, zones: [{ ...planned.zones[0], stageId: 't1' }] }], MODELS)
    expect(rows[0]).toMatchObject({ workName: 'Tháo giáo', stageName: 'Tháo giáo lửng' })
  })

  it('leaves the day count blank when either end is unknown', () => {
    const rows = buildPlanRows([{
      ...planned,
      zones: [{ ...planned.zones[0], finishDate: null }],
    }], MODELS)
    expect(rows[0].days).toBeNull()
  })

  it('counts a one-day zone as one day', () => {
    const rows = buildPlanRows([{
      ...planned,
      zones: [{ ...planned.zones[0], finishDate: '2026-09-01' }],
    }], MODELS)
    expect(rows[0].days).toBe(1)
  })

  it('sums only the cells the zone actually covers', () => {
    // cellIds are ids, and a zone naming a cell that is not on this deck -- a
    // stale list held across a deck change -- must contribute nothing rather
    // than throw.
    const rows = buildPlanRows([{
      ...planned,
      zones: [{ ...planned.zones[0], cellIds: ['c1', 'c2', 'not-here'] }],
    }], MODELS)
    expect(rows[0].areaM2).toBe(1000)
  })

  it('names a stage no work declares rather than crashing', () => {
    // zones.stage_id is ON DELETE CASCADE, so this should not arise -- but a
    // report that throws takes the whole export with it.
    const rows = buildPlanRows([{
      ...planned,
      zones: [{ ...planned.zones[0], stageId: 'gone' }],
    }], MODELS)
    expect(rows[0].stageName).toBe('—')
    expect(rows[0].workName).toBe('—')
  })

  it('walks every deck, in the order given', () => {
    const rows = buildPlanRows([
      { ...MD, zones: [{ ...planned.zones[0], id: 'z9', name: 'Khu B', stageId: 's1' }] },
      planned,
    ], MODELS)
    expect(rows.map((r) => r.zoneName)).toEqual(['Khu B', 'Khu A'])
  })

  it('returns nothing when no deck has a plan', () => {
    expect(buildPlanRows([CD, MD], MODELS)).toEqual([])
  })
})

describe('buildEventRows', () => {
  const ev = (over: Partial<DeckEvent> = {}): DeckEvent => ({
    id: 1,
    cellCode: 'R1C1',
    cellAreaM2: 500,
    workName: 'Sơn',
    toStageName: 'Blast + Coat 1',
    at: '2026-08-20T10:00:00+00:00',
    byId: 'u1',
    note: '',
    reportNote: null,
    reportHidden: false,
    deckName: 'Cellar Deck',
    effort: EMPTY_EFFORT,
    effortEditedAt: null,
    effortEditedByName: null,
    ...over,
  })
  const withEvents = (events: DeckEvent[]): DeckReportInput => ({
    ...CD, events, userNames: { u1: 'Nguyễn Văn A' },
  })

  it('lists one row per stage change, and none for a bay never touched', () => {
    // Linh, on the report: "GS cập nhật ô nào thì report có thêm 1 hàng. Không
    // thì thôi." R1C2 has been through nothing, so it is not here.
    const rows = buildEventRows(withEvents([
      ev({ id: 1, toStageName: 'Blast + Coat 1', at: '2026-08-20T10:00:00+00:00' }),
      ev({ id: 2, toStageName: 'Coat 2', at: '2026-08-21T10:00:00+00:00' }),
    ]))
    const blank = {
      leadName: '', painterName: '', workHours: null, wasteHours: null, wasteReason: '', wasteOrder: '',
    }
    expect(rows).toEqual([
      { code: 'R1C1', areaM2: 500, workName: 'Sơn', stageName: 'Blast + Coat 1', at: '2026-08-20T10:00:00+00:00', byName: 'Nguyễn Văn A', note: '', ...blank },
      { code: 'R1C1', areaM2: 500, workName: 'Sơn', stageName: 'Coat 2', at: '2026-08-21T10:00:00+00:00', byName: 'Nguyễn Văn A', note: '', ...blank },
    ])
  })

  it('carries the effort recorded with the change (Feedback Rv2, item 11)', () => {
    const [row] = buildEventRows(withEvents([ev({
      effort: { leadName: 'Tổ 1', painterName: 'Nam', workHours: 3.5, wasteHours: 0.5, wasteReason: 'Chờ vật tư', wasteOrder: 'LSX-1' },
    })]))
    expect(row).toMatchObject({
      leadName: 'Tổ 1', painterName: 'Nam', workHours: 3.5, wasteHours: 0.5,
      wasteReason: 'Chờ vật tư', wasteOrder: 'LSX-1',
    })
  })

  it('names the work each change belongs to, since one bay moves in several', () => {
    const rows = buildEventRows(withEvents([
      ev({ id: 1, workName: 'Tháo giáo', toStageName: 'Tháo giáo lửng' }),
      ev({ id: 2, at: '2026-08-21T10:00:00+00:00', workName: null }),
    ]))
    expect(rows.map((r) => r.workName)).toEqual(['Tháo giáo', ''])
  })

  it('orders by bay code, then by time, so a bay reads top to bottom', () => {
    const rows = buildEventRows(withEvents([
      ev({ id: 1, cellCode: 'R2C1', at: '2026-08-20T10:00:00+00:00' }),
      ev({ id: 3, cellCode: 'R1C1', at: '2026-08-22T10:00:00+00:00', toStageName: 'Coat 2' }),
      ev({ id: 2, cellCode: 'R1C1', at: '2026-08-21T10:00:00+00:00' }),
    ]))
    expect(rows.map((r) => [r.code, r.stageName])).toEqual([
      ['R1C1', 'Blast + Coat 1'],
      ['R1C1', 'Coat 2'],
      ['R2C1', 'Blast + Coat 1'],
    ])
  })

  it('names a move back to not started', () => {
    const [row] = buildEventRows(withEvents([ev({ toStageName: null })]))
    expect(row.stageName).toBe('Chưa bắt đầu')
  })

  it('prints the note as written, the report version when there is one, and nothing when hidden', () => {
    // 0023: the admin's report copy and hide flag land here and nowhere else.
    const rows = buildEventRows(withEvents([
      ev({ id: 1, note: 'Bề mặt còn ẩm' }),
      ev({ id: 2, at: '2026-08-21T10:00:00+00:00', note: 'Bề mặt còn ẩm', reportNote: 'Bề mặt ẩm, đã sơn lại ngày sau' }),
      ev({ id: 3, at: '2026-08-22T10:00:00+00:00', note: 'Nói xấu sếp', reportHidden: true }),
    ]))
    expect(rows.map((r) => r.note)).toEqual(['Bề mặt còn ẩm', 'Bề mặt ẩm, đã sơn lại ngày sau', ''])
  })

  it('names the author through the map, falls back to the id, and leaves nobody as null', () => {
    // The id is still traceable through cell_events; a blank would read as
    // "nobody did this", which is a different and wrong claim.
    const rows = buildEventRows(withEvents([
      ev({ id: 1, byId: 'u1' }),
      ev({ id: 2, at: '2026-08-21T10:00:00+00:00', byId: 'u9' }),
      ev({ id: 3, at: '2026-08-22T10:00:00+00:00', byId: null }),
    ]))
    expect(rows.map((r) => r.byName)).toEqual(['Nguyễn Văn A', 'u9', null])
  })

  it('works with no name map at all', () => {
    const [row] = buildEventRows({ ...CD, events: [ev()] })
    expect(row.byName).toBe('u1')
  })
})

describe('planImagePairs', () => {
  const zone = (id: string, stageId: string, cellIds: string[], color: string | null = null) => ({
    id, name: `Zone ${id}`, stageId, color, startDate: '2026-09-01', finishDate: '2026-09-07', cellIds,
  })

  it('gives one picture per (deck, work) that has a plan, coloured off that work\'s coats', () => {
    // CD has a zone on Sơn's Tháo giáo and one on Tháo giáo's own coat: two
    // pictures. MD has no plan: none.
    const planned: DeckReportInput = { ...CD, zones: [zone('z1', 's3', ['c1']), zone('z2', 't1', ['c2'])] }
    const pairs = planImagePairs([planned, MD], MODELS)

    expect(pairs.map((p) => [p.deckName, p.workName, p.lastStage.name])).toEqual([
      ['Cellar Deck', 'Sơn', 'Tháo giáo'],
      ['Cellar Deck', 'Tháo giáo', 'Tháo giáo lửng'],
    ])
    // Each picture carries only its own work's zones and that work's states.
    expect(pairs[0].zones.map((z) => z.id)).toEqual(['z1'])
    expect(pairs[0].cells.find((c) => c.code === 'R1C1')?.stageId).toBe('s3')
    expect(pairs[1].zones.map((z) => z.id)).toEqual(['z2'])
    expect(pairs[1].cells.find((c) => c.code === 'R1C1')?.stageId).toBe('t1')
    // Palette colour off the coats: magenta is free on both works.
    expect(pairs[0].zoneColors.z1).toBe('#eb2f96')
  })

  it('keeps a chosen zone colour', () => {
    const planned: DeckReportInput = { ...CD, zones: [zone('z1', 's3', ['c1'], '#13c2c2')] }
    expect(planImagePairs([planned], MODELS)[0].zoneColors.z1).toBe('#13c2c2')
  })

  it('gives a deck with no plan no picture, and ignores manual works', () => {
    expect(planImagePairs([CD, MD], MODELS)).toEqual([])
  })
})

describe('buildEffortSheetRows', () => {
  const ev = (over: Partial<DeckEvent> = {}): DeckEvent => ({
    id: 1, cellCode: 'R1C1', cellAreaM2: 100, workName: 'Sơn', toStageName: 'Blast + Coat 1',
    at: '2026-08-20T10:00:00+00:00', byId: 'u1', note: '', reportNote: null, reportHidden: false,
    deckName: 'Cellar Deck', effort: EMPTY_EFFORT, effortEditedAt: null, effortEditedByName: null,
    ...over,
  })

  it('makes one row per (deck, work, stage) that has an event, decks in input order, stages by seq', () => {
    const cd = { ...CD, events: [
      ev({ id: 1, toStageName: 'Coat 2', effort: { ...EMPTY_EFFORT, workHours: 110 } }),
      ev({ id: 2, toStageName: 'Blast + Coat 1', effort: { ...EMPTY_EFFORT, workHours: 120, wasteHours: 3, wasteReason: 'Mưa' } }),
      ev({ id: 3, workName: 'Tháo giáo', toStageName: 'Tháo giáo lửng' }),
    ] }
    const md = { ...MD, events: [
      ev({ id: 4, deckName: 'Main Deck', toStageName: 'Coat 2', effort: { ...EMPTY_EFFORT, workHours: 50 } }),
    ] }
    const rows = buildEffortSheetRows([cd, md], MODELS)
    expect(rows.map((r) => [r.deckName, r.workName, r.stageName])).toEqual([
      ['Cellar Deck', 'Sơn', 'Blast + Coat 1'],
      ['Cellar Deck', 'Sơn', 'Coat 2'],
      ['Cellar Deck', 'Tháo giáo', 'Tháo giáo lửng'],
      ['Main Deck', 'Sơn', 'Coat 2'],
    ])
    expect(rows[0]).toMatchObject({
      deckName: 'Cellar Deck', workName: 'Sơn', stageName: 'Blast + Coat 1',
      days: 1, totalHours: 120, totalAreaM2: 100, avgMhrPerM2: 1.2, avgHoursPerDay: 120, wasteHours: 3,
    })
    // A stage with updates but no hours stays on the sheet with blank ratios,
    // and nothing can be forecast from it either.
    expect(rows[2]).toMatchObject({
      days: 0, totalHours: 0, avgMhrPerM2: null, avgHoursPerDay: null,
      mhrNeeded: null, daysNeeded: null,
    })
  })

  it('averages the daily ratios, as Linh\'s workbook does, not total over total', () => {
    const cd = { ...CD, events: [
      ev({ id: 1, at: '2026-08-31T03:00:00Z', cellAreaM2: 220, effort: { ...EMPTY_EFFORT, workHours: 277 } }),
      ev({ id: 2, at: '2026-09-01T03:00:00Z', cellAreaM2: 225, effort: { ...EMPTY_EFFORT, workHours: 287 } }),
      ev({ id: 3, at: '2026-09-02T03:00:00Z', cellAreaM2: 250, effort: { ...EMPTY_EFFORT, workHours: 291 } }),
      ev({ id: 4, at: '2026-09-03T03:00:00Z', cellAreaM2: 255, effort: { ...EMPTY_EFFORT, workHours: 293 } }),
      ev({ id: 5, at: '2026-09-04T03:00:00Z', cellAreaM2: 255, effort: { ...EMPTY_EFFORT, workHours: 296 } }),
    ] }
    const [row] = buildEffortSheetRows([cd], MODELS)
    expect(row.days).toBe(5)
    expect(row.avgMhrPerM2).toBeCloseTo(1.2016900772430186, 12)
    expect(row.avgHoursPerDay).toBeCloseTo(288.8, 12)
  })

  it('returns nothing for decks with no events', () => {
    expect(buildEffortSheetRows([CD, MD], MODELS)).toEqual([])
  })

  it('leaves the "Chưa bắt đầu" placeholder off the sheet (Feedback Rv5, Q10)', () => {
    // A move back to nothing is not a công đoạn, and Linh identified the hours
    // recorded against it as a mis-entry. The workbook must not show a row the
    // Năng suất screen does not (RV5-32).
    const cd = { ...CD, events: [
      ev({ id: 1, toStageName: 'Coat 2', effort: { ...EMPTY_EFFORT, workHours: 110 } }),
      ev({ id: 2, toStageName: null, effort: { ...EMPTY_EFFORT, workHours: 4, wasteHours: 1 } }),
    ] }
    const rows = buildEffortSheetRows([cd], MODELS)
    expect(rows.map((r) => r.stageName)).toEqual(['Coat 2'])
    expect(rows.some((r) => r.stageName === NOT_STARTED_STAGE)).toBe(false)
  })
})

describe('buildEffortSheetRows forecast columns (Feedback Rv2, item 13)', () => {
  const ev = (over: Partial<DeckEvent> = {}): DeckEvent => ({
    id: 1, cellCode: 'R1C1', cellAreaM2: 100, workName: 'Sơn', toStageName: 'Blast + Coat 1',
    at: '2026-08-20T10:00:00+00:00', byId: 'u1', note: '', reportNote: null, reportHidden: false,
    deckName: 'Cellar Deck', effort: EMPTY_EFFORT, effortEditedAt: null, effortEditedByName: null,
    ...over,
  })

  it('carries what is left, what it costs and how long it takes at the measured rate', () => {
    // CD is 1.000 m² and only one of its two 500 m² bays has reached Tháo giáo
    // (see SON above), so that coat has 500 m² left. Two days at 100 Mhr for
    // 100 m² is 1 Mhr/m² and 100 Mhr a day: 500 Mhr and five days.
    const cd = { ...CD, events: [
      ev({ id: 1, toStageName: 'Tháo giáo', at: '2026-08-20T03:00:00Z', effort: { ...EMPTY_EFFORT, workHours: 100 } }),
      ev({ id: 2, toStageName: 'Tháo giáo', at: '2026-08-21T03:00:00Z', effort: { ...EMPTY_EFFORT, workHours: 100 } }),
    ] }
    const [row] = buildEffortSheetRows([cd], MODELS)
    expect(row.remainingAreaM2).toBe(500)
    expect(row.mhrNeeded).toBeCloseTo(500, 6)
    expect(row.daysNeeded).toBe(5)
  })

  it('leaves the forecast blank for a coat the deck no longer declares', () => {
    const cd = { ...CD, events: [
      ev({ toStageName: 'Lớp đã đổi tên', effort: { ...EMPTY_EFFORT, workHours: 100 } }),
    ] }
    const [row] = buildEffortSheetRows([cd], MODELS)
    expect(row.stageName).toBe('Lớp đã đổi tên')
    expect(row.remainingAreaM2).toBeNull()
    expect(row.mhrNeeded).toBeNull()
    expect(row.daysNeeded).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 5.0.0 -- a deck of several drawings (R8-SAN-6, -7, -13)
// ---------------------------------------------------------------------------

describe('reports over a deck of several drawings', () => {
  const layout = (id: string, seq: number, name: string, over: Partial<DeckLayout> = {}): DeckLayout => ({
    id, deckId: 'd5', seq, name, imagePath: `p1/d5/${id}.png`, imageW: 1000, imageH: 500,
    drawingName: null, drawingPage: null, totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, ...over,
  })
  const ONE_COAT = [{ id: 'k1', seq: 1, name: 'Sơn hoàn thiện', color: '#52c41a', weight: 1 }]
  const on = (c: Cell, layoutId: string): Cell => ({ ...c, layoutId })
  /** Linh's example: L1 1.000 (500 done, w 0,6), L2 1.000 (800 done, w 0,4) -> 62 %, 1.300 m². */
  const HELI = {
    id: 'd5', code: 'HD', name: 'Helideck', totalAreaM2: 2000,
    layouts: [layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới', { qtyMode: 'manual' })],
    cells: [
      on(bay('a1', 'R1C1', 500, 'k1'), 'L1'), on(bay('a2', 'R1C2', 500, null), 'L1'),
      on(bay('b1', 'R1C1', 800, 'k1'), 'L2'), on(bay('b2', 'R1C2', 200, null), 'L2'),
    ],
  }
  const LINH: WorkModel = {
    work: work('w9', 1, 'Sơn', 'bays', 1),
    decks: [{ deck: HELI, stages: ONE_COAT, layoutStages: undefined, weight: 1, layoutWeights: new Map([['L1', 0.6], ['L2', 0.4]]) }],
  }
  const HELI_INPUT: DeckReportInput = { deck: HELI, zones: [], events: [], areaSource: 'prorated' }

  it('shows the deck row\'s weighted % with the m² summed across layouts', () => {
    const [block] = buildOverview([LINH]).blocks
    expect(block.rows[0].progress).toBeCloseTo(0.62, 12)
    expect(block.rows[0].stageAreaM2['Sơn hoàn thiện']).toBe(1300)
    expect(block.rows[0].stageRatio['Sơn hoàn thiện']).toBeCloseTo(0.62, 12)
    expect(block.rows[0].totalAreaM2).toBe(2000)
  })

  it('forecasts the Năng suất rows against Σ D_L, m² summed across layouts', () => {
    // The deck row is made stale (5.000) so that it and Σ D_L (2.000) differ.
    const stale = { ...LINH, decks: [{ ...LINH.decks[0], deck: { ...HELI, totalAreaM2: 5000 } }] }
    const event: DeckEvent = {
      id: 1, cellCode: 'R1C1', layoutId: 'L1', cellAreaM2: 500, workName: 'Sơn', toStageName: 'Sơn hoàn thiện',
      at: '2026-09-01T03:00:00Z', byId: null, note: '', reportNote: null, reportHidden: false, deckName: 'Helideck',
      effort: { ...EMPTY_EFFORT, workHours: 500 }, effortEditedAt: null, effortEditedByName: null,
    }
    const [row] = buildEffortSheetRows([{ ...HELI_INPUT, events: [event] }], [stale])
    // 2.000 − 1.300 done = 700 m² left, at 1 Mhr/m².
    expect(row.remainingAreaM2).toBe(700)
    expect(row.mhrNeeded).toBe(700)
  })

  it('gives one block per layout, titled with its name, with its own figures per work', () => {
    const blocks = buildLayoutBlocks(HELI_INPUT, [LINH])
    expect(blocks.map((b) => [b.name, b.totalQty, b.prorated])).toEqual([
      ['Mặt trên', 1000, true],
      // A manual layout's quantities were typed: no «prorated» caption (§4.6).
      ['Mặt dưới', 1000, false],
    ])
    expect(blocks[0].works.map((w) => [w.work.name, w.weight, w.progress])).toEqual([['Sơn', 0.6, 0.5]])
    expect(blocks[1].works[0].stages.map((st) => st.cumulativeAreaM2)).toEqual([800])
    expect(blocks[1].works[0].progress).toBeCloseTo(0.8, 12)
  })

  it('captions no layout the GS draws, and gives a deck of one drawing no layout block', () => {
    const gs = { ...HELI, layouts: [layout('L1', 1, 'Mặt trên', { gsEdit: true }), layout('L2', 2, 'Mặt dưới')] }
    expect(buildLayoutBlocks({ ...HELI_INPUT, deck: gs }, [LINH]).map((b) => b.prorated)).toEqual([false, true])
    // A GS layout that shares by area is pro-rated, whatever mode is stored beside the flag.
    const split = { ...gs, layouts: gs.layouts.map((l) => ({ ...l, qtyMode: 'manual' as const, gsEdit: true, gsAreaSplit: true, gsCeilingQty: 900 })) }
    expect(buildLayoutBlocks({ ...HELI_INPUT, deck: split }, [LINH]).map((b) => [b.prorated, b.totalQty])).toEqual([[true, 900], [true, 900]])
    const single = { ...CD, deck: { ...CD.deck, layouts: [layout('L0', 1, 'Bản vẽ 1')] } }
    expect(buildLayoutBlocks(single, MODELS)).toEqual([])
    expect(buildLayoutBlocks(CD, MODELS)).toEqual([])
  })

  it('codes each history row «<bản vẽ> · <mã ô>», in layout order', () => {
    const ev = (id: number, cellCode: string, layoutId: string, at: string): DeckEvent => ({
      id, cellCode, layoutId, cellAreaM2: 500, workName: 'Sơn', toStageName: 'Sơn hoàn thiện', at, byId: null,
      note: '', reportNote: null, reportHidden: false, deckName: 'Helideck', effort: EMPTY_EFFORT,
      effortEditedAt: null, effortEditedByName: null,
    })
    const rows = buildEventRows({
      ...HELI_INPUT,
      events: [
        ev(1, 'R1C1', 'L2', '2026-09-01T03:00:00Z'),
        ev(2, 'R1C2', 'L1', '2026-09-02T03:00:00Z'),
        ev(3, 'R1C1', 'L1', '2026-09-03T03:00:00Z'),
      ],
    })
    expect(rows.map((r) => r.code)).toEqual(['Mặt trên · R1C1', 'Mặt trên · R1C2', 'Mặt dưới · R1C1'])
  })

  it('pictures each layout\'s plan on its own drawing, its zones only, and names the layout on the plan rows', () => {
    const zone = (id: string, layoutId: string, cellIds: string[]) => ({
      id, name: `Zone ${id}`, stageId: 'k1', color: null, startDate: '2026-09-01', finishDate: '2026-09-07',
      cellIds, layoutId,
    })
    const planned = { ...HELI_INPUT, zones: [zone('z1', 'L1', ['a1']), zone('z2', 'L2', ['b2'])] }
    const pairs = planImagePairs([planned], [LINH])
    expect(pairs.map((p) => [p.layoutId, p.layoutName, p.zones.map((z) => z.id), p.cells.map((c) => c.id)])).toEqual([
      ['L1', 'Mặt trên', ['z1'], ['a1', 'a2']],
      ['L2', 'Mặt dưới', ['z2'], ['b1', 'b2']],
    ])
    expect(buildPlanRows([planned], [LINH]).map((r) => [r.deckName, r.areaM2])).toEqual([
      ['Helideck · Mặt trên', 500], ['Helideck · Mặt dưới', 200],
    ])
  })
  describe('with a step list per drawing (0065)', () => {
    const step = (id: string, seq: number, name: string, weight: number, color: string) => ({ id, seq, name, weight, color })
    // A,B and A,C: neither a prefix of the other.
    const top = [step('a1', 1, 'A', 0.6, '#111111'), step('b1', 2, 'B', 0.4, '#eb2f96')]
    const bottom = [step('a2', 1, 'A', 0.5, '#333333'), step('c2', 2, 'C', 0.5, '#13c2c2')]
    const lists = new Map([['L1', top], ['L2', bottom]])
    const deck = {
      ...HELI,
      cells: [
        on(bay('a1', 'R1C1', 500, 'b1'), 'L1'), on(bay('a2', 'R1C2', 500, 'a1'), 'L1'),
        on(bay('b1', 'R1C1', 800, 'c2'), 'L2'), on(bay('b2', 'R1C2', 200, null), 'L2'),
      ],
    }
    const model: WorkModel = {
      work: LINH.work,
      decks: [{
        deck, weight: 1, layoutWeights: new Map([['L1', 0.6], ['L2', 0.4]]), layoutStages: lists,
        stages: groupStages([{ layoutId: 'L1', weight: 0.6, stages: top }, { layoutId: 'L2', weight: 0.4, stages: bottom }]),
      }],
    }

    it('gives the Overview one column per step name, W_s over it, and the deck %', () => {
      const [block] = buildOverview([model]).blocks
      expect(block.stageNames).toEqual(['A', 'B', 'C'])
      expect(block.weights.A).toBeCloseTo(0.56, 12)
      expect(block.weights.B).toBeCloseTo(0.24, 12)
      expect(block.weights.C).toBeCloseTo(0.2, 12)
      expect(block.rows[0].stageAreaM2).toEqual({ A: 1800, B: 500, C: 800 })
      const summed = block.stageNames.reduce((sum, n) => sum + block.weights[n] * block.rows[0].stageRatio[n], 0)
      expect(summed).toBeCloseTo(block.rows[0].progress, 12)
    })

    it('counts a step in «Cộng» over the drawings that have it', () => {
      const two = {
        ...HELI,
        totalAreaM2: 400,
        layouts: HELI.layouts!.map((l, i) => ({ ...l, totalQty: i === 0 ? 100 : 300 })),
        cells: [
          on(bay('a1', 'R1C1', 50, 'b1'), 'L1'), on(bay('a2', 'R1C2', 50, null), 'L1'),
          on(bay('b1', 'R1C1', 300, 'c2'), 'L2'),
        ],
      }
      const weights = [{ layoutId: 'L1', weight: 0.25, stages: top }, { layoutId: 'L2', weight: 0.75, stages: bottom }]
      const entry = {
        deck: two, weight: 1, layoutWeights: new Map([['L1', 0.25], ['L2', 0.75]]), layoutStages: lists, stages: groupStages(weights),
      }
      const [alone] = buildOverview([{ work: LINH.work, decks: [entry] }]).blocks
      expect(alone.rows[0].stageRatio).toMatchObject({ B: 0.5, C: 1 })
      // «Cộng» divides m²: A 350 of 400, B 50 of 100, C 300 of 300.
      expect(alone.subtotal.stageRatio).toEqual({ A: 0.875, B: 0.5, C: 1 })

      // A deck without the step keeps its whole area in it, as in 5.0.0: B is
      // 50 of 100 + 600, C 300 of 300 + 600.
      const plain = {
        deck: { ...CD_META, totalAreaM2: 600, cells: [bay('x1', 'R1C1', 600, null)] },
        weight: 1, layoutStages: undefined, stages: [step('a9', 1, 'A', 1, '#111111')],
      }
      const [both] = buildOverview([{ work: LINH.work, decks: [entry, plain] }]).blocks
      expect(both.subtotal.stageRatio.B).toBeCloseTo(50 / 700, 12)
      expect(both.subtotal.stageRatio.C).toBeCloseTo(300 / 900, 12)
      expect(both.subtotal.totalAreaM2).toBe(1000)
    })

    it('forecasts a step over the drawings that have it', () => {
      const event: DeckEvent = {
        id: 1, cellCode: 'R1C1', layoutId: 'L2', cellAreaM2: 800, workName: 'Sơn', toStageName: 'C',
        at: '2026-09-01T03:00:00Z', byId: null, note: '', reportNote: null, reportHidden: false, deckName: 'Helideck',
        effort: { ...EMPTY_EFFORT, workHours: 800 }, effortEditedAt: null, effortEditedByName: null,
      }
      const [row] = buildEffortSheetRows([{ ...HELI_INPUT, deck, events: [event] }], [model])
      // C is on the 1.000 m² bottom drawing only: 200 left, not 1.200.
      expect(row).toMatchObject({ stageName: 'C', remainingAreaM2: 200, mhrNeeded: 200 })
    })

    it('names a plan zone\'s step on any drawing', () => {
      const zone = (id: string, stageId: string, layoutId: string, cellIds: string[]) => ({
        id, name: id, stageId, color: null, startDate: '2026-09-01', finishDate: '2026-09-07', cellIds, layoutId,
      })
      const input = { ...HELI_INPUT, deck, zones: [zone('z1', 'b1', 'L1', ['a1']), zone('z2', 'c2', 'L2', ['b2'])] }
      expect(buildPlanRows([input], [model]).map((r) => [r.workName, r.stageName])).toEqual([['Sơn', 'B'], ['Sơn', 'C']])
      const pairs = planImagePairs([input], [model])
      expect(pairs.map((p) => [p.layoutId, p.lastStage.id, p.stages, p.zones.map((z) => z.id)])).toEqual([
        ['L1', 'b1', top, ['z1']], ['L2', 'c2', bottom, ['z2']],
      ])
      // One colour per zone over the deck, never a step's colour on any drawing.
      expect(pairs[0].zoneColors).toBe(pairs[1].zoneColors)
      expect(Object.values(pairs[0].zoneColors)).toEqual(['#fa8c16', '#2f54eb'])
    })
  })
})

describe('step names as they were typed before 0065', () => {
  it.each([['a trailing space', 'Lót '], ['NFD', 'Lót'.normalize('NFD')]])('puts two decks\' step in one column past %s', (_n, name) => {
    const own = (id: string, n: string) => [{ id, seq: 1, name: n, color: '#fadb14', weight: 1 }]
    const model: WorkModel = {
      ...SON,
      decks: [
        { deck: { ...CD_META, cells: [bay('c1', 'R1C1', 500, 'x1')] }, stages: own('x1', name), layoutStages: undefined, weight: 0.5 },
        { deck: { ...MD_META, cells: [bay('c9', 'R1C1', 250, 'x2')] }, stages: own('x2', 'Lót'), layoutStages: undefined, weight: 0.5 },
      ],
    }
    const [block] = buildOverview([model]).blocks
    expect(block.stageNames).toEqual(['Lót'])
    expect(block.weights).toEqual({ Lót: 1 })
    expect(block.rows.map((r) => r.stageAreaM2)).toEqual([{ Lót: 500 }, { Lót: 250 }])
  })
})
