import { prorateCellAreas } from '../domain/geometry'
import { LAYOUT_MSG, fillMsg, weightsSumOk } from '../domain/layouts'
import type { DeckLayout, LayoutQtyMode, MeshCell, Stage, WorkLayout } from '../domain/types'
import { NO_PERMISSION, callRpc, readAll, toError } from './pipingApi/shared'
import { supabase } from './supabase'
import { LAYOUT_COLUMNS, mapLayout, type LayoutRowIn } from './workModel'

export interface DeckRow {
  id: string
  projectId: string
  seq: number
  name: string
  code: string
  imagePath: string | null
  imageW: number | null
  imageH: number | null
  /** What the uploaded file was called, and which page. Null on decks whose drawing predates recording it. */
  drawingName: string | null
  drawingPage: number | null
  totalAreaM2: number
  areaSource: 'guides' | 'prorated'
  cellCount: number
  /**
   * The deck's drawings in seq order (0063); "has a drawing" is any layout's
   * `imagePath`. The legacy image/drawing fields above are frozen copies.
   */
  layouts?: DeckLayout[]
}

export type PersistedCell = MeshCell & { id: string }

/** A bay of one layout as the editor reads it (0063): which layout, and whether its quantity was typed. */
export type PersistedLayoutCell = PersistedCell & { layoutId: string; qtyManual: boolean }

/** A bay as `saveLayoutCells` sends it; `qtyManual` absent reads false. */
export type LayoutCellInput = MeshCell & { qtyManual?: boolean }

/** What deleting a layout takes with it (`deck_layout_impact`, contract §3.4, CR5-20). */
export interface LayoutImpact {
  cells: number
  cellsWithProgress: number
  workHours: number
  wasteHours: number
  zones: number
}

export interface ZoneImpact {
  zoneId: string
  zoneName: string
  cellCodes: string[]
}

const BUCKET = 'drawings'
/** The same bucket, for the one other module that deletes from it (projectsApi). */
export const DRAWINGS_BUCKET = BUCKET

/** Ids per `.in()` filter, so a long list keeps the request URL short. */
const ID_BATCH = 100

const DECK_COLUMNS =
  'id, project_id, seq, name, code, image_path, image_w, image_h, drawing_name, drawing_page, total_area_m2, area_source,'
  + ` deck_layouts(${LAYOUT_COLUMNS})`

/**
 * Bays per deck, counted from a paged read of their ids (T7: an embedded
 * `cells(id)` is one request PostgREST's row cap cuts silently). No decks,
 * no request.
 */
async function countCells(deckIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  for (let i = 0; i < deckIds.length; i += ID_BATCH) {
    const batch = deckIds.slice(i, i + ID_BATCH)
    const rows = await readAll<{ deck_id: string }>((a, b) => supabase
      .from('cells')
      .select('id, deck_id')
      .in('deck_id', batch)
      .order('deck_id', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b))
    for (const r of rows) counts.set(r.deck_id, (counts.get(r.deck_id) ?? 0) + 1)
  }
  return counts
}

function deckRowOf(d: Record<string, unknown>, cellCount: number): DeckRow {
  const layoutRows = d.deck_layouts as LayoutRowIn[] | undefined
  return {
    id: d.id as string,
    projectId: d.project_id as string,
    seq: d.seq as number,
    name: d.name as string,
    code: d.code as string,
    imagePath: (d.image_path as string | null) ?? null,
    imageW: (d.image_w as number | null) ?? null,
    imageH: (d.image_h as number | null) ?? null,
    drawingName: (d.drawing_name as string | null) ?? null,
    drawingPage: (d.drawing_page as number | null) ?? null,
    totalAreaM2: Number(d.total_area_m2),
    areaSource: d.area_source as 'guides' | 'prorated',
    cellCount,
    ...(layoutRows ? { layouts: layoutRows.map(mapLayout).sort((a, b) => a.seq - b.seq) } : {}),
  }
}

export async function listDecks(projectId: string): Promise<DeckRow[]> {
  const { data, error } = await supabase
    .from('decks')
    .select(DECK_COLUMNS)
    .eq('project_id', projectId)
    .order('seq')
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as Record<string, unknown>[]
  const counts = await countCells(rows.map((d) => d.id as string))
  return rows.map((d) => deckRowOf(d, counts.get(d.id as string) ?? 0))
}

/**
 * One deck, by the id in the URL.
 *
 * The deck screen is addressable now -- a reload, a bookmark or a link opens
 * the same deck -- and none of those carry the project it belongs to, which is
 * all `listDecks` can be asked by. `maybeSingle` so an id that no longer names
 * a deck comes back as null for the screen to report, rather than as an error
 * indistinguishable from the network being down.
 */
