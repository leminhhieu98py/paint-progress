import { beforeEach, describe, expect, it, vi } from 'vitest'
import { summariseDeck } from '../domain/progress'
import { STATE_PAGE } from './progressApi'
import {
  listCoworkerNames, listDeckCells, listDeckStates, listDeckWorks, listProjectIndex,
  loadGsProject, loadGsProjectIdentity, setCellState, subscribeDeckStates,
  type GsRealtimeStatus,
} from './gsApi'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
const channel = vi.hoisted(() => vi.fn())
const removeChannel = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({
  supabase: { from, rpc, channel, removeChannel },
}))

/** The PostgREST builder shape: every method chains, and awaiting resolves to
 *  `{ data, error }` -- postgrest-js reports failure as a value, never a throw. */
function builder(result: { data?: unknown; error?: unknown }) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'insert', 'upsert', 'update', 'delete', 'eq', 'in', 'order', 'limit', 'range', 'single']) {
    b[m] = vi.fn(() => b)
  }
  b.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve)
  return b
}

interface Binding {
  event: string
  table: string
  filter?: string
  callback: (payload: Record<string, unknown>) => void
}

/**
 * A stand-in for a RealtimeChannel, modelling the constraints of the real one
 * that this module's correctness depends on:
 *
 * - `.on()` and `.subscribe()` return the channel, so a chained call sequence
 *   works. A double returning undefined would let a broken chain pass.
 * - a payload reaches ONLY the handlers registered for that table and that
 *   event. Without this, a test asserting "onCellChange was called" would pass
 *   against a subscription bound to the wrong event or the wrong table.
 * - a DELETE payload carries the removed row as `old` and leaves `new` empty,
 *   which is what the real service sends. A double that put the row in `new` for
 *   every event would let a DELETE handler reading `payload.new` pass here and
 *   throw on a tablet.
 * - the subscribe callback is invoked with the state strings the real client
 *   uses ('SUBSCRIBED' / 'CHANNEL_ERROR' / 'TIMED_OUT' / 'CLOSED'), never a
 *   boolean.
 * - `removeChannel` is asserted to receive this very object, so a cleanup that
 *   removes something else, or nothing, is visible.
 */
function fakeChannel() {
  const bindings: Binding[] = []
  let statusCallback: ((status: string) => void) | null = null
  const ch = {
    bindings,
    on(type: string, filter: Record<string, unknown>, callback: Binding['callback']) {
      expect(type).toBe('postgres_changes')
      bindings.push({
        event: String(filter.event),
        table: String(filter.table),
        filter: filter.filter as string | undefined,
        callback,
      })
      return ch
    },
    subscribe(callback: (status: string) => void) {
      statusCallback = callback
      return ch
    },
    deliver(event: string, table: string, row: Record<string, unknown>) {
      for (const b of bindings) {
        if (b.event !== event || b.table !== table) continue
        // The real payload shape, per event: a DELETE reports the removed row as
        // `old` and sends `new` as an empty object, INSERT and UPDATE the reverse.
        b.callback(event === 'DELETE' ? { old: row, new: {} } : { new: row, old: {} })
      }
    },
    setStatus(status: string) {
      statusCallback?.(status)
    },
  }
  return ch
}

beforeEach(() => {
  from.mockReset()
  channel.mockReset()
  removeChannel.mockReset()
})

/**
 * loadGsProject issues its three queries inside one Promise.all, in the order
 * they appear in that array: decks, then the project row, then the works with
 * the decks each holds.
 * `from` is mocked per call, so every test here has to queue all three.
 *
 * Stages are not among them: they are declared per deck now, and the GS screen
 * fetches the active deck's own set when the foreman picks one.
 */
const PROJECT_ROW = [{ id: 'p1', name: 'BlockB1_CPPTS' }]
/** Kept under its old name where a test only needs "the second read answered". */
const MEMBER = PROJECT_ROW
const workRow = (id: string, seq: number, deckIds: string[], over: Record<string, unknown> = {}) => ({
  id, project_id: 'p1', seq, name: `Công việc ${seq}`, kind: 'bays', weight: '0.5', counts: true, manual_progress: '0',
  quantity_label: 'Diện tích', unit: 'm²', work_decks: deckIds.map((deck_id) => ({ deck_id })), ...over,
})
/** One work holding these decks. */
const covering = (...deckIds: string[]) => [workRow('w1', 1, deckIds)]
const deckRow = (id: string, seq: number) => ({
  id, seq, name: id, code: id, image_path: null, image_w: null, image_h: null, total_area_m2: '10', area_source: 'guides',
})

