import { GT_MSG } from '../../domain/goithau/messages'
import type { GtContractor, GtContractorAccount } from '../../domain/goithau/types'
import { createGsUser } from '../adminApi'
import { supabase } from '../supabase'
import { STAMP_COLUMNS, callRpc, readAll, stampsOf, textOrNull } from './shared'

/** Nhà thầu & tài khoản (GT-ROLE-2/7, §2.1). Admin screens; the contractor reads only its own contractor row. */

export async function listContractors(): Promise<GtContractor[]> {
  const rows = await readAll<Record<string, unknown>>((a, b) =>
    supabase
      .from('gt_contractors')
      .select(`id, name, note, active, ${STAMP_COLUMNS}`)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b),
  )
  return rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    note: textOrNull(r.note),
    active: Boolean(r.active),
    ...stampsOf(r),
  }))
}

export async function saveContractor(input: { id: string | null; name: string; note: string | null; active: boolean }): Promise<string> {
  return callRpc<string>(
    'gt_save_contractor',
    { p_id: input.id, p_name: input.name, p_note: input.note, p_active: input.active },
    { unique: GT_MSG.uniqueContractor },
  )
}

export async function deleteContractor(id: string): Promise<void> {
  await callRpc('gt_delete_contractor', { p_id: id })
}

/** Every Nhà thầu account (admin): its profile, the contractor it is linked to and its packages. */
export async function listContractorAccounts(): Promise<GtContractorAccount[]> {
  const [profiles, links, packages] = await Promise.all([
    readAll<Record<string, unknown>>((a, b) =>
      supabase
        .from('profiles')
        .select('id, username, full_name, active, hidden')
        .eq('role', 'contractor')
        .order('username', { ascending: true })
        .order('id', { ascending: true })
        .range(a, b),
    ),
    readAll<Record<string, unknown>>((a, b) =>
      supabase.from('gt_contractor_accounts').select('user_id, contractor_id').order('user_id', { ascending: true }).range(a, b),
    ),
    readAll<Record<string, unknown>>((a, b) =>
      supabase
        .from('gt_package_accounts')
        .select('package_id, user_id')
        .order('package_id', { ascending: true })
        .order('user_id', { ascending: true })
        .range(a, b),
    ),
  ])
  const contractorOf = new Map(links.map((l) => [l.user_id as string, l.contractor_id as string]))
  const packagesOf = new Map<string, string[]>()
  for (const p of packages) {
    const user = p.user_id as string
    packagesOf.set(user, [...(packagesOf.get(user) ?? []), p.package_id as string])
  }
  return profiles.map((r) => ({
    userId: r.id as string,
    username: r.username as string,
    fullName: r.full_name as string,
    active: Boolean(r.active),
    hidden: Boolean(r.hidden),
    contractorId: contractorOf.get(r.id as string) ?? null,
    packageIds: packagesOf.get(r.id as string) ?? [],
  }))
}

export async function linkAccount(userId: string, contractorId: string): Promise<void> {
  await callRpc('gt_link_account', { p_user: userId, p_contractor: contractorId })
}

export async function unlinkAccount(userId: string): Promise<void> {
  await callRpc('gt_unlink_account', { p_user: userId })
}

export async function setAccountPackages(userId: string, packageIds: string[]): Promise<void> {
  await callRpc('gt_set_account_packages', { p_user: userId, p_packages: packageIds })
}

/**
 * A new Nhà thầu account (GT-ROLE-7): created by admin-users, then linked.
 * The account exists once the first call returns, so a failed link is
 * reported (`linked: false`, the screen offers "Gắn nhà thầu") rather than
 * thrown as if nothing had happened.
 */
export async function createContractorAccount(input: {
  username: string
  fullName: string
  password: string
  contractorId: string
}): Promise<{ userId: string; linked: boolean }> {
  const userId = await createGsUser({
    username: input.username, fullName: input.fullName, password: input.password, role: 'contractor',
  })
  try {
    await linkAccount(userId, input.contractorId)
    return { userId, linked: true }
  } catch {
    return { userId, linked: false }
  }
}
