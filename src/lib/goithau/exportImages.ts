import { createHatchPattern } from '../../canvas/hatchPattern'
import { tracePoly } from '../../canvas/shapePath'
import { drawingColors } from '../../domain/goithau/bands'
import { flattenTree, itemLabel, type GtItemNode } from '../../domain/goithau/tree'
import type { GtDrawing, GtPackageData, GtZone } from '../../domain/goithau/types'

/**
 * The drawings of the Gói thầu report (R8-XLS-2): one picture per drawing
 * that holds a zones-mode item, painted with today's progress colours as the
 * Tiến độ canvas paints them (`drawingColors`: a step's colour, a percent
 * item's bands, an unassigned zone hatched). Drawn straight onto a detached
 * `<canvas>` with the 2D context, as `deckSnapshot` does for the Sàn report:
 * the export runs over every drawing while at most one is on screen.
 *
 * Nothing here throws: a drawing that cannot be loaded or read back (a
 * cross-origin image taints the canvas) comes back without a picture and a
 * line saying so, and the workbook keeps its numbers.
 */

export const DRAWING_UNPAINTABLE = 'Không tải được bản vẽ'
/** As the Tổng quan tile says it. */
export const DRAWING_NO_IMAGE = 'Bản vẽ chưa có ảnh'

/** The picture's width: bay codes stay readable when printed (deckSnapshot's figure). */
const DRAWING_WIDTH = 1400
/** Browsers refuse (or return an empty data URL for) larger canvases; a very tall drawing is drawn narrower. */
const MAX_CANVAS_AREA = 16e6
/** An image that has not loaded by then is given up on, so one stuck request cannot hold the export. */
const LOAD_TIMEOUT_MS = 15_000
/** JPEG on the white ground: a fraction of a PNG's size for a scanned drawing. */
const JPEG_QUALITY = 0.85
/** DrawingCanvas: a step's fill and a band at this opacity, an unpainted zone this faint fill opaque. */
const STAGE_FILL_OPACITY = 0.45
const PLAIN_FILL = '#0000000A'
const ZONE_STROKE = '#FF000099'

/** `jpeg`: base64 without its `data:` prefix; `aspect`: height / width. */
export type GtDrawingImage =
  | { title: string; jpeg: string; aspect: number }
  | { title: string; jpeg: null; note: string }

/** A zones-mode drawing of the report and its title «<tên bản vẽ> — <hạng mục>». */
export interface GtExportDrawing {
  drawing: GtDrawing
  title: string
}

/**
 * The drawings holding a zones-mode leaf (attached to it, or one of its zones
 * on it, as Tiến độ lists a drawing's items), in their order; a drawing of
 * percent items only has no picture.
 */
export function exportDrawings(data: Pick<GtPackageData, 'drawings' | 'zones'>, nodes: GtItemNode[]): GtExportDrawing[] {
  const leaves = flattenTree(nodes).filter((n) => n.isLeaf && n.item.mode === 'zones')
  return [...data.drawings]
    .sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
    .flatMap((drawing) => {
      const held = new Set(data.zones.flatMap((z) => (z.drawingId === drawing.id && z.itemId !== null ? [z.itemId] : [])))
      const on = leaves.filter((n) => n.item.drawingId === drawing.id || held.has(n.item.id))
      return on.length === 0 ? [] : [{ drawing, title: `${drawing.name} — ${on.map(itemLabel).join(', ')}` }]
    })
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    const timer = setTimeout(() => resolve(null), LOAD_TIMEOUT_MS)
    const done = (value: HTMLImageElement | null) => {
      clearTimeout(timer)
      resolve(value)
    }
    // Without it the canvas is tainted and cannot be read back.
    img.crossOrigin = 'anonymous'
    img.onload = () => done(img)
    img.onerror = () => done(null)
    img.src = url
  })
}

/** DRAWING_WIDTH wide, or narrower when that would pass MAX_CANVAS_AREA; the drawing's proportions kept. */
function canvasSize(imageW: number, imageH: number): { width: number; height: number } {
  let width = DRAWING_WIDTH
  if (width * ((imageH * width) / imageW) > MAX_CANVAS_AREA) width = Math.floor(Math.sqrt((MAX_CANVAS_AREA * imageW) / imageH))
  return { width, height: Math.round((imageH * width) / imageW) }
}