describe('loadGsProject', () => {
  it('returns the project\'s decks', async () => {
    from.mockImplementationOnce(() => builder({
      data: [{
        id: 'd1', seq: 1, name: 'Cellar Deck', code: 'CD',
        image_path: 'p1/d1.png', image_w: 2000, image_h: 1600,
        total_area_m2: '6139.00', area_source: 'guides',
      }],
    }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: covering('d1') }))

    const project = await loadGsProject('p1')

    // Areas arrive from PostgREST as strings (numeric columns); a missing
    // Number() turns every later division into NaN or a concatenation, and NaN
    // renders as "NaN%" rather than throwing.
    expect(project.decks).toEqual([{
      id: 'd1', seq: 1, name: 'Cellar Deck', code: 'CD',
      imagePath: 'p1/d1.png', imageW: 2000, imageH: 1600,
      totalAreaM2: 6139, areaSource: 'guides',
    }])
    expect(project.isMember).toBe(true)
  })

  it('defaults a deck with no drawing yet to null image fields', async () => {
    from.mockImplementationOnce(() => builder({
      data: [{
        id: 'd2', seq: 2, name: 'Main Deck', code: 'MD',
        image_path: null, image_w: null, image_h: null,
        total_area_m2: '0', area_source: 'prorated',
      }],
    }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: covering('d2') }))

    const [deck] = (await loadGsProject('p1')).decks

    expect(deck.imagePath).toBeNull()
    expect(deck.imageW).toBeNull()
    expect(deck.imageH).toBeNull()
  })

  it('scopes the deck query to the project and orders by seq', async () => {
    const decks = builder({ data: [] })
    from.mockImplementationOnce(() => decks)
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: [] }))

    await loadGsProject('p1')

    // A missing project filter would show a foreman every project's decks --
    // RLS would still hide other projects' rows, so nothing would break loudly.
    expect(decks.eq).toHaveBeenCalledWith('project_id', 'p1')
    expect(decks.order).toHaveBeenCalledWith('seq')
  })

  it('reports membership in THIS project, asking whether the project row is readable', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    const project = builder({ data: PROJECT_ROW })
    from.mockImplementationOnce(() => project)
    from.mockImplementationOnce(() => builder({ data: [] }))

    expect((await loadGsProject('p1')).isMember).toBe(true)

    // Scoped to the project in the route, and read from `projects`, not from
    // `project_members`: since 0034 a viewer holds no membership row for the
    // projects it reads, so the row `projects_member_read` (via my_projects())
    // lets through is the one fact that means "this session may see this
    // project" for a GS and a viewer alike. Without the id filter the read
    // would return the caller's OTHER projects and every id would pass.
    expect(from).toHaveBeenCalledWith('projects')
    expect(from).not.toHaveBeenCalledWith('project_members')
    expect(project.eq).toHaveBeenCalledWith('id', 'p1')
  })

  it('names the project from the row it already reads, so the header needs no read of its own', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    const project = builder({ data: PROJECT_ROW })
    from.mockImplementationOnce(() => project)
    from.mockImplementationOnce(() => builder({ data: [] }))

    expect((await loadGsProject('p1')).name).toBe('BlockB1_CPPTS')
    expect(project.select).toHaveBeenCalledWith('id, name, project_members(all_works)')
  })

  it('reports no membership when RLS returns nothing, without erroring', async () => {
    // The deep-link case. RLS answers a non-member with zero rows and NO error
    // for both queries, so an empty project and a refusal are identical from the
    // outside -- this flag is the only thing that separates them.
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() => builder({ data: [] }))

    const project = await loadGsProject('p9')

    expect(project.isMember).toBe(false)
    expect(project.name).toBeNull()
    expect(project.decks).toEqual([])
  })

  it('throws when the deck query fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: [] }))
    await expect(loadGsProject('p1')).rejects.toThrow('permission denied')
  })

  it('throws when the membership query fails instead of reporting a refusal', async () => {
    // A dropped tether must not be reported as "you are not in this project":
    // that sends a foreman to find the administrator over a network fault, and
    // the administrator finds nothing wrong.
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() => builder({ error: { message: 'Failed to fetch' } }))
    from.mockImplementationOnce(() => builder({ data: [] }))
    await expect(loadGsProject('p1')).rejects.toThrow('Failed to fetch')
  })

  it('keeps only the decks this session may work on (Feedback Rv4)', async () => {
    // 0028 narrows works to my_works() but leaves `decks` project-wide,
    // so a foreman held to one work still saw a tab for every deck of the
    // project -- each opening on "Sàn này chưa được gán công việc nào".
    from.mockImplementationOnce(() => builder({
      data: [
        { id: 'd1', seq: 1, name: 'Mine', code: 'M1', image_path: null, image_w: null, image_h: null, total_area_m2: '10', area_source: 'guides' },
        { id: 'd2', seq: 2, name: 'Not mine', code: 'M2', image_path: null, image_w: null, image_h: null, total_area_m2: '20', area_source: 'guides' },
      ],
    }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    const works = builder({ data: covering('d1') })
    from.mockImplementationOnce(() => works)

    const project = await loadGsProject('p1')

    expect(from).toHaveBeenCalledWith('works')
    expect(String((works.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('work_decks(deck_id)')
    expect(project.decks.map((d) => d.code)).toEqual(['M1'])
  })

  it('shows no deck at all when the session holds no work here', async () => {
    from.mockImplementationOnce(() => builder({
      data: [{ id: 'd1', seq: 1, name: 'X', code: 'X', image_path: null, image_w: null, image_h: null, total_area_m2: '1', area_source: 'guides' }],
    }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: [] }))

    expect((await loadGsProject('p1')).decks).toEqual([])
  })

  it('returns every work of the project in seq order, manual and uncounted ones too, in no further request (R9B-WORK)', async () => {
    from.mockImplementationOnce(() => builder({ data: [deckRow('d1', 1), deckRow('d2', 2)] }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    const works = builder({ data: [
      workRow('w1', 1, [], { kind: 'manual', manual_progress: '0.35' }),
      workRow('w2', 2, ['d2'], { counts: false }),
      ...Array.from({ length: 10 }, (_, i) => workRow(`x${i}`, i + 3, ['d1', 'd2'])),
    ] })
    from.mockImplementationOnce(() => works)

    const project = await loadGsProject('p1')

    expect(from).toHaveBeenCalledTimes(3)
    expect(works.eq).toHaveBeenCalledWith('project_id', 'p1')
    expect(works.order).toHaveBeenCalledWith('seq')
    expect(project.works).toHaveLength(12)
    expect(project.works[0]).toMatchObject({ id: 'w1', kind: 'manual', manualProgress: 0.35, deckIds: [] })
    expect(project.works[1]).toMatchObject({ id: 'w2', counts: false, weight: 0.5, unit: 'm²', deckIds: ['d2'] })
  })

  it.each([
    ['a GS of every work', [{ ...PROJECT_ROW[0], project_members: [{ all_works: true }] }], false, ['d1', 'd2']],
    // RLS hides the works of the second deck from this one, so «in no work» would be a guess.
    ['a GS of some works', [{ ...PROJECT_ROW[0], project_members: [{ all_works: false }] }], false, ['d1']],
    ['a viewer, member of nothing', [{ ...PROJECT_ROW[0], project_members: [] }], true, ['d1', 'd2']],
    ['a GS whose membership row is missing', [{ ...PROJECT_ROW[0], project_members: [] }], false, ['d1']],
  ])('gives the decks in no work only to who reads every work: %s', async (_who, project, seesEveryWork, decks) => {
    from.mockImplementationOnce(() => builder({ data: [deckRow('d1', 1), deckRow('d2', 2)] }))
    from.mockImplementationOnce(() => builder({ data: project }))
    from.mockImplementationOnce(() => builder({ data: covering('d1') }))
    expect((await loadGsProject('p1', seesEveryWork)).decks.map((d) => d.id)).toEqual(decks)
  })

  it.each([
    ['who reads every work', true, ['d1', 'd2']],
    ['a GS of some works', false, ['d1']],
  ])('gives a manual work no deck, whatever rows its bays days left behind: %s', async (_who, seesEveryWork, decks) => {
    // d2 was only in the work that became «Nhập tay»: it is in none now.
    from.mockImplementationOnce(() => builder({ data: [deckRow('d1', 1), deckRow('d2', 2)] }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: [
      workRow('w1', 1, ['d1']), workRow('w2', 2, ['d1', 'd2'], { kind: 'manual', manual_progress: '0.35' }),
    ] }))
    const project = await loadGsProject('p1', seesEveryWork)
    expect(project.works.map((w) => w.deckIds)).toEqual([['d1'], []])
    expect(project.decks.map((d) => d.id)).toEqual(decks)
  })

  it('throws when the works read fails, rather than hiding every deck', async () => {
    // An empty list and a failed read look the same on screen -- "no decks" --
    // and one of them is a tether that dropped.
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ error: { message: 'mất kết nối' } }))

    await expect(loadGsProject('p1')).rejects.toThrow('mất kết nối')
  })
})

