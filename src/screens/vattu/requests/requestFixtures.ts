import type {
  Delivery, LineProgress, Material, MaterialGroup, Request, RequestLine, Settings, VtProject, Warehouse,
} from '../../../domain/vattu/types'
import type { VtMasters } from '../vtMasters'

/** Builders for the Đề xuất mua and Nhận hàng screen tests: ids name what they are. */

const STAMP = { createdAt: '2026-12-01T00:00:00Z', createdByName: 'Linh', updatedAt: '2026-12-01T00:00:00Z', updatedByName: null }

export const SETTINGS: Settings = {
  defaultLeadDays: 14, batchWarnDays: 30, shortageWarnDays: 30, ycxkWarnDays: 30, digestEnabled: false,
  openingDate: '2026-01-01', historyNote: null,
}

export function material(code: string, unit: string, grp: MaterialGroup = 'VTTH', extra: Partial<Material> = {}): Material {
  return {
    ...STAMP, id: `m:${code}`, code, name: `Tên ${code}`, grp, unit, spec: null, imagePath: null, unitPrice: null,
    warnThreshold: null, batchTracked: false, active: true, inUse: false, openingQty: 0, ...extra,
  }
}

export function project(code: string, name = code, extra: Partial<VtProject> = {}): VtProject {
  return { id: `p:${code}`, code, name, manager: null, startDate: null, endDate: null, active: true, phase: null, ...extra }
}

export function warehouse(name: string, extra: Partial<Warehouse> = {}): Warehouse {
  return { id: `w:${name}`, name, active: true, sort: 1, ...extra }
}

export function request(id: string, number: string, projectId: string, requestDate: string, extra: Partial<Request> = {}): Request {
  return { ...STAMP, id, number, projectId, requestDate, approverName: null, note: null, sourceFile: null, historical: false, ...extra }
}

export function line(id: string, requestId: string, materialId: string, seq: number, qty: number, extra: Partial<RequestLine> = {}): RequestLine {
  return {
    ...STAMP, id, requestId, materialId, seq, qty, qtyOnHand: null, needBy: null, purchaseStatus: 'requested',
    closed: false, closedAt: null, cancelled: false, ycxkNo: null, note: null, historical: false, ...extra,
  }
}

export function progress(lineId: string, delivered: number, extra: Partial<LineProgress> = {}): LineProgress {
  return { lineId, delivered, lastDeliveredOn: null, deliveryCount: delivered > 0 ? 1 : 0, putAway: 0, places: null, ...extra }
}

export function delivery(id: string, lineId: string, deliveredOn: string, qty: number, extra: Partial<Delivery> = {}): Delivery {
  return {
    ...STAMP, id, lineId, deliveredOn, qty, warehouseId: null, note: null, historical: false, cancelled: false,
    replacedBy: null, ...extra,
  }
}

export function masters(extra: Partial<VtMasters> = {}): VtMasters {
  return {
    settings: SETTINGS, materials: [], projects: [], warehouses: [], locations: [], usageLocations: [], people: [],
    ...extra,
  }
}
