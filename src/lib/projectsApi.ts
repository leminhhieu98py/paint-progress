import { computeProjectProgress } from '../domain/progress'
import {
  LAYOUT_COLUMNS, assembleProjectModel, layoutRowsOf, weightRowsOf, withCells,
  type CellRowIn, type DeckRowIn, type StateRowIn, type WorkDeckRow, type WorkRow,
} from './workModel'
import { supabase } from './supabase'
import { DRAWINGS_BUCKET } from './decksApi'
import { listCellStates, listDeckCellRows } from './progressApi'

export interface ProjectRow {
  id: string
  name: string
  code: string
  deckCount: number
  /** How many of those decks have a drawing attached. */
  decksWithDrawing: number
  /** Bays across every deck of the project. */
  cellCount: number
  totalAreaM2: number
  progress: number
  /** Đang hoạt động (true) / Ngưng (false), 0044. Edited in Vật tư > Dự án only. */
  active: boolean
  /** Giám sát trưởng, 0044; null when not recorded. */
  manager: string | null
  startDate: string | null
  endDate: string | null
}

/** PRJ-3: a project with any Vật tư row is kept by the vt_ foreign keys (on delete restrict). */
export const PROJECT_HAS_VATTU_MESSAGE =
  'Dự án đã có dữ liệu vật tư nên không xoá được. Hãy chuyển sang Ngưng ở mục Vật tư > Dự án.'

/** CR-22: a project with a Gói thầu package is kept by `gt_packages_project_id_fkey` (on delete restrict). */
export const PROJECT_HAS_GOITHAU_MESSAGE =
  'Dự án đã có gói thầu nên không xoá được. Xoá các gói thầu của dự án ở mục Gói thầu trước.'

export async function createProject(input: { name: string; code: string }): Promise<string> {
  const { data, error } = await supabase
    .from('projects')
    .insert({ name: input.name.trim(), code: input.code })
    .select('id')
    .single()
  if (error) throw new Error(error.message)

  const projectId = (data as { id: string }).id

  return projectId
}

export async function updateProject(
  id: string,
  input: { name: string; code: string },
): Promise<void> {
  const { error } = await supabase
    .from('projects')
    .update({ name: input.name.trim(), code: input.code })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/**
 * The project a GS user belongs to, for landing them on their own GS route
 * after sign-in. RLS on `project_members` already restricts a non-admin read
 * to that user's own rows (`user_id = auth.uid()`), so no explicit filter is
 * needed here -- adding one would only be redundant, and screens never call
 * `supabase` directly, so this wrapper is the only way to fetch it.
 *
 * A GS is assigned to at most one project today; `limit(1)` reflects that
 * rather than picking arbitrarily among several.
 */
export async function myFirstProjectId(): Promise<string | null> {
  const { data, error } = await supabase.from('project_members').select('project_id').limit(1)
  if (error) throw new Error(error.message)
  return (data?.[0]?.project_id as string | undefined) ?? null
}

/**
 * Project names for dropdowns in screens (e.g., NhanLucScreen, DecksScreen).
 * Intentionally lean: no stages, decks, or cells — just id, name and code for
 * selector options. DecksScreen used to fill its project picker from
 * `listProjects`, a four-level embed pulling every stage, deck and cell's
 * area_m2/stage_id for every project in order to read three fields off each
 * row -- on the site tether the admin/GS bundle split exists to protect, that
 * downloads thousands of rows for a `<Select>`.
 *
 * Every project by default, Ngưng included: the field project switch and
 * PipingExportAction look the current project up in this list and must find
 * it. `activeOnly` is the paint admin selects' opt-in (R-INACTIVE): Ngưng
 * projects drop out except `includeId`, the one already selected or linked,
 * so a deep link to a Ngưng project still opens it. Filtered here rather
 * than in the query, so the id never becomes part of a PostgREST filter.
 */
export async function listProjectNames(
  options: { activeOnly?: boolean; includeId?: string } = {},
): Promise<Array<{ id: string; name: string; code: string; active: boolean }>> {
  const { data, error } = await supabase
    .from('projects')
    .select('id, name, code, active')
    .order('name')
  if (error) throw new Error(error.message)
  const rows = (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    code: row.code as string,
    active: row.active as boolean,
  }))
  return options.activeOnly ? rows.filter((r) => r.active || r.id === options.includeId) : rows
}

/** One card of the viewer's project picker (RV6-23). */
export interface ProjectCard {
  id: string
  name: string
  code: string
  deckCount: number
}

/**
 * Every project the caller may read, by name, with its deck count -- the three
 * facts the viewer's picker shows. Deck ids only, counted here: `decks(count)`
 * needs the aggregate switch PostgREST ships off, and `listProjects` pulls
 * every stage, bay and state of every project for a page of cards.
 *
 * A project with no deck has nothing for a viewer to open and is left out,
 * whatever its status (§21 R-INACTIVE, final review I-1: Vật tư creates
 * projects with no paint data); a Ngưng project that has decks stays.
 */
export async function listProjectCards(): Promise<ProjectCard[]> {
  const { data, error } = await supabase
    .from('projects')
    .select('id, name, code, active, decks(id)')
    .order('name')
  if (error) throw new Error(error.message)
  return (data ?? []).flatMap((row) => {
    const r = row as unknown as Record<string, unknown>
    const deckCount = ((r.decks ?? []) as unknown[]).length
    if (deckCount === 0) return []
    return [{
      id: r.id as string,
      name: r.name as string,
      code: r.code as string,
      deckCount,
    }]
  })
}