describe('listDeckCells', () => {
  it('returns a deck\'s cells as domain cells, geometry only', async () => {
    // Since 0024 a bay's position lives in cell_states, per work. Geometry
    // comes back not started; the screen lays the selected work's states over it.
    const stub = builder({
      data: [{
        id: 'c1', code: 'R1C1', x: '0.000000', y: '0.000000',
        w: '0.250000', h: '0.500000', area_m2: '148.000',
      }],
    })
    from.mockImplementationOnce(() => stub)

    expect(await listDeckCells('d1')).toEqual([{
      id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.25, h: 0.5, areaM2: 148, stageId: null, note: '',
    }])
    expect(stub.select).toHaveBeenCalledWith(expect.not.stringContaining('stage_id'))
  })

  it('scopes the query to the deck and orders by code', async () => {
    const stub = builder({ data: [] })
    from.mockImplementationOnce(() => stub)

    await listDeckCells('d1')

    expect(stub.eq).toHaveBeenCalledWith('deck_id', 'd1')
    expect(stub.order).toHaveBeenCalledWith('code')
  })

  it('throws when the query fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
    await expect(listDeckCells('d1')).rejects.toThrow('permission denied')
  })
})

describe('listCoworkerNames', () => {
  beforeEach(() => {
    rpc.mockReset()
    from.mockReset()
  })

  it('asks the database for the names a tablet may see, not the profiles table', async () => {
    // profiles is admin-only plus the caller's own row. A GS reading it
    // directly gets nobody; the definer function hands back id and full name
    // for co-members and admins, and nothing else about them.
    rpc.mockResolvedValue({
      data: [
        { id: 'u1', full_name: 'Lê Trung Hiếu' },
        { id: 'a1', full_name: 'Đoàn Công Linh' },
      ],
      error: null,
    })

    const names = await listCoworkerNames()

    expect(rpc).toHaveBeenCalledWith('coworker_names')
    expect(from).not.toHaveBeenCalled()
    expect(names).toEqual({ u1: 'Lê Trung Hiếu', a1: 'Đoàn Công Linh' })
  })

  it('returns an empty map when the database returns nothing', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await listCoworkerNames()).toEqual({})
  })

  it('reports a failed read rather than an empty map', async () => {
    // An empty map and a failed read render the same -- "Không rõ người ghi"
    // on every note. The caller decides to swallow that, not this function.
    rpc.mockResolvedValue({ data: null, error: { message: 'mất kết nối' } })
    await expect(listCoworkerNames()).rejects.toThrow('mất kết nối')
  })
})

describe('loadGsProjectIdentity', () => {
  beforeEach(() => {
    from.mockReset()
  })

  it('reads the project code and name the export file is named after', async () => {
    const b = builder({ data: [{ code: 'BB1', name: 'BlockB1_CPPTS' }] })
    from.mockImplementation(() => b)

    const project = await loadGsProjectIdentity('p1')

    expect(from).toHaveBeenCalledWith('projects')
    expect(b.eq).toHaveBeenCalledWith('id', 'p1')
    expect(project).toEqual({ code: 'BB1', name: 'BlockB1_CPPTS' })
  })

  it('throws when RLS returns nothing, since a nameless file is not a report', async () => {
    from.mockImplementation(() => builder({ data: [] }))
    await expect(loadGsProjectIdentity('p9')).rejects.toThrow(/dự án/i)
  })

  it('throws when the read fails', async () => {
    from.mockImplementation(() => builder({ error: { message: 'mất kết nối' } }))
    await expect(loadGsProjectIdentity('p1')).rejects.toThrow('mất kết nối')
  })
})

