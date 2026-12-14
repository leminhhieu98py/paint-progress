import type { MeshCell } from '../types'
import { GT_MSG } from './messages'

/** Zone codes of the drawing editor (GT-DRW-2). */

const cy = (c: MeshCell) => c.y + c.h / 2
const cx = (c: MeshCell) => c.x + c.w / 2

/**
 * Rows top to bottom, each left to right. A zone joins the current row while
 * its centre is less than half the smaller height below the row's first
 * zone's centre, so a slightly ragged row still reads as one.
 */
export function readingOrder<T extends MeshCell>(cells: T[]): T[] {
  const byY = [...cells].sort((a, b) => cy(a) - cy(b) || cx(a) - cx(b))
  const rows: T[][] = []
  for (const cell of byY) {
    const row = rows[rows.length - 1]
    if (row && Math.abs(cy(cell) - cy(row[0])) < Math.min(cell.h, row[0].h) / 2) row.push(cell)
    else rows.push([cell])
  }
  return rows.flatMap((row) => row.sort((a, b) => cx(a) - cx(b)))
}

/**
 * The chosen zones (by code) become `<prefix>1..n` in reading order; the rest
 * keep theirs and the order of `cells` is kept. A new code that another zone
 * already has (case-insensitive, as the unique index) is refused.
 */
export function renumberCodes<T extends MeshCell>(cells: T[], codes: string[], prefix: string): T[] {
  const chosen = new Set(codes)
  const taken = new Set(cells.filter((c) => !chosen.has(c.code)).map((c) => c.code.toLowerCase()))
  const renamed = new Map<T, string>()
  readingOrder(cells.filter((c) => chosen.has(c.code))).forEach((c, i) => {
    const code = `${prefix}${i + 1}`
    if (taken.has(code.toLowerCase())) throw new Error(GT_MSG.zoneCodeDuplicate(code))
    renamed.set(c, code)
  })
  return cells.map((c) => (renamed.has(c) ? { ...c, code: renamed.get(c)! } : c))
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `<prefix><n>` one past the highest number already used with that prefix (case-insensitive). */
export function nextZoneCode(cells: MeshCell[], prefix = 'Z'): string {
  const pattern = new RegExp(`^${escape(prefix)}(\\d+)$`, 'i')
  const max = cells.reduce((m, c) => {
    const hit = pattern.exec(c.code)
    return hit ? Math.max(m, Number(hit[1])) : m
  }, 0)
  return `${prefix}${max + 1}`
}
