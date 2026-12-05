/**
 * The Vật tư domain (spec 2026-12-05-vattu, contract §4.1): the camelCase
 * shapes the API maps PostgREST rows into (migration 0045 tables and views).
 * Day values are `YYYY-MM-DD` strings on both sides, never a Date.
 */

export type DayKey = string

export type MaterialGroup = 'VTTH' | 'CCDC' | 'MMTB' | 'BHLD' | 'VTTH_SON' | 'HAT_MAI'
export const MATERIAL_GROUPS: readonly MaterialGroup[] = ['VTTH', 'CCDC', 'MMTB', 'BHLD', 'VTTH_SON', 'HAT_MAI']
/** The groups tracked one asset per unit by Mã quản lý (CCDC/MMTB). */
export const ASSET_GROUPS: readonly MaterialGroup[] = ['CCDC', 'MMTB']

export type PurchaseStatus = 'requested' | 'buying' | 'shipping'
export type AssetStatus = 'in_stock' | 'issued' | 'repair' | 'disposed'
export type ReturnCondition = 'new' | 'used' | 'good' | 'damaged' | 'disposed'
export type ProjectPhase = 'upcoming' | 'ongoing' | 'done'
export type MovementKind = 'opening' | 'putaway' | 'other_in' | 'issue' | 'adjust' | 'transfer_out' | 'transfer_in'
export type ImportLogKind =
  | 'catalogue' | 'projects' | 'budget' | 'request_doc' | 'request_history' | 'issue_history' | 'asset_history'
  | 'opening_stock'
export type AssetEventKind =
  | 'register' | 'issue' | 'return' | 'repair_done' | 'dispose' | 'transfer' | 'edit' | 'issue_cancel'
  | 'return_cancel' | 'deactivate'

/** The stamp columns every editable vt_ table carries (names are snapshots, kept when the account goes). */
export interface Stamped {
  createdAt: string
  createdByName: string | null
  updatedAt: string
  updatedByName: string | null
}

export interface Settings {
  defaultLeadDays: number
  batchWarnDays: number
  shortageWarnDays: number
  ycxkWarnDays: number
  digestEnabled: boolean
  openingDate: DayKey | null
  historyNote: string | null
}

export interface Warehouse { id: string; name: string; active: boolean; sort: number }
export interface Location { id: string; warehouseId: string; name: string; active: boolean; sort: number }
export interface UsageLocation { id: string; name: string; active: boolean; sort: number }

export interface Material extends Stamped {
  id: string
  code: string
  name: string
  grp: MaterialGroup
  unit: string
  spec: string | null
  imagePath: string | null
  unitPrice: number | null
  warnThreshold: number | null
  batchTracked: boolean
  active: boolean
  inUse: boolean
  openingQty: number
}

export interface VtProject {
  id: string
  code: string
  name: string
  manager: string | null
  startDate: DayKey | null
  endDate: DayKey | null
  active: boolean
  phase: ProjectPhase | null
}

/** An option of the people pickers (`vt_people()`): an employee or an account. */
export interface Person { kind: 'employee' | 'account'; id: string; name: string; role: string | null }

/** A person stored on a row: at most one id, and the name as it was then. Null when all three are null. */
export interface PersonRef { employeeId: string | null; profileId: string | null; name: string }

export interface BudgetLine extends Stamped {
  id: string
  projectId: string
  materialId: string
  qty: number
  note: string | null
  removedAt: string | null
}

export interface BudgetHistoryEntry {
  id: string
  projectId: string
  materialId: string
  oldQty: number | null
  newQty: number | null
  source: 'import_plan' | 'import_update' | 'edit'
  importId: string | null
  createdAt: string
  createdByName: string | null
}

export interface Request extends Stamped {
  id: string
  number: string
  projectId: string
  requestDate: DayKey
  approverName: string | null
  note: string | null
  sourceFile: string | null
  historical: boolean
}

export interface RequestLine extends Stamped {
  id: string
  requestId: string
  materialId: string
  seq: number
  qty: number
  qtyOnHand: number | null
  needBy: DayKey | null
  purchaseStatus: PurchaseStatus
  closed: boolean
  closedAt: string | null
  cancelled: boolean
  ycxkNo: string | null
  note: string | null
  historical: boolean
}

export interface LineProgress {
  lineId: string
  delivered: number
  lastDeliveredOn: DayKey | null
  deliveryCount: number
  putAway: number
  places: string | null
}

