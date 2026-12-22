import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createProject,
  deleteProject,
  listProjectCards,
  listProjectNames,
  listProjects,
  myFirstProjectId,
  PROJECT_HAS_GOITHAU_MESSAGE,
  PROJECT_HAS_VATTU_MESSAGE,
  updateProject,
} from './projectsApi'

const from = vi.hoisted(() => vi.fn())
const remove = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { from, storage: { from: () => ({ remove }) } } }))

beforeEach(() => {
  from.mockReset()
  remove.mockReset()
})

/** Minimal PostgREST builder stub: every method chains, `then` resolves. */
function builder(result: { data?: unknown; error?: unknown }) {
  const b: Record<string, unknown> = {}
  for (const m of [
    'select', 'insert', 'upsert', 'update', 'delete', 'eq', 'in', 'order', 'single', 'limit', 'range',
  ]) {
    b[m] = vi.fn(() => b)
  }
  b.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve)
  return b
}

/**
 * 5.0.0 reads the bays and their states in paged reads of their own (T7), not
 * as embeds: the fixtures keep them embedded for readability and this routes
 * them to the `cells` and `cell_states` reads, keyed by deck.
 */
function routeProjects(projects: unknown[]) {
  type D = { id: string; cells?: object[]; cell_states?: object[] }
  const decks = (projects as { decks?: D[] }[]).flatMap((p) => p.decks ?? [])
  const cells = decks.flatMap((d) => (d.cells ?? []).map((c) => ({ ...c, deck_id: d.id })))
  const states = decks.flatMap((d) => (d.cell_states ?? []).map((st) => ({ ...st, deck_id: d.id })))
  const tables: Record<string, ReturnType<typeof builder>> = {
    projects: builder({ data: projects }), cells: builder({ data: cells }), cell_states: builder({ data: states }),
  }
  from.mockImplementation((table: string) => {
    const b = tables[table]
    if (!b) throw new Error(`unexpected table ${table}`)
    return b
  })
  return tables
}

