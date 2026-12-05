import type {
  Asset, Batch, BudgetLine, Issue, IssueLine, Location, Person, PersonRef, ProjectFigures, StockRow,
} from '../../../domain/vattu/types'

export { masters, material, project, warehouse, SETTINGS } from '../requests/requestFixtures'

/** Builders for the Cấp phát tests: ids name what they are. */

const STAMP = { createdAt: '2026-12-01T00:00:00Z', createdByName: 'Linh', updatedAt: '2026-12-01T00:00:00Z', updatedByName: null }

export function location(warehouseId: string, name: string): Location {
  return { id: `l:${name}`, warehouseId, name, active: true, sort: 1 }
}

export function batch(id: string, materialId: string, batchNo: string, expiryDate: string): Batch {
  return { id, materialId, batchNo, mfgDate: null, expiryDate }
}

export function stockRow(
  materialId: string, warehouseId: string, qty: number, extra: Partial<StockRow> = {},
): StockRow {
  return { materialId, warehouseId, locationId: null, batchId: null, qty, firstInOn: '2026-11-01', ...extra }
}

export function asset(mgmtCode: string, materialId: string | null, extra: Partial<Asset> = {}): Asset {
  return {
    ...STAMP, id: `a:${mgmtCode}`, mgmtCode, materialId, name: `Tài sản ${mgmtCode}`, fullName: null, model: null,
    maker: null, unit: 'Cái', team: null, dept: null, remark: null, status: 'in_stock', warehouseId: null,
    locationId: null, holder: null, projectId: null, deliveryId: null, active: true, returnDueOn: null, ...extra,
  }
}

export function person(kind: 'employee' | 'account', id: string, name: string): Person {
  return { kind, id, name, role: kind === 'account' ? 'storekeeper' : null }
}

export function ref(p: Person): PersonRef {
  return { employeeId: p.kind === 'employee' ? p.id : null, profileId: p.kind === 'account' ? p.id : null, name: p.name }
}

export function figures(projectId: string, materialId: string, extra: Partial<ProjectFigures> = {}): ProjectFigures {
  return {
    projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
    returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...extra,
  }
}

export function budgetLine(projectId: string, materialId: string, qty: number, extra: Partial<BudgetLine> = {}): BudgetLine {
  return { ...STAMP, id: `bl:${projectId}:${materialId}`, projectId, materialId, qty, note: null, removedAt: null, ...extra }
}

export function issue(id: string, projectId: string, issuedOn: string, extra: Partial<Issue> = {}): Issue {
  return {
    ...STAMP, id, projectId, issuedOn, requester: null, issuer: null, receiver: null, usageLocationId: null,
    usageLocationName: null, note: null, historical: false, cancelled: false, cancelReason: null, editedAt: null,
    editedByName: null, ...extra,
  }
}

export function issueLine(
  id: string, issueId: string, seq: number, materialId: string | null, qty: number, extra: Partial<IssueLine> = {},
): IssueLine {
  return {
    ...STAMP, id, issueId, seq, materialId, qty, warehouseId: null, locationId: null, batchId: null, assetId: null,
    stockBefore: null, stockAfter: null, expiredConfirmed: false, outsideBudget: false, historical: false,
    cancelled: false, replacedBy: null, ...extra,
  }
}
