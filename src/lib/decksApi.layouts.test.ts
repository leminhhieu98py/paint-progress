import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LAYOUT_MSG } from '../domain/layouts'
import {
  copyGtDrawingToDeck, createLayout, deleteLayout, layoutImpact, listDeckLayouts, listLayoutCells,
  listWorkLayoutWeights, reorderLayouts, saveLayoutCells, saveWorkLayoutWeights, updateLayout,
  uploadLayoutDrawing,
} from './decksApi'
import { NO_PERMISSION } from './pipingApi/shared'

/**
 * The 5.0.0 layout API (contract §3.4-§3.6, §4.6): the 0064 functions by
 * their exact names and named parameters, the drawing files at
 * `{projectId}/{deckId}/{layoutId}.png`, and every bay read paged.
 */

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
const storage = vi.hoisted(() => ({
  buckets: [] as string[],
  upload: vi.fn(),
  remove: vi.fn(),
  copy: vi.fn(),
  download: vi.fn(),
}))
vi.mock('./supabase', () => ({
  supabase: {
    from,
    rpc,
    storage: {
      from: (bucket: string) => {
        storage.buckets.push(bucket)
        return { upload: storage.upload, remove: storage.remove, copy: storage.copy, download: storage.download }
      },
    },
  },
}))

function builder(result: { data?: unknown; error?: unknown }) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'order', 'range', 'limit']) b[m] = vi.fn(() => b)
  b.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve)
  return b
}

const ok = (data: unknown = null) => ({ data, error: null })
const fail = (message: string, code = 'P0001') => ({ data: null, error: { message, code } })

const LAYOUT_ROW = {
  id: 'L1', deck_id: 'd1', seq: 1, name: 'Mặt trên', image_path: 'p1/d1/L1.png', image_w: 2000, image_h: 1600,
  drawing_name: 'A.pdf', drawing_page: 3, total_qty: '1000.000', qty_mode: 'area', gs_edit: false, gs_ceiling_qty: null, gs_area_split: false,
}
const LAYOUT = {
  id: 'L1', deckId: 'd1', seq: 1, name: 'Mặt trên', imagePath: 'p1/d1/L1.png', imageW: 2000, imageH: 1600,
  drawingName: 'A.pdf', drawingPage: 3, totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, gsAreaSplit: false,
}

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
  storage.buckets.length = 0
  for (const f of [storage.upload, storage.remove, storage.copy, storage.download]) f.mockReset()
})

describe('listDeckLayouts', () => {
  it('reads one deck\'s layouts in seq order, numbers coerced', async () => {
    const b = builder({ data: [LAYOUT_ROW] })
    from.mockImplementationOnce(() => b)

    expect(await listDeckLayouts('d1')).toEqual([LAYOUT])
    expect(from).toHaveBeenCalledWith('deck_layouts')
    expect(b.eq).toHaveBeenCalledWith('deck_id', 'd1')
    expect(b.order).toHaveBeenCalledWith('seq', { ascending: true })
  })
})

