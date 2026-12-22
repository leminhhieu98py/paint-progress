import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Stage } from '../domain/types'
import {
  createDeck, deleteDeck, duplicateDeck, getDeck, getDrawingUrl, listDecks, listLayoutStages,
  saveLayoutStages, roundStageWeight, STAGE_WEIGHT_EPSILON, stagesRemovedBy,
  saveDeckOrder, setDeckKpiColors, updateDeckIdentity, zoneImpactOf,
} from './decksApi'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
const upload = vi.hoisted(() => vi.fn())
const createSignedUrl = vi.hoisted(() => vi.fn())
const remove = vi.hoisted(() => vi.fn())
const copy = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({
  supabase: { from, rpc, storage: { from: () => ({ upload, createSignedUrl, remove, copy }) } },
}))

function builder(result: { data?: unknown; error?: unknown }) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'insert', 'upsert', 'update', 'delete', 'eq', 'in', 'order', 'single', 'range', 'maybeSingle']) {
    b[m] = vi.fn(() => b)
  }
  b.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve)
  return b
}

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
  upload.mockReset()
  createSignedUrl.mockReset()
  remove.mockReset()
  copy.mockReset()
})

describe('listDecks', () => {
  it('lists a project\'s decks with each one\'s cell count', async () => {
    from.mockImplementationOnce(() => builder({
      data: [{
        id: 'd1', project_id: 'p1', seq: 1, name: 'Main Deck', code: 'MD',
        image_path: 'p1/d1.png', image_w: 2000, image_h: 1600,
        total_area_m2: '5258.50', area_source: 'guides',
      }],
    }))
    // 5.0.0: the bays are counted from a paged read of their own (T7), not an embed.
    from.mockImplementationOnce(() => builder({ data: [{ id: 'c1', deck_id: 'd1' }, { id: 'c2', deck_id: 'd1' }] }))

    const rows = await listDecks('p1')

    expect(rows).toEqual([{
      id: 'd1', projectId: 'p1', seq: 1, name: 'Main Deck', code: 'MD',
      imagePath: 'p1/d1.png', imageW: 2000, imageH: 1600, drawingName: null, drawingPage: null,
      totalAreaM2: 5258.5, areaSource: 'guides', cellCount: 2,
    }])
  })

  it('defaults a deck with no drawing yet to null image fields and a zero cell count', async () => {
    from.mockImplementationOnce(() => builder({
      data: [{
        id: 'd2', project_id: 'p1', seq: 2, name: 'Cellar', code: 'CD',
        image_path: null, image_w: null, image_h: null,
        total_area_m2: '0', area_source: 'prorated',
      }],
    }))
    from.mockImplementationOnce(() => builder({ data: [] }))

    const [row] = await listDecks('p1')

    expect(row.imagePath).toBeNull()
    expect(row.imageW).toBeNull()
    expect(row.imageH).toBeNull()
    expect(row.cellCount).toBe(0)
  })

  it('scopes the query to the project and orders by seq', async () => {
    const stub = builder({ data: [] })
    from.mockImplementationOnce(() => stub)

    await listDecks('p1')

    expect(stub.eq).toHaveBeenCalledWith('project_id', 'p1')
    expect(stub.order).toHaveBeenCalledWith('seq')
  })

  it('throws when the query fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
    await expect(listDecks('p1')).rejects.toThrow('permission denied')
  })
})

