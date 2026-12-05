import { vtToday } from '../../../domain/vattu/dates'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import type { VtTemplateKind } from '../../../lib/vattu/templates'
import { listAssets, listBatches, listBudgetLines, listRequests } from '../../../lib/vattuApi'
import type { VtMasters } from '../vtMasters'

/** What each import's parser reads besides the masters. */
const EXTRAS: Record<VtTemplateKind, ReadonlyArray<'assets' | 'batches' | 'budgetLines' | 'requests'>> = {
  catalogue: [],
  projects: [],
  budget: ['budgetLines'],
  opening: ['batches'],
  request_history: ['requests'],
  issue_history: [],
  assets: ['assets'],
}

/**
 * The context the imports of `kinds` parse against: the masters, the
 * caller's role, today, and the lists those parsers need besides (the
 * assets whose Mã quản lý are skipped, the request numbers that exist, the
 * stored batches, the budget lines), each read once.
 */
export async function importContext(
  masters: VtMasters,
  isAdmin: boolean,
  kinds: readonly VtTemplateKind[],
  today: string = vtToday(),
): Promise<VtImportContext> {
  const need = new Set(kinds.flatMap((k) => EXTRAS[k]))
  const [assets, batches, budgetLines, requests] = await Promise.all([
    need.has('assets') ? listAssets() : undefined,
    need.has('batches') ? listBatches() : undefined,
    need.has('budgetLines') ? listBudgetLines() : undefined,
    need.has('requests') ? listRequests() : undefined,
  ])
  return {
    today,
    settings: masters.settings,
    materials: masters.materials,
    projects: masters.projects,
    warehouses: masters.warehouses,
    locations: masters.locations,
    people: masters.people,
    isAdmin,
    ...(assets ? { assets } : {}),
    ...(batches ? { batches } : {}),
    ...(budgetLines ? { budgetLines } : {}),
    ...(requests ? { requests } : {}),
  }
}
