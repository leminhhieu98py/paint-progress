import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addDrawing, copyDeckDrawing, createDrawing, deleteDrawing, renameDrawing, uploadDrawingImage } from './drawings'

const rpc = vi.hoisted(() => vi.fn())
const upload = vi.hoisted(() => vi.fn())
const copy = vi.hoisted(() => vi.fn())
const download = vi.hoisted(() => vi.fn())
const remove = vi.hoisted(() => vi.fn())
const storageFrom = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { rpc, storage: { from: storageFrom } } }))

const png = { blob: new Blob(['png']), width: 2000, height: 1000 }

/** rpc answers by function name; `fail` names the ones that refuse. */
function answer(results: Record<string, unknown>, fail: Record<string, string> = {}) {
  rpc.mockImplementation(async (name: string) =>
    name in fail ? { data: null, error: { code: 'P0001', message: fail[name] } } : { data: results[name] ?? null, error: null })
}

beforeEach(() => {
  for (const f of [rpc, upload, copy, download, remove, storageFrom]) f.mockReset()
  storageFrom.mockReturnValue({ upload, copy, download, remove })
  upload.mockResolvedValue({ data: {}, error: null })
  copy.mockResolvedValue({ data: {}, error: null })
  remove.mockResolvedValue({ data: [], error: null })
})

describe('createDrawing / renameDrawing', () => {
  it('send their params', async () => {
    answer({ gt_create_drawing: 'd1' })
    expect(await createDrawing('p1', 'Mặt bằng')).toBe('d1')
    await renameDrawing('d1', 'Mặt bằng 2')
    expect(rpc.mock.calls).toEqual([
      ['gt_create_drawing', { p_package: 'p1', p_name: 'Mặt bằng' }],
      ['gt_rename_drawing', { p_drawing: 'd1', p_name: 'Mặt bằng 2' }],
    ])
  })
})