export async function getDeck(deckId: string): Promise<DeckRow | null> {
  const { data, error } = await supabase
    .from('decks')
    .select(DECK_COLUMNS)
    .eq('id', deckId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const row = data as unknown as Record<string, unknown>
  const counts = await countCells([deckId])
  return deckRowOf(row, counts.get(deckId) ?? 0)
}

/** Renames a deck and re-codes it, without touching its geometry. */
export async function updateDeckIdentity(
  deckId: string, name: string, code: string,
): Promise<void> {
  const { error } = await supabase.from('decks').update({ name: name.trim(), code }).eq('id', deckId)
  if (error) throw new Error(error.message)
}

/**
 * The KPI chart's Plan and Actual colours for one deck (RV6-28), both at once.
 *
 * Null is the system default (0035): "Mặc định" writes both back to null, and a
 * payload that left a null out would keep the old colour standing. Written on
 * every change with no save step, so a failure surfaces on the change itself.
 * The app validates the hex before calling this (RV6-31); the columns' check
 * constraints are the backstop. Admin-only by the route and by `decks_admin_all`.
 */
export async function setDeckKpiColors(
  deckId: string, colors: { plan: string | null; actual: string | null },
): Promise<void> {
  const { error } = await supabase
    .from('decks')
    .update({ kpi_plan_color: colors.plan, kpi_actual_color: colors.actual })
    .eq('id', deckId)
  if (error) throw new Error(error.message)
}

/**
 * Saves a new deck order (ORD-01): each deck whose position changed gets its
 * new `seq`, one UPDATE per deck, in sequence. Not atomic -- the owner chose
 * no migration: `decks.seq` carries no unique constraint and only drives the
 * display order, so a failure part-way leaves some decks renumbered, which
 * the caller repairs by reloading the real order from the server.
 */
export async function saveDeckOrder(changes: { id: string; seq: number }[]): Promise<void> {
  for (const { id, seq } of changes) {
    const { error } = await supabase.from('decks').update({ seq }).eq('id', id)
    if (error) throw new Error(error.message)
  }
}

export async function createDeck(input: {
  projectId: string
  seq: number
  name: string
  code: string
}): Promise<string> {
  const { data, error } = await supabase
    .from('decks')
    .insert({
      project_id: input.projectId,
      seq: input.seq,
      name: input.name.trim(),
      code: input.code,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const deckId = (data as { id: string }).id

  /*
    Deliberately NOT seeded with a stage template.

    It used to be, on the reasoning that a deck with no stages reports 0% for
    ever and nothing raises the alarm. In practice the seed was the louder
    failure: every deck arrived carrying five coats named after one project's
    paint spec, at that project's weights, and a deck whose real spec is three
    coats had to have two deleted -- a destructive edit, on a list the admin
    never asked for, before they had declared anything.

    The empty list is now visible and blocked instead of silent: A3.2 says the
    deck has no coats yet, and its save refuses an empty list outright, so a
    deck cannot reach the foreman's tablet without a spec someone declared.
  */
  return deckId
}

/**
 * @deprecated 5.0.0: `decks.total_area_m2`/`area_source` are kept by the 0064
 * functions and a client write is refused (`decks_guard_layout_columns`).
 * Use `saveLayoutCells(…, { totalQty, qtyMode })`. Deleted by T52 (contract §4.0).
 *
 * Writes the deck row only -- its total area and how that total was set.
 * Every persisted `cells.area_m2` is untouched: `reprorateDeckCells` is what
 * keeps the bays in step with a new total (RV6-18..20).
 */
export async function updateDeckArea(
  deckId: string,
  totalAreaM2: number,
  areaSource: 'guides' | 'prorated',
): Promise<void> {
  const { error } = await supabase
    .from('decks')
    .update({ total_area_m2: totalAreaM2, area_source: areaSource })
    .eq('id', deckId)
  if (error) throw new Error(error.message)
}

/**
 * @deprecated 5.0.0: deck-wide (trap T1). Use `splitLayoutQuantities` +
 * `saveLayoutCells` per layout. Deleted by T52 (contract §4.0).
 *
 * Re-prorates every persisted bay under a deck to a new total area, keeping
 * each bay's pixel share of the drawing (RV6-18).
 *
 * Composed from three existing primitives rather than new SQL: `listCells`
 * reads the deck's current bays, `prorateCellAreas` recomputes each one's
 * `areaM2` from its pixel footprint (`w * h`) against the new total, and
 * `syncCells` writes the result back keyed on `deck_id, code`. Same codes in,
 * same codes out, so `syncCells` deletes nothing and its geometry-only upsert
 * leaves every cell's id, stage, zone links and event history untouched.
 *
 * A deck with no cells yet is a no-op: there is nothing to reprorate, and
 * calling `syncCells` would be a pointless write (and, with no persisted
 * rows to diff against, no better than doing nothing at all).
 */
export async function reprorateDeckCells(deckId: string, totalAreaM2: number): Promise<void> {
  const cells = await listCells(deckId)
  if (cells.length === 0) return
  const prorated = prorateCellAreas(
    totalAreaM2,
    cells.map(({ code, x, y, w, h, areaM2 }) => ({ code, x, y, w, h, areaM2 })),
  )
  await syncCells(deckId, prorated)
}

/**
 * @deprecated 5.0.0: one drawing per layout. Use `uploadLayoutDrawing`.
 * Deleted by T52 (contract §4.0).
 *
 * Uploads the rendered drawing and records its pixel dimensions on the deck.
 *
 * The path is {projectId}/{deckId}.png because the storage policy derives the
 * project from the first folder segment — see migration 0009. Storage is written
 * first: if it fails there is nothing to undo, whereas recording dimensions for
 * an image that does not exist would leave the editor pointing at nothing.
 */
export async function uploadDrawing(
  deckId: string,
  projectId: string,
  png: Blob,
  width: number,
  height: number,
  /**
   * What the file was called, and which page was taken.
   *
   * The stored image is a render named from ids, so without this an admin who
   * uploaded a drawing and came back later had nothing to recognise it by --
   * on a project whose sheets are all called things like 00171-14.
   */
  origin?: { name: string; page: number | null },
): Promise<string> {
  const path = `${projectId}/${deckId}.png`
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, png, { upsert: true, contentType: 'image/png' })
  if (uploadError) throw new Error(uploadError.message)

  const { error } = await supabase
    .from('decks')
    .update({
      image_path: path,
      image_w: width,
      image_h: height,
      drawing_name: origin?.name ?? null,
      drawing_page: origin?.page ?? null,
    })
    .eq('id', deckId)
  if (error) throw new Error(error.message)

  return path
}

/** Signed URL: the bucket is private, so the browser cannot fetch it directly. */
export async function getDrawingUrl(imagePath: string): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(imagePath, 3600)
  if (error) throw new Error(error.message)
  return data.signedUrl
}

/**
 * @deprecated 5.0.0: every layout's bays, unpaged. Use `listLayoutCells`
 * (one layout) or `gsApi.listDeckCells` (the whole deck, paged). Deleted by
 * T52 (contract §4.0).
 */
export async function listCells(deckId: string): Promise<PersistedCell[]> {
  const { data, error } = await supabase
    .from('cells')
    .select('id, code, x, y, w, h, area_m2')
    .eq('deck_id', deckId)
    .order('code')
  if (error) throw new Error(error.message)
  return (data ?? []).map((c) => ({
    id: c.id as string,
    code: c.code as string,
    x: Number(c.x),
    y: Number(c.y),
    w: Number(c.w),
    h: Number(c.h),
    areaM2: Number(c.area_m2),
  }))
}

/**
 * Which zones would lose members if these cells were deleted or merged away.
 *
 * zone_cells cascades on cell_id, so a destructive geometry edit silently
 * shrinks a zone. Spec §8.3 requires naming the affected zones before applying
 * the edit, which is what this feeds.
 */
export async function zoneImpactOf(deckId: string, cellIds: string[]): Promise<ZoneImpact[]> {
  if (cellIds.length === 0) return []

  const { data, error } = await supabase
    .from('zone_cells')
    // deckId is a safety scope, not redundancy: cell ids are globally unique, so
    // this query would happily return another deck's zones if a caller passed a
    // stale selection (DeckEditor is remounted per deck, so a selection carried
    // over from a previous deck is plausible). Those names would then appear in
    // a destructive-edit warning for the wrong deck, which is worse than no
    // warning at all.
    .select('cell_id, cells!inner(code, deck_id), zones(id, name)')
    .in('cell_id', cellIds)
    .eq('cells.deck_id', deckId)
  if (error) throw new Error(error.message)

  const byZone = new Map<string, ZoneImpact>()
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    const zone = row.zones as { id: string; name: string } | null
    const cell = row.cells as { code: string } | null
    if (!zone || !cell) continue
    const existing = byZone.get(zone.id)
    if (existing) existing.cellCodes.push(cell.code)
    else byZone.set(zone.id, { zoneId: zone.id, zoneName: zone.name, cellCodes: [cell.code] })
  }
  return [...byZone.values()]
}

