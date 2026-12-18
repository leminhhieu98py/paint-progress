import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAN_ROW_CAP, clearStagePlanArea, listStagePlans, saveStagePlan } from './kpiApi'

const from = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { from } }))

/** The PostgREST builder shape: every method chains, awaiting resolves. */
function builder(result: { data?: unknown; error?: unknown }) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'insert', 'upsert', 'update', 'eq', 'in', 'order', 'limit', 'range']) {
    b[m] = vi.fn(() => b)
  }
  b.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve)
  return b
}

/** PostgREST-shaped rows: `numeric` arrives as a string, `date` as 'YYYY-MM-DD'. */
const ROWS = [
  {
    stage_id: 's1', work_id: 'w1', deck_id: 'd1', layout_id: 'L1',
    start_date: '2026-09-01', end_date: '2026-09-12', planned_area_m2: '3300.00',
    works: { name: 'Sơn' },
    deck_stages: { name: 'Công đoạn 1' },
  },
  {
    stage_id: 's2', work_id: 'w1', deck_id: 'd1', layout_id: 'L1',
    start_date: '2026-09-09', end_date: '2026-09-16', planned_area_m2: null,
    works: { name: 'Sơn' },
    deck_stages: { name: 'Công đoạn 2' },
  },
]

const WRITE = {
  stageId: 's1', workId: 'w1', deckId: 'd1', layoutId: 'L1',
  startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: 3300,
}

beforeEach(() => {
  from.mockReset()
})

describe('listStagePlans', () => {
  it("reads the project's windows and maps the numerics off their strings", async () => {
    const b = builder({ data: ROWS })
    from.mockReturnValue(b)

    const rows = await listStagePlans('p1')

    expect(from).toHaveBeenCalledWith('stage_plans')
    // Filtered through the embedded work, because stage_plans carries no
    // project_id -- a coat's project is its work's.
    expect(b.eq).toHaveBeenCalledWith('works.project_id', 'p1')
    expect(rows).toEqual([
      {
        stageId: 's1', workId: 'w1', deckId: 'd1', layoutId: 'L1', workName: 'Sơn', stageName: 'Công đoạn 1',
        startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: 3300,
      },
      {
        stageId: 's2', workId: 'w1', deckId: 'd1', layoutId: 'L1', workName: 'Sơn', stageName: 'Công đoạn 2',
        startDate: '2026-09-09', endDate: '2026-09-16', plannedAreaM2: null,
      },
    ])
  })

  it('keeps a stored zero as zero rather than turning it into null', async () => {
    // 0 is a deliberate override meaning "this coat plans no area"; null means
    // "compute it". Number('0.00') is 0, and a truthiness check anywhere on
    // this path would collapse the two.
    const b = builder({ data: [{ ...ROWS[0], planned_area_m2: '0.00' }] })
    from.mockReturnValue(b)
    expect((await listStagePlans('p1'))[0].plannedAreaM2).toBe(0)
  })

  it('returns an empty list for a project with no windows yet', async () => {
    from.mockReturnValue(builder({ data: null }))
    expect(await listStagePlans('p1')).toEqual([])
  })

  it("surfaces a PostgREST error as a thrown Error carrying the server's message", async () => {
    from.mockReturnValue(builder({ error: { message: 'permission denied for table stage_plans' } }))
    await expect(listStagePlans('p1')).rejects.toThrow('permission denied for table stage_plans')
  })

  it('reads by a total order, one page of PLAN_ROW_CAP at a time (CR5-25)', async () => {
    const b = builder({ data: ROWS })
    from.mockReturnValue(b)
    await listStagePlans('p1')
    // A plan is per (coat, layout) since 5.0.0: the key orders the page.
    expect(b.select).toHaveBeenCalledWith(expect.stringContaining('layout_id'))
    expect(b.order).toHaveBeenNthCalledWith(1, 'start_date', { ascending: true })
    expect(b.order).toHaveBeenNthCalledWith(2, 'stage_id', { ascending: true })
    expect(b.order).toHaveBeenNthCalledWith(3, 'layout_id', { ascending: true })
    expect(b.range).toHaveBeenCalledWith(0, PLAN_ROW_CAP - 1)
    expect(from).toHaveBeenCalledTimes(1)
  })

  it('pages past the 1000-row cap until a short page comes back, never a silent short list', async () => {
    const full = Array.from({ length: PLAN_ROW_CAP }, (_, i) => ({ ...ROWS[0], stage_id: `s${i}` }))
    const first = builder({ data: full })
    const second = builder({ data: [ROWS[1]] })
    const pages = [first, second]
    from.mockImplementation(() => pages.shift())
    const rows = await listStagePlans('p1')
    expect(rows).toHaveLength(PLAN_ROW_CAP + 1)
    expect(from).toHaveBeenCalledTimes(2)
    expect(first.range).toHaveBeenCalledWith(0, PLAN_ROW_CAP - 1)
    expect(second.range).toHaveBeenCalledWith(PLAN_ROW_CAP, 2 * PLAN_ROW_CAP - 1)
  })

  it('accepts a read one row short of the cap in one request', async () => {
    const nearly = Array.from({ length: PLAN_ROW_CAP - 1 }, (_, i) => ({ ...ROWS[0], stage_id: `s${i}` }))
    from.mockReturnValue(builder({ data: nearly }))
    expect(await listStagePlans('p1')).toHaveLength(PLAN_ROW_CAP - 1)
    expect(from).toHaveBeenCalledTimes(1)
  })
})

