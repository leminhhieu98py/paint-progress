import type { MeshCell } from '../types'

/**
 * Gói thầu (contract §4.1). Rows of the gt_ tables in camelCase
 * (`area_m2` ↔ `areaM2`). Days are `YYYY-MM-DD` keys on both sides; weights
 * are 0..1 fractions; percentages are 0..100.
 */

export type DayKey = string // 'YYYY-MM-DD'
export type GtPackageStatus = 'active' | 'done'
export type GtItemMode = 'zones' | 'percent'

export interface GtStamped {
  createdAt: string
  createdByName: string | null
  updatedAt: string
  updatedByName: string | null
}

export interface GtContractor extends GtStamped {
  id: string
  name: string
  note: string | null
  active: boolean
}

export interface GtContractorAccount {
  userId: string
  username: string
  fullName: string
  active: boolean
  hidden: boolean
  /** null = not linked to a contractor yet. */
  contractorId: string | null
  packageIds: string[]
}

export interface GtPackage {
  id: string
  code: string
  name: string
  projectId: string
  projectCode: string
  projectName: string
  contractorId: string
  contractorName: string
  startDate: DayKey
  endDate: DayKey
  status: GtPackageStatus
  editWindowDays: number
  createdAt: string
  createdByName: string | null
  updatedAt: string
  updatedByName: string | null
  /** R3-SETTINGS (0057): hours of one shift (manpower), the warning threshold (%), the package thinner norm (%). */
  hoursPerShift: number
  warnPct: number
  thinnerNormPct: number
  /** 5.0.0 (0061): the package's KPI chart colours, '#rrggbb'; undefined = null = KPI_COLOR_DEFAULTS (`gtKpiColors`). */
  kpiPlanColor?: string | null
  kpiActualColor?: string | null
}

/**
 * One node of a package's item tree. `mode` null is a GROUP (R-GROUP): it
 * takes children and never a drawing, area or steps, even while it has no
 * child yet.
 */
export interface GtItem {
  id: string
  packageId: string
  parentId: string | null
  seq: number
  name: string
  weight: number
  level: 1 | 2 | 3 | 4
  mode: GtItemMode | null
  drawingId: string | null
  /** A percent leaf's own area; null for zones leaves (Σ of their zones) and groups. */
  areaM2: number | null
}

export interface GtStep {
  id: string
  packageId: string
  itemId: string
  seq: number
  name: string
  weight: number
  color: string
}

export interface GtDrawing {
  id: string
  packageId: string
  seq: number
  name: string
  imagePath: string | null
  imageW: number | null
  imageH: number | null
  sourceDeckId: string | null
  drawingName: string | null
  drawingPage: number | null
}

export interface GtZone {
  id: string
  packageId: string
  drawingId: string
  itemId: string | null
  code: string
  x: number
  y: number
  w: number
  h: number
  areaM2: number
  areaManual: boolean
}

export interface GtZoneState {
  zoneId: string
  packageId: string
  /** null = not started (a zone sent back, or every event undone). */
  stepId: string | null
  workDate: DayKey | null
  note: string
  updatedAt: string
  updatedByName: string | null
}

export interface GtItemPct {
  itemId: string
  stepId: string
  packageId: string
  pct: number
  workDate: DayKey
  updatedAt: string
  updatedByName: string | null
}

export interface GtZoneEvent {
  id: number
  packageId: string
  zoneId: string
  zoneCode: string
  itemId: string
  batchId: string
  fromStepId: string | null
  toStepId: string | null
  fromStepName: string | null
  toStepName: string | null
  /** 0 = not started. */
  fromSeq: number
  toSeq: number
  /** Snapshot for audit only; figures use the zone's current area (CR-14). */
  areaM2: number
  workDate: DayKey
  note: string
  createdAt: string
  createdById: string | null
  createdByName: string | null
  undoneAt: string | null
  undoneByName: string | null
  /** 5.0.0 (R8-WASTE): this event's share of the entered waste hours; undefined reads 0 / null. */
  wasteHours?: number
  wasteReason?: string | null
}