describe('listDeckStates', () => {
  it('indexes a deck\'s states by work, then by bay', async () => {
    const stub = builder({
      data: [
        { cell_id: 'c1', work_id: 'wA', stage_id: 'a1', note: 'ẩm' },
        { cell_id: 'c1', work_id: 'wB', stage_id: null, note: '' },
        { cell_id: 'c2', work_id: 'wA', stage_id: null, note: null },
      ],
    })
    from.mockImplementationOnce(() => stub)

    const states = await listDeckStates('d1')

    expect(from).toHaveBeenCalledWith('cell_states')
    // Through the shared pager, so the filter is `in` on a one-element list.
    expect(stub.in).toHaveBeenCalledWith('deck_id', ['d1'])
    expect(states).toEqual({
      wA: { c1: { stageId: 'a1', note: 'ẩm' }, c2: { stageId: null, note: '' } },
      wB: { c1: { stageId: null, note: '' } },
    })
  })

  it('pages one deck past the 1000-row cap: the tablet reads bays times works, not bays', async () => {
    // RV5-03. A deck of 241 bays in five works is 1205 rows, so the field
    // screen's own read can be truncated exactly like the project rollup's.
    const pad = Array.from({ length: STATE_PAGE }, (_, i) => ({
      cell_id: `pad-${i}`, work_id: 'wA', stage_id: null, note: '',
    }))
    const first = builder({ data: pad })
    const second = builder({ data: [{ cell_id: 'c1', work_id: 'wA', stage_id: 'a1', note: 'ẩm' }] })
    const pages = [first, second]
    from.mockImplementation(() => pages.shift())

    const states = await listDeckStates('d1')

    expect(pages).toHaveLength(0)
    expect(first.range).toHaveBeenCalledWith(0, STATE_PAGE - 1)
    expect(second.range).toHaveBeenCalledWith(STATE_PAGE, 2 * STATE_PAGE - 1)
    expect(first.order).toHaveBeenCalledWith('cell_id', { ascending: true })
    expect(first.order).toHaveBeenCalledWith('work_id', { ascending: true })
    expect(states.wA.c1).toEqual({ stageId: 'a1', note: 'ẩm' })
  })

  it('throws when the read fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
    await expect(listDeckStates('d1')).rejects.toThrow('permission denied')
  })
})

describe('listDeckWorks', () => {
  it('lists the bays works a deck is part of, in seq order, each with its coats for this deck', async () => {
    const wd = builder({
      data: [
        { work_id: 'wB', weight: '1', works: { id: 'wB', project_id: 'p1', seq: 2, name: 'Tháo giáo', kind: 'bays', weight: '0.35', counts: true, manual_progress: '0' } },
        { work_id: 'wA', weight: '0.6', works: { id: 'wA', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '0.35', counts: true, manual_progress: '0' } },
      ],
    })
    const stages = builder({
      data: [
        { id: 'a2', work_id: 'wA', seq: 2, name: 'Coat 2', color: '#222222', weight: '0.5' },
        { id: 'b1', work_id: 'wB', seq: 1, name: 'Tháo giáo lửng', color: '#333333', weight: '1' },
        { id: 'a1', work_id: 'wA', seq: 1, name: 'Coat 1', color: '#111111', weight: '0.5' },
      ],
    })
    from.mockImplementationOnce(() => wd).mockImplementationOnce(() => stages)

    const works = await listDeckWorks('d1')

    expect(from.mock.calls.map((c) => c[0])).toEqual(['work_decks', 'deck_stages'])
    expect(wd.eq).toHaveBeenCalledWith('deck_id', 'd1')
    expect(stages.eq).toHaveBeenCalledWith('deck_id', 'd1')
    expect(works.map((w) => [w.work.id, w.weight, w.stages.map((s) => s.id)])).toEqual([
      ['wA', 0.6, ['a1', 'a2']],
      ['wB', 1, ['b1']],
    ])
    expect(works[0].work).toMatchObject({ name: 'Sơn', kind: 'bays', weight: 0.35, counts: true })
  })

  it('gives each drawing its own coats, and the deck the rows grouped by the drawing weights (0065)', async () => {
    const wd = builder({
      data: [{
        work_id: 'wA', weight: '1',
        works: { id: 'wA', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '1', counts: true, manual_progress: '0' },
        work_layouts: [
          { layout_id: 'L2', weight: '0.75', deck_layouts: { seq: 2 } }, { layout_id: 'L1', weight: '0.25', deck_layouts: { seq: 1 } },
        ],
      }],
    })
    const row = (id: string, layoutId: string, seq: number, name: string, weight: string) =>
      ({ id, work_id: 'wA', layout_id: layoutId, seq, name, color: '#111111', weight })
    const stages = builder({
      data: [row('a2', 'L2', 1, 'A', '0.5'), row('a1', 'L1', 1, 'A', '0.6'), row('c2', 'L2', 2, 'C', '0.5'), row('b1', 'L1', 2, 'B', '0.4')],
    })
    from.mockImplementationOnce(() => wd).mockImplementationOnce(() => stages)

    const [w] = await listDeckWorks('d1')

    expect((stages.select as ReturnType<typeof vi.fn>).mock.calls[0][0]).toContain('layout_id')
    expect([...w.layoutStages!].map(([id, list]) => [id, list.map((s) => s.id)])).toEqual([['L1', ['a1', 'b1']], ['L2', ['a2', 'c2']]])
    expect(w.stages.map((s) => s.id)).toEqual(['a1', 'b1', 'c2'])
    expect(w.stages[0].weight).toBeCloseTo(0.525, 12)
  })

  it('has no lists per drawing on a deck with one drawing', async () => {
    from.mockImplementationOnce(() => builder({
      data: [{
        work_id: 'wA', weight: '1',
        works: { id: 'wA', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '1', counts: true, manual_progress: '0' },
        work_layouts: [{ layout_id: 'L1', weight: '1', deck_layouts: { seq: 1 } }],
      }],
    })).mockImplementationOnce(() => builder({
      data: [{ id: 'a1', work_id: 'wA', layout_id: 'L1', seq: 1, name: 'A', color: '#111111', weight: '1' }],
    }))
    const [w] = await listDeckWorks('d1')
    expect(w.layoutStages).toBeUndefined()
    expect(w.stages).toEqual([{ id: 'a1', seq: 1, name: 'A', color: '#111111', weight: 1, layoutId: 'L1' }])
  })

  it('is empty for a deck in no work', async () => {
    from.mockImplementationOnce(() => builder({ data: [] })).mockImplementationOnce(() => builder({ data: [] }))
    expect(await listDeckWorks('d1')).toEqual([])
  })
})

