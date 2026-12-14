// Type only: the PNG shape the drawing upload takes, without pulling pdf.js in.
import type { RenderedPage } from '../pdfToPng'

/**
 * The width a drawing image is kept at, the same as a rendered PDF page
 * (`PDF_RENDER_WIDTH`, not imported: that module loads pdf.js). Zones are
 * stored normalised, so the size only decides how legible the sheet is and
 * keeps a photo of a plan under the bucket's 25 MB.
 */
export const RASTER_MAX_WIDTH = 2000

export const RASTER_READ_ERROR = 'Không đọc được file ảnh này'

/** The size an image of `width` × `height` is drawn at: as it is, or scaled down to RASTER_MAX_WIDTH. */
export function rasterSize(width: number, height: number): { width: number; height: number } {
  if (width <= RASTER_MAX_WIDTH) return { width, height }
  return { width: RASTER_MAX_WIDTH, height: Math.round((height * RASTER_MAX_WIDTH) / width) }
}

/**
 * A JPG or PNG drawing as a PNG (CR-5: the bucket holds PNG only), decoded
 * and re-encoded in the browser like a PDF page is rendered.
 */
export async function rasterToPng(file: File): Promise<RenderedPage> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(RASTER_READ_ERROR)
  }
  try {
    const { width, height } = rasterSize(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error(RASTER_READ_ERROR)
    context.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error(RASTER_READ_ERROR)
    return { blob, width, height }
  } finally {
    bitmap.close()
  }
}

/** A drawing file is a PDF by its type or, when the browser gives none, its extension. */
export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

/**
 * The PNG a drawing file becomes: the chosen page of a PDF (pdf.js loaded
 * here, on demand, through pdfToPng) or the re-encoded image.
 */
export async function drawingFileToPng(file: File, page: number): Promise<RenderedPage> {
  if (!isPdfFile(file)) return rasterToPng(file)
  const { renderPdfPage } = await import('../pdfToPng')
  return renderPdfPage(file, page)
}
