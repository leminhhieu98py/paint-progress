// Type only: the PNG shape the drawing upload takes, without pulling pdf.js in.
import type { RenderedPage } from '../pdfToPng'

/**
 * The longest side a drawing image is kept at: a rendered PDF page is this
 * wide (`PDF_RENDER_WIDTH`, not imported: that module loads pdf.js), and a
 * photo or scan of a plan, landscape or portrait, is held to the same size.
 * Zones are stored normalised, so the size only decides how legible the
 * sheet is; together with DRAWING_MAX_BYTES it keeps uploads in the bucket.
 */
export const RASTER_MAX_SIDE = 2000

/** The goithau bucket's file limit (0054: 26 214 400 bytes, CR-5). */
export const DRAWING_MAX_BYTES = 25 * 1024 * 1024

export const DRAWING_TOO_LARGE = 'Ảnh bản vẽ vượt 25 MB, hãy chọn trang hoặc ảnh nhỏ hơn'

export const RASTER_READ_ERROR = 'Không đọc được file ảnh này'

/** The size an image of `width` × `height` is drawn at: as it is, or scaled so its long side is RASTER_MAX_SIDE. */
export function rasterSize(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height)
  if (long <= RASTER_MAX_SIDE) return { width, height }
  const scale = RASTER_MAX_SIDE / long
  return width >= height
    ? { width: RASTER_MAX_SIDE, height: Math.round(height * scale) }
    : { width: Math.round(width * scale), height: RASTER_MAX_SIDE }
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
