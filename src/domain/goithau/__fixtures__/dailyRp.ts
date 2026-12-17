import { roleDefaultColor } from '../colors'
import type {
  DayKey, GtDirectHours, GtDrawing, GtIssue, GtItem, GtItemPct, GtManpowerDay, GtManpowerRow, GtMaterial,
  GtMaterialGroup, GtOvertimeRow, GtPackage, GtPackageData, GtPaintSystem, GtPctEvent, GtPlan, GtPlanZone, GtReceipt,
  GtRole, GtRoleKind, GtShift, GtStep, GtStockRow, GtZone, GtZoneEvent, GtZoneState,
} from '../types'

/**
 * The DailyRP package of AC-3: 1 DailyRP (group) = 1.1 Structure & Truss Row
 * (0.55, group) + 1.2 Floor CD (0.45, percent, 4 500 m²); 1.1 = 1.1.1
 * Structure (0.9, zones) + 1.1.2 Truss Row (0.1, zones). Step weights
 * 25/15/35/15/10, 40/15/20/15/10, 40/15/25/15/5.
 *
 * The zones, states and events are chosen so every figure can be worked by
 * hand (see the expectations in the domain tests):
 *   Structure  S1 100 m² Final · S2 200 m² Lớp 3 · S3 100 m² Lớp 1 · S4 100 m² none
 *              → A = 400/300/300/100/100 of 500; progress 275/500 = 0,55
 *   Truss Row  T1 50 m² Lớp 2 · T2 50 m² none (its only event undone)
 *              → A = 50/50/0/0/0 of 100; progress 27,5/100 = 0,275
 *   Floor CD   80/60/40/20/0 % of 4 500 m² → progress 0,54; m² quy đổi 2 430
 *   1.1 = 0,9·0,55 + 0,1·0,275 = 0,5225; package = 0,55·0,5225 + 0,45·0,54 = 0,530375
 *   m² quy đổi = 275 + 27,5 + 2 430 = 2 732,5
 */

export const RP_PACKAGE_ID = 'pk-rp'
const P = RP_PACKAGE_ID
const AT = '2026-12-01T01:00:00Z'

export const RP_PACKAGE: GtPackage = {
  id: P,
  code: 'BB1_CPPTS',
  name: 'DailyRP',
  projectId: 'pr-bb1',
  projectCode: 'BB1',
  projectName: 'Dự án BB1',
  contractorId: 'ct-tpp',
  contractorName: 'TPP',
  startDate: '2026-12-01',
  endDate: '2027-01-31',
  status: 'active',
  editWindowDays: 3,
  createdAt: AT,
  createdByName: 'Admin',
  updatedAt: AT,
  updatedByName: 'Admin',
  hoursPerShift: 8,
  warnPct: 5,
  thinnerNormPct: 10,
  kpiPlanColor: null,
  kpiActualColor: null,
}

const item = (over: Partial<GtItem> & Pick<GtItem, 'id' | 'name' | 'weight' | 'level' | 'seq'>): GtItem => ({
  packageId: P,
  parentId: null,
  mode: null,
  drawingId: null,
  areaM2: null,
  ...over,
})

export const RP_ITEMS: GtItem[] = [
  // Listed out of order on purpose: the tree sorts by (seq, id).
  item({ id: 'it-floor', parentId: 'it-root', seq: 2, level: 2, name: 'Floor CD', weight: 0.45, mode: 'percent', areaM2: 4500 }),
  item({ id: 'it-root', seq: 1, level: 1, name: 'DailyRP', weight: 1 }),
  item({ id: 'it-truss', parentId: 'it-11', seq: 2, level: 3, name: 'Truss Row', weight: 0.1, mode: 'zones', drawingId: 'dr-1' }),
  item({ id: 'it-11', parentId: 'it-root', seq: 1, level: 2, name: 'Structure & Truss Row', weight: 0.55 }),
  item({ id: 'it-struct', parentId: 'it-11', seq: 1, level: 3, name: 'Structure', weight: 0.9, mode: 'zones', drawingId: 'dr-1' }),
]

const COLORS = ['#fadb14', '#bfbfbf', '#52c41a', '#1677ff', '#722ed1']
const NAMES = ['Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Final']

function stepsOf(itemId: string, prefix: string, weights: number[]): GtStep[] {
  return weights.map((weight, i) => ({
    id: `${prefix}${i + 1}`, packageId: P, itemId, seq: i + 1, name: NAMES[i], weight, color: COLORS[i],
  }))
}