/**
 * @deprecated 5.0.0: deck-wide diff (trap T1) on a key 0063 drops. Use
 * `saveLayoutCells`, scoped to one layout in one transaction. Deleted by T52
 * (contract §4.0).
 *
 * Make the deck's persisted cells match `cells`, keyed by code.
 *
 * Diff, not replace. An untouched cell keeps its id, and with it the stage GS
 * recorded, its zone membership, and its cell_events history — cell_events
 * cascades on cell_id, so deleting and re-inserting a cell destroys its audit
 * trail. The upsert payload deliberately carries no stage_id: authoring
 * geometry must never overwrite recorded progress.
 *
 * `inheritFrom` maps a surviving code to the codes it absorbed, so a merge
 * survivor picks up the zones its sources belonged to (spec 8.3). Its own
 * links need no work — its row was updated, not replaced.
 */
export async function syncCells(
  deckId: string,
  cells: MeshCell[],
  inheritFrom: Record<string, string[]> = {},
): Promise<void> {
  const before = await listCells(deckId)
  const nextCodes = new Set(cells.map((c) => c.code))
  const removed = before.filter((b) => !nextCodes.has(b.code))

  // Snapshot the zones held by the codes a survivor absorbs, BEFORE the delete:
  // zone_cells cascades on cell_id, so afterwards those rows no longer exist.
  // Only worth a round trip when a survivor actually absorbs a vanishing code.
  const absorbed = new Set(Object.values(inheritFrom).flat())
  const zonesByCode = new Map<string, Set<string>>()
  if (removed.some((r) => absorbed.has(r.code))) {
    const { data, error } = await supabase
      .from('zone_cells')
      .select('zone_id, cell_id')
      .in('cell_id', removed.map((r) => r.id))
    if (error) throw new Error(error.message)

    const codeById = new Map(before.map((b) => [b.id, b.code]))
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const code = codeById.get(row.cell_id as string)
      if (!code) continue
      const set = zonesByCode.get(code) ?? new Set<string>()
      set.add(row.zone_id as string)
      zonesByCode.set(code, set)
    }
  }

  // Geometry only. PostgREST builds the `do update set` from the payload keys,
  // so omitting stage_id leaves an existing cell's stage untouched and a new
  // cell's null -- which is exactly the guarantee this function is for.
  const idByCode = new Map<string, string>()
  if (cells.length > 0) {
    const { data: upserted, error } = await supabase
      .from('cells')
      .upsert(
        cells.map((c) => ({
          deck_id: deckId,
          code: c.code,
          x: c.x,
          y: c.y,
          w: c.w,
          h: c.h,
          area_m2: c.areaM2,
        })),
        { onConflict: 'deck_id,code' },
      )
      .select('id, code')
    if (error) throw new Error(error.message)
    for (const row of (upserted ?? []) as Record<string, unknown>[]) {
      idByCode.set(row.code as string, row.id as string)
    }
  }

  // By explicit id, and only when there is something to delete: `.in('id', [])`
  // is a pointless round trip, and a deck-wide delete here would be the bug
  // this whole function exists to avoid.
  if (removed.length > 0) {
    const { error } = await supabase
      .from('cells')
      .delete()
      .in('id', removed.map((r) => r.id))
    if (error) throw new Error(error.message)
  }

  // Re-link the survivor into every zone its sources held. Upserted against the
  // zone_cells primary key with ignoreDuplicates: a source may share a zone
  // with the survivor, and that is a no-op, not a conflict.
  const links: { zone_id: string; cell_id: string }[] = []
  for (const [survivorCode, sourceCodes] of Object.entries(inheritFrom)) {
    const cellId = idByCode.get(survivorCode)
    if (!cellId) continue
    const zoneIds = new Set<string>()
    for (const source of sourceCodes) {
      for (const zoneId of zonesByCode.get(source) ?? []) zoneIds.add(zoneId)
    }
    for (const zoneId of zoneIds) links.push({ zone_id: zoneId, cell_id: cellId })
  }
  if (links.length === 0) return

  const { error: relinkError } = await supabase
    .from('zone_cells')
    .upsert(links, { onConflict: 'zone_id,cell_id', ignoreDuplicates: true })
  if (relinkError) throw new Error(relinkError.message)
}