describe('listProjects', () => {
  /** Two decks under one bays work: one drawn with three bays (one at Coat 1),
   *  one with no drawing and no bays. Weights as the 0024 backfill writes them. */
  const twoDecks = [
    {
      id: 'p1',
      name: 'BB1 - CPPTS',
      code: 'BB1',
      works: [{
        id: 'w1', project_id: 'p1', seq: 1, name: 'Công việc chính', kind: 'bays', weight: '1', counts: true, manual_progress: '0',
        work_decks: [{ deck_id: 'd1', weight: '0.5' }, { deck_id: 'd2', weight: '0.5' }],
      }],
      decks: [
        {
          id: 'd1',
          seq: 1,
          code: 'MD',
          name: 'Main Deck',
          total_area_m2: 100,
          image_path: 'drawings/d1.png',
          deck_stages: [{ id: 's1', work_id: 'w1', deck_id: 'd1', seq: 1, name: 'Coat 1', color: '#fadb14', weight: 1 }],
          cells: [
            { id: 'c1', code: 'R1C1', area_m2: 40 },
            { id: 'c2', code: 'R1C2', area_m2: 30 },
            { id: 'c3', code: 'R1C3', area_m2: 30 },
          ],
          cell_states: [{ cell_id: 'c1', work_id: 'w1', stage_id: 's1' }],
        },
        {
          id: 'd2',
          seq: 2,
          code: 'CD',
          name: 'Cellar Deck',
          total_area_m2: 100,
          image_path: null,
          deck_stages: [],
          cells: [],
          cell_states: [],
        },
      ],
    },
  ]

  it('counts every bay across the project', async () => {
    routeProjects(twoDecks)
    const [row] = await listProjects()
    expect(row.cellCount).toBe(3)
  })

  it('counts only the decks that actually have a drawing attached', async () => {
    routeProjects(twoDecks)
    const [row] = await listProjects()
    expect(row.decksWithDrawing).toBe(1)
    expect(row.deckCount).toBe(2)
  })

  it('rolls progress up by work: one work at weight 1, decks at 0.5 each, MD 40% done', async () => {
    routeProjects(twoDecks)
    const [row] = await listProjects()
    // MD: 40 of 100 m² at the only coat -> 0.4; CD: nothing -> 0. Work: 0.5*0.4 + 0.5*0 = 0.2.
    expect(row.progress).toBeCloseTo(0.2, 12)
  })

  it('exposes the Vật tư fields of the project: status, Giám sát trưởng, dates', async () => {
    const b = builder({
      data: [{
        id: 'p9', name: 'Trống', code: 'T', active: false, manager: 'Nguyễn Văn A',
        start_date: '2026-01-05', end_date: null, works: [], decks: [],
      }],
    })
    from.mockImplementationOnce(() => b)
    const [row] = await listProjects()
    expect(row).toMatchObject({ active: false, manager: 'Nguyễn Văn A', startDate: '2026-01-05', endDate: null })
    expect((b.select as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatch(/^id, name, code, active, manager, start_date, end_date,/)
  })

  it('reports zeroes for a project with no decks and no works at all', async () => {
    from.mockImplementationOnce(() =>
      builder({ data: [{ id: 'p9', name: 'Trống', code: 'T', works: [], decks: [] }] }),
    )
    const [row] = await listProjects()
    expect(row).toMatchObject({ deckCount: 0, cellCount: 0, decksWithDrawing: 0, progress: 0 })
  })
})

describe('listProjectNames', () => {
  const ROWS = [
    { id: 'p1', name: 'Alpha', code: 'A', active: false },
    { id: 'p2', name: 'BlockB1_CPPTS', code: 'BB1', active: true },
    { id: 'p3', name: 'Đại Hùng', code: 'DH', active: false },
    { id: 'p4', name: 'Rạng Đông', code: 'RD', active: true },
  ]

  it('returns every project, Ngưng included, when called without options', async () => {
    // Field switch, PipingExportAction and Nhân lực rely on the full list.
    const b = builder({ data: ROWS })
    from.mockImplementationOnce(() => b)

    await expect(listProjectNames()).resolves.toEqual(ROWS)
    expect(from).toHaveBeenCalledWith('projects')
    expect(b.select).toHaveBeenCalledWith('id, name, code, active')
    expect(b.order).toHaveBeenCalledWith('name')
  })

  it('hides Ngưng projects with activeOnly (R-INACTIVE)', async () => {
    from.mockImplementationOnce(() => builder({ data: ROWS }))

    const rows = await listProjectNames({ activeOnly: true })

    expect(rows.map((r) => r.id)).toEqual(['p2', 'p4'])
  })

  it('keeps the selected Ngưng project with activeOnly and includeId, in name order', async () => {
    from.mockImplementationOnce(() => builder({ data: ROWS }))

    const rows = await listProjectNames({ activeOnly: true, includeId: 'p3' })

    expect(rows.map((r) => r.id)).toEqual(['p2', 'p3', 'p4'])
  })

  it('ignores an includeId that names no project', async () => {
    from.mockImplementationOnce(() => builder({ data: ROWS }))

    const rows = await listProjectNames({ activeOnly: true, includeId: 'gone' })

    expect(rows.map((r) => r.id)).toEqual(['p2', 'p4'])
  })

  it('returns the same list as before when every project is active', async () => {
    const all = ROWS.map((r) => ({ ...r, active: true }))
    from.mockImplementationOnce(() => builder({ data: all }))

    await expect(listProjectNames({ activeOnly: true })).resolves.toEqual(all)
  })

  it('throws when the read fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'network down' } }))
    await expect(listProjectNames({ activeOnly: true })).rejects.toThrow('network down')
  })
})

describe('listProjectCards', () => {
  it('returns name, code and the deck count of every project, by name', async () => {
    // RV6-23: the viewer's picker needs three fields per project. Pulling
    // `listProjects` -- every stage, bay and state of every project -- for a
    // page of cards is the query the listProjectNames comment warns about.
    const b = builder({
      data: [
        { id: 'p1', name: 'BlockB1_CPPTS', code: 'BB1', active: true, decks: [{ id: 'd1' }, { id: 'd2' }] },
        { id: 'p2', name: 'Đại Hùng', code: 'DH', active: true, decks: [{ id: 'd3' }] },
      ],
    })
    from.mockImplementationOnce(() => b)

    await expect(listProjectCards()).resolves.toEqual([
      { id: 'p1', name: 'BlockB1_CPPTS', code: 'BB1', deckCount: 2 },
      { id: 'p2', name: 'Đại Hùng', code: 'DH', deckCount: 1 },
    ])
    expect(from).toHaveBeenCalledWith('projects')
    expect(b.select).toHaveBeenCalledWith('id, name, code, active, decks(id)')
    expect(b.order).toHaveBeenCalledWith('name')
  })

  it('hides every project with no decks, Ngưng or not; keeps a Ngưng project that has decks (§21)', async () => {
    // A Vật tư-only project (created by a history import or in Dự án, any
    // status) has no paint data to show; a paint project set to Ngưng still
    // has its decks (final review I-1).
    from.mockImplementationOnce(() =>
      builder({
        data: [
          { id: 'p1', name: 'BB', code: 'BB', active: false, decks: [] },
          { id: 'p2', name: 'BlockB1_CPPTS', code: 'BB1', active: false, decks: [{ id: 'd1' }] },
          { id: 'p3', name: 'Đại Hùng', code: 'DH', active: true, decks: [] },
          { id: 'p4', name: 'Formosa', code: 'FM1', active: true, decks: [{ id: 'd2' }] },
        ],
      }),
    )

    const cards = await listProjectCards()

    expect(cards.map((c) => c.id)).toEqual(['p2', 'p4'])
  })

  it('throws when the read fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'network down' } }))
    await expect(listProjectCards()).rejects.toThrow('network down')
  })
})