describe('listProjectIndex', () => {
  it('builds each deck\'s work models from three reads, scoped to that deck', async () => {
    // works (+work_decks), decks (+cells, +deck_stages), cell_states: what the
    // tab labels need to read P_d for every deck of the project.
    const works = builder({
      data: [{ id: 'wA', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '1', counts: true, manual_progress: '0',
        work_decks: [{ deck_id: 'd1', weight: '0.5' }, { deck_id: 'd2', weight: '0.5' }] }],
    })
    const decks = builder({
      data: [
        { id: 'd1', seq: 1, code: 'CD', name: 'Cellar', total_area_m2: '100', cells: [{ id: 'c1', code: 'R1C1', area_m2: '100' }],
          deck_stages: [{ id: 'a1', work_id: 'wA', deck_id: 'd1', seq: 1, name: 'Coat 1', color: '#111111', weight: '1' }] },
        { id: 'd2', seq: 2, code: 'MD', name: 'Main', total_area_m2: '100', cells: [], deck_stages: [] },
      ],
    })
    const states = builder({ data: [{ cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: 'a1', note: '' }] })
    // 5.0.0: the bays come from their own paged read (T7), not the deck embed.
    const cells = builder({ data: [{ id: 'c1', deck_id: 'd1', code: 'R1C1', area_m2: '100' }] })
    from.mockImplementationOnce(() => works).mockImplementationOnce(() => decks)
      .mockImplementationOnce(() => cells).mockImplementationOnce(() => states)

    const index = await listProjectIndex('p1', ['d1', 'd2'])

    expect(from.mock.calls.map((c) => c[0])).toEqual(['works', 'decks', 'cells', 'cell_states'])
    expect(works.eq).toHaveBeenCalledWith('project_id', 'p1')
    expect(decks.in).toHaveBeenCalledWith('id', ['d1', 'd2'])
    expect(states.in).toHaveBeenCalledWith('deck_id', ['d1', 'd2'])
    // Each deck sees only itself inside every work, so summariseDeck reads the
    // right D and the right cells.
    expect(index.d1[0].decks.map((d) => d.deck.id)).toEqual(['d1'])
    expect(index.d1[0].decks[0].deck.cells[0]).toMatchObject({ id: 'c1', stageId: 'a1' })
    expect(index.d2[0].decks.map((d) => d.deck.id)).toEqual(['d2'])
    expect(index.d1[0].work.weight).toBe(1)
  })

  it('pages the state read, so a deck tab whose rows fall past the cap is not labelled 0%', async () => {
    // Feedback Rv5, item 2, on the field screen: the tab strip reads every bay
    // state of the project in one go, and the project has more than 1000.
    const works = builder({
      data: [{ id: 'wA', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '1', counts: true, manual_progress: '0',
        work_decks: [{ deck_id: 'd1', weight: '1' }] }],
    })
    const decks = builder({
      data: [{ id: 'd1', seq: 1, code: 'CD', name: 'Cellar', total_area_m2: '100', cells: [{ id: 'c1', code: 'R1C1', area_m2: '100' }],
        deck_stages: [{ id: 'a1', work_id: 'wA', deck_id: 'd1', seq: 1, name: 'Coat 1', color: '#111111', weight: '1' }] }],
    })
    const pad = Array.from({ length: STATE_PAGE }, (_, i) => ({
      cell_id: `pad-${i}`, work_id: 'wA', deck_id: 'd1', stage_id: null, note: '',
    }))
    const pages = [
      builder({ data: pad }),
      builder({ data: [{ cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: 'a1', note: '' }] }),
    ]
    from.mockImplementation((table: string) => {
      if (table === 'works') return works
      if (table === 'decks') return decks
      if (table === 'cells') return builder({ data: [{ id: 'c1', deck_id: 'd1', code: 'R1C1', area_m2: '100' }] })
      if (table === 'cell_states') return pages.shift()
      throw new Error(`unexpected table ${table}`)
    })

    const index = await listProjectIndex('p1', ['d1'])

    expect(pages).toHaveLength(0)
    // The only real state is in page two: unpaged, this tab reads 0%.
    expect(index.d1[0].decks[0].deck.cells[0]).toMatchObject({ id: 'c1', stageId: 'a1' })
  })

  it('gives a deck with no works an entry, not a hole', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
      .mockImplementationOnce(() => builder({ data: [{ id: 'd9', seq: 1, code: 'X', name: 'X', total_area_m2: '0', cells: [], deck_stages: [] }] }))
      .mockImplementationOnce(() => builder({ data: [] }))
      .mockImplementationOnce(() => builder({ data: [] }))
    expect(await listProjectIndex('p1', ['d9'])).toEqual({ d9: [] })
  })

  it('asks for nothing when there are no decks', async () => {
    expect(await listProjectIndex('p1', [])).toEqual({})
    expect(from).not.toHaveBeenCalled()
  })
})

