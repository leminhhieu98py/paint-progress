import { zoneColorConflict } from '../domain/plan'
import type { Stage, Zone } from '../domain/types'
import { supabase } from './supabase'

/**
 * Zones: the `Kế hoạch tháo GG` sheet, and the dated annotations the admin used
 * to draw on the PDFs by hand.
 *
 * Both roles read these rows -- the admin's zone table and the foreman's plan
 * labels -- so there is ONE reader here, not one per role. `listDeckZones` used
 * to live in `gsApi` alongside it, which made every admin screen that shows a
 * plan import the foreman's module to get it.
 *
 * Zones live in the database, so a GS toggling "Hiện kế hoạch" sees a zone the
 * moment it exists. There is no synchronisation step anywhere, and that is the
 * whole of spec §8.5's "sync back to the drawings".
 */

export interface ZoneDraft {
  name: string
  stageId: string
  startDate: string | null
  finishDate: string | null
  /** '#rrggbb' in any case; omitted or null = palette colour by position. */
  color?: string | null
}

/**
 * The one rule about a zone's colour (Feedback Rv2, item 6): not a colour a
 * stage of this (work, deck) wears, or the zone reads as that stage on the
 * drawing. Checked here rather than only in the dialog so a second caller --
 * the swatch in the zone table, a future import -- cannot slip one past.
 * Lower-cased for the check constraint (0027), which is lower-case only.
 */
function normaliseColor(color: string | null | undefined, stages: Stage[]): string | null {
  if (!color) return null
  const conflict = zoneColorConflict(color, stages)
  if (conflict) {
    throw new Error(`Màu này đang dùng cho bước «${conflict.name}» ở Các bước thi công, chọn màu khác`)
  }
  return color.toLowerCase()
}

/**
 * A named group of cells, planned for one stage over one date range.
 *
 * The seq is read rather than counted client-side because `unique (deck_id,
 * stage_id, seq)` (0001) counts PER STAGE: a deck with four zones on Coat 3 and
 * none on Tháo giáo starts the first Tháo giáo zone at 1, not 5.
 *
 * Not transactional -- the zone and its members are two round trips -- so a
 * failure between them rolls the zone back. A zone with no cells is exactly what
 * the guard below refuses to create: it takes a row, labels nothing on the
 * drawing, and `setZoneActual` over it writes to nothing while reporting
 * success.
 *
 * `layoutId` (0063): the drawing the zone is on; its cells must be that
 * layout's (`zone_cells_assert_layout`). Omitted, the server fills the deck's
 * only layout and refuses a deck with several («Sàn có nhiều bản vẽ…»).
 */