describe('layout CRUD (0064)', () => {
  it('creates a layout through create_deck_layout with every named parameter', async () => {
    rpc.mockResolvedValueOnce(ok('L9'))
    const id = await createLayout({
      deckId: 'd1', name: '  Mặt dưới ', totalQty: 250.5, qtyMode: 'even', gsEdit: true, gsCeilingQty: 300, gsAreaSplit: true,
    })
    expect(id).toBe('L9')
    expect(rpc).toHaveBeenCalledWith('create_deck_layout', {
      p_deck: 'd1', p_name: 'Mặt dưới', p_total_qty: 250.5, p_qty_mode: 'even', p_gs_edit: true, p_gs_ceiling_qty: 300,
      p_gs_area_split: true,
    })
  })

  it('keeps Postgres\'s text for any other unique violation', async () => {
    rpc.mockResolvedValueOnce(fail('duplicate key value violates unique constraint "deck_layouts_deck_seq_key"', '23505'))
    await expect(createLayout({ deckId: 'd1', name: 'Mặt dưới', totalQty: 0, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, gsAreaSplit: false }))
      .rejects.toThrow('deck_layouts_deck_seq_key')
    rpc.mockResolvedValueOnce(fail('duplicate key value violates unique constraint "deck_layouts_deck_seq_key"', '23505'))
    await expect(updateLayout({ layoutId: 'L1', name: 'X', gsEdit: false, gsCeilingQty: null, gsAreaSplit: false })).rejects.toThrow('deck_layouts_deck_seq_key')
  })

  it('names the duplicate when a concurrent create wins the unique index', async () => {
    rpc.mockResolvedValueOnce(fail('duplicate key value violates unique constraint "deck_layouts_name_key"', '23505'))
    await expect(createLayout({ deckId: 'd1', name: 'Mặt dưới', totalQty: 0, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, gsAreaSplit: false }))
      .rejects.toThrow('Bản vẽ «Mặt dưới» đã có trong sàn')
  })

  it('updates through update_deck_layout', async () => {
    rpc.mockResolvedValueOnce(ok())
    await updateLayout({ layoutId: 'L1', name: 'Mặt trên ', gsEdit: false, gsCeilingQty: null, gsAreaSplit: false })
    expect(rpc).toHaveBeenCalledWith('update_deck_layout', {
      p_layout: 'L1', p_name: 'Mặt trên', p_gs_edit: false, p_gs_ceiling_qty: null, p_gs_area_split: false,
    })
  })

  it('reorders through reorder_deck_layouts', async () => {
    rpc.mockResolvedValueOnce(ok())
    await reorderLayouts('d1', ['L2', 'L1'])
    expect(rpc).toHaveBeenCalledWith('reorder_deck_layouts', { p_deck: 'd1', p_ids: ['L2', 'L1'] })
  })

  it('reads the impact of a delete in camelCase numbers', async () => {
    rpc.mockResolvedValueOnce(ok({ cells: 12, cells_with_progress: 3, work_hours: '10.50', waste_hours: '2', zones: 1 }))
    expect(await layoutImpact('L1')).toEqual({ cells: 12, cellsWithProgress: 3, workHours: 10.5, wasteHours: 2, zones: 1 })
    expect(rpc).toHaveBeenCalledWith('deck_layout_impact', { p_layout: 'L1' })
  })

  it('deletes through delete_deck_layout, then removes the drawing it returns', async () => {
    rpc.mockResolvedValueOnce(ok({
      cells: 2, cells_with_progress: 1, work_hours: 4, waste_hours: 0, zones: 0, image_path: 'p1/d1/L2.png',
    }))
    storage.remove.mockResolvedValueOnce(ok([]))

    const result = await deleteLayout('L2', ' Mặt dưới ')

    expect(rpc).toHaveBeenCalledWith('delete_deck_layout', { p_layout: 'L2', p_confirm_name: 'Mặt dưới' })
    expect(storage.buckets).toEqual(['drawings'])
    expect(storage.remove).toHaveBeenCalledWith(['p1/d1/L2.png'])
    expect(result).toEqual({
      impact: { cells: 2, cellsWithProgress: 1, workHours: 4, wasteHours: 0, zones: 0 }, drawingRemoved: true,
    })
  })

  it('reports a drawing it could not remove, and one it never had as removed', async () => {
    rpc.mockResolvedValueOnce(ok({ cells: 0, cells_with_progress: 0, work_hours: 0, waste_hours: 0, zones: 0, image_path: 'p1/d1/L2.png' }))
    storage.remove.mockResolvedValueOnce(fail('storage down'))
    expect((await deleteLayout('L2', '')).drawingRemoved).toBe(false)

    rpc.mockResolvedValueOnce(ok({ cells: 0, cells_with_progress: 0, work_hours: 0, waste_hours: 0, zones: 0, image_path: null }))
    expect((await deleteLayout('L3', '')).drawingRemoved).toBe(true)
    expect(storage.remove).toHaveBeenCalledTimes(1)
  })
})

