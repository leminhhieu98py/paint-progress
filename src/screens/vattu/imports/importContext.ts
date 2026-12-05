import { vtToday } from '../../../domain/vattu/dates'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import type { Person } from '../../../domain/vattu/types'
import { listEmployees } from '../../../lib/employeesApi'
import type { VtTemplateKind } from '../../../lib/vattu/templates'
import { listAssets, listBatches, listBudgetLines, listRequests } from '../../../lib/vattuApi'
import type { VtMasters } from '../vtMasters'

/** What each import's parser reads besides the masters. */
const EXTRAS: Record<VtTemplateKind, ReadonlyArray<'assets' | 'batches' | 'budgetLines' | 'requests' | 'employees'>> = {
  catalogue: [],
  projects: [],
  budget: ['budgetLines'],
  opening: ['batches'],
  request_history: ['requests'],
  issue_history: ['employees'],
  assets: ['assets', 'employees'],
}

/**
 * The context the imports of `kinds` parse against: the masters, the
 * caller's role, today, and the lists those parsers need besides (the
 * assets whose Mã quản lý are skipped, the request numbers that exist, the
 * stored batches, the budget lines), each read once. The imports that match
 * names get every employee, retired ones too -- the server matches them all
 * (`vt_match_person`) -- with the accounts of `vt_people()`.
 */
export async function importContext(
  masters: VtMasters,
  isAdmin: boolean,
  kinds: readonly VtTemplateKind[],
  today: string = vtToday(),
): Promise<VtImportContext> {
  const need = new Set(kinds.flatMap((k) => EXTRAS[k]))
  const [assets, batches, budgetLines, requests, employees] = await Promise.all([
    need.has('assets') ? listAssets() : undefined,
    need.has('batches') ? listBatches() : undefined,
    need.has('budgetLines') ? listBudgetLines() : undefined,
    need.has('requests') ? listRequests() : undefined,
    need.has('employees') ? listEmployees(true) : undefined,
  ])
  const people: Person[] = employees === undefined
    ? masters.people
    : [
      ...employees.map((e): Person => ({ kind: 'employee', id: e.id, name: e.fullName, role: null })),
      ...masters.people.filter((p) => p.kind === 'account'),
    ]
  return {
    today,
    settings: masters.settings,
    materials: masters.materials,
    projects: masters.projects,
    warehouses: masters.warehouses,
    locations: masters.locations,
    people,
    isAdmin,
    ...(assets ? { assets } : {}),
    ...(batches ? { batches } : {}),
    ...(budgetLines ? { budgetLines } : {}),
    ...(requests ? { requests } : {}),
  }
}
