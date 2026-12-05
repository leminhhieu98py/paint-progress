import { SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import type {
  Asset, Batch, Location, Movement, PendingPutAway, ProjectFigures, Request, StockRow, Warehouse,
} from '../../../domain/vattu/types'
import type { VtMasters } from '../vtMasters'

export { material, project } from '../../../domain/vattu/__fixtures__/context'

/** Builders for the Nhập kho and Tồn kho screen tests: ids name what they are. */

const STAMP = { createdAt: '2026-12-01T00:00:00Z', createdByName: 'Thủ Kho', updatedAt: '2026-12-01T00:00:00Z', updatedByName: null }

export function warehouse(name: string, extra: Partial<Warehouse> = {}): Warehouse {
  return { id: `w:${name}`, name, active: true, sort: 1, ...extra }
}

export function location(warehouseName: string, name: string, extra: Partial<Location> = {}): Location {
  return { id: `l:${name}`, warehouseId: `w:${warehouseName}`, name, active: true, sort: 1, ...extra }
}

export function masters(extra: Partial<VtMasters> = {}): VtMasters {
  return {
    settings: SETTINGS, materials: [], projects: [], warehouses: [], locations: [], usageLocations: [], people: [],
    ...extra,
  }
}

export function pending(deliveryId: string, materialId: string, qty: number, remaining: number, extra: Partial<PendingPutAway> = {}): PendingPutAway {
  return {
    deliveryId, lineId: `line:${deliveryId}`, requestId: 'r1', projectId: 'p:LDV', materialId, warehouseId: 'w:Kho A',
    deliveredOn: '2026-12-02', qty, putAway: qty - remaining, remaining, ...extra,
  }
}

export function request(id: string, number: string, projectId = 'p:LDV'): Request {
  return { ...STAMP, id, number, projectId, requestDate: '2026-11-20', approverName: null, note: null, sourceFile: null, historical: false }
}

export function batch(id: string, materialId: string, batchNo: string, expiryDate: string, mfgDate: string | null = null): Batch {
  return { id, materialId, batchNo, mfgDate, expiryDate }
}

export function stockRow(materialId: string, warehouseId: string, qty: number, extra: Partial<StockRow> = {}): StockRow {
  return { materialId, warehouseId, locationId: null, batchId: null, qty, firstInOn: '2026-12-01', ...extra }
}

export function movement(id: string, kind: Movement['kind'], materialId: string, qty: number, extra: Partial<Movement> = {}): Movement {
  return {
    ...STAMP, id, kind, materialId, warehouseId: 'w:Kho A', locationId: null, batchId: null, qty, occurredOn: '2026-12-03',
    projectId: null, deliveryId: null, issueLineId: null, pairId: null, reason: null, cancelled: false, ...extra,
  }
}

export function asset(id: string, materialId: string | null, status: Asset['status'], extra: Partial<Asset> = {}): Asset {
  return {
    ...STAMP, id, mgmtCode: id, materialId, name: `Tài sản ${id}`, fullName: null, model: null, maker: null, unit: 'Cái',
    team: null, dept: null, remark: null, status, warehouseId: status === 'in_stock' || status === 'repair' ? 'w:Kho A' : null,
    locationId: null, holder: null, projectId: null, deliveryId: null, returnDueOn: null, active: true, ...extra,
  }
}

export function figures(projectId: string, materialId: string, f: Partial<ProjectFigures> = {}): ProjectFigures {
  return {
    projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
    returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...f,
  }
}
