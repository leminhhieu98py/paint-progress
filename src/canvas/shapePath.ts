import { widthAtArea, type Shape } from '../domain/shape'
import type { Point } from '../domain/types'

/** What `tracePoly` needs of a context: Konva's and the browser's both have it. */
interface PathContext {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  closePath(): void
}

/** The outline of a cell drawn free, scaled to a picture of `width` × `height`; the caller begins the path. */
export function tracePoly(ctx: PathContext, poly: readonly Point[], width: number, height: number): void {
  poly.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x * width, y * height)
    else ctx.lineTo(x * width, y * height)
  })
  ctx.closePath()
}

/**
 * The note flag of a cell drawn free, as `Line` points: a triangle of `size`
 * px along the two sides of the corner furthest to the top right, so it lies
 * on the shape where a rectangle's flag lies in its own top right corner.
 */
export function noteFlag(poly: readonly Point[], width: number, height: number, size: number): number[] {
  const p = poly.map(([x, y]) => ({ x: x * width, y: y * height }))
  let at = 0
  p.forEach((c, i) => {
    const lead = c.x - c.y - (p[at].x - p[at].y)
    if (lead > 0 || (lead === 0 && c.x > p[at].x)) at = i
  })
  const corner = p[at]
  const along = (to: { x: number; y: number }) => {
    const length = Math.hypot(to.x - corner.x, to.y - corner.y)
    const part = Math.min(1, size / length)
    return { x: corner.x + (to.x - corner.x) * part, y: corner.y + (to.y - corner.y) * part }
  }
  // Left side first, as the rectangle's flag, whichever way round the shape was drawn.
  const [first, last] = [along(p[(at + p.length - 1) % p.length]), along(p[(at + 1) % p.length])].sort((a, b) => a.x - b.x)
  return [first.x, first.y, corner.x, corner.y, last.x, last.y]
}

/**
 * A cell's coloured bands as upright strips of its box, left to right and
 * never past its edge, in fractions of the drawing. Each covers `fraction` of
 * the cell's AREA: on a cell drawn free the strips are cut to the shape by the
 * caller, and equal widths would not be equal shares.
 */
export function bandStrips(cell: Shape, bands: readonly { color: string; fraction: number }[]): { color: string; x: number; w: number }[] {
  let cum = 0
  return bands.map(({ color, fraction }) => {
    const start = Math.min(Math.max(cum, 0), 1)
    const held = Math.max(0, Math.min(fraction, 1 - start))
    cum += fraction
    if (!cell.poly) return { color, x: cell.x + start * cell.w, w: held * cell.w }
    const from = widthAtArea(cell, start)
    return { color, x: cell.x + from * cell.w, w: (widthAtArea(cell, start + held) - from) * cell.w }
  })
}