// ---------------------------------------------------------------------------
// Paint stages.
//
// These live here, not in projectsApi, because 0018 moved a stage onto the DECK:
// a main deck, a cellar deck and a helideck on one job carry different coat
// systems. They were written when a stage belonged to a project and moved
// wholesale when the scope changed -- the bodies are unchanged, so their history
// reads against `git log --follow` on the old file.
// ---------------------------------------------------------------------------

/**
 * Weights are entered as decimals in a form, so an exact === 1 test would
 * reject 0.1+0.1+0.1+0.7. Compare within this instead.
 *
 * Sized to `deck_stages.weight`, which is `numeric(6,5)` -- scale 5. A
 * three-way split typed as 0.333333 / 0.333333 / 0.333334 sums to exactly 1 and
 * passes any tighter guard, but Postgres stores 0.33333 three times, so on
 * reload the total is 0.99999 and the config that just saved successfully fails
 * its own validation: the banner appears and the Save button disables on a
 * configuration the admin cannot edit their way out of. 1e-5 is the smallest
 * difference scale 5 can express, so the residual the column's own rounding
 * introduces has to be inside it.
 *
 * This is only half the fix. StageConfigPanel clamps what is typed to 5 decimal
 * places so that what is entered is what is stored; without that, a weight can
 * still be silently rounded away under the admin between typing and reload.
 */
export const STAGE_WEIGHT_EPSILON = 1e-5

/**
 * Rounds a weight to what `deck_stages.weight` can actually hold.
 *
 * numeric(6,5) is scale 5, and Postgres rounds silently on the way in. Applying
 * the same rounding in the form means the admin sees the value that will be
 * stored, instead of typing a sixth decimal that vanishes between the save and
 * the reload -- which is how a configuration ends up failing the Σ = 1 check it
 * had just passed.
 */
export function roundStageWeight(weight: number): number {
  return Math.round(weight * 1e5) / 1e5
}

/**
 * Which stage rows a `saveWorkStages` call would delete, identified by id.
 *
 * By id, because that is what identity is: the draft carries every surviving
 * stage's id, so a row missing from it is a row the admin actually removed --
 * no matter how the seqs were renumbered around it. A seq-keyed version of this
 * function named the wrong stage on exactly the edit that matters most: remove
 * the middle of three and the panel renumbers to 1, 2, so the seq that
 * disappears is 3, and the dialog announced the deletion of the last stage while
 * the database deleted the middle one.
 *
 * Exposed so the confirmation dialog can name them: a removal is the only part
 * of a stage save that destroys anything, so it is the only part worth
 * confirming, and the dialog must describe the diff rather than guess at it.
 * The names come from the persisted rows -- what the database is about to
 * delete -- not from the draft, which no longer holds these rows at all.
 */
export function stagesRemovedBy(persisted: Stage[], next: Stage[]): Stage[] {
  const nextIds = new Set(next.map((s) => s.id))
  return persisted.filter((p) => !nextIds.has(p.id))
}

/**
 * Removes a deck and everything under it: the row goes first, and the
 * cascade declared in 0001/0003/0018 takes its cells, zones, guides, stages
 * and events with it. Only then are the drawings removed from storage -- the
 * legacy path and every layout's (0063), read BEFORE the delete because the
 * cascade takes the layout rows that name them.
 *
 * This order, and not the other. A row that outlives its PNG is a deck with a
 * broken drawing on every screen; a PNG that outlives its row is a few
 * megabytes nobody can reach. So a refused delete throws before storage is
 * touched, and a refused storage removal after a delete that has happened is
 * RETURNED, not thrown: the admin is told the file was not cleaned up, and is
 * not told that a delete which has already happened failed.
 *
 * Hard delete, typed-name confirmed in the UI, by the owner's decision
 * (Feedback Rv1, item 1). There is no soft delete to fall back on.
 */
