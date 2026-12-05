import type {
  Asset, AssetEvent, Batch, BudgetLine, Delivery, Issue, IssueLine, LineProgress, Location, Material, Movement,
  ProjectFigures, Request, RequestLine, Return, Settings, StockRow, UsageLocation, VtProject, Warehouse,
} from '../../../domain/vattu/types'
import type { TraceData, TraceMasters } from './traceModel'

/**
 * The seeded data set of the Truy xuất tests (AC-8), today 05/12/2026. Ids
 * name what they are. It mirrors the request's own example (§10: VT001 with
 * Budget DA001 500, DA002 300, DA003 200, total 1.000) and adds an asset
 * code (MM01, MMTB) so the Hoàn trả block has rows:
 *
 * VT001 (batch-tracked paint): two phiếu (300 for DA001, 200 for DA002),
 * three deliveries (one 5 days late, one short and late), put away on
 * batches LOT-A and LOT-B (LOT-B expiring), issued to DA001, DA002 and --
 * without any request -- to DA003; stock 180 under its threshold 250.
 * MM01 (MMTB): one phiếu of 4 for DA001, delivered and registered as
 * MM-0001..0004, all issued, three returned: Tốt, Hư hỏng, Thanh lý.
 * HIS01 (BHLĐ): history imported for DA001 (a closed historical phiếu, its
 * delivery and an issue without a stock row), then an issue an admin edited
 * (3 → 5); 13 issued over a budget of 10 trips ALR-5 and ALR-6. Its batch
 * shares the number LOT-A with VT001's.
 */

export const TODAY = '2026-12-05'

const STAMP = { createdAt: '2026-10-01T02:00:00Z', createdByName: 'Linh', updatedAt: '2026-10-01T02:00:00Z', updatedByName: null }

export const SETTINGS: Settings = {
  defaultLeadDays: 50, batchWarnDays: 30, shortageWarnDays: 30, ycxkWarnDays: 30, digestEnabled: false,
  openingDate: '2026-01-01', historyNote: null,
}

function material(code: string, name: string, extra: Partial<Material>): Material {
  return {
    ...STAMP, id: `m:${code}`, code, name, grp: 'VTTH', unit: 'Cái', spec: null, imagePath: null, unitPrice: null,
    warnThreshold: null, batchTracked: false, active: true, inUse: true, openingQty: 0, ...extra,
  }
}

function project(code: string, name: string, endDate: string | null): VtProject {
  return { id: `p:${code}`, code, name, manager: null, startDate: '2026-01-01', endDate, active: true, phase: 'ongoing' }
}

export const VT001 = material('VT001', 'Sơn lót epoxy', {
  grp: 'VTTH_SON', unit: 'Lít', spec: 'Thùng 20 L', imagePath: 'materials/m:VT001.jpg', unitPrice: 125000,
  warnThreshold: 250, batchTracked: true,
})
export const MM01 = material('MM01', 'Máy mài cầm tay', { grp: 'MMTB', warnThreshold: 2, unitPrice: 1500000 })
export const HIS01 = material('HIS01', 'Găng tay vải', { grp: 'BHLD', unit: 'Đôi', batchTracked: true })

export const DA001 = project('DA001', 'Dự án Một', '2027-06-30')
export const DA002 = project('DA002', 'Dự án Hai', '2026-12-20')
export const DA003 = project('DA003', 'Dự án Ba', null)

const KHO_A: Warehouse = { id: 'w:A', name: 'Kho A', active: true, sort: 1 }
const KHO_B: Warehouse = { id: 'w:B', name: 'Kho B', active: true, sort: 2 }
const KE_1: Location = { id: 'l:A1', warehouseId: 'w:A', name: 'Kệ 1', active: true, sort: 1 }
const KE_2: Location = { id: 'l:A2', warehouseId: 'w:A', name: 'Kệ 2', active: true, sort: 2 }
const BLOCK_B1: UsageLocation = { id: 'u:B1', name: 'Block B1', active: true, sort: 1 }