describe('listDecks / getDeck over layouts (5.0.0)', () => {
  const LROW = (id: string, seq: number, imagePath: string | null) => ({
    id, deck_id: 'd1', seq, name: `Bản vẽ ${seq}`, image_path: imagePath, image_w: 10, image_h: 10,
    drawing_name: null, drawing_page: null, total_qty: '100', qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null,
  })
  const DECK = {
    id: 'd1', project_id: 'p1', seq: 1, name: 'Main', code: 'MD', image_path: null, image_w: null, image_h: null,
    drawing_name: null, drawing_page: null, total_area_m2: '200', area_source: 'guides',
    deck_layouts: [LROW('L2', 2, 'p1/d1/L2.png'), LROW('L1', 1, null)],
  }

  it('lists the layouts in seq order and counts the bays in a paged read, never an embed', async () => {
    const decks = builder({ data: [DECK, { ...DECK, id: 'd2', deck_layouts: [] }] })
    const pad = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, deck_id: 'd1' }))
    const first = builder({ data: pad })
    const second = builder({ data: [{ id: 'x', deck_id: 'd2' }] })
    from.mockImplementationOnce(() => decks).mockImplementationOnce(() => first).mockImplementationOnce(() => second)

    const rows = await listDecks('p1')

    const selected = String((decks.select as ReturnType<typeof vi.fn>).mock.calls[0][0])
    expect(selected).not.toContain('cells(')
    expect(selected).toContain('deck_layouts(')
    expect(rows[0].layouts?.map((l) => l.id)).toEqual(['L1', 'L2'])
    expect(rows.map((r) => r.cellCount)).toEqual([1000, 1])
    expect(first.in).toHaveBeenCalledWith('deck_id', ['d1', 'd2'])
    expect(first.range).toHaveBeenCalledWith(0, 999)
    expect(second.range).toHaveBeenCalledWith(1000, 1999)
  })

  it('counts the bays of 250 decks in 3 requests of at most 100 ids', async () => {
    const decks = Array.from({ length: 250 }, (_, i) => ({ ...DECK, id: `d${i}`, deck_layouts: [] }))
    const reads = [builder({ data: [{ id: 'c', deck_id: 'd0' }] }), builder({ data: [] }), builder({ data: [{ id: 'z', deck_id: 'd249' }] })]
    from.mockImplementationOnce(() => builder({ data: decks }))
    for (const r of reads) from.mockImplementationOnce(() => r)

    const rows = await listDecks('p1')

    expect(from).toHaveBeenCalledTimes(4)
    expect(reads.map((r) => ((r.in as ReturnType<typeof vi.fn>).mock.calls[0][1] as string[]).length)).toEqual([100, 100, 50])
    expect(rows[0].cellCount).toBe(1)
    expect(rows[249].cellCount).toBe(1)
  })

  it('reads one deck the same way', async () => {
    from.mockImplementationOnce(() => builder({ data: DECK }))
      .mockImplementationOnce(() => builder({ data: [{ id: 'c1', deck_id: 'd1' }] }))
    const row = await getDeck('d1')
    expect(row).toMatchObject({ id: 'd1', cellCount: 1 })
    expect(row?.layouts?.map((l) => l.imagePath)).toEqual([null, 'p1/d1/L2.png'])
  })

  it('reads no bays for a deck that is not there', async () => {
    from.mockImplementationOnce(() => builder({ data: null }))
    expect(await getDeck('gone')).toBeNull()
    expect(from).toHaveBeenCalledTimes(1)
  })
})

describe('createDeck', () => {
  it('inserts the deck under its project and seq, and returns its id', async () => {
    const stub = builder({ data: { id: 'd9' } })
    from.mockImplementationOnce(() => stub)
    from.mockImplementationOnce(() => builder({}))

    const id = await createDeck({ projectId: 'p1', seq: 3, name: 'Roof', code: 'RF' })

    expect(id).toBe('d9')
    expect(stub.insert).toHaveBeenCalledWith({
      project_id: 'p1', seq: 3, name: 'Roof', code: 'RF',
    })
  })

  it('leaves the new deck with no stages, so nobody inherits another deck\'s spec', async () => {
    // The seed used to write five coats named after one project's paint spec.
    // A deck whose real spec is three coats then had to have two DELETED --
    // a destructive edit, on a list the admin never asked for, before they had
    // declared anything. The empty list is caught in A3.2 instead, where it is
    // visible and where the save refuses it.
    from.mockImplementationOnce(() => builder({ data: { id: 'd9' } }))

    await createDeck({ projectId: 'p1', seq: 3, name: 'Roof', code: 'RF' })

    expect(from).not.toHaveBeenCalledWith('deck_stages')
  })

  it('saves the name without surrounding spaces', async () => {
    const stub = builder({ data: { id: 'd9' } })
    from.mockImplementationOnce(() => stub)

    await createDeck({ projectId: 'p1', seq: 3, name: ' Roof ', code: 'RF' })

    expect(stub.insert).toHaveBeenCalledWith({
      project_id: 'p1', seq: 3, name: 'Roof', code: 'RF',
    })
  })

  it('throws when the insert fails', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'duplicate key value' } }))
    await expect(
      createDeck({ projectId: 'p1', seq: 1, name: 'X', code: 'X' }),
    ).rejects.toThrow('duplicate key value')
  })
})

