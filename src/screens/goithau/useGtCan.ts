import { useAuth, type Role } from '../../auth/AuthProvider'
import type { GtPackageStatus } from '../../domain/goithau/types'

/**
 * Who may do what in Gói thầu (GT-ROLE-4, CR-12), in one place. The server
 * refuses every write of a wrong role anyway; this decides which controls a
 * screen renders at all -- a read-only role gets none, never a disabled one.
 */
export const GT_ACTIONS = ['packageWrite', 'contractors', 'config', 'progress', 'undo', 'export', 'auditLog'] as const

export type GtAction = (typeof GT_ACTIONS)[number]

/**
 * The admin may do everything. A contractor records progress and undoes it
 * only on an active package (a done one is read-only, CR-12). Everybody
 * exports; gs, viewer and Thủ kho nothing else.
 */
export function gtCan(role: Role, action: GtAction, pkg?: { status: GtPackageStatus }): boolean {
  if (role === 'admin') return true
  if (action === 'export') return true
  if (role === 'contractor' && (action === 'progress' || action === 'undo')) return pkg?.status === 'active'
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