export async function createZone(
  deckId: string,
  draft: ZoneDraft,
  cellIds: string[],
  stages: Stage[] = [],
  layoutId?: string,
): Promise<string> {
  if (cellIds.length === 0) {
    throw new Error('A zone needs at least one cell')
  }
  const color = normaliseColor(draft.color, stages)

  const { data: seqRows, error: seqError } = await supabase
    .from('zones')
    .select('seq')
    .eq('deck_id', deckId)
    .eq('stage_id', draft.stageId)
    .order('seq', { ascending: false })
    .limit(1)
  if (seqError) throw new Error(seqError.message)
  const seq = ((seqRows?.[0]?.seq as number | undefined) ?? 0) + 1

  const { data, error } = await supabase
    .from('zones')
    .insert({
      deck_id: deckId,
      ...(layoutId ? { layout_id: layoutId } : {}),
      seq,
      name: draft.name,
      stage_id: draft.stageId,
      start_date: draft.startDate,
      finish_date: draft.finishDate,
      color,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const zoneId = (data as { id: string }).id

  const { error: linkError } = await supabase
    .from('zone_cells')
    .insert(cellIds.map((cellId) => ({ zone_id: zoneId, cell_id: cellId })))
  if (linkError) {
    await supabase.from('zones').delete().eq('id', zoneId)
    throw new Error(linkError.message)
  }

  return zoneId
}

/**
 * A patch, not a replace.
 *
 * The dates are edited inline in the zone table, one field at a time. Sending
 * the whole row on every keystroke would let a stale name overwrite a rename
 * made in another tab -- and the admin and the foreman are both looking at this
 * plan.
 *
 * `null` is a value, not "leave alone": clearing a finish date is how a zone
 * whose end has slipped is expressed, so the fields are picked by key presence
 * rather than by truthiness.
 */
export async function updateZone(
  zoneId: string,
  fields: Partial<{
    name: string; startDate: string | null; finishDate: string | null; color: string | null
  }>,
  stages: Stage[] = [],
): Promise<void> {
  const patch: Record<string, unknown> = {}
  if ('name' in fields) patch.name = fields.name
  if ('startDate' in fields) patch.start_date = fields.startDate
  if ('finishDate' in fields) patch.finish_date = fields.finishDate
  if ('color' in fields) patch.color = normaliseColor(fields.color, stages)
  if (Object.keys(patch).length === 0) return

  const { error } = await supabase.from('zones').update(patch).eq('id', zoneId)
  if (error) throw new Error(error.message)
}

/**
 * The exact set of bays a zone covers (Feedback Rv4): add some, drop some, in
 * one call.
 *
 * A diff, not a wipe-and-rewrite: deleting every membership and re-inserting
 * would take the plan off the foreman's drawing for as long as the two
 * statements take, and this table has no transaction across them. Only the
 * rows that actually change are touched, so a zone that gains one bay loses
 * nothing in between.
 *
 * An empty set is refused. A zone with no bays is not a plan, it is a row
 * nobody can see or reach -- deleting the zone is what that means, and there
 * is a button for it.
 */
export async function setZoneCells(zoneId: string, cellIds: string[]): Promise<void> {
  const wanted = [...new Set(cellIds)]
  if (wanted.length === 0) {
    throw new Error('Zone phải có ít nhất một ô. Muốn bỏ hết thì xoá zone.')
  }

  const { data, error } = await supabase.from('zone_cells').select('cell_id').eq('zone_id', zoneId)
  if (error) throw new Error(error.message)
  const current = ((data ?? []) as { cell_id: string }[]).map((r) => r.cell_id)

  const gone = current.filter((id) => !wanted.includes(id))
  if (gone.length > 0) {
    const { error: dropError } = await supabase
      .from('zone_cells')
      .delete()
      .eq('zone_id', zoneId)
      .in('cell_id', gone)
    if (dropError) throw new Error(dropError.message)
  }

  const added = wanted.filter((id) => !current.includes(id))
  if (added.length > 0) {
    const { error: addError } = await supabase
      .from('zone_cells')
      .insert(added.map((cellId) => ({ zone_id: zoneId, cell_id: cellId })))
    if (addError) throw new Error(addError.message)
  }
}

/** `zone_cells.zone_id` is ON DELETE CASCADE (0003), so the memberships go with
 *  it. The cells themselves are untouched -- a plan is deleted, not the work. */
export async function deleteZone(zoneId: string): Promise<void> {
  const { error } = await supabase.from('zones').delete().eq('id', zoneId)
  if (error) throw new Error(error.message)
}

/**
 * "Set actual": record one stage across every cell the zone covers, and return
 * how many bays were actually written.
 *
 * The count is returned rather than assumed. PostgREST answers an UPDATE
 * matching zero rows with 204 and no error, so without reading the affected rows
 * back this cannot tell "stamped forty bays" from "stamped none" -- and the
 * admin would be told the plan was applied either way.
 *
 * Scoped `.in('id', ...)` on the zone's own cells. A `.eq('deck_id', ...)` write
 * would stamp every bay on the deck from a button labelled with one zone's name,
 * and would look entirely successful.
 *
 * Each write still passes `assert_stage_belongs_to_project` (0018), so a stage
 * from another deck is refused by the database rather than trusted from here.
 */
export async function setZoneActual(zoneId: string, stageId: string): Promise<number> {
  // The stage names its (work, deck), so the caller passes nothing else -- and
  // a stage row that is gone is refused before any bay is touched.
  const { data: stages, error: stageError } = await supabase
    .from('deck_stages')
    .select('id, work_id, deck_id, layout_id')
    .eq('id', stageId)
  if (stageError) throw new Error(stageError.message)
  const stage = ((stages ?? []) as { id: string; work_id: string; deck_id: string; layout_id?: string }[])[0]
  if (!stage) throw new Error(`Stage ${stageId} was not found`)

  const { data: members, error: readError } = await supabase
    .from('zone_cells')
    .select('cell_id, zones(layout_id)')
    .eq('zone_id', zoneId)
  if (readError) throw new Error(readError.message)

  const rows = (members ?? []) as unknown as { cell_id: string; zones?: { layout_id: string } | null }[]
  const cellIds = rows.map((m) => m.cell_id)
  if (cellIds.length === 0) return 0
  // Steps are per drawing since 0065: the caller resolves a grouped row to the
  // zone's own drawing. The database refuses another drawing's step too.
  const zoneLayout = rows[0].zones?.layout_id
  if (stage.layout_id && zoneLayout && stage.layout_id !== zoneLayout) {
    throw new Error('Bước không thuộc bản vẽ của zone, tải lại trang rồi thử lại')
  }

  // Since 0024 a bay's position is its cell_states row per work: an upsert on
  // (cell, work), never a deck-wide write -- a deck-scoped statement would
  // stamp every bay on the deck from a button labelled with one zone's name.
  const { data, error } = await supabase
    .from('cell_states')
    .upsert(
      cellIds.map((cellId) => ({
        cell_id: cellId, work_id: stage.work_id, deck_id: stage.deck_id, stage_id: stageId,
      })),
      { onConflict: 'cell_id,work_id' },
    )
    .select('cell_id')
  if (error) throw new Error(error.message)
  return (data ?? []).length
}

/**
 * A deck's planned zones, with their member cell ids.
 *
 * Ordered by seq, which buildPlanLabels relies on to resolve a cell claimed by
 * two zones. One embedded select rather than two queries: zone_cells has no
 * columns of its own worth returning, and a second round trip on a site tether
 * to attach ids is a round trip for nothing.
 * */
export async function listDeckZones(deckId: string): Promise<Zone[]> {
  const { data, error } = await supabase
    .from('zones')
    .select('id, name, stage_id, start_date, finish_date, color, layout_id, zone_cells(cell_id)')
    .eq('deck_id', deckId)
    .order('seq')
  if (error) throw new Error(error.message)

  return (data ?? []).map((z) => ({
    id: z.id as string,
    name: z.name as string,
    stageId: z.stage_id as string,
    startDate: (z.start_date as string | null) ?? null,
    finishDate: (z.finish_date as string | null) ?? null,
    color: (z.color as string | null) ?? null,
    cellIds: ((z.zone_cells ?? []) as { cell_id: string }[]).map((zc) => zc.cell_id),
    ...(z.layout_id ? { layoutId: z.layout_id as string } : {}),
  }))
}