describe('zoneImpactOf', () => {
  it('groups the affected cells by zone', async () => {
    from.mockImplementationOnce(() =>
      builder({
        data: [
          { cell_id: 'c1', cells: { code: 'R1C1' }, zones: { id: 'z1', name: 'Zone 1' } },
          { cell_id: 'c2', cells: { code: 'R1C2' }, zones: { id: 'z1', name: 'Zone 1' } },
          { cell_id: 'c3', cells: { code: 'R2C1' }, zones: { id: 'z2', name: 'Zone 2' } },
        ],
      }),
    )

    const impact = await zoneImpactOf('d1', ['c1', 'c2', 'c3'])

    expect(impact).toEqual([
      { zoneId: 'z1', zoneName: 'Zone 1', cellCodes: ['R1C1', 'R1C2'] },
      { zoneId: 'z2', zoneName: 'Zone 2', cellCodes: ['R2C1'] },
    ])
  })

  it('returns nothing when no cell belongs to a zone', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    await expect(zoneImpactOf('d1', ['c1'])).resolves.toEqual([])
  })

  it('does not query at all for an empty selection', async () => {
    await expect(zoneImpactOf('d1', [])).resolves.toEqual([])
    expect(from).not.toHaveBeenCalled()
  })

  it('scopes the query to the given deck, not just the selected cell ids', async () => {
    // Cell ids are globally unique, so nothing about the response shape stops
    // a stale, cross-deck selection from returning another deck's zones --
    // that must be prevented by the query itself.
    //
    // This stub ignores .eq()/.in() arguments and always returns its canned
    // data regardless of what was asked for, so it cannot honestly prove that
    // PostgREST applies the deck filter server-side (a stub rigged to filter
    // client-side would just be testing the stub, not this function, and
    // would still pass if the .eq() call were deleted). What it CAN prove is
    // that the function issues the correct request: the embedded-filter
    // select naming cells!inner(..., deck_id), and .eq('cells.deck_id', ...)
    // called with this deck's id. Confirming PostgREST honours that filter
    // needs a live smoke test against a real Supabase instance, not a unit
    // test against a stub -- tracked separately.
    const stub = builder({ data: [] })
    from.mockImplementationOnce(() => stub)

    await zoneImpactOf('d1', ['c1'])

    expect(stub.select).toHaveBeenCalledWith('cell_id, cells!inner(code, deck_id), zones(id, name)')
    expect(stub.eq).toHaveBeenCalledWith('cells.deck_id', 'd1')
  })
})

describe('getDrawingUrl', () => {
  it('requests a signed URL, not a public one -- the bucket is private', async () => {
    createSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://signed.example/p1/d1.png' },
      error: null,
    })

    const url = await getDrawingUrl('p1/d1.png')

    // A public URL would look valid and 403 at fetch time -- nothing else in
    // this suite would notice, since the bucket really is private.
    expect(createSignedUrl).toHaveBeenCalledWith('p1/d1.png', 3600)
    expect(url).toBe('https://signed.example/p1/d1.png')
  })
})

// ---------------------------------------------------------------------------
// Paint stages. Moved here with their subjects when 0018 put a stage on a deck;
// the assertions are unchanged.
// ---------------------------------------------------------------------------