export async function deleteDeck(
  deck: { id: string; imagePath: string | null },
): Promise<{ drawingRemoved: boolean }> {
  const { data: layouts, error: readError } = await supabase
    .from('deck_layouts')
    .select('image_path')
    .eq('deck_id', deck.id)
  if (readError) throw new Error(readError.message)
  const paths = [...new Set([
    deck.imagePath,
    ...((layouts ?? []) as { image_path: string | null }[]).map((l) => l.image_path),
  ].filter((p): p is string => p !== null))]

  const { error } = await supabase.from('decks').delete().eq('id', deck.id)
  if (error) throw new Error(error.message)

  if (paths.length === 0) return { drawingRemoved: true }
  const { error: storageError } = await supabase.storage.from(BUCKET).remove(paths)
  return { drawingRemoved: !storageError }
}

/**
 * A copy of a deck: row, guides, layouts and cells through `duplicate_deck`
 * (0029, 0064), then each layout's drawing FILE copied to the matching new
 * layout's own path (same seq) and recorded with `set_deck_layout_image`
 * (Feedback Rv2, item 3; contract §3.4).
 *
 * The function is the step that matters. If it fails nothing exists. If a
 * file copy fails the deck stands without that picture -- whole in every
 * other respect -- and the caller is told, so the admin can upload the
 * drawing the ordinary way; failing the duplicate at that point would leave
 * the row behind regardless. Copied rather than shared because deleting a
 * layout or a deck removes the files its rows name, and two rows on one file
 * would make deleting either blank the other. `src.imagePath` (the frozen
 * legacy column) is no longer read.
 */
export async function duplicateDeck(
  src: { id: string; projectId: string; imagePath: string | null },
  input: { name: string; code: string },
): Promise<{ deckId: string; drawingCopied: boolean }> {
  const { data, error } = await supabase.rpc('duplicate_deck', {
    src: src.id, new_name: input.name.trim(), new_code: input.code,
  })
  if (error) throw new Error(error.message)
  const deckId = data as string

  let srcLayouts: DeckLayout[]
  let newLayouts: DeckLayout[]
  try {
    srcLayouts = await listDeckLayouts(src.id)
    if (!srcLayouts.some((l) => l.imagePath !== null)) return { deckId, drawingCopied: true }
    newLayouts = await listDeckLayouts(deckId)
  } catch {
    return { deckId, drawingCopied: false }
  }

  let drawingCopied = true
  for (const from of srcLayouts) {
    if (from.imagePath === null) continue
    const to = newLayouts.find((l) => l.seq === from.seq)
    if (!to || from.imageW === null || from.imageH === null) {
      drawingCopied = false
      continue
    }
    const path = layoutImagePath(src.projectId, deckId, to.id)
    const { error: copyError } = await supabase.storage.from(BUCKET).copy(from.imagePath, path)
    if (copyError) {
      drawingCopied = false
      continue
    }
    const { error: setError } = await supabase.rpc('set_deck_layout_image', {
      p_layout: to.id, p_image_path: path, p_image_w: from.imageW, p_image_h: from.imageH,
      p_drawing_name: from.drawingName, p_drawing_page: from.drawingPage,
    })
    if (setError) drawingCopied = false
  }
  return { deckId, drawingCopied }
}

/** The coats of one (work, deck), innermost first. */
export async function listWorkStages(workId: string, deckId: string): Promise<Stage[]> {
  const { data, error } = await supabase
    .from('deck_stages')
    .select('id, seq, name, color, weight')
    .eq('work_id', workId)
    .eq('deck_id', deckId)
    .order('seq')
  if (error) throw new Error(error.message)
  return (data ?? []).map((r) => ({
    id: r.id as string,
    seq: r.seq as number,
    name: r.name as string,
    color: r.color as string,
    weight: Number(r.weight),
  }))
}

