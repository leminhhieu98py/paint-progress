import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EVENT_PAGE, STATE_PAGE, latestProgressEvent, listCellNotes, listDeckEvents, listProjectEvents,
  loadDeckWorks, loadProjectModel, setCellEventEffort, setReportNote,
} from './progressApi'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { from, rpc } }))

/** The PostgREST builder shape: every method chains, and awaiting resolves to
 *  `{ data, error }` -- postgrest-js reports failure as a value, never a throw. */
function builder(result: { data?: unknown; error?: unknown }) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'order', 'limit', 'range']) b[m] = vi.fn(() => b)
  b.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve)
  return b
}

/** 5.0.0 reads the bays in a paged read of their own (T7): the fixtures' embedded cells, as `cells` rows. */
function cellRows(decks: unknown[]): unknown[] {
  return (decks as { id: string; cells?: object[] }[]).flatMap((d) => (d.cells ?? []).map((c) => ({ ...c, deck_id: d.id })))
}

/**
 * PostgREST-shaped rows, numeric columns as strings. One project, one bays
 * work at weight 1 holding one deck at weight 1 -- the shape 0024's backfill
 * creates -- plus a manual work outside the total.
 */
const WORK_ROWS = [
  { id: 'w1', project_id: 'p1', seq: 1, name: 'Công việc chính', kind: 'bays', weight: '1', counts: true, manual_progress: '0',
    work_decks: [{ deck_id: 'd1', weight: '1' }] },
  { id: 'wm', project_id: 'p1', seq: 2, name: 'Marking', kind: 'manual', weight: '0', counts: false, manual_progress: '0.12',
    work_decks: [] },
]
const DECK_ROW = {
  id: 'd1',
  seq: 1,
  code: 'CD',
  name: 'Cellar Deck',
  total_area_m2: '6139.00',
  area_source: 'prorated',
  image_path: 'p1/d1.png',
  image_w: 2000,
  image_h: 1600,
  deck_stages: [
    { id: 's2', work_id: 'w1', deck_id: 'd1', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: '0.15' },
    { id: 's1', work_id: 'w1', deck_id: 'd1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: '0.85' },
  ],
  cells: [
    { id: 'c1', code: 'R1C1', x: '0.1', y: '0.2', w: '0.3', h: '0.4', area_m2: '60.00' },
  ],
}
const STATE_ROWS = [
  { cell_id: 'c1', work_id: 'w1', deck_id: 'd1', stage_id: 's1', note: 'ẩm',
    updated_at: '2026-08-20T10:00:00+00:00', updated_by: 'u1' },
]
const WORK_DECK_ROWS = [
  { work_id: 'w1', deck_id: 'd1', weight: '1',
    works: { id: 'w1', project_id: 'p1', seq: 1, name: 'Công việc chính', kind: 'bays', weight: '1', counts: true, manual_progress: '0' } },
]

/** The three reads loadProjectModel makes, in order: works, decks, cell_states. */
function mockProject(works = WORK_ROWS, decks: unknown[] = [DECK_ROW], states: unknown[] = STATE_ROWS) {
  const b = {
    works: builder({ data: works }), decks: builder({ data: decks }), states: builder({ data: states }),
    cells: builder({ data: cellRows(decks) }),
  }
  from.mockImplementation((table: string) => {
    if (table === 'works') return b.works
    if (table === 'decks') return b.decks
    if (table === 'cells') return b.cells
    if (table === 'cell_states') return b.states
    throw new Error(`unexpected table ${table}`)
  })
  return b
}

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

describe('loadProjectModel', () => {
  it('reads works, decks and states, and assembles the model', async () => {
    const b = mockProject()

    const model = await loadProjectModel('p1')

    expect(b.works.eq).toHaveBeenCalledWith('project_id', 'p1')
    expect(b.decks.eq).toHaveBeenCalledWith('project_id', 'p1')
    expect(b.states.in).toHaveBeenCalledWith('deck_id', ['d1'])
    expect(model.models.map((m) => m.work.id)).toEqual(['w1', 'wm'])
    const cd = model.models[0].decks[0]
    expect(cd.weight).toBe(1)
    expect(cd.stages.map((s) => s.seq)).toEqual([1, 2])
    expect(cd.deck.cells).toEqual([{
      id: 'c1', code: 'R1C1', x: 0.1, y: 0.2, w: 0.3, h: 0.4, areaM2: 60, stageId: 's1', note: 'ẩm',
    }])
    expect(model.decks[0]).toMatchObject({ code: 'CD', imagePath: 'p1/d1.png', imageW: 2000, areaSource: 'prorated', cellCount: 1 })
    expect(model.audit.w1.c1).toEqual({ updatedAt: '2026-08-20T10:00:00+00:00', updatedBy: 'u1' })
  })

  it('selects the per-deck KPI colours so they reach the chart for every role (RV6-29)', async () => {
    const b = mockProject(WORK_ROWS, [{ ...DECK_ROW, kpi_plan_color: '#123abc', kpi_actual_color: null }])

    const model = await loadProjectModel('p1')

    const selected = String((b.decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0])
    expect(selected).toContain('kpi_plan_color')
    expect(selected).toContain('kpi_actual_color')
    expect(model.decks[0]).toMatchObject({ kpiPlanColor: '#123abc', kpiActualColor: null })
  })

  it('skips the state read for a project with no decks', async () => {
    const b = mockProject(WORK_ROWS, [], [])
    const model = await loadProjectModel('p1')
    expect(b.states.in).not.toHaveBeenCalled()
    expect(model.models[0].decks).toEqual([])
  })

  it('pages the state read past the 1000-row cap, so a deck whose rows fall past it is not left at zero', async () => {
    // Feedback Rv5, item 2. cell_states holds one row per (bay, work), so a
    // project of eleven decks at 185-241 bays crosses PostgREST's cap several
    // times over; the truncated read assembled the decks past it with no
    // states at all and the rollup printed 0,00%.
    const pad = Array.from({ length: STATE_PAGE }, (_, i) => ({
      cell_id: `pad-${i}`, work_id: 'w1', deck_id: 'd1', stage_id: null, note: '',
      updated_at: null, updated_by: null,
    }))
    const first = builder({ data: pad })
    const second = builder({ data: STATE_ROWS })
    const pages = [first, second]
    const works = builder({ data: WORK_ROWS })
    const decks = builder({ data: [DECK_ROW] })
    from.mockImplementation((table: string) => {
      if (table === 'works') return works
      if (table === 'decks') return decks
      if (table === 'cells') return builder({ data: cellRows([DECK_ROW]) })
      if (table === 'cell_states') return pages.shift()
      throw new Error(`unexpected table ${table}`)
    })

    const model = await loadProjectModel('p1')

    expect(pages).toHaveLength(0)
    expect(first.range).toHaveBeenCalledWith(0, STATE_PAGE - 1)
    expect(second.range).toHaveBeenCalledWith(STATE_PAGE, 2 * STATE_PAGE - 1)
    // The only real state sits in page two. Read unpaged, this bay is null and
    // its deck is at 0,00% with nothing to say the read was truncated.
    expect(model.models[0].decks[0].deck.cells[0].stageId).toBe('s1')
    expect(model.audit.w1.c1?.updatedBy).toBe('u1')
  })

  it('orders the state pages over the whole primary key, so two pages cannot overlap or skip', async () => {
    const b = mockProject()
    await loadProjectModel('p1')
    // cell_states is keyed (cell_id, work_id); one column is not a total order.
    expect(b.states.order).toHaveBeenCalledWith('cell_id', { ascending: true })
    expect(b.states.order).toHaveBeenCalledWith('work_id', { ascending: true })
    expect(b.states.range).toHaveBeenCalledWith(0, STATE_PAGE - 1)
  })

  it('throws when any read fails', async () => {
    from.mockImplementation(() => builder({ error: { message: 'permission denied' } }))
    await expect(loadProjectModel('p1')).rejects.toThrow('permission denied')
  })
})

describe('loadDeckWorks', () => {
  function mockDeck(decks: unknown[] = [DECK_ROW], workDecks: unknown[] = WORK_DECK_ROWS, states: unknown[] = STATE_ROWS) {
    const b = {
      decks: builder({ data: decks }), wd: builder({ data: workDecks }), states: builder({ data: states }),
      cells: builder({ data: cellRows(decks) }),
    }
    from.mockImplementation((table: string) => {
      if (table === 'decks') return b.decks
      if (table === 'cells') return b.cells
      if (table === 'work_decks') return b.wd
      if (table === 'cell_states') return b.states
      throw new Error(`unexpected table ${table}`)
    })
    return b
  }

  it('returns the deck with one view per bays work it is part of', async () => {
    const b = mockDeck()

    const dw = (await loadDeckWorks('d1'))!

    expect(b.decks.eq).toHaveBeenCalledWith('id', 'd1')
    expect(b.wd.eq).toHaveBeenCalledWith('deck_id', 'd1')
    // One deck goes through the same paged reader as eleven, so the filter is
    // `in` on a one-element list rather than `eq`.
    expect(b.states.in).toHaveBeenCalledWith('deck_id', ['d1'])
    expect(dw.deck).toMatchObject({ id: 'd1', code: 'CD', totalAreaM2: 6139 })
    expect(dw.imagePath).toBe('p1/d1.png')
    expect(dw.areaSource).toBe('prorated')
    expect(dw.works).toHaveLength(1)
    expect(dw.works[0].work.name).toBe('Công việc chính')
    expect(dw.works[0].weight).toBe(1)
    expect(dw.works[0].stages.map((s) => s.name)).toEqual(['Blast + Coat 1', 'Coat 2'])
    expect(dw.works[0].cells[0]).toMatchObject({ id: 'c1', stageId: 's1', note: 'ẩm' })
    expect(dw.works[0].audit.c1?.updatedBy).toBe('u1')
  })

  it('returns null for a deck that is not there, rather than throwing', async () => {
    mockDeck([], [], [])
    expect(await loadDeckWorks('gone')).toBeNull()
  })

  it('gives a deck in no work an empty list of views, with its geometry intact', async () => {
    mockDeck([DECK_ROW], [], [])
    const dw = (await loadDeckWorks('d1'))!
    expect(dw.works).toEqual([])
    expect(dw.deck.cells).toHaveLength(1)
  })

  it('pages one deck\'s states too: 241 bays in five works is already past the cap', async () => {
    // RV5-03. One deck is not exempt -- cell_states is one row per (bay,
    // work), so the row count is bays x works, not bays.
    const pad = Array.from({ length: STATE_PAGE }, (_, i) => ({
      cell_id: `pad-${i}`, work_id: 'w1', deck_id: 'd1', stage_id: null, note: '',
      updated_at: null, updated_by: null,
    }))
    const pages = [builder({ data: pad }), builder({ data: STATE_ROWS })]
    const decks = builder({ data: [DECK_ROW] })
    const wd = builder({ data: WORK_DECK_ROWS })
    from.mockImplementation((table: string) => {
      if (table === 'decks') return decks
      if (table === 'cells') return builder({ data: cellRows([DECK_ROW]) })
      if (table === 'work_decks') return wd
      if (table === 'cell_states') return pages.shift()
      throw new Error(`unexpected table ${table}`)
    })

    const dw = (await loadDeckWorks('d1'))!

    expect(pages).toHaveLength(0)
    expect(dw.works[0].cells[0]).toMatchObject({ id: 'c1', stageId: 's1', note: 'ẩm' })
  })

  it('throws when the deck read fails', async () => {
    from.mockImplementation(() => builder({ error: { message: 'permission denied' } }))
    await expect(loadDeckWorks('d1')).rejects.toThrow('permission denied')
  })
})

describe('layouts and paged bays (5.0.0, contract §4.6)', () => {
  const LAYOUT_ROWS = [
    { id: 'L2', deck_id: 'd1', seq: 2, name: 'Mặt dưới', image_path: null, image_w: null, image_h: null,
      drawing_name: null, drawing_page: null, total_qty: '1000', qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null },
    { id: 'L1', deck_id: 'd1', seq: 1, name: 'Mặt trên', image_path: 'p1/d1/L1.png', image_w: 2000, image_h: 1600,
      drawing_name: 'A.pdf', drawing_page: 1, total_qty: '1000', qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null },
  ]
  const LDECK = {
    ...DECK_ROW, total_area_m2: '2000.00', deck_layouts: LAYOUT_ROWS,
    deck_stages: [{ id: 's1', work_id: 'w1', deck_id: 'd1', seq: 1, name: 'Sơn', color: '#fadb14', weight: '1' }],
    cells: undefined,
  }
  const CELLS = [
    { id: 'c1', deck_id: 'd1', layout_id: 'L1', code: 'A1', x: '0', y: '0', w: '0.5', h: '1', area_m2: '500', qty_manual: false },
    { id: 'c2', deck_id: 'd1', layout_id: 'L2', code: 'A1', x: '0', y: '0', w: '0.5', h: '1', area_m2: '800', qty_manual: true },
  ]
  const LSTATES = [
    { cell_id: 'c1', work_id: 'w1', deck_id: 'd1', stage_id: 's1', note: '', updated_at: null, updated_by: null },
    { cell_id: 'c2', work_id: 'w1', deck_id: 'd1', stage_id: 's1', note: '', updated_at: null, updated_by: null },
  ]
  const LWORKS = [{
    ...WORK_ROWS[0],
    work_decks: [{ deck_id: 'd1', weight: '1', work_layouts: [{ layout_id: 'L1', weight: '0.6' }, { layout_id: 'L2', weight: '0.4' }] }],
  }]

  function route(tables: Record<string, ReturnType<typeof builder> | ReturnType<typeof builder>[]>) {
    from.mockImplementation((table: string) => {
      const t = tables[table]
      if (!t) throw new Error(`unexpected table ${table}`)
      return Array.isArray(t) ? t.shift() : t
    })
  }

  it('loadProjectModel reads the layouts and the weights with the decks and works, and weighs P_wd by them', async () => {
    const works = builder({ data: LWORKS })
    const decks = builder({ data: [LDECK] })
    route({ works, decks, cells: builder({ data: CELLS }), cell_states: builder({ data: LSTATES }) })

    const model = await loadProjectModel('p1')

    expect(String((works.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('work_layouts(layout_id, weight)')
    expect(String((decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('deck_layouts(')
    expect(String((decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0]))
      .toContain('deck_stages(id, work_id, deck_id, layout_id, seq, name, color, weight)')
    expect(String((decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).not.toContain('cells(')
    const entry = model.models[0].decks[0]
    expect(entry.deck.layouts?.map((l) => l.id)).toEqual(['L1', 'L2'])
    expect([...(entry.layoutWeights ?? [])]).toEqual([['L1', 0.6], ['L2', 0.4]])
    expect(entry.deck.cells.map((c) => [c.id, c.layoutId, c.qtyManual, c.stageId]))
      .toEqual([['c1', 'L1', false, 's1'], ['c2', 'L2', true, 's1']])
    expect(model.decks[0].layouts?.[0]).toMatchObject({ id: 'L1', imagePath: 'p1/d1/L1.png', drawingName: 'A.pdf' })
    expect(model.decks[0].totalAreaM2).toBe(2000)
  })

  it('pages the bays past the 1000-row cap, ordered by (code, id) per the deck filter (T7)', async () => {
    const pad = Array.from({ length: 1000 }, (_, i) => ({
      id: `pad-${i}`, deck_id: 'd1', layout_id: 'L1', code: `P${i}`, area_m2: '0', qty_manual: false,
    }))
    const pages = [builder({ data: pad }), builder({ data: [CELLS[1]] })]
    route({ works: builder({ data: LWORKS }), decks: builder({ data: [LDECK] }), cells: [...pages], cell_states: builder({ data: LSTATES }) })

    const model = await loadProjectModel('p1')

    expect(pages[0].in).toHaveBeenCalledWith('deck_id', ['d1'])
    expect(pages[0].order).toHaveBeenNthCalledWith(1, 'code', { ascending: true })
    expect(pages[0].order).toHaveBeenNthCalledWith(2, 'id', { ascending: true })
    expect(pages[0].range).toHaveBeenCalledWith(0, 999)
    expect(pages[1].range).toHaveBeenCalledWith(1000, 1999)
    expect(model.models[0].decks[0].deck.cells).toHaveLength(1001)
    expect(model.models[0].decks[0].deck.cells.at(-1)).toMatchObject({ id: 'c2', stageId: 's1' })
  })

  it('loadDeckWorks gives the deck its layouts and each work view its weights', async () => {
    const wd = builder({ data: [{ ...WORK_DECK_ROWS[0], work_layouts: [{ layout_id: 'L1', weight: '0.6' }, { layout_id: 'L2', weight: '0.4' }] }] })
    route({ decks: builder({ data: [LDECK] }), work_decks: wd, cells: builder({ data: CELLS }), cell_states: builder({ data: LSTATES }) })

    const dw = (await loadDeckWorks('d1'))!

    expect(String((wd.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('work_layouts(layout_id, weight)')
    expect(dw.layouts?.map((l) => l.id)).toEqual(['L1', 'L2'])
    expect(dw.deck.layouts?.map((l) => l.id)).toEqual(['L1', 'L2'])
    expect(dw.deck.cells.map((c) => [c.id, c.layoutId, c.stageId])).toEqual([['c1', 'L1', null], ['c2', 'L2', null]])
    expect([...(dw.works[0].layoutWeights ?? [])]).toEqual([['L1', 0.6], ['L2', 0.4]])
    expect(dw.works[0].cells.map((c) => [c.id, c.layoutId, c.stageId])).toEqual([['c1', 'L1', 's1'], ['c2', 'L2', 's1']])
  })

  it('loadDeckWorks gives each work view its steps per drawing, and the grouped rows (0065)', async () => {
    const own = (id: string, layoutId: string) =>
      ({ id, work_id: 'w1', deck_id: 'd1', layout_id: layoutId, seq: 1, name: 'Sơn', color: '#fadb14', weight: '1' })
    route({
      decks: builder({ data: [{ ...LDECK, deck_stages: [own('s2', 'L2'), own('s1', 'L1')] }] }),
      work_decks: builder({ data: [WORK_DECK_ROWS[0]] }),
      cells: builder({ data: CELLS }),
      cell_states: builder({ data: LSTATES }),
    })

    const [view] = (await loadDeckWorks('d1'))!.works

    expect([...(view.layoutStages ?? [])].map(([id, list]) => [id, list.map((s) => s.id)])).toEqual([['L1', ['s1']], ['L2', ['s2']]])
    expect(view.stages).toEqual([{ id: 's1', seq: 1, name: 'Sơn', color: '#fadb14', weight: 1 }])
  })
})

describe('latestProgressEvent', () => {
  const EVENT = {
    at: '2026-08-28T09:42:11.000Z',
    to_stage_name: 'Coat 3',
    cells: { code: 'R7C11' },
    by: { username: 'gs.hieu', full_name: 'Lê Trung Hiếu' },
  }

  it('reads the newest row, not an arbitrary one', async () => {
    const b = builder({ data: [EVENT] })
    from.mockImplementationOnce(() => b)

    await latestProgressEvent()

    expect(from).toHaveBeenCalledWith('cell_events')
    // Without both of these the header would show whichever row Postgres
    // happened to return first -- a plausible-looking timestamp from months
    // ago, presented as "just now".
    expect(b.order).toHaveBeenCalledWith('at', { ascending: false })
    expect(b.limit).toHaveBeenCalledWith(1)
  })

  it('flattens the embedded cell and author', async () => {
    from.mockImplementationOnce(() => builder({ data: [EVENT] }))
    await expect(latestProgressEvent()).resolves.toEqual({
      at: '2026-08-28T09:42:11.000Z',
      cellCode: 'R7C11',
      layoutName: null,
      multiLayout: false,
      toStageName: 'Coat 3',
      byName: 'Lê Trung Hiếu',
      byUsername: 'gs.hieu',
    })
  })

  it('reads the bay\'s layout name and whether its deck has more than one layout (R8-SAN)', async () => {
    const b = builder({
      data: [{ ...EVENT, cells: { code: 'R7C11', layout: { name: 'Tầng 2' }, decks: { deck_layouts: [{ id: 'L1' }, { id: 'L2' }] } } }],
    })
    from.mockImplementationOnce(() => b)
    await expect(latestProgressEvent()).resolves.toMatchObject({ cellCode: 'R7C11', layoutName: 'Tầng 2', multiLayout: true })
    expect(b.select).toHaveBeenCalledWith(
      expect.stringContaining('cells(code, layout:deck_layouts!cells_layout_fkey(name), decks(deck_layouts(id)))'),
    )

    from.mockImplementationOnce(() => builder({
      data: [{ ...EVENT, cells: { code: 'R7C11', layout: { name: 'Tầng 1' }, decks: { deck_layouts: [{ id: 'L1' }] } } }],
    }))
    await expect(latestProgressEvent()).resolves.toMatchObject({ layoutName: 'Tầng 1', multiLayout: false })
  })

  it('keeps a null stage name, which is a bay sent back to not-started', async () => {
    from.mockImplementationOnce(() =>
      builder({ data: [{ ...EVENT, to_stage_name: null }] }),
    )
    const e = await latestProgressEvent()
    expect(e?.toStageName).toBeNull()
  })

  it('names the author through its own foreign key, since 0023 gave cell_events two', async () => {
    // `by:profiles(...)` was unambiguous until report_edited_by also pointed at
    // profiles; from then on PostgREST refused the embed and the Dự án screen's
    // "Ghi nhận gần nhất" card read "—" over a table full of events.
    const b = builder({ data: [EVENT] })
    from.mockImplementationOnce(() => b)

    await latestProgressEvent()

    expect(b.select).toHaveBeenCalledWith(
      expect.stringContaining('by:profiles!cell_events_by_fkey(username, full_name)'),
    )
  })

  it('survives an author whose profile row is gone', async () => {
    // cell_events.by is a nullable FK and the trigger writes auth.uid(); a
    // deleted profile leaves the embed null. The event still happened and its
    // timestamp is still the answer to "when was the last record".
    from.mockImplementationOnce(() => builder({ data: [{ ...EVENT, by: null }] }))
    const e = await latestProgressEvent()
    expect(e).toMatchObject({ cellCode: 'R7C11', byName: null, byUsername: null })
  })

  it('returns null on an empty table rather than throwing', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    await expect(latestProgressEvent()).resolves.toBeNull()
  })

  it('throws when the read fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
    await expect(latestProgressEvent()).rejects.toThrow('permission denied')
  })
})

describe('listCellNotes', () => {
  const event = (over: Record<string, unknown>) => ({
    id: 1,
    at: '2026-08-29T11:47:00Z',
    to_stage_name: 'Coat 2',
    work_name: 'Sơn',
    note: 'Bề mặt còn ẩm',
    by: 'u1',
    author: { username: 'gs.hieu', full_name: 'Lê Trung Hiếu' },
    report_note: null,
    report_hidden: false,
    report_edited_at: null,
    report_editor: null,
    ...over,
  })

  it('names the author and the report editor by their own foreign keys, and keeps the raw author id', async () => {
    // Two embeds on one table: without the constraint hint PostgREST cannot
    // tell which profiles join is which. The raw `by` id travels too, so a
    // tablet -- which cannot read profiles -- can still resolve a name.
    const b = builder({ data: [event({})] })
    from.mockImplementation(() => b)

    const [note] = await listCellNotes('c1')

    expect(b.select).toHaveBeenCalledWith(expect.stringContaining(' by, '))
    expect(b.select).toHaveBeenCalledWith(
      expect.stringContaining('author:profiles!cell_events_by_fkey(username, full_name)'),
    )
    expect(b.select).toHaveBeenCalledWith(
      expect.stringContaining('report_editor:profiles!cell_events_report_edited_by_fkey(full_name)'),
    )
    expect(note.byId).toBe('u1')
  })

  it('carries the report-facing version, its hidden flag and who set them', async () => {
    from.mockImplementation(() => builder({
      data: [event({
        report_note: 'Bề mặt ẩm, đã sơn lại ngày sau',
        report_hidden: true,
        report_edited_at: '2026-09-02T03:00:00Z',
        report_editor: { full_name: 'Đoàn Công Linh' },
      })],
    }))

    const [note] = await listCellNotes('c1')

    expect(note).toMatchObject({
      note: 'Bề mặt còn ẩm',
      reportNote: 'Bề mặt ẩm, đã sơn lại ngày sau',
      reportHidden: true,
      reportEditedAt: '2026-09-02T03:00:00Z',
      reportEditedByName: 'Đoàn Công Linh',
    })
  })

  it('reads a note nobody has touched for the report as plain', async () => {
    from.mockImplementation(() => builder({ data: [event({})] }))

    const [note] = await listCellNotes('c1')

    expect(note).toMatchObject({
      reportNote: null, reportHidden: false, reportEditedAt: null, reportEditedByName: null,
    })
  })

  it('reads one bay\'s whole history, newest first', async () => {
    // cells.note holds only the latest -- each stage change overwrites it,
    // because the drawing needs one flag per bay. A bay that went Blast →
    // Coat 2 → Coat 3 with a remark at each step has all three only here.
    const b = builder({
      data: [
        event({ id: 3, at: '2026-08-29T11:47:00Z', to_stage_name: 'Coat 3', note: 'Xong' }),
        event({ id: 1, at: '2026-08-27T08:00:00Z', to_stage_name: 'Blast + Coat 1', note: 'Bắt đầu' }),
      ],
    })
    from.mockImplementation(() => b)

    const notes = await listCellNotes('c1')

    expect(from).toHaveBeenCalledWith('cell_events')
    expect(b.eq).toHaveBeenCalledWith('cell_id', 'c1')
    expect(b.order).toHaveBeenCalledWith('at', { ascending: false })
    expect(notes.map((n) => n.note)).toEqual(['Xong', 'Bắt đầu'])
    expect(notes[0]).toMatchObject({
      id: 3, stageName: 'Coat 3', byName: 'Lê Trung Hiếu', byUsername: 'gs.hieu', workName: 'Sơn',
    })
    expect(b.select).toHaveBeenCalledWith(expect.stringContaining('work_name'))
  })

  it('drops the stage changes nobody wrote anything on', async () => {
    // A coat recorded without a remark is not a message. On a bay ticked five
    // times, four blank rows would bury the one that says something.
    from.mockImplementation(() => builder({
      data: [event({ id: 2, note: '   ' }), event({ id: 1, note: null }), event({ id: 3 })],
    }))

    const notes = await listCellNotes('c1')

    expect(notes.map((n) => n.id)).toEqual([3])
  })

  it('keeps a note whose author is no longer readable', async () => {
    // profiles is behind RLS and an account can be switched off. The note is
    // the point; the name is attribution, and losing it must not lose the note.
    from.mockImplementation(() => builder({ data: [event({ author: null })] }))

    const notes = await listCellNotes('c1')

    expect(notes[0].note).toBe('Bề mặt còn ẩm')
    expect(notes[0].byName).toBeNull()
    // The id is on the event itself, not behind profiles' RLS.
    expect(notes[0].byId).toBe('u1')
  })

  it('reports a failed read rather than showing an empty history', async () => {
    // An empty list and a failed read look identical on screen, and one of them
    // means "this bay has no notes" -- which is a thing the admin acts on.
    from.mockImplementation(() => builder({ error: { message: 'mất kết nối' } }))
    await expect(listCellNotes('c1')).rejects.toThrow('mất kết nối')
  })
})

describe('setReportNote', () => {
  it('writes through the admin-only rpc, never the table', async () => {
    // 0008 revoked every client write on cell_events and 0023 adds no UPDATE
    // policy: the audit table is reachable only through its trigger and this
    // function, which checks is_admin() itself.
    rpc.mockResolvedValue({ data: null, error: null })

    await setReportNote(7, 'Bề mặt ẩm, đã sơn lại ngày sau', false)

    expect(rpc).toHaveBeenCalledWith('set_report_note', {
      p_event_id: 7, p_report_note: 'Bề mặt ẩm, đã sơn lại ngày sau', p_hidden: false,
    })
    expect(from).not.toHaveBeenCalled()
  })

  it('stores whitespace as no override, so clearing the box restores the original', async () => {
    rpc.mockResolvedValue({ data: null, error: null })

    await setReportNote(7, '   ', true)

    expect(rpc).toHaveBeenCalledWith('set_report_note', {
      p_event_id: 7, p_report_note: null, p_hidden: true,
    })
  })

  it('reports a refused write', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'set_report_note: admin only' } })
    await expect(setReportNote(7, 'x', false)).rejects.toThrow('admin only')
  })
})

describe('listDeckEvents', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 5,
    at: '2026-08-29T11:47:00Z',
    to_stage_name: 'Coat 2',
    work_name: 'Sơn',
    by: 'u1',
    note: 'Bề mặt còn ẩm',
    report_note: null,
    report_hidden: false,
    lead_name: 'Tổ 1',
    painter_name: 'Nam',
    work_hours: '3.50',
    waste_hours: null,
    waste_reason: '',
    waste_order: '',
    effort_edited_at: null,
    effort_editor: null,
    cells: { deck_id: 'd1', code: 'R1C1', area_m2: '60.00', decks: { name: 'Cellar Deck', project_id: 'p1' } },
    ...over,
  })
  const EXPECTED = {
    id: 5, deckName: 'Cellar Deck', cellCode: 'R1C1', cellAreaM2: 60, workName: 'Sơn', toStageName: 'Coat 2',
    at: '2026-08-29T11:47:00Z', byId: 'u1', note: 'Bề mặt còn ẩm',
    reportNote: null, reportHidden: false,
    effort: { leadName: 'Tổ 1', painterName: 'Nam', workHours: 3.5, wasteHours: null, wasteReason: '', wasteOrder: '' },
    effortEditedAt: null, effortEditedByName: null,
  }

  it('reads every stage change on one deck, oldest first, through the cell it belongs to', async () => {
    // cell_events has no deck_id; the deck is reached through cells. `!inner`
    // so the filter on the embedded column actually filters rows rather than
    // nulling the embed.
    const b = builder({ data: [row({})] })
    from.mockImplementation(() => b)

    const events = await listDeckEvents('d1')

    expect(from).toHaveBeenCalledWith('cell_events')
    expect(b.select).toHaveBeenCalledWith(
      expect.stringContaining('cells!inner(deck_id, layout_id, code, area_m2, decks!inner(name, project_id))'),
    )
    expect(b.select).toHaveBeenCalledWith(expect.stringContaining('work_name'))
    expect(b.select).toHaveBeenCalledWith(
      expect.stringContaining('effort_editor:profiles!cell_events_effort_edited_by_fkey(full_name)'),
    )
    expect(b.eq).toHaveBeenCalledWith('cells.deck_id', 'd1')
    expect(b.order).toHaveBeenCalledWith('at', { ascending: true })
    // The tiebreak: the 0024 backfill gave hundreds of rows one timestamp.
    expect(b.order).toHaveBeenCalledWith('id', { ascending: true })
    expect(b.range).toHaveBeenCalledWith(0, EVENT_PAGE - 1)
    expect(events).toEqual([EXPECTED])
  })

  it('carries the bay\'s layout, so a code repeated on two drawings stays two bays (R8-SAN-7)', async () => {
    from.mockImplementation(() => builder({
      data: [row({ cells: { deck_id: 'd1', layout_id: 'L2', code: 'R1C1', area_m2: '60.00', decks: { name: 'Cellar Deck', project_id: 'p1' } } })],
    }))
    const [event] = await listDeckEvents('d1')
    expect(event).toEqual({ ...EXPECTED, layoutId: 'L2' })
  })

  it('pages past the 1000-row cap until a short page comes back', async () => {
    // Main Deck on dev: 1194 events, of which a single read returned 1000.
    const full = Array.from({ length: EVENT_PAGE }, (_, i) => row({ id: i + 1 }))
    const rest = [row({ id: EVENT_PAGE + 1 }), row({ id: EVENT_PAGE + 2 })]
    const pages = [builder({ data: full }), builder({ data: rest })]
    from.mockImplementation(() => pages.shift())

    const events = await listDeckEvents('d1')

    expect(events).toHaveLength(EVENT_PAGE + 2)
    expect(events[EVENT_PAGE + 1].id).toBe(EVENT_PAGE + 2)
    expect(from).toHaveBeenCalledTimes(2)
  })

  it('stops after one page when it is short', async () => {
    from.mockImplementation(() => builder({ data: [row({})] }))
    await listDeckEvents('d1')
    expect(from).toHaveBeenCalledTimes(1)
  })

  it('reads a row written before 0030 as blank effort, and a backfilled one with its stamp', async () => {
    from.mockImplementation(() => builder({
      data: [
        row({ lead_name: null, painter_name: null, work_hours: null, waste_hours: null,
              waste_reason: null, waste_order: null }),
        row({ id: 6, work_hours: '4.00', waste_hours: '0.50', waste_reason: 'Chờ vật tư', waste_order: 'LSX-9',
              effort_edited_at: '2026-09-05T02:00:00Z', effort_editor: { full_name: 'Đoàn Công Linh' } }),
      ],
    }))

    const [legacy, backfilled] = await listDeckEvents('d1')

    expect(legacy.effort).toEqual({
      leadName: '', painterName: '', workHours: null, wasteHours: null, wasteReason: '', wasteOrder: '',
    })
    expect(backfilled.effort).toEqual({
      leadName: 'Tổ 1', painterName: 'Nam', workHours: 4, wasteHours: 0.5,
      wasteReason: 'Chờ vật tư', wasteOrder: 'LSX-9',
    })
    expect(backfilled.effortEditedAt).toBe('2026-09-05T02:00:00Z')
    expect(backfilled.effortEditedByName).toBe('Đoàn Công Linh')
  })

  it('keeps a stage change that carried no note, as an empty note', async () => {
    // Unlike the note thread, this list IS the history: a coat recorded
    // without a remark is still a row on the report.
    from.mockImplementation(() => builder({
      data: [row({ note: null, to_stage_name: null })],
    }))

    const [event] = await listDeckEvents('d1')

    expect(event.note).toBe('')
    expect(event.toStageName).toBeNull()
  })

  it('reports a failed read rather than an empty history', async () => {
    from.mockImplementation(() => builder({ error: { message: 'mất kết nối' } }))
    await expect(listDeckEvents('d1')).rejects.toThrow('mất kết nối')
  })
})

describe('listProjectEvents', () => {
  it('reads every stage change in a project through cell -> deck, naming each deck', async () => {
    const b = builder({
      data: [{
        id: 9, at: '2026-08-29T11:47:00Z', to_stage_name: 'Coat 2', work_name: 'Sơn', by: 'u1', note: '',
        report_note: null, report_hidden: false,
        lead_name: '', painter_name: '', work_hours: '2.00', waste_hours: null, waste_reason: '', waste_order: '',
        effort_edited_at: null, effort_editor: null,
        cells: { deck_id: 'd2', code: 'R2C1', area_m2: '40.00', decks: { name: 'Main Deck', project_id: 'p1' } },
      }],
    })
    from.mockImplementation(() => b)

    const events = await listProjectEvents('p1')

    expect(from).toHaveBeenCalledWith('cell_events')
    expect(b.select).toHaveBeenCalledWith(
      expect.stringContaining('cells!inner(deck_id, layout_id, code, area_m2, decks!inner(name, project_id))'),
    )
    expect(b.eq).toHaveBeenCalledWith('cells.decks.project_id', 'p1')
    expect(b.order).toHaveBeenCalledWith('at', { ascending: true })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ id: 9, deckName: 'Main Deck', cellCode: 'R2C1', cellAreaM2: 40 })
    expect(events[0].effort.workHours).toBe(2)
  })

  it('reports a failed read', async () => {
    from.mockImplementation(() => builder({ error: { message: 'mất kết nối' } }))
    await expect(listProjectEvents('p1')).rejects.toThrow('mất kết nối')
  })
})

describe('setCellEventEffort', () => {
  it('calls the definer RPC with every field, trimming names to empty', async () => {
    rpc.mockResolvedValue({ error: null })
    await setCellEventEffort(7, {
      leadName: '  Tổ 2 ', painterName: '   ', workHours: 4, wasteHours: null,
      wasteReason: ' ', wasteOrder: '  LSX-77 ',
    })
    expect(rpc).toHaveBeenCalledWith('set_cell_event_effort', {
      p_event_id: 7, p_lead_name: 'Tổ 2', p_painter_name: '',
      p_work_hours: 4, p_waste_hours: null, p_waste_reason: '', p_waste_order: 'LSX-77',
    })
  })

  it('throws on a refused call', async () => {
    rpc.mockResolvedValue({ error: { message: 'set_cell_event_effort: admin only' } })
    await expect(setCellEventEffort(7, {
      leadName: '', painterName: '', workHours: 1, wasteHours: null, wasteReason: '', wasteOrder: '',
    })).rejects.toThrow('admin only')
  })
})