describe('saveLayoutStages: weights and identity', () => {
  const stage = (seq: number, weight: number) => ({
    id: `s${seq}`, seq, name: `S${seq}`, color: '#000000', weight,
  })

  beforeEach(() => {
    rpc.mockResolvedValue({ data: null, error: null })
  })

  it('rejects a weight set that does not sum to 1', async () => {
    await expect(saveLayoutStages('w1', 'L1', [stage(1, 0.5), stage(2, 0.4)])).rejects.toThrow(
      /must sum to 1/,
    )
    expect(rpc).not.toHaveBeenCalled()
  })

  it('accepts a sum within the floating-point epsilon', async () => {
    from.mockImplementation(() => builder({}))
    // 0.1 * 3 + 0.7 is 0.9999999999999999 in IEEE754, not 1.
    await expect(
      saveLayoutStages('w1', 'L1', [stage(1, 0.1), stage(2, 0.1), stage(3, 0.1), stage(4, 0.7)]),
    ).resolves.toBeUndefined()
  })

  it('accepts a sum just inside the epsilon', async () => {
    from.mockImplementation(() => builder({}))
    // 1 - 9e-6 is inside 1e-5, so this must be accepted.
    await expect(saveLayoutStages('w1', 'L1', [stage(1, 0.5), stage(2, 0.5 - 9e-6)])).resolves.toBeUndefined()
  })

  it('rejects a sum just outside the epsilon', async () => {
    // 1 - 1.1e-5 is outside, so this must be rejected. Pinned because an
    // off-by-one in the epsilon or a flipped operator would otherwise pass.
    await expect(saveLayoutStages('w1', 'L1', [stage(1, 0.5), stage(2, 0.5 - 1.1e-5)])).rejects.toThrow(
      /must sum to 1/,
    )
    expect(rpc).not.toHaveBeenCalled()
  })

  it('accepts the three-way split as numeric(6,5) actually stores it', async () => {
    // The defect the epsilon was widened for. 0.333333 x2 + 0.334334 sums to
    // exactly 1 and passed at 1e-6, but weight is numeric(6,5): Postgres stores
    // 0.33333 three times, so the reloaded config totals 0.99999 and failed the
    // very check it had just passed -- the red banner appeared and Save
    // disabled on a configuration that had saved successfully seconds earlier.
    // These are the stored values, so this is the reload that used to fail.
    from.mockImplementation(() => builder({}))
    const third = roundStageWeight(0.333333)
    expect(third).toBe(0.33333)
    expect(Math.abs(1 - third * 3)).toBeGreaterThan(1e-6)
    await expect(
      saveLayoutStages('w1', 'L1', [stage(1, third), stage(2, third), stage(3, third)]),
    ).resolves.toBeUndefined()
  })

  it('exposes the epsilon it uses', () => {
    expect(STAGE_WEIGHT_EPSILON).toBe(1e-5)
  })

  it('rejects duplicate seq values', async () => {
    await expect(
      saveLayoutStages('w1', 'L1', [stage(1, 0.5), { ...stage(1, 0.5), id: 's2' }]),
    ).rejects.toThrow(/seq/)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('rejects duplicate ids', async () => {
    // Two rows claiming one id would mean two stages sharing one set of recorded
    // cells. Rejected before any write, with a message about ids rather than seqs.
    await expect(
      saveLayoutStages('w1', 'L1', [stage(1, 0.5), { ...stage(2, 0.5), id: 's1' }]),
    ).rejects.toThrow(/ids must be unique/)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('rejects an empty stage list', async () => {
    await expect(saveLayoutStages('w1', 'L1', [])).rejects.toThrow(/at least one stage/)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('stagesRemovedBy', () => {
  const stageAt = (id: string, seq: number, name = `S${seq}`): Stage => ({
    id, seq, name, color: '#000000', weight: 0.5,
  })

  it('names nothing when every id survives, however the seqs moved', () => {
    // A reorder plus a rename: both rows survive, at swapped seqs, one of them
    // under a new name. Nothing is being deleted, so nothing is named -- which
    // is what makes the panel save a reorder with no dialog.
    expect(
      stagesRemovedBy(
        [stageAt('s1', 1, 'A'), stageAt('s2', 2, 'B')],
        [stageAt('s2', 1, 'B'), stageAt('s1', 2, 'Renamed')],
      ),
    ).toEqual([])
  })

  it('names the stage the admin actually removed, not the seq that vanished', () => {
    // The defect a seq-keyed diff had, in one assertion. The panel renumbers
    // 1..n, so removing the middle of three leaves seqs 1 and 2 and the seq that
    // disappears is 3: by seq this named C, a row that survives, while the
    // database deleted B. It carries the PERSISTED name, because the removed row
    // is no longer in the draft to have a name of its own.
    expect(
      stagesRemovedBy(
        [stageAt('s1', 1, 'A'), stageAt('s2', 2, 'B'), stageAt('s3', 3, 'C')],
        [stageAt('s1', 1, 'A'), stageAt('s3', 2, 'C')],
      ),
    ).toEqual([stageAt('s2', 2, 'B')])
  })

  it('names nothing for a stage the admin has just added', () => {
    // A brand new row carries a client-minted id that no persisted row holds.
    // The diff runs the other way round, so it must stay empty rather than
    // reporting the whole persisted list as removed.
    expect(stagesRemovedBy([], [stageAt('fresh-uuid', 1, 'S1')])).toEqual([])
  })
})

describe('roundStageWeight', () => {
  it('clamps to the five decimals numeric(6,5) can hold', () => {
    expect(roundStageWeight(0.333333)).toBe(0.33333)
    expect(roundStageWeight(0.333338)).toBe(0.33334)
  })

  it('leaves a value already within scale 5 alone', () => {
    // Rounding must not perturb the ordinary case: 0.15 has to stay 0.15, not
    // become 0.15000000000000002.
    expect(roundStageWeight(0.15)).toBe(0.15)
    expect(roundStageWeight(0.33333)).toBe(0.33333)
    expect(roundStageWeight(1)).toBe(1)
    expect(roundStageWeight(0)).toBe(0)
  })
})

describe('deleteDeck', () => {
  it('deletes the row first, then the drawing it pointed at', async () => {
    // This order, and not the other: a row that outlives its PNG is a deck
    // with a broken drawing on every screen; a PNG that outlives its row is a
    // few megabytes nobody can reach. The cascade (0001/0003/0018) takes the
    // cells, zones, guides, stages and events with the row.
    const b = builder({ data: null })
    // 5.0.0: the layouts' paths are read first; a migrated layout names the legacy file.
    from.mockImplementationOnce(() => builder({ data: [{ image_path: 'p1/d1.png' }] }))
    from.mockImplementationOnce(() => b)
    remove.mockResolvedValue({ data: [{ name: 'p1/d1.png' }], error: null })

    const result = await deleteDeck({ id: 'd1', imagePath: 'p1/d1.png' })

    expect(from).toHaveBeenCalledWith('decks')
    expect((b.delete as ReturnType<typeof vi.fn>)).toHaveBeenCalled()
    expect(b.eq).toHaveBeenCalledWith('id', 'd1')
    expect(remove).toHaveBeenCalledWith(['p1/d1.png'])
    const deleteOrder = (b.delete as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]
    expect(remove.mock.invocationCallOrder[0]).toBeGreaterThan(deleteOrder)
    expect(result).toEqual({ drawingRemoved: true })
  })

  it('never touches storage when the row delete is refused', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
    await expect(deleteDeck({ id: 'd1', imagePath: 'p1/d1.png' })).rejects.toThrow('permission denied')
    expect(remove).not.toHaveBeenCalled()
  })

  it('reports a drawing it could not remove instead of failing a delete that has happened', async () => {
    from.mockImplementationOnce(() => builder({ data: [] }))
    from.mockImplementationOnce(() => builder({ data: null }))
    remove.mockResolvedValue({ data: null, error: { message: 'storage down' } })

    await expect(deleteDeck({ id: 'd1', imagePath: 'p1/d1.png' }))
      .resolves.toEqual({ drawingRemoved: false })
  })

  it('has nothing to remove for a deck that never had a drawing', async () => {
    from.mockImplementationOnce(() => builder({ data: [{ image_path: null }] }))
    from.mockImplementationOnce(() => builder({ data: null }))
    await expect(deleteDeck({ id: 'd1', imagePath: null })).resolves.toEqual({ drawingRemoved: true })
    expect(remove).not.toHaveBeenCalled()
  })

  it('removes every layout\'s drawing and the legacy one, read before the cascade takes them (5.0.0)', async () => {
    const layouts = builder({ data: [{ image_path: 'p1/d1.png' }, { image_path: 'p1/d1/L2.png' }, { image_path: null }] })
    const del = builder({ data: null })
    from.mockImplementationOnce(() => layouts).mockImplementationOnce(() => del)
    remove.mockResolvedValue({ data: [], error: null })

    await expect(deleteDeck({ id: 'd1', imagePath: 'p1/d1.png' })).resolves.toEqual({ drawingRemoved: true })

    expect(from.mock.calls.map((c) => c[0])).toEqual(['deck_layouts', 'decks'])
    expect(layouts.eq).toHaveBeenCalledWith('deck_id', 'd1')
    expect(remove).toHaveBeenCalledWith(['p1/d1.png', 'p1/d1/L2.png'])
    expect(remove.mock.invocationCallOrder[0]).toBeGreaterThan((del.delete as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0])
  })

  it('deletes nothing when the layouts cannot be read', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'mất kết nối' } }))
    await expect(deleteDeck({ id: 'd1', imagePath: null })).rejects.toThrow('mất kết nối')
    expect(from).toHaveBeenCalledTimes(1)
  })
})

describe('setDeckKpiColors (RV6-28)', () => {
  it('writes both colours to the deck row in one update', async () => {
    const b = builder({ data: null })
    from.mockImplementationOnce(() => b)

    await setDeckKpiColors('d1', { plan: '#123abc', actual: '#0a8175' })

    expect(from).toHaveBeenCalledWith('decks')
    expect(b.update).toHaveBeenCalledWith({ kpi_plan_color: '#123abc', kpi_actual_color: '#0a8175' })
    expect(b.eq).toHaveBeenCalledWith('id', 'd1')
  })

  it('writes null for a colour returned to the default, rather than leaving it out', async () => {
    // "Mặc định" clears both; a payload that omitted a null key would leave
    // the old colour standing.
    const b = builder({ data: null })
    from.mockImplementationOnce(() => b)

    await setDeckKpiColors('d1', { plan: null, actual: null })

    expect(b.update).toHaveBeenCalledWith({ kpi_plan_color: null, kpi_actual_color: null })
  })

  it('throws on a refused write', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))

    await expect(setDeckKpiColors('d1', { plan: '#123abc', actual: null }))
      .rejects.toThrow('permission denied')
  })
})

