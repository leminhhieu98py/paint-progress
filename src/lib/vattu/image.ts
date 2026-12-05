import { VtFileError } from './xlsx'

/**
 * A material photo as stored (CAT-2): picked or taken on a phone, scaled in
 * the browser so its long side is at most 1600 px, re-encoded as JPEG q 0.82
 * and refused above 2 MB -- a phone photo is 3-12 MB, and the catalogue
 * shows these as thumbnails. `createImageBitmap` applies the photo's EXIF
 * orientation, so a portrait shot stays upright. Transparent areas (a PNG
 * from Linh's workbook) are painted white, since JPEG has no alpha.
 */

export interface ResizeOptions {
  maxSide?: number
  quality?: number
  maxBytes?: number
}

export async function resizeToJpeg(input: Blob, opts: ResizeOptions = {}): Promise<Blob> {
  const maxSide = opts.maxSide ?? 1600
  const quality = opts.quality ?? 0.82
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(input)
  } catch {
    throw new VtFileError('Không đọc được ảnh')
  }
  let blob: Blob | null
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new VtFileError('Không đọc được ảnh')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  } finally {
    bitmap.close()
  }
  if (!blob) throw new VtFileError('Không đọc được ảnh')
  if (blob.size > maxBytes) throw new VtFileError('Ảnh lớn hơn 2 MB sau khi nén')
  return blob
}
