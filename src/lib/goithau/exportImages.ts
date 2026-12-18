import { createHatchPattern } from '../../canvas/hatchPattern'
import { drawingColors } from '../../domain/goithau/bands'
import { flattenTree, itemLabel, type GtItemNode } from '../../domain/goithau/tree'
import type { GtDrawing, GtPackageData } from '../../domain/goithau/types'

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
/** DrawingCanvas: a step's fill and a band at this opacity, an unpainted zone this faint fill opaque. */
const STAGE_FILL_OPACITY = 0.45
const PLAIN_FILL = '#0000000A'
const ZONE_STROKE = '#FF000099'

export type GtDrawingImage =
  | { title: string; png: string; aspect: number }
  | { title: string; png: null; note: string }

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
    // Without it the canvas is tainted and cannot be read back.
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/** One drawing painted at DRAWING_WIDTH; null when it cannot be loaded or read back. */
async function paintDrawing(
  url: string,
  drawing: GtDrawing & { imageW: number; imageH: number },
  data: Pick<GtPackageData, 'zones' | 'states' | 'items' | 'steps' | 'pcts'>,
): Promise<string | null> {
  const img = await loadImage(url)
  if (img === null) return null
  const width = DRAWING_WIDTH
  const height = Math.round((drawing.imageH * width) / drawing.imageW)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  // White underneath: a transparent PNG would land on Excel's grey and lose its linework.
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(img, 0, 0, width, height)

  const zones = data.zones.filter((z) => z.drawingId === drawing.id)
  const paint = drawingColors(zones, data.states, data.items, data.steps, data.pcts)
  const box = (z: { x: number; y: number; w: number; h: number }) =>
    [z.x * width, z.y * height, z.w * width, z.h * height] as const

  // The cells layer: fill and outline at the shape's opacity, as Konva draws a Rect.
  ctx.lineWidth = 1
  ctx.strokeStyle = ZONE_STROKE
  for (const z of zones) {
    const color = paint.cellColors[z.code]
    ctx.globalAlpha = color === undefined ? 1 : STAGE_FILL_OPACITY
    ctx.fillStyle = color ?? PLAIN_FILL
    ctx.fillRect(...box(z))
    ctx.strokeRect(...box(z))
  }

  // The bands layer: left to right inside the zone, never past its edge.
  ctx.globalAlpha = STAGE_FILL_OPACITY
  for (const z of zones) {
    let cum = 0
    for (const band of paint.cellBands[z.code] ?? []) {
      const start = Math.min(Math.max(cum, 0), 1)
      const fraction = Math.max(0, Math.min(band.fraction, 1 - start))
      cum += band.fraction
      ctx.fillStyle = band.color
      ctx.fillRect((z.x + start * z.w) * width, z.y * height, fraction * z.w * width, z.h * height)
    }
  }
  ctx.globalAlpha = 1

  // The hatch layer over the unassigned zones.
  const tile = createHatchPattern()
  const pattern = tile === null ? null : ctx.createPattern(tile, 'repeat')
  if (pattern !== null) {
    const hatched = new Set(paint.hatchedCodes)
    ctx.fillStyle = pattern
    for (const z of zones) if (hatched.has(z.code)) ctx.fillRect(...box(z))
  }

  try {
    // ExcelJS takes the payload without its `data:image/png;base64,` prefix.
    return canvas.toDataURL('image/png').split(',')[1] ?? null
  } catch {
    // A canvas tainted by a cross-origin image throws here.
    return null
  }
}

/**
 * Every zones-mode drawing's picture (`urls`: the signed image URLs the
 * package page holds, by drawing id), one after the other so a package of
 * many drawings does not hold every image in memory at once.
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
      out.push({ title, png: null, note: DRAWING_NO_IMAGE })
      continue
    }
    const url = urls[drawing.id]
    const png = url === undefined ? null : await paintDrawing(url, { ...drawing, imageW, imageH }, data)
    out.push(png === null ? { title, png: null, note: DRAWING_UNPAINTABLE } : { title, png, aspect: imageH / imageW })
  }
  return out
}
