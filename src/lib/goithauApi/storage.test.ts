import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GOITHAU_BUCKET, copyDeckImage, gtDrawingPath, gtSignedUrls, removeGtFiles } from './storage'

const copy = vi.hoisted(() => vi.fn())
const download = vi.hoisted(() => vi.fn())
const upload = vi.hoisted(() => vi.fn())
const remove = vi.hoisted(() => vi.fn())
const createSignedUrls = vi.hoisted(() => vi.fn())
const storageFrom = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { storage: { from: storageFrom } } }))

beforeEach(() => {
  for (const f of [copy, download, upload, remove, createSignedUrls, storageFrom]) f.mockReset()
  storageFrom.mockReturnValue({ copy, download, upload, remove, createSignedUrls })
})

describe('paths', () => {
  it('names the bucket and a drawing’s file (R-BUCKET)', () => {
    expect(GOITHAU_BUCKET).toBe('goithau')
    expect(gtDrawingPath('p1', 'd1')).toBe('p1/d1.png')
  })
})

describe('copyDeckImage (CR-5)', () => {
  it('copies across buckets from drawings to goithau', async () => {
    copy.mockResolvedValue({ data: {}, error: null })
    await copyDeckImage('pr1/deck1.png', 'p1/d1.png')
    expect(storageFrom).toHaveBeenCalledWith('drawings')
    expect(copy).toHaveBeenCalledWith('pr1/deck1.png', 'p1/d1.png', { destinationBucket: 'goithau' })
    expect(download).not.toHaveBeenCalled()
  })

  it('falls back to download + upload when the copy is refused', async () => {
    const blob = new Blob(['png'])
    copy.mockResolvedValue({ data: null, error: { message: 'not allowed' } })
    download.mockResolvedValue({ data: blob, error: null })
    upload.mockResolvedValue({ data: {}, error: null })
    await copyDeckImage('pr1/deck1.png', 'p1/d1.png')
    expect(download).toHaveBeenCalledWith('pr1/deck1.png')
    expect(upload).toHaveBeenCalledWith('p1/d1.png', blob, { upsert: true, contentType: 'image/png' })
    expect(storageFrom.mock.calls.map((c) => c[0])).toEqual(['drawings', 'drawings', 'goithau'])
  })

  it('throws when the fallback fails too, an RLS refusal as NO_PERMISSION', async () => {
    copy.mockResolvedValue({ data: null, error: { message: 'not allowed' } })
    download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    await expect(copyDeckImage('a', 'b')).rejects.toThrow('Object not found')
    download.mockResolvedValue({ data: new Blob(['x']), error: null })
    upload.mockResolvedValue({ data: null, error: { message: 'new row violates row-level security policy' } })
    await expect(copyDeckImage('a', 'b')).rejects.toThrow('Bạn không có quyền thực hiện thao tác này')
  })
})

describe('gtSignedUrls', () => {
  it('signs ≤ 100 distinct paths per call, skipping the unsignable', async () => {
    createSignedUrls.mockImplementation(async (chunk: string[]) => ({
      data: chunk.map((path) => ({
        path, signedUrl: path === 'p/3.png' ? '' : `https://s/${path}`, error: path === 'p/3.png' ? 'Object not found' : null,
      })),
      error: null,
    }))
    const paths = Array.from({ length: 120 }, (_, i) => `p/${i}.png`)
    const urls = await gtSignedUrls([...paths, 'p/0.png'])
    expect(storageFrom).toHaveBeenCalledWith('goithau')
    expect(createSignedUrls.mock.calls.map((c) => [c[0].length, c[1]])).toEqual([[100, 3600], [20, 3600]])
    expect(urls.size).toBe(119)
    expect(urls.has('p/3.png')).toBe(false)
  })

  it('makes no call for no paths and throws a failed batch', async () => {
    expect((await gtSignedUrls([])).size).toBe(0)
    expect(createSignedUrls).not.toHaveBeenCalled()
    createSignedUrls.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(gtSignedUrls(['a'], 60)).rejects.toThrow('boom')
    expect(createSignedUrls).toHaveBeenCalledWith(['a'], 60)
  })
})

describe('removeGtFiles', () => {
  it('removes in one call and says whether it worked', async () => {
    remove.mockResolvedValue({ data: [], error: null })
    expect(await removeGtFiles(['a', 'b'])).toBe(true)
    expect(remove).toHaveBeenCalledWith(['a', 'b'])
    remove.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await removeGtFiles(['a'])).toBe(false)
    remove.mockReset()
    expect(await removeGtFiles([])).toBe(true)
    expect(remove).not.toHaveBeenCalled()
  })
})
