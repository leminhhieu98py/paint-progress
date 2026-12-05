/**
 * TEMPORARY mirror of contract §4.1 (`src/domain/vattu/types.ts`, owned by
 * T07 and built in parallel) and of the §4.2 key helpers of
 * `src/domain/vattu/text.ts` that the parsers need. Only the names the
 * parsers use are mirrored, spelt exactly as the contract has them. At merge
 * the controller deletes this file and points every import at `../types` and
 * `../text`.
 */

export type DayKey = string
export type MaterialGroup = 'VTTH' | 'CCDC' | 'MMTB' | 'BHLD' | 'VTTH_SON' | 'HAT_MAI'
export const MATERIAL_GROUPS: readonly MaterialGroup[] = ['VTTH', 'CCDC', 'MMTB', 'BHLD', 'VTTH_SON', 'HAT_MAI']
export const ASSET_GROUPS: readonly MaterialGroup[] = ['CCDC', 'MMTB']
export type ProjectPhase = 'upcoming' | 'ongoing' | 'done'
export type PurchaseStatus = 'requested' | 'buying' | 'shipping'
export type AssetStatus = 'in_stock' | 'issued' | 'repair' | 'disposed'
export interface Stamped { createdAt: string; createdByName: string | null; updatedAt: string; updatedByName: string | null }
export interface Settings { defaultLeadDays: number; batchWarnDays: number; shortageWarnDays: number; ycxkWarnDays: number; digestEnabled: boolean; openingDate: DayKey | null; historyNote: string | null }
export interface Warehouse { id: string; name: string; active: boolean; sort: number }
export interface Location { id: string; warehouseId: string; name: string; active: boolean; sort: number }
export interface Material extends Stamped { id: string; code: string; name: string; grp: MaterialGroup; unit: string; spec: string | null; imagePath: string | null; unitPrice: number | null; warnThreshold: number | null; batchTracked: boolean; active: boolean; inUse: boolean; openingQty: number }
export interface VtProject { id: string; code: string; name: string; manager: string | null; startDate: DayKey | null; endDate: DayKey | null; active: boolean; phase: ProjectPhase | null }
export interface Person { kind: 'employee' | 'account'; id: string; name: string; role: string | null }
export interface PersonRef { employeeId: string | null; profileId: string | null; name: string }
export interface BudgetLine extends Stamped { id: string; projectId: string; materialId: string; qty: number; note: string | null; removedAt: string | null }
export interface Request extends Stamped { id: string; number: string; projectId: string; requestDate: DayKey; approverName: string | null; note: string | null; sourceFile: string | null; historical: boolean }
export interface RequestLine extends Stamped { id: string; requestId: string; materialId: string; seq: number; qty: number; qtyOnHand: number | null; needBy: DayKey | null; purchaseStatus: PurchaseStatus; closed: boolean; closedAt: string | null; cancelled: boolean; ycxkNo: string | null; note: string | null; historical: boolean }
export interface LineProgress { lineId: string; delivered: number; lastDeliveredOn: DayKey | null; deliveryCount: number; putAway: number; places: string | null }
export interface Batch { id: string; materialId: string; batchNo: string; mfgDate: DayKey | null; expiryDate: DayKey }
export interface StockRow { materialId: string; warehouseId: string; locationId: string | null; batchId: string | null; qty: number; firstInOn: DayKey | null }
export interface Asset extends Stamped { id: string; mgmtCode: string; materialId: string | null; name: string; fullName: string | null; model: string | null; maker: string | null; unit: string | null; team: string | null; dept: string | null; remark: string | null; status: AssetStatus; warehouseId: string | null; locationId: string | null; holder: PersonRef | null; projectId: string | null; deliveryId: string | null; active: boolean }
export interface Issue extends Stamped { id: string; projectId: string; issuedOn: DayKey; requester: PersonRef | null; issuer: PersonRef | null; receiver: PersonRef | null; usageLocationId: string | null; usageLocationName: string | null; note: string | null; historical: boolean; cancelled: boolean; cancelReason: string | null; editedAt: string | null; editedByName: string | null }

/** §4.2 `codeKey`: NFC, trim, lowercase -- matches `lower(btrim(code))`. */
export function codeKey(s: string): string {
  return s.normalize('NFC').trim().toLowerCase()
}

/** §4.2 `unitKey`: the unit as the server compares it, `lower(btrim(unit))`. */
export function unitKey(s: string): string {
  return s.normalize('NFC').trim().toLowerCase()
}

/** §4.2 `requestNumberKey`: NFC, trim, collapse whitespace, lowercase -- matches `number_key`. */
export function requestNumberKey(s: string): string {
  return s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
}

/** §4.2 `requestPrefix`: the leading `NNNN-YYYY-YCDX` of a request number (B15), or null. */
export function requestPrefix(s: string): string | null {
  const m = /^\d+-\d{4}-YCDX/i.exec(s.normalize('NFC').trim())
  return m ? m[0].toUpperCase() : null
}
