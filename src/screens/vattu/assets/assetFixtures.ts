import type { Asset, AssetEvent, Location, Return } from '../../../domain/vattu/types'

/** Builders for the Tài sản & Hoàn trả tests: ids name what they are. */

const STAMP = { createdAt: '2026-12-01T00:00:00Z', createdByName: 'Linh', updatedAt: '2026-12-01T00:00:00Z', updatedByName: null }

/** An asset in stock at `w:Kho A` unless told otherwise; the id is `a:<code>`. */
export function asset(code: string, extra: Partial<Asset> = {}): Asset {
  return {
    ...STAMP, id: `a:${code}`, mgmtCode: code, materialId: null, name: `Tài sản ${code}`, fullName: null, model: null,
    maker: null, unit: 'Cái', team: null, dept: null, remark: null, status: 'in_stock', warehouseId: 'w:Kho A',
    locationId: null, holder: null, projectId: null, deliveryId: null, returnDueOn: null, active: true, ...extra,
  }
}

/** An issued asset held by `holder` (an employee `e:<holder>`) on `projectId`. */
export function issued(code: string, holder: string, projectId: string | null, extra: Partial<Asset> = {}): Asset {
  return asset(code, {
    status: 'issued', warehouseId: null, locationId: null, projectId,
    holder: { employeeId: `e:${holder}`, profileId: null, name: holder }, ...extra,
  })
}

export function event(id: string, assetId: string, kind: AssetEvent['kind'], eventOn: string, extra: Partial<AssetEvent> = {}): AssetEvent {
  return {
    id, assetId, kind, eventOn, projectId: null, personName: null, warehouseId: null, locationId: null,
    refIssueLineId: null, refReturnId: null, note: null, historical: false, createdAt: `${eventOn}T03:00:00Z`,
    createdByName: 'Linh', ...extra,
  }
}

export function ret(id: string, assetId: string, returnedOn: string, condition: Return['condition'], extra: Partial<Return> = {}): Return {
  return {
    ...STAMP, id, assetId, issueLineId: null, projectId: null, returnedOn, returner: null, receiver: null, condition,
    warehouseId: condition === 'disposed' ? null : 'w:Kho A', locationId: null, damageNote: null, repairSlipNo: null,
    repairFilePath: null, historical: false, cancelled: false, ...extra,
  }
}

/** A location `l:<name>` of `warehouseId`. */
export function location(name: string, warehouseId: string, extra: Partial<Location> = {}): Location {
  return { id: `l:${name}`, warehouseId, name, active: true, sort: 1, ...extra }
}