describe('listLayoutStages / saveLayoutStages (0065)', () => {
  const stage = (seq: number, weight: number) => ({
    id: `s${seq}`, seq, name: `S${seq}`, color: '#000000', weight,
  })
  const drawings = (...ids: string[]) => builder({ data: [{ decks: { deck_layouts: ids.map((id) => ({ id })) } }] })

  it('reads the steps of one (work, drawing) in seq order', async () => {
    const b = builder({
      data: [{ id: 's1', work_id: 'w1', layout_id: 'L1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: '0.25' }],
    })
    from.mockImplementationOnce(() => b)

    const stages = await listLayoutStages('w1', 'L1')

    expect(from).toHaveBeenCalledWith('deck_stages')
    expect(b.eq).toHaveBeenCalledWith('work_id', 'w1')
    expect(b.eq).toHaveBeenCalledWith('layout_id', 'L1')
    expect(b.order).toHaveBeenCalledWith('seq')
    expect(stages).toEqual([{ id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.25, layoutId: 'L1' }])
  })

  it('throws when the read is refused', async () => {
    from.mockImplementationOnce(() => builder({ error: { message: 'network down' } }))
    await expect(listLayoutStages('w1', 'L1')).rejects.toThrow('network down')
  })

  it('sends the whole list in one call, each row under its own id, and writes no table', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    from.mockImplementationOnce(() => drawings('L1'))

    await saveLayoutStages('w1', 'L1', [{ ...stage(1, 0.5), name: 'Renamed', layoutId: 'L1' }, stage(2, 0.5)])

    expect(rpc.mock.calls).toEqual([['save_layout_stages', {
      p_work: 'w1',
      p_layout: 'L1',
      p_stages: [
        { id: 's1', seq: 1, name: 'Renamed', color: '#000000', weight: 0.5 },
        { id: 's2', seq: 2, name: 'S2', color: '#000000', weight: 0.5 },
      ],
    }]])
    // One drawing: nobody else to look at.
    expect(from.mock.calls.map((c) => c[0])).toEqual(['deck_layouts'])
  })

  it('shows the server\'s own text, and stops there, when the save is refused', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Bước không thuộc bản vẽ này', code: 'P0001' } })
    await expect(saveLayoutStages('w1', 'L1', [stage(1, 1)])).rejects.toThrow('Bước không thuộc bản vẽ này')
    expect(from).not.toHaveBeenCalled()
  })

  it('gives the deck\'s first steps to every drawing that has none, under new ids', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    const held = builder({ data: [] })
    from.mockImplementationOnce(() => drawings('L1', 'L2', 'L3')).mockImplementationOnce(() => held)

    await saveLayoutStages('w1', 'L1', [stage(1, 0.4), stage(2, 0.6)])

    expect(held.eq).toHaveBeenCalledWith('work_id', 'w1')
    expect(held.in).toHaveBeenCalledWith('layout_id', ['L2', 'L3'])
    expect(rpc.mock.calls.map((c) => c[1].p_layout)).toEqual(['L1', 'L2', 'L3'])
    const sent = rpc.mock.calls.map((c) => c[1].p_stages as Stage[])
    for (const list of sent) expect(list.map((s) => [s.seq, s.name, s.weight])).toEqual([[1, 'S1', 0.4], [2, 'S2', 0.6]])
    const ids = sent.flatMap((list) => list.map((s) => s.id))
    expect(new Set(ids).size).toBe(6)
  })

  it('leaves the steps of the other drawings alone once they have any', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    from.mockImplementationOnce(() => drawings('L1', 'L2'))
      .mockImplementationOnce(() => builder({ data: [{ layout_id: 'L2' }, { layout_id: 'L2' }] }))
    await saveLayoutStages('w1', 'L1', [stage(1, 1)])
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('says that this drawing IS saved when only the copy to the others failed', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'mất kết nối' } })
    from.mockImplementationOnce(() => drawings('L1', 'L2')).mockImplementationOnce(() => builder({ data: [] }))
    await expect(saveLayoutStages('w1', 'L1', [stage(1, 1)])).rejects.toThrow(
      'Đã lưu các bước của bản vẽ này, nhưng chưa chép được sang bản vẽ chưa có bước: mất kết nối. Lưu lại để thử lại.',
    )
  })
})

