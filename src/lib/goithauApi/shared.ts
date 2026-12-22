import { roleDefaultColor } from '../../domain/goithau/colors'
import type {
  GtDirectHours, GtDrawing, GtIssue, GtItem, GtItemMode, GtItemPct, GtManpowerDay, GtMaterial, GtMaterialGroup,
  GtPackage, GtPackageStatus, GtPaintSystem, GtPctEvent, GtPlan, GtReceipt, GtRole, GtRoleKind, GtShift, GtStamped,
  GtStep, GtStockRow, GtZone, GtZoneEvent, GtZoneState,
} from '../../domain/goithau/types'
import { polyOfRow } from '../../domain/shape'
import { readAll } from '../pipingApi/shared'
import { supabase } from '../supabase'
import { textOrNull } from '../vattuApi/shared'

/**
 * What every Gói thầu API module shares (contract §4.3). The error mapping,
 * the pager and the RPC call are Piping's (as Vật tư does): the 0055/0056
 * functions raise P0001 and 42501 in Vietnamese, shown as is; Postgres's
 * English RLS / permission refusal becomes NO_PERMISSION. Plus the row
 * mappers of the gt_ tables, read by more than one module.
 */
export {
  NO_PERMISSION, toError, readAll, callRpc, requireRows, toNumber, type DbError,
} from '../pipingApi/shared'
export { textOrNull }

/** A read of one gt_ table, filtered by `filter`, ordered by `keys` (a total order, §2.6), every page. */
export function readTable(
  table: string,
  columns: string,
  keys: string[],
  filter: (q: ReturnType<ReturnType<typeof supabase.from>['select']>) => typeof q,
): Promise<Record<string, unknown>[]> {
  return readAll<Record<string, unknown>>((a, b) => {
    let q = filter(supabase.from(table).select(columns))
    for (const key of keys) q = q.order(key, { ascending: true })
    return q.range(a, b)
  })
}

/** `.in()` lists and storage batches: at most this many ids per request. */
export function chunk<T>(ids: T[], size = 100): T[][] {
  const out: T[][] = []
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size))
  return out
}

/** The stamp columns of every editable gt_ table. */
export const STAMP_COLUMNS = 'created_at, created_by_name, updated_at, updated_by_name'

export function stampsOf(r: Record<string, unknown>): GtStamped {
  return {
    createdAt: r.created_at as string,
    createdByName: textOrNull(r.created_by_name),
    updatedAt: r.updated_at as string,
    updatedByName: textOrNull(r.updated_by_name),
  }
}

const num = (v: unknown): number => Number(v)
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

export const PACKAGE_COLUMNS =
  'id, code, name, project_id, project_code, project_name, contractor_id, contractor_name, start_date, end_date, '
  + `status, edit_window_days, ${STAMP_COLUMNS}, hours_per_shift, warn_pct, thinner_norm_pct, kpi_plan_color, kpi_actual_color`

export function packageFromRow(r: Record<string, unknown>): GtPackage {
  return {
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    projectId: r.project_id as string,
    projectCode: r.project_code as string,
    projectName: r.project_name as string,
    contractorId: r.contractor_id as string,
    contractorName: r.contractor_name as string,
    startDate: r.start_date as string,
    endDate: r.end_date as string,
    status: r.status as GtPackageStatus,
    editWindowDays: num(r.edit_window_days),
    ...stampsOf(r),
    hoursPerShift: num(r.hours_per_shift),
    warnPct: num(r.warn_pct),
    thinnerNormPct: num(r.thinner_norm_pct),
    kpiPlanColor: textOrNull(r.kpi_plan_color),
    kpiActualColor: textOrNull(r.kpi_actual_color),
  }
}

export const ITEM_COLUMNS = 'id, package_id, parent_id, seq, name, weight, level, mode, drawing_id, area_m2'

export function itemFromRow(r: Record<string, unknown>): GtItem {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    parentId: textOrNull(r.parent_id),
    seq: num(r.seq),
    name: r.name as string,
    weight: num(r.weight),
    level: num(r.level) as GtItem['level'],
    mode: textOrNull(r.mode) as GtItemMode | null,
    drawingId: textOrNull(r.drawing_id),
    areaM2: numOrNull(r.area_m2),
  }
}

export const STEP_COLUMNS = 'id, package_id, item_id, seq, name, weight, color'

export function stepFromRow(r: Record<string, unknown>): GtStep {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    itemId: r.item_id as string,
    seq: num(r.seq),
    name: r.name as string,
    weight: num(r.weight),
    color: r.color as string,
  }
}

export const DRAWING_COLUMNS =
  'id, package_id, seq, name, image_path, image_w, image_h, source_deck_id, drawing_name, drawing_page'