export const MASTERS: TraceMasters = {
  settings: SETTINGS,
  materials: [VT001, MM01, HIS01],
  projects: [DA001, DA002, DA003],
  warehouses: [KHO_A, KHO_B],
  locations: [KE_1, KE_2],
  usageLocations: [BLOCK_B1],
}

const budget = (projectId: string, materialId: string, qty: number, removedAt: string | null = null): BudgetLine => ({
  ...STAMP, id: `bl:${projectId}:${materialId}`, projectId, materialId, qty, note: null, removedAt,
})

const req = (id: string, number: string, projectId: string, requestDate: string, approverName: string): Request => ({
  ...STAMP, id, number, projectId, requestDate, approverName, note: null, sourceFile: null, historical: false,
})

const line = (id: string, requestId: string, materialId: string, qty: number, extra: Partial<RequestLine>): RequestLine => ({
  ...STAMP, id, requestId, materialId, seq: 1, qty, qtyOnHand: null, needBy: null, purchaseStatus: 'requested',
  closed: false, closedAt: null, cancelled: false, ycxkNo: null, note: null, historical: false, ...extra,
})

const delivery = (id: string, lineId: string, deliveredOn: string, qty: number, warehouseId: string | null, extra: Partial<Delivery> = {}): Delivery => ({
  ...STAMP, id, lineId, deliveredOn, qty, warehouseId, note: null, historical: false, cancelled: false, replacedBy: null,
  ...extra,
})

const progress = (lineId: string, delivered: number, putAway: number): LineProgress => ({
  lineId, delivered, lastDeliveredOn: null, deliveryCount: 1, putAway, places: null,
})

const batch = (id: string, batchNo: string, expiryDate: string, materialId = VT001.id): Batch => ({
  id, materialId, batchNo, mfgDate: '2026-09-01', expiryDate,
})

const movement = (id: string, kind: Movement['kind'], qty: number, occurredOn: string, at: Partial<Movement>): Movement => ({
  ...STAMP, id, kind, materialId: VT001.id, warehouseId: KHO_A.id, locationId: null, batchId: null, qty, occurredOn,
  projectId: null, deliveryId: null, issueLineId: null, pairId: null, reason: null, cancelled: false, ...at,
})

const person = (name: string) => ({ employeeId: `e:${name}`, profileId: null, name })

const issue = (id: string, projectId: string, issuedOn: string, requester: string, receiver: string, extra: Partial<Issue> = {}): Issue => ({
  ...STAMP, id, projectId, issuedOn, requester: person(requester), issuer: person('Thủ Kho'), receiver: person(receiver),
  usageLocationId: BLOCK_B1.id, usageLocationName: 'Block B1', note: null, historical: false, cancelled: false,
  cancelReason: null, editedAt: null, editedByName: null, ...extra,
})

const issueLine = (id: string, issueId: string, materialId: string, qty: number, at: Partial<IssueLine>): IssueLine => ({
  ...STAMP, id, issueId, seq: 1, materialId, qty, warehouseId: KHO_A.id, locationId: null, batchId: null, assetId: null,
  stockBefore: null, stockAfter: null, expiredConfirmed: false, outsideBudget: false, historical: false, cancelled: false,
  replacedBy: null, ...at,
})

const asset = (n: number, status: Asset['status'], at: Partial<Asset>): Asset => ({
  ...STAMP, id: `a:${n}`, mgmtCode: `MM-000${n}`, materialId: MM01.id, name: 'Máy mài', fullName: null, model: 'GWS 060',
  maker: 'Bosch', unit: 'Cái', team: null, dept: null, remark: null, status, warehouseId: null, locationId: null,
  holder: null, projectId: null, deliveryId: 'd:4', returnDueOn: null, active: true, ...at,
})

