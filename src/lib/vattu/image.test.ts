import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resizeToJpeg } from './image'
import { VtFileError } from './xlsx'

/** jsdom has neither createImageBitmap nor a canvas: both are stubbed, recording what the code asks of them. */
let bitmap: { width: number; height: number; close: ReturnType<typeof vi.fn> }
let outputBytes: number
const drawImage = vi.fn()
const fillRect = vi.fn()
const toBlob = vi.fn()
let canvas: { width: number; height: number } | null = null

beforeEach(() => {
  bitmap = { width: 4000, height: 3000, close: vi.fn() }
  outputBytes = 300_000
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ({ drawImage, fillRect, fillStyle: '' })) as unknown as HTMLCanvasElement['getContext'],
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string, quality?: unknown) {
    canvas = { width: this.width, height: this.height }
    toBlob(type, quality)
    cb(new Blob([new Uint8Array(outputBytes)], { type: 'image/jpeg' }))
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  drawImage.mockReset()
  fillRect.mockReset()
  toBlob.mockReset()
  canvas = null
})

describe('resizeToJpeg', () => {
  it('scales the long side down to 1600 px and encodes JPEG at quality 0.82 (CAT-2)', async () => {
    const out = await resizeToJpeg(new Blob(['photo'], { type: 'image/png' }))
    expect(canvas).toMatchObject({ width: 1600, height: 1200 })
    expect(fillRect).toHaveBeenCalledWith(0, 0, 1600, 1200)
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1600, 1200)
    expect(toBlob).toHaveBeenCalledWith('image/jpeg', 0.82)
    expect(out.type).toBe('image/jpeg')
    expect(bitmap.close).toHaveBeenCalled()
  })

  it('never enlarges a small or portrait photo past its own size', async () => {
    bitmap = { width: 900, height: 2400, close: vi.fn() }
    await resizeToJpeg(new Blob(['photo']))
    expect(canvas).toMatchObject({ width: 600, height: 1600 })
    bitmap = { width: 800, height: 600, close: vi.fn() }
    await resizeToJpeg(new Blob(['photo']), { maxSide: 1600, quality: 0.7 })
    expect(canvas).toMatchObject({ width: 800, height: 600 })
    expect(toBlob).toHaveBeenLastCalledWith('image/jpeg', 0.7)
  })

  it('refuses a result over 2 MB', async () => {
    outputBytes = 2 * 1024 * 1024 + 1
    await expect(resizeToJpeg(new Blob(['photo']))).rejects.toEqual(new VtFileError('Ảnh lớn hơn 2 MB sau khi nén'))
  })

  it('refuses something the browser cannot decode', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('bad') }))
    await expect(resizeToJpeg(new Blob(['not an image']))).rejects.toEqual(new VtFileError('Không đọc được ảnh'))
  })
})