describe('updateDeckIdentity', () => {
  it('renames the deck without surrounding spaces', async () => {
    const b = builder({})
    from.mockImplementationOnce(() => b)

    await updateDeckIdentity('d1', 'Roof ', 'RF')

    expect(from).toHaveBeenCalledWith('decks')
    expect(b.update).toHaveBeenCalledWith({ name: 'Roof', code: 'RF' })
    expect(b.eq).toHaveBeenCalledWith('id', 'd1')
  })
})

describe('duplicateDeck (0029, 0064)', () => {
  const SRC = { id: 'd1', projectId: 'p1', imagePath: 'p1/d1.png' }
  const LROW = (id: string, deckId: string, seq: number, imagePath: string | null) => ({
    id, deck_id: deckId, seq, name: `Bản vẽ ${seq}`, image_path: imagePath, image_w: 2000, image_h: 1600,
    drawing_name: 'A.pdf', drawing_page: seq, total_qty: '100', qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null,
  })

  it('copies the deck through the function, then each layout\'s file to the matching new layout, and records it', async () => {
    rpc.mockResolvedValueOnce({ data: 'd9', error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
    const srcLayouts = builder({ data: [LROW('L1', 'd1', 1, 'p1/d1.png'), LROW('L2', 'd1', 2, 'p1/d1/L2.png'), LROW('L3', 'd1', 3, null)] })
    const newLayouts = builder({ data: [LROW('N1', 'd9', 1, null), LROW('N2', 'd9', 2, null), LROW('N3', 'd9', 3, null)] })
    from.mockImplementationOnce(() => srcLayouts).mockImplementationOnce(() => newLayouts)
    copy.mockResolvedValue({ data: {}, error: null })

    const result = await duplicateDeck(SRC, { name: 'Cellar Deck (bản sao)', code: 'CD-2' })

    expect(rpc).toHaveBeenNthCalledWith(1, 'duplicate_deck', {
      src: 'd1', new_name: 'Cellar Deck (bản sao)', new_code: 'CD-2',
    })
    expect(srcLayouts.eq).toHaveBeenCalledWith('deck_id', 'd1')
    expect(newLayouts.eq).toHaveBeenCalledWith('deck_id', 'd9')
    // A copy, never the same path: deleting either deck removes the files its rows name.
    expect(copy.mock.calls).toEqual([['p1/d1.png', 'p1/d9/N1.png'], ['p1/d1/L2.png', 'p1/d9/N2.png']])
    expect(rpc).toHaveBeenNthCalledWith(2, 'set_deck_layout_image', {
      p_layout: 'N1', p_image_path: 'p1/d9/N1.png', p_image_w: 2000, p_image_h: 1600, p_drawing_name: 'A.pdf', p_drawing_page: 1,
    })
    expect(rpc).toHaveBeenNthCalledWith(3, 'set_deck_layout_image', expect.objectContaining({ p_layout: 'N2', p_image_path: 'p1/d9/N2.png' }))
    expect(from).not.toHaveBeenCalledWith('decks')
    expect(result).toEqual({ deckId: 'd9', drawingCopied: true })
  })

  it('names the copy without surrounding spaces', async () => {
    rpc.mockResolvedValue({ data: 'd9', error: null })
    from.mockImplementation(() => builder({ data: [] }))
    await duplicateDeck({ ...SRC, imagePath: null }, { name: ' Cellar Deck (bản sao) ', code: 'CD-2' })
    expect(rpc).toHaveBeenCalledWith('duplicate_deck', {
      src: 'd1', new_name: 'Cellar Deck (bản sao)', new_code: 'CD-2',
    })
  })

  it('skips the files when no layout of the source has a drawing', async () => {
    rpc.mockResolvedValue({ data: 'd9', error: null })
    from.mockImplementationOnce(() => builder({ data: [LROW('L1', 'd1', 1, null)] }))
    const result = await duplicateDeck({ ...SRC, imagePath: null }, { name: 'x', code: 'X' })
    expect(copy).not.toHaveBeenCalled()
    expect(from).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ deckId: 'd9', drawingCopied: true })
  })

  it('keeps the copied deck and says so when a file copy fails', async () => {
    // The deck is whole without its picture (guides, cells, area all landed);
    // the admin uploads the drawing the ordinary way. Failing the whole
    // duplicate here would leave a deck row behind anyway.
    rpc.mockResolvedValueOnce({ data: 'd9', error: null })
    from.mockImplementationOnce(() => builder({ data: [LROW('L1', 'd1', 1, 'p1/d1.png')] }))
      .mockImplementationOnce(() => builder({ data: [LROW('N1', 'd9', 1, null)] }))
    copy.mockResolvedValue({ data: null, error: { message: 'storage down' } })
    const result = await duplicateDeck(SRC, { name: 'x', code: 'X' })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ deckId: 'd9', drawingCopied: false })
  })

  it('keeps the copied deck when its layouts cannot be read', async () => {
    rpc.mockResolvedValueOnce({ data: 'd9', error: null })
    from.mockImplementationOnce(() => builder({ error: { message: 'mất kết nối' } }))
    expect(await duplicateDeck(SRC, { name: 'x', code: 'X' })).toEqual({ deckId: 'd9', drawingCopied: false })
  })

  it('surfaces a refused copy', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'only an admin may duplicate a deck' } })
    await expect(duplicateDeck(SRC, { name: 'x', code: 'X' })).rejects.toThrow(/admin/)
    expect(copy).not.toHaveBeenCalled()
  })
})

