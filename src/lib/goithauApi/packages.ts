import { GT_MSG } from '../../domain/goithau/messages'
import type { DayKey, GtPackage, GtPackageData, GtPackageStatus, GtProgressInputs } from '../../domain/goithau/types'
import { supabase } from '../supabase'
import {
  DRAWING_COLUMNS, ITEM_COLUMNS, PACKAGE_COLUMNS, PCT_COLUMNS, PCT_EVENT_COLUMNS, STATE_COLUMNS, STEP_COLUMNS,
  ZONE_COLUMNS, ZONE_EVENT_COLUMNS, callRpc, chunk, drawingFromRow, itemFromRow, packageFromRow, pctEventFromRow,
  pctFromRow, readTable, stateFromRow, stepFromRow, toError, zoneEventFromRow, zoneFromRow,
} from './shared'
import { removeGtFiles } from './storage'

/**
 * Packages (GT-PKG, §2.2) and the reads behind a package page. Packages are
 * read through `gt_packages_v` (CR-4: project and contractor names for every
 * reader); everything else straight from the tables under RLS, each by a
 * total order (§2.6) so the pages neither overlap nor skip.
 */

type Row = Record<string, unknown>

export async function listPackages(): Promise<GtPackage[]> {
  const rows = await readTable('gt_packages_v', PACKAGE_COLUMNS, ['code', 'id'], (q) => q)
  return rows.map(packageFromRow)
}