/**
 * Writes the coats of one (work, deck) so they match `stages`, keyed by id.
 *
 * Both keys go on every row: a coat with the wrong work_id would land in
 * another discipline and count towards a percentage it has nothing to do with.
 *
 * Identity is the stage's id; `seq` is display order and nothing more. That
 * distinction is the whole point of this function. `cell_states.stage_id` and
 * `zones.stage_id` point at stage ROWS, while the panel renumbers seq 1..n on
 * every structural change (cumulative progress reads stages in seq ORDER, so a
 * tie corrupts every percentage -- two stages at one seq each count the other's
 * cells -- while a gap costs nothing at all: see the write order below). An
 * upsert keyed on (project_id, seq) therefore never moved a row between seqs --
 * it rewrote whatever row sat at each seq in place. Clicking "Lên" on Coat 3
 * rewrote the row where Coat 2's
 * progress was recorded, and every cell recorded at Coat 2 was thereafter
 * counted as Coat 3: a later, heavier stage, so the deck's reported percentage
 * rose with nothing deleted and nothing on screen to explain it. Keyed on id, a
 * rename, a reweight and a reorder all preserve every row's id, so every
 * cell_states.stage_id and every zones.stage_id keeps pointing at the stage the admin
 * meant, and nothing cascades.
 *
 * Every stage passed in must already carry an id: StageConfigPanel mints one
 * with crypto.randomUUID() the moment the admin adds a row, so a new stage is an
 * INSERT of a known id rather than something this function has to match up
 * afterwards. The ids of existing stages come from `listWorkStages`, so they are the
 * database's own.
 *
 * A reorder swaps seq between two rows inside one statement, which the immediate
 * `unique (project_id, seq)` from 0001 rejected row by row. Migration 0012 makes
 * it `deferrable initially deferred` for exactly this write -- see that file;
 * 0018 carried the deferral onto `unique (deck_id, seq)`, 0024 onto
 * `unique (work_id, deck_id, seq)`.
 *
 * Diff, not replace -- the same medicine syncCells got, for a sharper version of
 * the same reason. `zones.stage_id references deck_stages on delete cascade`
 * (0003) and `cell_states.stage_id ... on delete set null` (0001), so deleting the
 * stage rows and re-inserting them destroyed EVERY zone and every zone_cells
 * link on the deck, plus every tick of recorded progress -- on a rename, on a
 * weight tweak, on any save at all.
 *
 * Only an id that genuinely disappears from the draft is deleted, and that
 * delete does cascade its zones away and null the cells sitting at that stage.
 * That is correct -- a zone is a plan for one specific stage and is meaningless
 * without it -- and it is what the caller's confirmation dialog has to describe.
 * Use `stagesRemovedBy` to find out whether there is anything to describe.
 *
 * The Σ = 1 rule is enforced here rather than in the database: it spans rows, so
 * a CHECK constraint cannot express it and a deferred trigger would fire in the
 * middle of a multi-row edit. Validating before any write also means a rejected
 * save leaves the existing stages untouched.
 *
 * THE DELETE GOES FIRST, and the order is not a preference. The panel renumbers
 * the survivors 1..n, so removing anything but the last stage moves a survivor
 * INTO a seq the row being removed still holds. Upserting first therefore put
 * two rows at one seq and Postgres rejected the whole statement with `duplicate
 * key value violates unique constraint "deck_stages_work_id_deck_id_seq_key"`:
 * nothing was deleted, nothing was renamed, and only the last stage in the list
 * could ever be removed. 0012's deferral does not save it either -- deferring
 * moves the check to COMMIT, and the upsert is its own PostgREST round trip, so
 * it commits on its own with the collision still in place.
 *
 * Deleting first cannot collide: it only ever frees seqs. Do not reorder these
 * two statements back.
 *
 * Not transactional: the delete and the upsert are separate round trips, so a
 * failure between them leaves the removal applied and the renumbering not. That
 * is the safe half to lose. `computeDeckProgress` compares
 * `stageSeqOf(...) >= stage.seq` over a sorted copy, so it depends on relative
 * order only -- a GAP in seq changes no percentage at all. What is left behind
 * is a gap plus Σ weight ≠ 1, which the admin resolves by re-editing the weights
 * the panel is already refusing to save. Closing the window entirely needs an
 * RPC.
 */
export async function saveWorkStages(workId: string, deckId: string, stages: Stage[]): Promise<void> {
  if (stages.length === 0) {
    throw new Error('A deck needs at least one stage')
  }
  const seqs = new Set(stages.map((s) => s.seq))
  if (seqs.size !== stages.length) {
    throw new Error('Stage seq values must be unique')
  }
  const ids = new Set(stages.map((s) => s.id))
  if (ids.size !== stages.length) {
    throw new Error('Stage ids must be unique')
  }
  const total = stages.reduce((sum, s) => sum + s.weight, 0)
  if (Math.abs(total - 1) > STAGE_WEIGHT_EPSILON) {
    throw new Error(`Stage weights must sum to 1, got ${total.toFixed(4)}`)
  }

  const removed = stagesRemovedBy(await listWorkStages(workId, deckId), stages)
  if (removed.length > 0) {
    const { error: deleteError } = await supabase
      .from('deck_stages')
      .delete()
      .in('id', removed.map((r) => r.id))
    if (deleteError) throw new Error(deleteError.message)
  }

  const { error: upsertError } = await supabase.from('deck_stages').upsert(
    stages.map((s) => ({
      id: s.id,
      work_id: workId,
      deck_id: deckId,
      seq: s.seq,
      name: s.name,
      color: s.color,
      weight: s.weight,
    })),
    { onConflict: 'id' },
  )
  if (upsertError) throw new Error(upsertError.message)
}

// ---------------------------------------------------------------------------
// Layouts (5.0.0, contract §3.4-§3.6, §4.6): a deck holds one or more
// drawings. Written only through the 0064 definer functions -- deck_layouts
// and work_layouts carry no client write grant -- read directly. Server texts
// are shown as they come (`callRpc`); the client pre-checks reuse them
// (`LAYOUT_MSG`).
// ---------------------------------------------------------------------------

/** The goithau bucket (0054), named here rather than imported: goithauApi/storage imports this module. */
const GOITHAU_BUCKET = 'goithau'

/** The one path `set_deck_layout_image` accepts (0063 storage rule): `{projectId}/{deckId}/{layoutId}.png`. */
export function layoutImagePath(projectId: string, deckId: string, layoutId: string): string {
  return `${projectId}/${deckId}/${layoutId}.png`
}

/**
 * A layout RPC whose name a concurrent writer can take first: only a unique
 * violation of `deck_layouts_name_key` is the duplicate name; any other
 * keeps the general mapping (`toError`).
 */
async function layoutNameRpc<T>(fn: string, args: Record<string, unknown>, name: string | null): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    if (name && error.code === '23505' && /deck_layouts_name_key/.test(error.message)) {
      throw new Error(fillMsg(LAYOUT_MSG.nameDuplicate, name))
    }
    throw toError(error)
  }
  return data as T
}

const storageError = (error: { message: string }): Error =>
  new Error(/row-level security/i.test(error.message) ? NO_PERMISSION : error.message)