export function drawingFromRow(r: Record<string, unknown>): GtDrawing {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    seq: num(r.seq),
    name: r.name as string,
    imagePath: textOrNull(r.image_path),
    imageW: numOrNull(r.image_w),
    imageH: numOrNull(r.image_h),
    sourceDeckId: textOrNull(r.source_deck_id),
    drawingName: textOrNull(r.drawing_name),
    drawingPage: numOrNull(r.drawing_page),
  }
}

export const ZONE_COLUMNS = 'id, package_id, drawing_id, item_id, code, x, y, w, h, poly, area_m2, area_manual'

export function zoneFromRow(r: Record<string, unknown>): GtZone {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    drawingId: r.drawing_id as string,
    itemId: textOrNull(r.item_id),
    code: r.code as string,
    x: num(r.x),
    y: num(r.y),
    w: num(r.w),
    h: num(r.h),
    ...polyOfRow(r.poly),
    areaM2: num(r.area_m2),
    areaManual: Boolean(r.area_manual),
  }
}

export const STATE_COLUMNS = 'zone_id, package_id, step_id, work_date, note, updated_at, updated_by_name'

export function stateFromRow(r: Record<string, unknown>): GtZoneState {
  return {
    zoneId: r.zone_id as string,
    packageId: r.package_id as string,
    stepId: textOrNull(r.step_id),
    workDate: textOrNull(r.work_date),
    note: (r.note as string | null) ?? '',
    updatedAt: r.updated_at as string,
    updatedByName: textOrNull(r.updated_by_name),
  }
}

export const PCT_COLUMNS = 'item_id, step_id, package_id, pct, work_date, updated_at, updated_by_name'

export function pctFromRow(r: Record<string, unknown>): GtItemPct {
  return {
    itemId: r.item_id as string,
    stepId: r.step_id as string,
    packageId: r.package_id as string,
    pct: num(r.pct),
    workDate: r.work_date as string,
    updatedAt: r.updated_at as string,
    updatedByName: textOrNull(r.updated_by_name),
  }
}

export const ZONE_EVENT_COLUMNS =
  'id, package_id, zone_id, zone_code, item_id, batch_id, from_step_id, to_step_id, from_step_name, to_step_name, '
  + 'from_seq, to_seq, area_m2, work_date, note, created_at, created_by, created_by_name, undone_at, undone_by_name, '
  + 'waste_hours, waste_reason'

/** `id` is a bigint identity: PostgREST may send it as a string. */
export function zoneEventFromRow(r: Record<string, unknown>): GtZoneEvent {
  return {
    id: num(r.id),
    packageId: r.package_id as string,
    zoneId: r.zone_id as string,
    zoneCode: r.zone_code as string,
    itemId: r.item_id as string,
    batchId: r.batch_id as string,
    fromStepId: textOrNull(r.from_step_id),
    toStepId: textOrNull(r.to_step_id),
    fromStepName: textOrNull(r.from_step_name),
    toStepName: textOrNull(r.to_step_name),
    fromSeq: num(r.from_seq),
    toSeq: num(r.to_seq),
    areaM2: num(r.area_m2),
    workDate: r.work_date as string,
    note: (r.note as string | null) ?? '',
    createdAt: r.created_at as string,
    createdById: textOrNull(r.created_by),
    createdByName: textOrNull(r.created_by_name),
    undoneAt: textOrNull(r.undone_at),
    undoneByName: textOrNull(r.undone_by_name),
    wasteHours: num(r.waste_hours ?? 0),
    wasteReason: textOrNull(r.waste_reason),
  }
}

export const PCT_EVENT_COLUMNS =
  'id, package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, to_pct, area_m2, work_date, note, '
  + 'created_at, created_by, created_by_name, undone_at, undone_by_name, waste_hours, waste_reason'

export function pctEventFromRow(r: Record<string, unknown>): GtPctEvent {
  return {
    id: num(r.id),
    packageId: r.package_id as string,
    itemId: r.item_id as string,
    stepId: r.step_id as string,
    batchId: r.batch_id as string,
    stepName: r.step_name as string,
    stepSeq: num(r.step_seq),
    fromPct: num(r.from_pct),
    toPct: num(r.to_pct),
    areaM2: numOrNull(r.area_m2),
    workDate: r.work_date as string,
    note: (r.note as string | null) ?? '',
    createdAt: r.created_at as string,
    createdById: textOrNull(r.created_by),
    createdByName: textOrNull(r.created_by_name),
    undoneAt: textOrNull(r.undone_at),
    undoneByName: textOrNull(r.undone_by_name),
    wasteHours: num(r.waste_hours ?? 0),
    wasteReason: textOrNull(r.waste_reason),
  }
}

// ---------------------------------------------------------------------------
// 4.1.0 tables and views (contract-p23 §1, §2.10)
// ---------------------------------------------------------------------------

export const PLAN_COLUMNS =
  'id, package_id, item_id, step_id, start_date, end_date, planned_area_m2, updated_at, updated_by_name'