export interface GtPctEvent {
  id: number
  packageId: string
  itemId: string
  stepId: string
  batchId: string
  stepName: string
  stepSeq: number
  fromPct: number
  toPct: number
  /** Snapshot for audit only (CR-14). */
  areaM2: number | null
  workDate: DayKey
  note: string
  createdAt: string
  createdById: string | null
  createdByName: string | null
  undoneAt: string | null
  undoneByName: string | null
  /** 5.0.0 (R8-WASTE): the batch's waste sits on its first event (lowest step seq); undefined reads 0 / null. */
  wasteHours?: number
  wasteReason?: string | null
}

export interface GtAuditRow {
  id: number
  packageId: string | null
  tableName: string
  rowId: string
  op: 'INSERT' | 'UPDATE' | 'DELETE'
  oldRow: Record<string, unknown> | null
  newRow: Record<string, unknown> | null
  actorName: string | null
  at: string
}

export interface StepDraft {
  id: string | null
  name: string
  weight: number
  color: string
}

export interface LeafDraft {
  mode: GtItemMode
  drawingId: string | null
  areaM2: number | null
  steps: StepDraft[]
}

/** Everything a package page reads (usePackageData). */
export interface GtPackageData {
  pkg: GtPackage
  items: GtItem[]
  steps: GtStep[]
  drawings: GtDrawing[]
  zones: GtZone[]
  states: GtZoneState[]
  pcts: GtItemPct[]
  zoneEvents: GtZoneEvent[]
  pctEvents: GtPctEvent[]
}

/** What the list needs to compute every package's progress. */
export interface GtProgressInputs {
  items: GtItem[]
  steps: GtStep[]
  zones: GtZone[]
  states: GtZoneState[]
  pcts: GtItemPct[]
}

/** A zone while the editor holds it (T08). */
export type GtEditorZone = MeshCell & { id: string | null; itemId: string | null; areaManual: boolean; locked: boolean }

// ---------------------------------------------------------------------------
// Phases 2 + 3 (4.1.0, contract-p23 §3.1)
// ---------------------------------------------------------------------------

export type GtShift = 'day' | 'night'
export type GtRoleKind = 'direct' | 'indirect'
export type GtMaterialGroup = 'paint' | 'thinner' | 'solvent' | 'other'

/** One (leaf, step) plan (GT-PLAN-1); `plannedAreaM2` null = the step's remaining area at the start (CR3-6). */
export interface GtPlan {
  id: string
  packageId: string
  itemId: string
  stepId: string
  startDate: DayKey
  endDate: DayKey
  plannedAreaM2: number | null
  updatedAt: string
  updatedByName: string | null
}

/** A named group of zones of one zones leaf, planned for one step (GT-PLAN-3); `zoneIds` in member order. */
export interface GtPlanZone {
  id: string
  packageId: string
  drawingId: string
  itemId: string
  stepId: string
  name: string
  startDate: DayKey
  endDate: DayKey
  color: string | null
  zoneIds: string[]
}

export interface GtRole {
  id: string
  packageId: string
  name: string
  kind: GtRoleKind
  seq: number
  active: boolean
  /** 5.0.0 (R8-MP-4): '#rrggbb' lowercase; the mappers always set it; undefined → `roleDefaultColor(seq)`. */
  color?: string
}

export interface GtManpowerSheet {
  packageId: string
  workDate: DayKey
  shift: GtShift
  note: string
  updatedAt: string
  updatedByName: string | null
}

/** `itemId` null = an indirect role; a leaf = a direct one. */
export interface GtManpowerRow {
  roleId: string
  itemId: string | null
  headcount: number
}

export interface GtOvertimeRow {
  itemId: string
  hours: number
}

/** One (date, shift) as the entry form reads it; `sheet` null = nothing entered. */
export interface GtManpowerSheetData {
  sheet: GtManpowerSheet | null
  rows: GtManpowerRow[]
  overtime: GtOvertimeRow[]
}