const ret = (id: string, assetId: string, returnedOn: string, condition: Return['condition'], at: Partial<Return>): Return => ({
  ...STAMP, id, assetId, issueLineId: null, projectId: DA001.id, returnedOn, returner: person('Phạm Nhận'),
  receiver: person('Thủ Kho'), condition, warehouseId: null, locationId: null, damageNote: null, repairSlipNo: null,
  repairFilePath: null, historical: false, cancelled: false, ...at,
})

const event = (id: string, assetId: string, kind: AssetEvent['kind'], eventOn: string, createdAt: string, at: Partial<AssetEvent> = {}): AssetEvent => ({
  id, assetId, kind, eventOn, projectId: null, personName: null, warehouseId: null, locationId: null,
  refIssueLineId: null, refReturnId: null, note: null, historical: false, createdAt, createdByName: 'Thủ Kho', ...at,
})

const figures = (projectId: string, materialId: string, f: Partial<ProjectFigures>): ProjectFigures => ({
  projectId, materialId, budget: null, requested: 0, delivered: 0, undelivered: 0, stored: 0, issued: 0, returned: 0,
  returnedGood: 0, returnedRepair: 0, returnedDisposed: 0, ...f,
})

const stock = (warehouseId: string, locationId: string | null, batchId: string | null, qty: number): StockRow => ({
  materialId: VT001.id, warehouseId, locationId, batchId, qty, firstInOn: '2026-10-18',
})

