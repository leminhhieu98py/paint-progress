import type {
  GtDrawing, GtItem, GtItemMode, GtItemPct, GtPackage, GtPackageStatus, GtPctEvent, GtStamped, GtStep, GtZone,
  GtZoneEvent, GtZoneState,
} from '../../domain/goithau/types'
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
  + `status, edit_window_days, ${STAMP_COLUMNS}`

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

export const ZONE_COLUMNS = 'id, package_id, drawing_id, item_id, code, x, y, w, h, area_m2, area_manual'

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
  + 'from_seq, to_seq, area_m2, work_date, note, created_at, created_by, created_by_name, undone_at, undone_by_name'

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
  }
}

export const PCT_EVENT_COLUMNS =
  'id, package_id, item_id, step_id, batch_id, step_name, step_seq, from_pct, to_pct, area_m2, work_date, note, '
  + 'created_at, created_by, created_by_name, undone_at, undone_by_name'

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
  }
}