describe('layouts on the field screen (5.0.0, contract §4.6)', () => {
  const LAYOUT = (id: string, seq: number, extra: Record<string, unknown> = {}) => ({
    id, deck_id: 'd1', seq, name: `Bản vẽ ${seq}`, image_path: `p1/d1/${id}.png`, image_w: 100, image_h: 80,
    drawing_name: null, drawing_page: null, total_qty: '1000', qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null, ...extra,
  })

  it('loadGsProject reads each deck\'s layouts and this session\'s weights in the deck read', async () => {
    const decks = builder({
      data: [{
        id: 'd1', seq: 1, name: 'Main', code: 'MD', image_path: null, image_w: null, image_h: null,
        total_area_m2: '2000', area_source: 'guides',
        deck_layouts: [
          LAYOUT('L2', 2, { gs_edit: true, gs_ceiling_qty: '500', work_layouts: [{ work_id: 'w1', weight: '0.4' }] }),
          LAYOUT('L1', 1, { work_layouts: [{ work_id: 'w1', weight: '0.6' }] }),
        ],
      }],
    })
    from.mockImplementationOnce(() => decks)
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: covering('d1') }))
    // L2 is GS-drawn: its denominator is the sum of its bays, read paged.
    const gsCells = builder({ data: [
      { id: 'c1', deck_id: 'd1', layout_id: 'L2', area_m2: '300.25' },
      { id: 'c2', deck_id: 'd1', layout_id: 'L2', area_m2: '0.1' },
    ] })
    from.mockImplementationOnce(() => gsCells)

    const project = await loadGsProject('p1')

    expect(gsCells.in).toHaveBeenCalledWith('layout_id', ['L2'])
    expect(gsCells.range).toHaveBeenCalledWith(0, 999)
    // Σ D_L: L1 admin total 1.000 + L2 Σ bays 300,35 (3 decimals), not the stored 2.000.
    expect(project.decks[0].totalAreaM2).toBe(1300.35)
    const selected = String((decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0])
    expect(selected).toContain('deck_layouts(')
    expect(selected).toContain('work_layouts(work_id, weight)')
    expect(project.decks[0].layouts?.map((l) => [l.id, l.seq, l.gsEdit, l.gsCeilingQty]))
      .toEqual([['L1', 1, false, null], ['L2', 2, true, 500]])
    expect(project.decks[0].layouts?.[0]).not.toHaveProperty('work_layouts')
    expect(project.layoutWeights).toEqual([
      { workId: 'w1', deckId: 'd1', layoutId: 'L2', weight: 0.4 },
      { workId: 'w1', deckId: 'd1', layoutId: 'L1', weight: 0.6 },
    ])
  })

  it('loadGsProject reads no bays when no layout is GS-drawn, the total then Σ admin totals', async () => {
    from.mockImplementationOnce(() => builder({ data: [{
      id: 'd1', seq: 1, name: 'Main', code: 'MD', image_path: null, image_w: null, image_h: null,
      total_area_m2: '1500.00', area_source: 'guides', deck_layouts: [LAYOUT('L1', 1, { total_qty: '0.2' }), LAYOUT('L2', 2, { total_qty: '0.1' })],
    }] }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: covering('d1') }))

    const project = await loadGsProject('p1')

    expect(from).toHaveBeenCalledTimes(3)
    // 0,2 + 0,1 in floating point is 0,30000000000000004; kept at 3 decimals.
    expect(project.decks[0].totalAreaM2).toBe(0.3)
  })

  it('loadGsProject reads the bays of 250 GS-drawn layouts in 3 requests of at most 100 ids', async () => {
    const layouts = Array.from({ length: 250 }, (_, i) => LAYOUT(`G${i}`, i + 1, { gs_edit: true, gs_ceiling_qty: '10' }))
    from.mockImplementationOnce(() => builder({ data: [{
      id: 'd1', seq: 1, name: 'Main', code: 'MD', image_path: null, image_w: null, image_h: null,
      total_area_m2: '0', area_source: 'guides', deck_layouts: layouts,
    }] }))
    from.mockImplementationOnce(() => builder({ data: MEMBER }))
    from.mockImplementationOnce(() => builder({ data: covering('d1') }))
    const reads = [
      builder({ data: [{ id: 'c1', deck_id: 'd1', layout_id: 'G0', area_m2: '2' }] }),
      builder({ data: [] }),
      builder({ data: [{ id: 'c2', deck_id: 'd1', layout_id: 'G249', area_m2: '3' }] }),
    ]
    for (const r of reads) from.mockImplementationOnce(() => r)

    const project = await loadGsProject('p1')

    expect(from).toHaveBeenCalledTimes(6)
    expect(reads.map((r) => ((r.in as ReturnType<typeof vi.fn>).mock.calls[0][1] as string[]).length)).toEqual([100, 100, 50])
    expect(project.decks[0].totalAreaM2).toBe(5)
  })

  it('listDeckCells pages the deck\'s bays by (code, id) and carries their layout', async () => {
    const pad = Array.from({ length: 1000 }, (_, i) => ({
      id: `p${i}`, code: `P${i}`, x: '0', y: '0', w: '0.1', h: '0.1', area_m2: '1', layout_id: 'L1', qty_manual: false,
    }))
    const first = builder({ data: pad })
    const second = builder({ data: [{ id: 'c9', code: 'Z', x: '0', y: '0', w: '0.1', h: '0.1', area_m2: '2', layout_id: 'L2', qty_manual: true }] })
    from.mockImplementationOnce(() => first).mockImplementationOnce(() => second)

    const cells = await listDeckCells('d1')

    expect(cells).toHaveLength(1001)
    expect(cells[1000]).toEqual({
      id: 'c9', code: 'Z', x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 2, stageId: null, note: '', layoutId: 'L2', qtyManual: true,
    })
    expect(first.order).toHaveBeenCalledWith('id')
    expect(first.range).toHaveBeenCalledWith(0, 999)
    expect(second.range).toHaveBeenCalledWith(1000, 1999)
    expect(String((first.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('layout_id')
  })

  it('listProjectIndex weighs each deck by its layouts and this work\'s weights', async () => {
    const works = builder({
      data: [{ id: 'wA', project_id: 'p1', seq: 1, name: 'Sơn', kind: 'bays', weight: '1', counts: true, manual_progress: '0',
        work_decks: [{ deck_id: 'd1', weight: '1', work_layouts: [{ layout_id: 'L1', weight: '0.6' }, { layout_id: 'L2', weight: '0.4' }] }] }],
    })
    const decks = builder({
      data: [{ id: 'd1', seq: 1, code: 'MD', name: 'Main', total_area_m2: '2000', deck_layouts: [LAYOUT('L1', 1), LAYOUT('L2', 2)],
        deck_stages: [{ id: 'a1', work_id: 'wA', deck_id: 'd1', seq: 1, name: 'Sơn', color: '#111111', weight: '1' }] }],
    })
    const cells = builder({ data: [
      { id: 'c1', deck_id: 'd1', layout_id: 'L1', code: 'A', area_m2: '500' },
      { id: 'c2', deck_id: 'd1', layout_id: 'L2', code: 'A', area_m2: '800' },
    ] })
    const states = builder({ data: [
      { cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: 'a1', note: '' },
      { cell_id: 'c2', work_id: 'wA', deck_id: 'd1', stage_id: 'a1', note: '' },
    ] })
    from.mockImplementationOnce(() => works).mockImplementationOnce(() => decks)
      .mockImplementationOnce(() => cells).mockImplementationOnce(() => states)

    const index = await listProjectIndex('p1', ['d1'])

    expect(String((works.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('work_layouts(layout_id, weight)')
    expect(String((decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).not.toContain('cells(')
    expect(String((decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0]))
      .toContain('deck_stages(id, work_id, deck_id, layout_id, seq, name, color, weight)')
    expect(cells.in).toHaveBeenCalledWith('deck_id', ['d1'])
    expect(summariseDeck('d1', index.d1).progress).toBeCloseTo(0.62, 12)
  })

  it('carries the layout of a bay delivered by realtime', () => {
    const ch = fakeChannel()
    channel.mockReturnValue(ch)
    const onCellChange = vi.fn()
    subscribeDeckStates('d1', { onStateChange: vi.fn(), onCellChange, onCellDelete: vi.fn(), onStatus: vi.fn() })
    ch.deliver('INSERT', 'cells', { id: 'c1', code: 'A', x: 0, y: 0, w: 0.1, h: 0.1, area_m2: '3', layout_id: 'L2', qty_manual: true })
    expect(onCellChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', layoutId: 'L2', qtyManual: true }))
  })
})

describe('setCellState', () => {
  it('upserts stage_id and note for the (bay, work), naming the deck, and nothing else', async () => {
    // The load-bearing assertion: cell_states_assert_gs_write rejects the
    // WHOLE write if any other column differs, and deck_id is what the RLS
    // policies and the realtime filter read. The key set is asserted, not
    // just the values.
    const stub = builder({ data: [{ cell_id: 'c1' }] })
    from.mockImplementationOnce(() => stub)

    await setCellState('c1', 'wA', 'd1', 's3', 'Bề mặt còn ẩm')

    expect(from).toHaveBeenCalledWith('cell_states')
    expect(stub.upsert).toHaveBeenCalledWith(
      {
        cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: 's3', note: 'Bề mặt còn ẩm',
        lead_name: '', painter_name: '', work_hours: null, waste_hours: null,
        waste_reason: '', waste_order: '',
      },
      { onConflict: 'cell_id,work_id' },
    )
    const payload = (stub.upsert as ReturnType<typeof vi.fn>).mock.calls[0][0] as object
    expect(Object.keys(payload).sort()).toEqual([
      'cell_id', 'deck_id', 'lead_name', 'note', 'painter_name', 'stage_id',
      'waste_hours', 'waste_order', 'waste_reason', 'work_hours', 'work_id',
    ])
    expect(stub.select).toHaveBeenCalledWith('cell_id')
  })

  it('sends an empty note and no effort by default, so a stage change clears the last ones', async () => {
    const stub = builder({ data: [{ cell_id: 'c1' }] })
    from.mockImplementationOnce(() => stub)
    await setCellState('c1', 'wA', 'd1', null)
    expect(stub.upsert).toHaveBeenCalledWith(
      {
        cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: null, note: '',
        lead_name: '', painter_name: '', work_hours: null, waste_hours: null,
        waste_reason: '', waste_order: '',
      },
      { onConflict: 'cell_id,work_id' },
    )
  })

  it('carries the effort in the same statement as the stage (0030)', async () => {
    // The guard refuses effort that moves without the stage, so it has to
    // travel in this one upsert; the trigger copies it onto the event.
    const stub = builder({ data: [{ cell_id: 'c1' }] })
    from.mockImplementationOnce(() => stub)
    await setCellState('c1', 'wA', 'd1', 's3', '', {
      leadName: 'Tổ 1', painterName: 'Nam', workHours: 3.5, wasteHours: 0.5, wasteReason: 'Chờ vật tư', wasteOrder: 'LSX-1',
    })
    expect(stub.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_id: 's3', lead_name: 'Tổ 1', painter_name: 'Nam', work_hours: 3.5, waste_hours: 0.5,
        waste_reason: 'Chờ vật tư', waste_order: 'LSX-1',
      }),
      { onConflict: 'cell_id,work_id' },
    )
  })

  it('throws when the write matched nothing, rather than reporting a phantom success', async () => {
    // PostgREST answers a filtered-out upsert with no error and no rows.
    from.mockImplementationOnce(() => builder({ data: [] }))
    await expect(setCellState('c1', 'wA', 'd1', 's3')).rejects.toThrow(/not updated/)
  })

  it('throws on a refused write', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'only stage_id and note may be changed by a non-admin' } }))
    await expect(setCellState('c1', 'wA', 'd1', 's3')).rejects.toThrow('non-admin')
  })
})