export const DATA: TraceData = {
  budgetLines: [
    budget(DA001.id, VT001.id, 500), budget(DA002.id, VT001.id, 300), budget(DA003.id, VT001.id, 200),
    budget(DA001.id, MM01.id, 4), budget(DA002.id, MM01.id, 2),
    // A removed line is no budget (B6).
    budget(DA003.id, MM01.id, 9, '2026-11-01T00:00:00Z'),
    budget(DA001.id, HIS01.id, 10),
  ],
  requests: [
    req('r:1', '0100-2026-YCDX-DA001', DA001.id, '2026-10-01', 'Trần Duyệt'),
    req('r:2', '0101-2026-YCDX-DA002', DA002.id, '2026-11-01', 'Lê Duyệt'),
    req('r:3', '0102-2026-YCDX-DA001', DA001.id, '2026-10-05', 'Trần Duyệt'),
    { ...req('r:h', '0050-2025-YCDX-DA001', DA001.id, '2025-06-01', 'Trần Duyệt'), historical: true },
  ],
  lines: [
    line('rl:1', 'r:1', VT001.id, 300, { needBy: '2026-10-20', ycxkNo: 'YCXK-01', purchaseStatus: 'shipping' }),
    line('rl:2', 'r:2', VT001.id, 200, { needBy: '2026-11-20', purchaseStatus: 'shipping' }),
    line('rl:3', 'r:3', MM01.id, 4, { needBy: '2026-10-15', ycxkNo: 'YCXK-02' }),
    // A cancelled line counts nowhere.
    line('rl:9', 'r:2', MM01.id, 7, { needBy: '2026-11-20', cancelled: true }),
    line('rl:h', 'r:h', HIS01.id, 12, { historical: true, closed: true }),
  ],
  progress: [progress('rl:1', 300, 300), progress('rl:2', 50, 50), progress('rl:3', 4, 4), progress('rl:h', 12, 0)],
  deliveries: [
    delivery('d:1', 'rl:1', '2026-10-18', 200, KHO_A.id),
    delivery('d:2', 'rl:1', '2026-10-25', 100, KHO_A.id),
    delivery('d:3', 'rl:2', '2026-11-25', 50, KHO_B.id),
    delivery('d:4', 'rl:3', '2026-10-14', 4, KHO_A.id),
    // A delivery replaced by an edit (B17) is history, not a delivery.
    delivery('d:0', 'rl:2', '2026-11-24', 60, KHO_B.id, { cancelled: true, replacedBy: 'd:3' }),
    // History: the FACT_Request "Vị trí lưu trữ" fills Kho nhận; never put away.
    delivery('d:h', 'rl:h', '2025-06-10', 12, KHO_A.id, { historical: true }),
  ],
  figures: [
    figures(DA001.id, VT001.id, { budget: 500, requested: 300, delivered: 300, stored: 300, issued: 120 }),
    figures(DA002.id, VT001.id, { budget: 300, requested: 200, delivered: 50, undelivered: 150, stored: 50, issued: 30 }),
    figures(DA003.id, VT001.id, { budget: 200, issued: 20 }),
    figures(DA001.id, MM01.id, {
      budget: 4, requested: 4, delivered: 4, stored: 4, issued: 4, returned: 3, returnedGood: 1, returnedRepair: 1,
      returnedDisposed: 1,
    }),
    figures(DA002.id, MM01.id, { budget: 2 }),
    figures(DA001.id, HIS01.id, { budget: 10, requested: 12, delivered: 12, issued: 13 }),
  ],
  batches: [batch('b:A', 'LOT-A', '2027-09-01'), batch('b:B', 'LOT-B', '2026-12-20'), batch('b:H', 'LOT-A', '2027-01-31', HIS01.id)],
  stock: [stock(KHO_A.id, KE_1.id, 'b:A', 80), stock(KHO_A.id, KE_2.id, 'b:B', 70), stock(KHO_B.id, null, 'b:A', 30)],
  movements: [
    movement('mv:1', 'putaway', 200, '2026-10-18', { locationId: KE_1.id, batchId: 'b:A', deliveryId: 'd:1', projectId: DA001.id }),
    movement('mv:2', 'putaway', 100, '2026-10-25', { locationId: KE_2.id, batchId: 'b:B', deliveryId: 'd:2', projectId: DA001.id }),
    movement('mv:3', 'putaway', 50, '2026-11-26', { warehouseId: KHO_B.id, batchId: 'b:A', deliveryId: 'd:3', projectId: DA002.id }),
    movement('mv:4', 'issue', -120, '2026-11-02', { locationId: KE_1.id, batchId: 'b:A', issueLineId: 'il:1', projectId: DA001.id }),
    movement('mv:5', 'issue', -30, '2026-11-10', { locationId: KE_2.id, batchId: 'b:B', issueLineId: 'il:2', projectId: DA002.id }),
    movement('mv:6', 'issue', -20, '2026-11-15', { warehouseId: KHO_B.id, batchId: 'b:A', issueLineId: 'il:3', projectId: DA003.id }),
    // A cancelled movement is not in the ledger.
    movement('mv:7', 'issue', -5, '2026-11-16', { warehouseId: KHO_B.id, batchId: 'b:A', issueLineId: 'il:9', cancelled: true }),
  ],
  issues: [
    issue('i:1', DA001.id, '2026-11-02', 'Nguyễn Đề Nghị', 'Phạm Nhận'),
    issue('i:2', DA002.id, '2026-11-10', 'Võ Đề Nghị', 'Đỗ Nhận', { usageLocationId: null, usageLocationName: 'Hầm 2' }),
    issue('i:3', DA003.id, '2026-11-15', 'Võ Đề Nghị', 'Đỗ Nhận'),
    issue('i:4', DA001.id, '2026-10-20', 'Nguyễn Đề Nghị', 'Phạm Nhận'),
    issue('i:9', DA003.id, '2026-11-16', 'Võ Đề Nghị', 'Đỗ Nhận', { cancelled: true, cancelReason: 'Nhập nhầm' }),
    issue('i:h', DA001.id, '2025-06-15', 'Nguyễn Đề Nghị', 'Phạm Nhận', { historical: true, issuer: null, usageLocationId: null, usageLocationName: null }),
    // An admin's edit: the header stays live, the old line is cancelled and replaced.
    issue('i:e', DA001.id, '2026-11-20', 'Nguyễn Đề Nghị', 'Phạm Nhận', { editedAt: '2026-11-21T02:00:00Z', editedByName: 'Linh' }),
  ],
  issueLines: [
    issueLine('il:1', 'i:1', VT001.id, 120, { locationId: KE_1.id, batchId: 'b:A' }),
    issueLine('il:2', 'i:2', VT001.id, 30, { locationId: KE_2.id, batchId: 'b:B' }),
    issueLine('il:3', 'i:3', VT001.id, 20, { warehouseId: KHO_B.id, batchId: 'b:A' }),
    issueLine('il:4', 'i:4', MM01.id, 1, { assetId: 'a:1', locationId: KE_1.id }),
    issueLine('il:5', 'i:4', MM01.id, 1, { assetId: 'a:2', locationId: KE_1.id, seq: 2 }),
    issueLine('il:6', 'i:4', MM01.id, 1, { assetId: 'a:3', locationId: KE_1.id, seq: 3 }),
    issueLine('il:7', 'i:4', MM01.id, 1, { assetId: 'a:4', locationId: KE_1.id, seq: 4 }),
    issueLine('il:9', 'i:9', VT001.id, 5, { warehouseId: KHO_B.id, batchId: 'b:A' }),
    issueLine('il:h', 'i:h', HIS01.id, 8, { warehouseId: null, historical: true }),
    issueLine('il:e0', 'i:e', HIS01.id, 3, { batchId: 'b:H', cancelled: true, replacedBy: 'il:e1' }),
    issueLine('il:e1', 'i:e', HIS01.id, 5, { batchId: 'b:H' }),
  ],
  assets: [
    asset(1, 'issued', { holder: person('Phạm Nhận'), projectId: DA001.id }),
    asset(2, 'in_stock', { warehouseId: KHO_A.id, locationId: KE_2.id }),
    asset(3, 'repair', { warehouseId: KHO_B.id }),
    asset(4, 'disposed', {}),
  ],
  returns: [
    ret('rt:1', 'a:2', '2026-11-20', 'good', { warehouseId: KHO_A.id, locationId: KE_2.id }),
    ret('rt:2', 'a:3', '2026-11-21', 'damaged', { warehouseId: KHO_B.id, damageNote: 'Gãy chổi than', repairSlipNo: 'SC-01' }),
    ret('rt:3', 'a:4', '2026-11-22', 'disposed', {}),
    ret('rt:9', 'a:1', '2026-11-19', 'good', { warehouseId: KHO_A.id, cancelled: true }),
  ],
  assetEvents: [
    event('ev:1', 'a:2', 'register', '2026-10-14', '2026-10-14T03:00:00Z', { warehouseId: KHO_A.id, locationId: KE_1.id }),
    event('ev:2', 'a:2', 'issue', '2026-10-19', '2026-10-19T03:00:00Z', { projectId: DA001.id, personName: 'Phạm Nhận', refIssueLineId: 'il:0' }),
    // An admin's edit of the issue: the old line cancelled and a new one issued, in one transaction.
    event('ev:3', 'a:2', 'issue_cancel', '2026-10-19', '2026-10-20T03:00:00Z', { projectId: DA001.id, refIssueLineId: 'il:0' }),
    event('ev:4', 'a:2', 'issue', '2026-10-20', '2026-10-20T03:00:00Z', { projectId: DA001.id, personName: 'Phạm Nhận', refIssueLineId: 'il:5' }),
    event('ev:5', 'a:2', 'return', '2026-11-20', '2026-11-20T03:00:00Z', {
      projectId: DA001.id, personName: 'Phạm Nhận', warehouseId: KHO_A.id, locationId: KE_2.id, refReturnId: 'rt:1',
    }),
    event('ev:6', 'a:1', 'register', '2026-10-14', '2026-10-14T03:00:00Z', { warehouseId: KHO_A.id, locationId: KE_1.id }),
    event('ev:7', 'a:3', 'register', '2026-10-14', '2026-10-14T03:00:00Z', { warehouseId: KHO_A.id, locationId: KE_1.id }),
    event('ev:8', 'a:4', 'register', '2026-10-14', '2026-10-14T03:00:00Z', { warehouseId: KHO_A.id, locationId: KE_1.id }),
  ],
}