export const RP_STEPS: GtStep[] = [
  ...stepsOf('it-struct', 'st-s', [0.25, 0.15, 0.35, 0.15, 0.1]),
  ...stepsOf('it-truss', 'st-t', [0.4, 0.15, 0.2, 0.15, 0.1]),
  ...stepsOf('it-floor', 'st-f', [0.4, 0.15, 0.25, 0.15, 0.05]),
]

export const RP_DRAWINGS: GtDrawing[] = [{
  id: 'dr-1', packageId: P, seq: 1, name: 'Mặt bằng tầng 1', imagePath: `${P}/dr-1.png`, imageW: 2000, imageH: 1000,
  sourceDeckId: null, drawingName: 'BB1-A01.pdf', drawingPage: 1,
}]

const zone = (id: string, code: string, itemId: string | null, areaM2: number, x: number, y: number): GtZone => ({
  id, packageId: P, drawingId: 'dr-1', itemId, code, x, y, w: 0.1, h: 0.1, areaM2, areaManual: false,
})

export const RP_ZONES: GtZone[] = [
  zone('z-s1', 'S1', 'it-struct', 100, 0.0, 0.0),
  zone('z-s2', 'S2', 'it-struct', 200, 0.1, 0.0),
  zone('z-s3', 'S3', 'it-struct', 100, 0.2, 0.0),
  zone('z-s4', 'S4', 'it-struct', 100, 0.3, 0.0),
  zone('z-t1', 'T1', 'it-truss', 50, 0.0, 0.2),
  zone('z-t2', 'T2', 'it-truss', 50, 0.1, 0.2),
  zone('z-f1', 'F1', 'it-floor', 4500, 0.0, 0.4),
  zone('z-u1', 'U1', null, 30, 0.5, 0.5),
]

const state = (zoneId: string, stepId: string | null, workDate: string | null, note = ''): GtZoneState => ({
  zoneId, packageId: P, stepId, workDate, note, updatedAt: AT, updatedByName: 'Thợ TPP',
})

/** S4 has never been touched (no row); T2's row is back to null after its undo. */
export const RP_STATES: GtZoneState[] = [
  state('z-s1', 'st-s5', '2026-12-09'),
  state('z-s2', 'st-s3', '2026-12-11', 'Xong lớp 3'),
  state('z-s3', 'st-s1', '2026-12-10'),
  state('z-t1', 'st-t2', '2026-12-11'),
  state('z-t2', null, null),
]

const pct = (stepId: string, value: number): GtItemPct => ({
  itemId: 'it-floor', stepId, packageId: P, pct: value, workDate: '2026-12-11', updatedAt: AT, updatedByName: 'Thợ TPP',
})

/** Lớp 5 (Final) was never entered: no row, read as 0. */
export const RP_PCTS: GtItemPct[] = [pct('st-f1', 80), pct('st-f2', 60), pct('st-f3', 40), pct('st-f4', 20)]

const stepName = (id: string | null) => (id === null ? null : NAMES[Number(id.slice(-1)) - 1])
const stepSeq = (id: string | null) => (id === null ? 0 : Number(id.slice(-1)))

function zev(
  id: number, zoneId: string, zoneCode: string, itemId: string, from: string | null, to: string | null,
  areaM2: number, workDate: string, undone = false,
): GtZoneEvent {
  return {
    id, packageId: P, zoneId, zoneCode, itemId, batchId: `b-z${id}`,
    fromStepId: from, toStepId: to, fromStepName: stepName(from), toStepName: stepName(to),
    fromSeq: stepSeq(from), toSeq: stepSeq(to), areaM2, workDate, note: id === 5 ? 'Xong lớp 3' : '',
    createdAt: `${workDate}T03:00:00Z`, createdById: 'u-tpp', createdByName: 'Thợ TPP',
    undoneAt: undone ? `${workDate}T04:00:00Z` : null, undoneByName: undone ? 'Thợ TPP' : null,
    wasteHours: 0, wasteReason: null,
  }
}

export const RP_ZONE_EVENTS: GtZoneEvent[] = [
  zev(1, 'z-s1', 'S1', 'it-struct', null, 'st-s5', 100, '2026-12-09'),
  zev(2, 'z-s2', 'S2', 'it-struct', null, 'st-s1', 200, '2026-12-10'),
  zev(3, 'z-s3', 'S3', 'it-struct', null, 'st-s2', 100, '2026-12-10'),
  zev(4, 'z-s3', 'S3', 'it-struct', 'st-s2', 'st-s1', 100, '2026-12-10'),
  zev(5, 'z-s2', 'S2', 'it-struct', 'st-s1', 'st-s3', 200, '2026-12-11'),
  zev(6, 'z-t1', 'T1', 'it-truss', null, 'st-t2', 50, '2026-12-11'),
  zev(7, 'z-t2', 'T2', 'it-truss', null, 'st-t1', 50, '2026-12-11', true),
]

