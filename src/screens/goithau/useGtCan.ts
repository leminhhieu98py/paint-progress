import { useAuth, type Role } from '../../auth/AuthProvider'
import type { GtPackageStatus } from '../../domain/goithau/types'

/**
 * Who may do what in Gói thầu (contract-rel5 §5.1, CR-12), in one place. The server
 * refuses every write of a wrong role anyway; this decides which controls a
 * screen renders at all -- a read-only role gets none, never a disabled one.
 */
export const GT_ACTIONS = [
  'packageWrite', 'contractors', 'config', 'progress', 'undo', 'export',
  // 4.1.0 (contract-p23 §5.2): plans and plan zones, manpower sheets, receipts and issues, materials and paint
  // systems, the computed / override planned-qty split.
  'plan', 'manpower', 'stock', 'materialsConfig', 'seePlanSplit',
  // 5.0.0 (contract-rel5 §5.1): the Nhật ký nhân lực list.
  'manpowerLog',
] as const

export type GtAction = (typeof GT_ACTIONS)[number]

/** The roles that record a package's work (R8-ROLE-1, R8-ROLE-2): the contractor and the GS. */
export const ENTRY_ROLES: readonly Role[] = ['contractor', 'gs']

/** What an entry role writes, and only on an active package (a done one is read-only, CR-12). */
const ENTRY_ACTIONS: readonly GtAction[] = ['progress', 'undo', 'manpower', 'stock']

/**
 * The admin may do everything. A contractor or a GS records progress and
 * undoes it, enters manpower and stock, only on an active package (R8-ROLE-2;
 * the server scopes the GS to the packages it reads). Everybody exports;
 * viewer and Thủ kho nothing else.
 */
export function gtCan(role: Role, action: GtAction, pkg?: { status: GtPackageStatus }): boolean {
  if (role === 'admin') return true
  if (action === 'export') return true
  if (ENTRY_ROLES.includes(role) && ENTRY_ACTIONS.includes(action)) return pkg?.status === 'active'
  return false
}

export function useGtCan(pkg?: { status: GtPackageStatus }): {
  role: Role
  isAdmin: boolean
  can: (a: GtAction) => boolean
} {
  // Before the profile is read nobody may write: read-only until it says otherwise.
  const role: Role = useAuth().profile?.role ?? 'viewer'
  return { role, isAdmin: role === 'admin', can: (a) => gtCan(role, a, pkg) }
}