describe('saveStagePlan', () => {
  it('upserts one window on the coat, in snake_case', async () => {
    const b = builder({ data: [{ stage_id: 's1' }] })
    from.mockReturnValue(b)

    await saveStagePlan(WRITE)

    expect(from).toHaveBeenCalledWith('stage_plans')
    expect(b.upsert).toHaveBeenCalledWith(
      {
        stage_id: 's1', work_id: 'w1', deck_id: 'd1', layout_id: 'L1',
        start_date: '2026-09-01', end_date: '2026-09-12', planned_area_m2: 3300,
      },
      // One window per (coat, layout) since 0063 (CR5-3).
      { onConflict: 'stage_id,layout_id' },
    )
  })

  it('writes a null layout for a deck read without its layouts, on the same conflict key', async () => {
    // stage_plans_fill_layout (0063) fills the deck's only layout before the conflict check.
    const b = builder({ data: [{ stage_id: 's1' }] })
    from.mockReturnValue(b)
    await saveStagePlan({ ...WRITE, layoutId: null })
    const [payload, options] = (b.upsert as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(payload).toHaveProperty('layout_id', null)
    expect(options).toEqual({ onConflict: 'stage_id,layout_id' })
  })

  it('writes a null area rather than omitting the column', async () => {
    // Omitting it would leave a previous override in place on an update, so
    // "clear this back to computed" has to be an explicit null on the payload.
    const b = builder({ data: [{ stage_id: 's1' }] })
    from.mockReturnValue(b)

    await saveStagePlan({ ...WRITE, plannedAreaM2: null })

    const payload = (b.upsert as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(payload).toHaveProperty('planned_area_m2', null)
  })

  it('writes a typed zero as zero, not as null', async () => {
    const b = builder({ data: [{ stage_id: 's1' }] })
    from.mockReturnValue(b)

    await saveStagePlan({ ...WRITE, plannedAreaM2: 0 })

    const payload = (b.upsert as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(payload).toHaveProperty('planned_area_m2', 0)
  })

  it('refuses a window whose end is before its start, without writing', async () => {
    const b = builder({ data: [] })
    from.mockReturnValue(b)

    await expect(saveStagePlan({ ...WRITE, startDate: '2026-09-12', endDate: '2026-09-01' }))
      .rejects.toThrow(/ngày kết thúc/i)
    expect(from).not.toHaveBeenCalled()
  })

  it('accepts a same-day window', async () => {
    const b = builder({ data: [{ stage_id: 's1' }] })
    from.mockReturnValue(b)
    await expect(saveStagePlan({ ...WRITE, startDate: '2026-09-09', endDate: '2026-09-09' }))
      .resolves.toBeUndefined()
  })

  it('refuses a negative area, without writing', async () => {
    from.mockReturnValue(builder({ data: [] }))
    await expect(saveStagePlan({ ...WRITE, plannedAreaM2: -1 })).rejects.toThrow(/diện tích/i)
    expect(from).not.toHaveBeenCalled()
  })

  it("surfaces a PostgREST error as a thrown Error carrying the server's message", async () => {
    from.mockReturnValue(builder({ error: { message: 'new row violates row-level security policy' } }))
    await expect(saveStagePlan(WRITE)).rejects.toThrow('new row violates row-level security policy')
  })

  it('reports a write that RLS silently swallowed', async () => {
    // An UPDATE the policy hides returns zero rows and no error -- the shape
    // setWorkDeckDeadline already guards against. Reporting nothing here would
    // leave the admin looking at a saved-looking row that was never written.
    const b = builder({ data: [] })
    from.mockReturnValue(b)
    await expect(saveStagePlan(WRITE)).rejects.toThrow(/không lưu được/i)
    expect(b.select).toHaveBeenCalled()
  })
})

describe('clearStagePlanArea', () => {
  it('updates the area to null and nothing else', async () => {
    const b = builder({ data: [{ stage_id: 's1' }] })
    from.mockReturnValue(b)

    await clearStagePlanArea('s1', 'L1')

    expect(from).toHaveBeenCalledWith('stage_plans')
    // This layout's window only: the other layouts of the coat keep theirs.
    expect(b.eq).toHaveBeenCalledWith('layout_id', 'L1')
    // The payload carries null, not 0: RV5-23's "a cleared override returns
    // the row to the computed figure", and 0 would be an override of zero.
    expect(b.update).toHaveBeenCalledWith({ planned_area_m2: null })
    expect(b.eq).toHaveBeenCalledWith('stage_id', 's1')
    // The dates are the admin's and are not touched by clearing the area.
    const payload = (b.update as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(Object.keys(payload)).toEqual(['planned_area_m2'])
  })

  it('clears by the coat alone when the layout is not known (the deck\'s only one)', async () => {
    const b = builder({ data: [{ stage_id: 's1' }] })
    from.mockReturnValue(b)
    await clearStagePlanArea('s1', null)
    expect(b.eq).toHaveBeenCalledTimes(1)
    expect(b.eq).toHaveBeenCalledWith('stage_id', 's1')
    expect(b.update).toHaveBeenCalledWith({ planned_area_m2: null })
  })

  it("surfaces a PostgREST error as a thrown Error carrying the server's message", async () => {
    from.mockReturnValue(builder({ error: { message: 'permission denied for table stage_plans' } }))
    await expect(clearStagePlanArea('s1', 'L1')).rejects.toThrow('permission denied for table stage_plans')
  })

  it('reports a clear that matched no row', async () => {
    from.mockReturnValue(builder({ data: [] }))
    await expect(clearStagePlanArea('s1', 'L1')).rejects.toThrow(/không lưu được/i)
  })
})