function pev(id: number, batch: string, stepId: string, from: number, to: number, workDate: string): GtPctEvent {
  return {
    id, packageId: P, itemId: 'it-floor', stepId, batchId: batch, stepName: stepName(stepId) as string,
    stepSeq: stepSeq(stepId), fromPct: from, toPct: to, areaM2: 4500, workDate, note: '',
    createdAt: `${workDate}T05:00:00Z`, createdById: 'u-tpp', createdByName: 'Thợ TPP', undoneAt: null, undoneByName: null,
    wasteHours: 0, wasteReason: null,
  }
}

export const RP_PCT_EVENTS: GtPctEvent[] = [
  pev(1, 'b-p1', 'st-f1', 0, 50, '2026-12-09'),
  pev(2, 'b-p1', 'st-f2', 0, 30, '2026-12-09'),
  pev(3, 'b-p1', 'st-f3', 0, 10, '2026-12-09'),
  pev(4, 'b-p2', 'st-f1', 50, 80, '2026-12-11'),
  pev(5, 'b-p2', 'st-f2', 30, 60, '2026-12-11'),
  pev(6, 'b-p2', 'st-f3', 10, 40, '2026-12-11'),
  pev(7, 'b-p2', 'st-f4', 0, 20, '2026-12-11'),
]

export const DAILY_RP: GtPackageData = {
  pkg: RP_PACKAGE,
  items: RP_ITEMS,
  steps: RP_STEPS,
  drawings: RP_DRAWINGS,
  zones: RP_ZONES,
  states: RP_STATES,
  pcts: RP_PCTS,
  zoneEvents: RP_ZONE_EVENTS,
  pctEvents: RP_PCT_EVENTS,
}

// ---------------------------------------------------------------------------
// Phases 2 + 3 (contract-p23 §3.3). Worked figures: the domain tests.
// ---------------------------------------------------------------------------

export const RP_TODAY = '2026-12-15'

const plan = (id: string, itemId: string, stepId: string, startDate: DayKey, endDate: DayKey, plannedAreaM2: number | null): GtPlan => ({
  id, packageId: P, itemId, stepId, startDate, endDate, plannedAreaM2, updatedAt: AT, updatedByName: 'Admin',
})

export const RP_PLANS: GtPlan[] = [
  plan('pl-s1', 'it-struct', 'st-s1', '2026-12-09', '2026-12-13', 500),
  plan('pl-t1', 'it-truss', 'st-t1', '2026-12-11', '2026-12-20', null),
  plan('pl-f1', 'it-floor', 'st-f1', '2026-12-09', '2026-12-18', 4500),
]

/** S2 is already at Lớp 3, S3 at Lớp 1, S4 not started. */
export const RP_PLAN_ZONES: GtPlanZone[] = [{
  id: 'pz-a', packageId: P, drawingId: 'dr-1', itemId: 'it-struct', stepId: 'st-s3', name: 'Khu A',
  startDate: '2026-12-12', endDate: '2026-12-16', color: null, zoneIds: ['z-s2', 'z-s3', 'z-s4'],
}]

const role = (id: string, name: string, kind: GtRoleKind, seq: number): GtRole => ({
  id, packageId: P, name, kind, seq, active: true, color: roleDefaultColor(seq),
})

export const RP_ROLES: GtRole[] = [
  role('ro-fm', 'Foreman', 'indirect', 1),
  role('ro-qc', 'Line QC', 'indirect', 2),
  role('ro-sv', 'Supervisor', 'indirect', 3),
  role('ro-bl', 'Blaster', 'direct', 4),
  role('ro-pt', 'Painter', 'direct', 5),
  role('ro-hp', 'Helper', 'direct', 6),
]

type Dated<T> = T & { workDate: DayKey; shift: GtShift }

const mp = (workDate: DayKey, shift: GtShift, roleId: string, itemId: string | null, headcount: number): Dated<GtManpowerRow> => ({
  workDate, shift, roleId, itemId, headcount,
})
const indirect = (workDate: DayKey): Dated<GtManpowerRow>[] =>
  ['ro-fm', 'ro-qc', 'ro-sv'].map((r) => mp(workDate, 'day', r, null, 1))