describe('createProject', () => {
  it('inserts the project and returns its id', async () => {
    // It seeds nothing: stages belong to a deck, so the template is seeded by
    // createDeck. A project on its own has no stage list to be missing.
    const projectInsert = builder({ data: { id: 'p1' } })
    from.mockImplementationOnce(() => projectInsert)

    const id = await createProject({ name: 'BB1', code: 'BB1' })

    expect(id).toBe('p1')
    expect(from).toHaveBeenCalledTimes(1)
    expect(from).toHaveBeenCalledWith('projects')
    // Without .single(), insert().select() returns an array, so
    // (data as {id}).id would silently be undefined -- pin that it was called.
    expect(projectInsert.single).toHaveBeenCalled()
  })

  it('saves the name without surrounding spaces', async () => {
    const projectInsert = builder({ data: { id: 'p1' } })
    from.mockImplementationOnce(() => projectInsert)

    await createProject({ name: 'Sư Tử Trắng ', code: 'STTP2B' })

    expect(projectInsert.insert).toHaveBeenCalledWith({ name: 'Sư Tử Trắng', code: 'STTP2B' })
  })

  it('throws when the project insert fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'duplicate code' } }))
    await expect(createProject({ name: 'x', code: 'x' })).rejects.toThrow('duplicate code')
    expect(from).toHaveBeenCalledTimes(1)
  })
})

describe('myFirstProjectId', () => {
  it('returns the project_id of the first membership row', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ project_id: 'p1' }] }))

    await expect(myFirstProjectId()).resolves.toBe('p1')
    expect(from).toHaveBeenCalledWith('project_members')
  })

  it('returns null rather than throwing when the GS has no membership', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))

    await expect(myFirstProjectId()).resolves.toBeNull()
  })

  it('throws when the read fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'network down' } }))

    await expect(myFirstProjectId()).rejects.toThrow('network down')
  })
})

describe('updateProject', () => {
  it('updates name and code by id', async () => {
    const b = builder({})
    from.mockImplementationOnce(() => b)

    await updateProject('p1', { name: 'New Name', code: 'NEW' })

    expect(from).toHaveBeenCalledWith('projects')
    expect(b.update).toHaveBeenCalledWith({ name: 'New Name', code: 'NEW' })
    expect(b.eq).toHaveBeenCalledWith('id', 'p1')
  })

  it('saves the name without surrounding spaces', async () => {
    const b = builder({})
    from.mockImplementationOnce(() => b)

    await updateProject('p1', { name: ' Sư Tử Trắng ', code: 'STTP2B' })

    expect(b.update).toHaveBeenCalledWith({ name: 'Sư Tử Trắng', code: 'STTP2B' })
  })
})