export interface Delivery extends Stamped {
  id: string
  lineId: string
  deliveredOn: DayKey
  qty: number
  warehouseId: string | null
  note: string | null
  historical: boolean
  cancelled: boolean
  replacedBy: string | null
}

export interface PendingPutAway {
  deliveryId: string
  lineId: string
  requestId: string
  projectId: string
  materialId: string
  warehouseId: string
  deliveredOn: DayKey
  qty: number
  putAway: number
  remaining: number
}

export interface Batch { id: string; materialId: string; batchNo: string; mfgDate: DayKey | null; expiryDate: DayKey }

export interface StockRow {
  materialId: string
  warehouseId: string
  locationId: string | null
  batchId: string | null
  qty: number
  firstInOn: DayKey | null
}

export interface Movement extends Stamped {
  id: string
  kind: MovementKind
  materialId: string
  warehouseId: string
  locationId: string | null
  batchId: string | null
  qty: number
  occurredOn: DayKey
  projectId: string | null
  deliveryId: string | null
  issueLineId: string | null
  pairId: string | null
  reason: string | null
  cancelled: boolean
}

export interface Asset extends Stamped {
  id: string
  mgmtCode: string
  materialId: string | null
  name: string
  fullName: string | null
  model: string | null
  maker: string | null
  unit: string | null
  team: string | null
  dept: string | null
  remark: string | null
  status: AssetStatus
  warehouseId: string | null
  locationId: string | null
  holder: PersonRef | null
  projectId: string | null
  deliveryId: string | null
  /** "Hạn trả" of an issued asset from the DIM_MMTB import (R-MMTBDUE). */
  returnDueOn: DayKey | null
  active: boolean
}

export interface AssetEvent {
  id: string
  assetId: string
  kind: AssetEventKind
  eventOn: DayKey
  projectId: string | null
  personName: string | null
  warehouseId: string | null
  locationId: string | null
  refIssueLineId: string | null
  refReturnId: string | null
  note: string | null
  historical: boolean
  createdAt: string
  createdByName: string | null
}

export interface Issue extends Stamped {
  id: string
  projectId: string
  issuedOn: DayKey
  requester: PersonRef | null
  issuer: PersonRef | null
  receiver: PersonRef | null
  usageLocationId: string | null
  usageLocationName: string | null
  note: string | null
  historical: boolean
  cancelled: boolean
  cancelReason: string | null
  editedAt: string | null
  editedByName: string | null
}

export interface IssueLine extends Stamped {
  id: string
  issueId: string
  seq: number
  materialId: string | null
  qty: number
  warehouseId: string | null
  locationId: string | null
  batchId: string | null
  assetId: string | null
  stockBefore: number | null
  stockAfter: number | null
  expiredConfirmed: boolean
  outsideBudget: boolean
  historical: boolean
  cancelled: boolean
  replacedBy: string | null
}

export interface Return extends Stamped {
  id: string
  assetId: string
  issueLineId: string | null
  projectId: string | null
  returnedOn: DayKey
  returner: PersonRef | null
  receiver: PersonRef | null
  condition: ReturnCondition
  warehouseId: string | null
  locationId: string | null
  damageNote: string | null
  repairSlipNo: string | null
  repairFilePath: string | null
  historical: boolean
  cancelled: boolean
}

/** One row of `vt_project_material_between` (spec §4: B, R, D, U, I, T and its split). */
export interface ProjectFigures {
  projectId: string
  materialId: string
  budget: number | null
  requested: number
  delivered: number
  undelivered: number
  stored: number
  issued: number
  returned: number
  returnedGood: number
  returnedRepair: number
  returnedDisposed: number
}

export interface ImportLogEntry {
  id: string
  kind: ImportLogKind
  fileName: string
  rowCount: number
  summary: Record<string, unknown>
  createdAt: string
  createdByName: string | null
}

export interface AuditEntry {
  id: string
  tableName: string
  rowId: string
  op: 'INSERT' | 'UPDATE'
  oldRow: Record<string, unknown> | null
  newRow: Record<string, unknown> | null
  actorId: string | null
  actorName: string | null
  at: string
}

/** A stock row an issue line or a transfer takes from (B23). */
export interface StockPick { warehouseId: string; locationId: string | null; batchId: string | null }

export type { VtAlert as Alert, VtAlertKind as AlertKind, VtAlertSeverity as AlertSeverity } from './alerts'