export const RP_MANPOWER: Dated<GtManpowerRow>[] = [
  ...indirect('2026-12-08'),
  mp('2026-12-08', 'day', 'ro-bl', 'it-struct', 10),
  ...indirect('2026-12-09'),
  mp('2026-12-09', 'day', 'ro-pt', 'it-struct', 10),
  mp('2026-12-09', 'day', 'ro-hp', 'it-struct', 5),
  mp('2026-12-09', 'night', 'ro-pt', 'it-struct', 5),
  ...indirect('2026-12-10'),
  mp('2026-12-10', 'day', 'ro-pt', 'it-struct', 10),
  mp('2026-12-10', 'day', 'ro-hp', 'it-struct', 5),
  ...indirect('2026-12-11'),
  mp('2026-12-11', 'day', 'ro-pt', 'it-struct', 10),
  mp('2026-12-11', 'day', 'ro-hp', 'it-struct', 5),
  mp('2026-12-11', 'day', 'ro-pt', 'it-truss', 2),
  mp('2026-12-11', 'night', 'ro-pt', 'it-struct', 5),
]

export const RP_OVERTIME: Dated<GtOvertimeRow>[] = [
  { workDate: '2026-12-10', shift: 'day', itemId: 'it-struct', hours: 30 },
  { workDate: '2026-12-11', shift: 'day', itemId: 'it-truss', hours: 4 },
]

const day = (
  workDate: DayKey, shift: GtShift, indirectPeople: number, directPeople: number, otHours: number, note = '',
): GtManpowerDay => ({
  packageId: P, workDate, shift, indirectPeople, indirectHours: indirectPeople * 8, directPeople,
  directHours: directPeople * 8, otHours, note, updatedAt: `${workDate}T10:00:00Z`, updatedByName: 'Thợ TPP',
})

/** What gt_manpower_days returns for the rows above. */
export const RP_MANPOWER_DAYS: GtManpowerDay[] = [
  day('2026-12-08', 'day', 3, 10, 0),
  day('2026-12-09', 'day', 3, 15, 0),
  day('2026-12-09', 'night', 0, 5, 0),
  day('2026-12-10', 'day', 3, 15, 30, 'Tăng ca phun lớp 1'),
  day('2026-12-11', 'day', 3, 17, 4),
  day('2026-12-11', 'night', 0, 5, 0),
]

const dh = (itemId: string, workDate: DayKey, hours: number, otHours: number): GtDirectHours => ({
  packageId: P, itemId, workDate, hours, otHours,
})

/** What gt_direct_hours_daily returns: Floor CD has progress and no manpower (GT-CALC-15). */
export const RP_DIRECT_HOURS: GtDirectHours[] = [
  dh('it-struct', '2026-12-08', 80, 0),
  dh('it-struct', '2026-12-09', 160, 0),
  dh('it-struct', '2026-12-10', 120, 30),
  dh('it-struct', '2026-12-11', 160, 0),
  dh('it-truss', '2026-12-11', 16, 4),
]

const mat = (
  n: number, name: string, grp: GtMaterialGroup, unit: string, code: string | null, planQty: number | null,
  thinnerId: string | null = null,
): GtMaterial => ({
  id: `m-${String(n).padStart(2, '0')}`, packageId: P, code, name, unit, grp, thinnerId, planQty, active: true, seq: n,
})

/** QL_Son's materials; default thinners m-14 GTA220, m-15 GTA007, m-16 GTA713. */
export const RP_MATERIALS: GtMaterial[] = [
  mat(1, 'Interzinc 52E, Grey', 'paint', 'Lít', null, null, 'm-14'),
  mat(2, 'Intergard 475HS, Sliver Grey', 'paint', 'Lít', null, null, 'm-15'),
  mat(3, 'Intergard 475HS, Surf Grey', 'paint', 'Lít', null, null, 'm-15'),
  mat(4, 'Interthane 990, Signal Yellow Ral 1003', 'paint', 'Lít', null, null, 'm-16'),
  mat(5, 'Intergard 251, Grey', 'paint', 'Lít', null, null, 'm-14'),
  mat(6, 'Interzone 954, Black', 'paint', 'Lít', null, null, 'm-15'),
  mat(7, 'Interzone 954, Silver Grey', 'paint', 'Lít', null, null, 'm-15'),
  mat(8, 'Interthane 990, Oxide Red Ral 3009', 'paint', 'Lít', null, null, 'm-16'),
  mat(9, 'Interbond 2340UPC, Pink', 'paint', 'Lít', '003.009.002.625', 60, 'm-14'),
  mat(10, 'Interbond 2340UPC, White Ral 9003', 'paint', 'Lít', '003.009.002.693', 60, 'm-14'),
  mat(11, 'Interthane 990, White Ral 9003', 'paint', 'Lít', '003.009.002.734', 60, 'm-16'),
  mat(12, 'Interthane 990 – Signal Green RAL 6032', 'paint', 'Lít', '003.009.002.104', 40, 'm-16'),
  mat(13, 'Acetone', 'solvent', 'Lít', '003.009.001.006', 3000),
  mat(14, 'GTA220', 'thinner', 'Lít', null, null),
  mat(15, 'GTA007', 'thinner', 'Lít', null, null),
  mat(16, 'GTA713', 'thinner', 'Lít', null, null),
  mat(17, 'Garnet 20/40', 'other', 'Tấn', '003.009.006.016', 120),
  mat(18, 'Antiskid Aluminium', 'other', 'Kg', '003.009.010.021', 4000),
]