/** A row of `gt_manpower_days` (hours at the CURRENT hours_per_shift, CR3-9). */
export interface GtManpowerDay {
  packageId: string
  workDate: DayKey
  shift: GtShift
  indirectPeople: number
  indirectHours: number
  directPeople: number
  directHours: number
  otHours: number
  note: string
  updatedAt: string
  updatedByName: string | null
}

/** A row of `gt_direct_hours_daily`: direct headcount × hours_per_shift, and OT apart. */
export interface GtDirectHours {
  packageId: string
  itemId: string
  workDate: DayKey
  hours: number
  otHours: number
}

export interface GtMaterial {
  id: string
  packageId: string
  code: string | null
  name: string
  unit: string
  grp: GtMaterialGroup
  /** A paint's default thinner. */
  thinnerId: string | null
  /** The admin's typed plan: the override of a computed material, the plan of any other (AC-9: read via `materialPlans`). */
  planQty: number | null
  active: boolean
  seq: number
}

/** One leaf step's paint system (GT-PS-1); percentages are 0..100 numbers. */
export interface GtPaintSystem {
  id: string
  packageId: string
  itemId: string
  stepId: string
  paintId: string
  /** null = the paint's default thinner. */
  thinnerId: string | null
  ndftUm: number
  vsPct: number
  lfPct: number
  coefPct: number
  /** null = the package norm. */
  thinnerNormPct: number | null
}

export interface GtReceipt extends GtStamped {
  id: string
  packageId: string
  workDate: DayKey
  materialId: string
  qty: number
  slipNo: string | null
  note: string
  /** 5.0.0: lines saved together in one slip share it; null = a 4.1.0 row. */
  slipId?: string | null
}

/** `itemId` null = «Chung cả gói». */
export interface GtIssue extends GtStamped {
  id: string
  packageId: string
  workDate: DayKey
  itemId: string | null
  stepId: string | null
  materialId: string
  qty: number
  note: string
  /** 5.0.0: lines saved together in one slip share it; null = a 4.1.0 row. */
  slipId?: string | null
  slipNo?: string | null
}

/** A row of `gt_stock`: Σ receipts and Σ issues of a material, every date (R3-STOCK). */
export interface GtStockRow {
  materialId: string
  received: number
  issued: number
}

/** Per-tab slices (R3-LOAD); never part of GtPackageData. */
export interface GtPlanSlice {
  plans: GtPlan[]
  planZones: GtPlanZone[]
}

export interface GtManpowerSlice {
  roles: GtRole[]
  days: GtManpowerDay[]
  hours: GtDirectHours[]
}

export interface GtProductivitySlice {
  hours: GtDirectHours[]
  plans: GtPlan[]
}

export interface GtMaterialsSlice {
  materials: GtMaterial[]
  systems: GtPaintSystem[]
}

export interface GtStockSlice extends GtMaterialsSlice {
  stock: GtStockRow[]
  receipts: GtReceipt[]
  issues: GtIssue[]
}

/** What the full report adds to GtPackageData (GT-XLS-2). */
export interface GtReportExtra {
  from: DayKey
  to: DayKey
  isAdmin: boolean
  plans: GtPlan[]
  roles: GtRole[]
  days: GtManpowerDay[]
  manpower: (GtManpowerRow & { workDate: DayKey; shift: GtShift })[]
  overtime: (GtOvertimeRow & { workDate: DayKey; shift: GtShift })[]
  hours: GtDirectHours[]
  materials: GtMaterial[]
  systems: GtPaintSystem[]
  receipts: GtReceipt[]
  issues: GtIssue[]
}

// ---------------------------------------------------------------------------
// 5.0.0 (contract-rel5 §4.1)
// ---------------------------------------------------------------------------

/** A row of `gt_manpower_role_days`: people of one role on one (date, shift, item); `itemId` null = indirect. */
export interface GtManpowerRoleDay {
  packageId: string
  workDate: DayKey
  shift: GtShift
  roleId: string
  itemId: string | null
  people: number
}

/** One line of a multi-line slip; `stepId` is for issues only (null on receipts and for a non-system material). */
export interface GtSlipLine {
  materialId: string
  stepId: string | null
  qty: number
}
