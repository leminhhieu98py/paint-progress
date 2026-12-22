import type { CellNote } from '../../lib/progressApi'
import { polyOf } from '../shape'
import type { Cell, MeshCell, Stage } from '../types'
import type { GtStep, GtZone, GtZoneEvent, GtZoneState } from './types'

/**
 * Gói thầu rows as the main module's types (contract §4.4), so the deck maths
 * and cards work unchanged: a step is a Stage, a zone is a Cell, a zone event
 * is a CellNote.
 */

export function stepsToStages(steps: GtStep[]): Stage[] {
  return [...steps]
    .sort((a, b) => a.seq - b.seq)
    .map((s) => ({ id: s.id, seq: s.seq, name: s.name, color: s.color, weight: s.weight }))
}

export function zoneToMeshCell(z: GtZone): MeshCell {
  return { code: z.code, x: z.x, y: z.y, w: z.w, h: z.h, ...polyOf(z), areaM2: z.areaM2 }
}

/** No state row reads as not started. */
export function zoneToCell(z: GtZone, state?: GtZoneState): Cell {
  return {
    id: z.id, code: z.code, x: z.x, y: z.y, w: z.w, h: z.h, ...polyOf(z), areaM2: z.areaM2,
    stageId: state?.stepId ?? null, note: state?.note ?? '',
  }
}

/** One zone event as the note list of CellStageModal shows it; the report fields are the main module's only. */
export function zoneEventToNote(e: GtZoneEvent): CellNote {
  return {
    id: e.id,
    at: e.createdAt,
    stageName: e.toStepName,
    note: e.note,
    byName: e.createdByName,
    byUsername: null,
    workName: null,
    byId: e.createdById,
    reportNote: null,
    reportHidden: false,
    reportEditedByName: null,
    reportEditedAt: null,
  }
}