describe('subscribeDeckStates', () => {
  it('opens a channel of its own on every call, so a re-subscribe never reuses a channel still subscribed', () => {
    // supabase.channel(topic) hands back the existing channel for a topic it
    // still holds, and removeChannel finishes asynchronously: a second
    // subscription to the same deck under the same topic then binds callbacks
    // after subscribe() and throws (the admin deck screen crashed this way).
    channel.mockImplementation(() => fakeChannel())
    const handlers = { onStateChange: vi.fn(), onCellChange: vi.fn(), onCellDelete: vi.fn(), onStatus: vi.fn() }

    subscribeDeckStates('d1', handlers)
    subscribeDeckStates('d1', handlers)

    const topics = channel.mock.calls.map((c) => c[0] as string)
    expect(topics).toHaveLength(2)
    expect(new Set(topics).size).toBe(2)
    for (const t of topics) expect(t).toMatch(/^gs-states-d1-\d+$/)
  })

  it('subscribes to one deck\'s states, plus the deck\'s cell deletions, on its own channel', () => {
    const ch = fakeChannel()
    channel.mockReturnValue(ch)

    subscribeDeckStates('d1', { onStateChange: vi.fn(), onCellChange: vi.fn(), onCellDelete: vi.fn(), onStatus: vi.fn() })

    expect(channel).toHaveBeenCalledWith(expect.stringMatching(/^gs-states-d1-\d+$/))
    // States from cell_states; the mesh under them still from cells, because a
    // merge in the deck editor reshapes the survivor (UPDATE) and removes the
    // absorbed bays (DELETE), and a new bay (INSERT) has to be there before its
    // first state can land on it.
    expect(ch.bindings.map((b) => [b.event, b.table])).toEqual([
      ['INSERT', 'cell_states'], ['UPDATE', 'cell_states'],
      ['INSERT', 'cells'], ['UPDATE', 'cells'], ['DELETE', 'cells'],
    ])
    for (const binding of ch.bindings) expect(binding.filter).toBe('deck_id=eq.d1')
  })

  it('reports a state change as the (bay, work) it is about', () => {
    const ch = fakeChannel()
    channel.mockReturnValue(ch)
    const onStateChange = vi.fn()

    subscribeDeckStates('d1', { onStateChange, onCellChange: vi.fn(), onCellDelete: vi.fn(), onStatus: vi.fn() })
    ch.deliver('UPDATE', 'cell_states', {
      cell_id: 'c1', work_id: 'wA', deck_id: 'd1', stage_id: 's4', note: 'x',
      updated_at: '2026-09-02T00:00:00Z', updated_by: 'u1',
    })
    ch.deliver('INSERT', 'cell_states', { cell_id: 'c2', work_id: 'wA', deck_id: 'd1', stage_id: null, note: null })

    expect(onStateChange).toHaveBeenNthCalledWith(1, { cellId: 'c1', workId: 'wA', stageId: 's4', note: 'x' })
    expect(onStateChange).toHaveBeenNthCalledWith(2, { cellId: 'c2', workId: 'wA', stageId: null, note: '' })
  })

  it('reports a bay added or reshaped as geometry only, never as a state', () => {
    const ch = fakeChannel()
    channel.mockReturnValue(ch)
    const onCellChange = vi.fn()
    const onStateChange = vi.fn()

    subscribeDeckStates('d1', { onStateChange, onCellChange, onCellDelete: vi.fn(), onStatus: vi.fn() })
    ch.deliver('UPDATE', 'cells', {
      id: 'c1', deck_id: 'd1', code: 'R1C1', x: '0', y: '0', w: '1', h: '0.5', area_m2: '500.000',
    })

    expect(onCellChange).toHaveBeenCalledWith({
      id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 0.5, areaM2: 500, stageId: null, note: '',
    })
    expect(onStateChange).not.toHaveBeenCalled()
  })

  it('reports a deleted cell by id, from the old record', () => {
    const ch = fakeChannel()
    channel.mockReturnValue(ch)
    const onCellDelete = vi.fn()

    subscribeDeckStates('d1', { onStateChange: vi.fn(), onCellChange: vi.fn(), onCellDelete, onStatus: vi.fn() })
    ch.deliver('DELETE', 'cells', { id: 'c7', deck_id: 'd1' })

    expect(onCellDelete).toHaveBeenCalledWith('c7')
  })

  it('maps the subscribe status and removes its own channel on unsubscribe', () => {
    const ch = fakeChannel()
    channel.mockReturnValue(ch)
    const onStatus = vi.fn<(s: GsRealtimeStatus) => void>()

    const unsubscribe = subscribeDeckStates('d1', { onStateChange: vi.fn(), onCellChange: vi.fn(), onCellDelete: vi.fn(), onStatus })
    ch.setStatus('SUBSCRIBED')
    ch.setStatus('CHANNEL_ERROR')
    expect(onStatus.mock.calls.map((c) => c[0])).toEqual(['subscribed', 'disconnected'])

    unsubscribe()
    expect(removeChannel).toHaveBeenCalledWith(ch)
  })
})

