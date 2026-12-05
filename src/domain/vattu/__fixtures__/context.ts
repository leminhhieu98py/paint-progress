import type { Material, MaterialGroup, Person, Settings, VtProject, Warehouse } from '../imports/_contractTypes'
import type { VtImportContext } from '../imports/common'

/** Builders for the parser tests: a stored catalogue, projects, warehouses and people. */

const STAMP = { createdAt: '2026-12-01T00:00:00Z', createdByName: null, updatedAt: '2026-12-01T00:00:00Z', updatedByName: null }

export const SETTINGS: Settings = {
  defaultLeadDays: 14,
  batchWarnDays: 30,
  shortageWarnDays: 30,
  ycxkWarnDays: 30,
  digestEnabled: false,
  openingDate: '2026-12-01',
  historyNote: null,
}

/** A stored material; the id is `m:<code>` so tests can name it. */
export function material(code: string, unit: string, grp: MaterialGroup = 'VTTH', extra: Partial<Material> = {}): Material {
  return {
    ...STAMP,
    id: `m:${code}`,
    code,
    name: `Tên ${code}`,
    grp,
    unit,
    spec: null,
    imagePath: null,
    unitPrice: null,
    warnThreshold: null,
    batchTracked: grp === 'VTTH_SON',
    active: true,
    inUse: false,
    openingQty: 0,
    ...extra,
  }
}

/** A stored project; the id is `p:<code>`. */
export function project(code: string, extra: Partial<VtProject> = {}): VtProject {
  return { id: `p:${code}`, code, name: code, manager: null, startDate: null, endDate: null, active: true, phase: null, ...extra }
}

/** A warehouse; the id is `w:<name>`. */
export function warehouse(name: string, extra: Partial<Warehouse> = {}): Warehouse {
  return { id: `w:${name}`, name, active: true, sort: 1, ...extra }
}

export function person(kind: Person['kind'], name: string): Person {
  return { kind, id: `${kind === 'employee' ? 'e' : 'a'}:${name}`, name, role: kind === 'employee' ? null : 'storekeeper' }
}

export function makeContext(extra: Partial<VtImportContext> = {}): VtImportContext {
  return {
    today: '2026-12-05',
    settings: SETTINGS,
    materials: [],
    projects: [],
    warehouses: [],
    locations: [],
    people: [],
    isAdmin: true,
    ...extra,
  }
}