/** One drawing painted as a JPEG (canvasSize); null when it cannot be loaded, read back or encoded. */
async function paintDrawing(
  url: string,
  drawing: GtDrawing & { imageW: number; imageH: number },
  data: Pick<GtPackageData, 'zones' | 'states' | 'items' | 'steps' | 'pcts'>,
): Promise<string | null> {
  const img = await loadImage(url)
  if (img === null) return null
  const { width, height } = canvasSize(drawing.imageW, drawing.imageH)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  // White underneath: JPEG has no alpha, and a transparent drawing would come out black.
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(img, 0, 0, width, height)

  const zones = data.zones.filter((z) => z.drawingId === drawing.id)
  const paint = drawingColors(zones, data.states, data.items, data.steps, data.pcts)
  const box = (z: GtZone) => [z.x * width, z.y * height, z.w * width, z.h * height] as const
  /** The path of a zone drawn free, or false: a rectangle needs none. */
  const traced = (z: GtZone): boolean => {
    if (!z.poly) return false
    ctx.beginPath()
    tracePoly(ctx, z.poly, width, height)
    return true
  }

  // The cells layer: fill and outline at the shape's opacity, as Konva draws them.
  ctx.lineWidth = 1
  ctx.strokeStyle = ZONE_STROKE
  for (const z of zones) {
    const color = paint.cellColors[z.code]
    ctx.globalAlpha = color === undefined ? 1 : STAGE_FILL_OPACITY
    ctx.fillStyle = color ?? PLAIN_FILL
    if (traced(z)) {
      ctx.fill()
      ctx.stroke()
    } else {
      ctx.fillRect(...box(z))
      ctx.strokeRect(...box(z))
    }
  }

  // The bands layer: left to right inside the zone, never past its edge, and cut to a shape drawn free.
  ctx.globalAlpha = STAGE_FILL_OPACITY
  for (const z of zones) {
    const bands = paint.cellBands[z.code]
    if (bands === undefined) continue
    let cum = 0
    if (z.poly) ctx.save()
    if (traced(z)) ctx.clip()
    for (const band of bands) {
      const start = Math.min(Math.max(cum, 0), 1)
      const fraction = Math.max(0, Math.min(band.fraction, 1 - start))
      cum += band.fraction
      ctx.fillStyle = band.color
      ctx.fillRect((z.x + start * z.w) * width, z.y * height, fraction * z.w * width, z.h * height)
    }
    if (z.poly) ctx.restore()
  }
  ctx.globalAlpha = 1

  // The hatch layer over the unassigned zones.
  const tile = createHatchPattern()
  const pattern = tile === null ? null : ctx.createPattern(tile, 'repeat')
  if (pattern !== null) {
    const hatched = new Set(paint.hatchedCodes)
    ctx.fillStyle = pattern
    for (const z of zones) {
      if (!hatched.has(z.code)) continue
      if (traced(z)) ctx.fill()
      else ctx.fillRect(...box(z))
    }
  }

  try {
    // ExcelJS takes the payload without its `data:image/jpeg;base64,` prefix; a canvas the browser could not
    // allocate encodes to an empty `data:,`.
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY).split(',')[1] || null
  } catch {
    // A canvas tainted by a cross-origin image throws here.
    return null
  }
}

/**
 * Every zones-mode drawing's picture (`urls`: signed image URLs by drawing
 * id), painted one after the other so only one decoded image and canvas are
 * alive at a time; the encoded JPEGs are all kept until the workbook is
 * written.
 */
export async function gtDrawingImages(
  data: Pick<GtPackageData, 'drawings' | 'zones' | 'states' | 'items' | 'steps' | 'pcts'>,
  nodes: GtItemNode[],
  urls: Record<string, string>,
): Promise<GtDrawingImage[]> {
  const out: GtDrawingImage[] = []
  for (const { drawing, title } of exportDrawings(data, nodes)) {
    const { imageW, imageH } = drawing
    if (drawing.imagePath === null || imageW === null || imageH === null || imageW <= 0 || imageH <= 0) {
      out.push({ title, jpeg: null, note: DRAWING_NO_IMAGE })
      continue
    }
    const url = urls[drawing.id]
    const jpeg = url === undefined ? null : await paintDrawing(url, { ...drawing, imageW, imageH }, data)
    out.push(jpeg === null ? { title, jpeg: null, note: DRAWING_UNPAINTABLE } : { title, jpeg, aspect: imageH / imageW })
  }
  return out
}