describe('saveDeckOrder (ORD-01)', () => {
  it('writes each moved deck\'s seq, one update per deck, in order', async () => {
    const calls: { update: unknown; id: unknown }[] = []
    from.mockImplementation(() => {
      const b = builder({})
      ;(b.update as ReturnType<typeof vi.fn>).mockImplementation((v: unknown) => {
        calls.push({ update: v, id: undefined })
        return b
      })
      ;(b.eq as ReturnType<typeof vi.fn>).mockImplementation((_c: string, id: unknown) => {
        calls[calls.length - 1].id = id
        return b
      })
      return b
    })
    await saveDeckOrder([{ id: 'd2', seq: 1 }, { id: 'd1', seq: 2 }])
    expect(from).toHaveBeenCalledWith('decks')
    expect(calls).toEqual([{ update: { seq: 1 }, id: 'd2' }, { update: { seq: 2 }, id: 'd1' }])
  })

  it('stops at the first refused write and throws its message', async () => {
    from
      .mockImplementationOnce(() => builder({ error: { message: 'permission denied' } }))
      .mockImplementation(() => builder({}))
    await expect(saveDeckOrder([{ id: 'd2', seq: 1 }, { id: 'd1', seq: 2 }])).rejects.toThrow('permission denied')
    expect(from).toHaveBeenCalledTimes(1)
  })
})
