import type {
  GtDrawing, GtItem, GtItemPct, GtPackage, GtPackageData, GtPctEvent, GtStep, GtZone, GtZoneEvent, GtZoneState,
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
