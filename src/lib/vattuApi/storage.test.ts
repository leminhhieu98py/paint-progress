import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_PERMISSION } from './shared'
import { VATTU_BUCKET, materialImagePath, repairFilePath, uploadVattuFile, vattuSignedUrls } from './storage'

const upload = vi.hoisted(() => vi.fn())
const createSignedUrls = vi.hoisted(() => vi.fn())
const storageFrom = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { storage: { from: storageFrom } } }))

beforeEach(() => {
  upload.mockReset()
  createSignedUrls.mockReset()
  storageFrom.mockReset()
  storageFrom.mockReturnValue({ upload, createSignedUrls })
})

describe('paths (0045 policies)', () => {
  it('names material images and repair files', () => {
    expect(VATTU_BUCKET).toBe('vattu')
    expect(materialImagePath('m1')).toBe('materials/m1.jpg')
    expect(repairFilePath('r1', 'pdf')).toBe('repairs/r1.pdf')
  })
})

describe('uploadVattuFile', () => {
  it('upserts into the vattu bucket with the content type', async () => {
    upload.mockResolvedValue({ data: {}, error: null })
    const blob = new Blob(['x'])
    await uploadVattuFile('materials/m1.jpg', blob, 'image/jpeg')
    expect(storageFrom).toHaveBeenCalledWith('vattu')
    expect(upload).toHaveBeenCalledWith('materials/m1.jpg', blob, { upsert: true, contentType: 'image/jpeg' })
  })

  it('shows a policy refusal as NO_PERMISSION, other errors as they are', async () => {
    upload.mockResolvedValue({ data: null, error: { message: 'new row violates row-level security policy' } })
    await expect(uploadVattuFile('materials/m1.jpg', new Blob(['x']), 'image/jpeg')).rejects.toThrow(NO_PERMISSION)
    upload.mockResolvedValue({ data: null, error: { message: 'The object exceeded the maximum allowed size' } })
    await expect(uploadVattuFile('repairs/r1.pdf', new Blob(['x']), 'application/pdf')).rejects.toThrow('The object exceeded the maximum allowed size')
  })
})

describe('vattuSignedUrls (B43: batched per page)', () => {
  it('signs ≤ 100 paths per call, once each, skipping the failed ones', async () => {
    const paths = Array.from({ length: 150 }, (_, i) => `materials/m${i}.jpg`)
    createSignedUrls.mockImplementation(async (chunk: string[]) => ({
      data: chunk.map((path) => ({ path, signedUrl: path === 'materials/m3.jpg' ? '' : `https://s/${path}`, error: path === 'materials/m3.jpg' ? 'Object not found' : null })),
      error: null,
    }))
    const urls = await vattuSignedUrls([...paths, 'materials/m0.jpg'])
    expect(createSignedUrls).toHaveBeenCalledTimes(2)
    expect(createSignedUrls.mock.calls[0][0]).toHaveLength(100)
    expect(createSignedUrls.mock.calls[1][0]).toHaveLength(50)
    expect(createSignedUrls.mock.calls[0][1]).toBe(3600)
    expect(urls.size).toBe(149)
    expect(urls.get('materials/m0.jpg')).toBe('https://s/materials/m0.jpg')
    expect(urls.has('materials/m3.jpg')).toBe(false)
  })

  it('makes no call for no paths, passes the expiry, throws the error', async () => {
    expect((await vattuSignedUrls([])).size).toBe(0)
    expect(createSignedUrls).not.toHaveBeenCalled()
    createSignedUrls.mockResolvedValue({ data: [], error: null })
    await vattuSignedUrls(['a'], 60)
    expect(createSignedUrls).toHaveBeenCalledWith(['a'], 60)
    createSignedUrls.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(vattuSignedUrls(['a'])).rejects.toThrow('boom')
  })
})
