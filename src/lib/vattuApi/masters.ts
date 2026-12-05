import type { Location, Person, ProjectPhase, UsageLocation, VtProject, Warehouse } from '../../domain/vattu/types'
import { supabase } from '../supabase'
import { callRpc, readAll, textOrNull } from './shared'

/**
 * The lists every Vật tư screen picks from (contract §2.1, §3.1): projects
 * and people through the definer reads `vt_projects()` / `vt_people()` (C16,
 * B2 -- never `projects` or `profiles` directly), and the warehouses,
 * locations and usage locations of Cấu hình.
 */

/** Every project with its Vật tư fields and phase (C1), by code (id breaks a tie). */
export async function listVtProjects(): Promise<VtProject[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase.rpc('vt_projects').order('code', { ascending: true }).order('id', { ascending: true }).range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    manager: textOrNull(r.manager),
    startDate: textOrNull(r.start_date),
    endDate: textOrNull(r.end_date),
    active: Boolean(r.active),
    phase: textOrNull(r.phase) as ProjectPhase | null,
  }))
}

/** Active employees and accounts, the options of every people field (B2/B3), by name. */
export async function listPeople(): Promise<Person[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    // (kind, id) completes the key: the two sources are separate tables, so the id alone is not unique.
    supabase
      .rpc('vt_people')
      .order('name', { ascending: true })
      .order('kind', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    kind: r.kind as Person['kind'],
    id: r.id as string,
    name: r.name as string,
    role: textOrNull(r.role),
  }))
}

export async function listWarehouses(): Promise<Warehouse[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_warehouses')
      .select('id, name, active, sort')
      .order('sort', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, active: Boolean(r.active), sort: Number(r.sort) }))
}

export async function listLocations(): Promise<Location[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_locations')
      .select('id, warehouse_id, name, active, sort')
      .order('sort', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    warehouseId: r.warehouse_id as string,
    name: r.name as string,
    active: Boolean(r.active),
    sort: Number(r.sort),
  }))
}

export async function listUsageLocations(): Promise<UsageLocation[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('vt_usage_locations')
      .select('id, name, active, sort')
      .order('sort', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, active: Boolean(r.active), sort: Number(r.sort) }))
}

/** Creates (no id) or edits a warehouse; returns its id. Admin only. */
export async function saveWarehouse(i: { id?: string; name: string; active: boolean }): Promise<string> {
  return callRpc<string>('vt_save_warehouse', { p_id: i.id ?? null, p_name: i.name, p_active: i.active })
}

/** Creates or edits a location; its warehouse cannot change. Admin only. */
export async function saveLocation(i: { id?: string; warehouseId: string; name: string; active: boolean }): Promise<string> {
  return callRpc<string>('vt_save_location', {
    p_id: i.id ?? null, p_warehouse: i.warehouseId, p_name: i.name, p_active: i.active,
  })
}

/** Creates or edits a usage location (Vị trí sử dụng). Admin only. */
export async function saveUsageLocation(i: { id?: string; name: string; active: boolean }): Promise<string> {
  return callRpc<string>('vt_save_usage_location', { p_id: i.id ?? null, p_name: i.name, p_active: i.active })
}

/** Sets the order to `ids` (the full set; of one warehouse for locations). Admin only. */
export async function reorder(kind: 'warehouse' | 'location' | 'usage_location', ids: string[]): Promise<void> {
  await callRpc<null>('vt_reorder', { p_kind: kind, p_ids: ids })
}
