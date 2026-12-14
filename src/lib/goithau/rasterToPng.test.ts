import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DRAWING_MAX_BYTES, RASTER_MAX_SIDE, RASTER_READ_ERROR, drawingFileToPng, isPdfFile, rasterSize, rasterToPng,
} from './rasterToPng'

const pdf = vi.hoisted(() => ({ renderPdfPage: vi.fn() }))
vi.mock('../pdfToPng', () => ({ renderPdfPage: (file: File, page: number) => pdf.renderPdfPage(file, page) }))

describe('rasterSize', () => {
  it('keeps an image no wider than the limit as it is', () => {
    expect(rasterSize(1600, 900)).toEqual({ width: 1600, height: 900 })
    expect(rasterSize(RASTER_MAX_SIDE, 1000)).toEqual({ width: RASTER_MAX_SIDE, height: 1000 })
  })

  it('scales a wider image down to the limit, keeping its proportions', () => {
    expect(rasterSize(4000, 3000)).toEqual({ width: 2000, height: 1500 })
    expect(rasterSize(6000, 1001)).toEqual({ width: 2000, height: 334 })
  })

  it('caps the long side: a tall image is scaled by its height', () => {
    expect(rasterSize(1000, 4000)).toEqual({ width: 500, height: 2000 })
    expect(rasterSize(1500, 2500)).toEqual({ width: 1200, height: 2000 })
    expect(rasterSize(900, RASTER_MAX_SIDE)).toEqual({ width: 900, height: RASTER_MAX_SIDE })
  })
})

describe('rasterToPng', () => {
  const realCreate = globalThis.createImageBitmap
  afterEach(() => {
    globalThis.createImageBitmap = realCreate
    vi.restoreAllMocks()
  })

  function stubCanvas(blob: Blob | null) {
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb, mime) {
      expect(mime).toBe('image/png')
      cb(blob)
    })
    return { drawImage, toBlob }
  }

  it('re-encodes a JPG or PNG as a PNG of the drawn size', async () => {
    const close = vi.fn()
    globalThis.createImageBitmap = vi.fn().mockResolvedValue({ width: 4000, height: 2000, close }) as never
    const png = new Blob(['png'], { type: 'image/png' })
    const { drawImage } = stubCanvas(png)
    const file = new File(['jpg'], 'mat-bang.jpg', { type: 'image/jpeg' })

    const page = await rasterToPng(file)

    expect(globalThis.createImageBitmap).toHaveBeenCalledWith(file)
    expect(page).toEqual({ blob: png, width: 2000, height: 1000 })
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2000, 1000)
    expect(close).toHaveBeenCalled()
  })

  it('says the file could not be read when the browser cannot decode it', async () => {
    globalThis.createImageBitmap = vi.fn().mockRejectedValue(new Error('InvalidStateError')) as never
    await expect(rasterToPng(new File(['x'], 'hong.png', { type: 'image/png' }))).rejects.toThrow(RASTER_READ_ERROR)
  })

  it('says the file could not be read when the PNG cannot be produced', async () => {
    globalThis.createImageBitmap = vi.fn().mockResolvedValue({ width: 10, height: 10, close: vi.fn() }) as never
    stubCanvas(null)
    await expect(rasterToPng(new File(['x'], 'a.png', { type: 'image/png' }))).rejects.toThrow(RASTER_READ_ERROR)
  })
})

describe('isPdfFile', () => {
  it('knows a PDF by its type or its extension', () => {
    expect(isPdfFile(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).toBe(true)
    expect(isPdfFile(new File(['x'], 'B.PDF', { type: '' }))).toBe(true)
    expect(isPdfFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBe(false)
  })
})

describe('drawingFileToPng', () => {
  const realCreate = globalThis.createImageBitmap
  afterEach(() => {
    globalThis.createImageBitmap = realCreate
    vi.restoreAllMocks()
  })

  it('renders the chosen page of a PDF', async () => {
    const page = { blob: new Blob(['p']), width: 2000, height: 1400 }
    pdf.renderPdfPage.mockResolvedValue(page)
    const file = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })
    expect(await drawingFileToPng(file, 2)).toBe(page)
    expect(pdf.renderPdfPage).toHaveBeenCalledWith(file, 2)
  })

  it('re-encodes an image', async () => {
    pdf.renderPdfPage.mockReset()
    globalThis.createImageBitmap = vi.fn().mockResolvedValue({ width: 10, height: 20, close: vi.fn() }) as never
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    const png = new Blob(['png'])
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(png))
    expect(await drawingFileToPng(new File(['x'], 'a.jpg', { type: 'image/jpeg' }), 1))
      .toEqual({ blob: png, width: 10, height: 20 })
    expect(pdf.renderPdfPage).not.toHaveBeenCalled()
  })
})

describe('DRAWING_MAX_BYTES', () => {
  it('is the bucket\'s 25 MiB', () => {
    expect(DRAWING_MAX_BYTES).toBe(25 * 1024 * 1024)
  })
})