/** Deck ids per paged state read, so a project-wide `.in()` keeps its URL short. */
const DECK_ID_BATCH = 100

export async function listProjects(): Promise<ProjectRow[]> {
  // Works with their deck and layout weights, decks with coats and layouts in
  // one query; the bays and their states in paged reads of their own (T7: an
  // embed is one request, and PostgREST's row cap would cut it silently).
  // Assembled by the same function every other loader uses.
  const { data, error } = await supabase
    .from('projects')
    .select(
      'id, name, code, active, manager, start_date, end_date,'
      + ' works(id, project_id, seq, name, kind, weight, counts, manual_progress, quantity_label, unit,'
      + ' work_decks(deck_id, weight, work_layouts(layout_id, weight))),'
      + ' decks(id, seq, code, name, total_area_m2, image_path,'
      + ' deck_stages(id, work_id, deck_id, layout_id, seq, name, color, weight),'
      + ` deck_layouts(${LAYOUT_COLUMNS}))`,
    )
    .order('name')
  if (error) throw new Error(error.message)

  const projects = (data ?? []) as unknown as Record<string, unknown>[]
  const deckIds = projects.flatMap((r) => ((r.decks ?? []) as DeckRowIn[]).map((d) => d.id))
  let cells: CellRowIn[] = []
  const states: StateRowIn[] = []
  if (deckIds.length > 0) {
    cells = await listDeckCellRows(deckIds, 'id, deck_id, layout_id, code, area_m2')
    for (let i = 0; i < deckIds.length; i += DECK_ID_BATCH) {
      states.push(...await listCellStates('cell_id, work_id, deck_id, stage_id', deckIds.slice(i, i + DECK_ID_BATCH)))
    }
  }

  return projects.map((r) => {
    const works = (r.works ?? []) as (WorkRow & { work_decks?: WorkDeckRow[] })[]
    const deckRows = (r.decks ?? []) as DeckRowIn[]
    const mine = new Set(deckRows.map((d) => d.id))
    const workDecks = works.flatMap((w) => (w.work_decks ?? []).map((wd) => ({ ...wd, work_id: w.id })))
    const model = assembleProjectModel({
      works,
      workDecks,
      decks: withCells(deckRows, cells),
      states: states.filter((st) => st.deck_id !== undefined && mine.has(st.deck_id)),
      layouts: layoutRowsOf(deckRows),
      layoutWeights: weightRowsOf(workDecks),
    })

    return {
      id: r.id as string,
      name: r.name as string,
      code: r.code as string,
      deckCount: model.decks.length,
      // Since 5.0.0 a drawing hangs on a layout; `decks.image_path` is frozen legacy.
      decksWithDrawing: model.decks.filter((d) => (d.layouts
        ? d.layouts.some((l) => l.imagePath !== null)
        : d.imagePath !== null)).length,
      cellCount: model.decks.reduce((sum, d) => sum + d.cellCount, 0),
      totalAreaM2: model.decks.reduce((sum, d) => sum + d.totalAreaM2, 0),
      progress: computeProjectProgress(model.models).progress,
      active: r.active as boolean,
      manager: (r.manager as string | null) ?? null,
      startDate: (r.start_date as string | null) ?? null,
      endDate: (r.end_date as string | null) ?? null,
    }
  })
}

/**
 * Removes a project and everything under it. The decks' drawing paths are read
 * FIRST: the cascade takes the decks with the project row, and with them the
 * only record of which files in the bucket are this project's. Then the row,
 * then one storage call for every path.
 *
 * Same failure policy as decksApi.deleteDeck, for the same reason: a refused
 * delete throws before storage is touched; files that could not be removed
 * after a delete that has happened are counted and returned, never thrown.
 */
export async function deleteProject(
  projectId: string,
): Promise<{ drawingsRemoved: number; drawingsTotal: number }> {
  const { data: decks, error: listError } = await supabase
    .from('decks')
    .select('image_path, deck_layouts(image_path)')
    .eq('project_id', projectId)
  if (listError) throw new Error(listError.message)
  // The legacy path and every layout's (0063), each once: a migrated layout names the legacy file.
  const paths = [...new Set(
    ((decks ?? []) as { image_path: string | null; deck_layouts?: { image_path: string | null }[] }[])
      .flatMap((d) => [d.image_path, ...(d.deck_layouts ?? []).map((l) => l.image_path)])
      .filter((p): p is string => p !== null),
  )]

  const { error } = await supabase.from('projects').delete().eq('id', projectId)
  if (error) {
    // Only the vt_ and gt_ tables restrict a project delete; any other 23503 keeps its own text.
    const text = error.code === '23503' ? `${error.message} ${error.details ?? ''}` : ''
    if (text.includes('vt_')) throw new Error(PROJECT_HAS_VATTU_MESSAGE)
    if (/\bgt_/.test(text)) throw new Error(PROJECT_HAS_GOITHAU_MESSAGE)
    throw new Error(error.message)
  }

  if (paths.length === 0) return { drawingsRemoved: 0, drawingsTotal: 0 }
  const { error: storageError } = await supabase.storage.from(DRAWINGS_BUCKET).remove(paths)
  return { drawingsRemoved: storageError ? 0 : paths.length, drawingsTotal: paths.length }
}
