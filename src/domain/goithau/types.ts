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