describe('uploadLayoutDrawing', () => {
  const png = new Blob(['x'], { type: 'image/png' })

  it('uploads to {project}/{deck}/{layout}.png, records it, and removes the old file it replaced', async () => {
    storage.upload.mockResolvedValueOnce(ok({ path: 'p1/d1/L1.png' }))
    rpc.mockResolvedValueOnce(ok('p1/d1.png'))
    storage.remove.mockResolvedValueOnce(ok([]))

    const path = await uploadLayoutDrawing({
      layout: { id: 'L1', deckId: 'd1' }, projectId: 'p1', png, width: 2000, height: 1600,
      origin: { name: 'A.pdf', page: 2 },
    })

    expect(path).toBe('p1/d1/L1.png')
    expect(storage.upload).toHaveBeenCalledWith('p1/d1/L1.png', png, { upsert: true, contentType: 'image/png' })
    expect(rpc).toHaveBeenCalledWith('set_deck_layout_image', {
      p_layout: 'L1', p_image_path: 'p1/d1/L1.png', p_image_w: 2000, p_image_h: 1600,
      p_drawing_name: 'A.pdf', p_drawing_page: 2,
    })
    expect(storage.remove).toHaveBeenCalledWith(['p1/d1.png'])
    expect(storage.buckets.every((b) => b === 'drawings')).toBe(true)
  })

  it('keeps the upload when the old file cannot be removed, and removes nothing when nothing was replaced', async () => {
    storage.upload.mockResolvedValue(ok({}))
    rpc.mockResolvedValueOnce(ok('p1/d1.png'))
    storage.remove.mockResolvedValueOnce(fail('storage down'))
    await expect(uploadLayoutDrawing({ layout: { id: 'L1', deckId: 'd1' }, projectId: 'p1', png, width: 1, height: 1 }))
      .resolves.toBe('p1/d1/L1.png')

    rpc.mockResolvedValueOnce(ok(null))
    await uploadLayoutDrawing({ layout: { id: 'L1', deckId: 'd1' }, projectId: 'p1', png, width: 1, height: 1 })
    expect(rpc).toHaveBeenLastCalledWith('set_deck_layout_image', expect.objectContaining({ p_drawing_name: null, p_drawing_page: null }))
    expect(storage.remove).toHaveBeenCalledTimes(1)
  })

  it('records nothing when the upload fails', async () => {
    storage.upload.mockResolvedValueOnce(fail('new row violates row-level security policy', '42501'))
    await expect(uploadLayoutDrawing({ layout: { id: 'L1', deckId: 'd1' }, projectId: 'p1', png, width: 1, height: 1 }))
      .rejects.toThrow(NO_PERMISSION)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('listLayoutCells / saveLayoutCells (contract §3.6)', () => {
  it('reads one layout\'s bays, paged by (code, id), with their layout and manual flag', async () => {
    const b = builder({
      data: [{ id: 'c1', layout_id: 'L1', code: 'R1C1', x: '0.1', y: '0', w: '0.2', h: '0.3', area_m2: '12.5', qty_manual: true }],
    })
    from.mockImplementationOnce(() => b)

    expect(await listLayoutCells('L1')).toEqual([{
      id: 'c1', layoutId: 'L1', code: 'R1C1', x: 0.1, y: 0, w: 0.2, h: 0.3, areaM2: 12.5, qtyManual: true,
    }])
    expect(from).toHaveBeenCalledWith('cells')
    expect(b.eq).toHaveBeenCalledWith('layout_id', 'L1')
    expect(b.order).toHaveBeenNthCalledWith(1, 'code', { ascending: true })
    expect(b.order).toHaveBeenNthCalledWith(2, 'id', { ascending: true })
    expect(b.range).toHaveBeenCalledWith(0, 999)
  })

  it('reads and writes the corners of a bay drawn free; a rectangle is sent with poly null, never without it', async () => {
    const poly = [[0.1, 0.1], [0.5, 0.1], [0.1, 0.5]] as [number, number][]
    const row = { layout_id: 'L1', x: '0.1', y: '0.1', w: '0.4', h: '0.4', area_m2: '1', qty_manual: false }
    const b = builder({ data: [{ ...row, id: 'c1', code: 'X1', poly }, { ...row, id: 'c2', code: 'R1C1', poly: null }] })
    from.mockImplementationOnce(() => b)
    const read = await listLayoutCells('L1')
    expect(read.map((c) => c.poly)).toEqual([poly, null])
    expect(b.select).toHaveBeenCalledWith(expect.stringMatching(/\bpoly\b/))

    rpc.mockResolvedValueOnce(ok({ inserted: 0, updated: 2, deleted: 0 }))
    await saveLayoutCells('L1', read)
    // The server takes a missing key for a tab older than 0066 and refuses it.
    expect(rpc.mock.calls[0][1].p_cells.map((c: { poly: unknown }) => c.poly)).toEqual([poly, null])
  })

  // The server never infers qty_manual (T50): every cell carries it, a missing flag sent as false.
  it('saves through save_layout_cells: the complete set of ONE layout, quantities as qty, qty_manual on every cell', async () => {
    rpc.mockResolvedValueOnce(ok({ inserted: 1, updated: 1, deleted: 2 }))

    const counts = await saveLayoutCells('LA', [
      { code: 'A1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 60, qtyManual: true },
      { code: 'A2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 40 },
    ], { inheritFrom: { A1: ['A3'] }, totalQty: 100, qtyMode: 'area' })

    expect(counts).toEqual({ inserted: 1, updated: 1, deleted: 2 })
    expect(rpc).toHaveBeenCalledWith('save_layout_cells', {
      p_layout: 'LA',
      p_cells: [
        { code: 'A1', x: 0, y: 0, w: 0.5, h: 1, poly: null, qty: 60, qty_manual: true },
        { code: 'A2', x: 0.5, y: 0, w: 0.5, h: 1, poly: null, qty: 40, qty_manual: false },
      ],
      p_inherit: { A1: ['A3'] },
      p_total_qty: 100,
      p_qty_mode: 'area',
    })
  })

  it('Review Focus 1: saving layout A of a two-layout deck never writes the cells table, so B cannot lose a bay', async () => {
    rpc.mockResolvedValueOnce(ok({ inserted: 0, updated: 1, deleted: 0 }))
    await saveLayoutCells('LA', [{ code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 5 }])
    // The scope is the layout id the server deletes within; no deck-wide
    // delete (syncCells' trap T1) is possible from here.
    expect(from).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_layout: 'LA', p_inherit: {}, p_total_qty: null, p_qty_mode: null })
    expect(Object.keys(rpc.mock.calls[0][1])).not.toContain('p_deck')
  })

  it('refuses more than 5000 bays before calling, with the server\'s text', async () => {
    const many = Array.from({ length: 5001 }, (_, i) => ({ code: `C${i}`, x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 1 }))
    await expect(saveLayoutCells('LA', many)).rejects.toThrow(LAYOUT_MSG.tooManyCells)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('layout weights', () => {
  it('lists a project\'s weights through its works', async () => {
    const b = builder({
      data: [
        { id: 'w1', work_decks: [{ deck_id: 'd1', work_layouts: [{ layout_id: 'L1', weight: '0.6000000000' }, { layout_id: 'L2', weight: '0.4' }] }] },
        { id: 'w2', work_decks: [] },
      ],
    })
    from.mockImplementationOnce(() => b)

    expect(await listWorkLayoutWeights('p1')).toEqual([
      { workId: 'w1', deckId: 'd1', layoutId: 'L1', weight: 0.6 },
      { workId: 'w1', deckId: 'd1', layoutId: 'L2', weight: 0.4 },
    ])
    expect(from).toHaveBeenCalledWith('works')
    expect(b.eq).toHaveBeenCalledWith('project_id', 'p1')
  })

  it('saves one (work, deck)\'s weights through save_work_layout_weights', async () => {
    rpc.mockResolvedValueOnce(ok())
    await saveWorkLayoutWeights('w1', 'd1', [{ layoutId: 'L1', weight: 0.6 }, { layoutId: 'L2', weight: 0.4 }])
    expect(rpc).toHaveBeenCalledWith('save_work_layout_weights', {
      p_work: 'w1', p_deck: 'd1', p_weights: [{ layout_id: 'L1', weight: 0.6 }, { layout_id: 'L2', weight: 0.4 }],
    })
  })

  it('refuses weights that do not make 100 % before calling', async () => {
    await expect(saveWorkLayoutWeights('w1', 'd1', [{ layoutId: 'L1', weight: 0.6 }, { layoutId: 'L2', weight: 0.3 }]))
      .rejects.toThrow('Tổng tỷ trọng các bản vẽ phải bằng 100%')
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('copyGtDrawingToDeck', () => {
  const drawing = { id: 'g1', imagePath: 'pk1/g1.png', imageW: 1200, imageH: 900, drawingName: 'Z.pdf', drawingPage: 1 }

  it('creates the layout, copies the PNG across buckets to the layout path, then records it', async () => {
    rpc.mockResolvedValueOnce(ok('L7')).mockResolvedValueOnce(ok(null))
    storage.copy.mockResolvedValueOnce(ok({ path: 'p1/d1/L7.png' }))

    const result = await copyGtDrawingToDeck({ deck: { id: 'd1' }, projectId: 'p1', drawing, name: ' Mặt bên ' })

    expect(rpc).toHaveBeenNthCalledWith(1, 'copy_gt_drawing_to_deck', { p_deck: 'd1', p_drawing: 'g1', p_name: 'Mặt bên' })
    expect(storage.buckets[0]).toBe('goithau')
    expect(storage.copy).toHaveBeenCalledWith('pk1/g1.png', 'p1/d1/L7.png', { destinationBucket: 'drawings' })
    expect(rpc).toHaveBeenNthCalledWith(2, 'set_deck_layout_image', {
      p_layout: 'L7', p_image_path: 'p1/d1/L7.png', p_image_w: 1200, p_image_h: 900, p_drawing_name: 'Z.pdf', p_drawing_page: 1,
    })
    expect(result).toEqual({ layoutId: 'L7', drawingCopied: true })
  })

  it('falls back to download + upload, and keeps the layout when the file cannot be copied', async () => {
    rpc.mockResolvedValueOnce(ok('L7')).mockResolvedValueOnce(ok(null))
    storage.copy.mockResolvedValueOnce(fail('not allowed'))
    const blob = new Blob(['x'])
    storage.download.mockResolvedValueOnce(ok(blob))
    storage.upload.mockResolvedValueOnce(ok({}))
    expect(await copyGtDrawingToDeck({ deck: { id: 'd1' }, projectId: 'p1', drawing, name: null }))
      .toEqual({ layoutId: 'L7', drawingCopied: true })
    expect(rpc).toHaveBeenNthCalledWith(1, 'copy_gt_drawing_to_deck', { p_deck: 'd1', p_drawing: 'g1', p_name: null })
    expect(storage.upload).toHaveBeenCalledWith('p1/d1/L7.png', blob, { upsert: true, contentType: 'image/png' })

    rpc.mockReset()
    rpc.mockResolvedValueOnce(ok('L8'))
    storage.copy.mockResolvedValueOnce(fail('not allowed'))
    storage.download.mockResolvedValueOnce(fail('gone'))
    expect(await copyGtDrawingToDeck({ deck: { id: 'd1' }, projectId: 'p1', drawing, name: null }))
      .toEqual({ layoutId: 'L8', drawingCopied: false })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('surfaces the server\'s refusal and copies nothing', async () => {
    rpc.mockResolvedValueOnce(fail('Bản vẽ gói thầu chưa có zone'))
    await expect(copyGtDrawingToDeck({ deck: { id: 'd1' }, projectId: 'p1', drawing, name: null }))
      .rejects.toThrow('Bản vẽ gói thầu chưa có zone')
    expect(storage.copy).not.toHaveBeenCalled()
  })
})

describe('server texts are shown as they are (contract §4.6)', () => {
  const serverTexts = Object.values(LAYOUT_MSG)

  it.each(serverTexts)('passes «%s» through unchanged', async (text) => {
    rpc.mockResolvedValueOnce(fail(text, text === LAYOUT_MSG.adminOnly || text === LAYOUT_MSG.gsCannotDraw ? '42501' : 'P0001'))
    await expect(reorderLayouts('d1', [])).rejects.toThrow(text)
  })

  it('turns Postgres\'s English permission refusal into the app\'s message', async () => {
    rpc.mockResolvedValueOnce(fail('permission denied for function save_layout_cells', '42501'))
    await expect(saveLayoutCells('L1', [])).rejects.toThrow(NO_PERMISSION)
  })
})
