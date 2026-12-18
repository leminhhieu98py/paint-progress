import type {
  DayKey, GtDirectHours, GtManpowerDay, GtManpowerRoleDay, GtManpowerRow, GtManpowerSheetData, GtManpowerSlice,
  GtOvertimeRow, GtProductivitySlice, GtShift,
} from '../../domain/goithau/types'
import { supabase } from '../supabase'
import { listPlans } from './plans'
import { listRoles } from './roles'
import {
  DIRECT_HOURS_COLUMNS, MANPOWER_DAY_COLUMNS, callRpc, directHoursFromRow, manpowerDayFromRow, readAll, readTable,
  textOrNull, toNumber,
} from './shared'

/**
 * Manpower (GT-MP-2..4, contract-p23 §2.5) and the per-tab slices of Nhân
 * lực and Năng suất (R3-LOAD): the form reads one (package, date, shift); the
 * lists and the productivity read the aggregate views.
 */

export const MANPOWER_SHEET_COLUMNS = 'package_id, work_date, shift, note, updated_at, updated_by_name'

/** One sheet as the entry form edits it: three reads of that (date, shift) in parallel; no sheet = null. */
export async function loadManpowerSheet(packageId: string, workDate: DayKey, shift: GtShift): Promise<GtManpowerSheetData> {
  const oneSheet = (table: string, columns: string, keys: string[]) =>
    readTable(table, columns, keys, (q) => q.eq('package_id', packageId).eq('work_date', workDate).eq('shift', shift))
  const [sheets, rows, overtime] = await Promise.all([
    oneSheet('gt_manpower_sheets', MANPOWER_SHEET_COLUMNS, ['work_date', 'shift']),
    oneSheet('gt_manpower', 'role_id, item_id, headcount', ['id']),
    oneSheet('gt_overtime', 'item_id, hours', ['id']),
  ])
  const s = sheets[0]
  return {
    sheet: s
      ? {
        packageId: s.package_id as string,
        workDate: s.work_date as string,
        shift: s.shift as GtShift,
        note: (s.note as string | null) ?? '',
        updatedAt: s.updated_at as string,
        updatedByName: textOrNull(s.updated_by_name),
      }
      : null,
    rows: rows.map((r) => ({ roleId: r.role_id as string, itemId: textOrNull(r.item_id), headcount: toNumber(r.headcount) })),
    overtime: overtime.map((o) => ({ itemId: o.item_id as string, hours: toNumber(o.hours) })),
  }
}

/** Replaces the sheet with these rows (zeros already dropped); nothing at all with a blank note deletes it. */
export async function saveManpowerSheet(input: {
  packageId: string
  workDate: DayKey
  shift: GtShift
  rows: GtManpowerRow[]
  overtime: GtOvertimeRow[]
  note: string
}): Promise<void> {
  await callRpc('gt_save_manpower', {
    p_package: input.packageId,
    p_work_date: input.workDate,
    p_shift: input.shift,
    p_rows: input.rows.map((r) => ({ role_id: r.roleId, item_id: r.itemId, headcount: r.headcount })),
    p_overtime: input.overtime.map((o) => ({ item_id: o.itemId, hours: o.hours })),
    p_note: input.note,
  })
}

export async function listManpowerDays(packageId: string): Promise<GtManpowerDay[]> {
  const rows = await readTable('gt_manpower_days', MANPOWER_DAY_COLUMNS, ['work_date', 'shift'], (q) => q.eq('package_id', packageId))
  return rows.map(manpowerDayFromRow)
}

export async function listDirectHours(packageId: string): Promise<GtDirectHours[]> {
  const rows = await readTable('gt_direct_hours_daily', DIRECT_HOURS_COLUMNS, ['item_id', 'work_date'], (q) => q.eq('package_id', packageId))
  return rows.map(directHoursFromRow)
}

export async function loadManpowerSlice(packageId: string): Promise<GtManpowerSlice> {
  const [roles, days, hours] = await Promise.all([listRoles(packageId), listManpowerDays(packageId), listDirectHours(packageId)])
  return { roles, days, hours }
}

export async function loadProductivitySlice(packageId: string): Promise<GtProductivitySlice> {
  const [hours, plans] = await Promise.all([listDirectHours(packageId), listPlans(packageId)])
  return { hours, plans }
}

export const MANPOWER_ROLE_DAY_COLUMNS = 'package_id, work_date, shift, role_id, item_id, people'

/**
 * R8-MP-5: people per (date, shift, role, item) of a package, for the
 * manpower chart; every page, in (work_date, shift, role_id, item_id) order
 * with the indirect (null item) row first -- a total order of the view.
 */
export async function listManpowerRoleDays(packageId: string): Promise<GtManpowerRoleDay[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('gt_manpower_role_days')
      .select(MANPOWER_ROLE_DAY_COLUMNS)
      .eq('package_id', packageId)
      .order('work_date', { ascending: true })
      .order('shift', { ascending: true })
      .order('role_id', { ascending: true })
      .order('item_id', { ascending: true, nullsFirst: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    packageId: r.package_id as string,
    workDate: r.work_date as string,
    shift: r.shift as GtShift,
    roleId: r.role_id as string,
    itemId: textOrNull(r.item_id),
    people: toNumber(r.people),
  }))
}
