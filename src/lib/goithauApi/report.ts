import type { DayKey, GtReportExtra, GtShift } from '../../domain/goithau/types'
import { listDirectHours, listManpowerDays } from './manpower'
import { listMaterials, listPaintSystems } from './materials'
import { listPlans } from './plans'
import { listRoles } from './roles'
import { readTable, textOrNull, toNumber } from './shared'
import { listIssues, listReceipts } from './stock'

/**
 * What the full Excel report adds to the package data (GT-XLS-2): every
 * P2/P3 read in parallel; the per-shift manpower rows and OT only within
 * [from, to], the rest whole (the builder filters dates).
 */
export async function loadReportExtra(packageId: string, from: DayKey, to: DayKey, isAdmin: boolean): Promise<GtReportExtra> {
  const inRange = (table: string, columns: string) =>
    readTable(table, columns, ['work_date', 'shift', 'id'], (q) =>
      q.eq('package_id', packageId).gte('work_date', from).lte('work_date', to))
  const [plans, roles, days, manpower, overtime, hours, materials, systems, receipts, issues] = await Promise.all([
    listPlans(packageId),
    listRoles(packageId),
    listManpowerDays(packageId),
    inRange('gt_manpower', 'work_date, shift, role_id, item_id, headcount'),
    inRange('gt_overtime', 'work_date, shift, item_id, hours'),
    listDirectHours(packageId),
    listMaterials(packageId),
    listPaintSystems(packageId),
    listReceipts(packageId),
    listIssues(packageId),
  ])
  return {
    from,
    to,
    isAdmin,
    plans,
    roles,
    days,
    manpower: manpower.map((r) => ({
      workDate: r.work_date as string,
      shift: r.shift as GtShift,
      roleId: r.role_id as string,
      itemId: textOrNull(r.item_id),
      headcount: toNumber(r.headcount),
    })),
    overtime: overtime.map((o) => ({
      workDate: o.work_date as string,
      shift: o.shift as GtShift,
      itemId: o.item_id as string,
      hours: toNumber(o.hours),
    })),
    hours,
    materials,
    systems,
    receipts,
    issues,
  }
}
