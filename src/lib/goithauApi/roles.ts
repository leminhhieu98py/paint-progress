import { GT_MSG } from '../../domain/goithau/messages'
import type { GtRole, GtRoleKind } from '../../domain/goithau/types'
import { ROLE_COLUMNS, callRpc, readTable, roleFromRow } from './shared'

/** Manpower roles of a package (GT-MP-1, contract-p23 §2.4), configured by the admin in Cấu hình. */

export async function listRoles(packageId: string): Promise<GtRole[]> {
  const rows = await readTable('gt_roles', ROLE_COLUMNS, ['seq', 'id'], (q) => q.eq('package_id', packageId))
  return rows.map(roleFromRow)
}

export async function saveRole(input: {
  id: string | null
  packageId: string
  name: string
  kind: GtRoleKind
  active: boolean
  /** '#rrggbb'; absent / null = keep the stored colour (a new role: the palette colour of its seq). */
  color?: string | null
}): Promise<string> {
  return callRpc<string>(
    'gt_save_role',
    {
      p_id: input.id, p_package: input.packageId, p_name: input.name, p_kind: input.kind, p_active: input.active,
      p_color: input.color ?? null,
    },
    { unique: GT_MSG.uniqueRole },
  )
}

/** The package's whole role set in its new order. */
export async function reorderRoles(packageId: string, ids: string[]): Promise<void> {
  await callRpc('gt_reorder_roles', { p_package: packageId, p_ids: ids })
}

export async function deleteRole(id: string): Promise<void> {
  await callRpc('gt_delete_role', { p_id: id })
}