/** One deck's layouts, in seq order. */
export async function listDeckLayouts(deckId: string): Promise<DeckLayout[]> {
  const rows = await readAll<LayoutRowIn>((a, b) => supabase
    .from('deck_layouts')
    .select(LAYOUT_COLUMNS)
    .eq('deck_id', deckId)
    .order('seq', { ascending: true })
    .range(a, b))
  return rows.map(mapLayout)
}

/** Every layout of a project's decks, ordered (deck_id, seq). */
export async function listProjectLayouts(projectId: string): Promise<DeckLayout[]> {
  const rows = await readAll<LayoutRowIn>((a, b) => supabase
    .from('deck_layouts')
    .select(`${LAYOUT_COLUMNS}, decks!inner(project_id)`)
    .eq('decks.project_id', projectId)
    .order('deck_id', { ascending: true })
    .order('seq', { ascending: true })
    .range(a, b))
  return rows.map(mapLayout)
}

/** A new layout (`create_deck_layout`); the server rescales every work's weights (R8-RUL-4). */
export async function createLayout(input: {
  deckId: string
  name: string
  totalQty: number
  qtyMode: LayoutQtyMode
  gsEdit: boolean
  gsCeilingQty: number | null
}): Promise<string> {
  const name = input.name.trim()
  return layoutNameRpc<string>('create_deck_layout', {
    p_deck: input.deckId,
    p_name: name,
    p_total_qty: input.totalQty,
    p_qty_mode: input.qtyMode,
    p_gs_edit: input.gsEdit,
    p_gs_ceiling_qty: input.gsCeilingQty,
  }, name)
}

/** Name, GS drawing and ceiling (`update_deck_layout`); weights are not rescaled. */
export async function updateLayout(input: {
  layoutId: string
  name: string
  gsEdit: boolean
  gsCeilingQty: number | null
}): Promise<void> {
  const name = input.name.trim()
  await layoutNameRpc<null>('update_deck_layout', {
    p_layout: input.layoutId, p_name: name, p_gs_edit: input.gsEdit, p_gs_ceiling_qty: input.gsCeilingQty,
  }, name)
}

/**
 * A layout's drawing: the PNG to `{p}/{d}/{l}.png` (upsert), recorded by
 * `set_deck_layout_image` (bays and progress kept), then the file it replaced
 * -- a migrated layout's legacy `{p}/{d}.png` -- removed best-effort: a left
 * file is a few megabytes nobody can reach, not a failure (CR5-6).
 */
export async function uploadLayoutDrawing(input: {
  layout: { id: string; deckId: string }
  projectId: string
  png: Blob
  width: number
  height: number
  /** What the file was called, and which page was taken. */
  origin?: { name: string; page: number | null }
}): Promise<string> {
  const path = layoutImagePath(input.projectId, input.layout.deckId, input.layout.id)
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, input.png, { upsert: true, contentType: 'image/png' })
  if (uploadError) throw storageError(uploadError)

  const previous = await callRpc<string | null>('set_deck_layout_image', {
    p_layout: input.layout.id,
    p_image_path: path,
    p_image_w: input.width,
    p_image_h: input.height,
    p_drawing_name: input.origin?.name ?? null,
    p_drawing_page: input.origin?.page ?? null,
  })
  if (previous && previous !== path) await supabase.storage.from(BUCKET).remove([previous])
  return path
}

/** A new layout order (`reorder_deck_layouts`): `ids` must be the deck's whole set. */
export async function reorderLayouts(deckId: string, ids: string[]): Promise<void> {
  await callRpc<null>('reorder_deck_layouts', { p_deck: deckId, p_ids: ids })
}

function impactOf(row: Record<string, unknown>): LayoutImpact {
  return {
    cells: Number(row.cells ?? 0),
    cellsWithProgress: Number(row.cells_with_progress ?? 0),
    workHours: Number(row.work_hours ?? 0),
    wasteHours: Number(row.waste_hours ?? 0),
    zones: Number(row.zones ?? 0),
  }
}

/** What deleting the layout would take (`deck_layout_impact`), for the confirm (§5.3). */
export async function layoutImpact(layoutId: string): Promise<LayoutImpact> {
  return impactOf(await callRpc<Record<string, unknown>>('deck_layout_impact', { p_layout: layoutId }))
}

/**
 * Deletes a layout with its bays, progress and hours (`delete_deck_layout`,
 * R8-RUL-1; the typed name is required when there is progress or hours),
 * then removes the drawing it returns -- a refused removal is RETURNED, as
 * `deleteDeck` does, never thrown after a delete that happened.
 */
export async function deleteLayout(
  layoutId: string, confirmName: string,
): Promise<{ impact: LayoutImpact; drawingRemoved: boolean }> {
  const row = await callRpc<Record<string, unknown>>('delete_deck_layout', {
    p_layout: layoutId, p_confirm_name: confirmName.trim(),
  })
  const impact = impactOf(row)
  const path = (row.image_path as string | null | undefined) ?? null
  if (path === null) return { impact, drawingRemoved: true }
  const { error } = await supabase.storage.from(BUCKET).remove([path])
  return { impact, drawingRemoved: !error }
}

/** One layout's bays, paged by (code, id) (contract §4.6). */
export async function listLayoutCells(layoutId: string): Promise<PersistedLayoutCell[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) => supabase
    .from('cells')
    .select('id, layout_id, code, x, y, w, h, area_m2, qty_manual')
    .eq('layout_id', layoutId)
    .order('code', { ascending: true })
    .order('id', { ascending: true })
    .range(a, b))
  return rows.map((c) => ({
    id: c.id as string,
    layoutId: c.layout_id as string,
    code: c.code as string,
    x: Number(c.x),
    y: Number(c.y),
    w: Number(c.w),
    h: Number(c.h),
    areaM2: Number(c.area_m2),
    qtyManual: Boolean(c.qty_manual),
  }))
}