describe('listProjects', () => {
  it('parses string-typed numerics and reproduces the Cellar Deck workbook progress', async () => {
    // Same shape PostgREST actually returns: numeric columns (weight,
    // total_area_m2, area_m2) serialise as strings; seq and other ints do not.
    // Cumulative-by-stage areas [5571, 5511, 2922.5, 2922.5, 0] and totalAreaM2
    // 6139 are the golden Cellar Deck fixture from domain/progress.test.ts,
    // where computeDeckProgress on this exact shape yields 0.599552044306890.
    // With one work at weight 1 holding the one deck at weight 1, the work
    // model collapses to that same per-deck value, so it is ground truth here
    // too, not invented.
    // Cell areas are the adjacent differences of the cumulative sequence: a
    // cell at stage 1 for 60 (5571-5511), one at stage 2 for 2588.5
    // (5511-2922.5), and one at stage 4 for 2922.5 (2922.5-0); no cell sits at
    // stage 3 or 5. Their sum, 5571, is deliberately less than
    // totalAreaM2 (6139) -- the leftover is deck area with no digitized cell --
    // so the test also pins that the denominator is total_area_m2, never a
    // sum of cell areas.
    routeProjects(
      [
          {
            id: 'proj1',
            name: 'BB1',
            code: 'BB1',
            works: [{
              id: 'w1', project_id: 'proj1', seq: 1, name: 'Công việc chính', kind: 'bays',
              weight: '1', counts: true, manual_progress: '0',
              work_decks: [{ deck_id: 'd1', weight: '1' }],
            }],
            decks: [
              {
                id: 'd1',
                seq: 1,
                code: 'CD',
                name: 'Cellar Deck',
                total_area_m2: '6139',
                deck_stages: [
                  { id: 's1', work_id: 'w1', deck_id: 'd1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: '0.25' },
                  { id: 's2', work_id: 'w1', deck_id: 'd1', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: '0.15' },
                  { id: 's3', work_id: 'w1', deck_id: 'd1', seq: 3, name: 'Coat 3', color: '#52c41a', weight: '0.35' },
                  { id: 's4', work_id: 'w1', deck_id: 'd1', seq: 4, name: 'Coat 4', color: '#1677ff', weight: '0.15' },
                  { id: 's5', work_id: 'w1', deck_id: 'd1', seq: 5, name: 'Tháo giáo', color: '#722ed1', weight: '0.1' },
                ],
                cells: [
                  { id: 'c1', code: 'C1', area_m2: '60' },
                  { id: 'c2', code: 'C2', area_m2: '2588.5' },
                  { id: 'c3', code: 'C3', area_m2: '2922.5' },
                ],
                cell_states: [
                  { cell_id: 'c1', work_id: 'w1', stage_id: 's1' },
                  { cell_id: 'c2', work_id: 'w1', stage_id: 's2' },
                  { cell_id: 'c3', work_id: 'w1', stage_id: 's4' },
                ],
              },
            ],
          },
      ],
    )

    const [row] = await listProjects()

    expect(row.deckCount).toBe(1)
    expect(row.totalAreaM2).toBe(6139)
    expect(row.progress).toBeCloseTo(0.599552044306890, 9)
  })
})

describe('deleteProject', () => {
  it('lists the drawings, deletes the project, then removes them in one call', async () => {
    // The paths have to be read BEFORE the row goes: the cascade takes the
    // decks with it, and with them the only record of which files are ours.
    const list = builder({ data: [{ image_path: 'p1/d1.png' }, { image_path: null }, { image_path: 'p1/d3.png' }] })
    const del = builder({ data: null })
    from.mockImplementationOnce(() => list)
    from.mockImplementationOnce(() => del)
    remove.mockResolvedValue({ data: [{ name: 'p1/d1.png' }, { name: 'p1/d3.png' }], error: null })

    const result = await deleteProject('p1')

    expect(from.mock.calls.map((c) => c[0])).toEqual(['decks', 'projects'])
    expect(list.eq).toHaveBeenCalledWith('project_id', 'p1')
    expect(del.delete).toHaveBeenCalled()
    expect(del.eq).toHaveBeenCalledWith('id', 'p1')
    expect(remove).toHaveBeenCalledWith(['p1/d1.png', 'p1/d3.png'])
    const deleteOrder = (del.delete as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]
    expect(remove.mock.invocationCallOrder[0]).toBeGreaterThan(deleteOrder)
    expect(result).toEqual({ drawingsRemoved: 2, drawingsTotal: 2 })
  })

  it('explains a delete refused by Vật tư data (23503, PRJ-3) and touches no storage', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ image_path: 'p1/d1.png' }] }))
    from.mockImplementationOnce(() =>
      builder({
        error: {
          code: '23503',
          message: 'update or delete on table "projects" violates foreign key constraint "vt_budget_lines_project_id_fkey" on table "vt_budget_lines"',
        },
      }),
    )

    await expect(deleteProject('p1')).rejects.toThrow(
      'Dự án đã có dữ liệu vật tư nên không xoá được. Hãy chuyển sang Ngưng ở mục Vật tư > Dự án.',
    )
    expect(remove).not.toHaveBeenCalled()
  })

  it('keeps the generic error for a 23503 that names no vt_ table', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ image_path: 'p1/d1.png' }] }))
    from.mockImplementationOnce(() =>
      builder({
        error: {
          code: '23503',
          message: 'update or delete on table "projects" violates foreign key constraint "other_project_id_fkey" on table "other"',
        },
      }),
    )

    await expect(deleteProject('p1')).rejects.toThrow(
      'update or delete on table "projects" violates foreign key constraint "other_project_id_fkey" on table "other"',
    )
    expect(remove).not.toHaveBeenCalled()
  })

  it('reads the vt_ table from details when the message does not name it', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() =>
      builder({
        error: {
          code: '23503',
          message: 'violates foreign key constraint',
          details: 'Key (id)=(p1) is still referenced from table "vt_issues".',
        },
      }),
    )

    await expect(deleteProject('p1')).rejects.toThrow(
      'Dự án đã có dữ liệu vật tư nên không xoá được. Hãy chuyển sang Ngưng ở mục Vật tư > Dự án.',
    )
  })

  it('explains a delete refused by a Gói thầu package (23503 on gt_packages, CR-22) and touches no storage', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ image_path: 'p1/d1.png' }] }))
    from.mockImplementationOnce(() =>
      builder({
        error: {
          code: '23503',
          message: 'update or delete on table "projects" violates foreign key constraint "gt_packages_project_id_fkey" on table "gt_packages"',
        },
      }),
    )

    await expect(deleteProject('p1')).rejects.toThrow(
      'Dự án đã có gói thầu nên không xoá được. Xoá các gói thầu của dự án ở mục Gói thầu trước.',
    )
    expect(remove).not.toHaveBeenCalled()
  })

  it('reads the gt_ table from details too, and keeps the vt_ message for Vật tư', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() =>
      builder({
        error: {
          code: '23503',
          message: 'violates foreign key constraint',
          details: 'Key (id)=(p1) is still referenced from table "gt_packages".',
        },
      }),
    )
    await expect(deleteProject('p1')).rejects.toThrow(PROJECT_HAS_GOITHAU_MESSAGE)
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() =>
      builder({ error: { code: '23503', message: 'violates foreign key constraint', details: 'still referenced from table "vt_issues".' } }),
    )
    await expect(deleteProject('p1')).rejects.toThrow(PROJECT_HAS_VATTU_MESSAGE)
  })

  it('never touches storage when the project delete is refused', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ image_path: 'p1/d1.png' }] }))
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
    await expect(deleteProject('p1')).rejects.toThrow('permission denied')
    expect(remove).not.toHaveBeenCalled()
  })

  it('reports drawings it could not remove instead of failing a delete that has happened', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ image_path: 'p1/d1.png' }, { image_path: 'p1/d2.png' }] }))
    from.mockImplementationOnce(() => builder({ data: null }))
    remove.mockResolvedValue({ data: null, error: { message: 'storage down' } })

    await expect(deleteProject('p1')).resolves.toEqual({ drawingsRemoved: 0, drawingsTotal: 2 })
  })

  it('removes nothing when no deck ever had a drawing', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ image_path: null }] }))
    from.mockImplementationOnce(() => builder({ data: null }))

    await expect(deleteProject('p1')).resolves.toEqual({ drawingsRemoved: 0, drawingsTotal: 0 })
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('layouts and paged bays in the project list (5.0.0, contract §4.6)', () => {
  const LAYOUT = (id: string, seq: number, imagePath: string | null, totalQty: string) => ({
    id, deck_id: 'd1', seq, name: `Bản vẽ ${seq}`, image_path: imagePath, image_w: 10, image_h: 10,
    drawing_name: null, drawing_page: null, total_qty: totalQty, qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null,
  })
  const PROJECT = {
    id: 'p1', name: 'BB1', code: 'BB1', active: true, manager: null, start_date: null, end_date: null,
    works: [{
      id: 'w1', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '1', counts: true, manual_progress: '0',
      work_decks: [{ deck_id: 'd1', weight: '1', work_layouts: [{ layout_id: 'L1', weight: '0.6' }, { layout_id: 'L2', weight: '0.4' }] }],
    }],
    decks: [{
      id: 'd1', seq: 1, code: 'MD', name: 'Main', total_area_m2: '2000', image_path: null,
      deck_stages: [{ id: 's1', work_id: 'w1', deck_id: 'd1', seq: 1, name: 'Sơn', color: '#111111', weight: '1' }],
      deck_layouts: [LAYOUT('L1', 1, null, '1000'), LAYOUT('L2', 2, 'p1/d1/L2.png', '1000')],
    }],
  }

  it('reads layouts and weights in the project read, the bays and states paged, and weighs the deck', async () => {
    const projects = builder({ data: [PROJECT] })
    const cells = builder({ data: [
      { id: 'c1', deck_id: 'd1', layout_id: 'L1', code: 'A', area_m2: '500' },
      { id: 'c2', deck_id: 'd1', layout_id: 'L2', code: 'A', area_m2: '800' },
    ] })
    const states = builder({ data: [
      { cell_id: 'c1', work_id: 'w1', deck_id: 'd1', stage_id: 's1' },
      { cell_id: 'c2', work_id: 'w1', deck_id: 'd1', stage_id: 's1' },
    ] })
    from.mockImplementation((table: string) => ({ projects, cells, cell_states: states } as Record<string, unknown>)[table])

    const [row] = await listProjects()

    const selected = String((projects.select as ReturnType<typeof vi.fn>).mock.calls[0][0])
    expect(selected).toContain('deck_layouts(')
    expect(selected).toContain('deck_stages(id, work_id, deck_id, layout_id, seq, name, color, weight)')
    expect(selected).toContain('work_layouts(layout_id, weight)')
    expect(selected).not.toContain('cells(')
    expect(selected).not.toContain('cell_states(')
    expect(cells.in).toHaveBeenCalledWith('deck_id', ['d1'])
    expect(cells.range).toHaveBeenCalledWith(0, 999)
    expect(states.in).toHaveBeenCalledWith('deck_id', ['d1'])
    expect(row.progress).toBeCloseTo(0.62, 12)
    expect(row.cellCount).toBe(2)
    expect(row.totalAreaM2).toBe(2000)
    // A deck drawn only on its second layout has a drawing; the legacy column is frozen.
    expect(row.decksWithDrawing).toBe(1)
  })

  it('deleteProject removes every layout\'s drawing too, each path once', async () => {
    const list = builder({ data: [
      { image_path: 'p1/d1.png', deck_layouts: [{ image_path: 'p1/d1.png' }, { image_path: 'p1/d1/L2.png' }] },
      { image_path: null, deck_layouts: [{ image_path: null }] },
    ] })
    from.mockImplementationOnce(() => list).mockImplementationOnce(() => builder({ data: null }))
    remove.mockResolvedValue({ data: [], error: null })

    expect(await deleteProject('p1')).toEqual({ drawingsRemoved: 2, drawingsTotal: 2 })
    expect(String((list.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('deck_layouts(image_path)')
    expect(remove).toHaveBeenCalledWith(['p1/d1.png', 'p1/d1/L2.png'])
  })
})