/** One package, or null when it does not exist or the caller cannot read it. */
export async function getPackage(id: string): Promise<GtPackage | null> {
  const { data, error } = await supabase.from('gt_packages_v').select(PACKAGE_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw toError(error)
  // No generated Database type: supabase-js cannot parse a column list it does not see as a literal.
  return data ? packageFromRow(data as unknown as Row) : null
}

/** How many packages the caller reads (a head request; the entry links use it). */
export async function countPackages(): Promise<number> {
  const { count, error } = await supabase.from('gt_packages_v').select('id', { count: 'exact', head: true })
  if (error) throw toError(error)
  return count ?? 0
}

/** R3-SETTINGS: hours per shift, warning threshold and thinner norm (0..100 numbers). */
export async function savePackageSettings(input: {
  packageId: string
  hoursPerShift: number
  warnPct: number
  thinnerNormPct: number
}): Promise<void> {
  await callRpc('gt_save_package_settings', {
    p_package: input.packageId,
    p_hours_per_shift: input.hoursPerShift,
    p_warn_pct: input.warnPct,
    p_thinner_norm_pct: input.thinnerNormPct,
  })
}

export async function savePackage(input: {
  id: string | null
  projectId: string
  contractorId: string
  code: string
  name: string
  startDate: DayKey
  endDate: DayKey
  status: GtPackageStatus
  editWindowDays: number
}): Promise<string> {
  return callRpc<string>(
    'gt_save_package',
    {
      p_id: input.id,
      p_project: input.projectId,
      p_contractor: input.contractorId,
      p_code: input.code,
      p_name: input.name,
      p_start: input.startDate,
      p_end: input.endDate,
      p_status: input.status,
      p_edit_window_days: input.editWindowDays,
    },
    { unique: GT_MSG.uniquePackage },
  )
}

/**
 * Deletes a package (refused once it has progress), then its drawing files.
 * The function returns the paths because the cascade takes the rows that
 * name them. Like `deleteProject`: a refusal throws before storage is
 * touched; files left behind after a delete that happened are counted, never
 * thrown.
 */
export async function deletePackage(id: string): Promise<{ filesRemoved: number; filesTotal: number }> {
  const paths = (await callRpc<string[] | null>('gt_delete_package', { p_id: id })) ?? []
  if (paths.length === 0) return { filesRemoved: 0, filesTotal: 0 }
  let removed = false
  try {
    removed = await removeGtFiles(paths)
  } catch {
    removed = false
  }
  return { filesRemoved: removed ? paths.length : 0, filesTotal: paths.length }
}

/** The Nhà thầu accounts a package is given to (admin), by name. */
export async function listPackageAccounts(packageId: string): Promise<{ userId: string; fullName: string; username: string }[]> {
  const links = await readTable('gt_package_accounts', 'user_id', ['user_id'], (q) => q.eq('package_id', packageId))
  const ids = links.map((l) => l.user_id as string)
  if (ids.length === 0) return []
  const profiles = (
    await Promise.all(chunk(ids).map((batch) =>
      readTable('profiles', 'id, full_name, username', ['id'], (q) => q.in('id', batch))))
  ).flat()
  return profiles
    .map((p) => ({ userId: p.id as string, fullName: p.full_name as string, username: p.username as string }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi') || a.username.localeCompare(b.username))
}

export async function setPackageAccounts(packageId: string, userIds: string[]): Promise<void> {
  await callRpc('gt_set_package_accounts', { p_package: packageId, p_users: userIds })
}

/** GT-PKG-3: the source's items and steps into an empty package; returns how many items were copied. */
export async function copyConfig(targetId: string, sourceId: string): Promise<number> {
  return callRpc<number>('gt_copy_config', { p_target: targetId, p_source: sourceId })
}

/** Everything a package page shows, in one round of parallel reads. */
export async function loadPackageData(packageId: string): Promise<GtPackageData> {
  const byPackage = (table: string, columns: string, keys: string[]) =>
    readTable(table, columns, keys, (q) => q.eq('package_id', packageId))
  const [pkg, items, steps, drawings, zones, states, pcts, zoneEvents, pctEvents] = await Promise.all([
    getPackage(packageId),
    byPackage('gt_items', ITEM_COLUMNS, ['package_id', 'level', 'seq', 'id']),
    byPackage('gt_steps', STEP_COLUMNS, ['item_id', 'seq', 'id']),
    byPackage('gt_drawings', DRAWING_COLUMNS, ['package_id', 'seq', 'id']),
    byPackage('gt_zones', ZONE_COLUMNS, ['drawing_id', 'code', 'id']),
    byPackage('gt_zone_states', STATE_COLUMNS, ['zone_id']),
    byPackage('gt_item_pcts', PCT_COLUMNS, ['item_id', 'step_id']),
    byPackage('gt_zone_events', ZONE_EVENT_COLUMNS, ['id']),
    byPackage('gt_pct_events', PCT_EVENT_COLUMNS, ['id']),
  ])
  if (!pkg) throw new Error(GT_MSG.packageNotFound)
  return {
    pkg,
    items: items.map(itemFromRow),
    steps: steps.map(stepFromRow),
    drawings: drawings.map(drawingFromRow),
    zones: zones.map(zoneFromRow),
    states: states.map(stateFromRow),
    pcts: pcts.map(pctFromRow),
    zoneEvents: zoneEvents.map(zoneEventFromRow),
    pctEvents: pctEvents.map(pctEventFromRow),
  }
}

/** What the list needs for every package's progress: five tables, 100 packages per request. */
export async function loadProgressInputs(packageIds: string[]): Promise<GtProgressInputs> {
  const ids = [...new Set(packageIds)]
  const read = async (table: string, columns: string, keys: string[]) =>
    (await Promise.all(chunk(ids).map((batch) => readTable(table, columns, keys, (q) => q.in('package_id', batch))))).flat()
  if (ids.length === 0) return { items: [], steps: [], zones: [], states: [], pcts: [] }
  const [items, steps, zones, states, pcts] = await Promise.all([
    read('gt_items', ITEM_COLUMNS, ['package_id', 'level', 'seq', 'id']),
    read('gt_steps', STEP_COLUMNS, ['item_id', 'seq', 'id']),
    read('gt_zones', ZONE_COLUMNS, ['drawing_id', 'code', 'id']),
    read('gt_zone_states', STATE_COLUMNS, ['zone_id']),
    read('gt_item_pcts', PCT_COLUMNS, ['item_id', 'step_id']),
  ])
  return {
    items: items.map(itemFromRow),
    steps: steps.map(stepFromRow),
    zones: zones.map(zoneFromRow),
    states: states.map(stateFromRow),
    pcts: pcts.map(pctFromRow),
  }
}

/** R8-KPI-4: the package's KPI chart colours ('#rrggbb'); null resets one to the default. Admin only. */
export async function savePackageKpiColors(input: { packageId: string; plan: string | null; actual: string | null }): Promise<void> {
  await callRpc('gt_save_package_kpi_colors', { p_package: input.packageId, p_plan: input.plan, p_actual: input.actual })
}