/** The `save_layout_cells` cap (§3.6 step 3). */
const MAX_LAYOUT_CELLS = 5000

/**
 * Makes ONE layout's bays match `cells` (`save_layout_cells`, contract §3.6;
 * replaces `syncCells`): the complete set keyed by code within the layout, a
 * surviving code keeping its id, stage, zones and history; `inheritFrom`
 * relinks merge survivors into their sources' zones. One transaction, scoped
 * by the layout server-side -- no other layout's bay can be deleted or
 * re-split from here (Review Focus 1). `totalQty`/`qtyMode` are admin-only.
 */
export async function saveLayoutCells(
  layoutId: string,
  cells: LayoutCellInput[],
  opts: { inheritFrom?: Record<string, string[]>; totalQty?: number | null; qtyMode?: LayoutQtyMode | null } = {},
): Promise<{ inserted: number; updated: number; deleted: number }> {
  if (cells.length > MAX_LAYOUT_CELLS) throw new Error(LAYOUT_MSG.tooManyCells)
  const row = await callRpc<Record<string, unknown>>('save_layout_cells', {
    p_layout: layoutId,
    p_cells: cells.map((c) => ({
      code: c.code, x: c.x, y: c.y, w: c.w, h: c.h, qty: c.areaM2, qty_manual: c.qtyManual ?? false,
    })),
    p_inherit: opts.inheritFrom ?? {},
    p_total_qty: opts.totalQty ?? null,
    p_qty_mode: opts.qtyMode ?? null,
  })
  return {
    inserted: Number(row?.inserted ?? 0),
    updated: Number(row?.updated ?? 0),
    deleted: Number(row?.deleted ?? 0),
  }
}

/** Every (work, deck, layout) weight of a project, through its works (RLS: the reader's works). */
export async function listWorkLayoutWeights(projectId: string): Promise<WorkLayout[]> {
  const { data, error } = await supabase
    .from('works')
    .select('id, work_decks(deck_id, work_layouts(layout_id, weight))')
    .eq('project_id', projectId)
    .order('seq')
  if (error) throw new Error(error.message)
  type Row = { id: string; work_decks?: { deck_id: string; work_layouts?: { layout_id: string; weight: string | number }[] }[] }
  return ((data ?? []) as unknown as Row[]).flatMap((w) => (w.work_decks ?? []).flatMap((wd) =>
    (wd.work_layouts ?? []).map((wl) => ({
      workId: w.id, deckId: wd.deck_id, layoutId: wl.layout_id, weight: Number(wl.weight),
    }))))
}

/** One (work, deck)'s weights (`save_work_layout_weights`); Σ must be 100 %, checked here first. */
export async function saveWorkLayoutWeights(
  workId: string, deckId: string, weights: { layoutId: string; weight: number }[],
): Promise<void> {
  if (!weightsSumOk(weights)) throw new Error(LAYOUT_MSG.weightSum)
  await callRpc<null>('save_work_layout_weights', {
    p_work: workId,
    p_deck: deckId,
    p_weights: weights.map((w) => ({ layout_id: w.layoutId, weight: w.weight })),
  })
}

/**
 * «Sao chép từ gói thầu» (`copy_gt_drawing_to_deck`): a new layout from a
 * Gói thầu drawing's zones, then its PNG copied from the goithau bucket to
 * the layout path (a server copy, or the bytes through the browser when
 * Storage refuses the cross-bucket copy) and recorded. A failed file copy
 * keeps the layout and says so.
 */
export async function copyGtDrawingToDeck(input: {
  deck: { id: string }
  projectId: string
  drawing: {
    id: string; imagePath: string | null; imageW: number | null; imageH: number | null
    /** Required: `set_deck_layout_image` overwrites the layout's copies with these. */
    drawingName: string | null; drawingPage: number | null
  }
  name: string | null
}): Promise<{ layoutId: string; drawingCopied: boolean }> {
  const name = input.name?.trim() || null
  const layoutId = await layoutNameRpc<string>('copy_gt_drawing_to_deck', {
    p_deck: input.deck.id, p_drawing: input.drawing.id, p_name: name,
  }, name)

  const { imagePath, imageW, imageH } = input.drawing
  if (!imagePath || imageW === null || imageH === null) return { layoutId, drawingCopied: false }
  const path = layoutImagePath(input.projectId, input.deck.id, layoutId)
  const { error: copyError } = await supabase.storage
    .from(GOITHAU_BUCKET)
    .copy(imagePath, path, { destinationBucket: BUCKET })
  if (copyError) {
    const { data, error: downloadError } = await supabase.storage.from(GOITHAU_BUCKET).download(imagePath)
    if (downloadError || !data) return { layoutId, drawingCopied: false }
    const { error: uploadError } = await supabase.storage
      .from(BUCKET)
      .upload(path, data, { upsert: true, contentType: 'image/png' })
    if (uploadError) return { layoutId, drawingCopied: false }
  }
  const { error: setError } = await supabase.rpc('set_deck_layout_image', {
    p_layout: layoutId, p_image_path: path, p_image_w: imageW, p_image_h: imageH,
    p_drawing_name: input.drawing.drawingName, p_drawing_page: input.drawing.drawingPage,
  })
  return { layoutId, drawingCopied: !setError }
}