describe('bays drawn free (R9B-SHAPE)', () => {
  const poly = [[0.1, 0.1], [0.5, 0.1], [0.1, 0.5]]
  const ROW = { id: 'c1', code: 'X1', x: '0.1', y: '0.1', w: '0.4', h: '0.4', area_m2: '1' }

  it('are read with their corners', async () => {
    const stub = builder({ data: [{ ...ROW, poly }] })
    from.mockImplementationOnce(() => stub)
    expect((await listDeckCells('d1'))[0].poly).toEqual(poly)
    expect(stub.select).toHaveBeenCalledWith(expect.stringMatching(/\bpoly\b/))
  })

  it('arrive over realtime with them, and lose them when the bay became a rectangle', () => {
    const ch = fakeChannel()
    channel.mockReturnValue(ch)
    const onCellChange = vi.fn()
    subscribeDeckStates('d1', { onStateChange: vi.fn(), onCellChange, onCellDelete: vi.fn(), onStatus: vi.fn() })
    ch.deliver('INSERT', 'cells', { ...ROW, deck_id: 'd1', poly })
    ch.deliver('UPDATE', 'cells', { ...ROW, deck_id: 'd1', poly: null })
    expect(onCellChange.mock.calls.map(([c]) => c.poly)).toEqual([poly, null])
  })
})