describe('uploadDrawingImage', () => {
  it('uploads to goithau then records the image with gt_set_drawing_image', async () => {
    answer({ gt_set_drawing_image: 'p1/d1.png' })
    expect(await uploadDrawingImage({ id: 'd1', packageId: 'p1' }, png, { name: 'A01.pdf', page: 2 })).toBe('p1/d1.png')
    expect(storageFrom).toHaveBeenCalledWith('goithau')
    expect(upload).toHaveBeenCalledWith('p1/d1.png', png.blob, { upsert: true, contentType: 'image/png' })
    expect(rpc).toHaveBeenCalledWith('gt_set_drawing_image', {
      p_drawing: 'd1', p_image_w: 2000, p_image_h: 1000, p_drawing_name: 'A01.pdf', p_drawing_page: 2,
    })
    expect(upload.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0])
  })

  it('records nothing when the upload fails', async () => {
    upload.mockResolvedValue({ data: null, error: { message: 'The object exceeded the maximum allowed size' } })
    await expect(uploadDrawingImage({ id: 'd1', packageId: 'p1' }, png, { name: 'a.png', page: null }))
      .rejects.toThrow('The object exceeded the maximum allowed size')
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('addDrawing', () => {
  it('creates then uploads, returning the drawing id', async () => {
    answer({ gt_create_drawing: 'd1', gt_set_drawing_image: 'p1/d1.png' })
    expect(await addDrawing('p1', 'Mặt bằng', png, { name: 'a.pdf', page: 1 })).toBe('d1')
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['gt_create_drawing', 'gt_set_drawing_image'])
  })

  it('deletes the new drawing when the upload fails, and rethrows', async () => {
    answer({ gt_create_drawing: 'd1', gt_delete_drawing: null })
    upload.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(addDrawing('p1', 'Mặt bằng', png, { name: 'a.pdf', page: 1 })).rejects.toThrow('boom')
    expect(rpc).toHaveBeenLastCalledWith('gt_delete_drawing', { p_drawing: 'd1' })
  })

  it('removes an uploaded file when recording the image fails', async () => {
    answer({ gt_create_drawing: 'd1', gt_delete_drawing: null }, { gt_set_drawing_image: 'Kích thước bản vẽ không hợp lệ' })
    await expect(addDrawing('p1', 'Mặt bằng', png, { name: 'a.pdf', page: 1 })).rejects.toThrow('Kích thước bản vẽ không hợp lệ')
    expect(rpc).toHaveBeenLastCalledWith('gt_delete_drawing', { p_drawing: 'd1' })
    expect(remove).toHaveBeenCalledWith(['p1/d1.png'])
  })

  it('still rethrows the upload error when the clean-up fails too', async () => {
    answer({ gt_create_drawing: 'd1' }, { gt_delete_drawing: 'Không tìm thấy bản vẽ' })
    upload.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(addDrawing('p1', 'Mặt bằng', png, { name: 'a.pdf', page: 1 })).rejects.toThrow('boom')
  })
})

describe('deleteDrawing', () => {
  it('deletes and removes its file', async () => {
    answer({ gt_delete_drawing: 'p1/d1.png' })
    expect(await deleteDrawing('d1')).toEqual({ fileRemoved: true })
    expect(rpc).toHaveBeenCalledWith('gt_delete_drawing', { p_drawing: 'd1' })
    expect(remove).toHaveBeenCalledWith(['p1/d1.png'])
    remove.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await deleteDrawing('d1')).toEqual({ fileRemoved: false })
  })

  it('has nothing to remove without an image; throws a refusal before storage', async () => {
    answer({ gt_delete_drawing: null })
    expect(await deleteDrawing('d1')).toEqual({ fileRemoved: true })
    expect(remove).not.toHaveBeenCalled()
    answer({}, { gt_delete_drawing: 'Bản vẽ có zone đã có tiến độ, không xoá được: Z1' })
    await expect(deleteDrawing('d1')).rejects.toThrow('Bản vẽ có zone đã có tiến độ, không xoá được: Z1')
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('copyDeckDrawing (GT-DRW-7, R-BUCKET, AM-10)', () => {
  const deck = { id: 'deck1', imagePath: 'pr1/deck1.png' }

  it('creates the drawing, copies the image, then the zones -- and never sets the image again', async () => {
    answer({ gt_create_drawing: 'd1', gt_copy_deck_zones: 12 })
    expect(await copyDeckDrawing('p1', 'Sàn 1', deck)).toEqual({ drawingId: 'd1', zones: 12 })
    expect(copy).toHaveBeenCalledWith('pr1/deck1.png', 'p1/d1.png', { destinationBucket: 'goithau' })
    expect(rpc.mock.calls).toEqual([
      ['gt_create_drawing', { p_package: 'p1', p_name: 'Sàn 1' }],
      ['gt_copy_deck_zones', { p_drawing: 'd1', p_deck: 'deck1' }],
    ])
    expect(copy.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[1])
  })

  it('deletes the drawing when the image copy fails', async () => {
    answer({ gt_create_drawing: 'd1' })
    copy.mockResolvedValue({ data: null, error: { message: 'denied' } })
    download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    await expect(copyDeckDrawing('p1', 'Sàn 1', deck)).rejects.toThrow('Object not found')
    expect(rpc).toHaveBeenLastCalledWith('gt_delete_drawing', { p_drawing: 'd1' })
  })

  it('deletes the drawing and its copied file when the zones are refused', async () => {
    // The row never got its image_path, so gt_delete_drawing names no file: the wrapper removes the copy itself.
    answer({ gt_create_drawing: 'd1', gt_delete_drawing: null }, { gt_copy_deck_zones: 'Mã ô không dùng được làm mã zone: C1, c1' })
    await expect(copyDeckDrawing('p1', 'Sàn 1', deck)).rejects.toThrow('Mã ô không dùng được làm mã zone: C1, c1')
    expect(rpc).toHaveBeenLastCalledWith('gt_delete_drawing', { p_drawing: 'd1' })
    expect(remove).toHaveBeenCalledWith(['p1/d1.png'])
  })

  it('has nothing to clean up when the drawing itself is refused', async () => {
    answer({}, { gt_create_drawing: 'Tên bản vẽ «Sàn 1» đã có trong gói' })
    await expect(copyDeckDrawing('p1', 'Sàn 1', deck)).rejects.toThrow('Tên bản vẽ «Sàn 1» đã có trong gói')
    expect(copy).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})

describe('copyDeckDrawing from one layout of the deck (contract-rel5 §4.2)', () => {
  const deck = { id: 'deck1', imagePath: 'pr1/deck1.png' }
  const layout = { id: 'lay2', imagePath: 'pr1/deck1/lay2.png' }

  it('copies the layout’s image and names the layout to gt_copy_deck_zones', async () => {
    answer({ gt_create_drawing: 'd1', gt_copy_deck_zones: 7 })
    expect(await copyDeckDrawing('p1', 'Sàn 1 · Bản vẽ 2', deck, layout)).toEqual({ drawingId: 'd1', zones: 7 })
    expect(copy).toHaveBeenCalledWith('pr1/deck1/lay2.png', 'p1/d1.png', { destinationBucket: 'goithau' })
    expect(rpc.mock.calls).toEqual([
      ['gt_create_drawing', { p_package: 'p1', p_name: 'Sàn 1 · Bản vẽ 2' }],
      ['gt_copy_deck_zones', { p_drawing: 'd1', p_deck: 'deck1', p_layout: 'lay2' }],
    ])
  })

  it('cleans up as the deck path does when the layout’s zones are refused', async () => {
    answer({ gt_create_drawing: 'd1', gt_delete_drawing: null }, { gt_copy_deck_zones: 'Sàn chưa có bản vẽ' })
    await expect(copyDeckDrawing('p1', 'Sàn 1', deck, layout)).rejects.toThrow('Sàn chưa có bản vẽ')
    expect(rpc).toHaveBeenLastCalledWith('gt_delete_drawing', { p_drawing: 'd1' })
    expect(remove).toHaveBeenCalledWith(['p1/d1.png'])
  })
})
