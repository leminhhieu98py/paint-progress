import { drawnCell, mergeCells } from '../domain/geometry'
import { drawnShape } from '../domain/shape'
import type { MeshCell, Point } from '../domain/types'

/**
 * The local edits a mesh editor makes to its cell set, without the screen
 * around them.
 *
 * Moved out of DeckEditor so the Gói thầu zone editor can make the same edits
 * to zones. Two things differ between the two and are the caller's to say:
 *
 * - `reshare` -- how areas follow an edit. The deck re-shares its declared
 *   total over the new set by pixel share (`prorateCellAreas`); a zone keeps
 *   the area typed for it.
 * - `extra` -- what a cell carries beyond geometry. The deck carries nothing
 *   (`(c) => c`); a zone carries its item, which a new or merged zone has to be
 *   given.
 *
 * Pure: no state, no I/O. Each throws exactly where the geometry function it
 * wraps throws, with the same message, so the caller's Vietnamese error copy
 * keeps working.
 */

export type Rect = { x: number; y: number; w: number; h: number }

/**
 * The selection after a click on `code`. With the modifier (`additive`) the
 * bay goes in or out of the selection; without it the click selects that bay
 * alone, and a second click on a lone selected bay clears it.
 */
export function toggleSelection(prev: string[], code: string, additive: boolean): string[] {
  return additive
    ? prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    : prev.includes(code) && prev.length === 1 ? [] : [code]
}

/** The set without the cells named in `codes`, re-shared. */
export function withoutCodes<T extends MeshCell>(
  cells: T[],
  codes: string[],
  reshare: (c: T[]) => T[],
): T[] {
  return reshare(cells.filter((c) => !codes.includes(c.code)))
}

/**
 * The set with the bay drawn in `rect` appended (snapped and coded by
 * `drawnCell`, at 0 m²), dressed by `extra`, then re-shared. `snap` as
 * `drawnCell`'s: 0 leaves the edges where they were drawn.
 */
export function withDrawn<T extends MeshCell>(
  cells: T[],
  rect: Rect,
  reshare: (c: T[]) => T[],
  extra: (drawn: MeshCell) => T,
  snap?: number,
): T[] {
  return reshare([...cells, extra(drawnCell(cells, rect, snap))])
}

/** `withDrawn` for a bay drawn point by point (`drawnShape`; the points come snapped already). */
export function withDrawnShape<T extends MeshCell>(
  cells: T[],
  points: Point[],
  reshare: (c: T[]) => T[],
  extra: (drawn: MeshCell) => T,
): T[] {
  return reshare([...cells, extra(drawnShape(cells, points))])
}

/**
 * A whole new set from detected, named bays: geometry only, each at 0 m²,
 * dressed by `extra`, then re-shared. Replaces whatever was there.
 */
export function fromBays<T extends MeshCell>(
  named: Array<{ code: string; x: number; y: number; w: number; h: number }>,
  reshare: (c: T[]) => T[],
  extra: (c: MeshCell) => T,
): T[] {
  return reshare(named.map(({ code, x, y, w, h }) => extra({ code, x, y, w, h, areaM2: 0 })))
}

/**
 * The cells named in `codes` merged into one (`mergeCells`: the top-left
 * source's code, the bounding box, the sources' areas summed), dressed by
 * `extra` with its sources, and appended after the rest.
 *
 * Returns what a save needs besides the set: the survivor -- the merged cell's
 * code, which is one of its sources' -- and the sources it inherits from, in
 * mesh order. Not re-shared: a merge keeps the total its sources had.
 */
export function mergeSelection<T extends MeshCell>(
  cells: T[],
  codes: string[],
  extra: (merged: MeshCell, sources: T[]) => T,
): { next: T[]; merged: T; inheritFrom: Record<string, string[]>; survivor: string } {
  const sources = cells.filter((c) => codes.includes(c.code))
  const merged = extra(mergeCells(sources), sources)
  return {
    next: [...cells.filter((c) => !codes.includes(c.code)), merged],
    merged,
    inheritFrom: { [merged.code]: sources.map((c) => c.code) },
    survivor: merged.code,
  }
}
