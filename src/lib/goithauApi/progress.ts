import { zoneEventToNote } from '../../domain/goithau/mapping'
import type { DayKey } from '../../domain/goithau/types'
import type { CellNote } from '../progressApi'
import { supabase } from '../supabase'
import { ZONE_EVENT_COLUMNS, callRpc, readAll, zoneEventFromRow } from './shared'

/**
 * Progress entry (GT-UPD-2..8, §2.5, migration 0056). Every write is one
 * call, all or nothing; the server checks the work date, the latest update
 * and the caller, and its Vietnamese refusals are shown as they are.
 */

/**
 * One or several zones of ONE item to a step (null = back to not started).
 * The waste hours (R8-WASTE; absent = 0 / no reason) are split by the server
 * over the changed zones by area (contract-rel5 §3.2).
 */
export async function setZoneSteps(input: {
  zoneIds: string[]
  stepId: string | null
  workDate: DayKey
  note: string
  wasteHours?: number
  wasteReason?: string | null
}): Promise<{ changed: number; skipped: number }> {
  const data = await callRpc<{ changed: number; skipped: number }>('gt_set_zone_steps', {
    p_zones: input.zoneIds,
    p_step: input.stepId,
    p_work_date: input.workDate,
    p_note: input.note,
    p_waste_hours: input.wasteHours ?? 0,
    p_waste_reason: input.wasteReason ?? null,
  })
  return { changed: Number(data.changed), skipped: Number(data.skipped) }
}

/** A percent item's cumulative % per step (R-PCT), one batch; the waste sits on the batch's first event. */
export async function setItemPcts(input: {
  itemId: string
  pcts: { stepId: string; pct: number }[]
  workDate: DayKey
  note: string
  wasteHours?: number
  wasteReason?: string | null
}): Promise<{ changed: number }> {
  const data = await callRpc<{ changed: number }>('gt_set_item_pcts', {
    p_item: input.itemId,
    p_pcts: input.pcts.map((p) => ({ step_id: p.stepId, pct: p.pct })),
    p_work_date: input.workDate,
    p_note: input.note,
    p_waste_hours: input.wasteHours ?? 0,
    p_waste_reason: input.wasteReason ?? null,
  })
  return { changed: Number(data.changed) }
}

/** Undoes the latest live update of a zone (GT-UPD-7). */
export async function undoZoneEvent(eventId: number): Promise<void> {
  await callRpc('gt_undo_zone_event', { p_event: eventId })
}

/** Undoes the whole batch of a percent update (CR-17). */
export async function undoPctEvent(eventId: number): Promise<void> {
  await callRpc('gt_undo_pct_event', { p_event: eventId })
}

/** The notes left on a zone, newest first: CellStageModal's `loadNotes`. */
export async function listZoneNotes(zoneId: string): Promise<CellNote[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('gt_zone_events')
      .select(ZONE_EVENT_COLUMNS)
      .eq('zone_id', zoneId)
      .neq('note', '')
      .order('id', { ascending: false })
      .range(a, b),
  )
  return rows.map((r) => zoneEventToNote(zoneEventFromRow(r)))
}