const ps = (
  itemId: string, stepId: string, paintId: string, ndftUm: number, vsPct: number, lfPct: number, coefPct = 100,
): GtPaintSystem => ({
  id: `ps-${stepId.slice(3)}`, packageId: P, itemId, stepId, paintId, thinnerId: null, ndftUm, vsPct, lfPct, coefPct,
  thinnerNormPct: null,
})

export const RP_PAINT_SYSTEMS: GtPaintSystem[] = [
  ps('it-struct', 'st-s1', 'm-01', 85, 65, 50, 25),
  ps('it-struct', 'st-s2', 'm-02', 120, 80, 45, 25),
  ps('it-struct', 'st-s3', 'm-03', 120, 80, 45),
  ps('it-struct', 'st-s4', 'm-04', 60, 57, 55),
  ps('it-truss', 'st-t1', 'm-01', 85, 65, 50),
  ps('it-truss', 'st-t2', 'm-02', 120, 80, 45),
  ps('it-truss', 'st-t3', 'm-03', 120, 80, 45),
  ps('it-truss', 'st-t4', 'm-04', 60, 57, 55),
  ps('it-floor', 'st-f1', 'm-05', 75, 63, 50),
  ps('it-floor', 'st-f2', 'm-06', 250, 85, 45),
  ps('it-floor', 'st-f3', 'm-07', 250, 85, 45),
  ps('it-floor', 'st-f4', 'm-08', 50, 57, 55),
]

const entryStamps = (workDate: DayKey) => ({
  createdAt: `${workDate}T06:00:00Z`, createdByName: 'Thợ TPP', updatedAt: `${workDate}T06:00:00Z`, updatedByName: 'Thợ TPP',
})

const receipt = (id: string, workDate: DayKey, materialId: string, qty: number, slipNo: string): GtReceipt => ({
  id, packageId: P, workDate, materialId, qty, slipNo, note: '', ...entryStamps(workDate), slipId: null,
})

export const RP_RECEIPTS: GtReceipt[] = [
  receipt('r-1', '2026-12-08', 'm-01', 60, 'PN-001'),
  receipt('r-2', '2026-12-08', 'm-05', 120, 'PN-001'),
  receipt('r-3', '2026-12-08', 'm-14', 20, 'PN-002'),
  receipt('r-4', '2026-12-08', 'm-13', 200, 'PN-002'),
]

const issue = (
  id: string, workDate: DayKey, itemId: string | null, stepId: string | null, materialId: string, qty: number,
): GtIssue => ({
  id, packageId: P, workDate, itemId, stepId, materialId, qty, note: '', ...entryStamps(workDate), slipId: null, slipNo: null,
})

export const RP_ISSUES: GtIssue[] = [
  issue('i-1', '2026-12-09', 'it-struct', 'st-s1', 'm-01', 28),
  issue('i-2', '2026-12-09', 'it-floor', 'st-f1', 'm-05', 100),
  issue('i-3', '2026-12-09', 'it-floor', null, 'm-14', 13),
  issue('i-4', '2026-12-10', null, null, 'm-13', 50),
]

const STOCK: Record<string, [number, number]> = { 'm-01': [60, 28], 'm-05': [120, 100], 'm-14': [20, 13], 'm-13': [200, 50] }

/** What gt_stock returns: one row per material, zeros included. */
export const RP_STOCK: GtStockRow[] = RP_MATERIALS.map((m) => ({
  materialId: m.id, received: STOCK[m.id]?.[0] ?? 0, issued: STOCK[m.id]?.[1] ?? 0,
}))

/** Linh's workbook areas (QL_Son): with these the computed plans are hers. */
export const RP_WORKBOOK_AREAS = new Map([['it-struct', 4954.496], ['it-truss', 318], ['it-floor', 4500]])