export function planFromRow(r: Record<string, unknown>): GtPlan {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    itemId: r.item_id as string,
    stepId: r.step_id as string,
    startDate: r.start_date as string,
    endDate: r.end_date as string,
    plannedAreaM2: numOrNull(r.planned_area_m2),
    updatedAt: r.updated_at as string,
    updatedByName: textOrNull(r.updated_by_name),
  }
}

export const PLAN_ZONE_COLUMNS = 'id, package_id, drawing_id, item_id, step_id, name, start_date, end_date, color'
export const PLAN_ZONE_MEMBER_COLUMNS = 'plan_zone_id, zone_id'

export const ROLE_COLUMNS = 'id, package_id, name, kind, seq, active, color'

export function roleFromRow(r: Record<string, unknown>): GtRole {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    name: r.name as string,
    kind: r.kind as GtRoleKind,
    seq: num(r.seq),
    active: Boolean(r.active),
    color: textOrNull(r.color) ?? roleDefaultColor(num(r.seq)),
  }
}

export const MANPOWER_DAY_COLUMNS =
  'package_id, work_date, shift, indirect_people, indirect_hours, direct_people, direct_hours, ot_hours, note, '
  + 'updated_at, updated_by_name'

export function manpowerDayFromRow(r: Record<string, unknown>): GtManpowerDay {
  return {
    packageId: r.package_id as string,
    workDate: r.work_date as string,
    shift: r.shift as GtShift,
    indirectPeople: num(r.indirect_people),
    indirectHours: num(r.indirect_hours),
    directPeople: num(r.direct_people),
    directHours: num(r.direct_hours),
    otHours: num(r.ot_hours),
    note: (r.note as string | null) ?? '',
    updatedAt: r.updated_at as string,
    updatedByName: textOrNull(r.updated_by_name),
  }
}

export const DIRECT_HOURS_COLUMNS = 'package_id, item_id, work_date, hours, ot_hours'

export function directHoursFromRow(r: Record<string, unknown>): GtDirectHours {
  return {
    packageId: r.package_id as string,
    itemId: r.item_id as string,
    workDate: r.work_date as string,
    hours: num(r.hours),
    otHours: num(r.ot_hours),
  }
}

export const MATERIAL_COLUMNS = 'id, package_id, code, name, unit, grp, thinner_id, plan_qty, active, seq'

/** The raw row: `planQty` reaches screens only through `materialPlans` (AC-9, CR3-8). */
export function materialFromRow(r: Record<string, unknown>): GtMaterial {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    code: textOrNull(r.code),
    name: r.name as string,
    unit: r.unit as string,
    grp: r.grp as GtMaterialGroup,
    thinnerId: textOrNull(r.thinner_id),
    planQty: numOrNull(r.plan_qty),
    active: Boolean(r.active),
    seq: num(r.seq),
  }
}

export const PAINT_SYSTEM_COLUMNS =
  'id, package_id, item_id, step_id, paint_id, thinner_id, ndft_um, vs_pct, lf_pct, coef_pct, thinner_norm_pct'

export function paintSystemFromRow(r: Record<string, unknown>): GtPaintSystem {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    itemId: r.item_id as string,
    stepId: r.step_id as string,
    paintId: r.paint_id as string,
    thinnerId: textOrNull(r.thinner_id),
    ndftUm: num(r.ndft_um),
    vsPct: num(r.vs_pct),
    lfPct: num(r.lf_pct),
    coefPct: num(r.coef_pct),
    thinnerNormPct: numOrNull(r.thinner_norm_pct),
  }
}

export const STOCK_COLUMNS = 'package_id, material_id, received, issued'

export function stockFromRow(r: Record<string, unknown>): GtStockRow {
  return { materialId: r.material_id as string, received: num(r.received), issued: num(r.issued) }
}

export const RECEIPT_COLUMNS = `id, package_id, work_date, material_id, qty, slip_no, note, ${STAMP_COLUMNS}, slip_id`

export function receiptFromRow(r: Record<string, unknown>): GtReceipt {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    workDate: r.work_date as string,
    materialId: r.material_id as string,
    qty: num(r.qty),
    slipNo: textOrNull(r.slip_no),
    note: (r.note as string | null) ?? '',
    ...stampsOf(r),
    slipId: textOrNull(r.slip_id),
  }
}

export const ISSUE_COLUMNS =
  `id, package_id, work_date, item_id, step_id, material_id, qty, note, ${STAMP_COLUMNS}, slip_id, slip_no`

export function issueFromRow(r: Record<string, unknown>): GtIssue {
  return {
    id: r.id as string,
    packageId: r.package_id as string,
    workDate: r.work_date as string,
    itemId: textOrNull(r.item_id),
    stepId: textOrNull(r.step_id),
    materialId: r.material_id as string,
    qty: num(r.qty),
    note: (r.note as string | null) ?? '',
    ...stampsOf(r),
    slipId: textOrNull(r.slip_id),
    slipNo: textOrNull(r.slip_no),
  }
}
