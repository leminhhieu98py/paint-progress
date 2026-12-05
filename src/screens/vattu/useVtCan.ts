import { useAuth, type Role } from '../../auth/AuthProvider'

/**
 * Who may do what in Vật tư (VT-ROLE-3), in one place. The server refuses
 * every write of a wrong role anyway; this decides which controls a screen
 * renders at all -- a read-only role gets none, never a disabled one (VT-NAV-2).
 */
export const VT_ACTIONS = [
  'catalogue', 'projects', 'budget', 'request', 'receive', 'issue', 'issueEdit', 'issueExpired', 'return', 'asset',
  'assetImport', 'opening', 'adjust', 'transfer', 'config', 'logs',
] as const

export type VtAction = (typeof VT_ACTIONS)[number]

/**
 * What the Thủ kho may do besides reading: the warehouse's daily work, and
 * (§21 C11, R-IMPORT) the purchase-request and asset-register imports. The
 * admin may do everything; gs and viewer nothing.
 */
const STOREKEEPER: ReadonlySet<VtAction> = new Set<VtAction>([
  'request', 'receive', 'issue', 'issueExpired', 'return', 'asset', 'assetImport', 'transfer',
])

export function vtCan(role: Role, action: VtAction): boolean {
  if (role === 'admin') return true
  if (role === 'storekeeper') return STOREKEEPER.has(action)
  return false
}

export function useVtCan(): {
  role: Role
  isAdmin: boolean
  isWriter: boolean
  readOnly: boolean
  can: (a: VtAction) => boolean
} {
  // Before the profile is read nobody may write: read-only until it says otherwise.
  const role: Role = useAuth().profile?.role ?? 'viewer'
  const isAdmin = role === 'admin'
  const isWriter = isAdmin || role === 'storekeeper'
  return { role, isAdmin, isWriter, readOnly: !isWriter, can: (a) => vtCan(role, a) }
}
