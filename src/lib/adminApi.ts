import { FunctionsHttpError } from '@supabase/supabase-js'
import { duplicateNameMessage } from './personName'
import { supabase } from './supabase'

/**
 * The roles the admin hands out. An admin account is never made here. Thủ kho
 * since 0043 (VT-ROLE-1); Nhà thầu since 0053, created from Gói thầu only and
 * never converted (GT-ROLE-7, R-ROLECHG).
 */
export type AccountRole = 'gs' | 'viewer' | 'storekeeper' | 'contractor'

export interface GsUser {
  id: string
  username: string
  fullName: string
  active: boolean
  role: AccountRole
  /** Hidden from the default list (0028); never deleted. */
  hidden: boolean
  /**
   * Every project this account can reach, in the order PostgREST returned the
   * memberships. `project_members` has always been many-to-many; a foreman who
   * covers two platforms has two rows. `allWorks` false means the account sees
   * only `workIds` of that project's `workCount` works (0028).
   */
  projects: Array<{ id: string; name: string; allWorks: boolean; workIds: string[]; workCount: number }>
}

/** One (account, project) line of the permissions dialog, as saved. */
export interface MembershipDraft {
  projectId: string
  allWorks: boolean
  /** Ignored when allWorks is true. */
  workIds: string[]
}

type Action =
  | 'create' | 'reveal' | 'set-password' | 'deactivate'
  | 'reactivate' | 'rename' | 'hide' | 'unhide' | 'change_role'

/** admin-users' refusal of a role change to or from Nhà thầu, as the admin reads it (R-ROLECHG). */
export const CONTRACTOR_ROLE_LOCKED_TEXT = 'Tài khoản Nhà thầu được tạo ở mục Gói thầu và không đổi được phân quyền.'

/**
 * admin-users' English refusals, as the admin reads them (M2). The Edge
 * Function is not redeployed for this, so the client says them in Vietnamese.
 */
const SERVER_MESSAGES: Record<string, string> = {
  'username is required': 'Cần tên đăng nhập cho tài khoản mới.',
  'password is required': 'Cần mật khẩu cho tài khoản.',
  'projectId is required for a GS account': 'Tài khoản GS cần một dự án.',
  'This row is already an employee': 'Người này đã là nhân viên.',
  'This action is only available for GS, viewer and storekeeper accounts': 'Thao tác này chỉ dành cho tài khoản GS, Visitor và Thủ kho.',
  // Gói thầu (0053): the redeployed function's texts. The old ones stay for
  // the window between the Edge Function redeploy and the app deploy.
  'This action is only available for GS, viewer, storekeeper and contractor accounts':
    'Thao tác này chỉ dành cho tài khoản GS, Visitor, Thủ kho và Nhà thầu.',
  'Contractor accounts are created in Goi thau and their role cannot be changed': CONTRACTOR_ROLE_LOCKED_TEXT,
  'role must be gs, viewer, storekeeper or contractor': 'Phân quyền không hợp lệ.',
  'No such account': 'Không tìm thấy tài khoản này.',
  'Could not read the target account': 'Không đọc được tài khoản này.',
  'Could not check the access log; reveal aborted': 'Không kiểm tra được nhật ký xem mật khẩu, nên chưa hiện mật khẩu.',
  'Could not record credential access; reveal aborted': 'Không ghi được nhật ký xem mật khẩu, nên chưa hiện mật khẩu.',
  'Too many password reveals in the last hour. Try again later.': 'Đã xem mật khẩu quá nhiều lần trong một giờ qua. Thử lại sau.',
  'No stored credential': 'Tài khoản này chưa có mật khẩu được lưu.',
  Forbidden: 'Chỉ quản trị viên được làm việc này.',
  'Internal error': 'Máy chủ gặp lỗi. Thử lại sau.',
}

/** Any other message with no Vietnamese in it is English, and not for the admin. */
export function serverMessage(raw: string): string {
  const known = SERVER_MESSAGES[raw.trim()]
  if (known) return known
  if (raw.startsWith('Failed to send a request')) return 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'
  return /[^\x20-\x7E\s]/.test(raw) ? raw : 'Máy chủ từ chối thao tác này. Thử lại sau.'
}

async function call<T>(action: Action, payload: Record<string, string>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-users', {
    body: { action, ...payload },
  })
  if (error) {
    // supabase-js turns any non-2xx response into a FunctionsHttpError whose
    // `.message` is a generic "non-2xx status code" -- the function's actual
    // `{ error: string }` body is only reachable via `.context`, the raw
    // (unconsumed) Response. Without this, every error string admin-users
    // crafts for the caller never reaches the admin.
    if (error instanceof FunctionsHttpError) {
      let message = error.message
      try {
        const body: unknown = await error.context.json()
        if (body && typeof body === 'object' && 'error' in body) {
          message = String((body as { error: unknown }).error)
        }
      } catch {
        // Body wasn't JSON (or already consumed) -- fall back to the generic message.
      }
      throw new Error(serverMessage(message))
    }
    throw new Error(serverMessage(error.message))
  }
  if (data && typeof data === 'object' && 'error' in data) {
    throw new Error(serverMessage(String((data as { error: unknown }).error)))
  }
  return data as T
}

/** A GS needs `projectId`; a Visitor, a Thủ kho or a Nhà thầu is created without one (NL-05, CR-2). */
export async function createGsUser(input: {
  username: string
  fullName: string
  password: string
  projectId?: string
  role: AccountRole
}): Promise<string> {
  const { projectId, ...rest } = input
  const { userId } = await call<{ userId: string }>('create', projectId ? { ...rest, projectId } : rest)
  return userId
}

/** What a row of Nhân lực can become (NL-04). */
export type StaffRole = AccountRole | 'employee'

/**
 * Moves one person between Nhân viên, GS and Visitor (NL-04). The Edge
 * Function does the whole move, undoing its own steps on a failure: an
 * employee becoming an account re-opens a hidden account of the same name if
 * there is one (`reactivated`), otherwise creates one; an account becoming an
 * employee is locked and hidden, never deleted.
 */
export async function changeRole(input: {
  kind: 'employee' | 'account'
  id: string
  role: StaffRole
  username?: string
  password?: string
  projectId?: string
}): Promise<{ userId?: string; username?: string; reactivated?: boolean; employeeId?: string; ok?: boolean }> {
  const payload: Record<string, string> = { kind: input.kind, id: input.id, role: input.role }
  if (input.username) payload.username = input.username
  if (input.password) payload.password = input.password
  if (input.projectId) payload.projectId = input.projectId
  return call('change_role', payload)
}

export async function revealPassword(userId: string): Promise<string> {
  const { password } = await call<{ password: string }>('reveal', { userId })
  return password
}

export async function setPassword(userId: string, password: string): Promise<void> {
  await call<{ ok: true }>('set-password', { userId, password })
}

/** "Khoá": no sign-in, memberships kept, reversible through reactivateUser. */
export async function deactivateGsUser(userId: string): Promise<void> {
  await call<{ ok: true }>('deactivate', { userId })
}

export async function reactivateUser(userId: string): Promise<void> {
  await call<{ ok: true }>('reactivate', { userId })
}

export async function renameUser(userId: string, username: string): Promise<void> {
  await call<{ ok: true }>('rename', { userId, username })
}

/**
 * An account's full name (NL-09's edit dialog). Written directly under the
 * admin RLS policy on profiles -- no privileged step, so no Edge Function --
 * and 0037's trigger refuses a name another person holds (PPDUP), said here
 * in Vietnamese.
 */
export async function renameAccount(userId: string, fullName: string): Promise<void> {
  const name = fullName.trim()
  if (name === '') throw new Error('Họ tên không được để trống.')
  const { data, error } = await supabase.from('profiles').update({ full_name: name }).eq('id', userId).select('id')
  if (error) throw new Error(duplicateNameMessage(error, name) ?? error.message)
  // No row back: the account is gone, or RLS hid it -- not a success (M4).
  if (!data || data.length === 0) {
    throw new Error('Không đổi được họ tên: tài khoản không còn, hoặc anh không có quyền sửa.')
  }
}

/** Locks and hides. The row and every history line naming it stay. */
export async function hideUser(userId: string): Promise<void> {
  await call<{ ok: true }>('hide', { userId })
}

export async function unhideUser(userId: string): Promise<void> {
  await call<{ ok: true }>('unhide', { userId })
}

/**
 * The account's memberships, as one statement of intent: these projects, and
 * within each either every work or the listed ones. Written directly under
 * the admin RLS policies -- no privileged step is involved, so no Edge
 * Function. Not transactional across the tables; each statement is filtered
 * to this user, and a failure part-way leaves a state the dialog shows
 * faithfully on the next open.
 *
 * Grants for works of a project the account is no longer in are deleted here
 * as well, even though my_works() would already ignore them: a stale grant
 * that reappears when the project is re-added is a surprise nobody asked for.
 */
export async function setMemberships(userId: string, rows: MembershipDraft[]): Promise<void> {
  const { data: workRows, error: worksError } = await supabase.from('works').select('id, project_id')
  if (worksError) throw new Error(worksError.message)
  const works = (workRows ?? []) as { id: string; project_id: string }[]
  const worksOf = (projectId: string) => works.filter((w) => w.project_id === projectId).map((w) => w.id)

  const { data: current, error: currentError } = await supabase
    .from('project_members')
    .select('project_id')
    .eq('user_id', userId)
  if (currentError) throw new Error(currentError.message)
  const wanted = new Set(rows.map((r) => r.projectId))
  const removed = ((current ?? []) as { project_id: string }[])
    .map((m) => m.project_id)
    .filter((id) => !wanted.has(id))

  if (removed.length > 0) {
    const { error } = await supabase
      .from('project_members')
      .delete()
      .eq('user_id', userId)
      .in('project_id', removed)
    if (error) throw new Error(error.message)
    const orphaned = removed.flatMap(worksOf)
    if (orphaned.length > 0) {
      const { error: wmError } = await supabase
        .from('work_members')
        .delete()
        .eq('user_id', userId)
        .in('work_id', orphaned)
      if (wmError) throw new Error(wmError.message)
    }
  }

  if (rows.length > 0) {
    const { error } = await supabase
      .from('project_members')
      .upsert(
        rows.map((r) => ({ project_id: r.projectId, user_id: userId, all_works: r.allWorks })),
        { onConflict: 'project_id,user_id' },
      )
    if (error) throw new Error(error.message)
  }

  // Work grants: only the listed works of restricted projects, and only works
  // that belong to that project -- a work id from another project is dropped
  // rather than written.
  const desired = new Set(
    rows
      .filter((r) => !r.allWorks)
      .flatMap((r) => r.workIds.filter((id) => worksOf(r.projectId).includes(id))),
  )
  const { data: held, error: heldError } = await supabase
    .from('work_members')
    .select('work_id')
    .eq('user_id', userId)
  if (heldError) throw new Error(heldError.message)
  const heldIds = ((held ?? []) as { work_id: string }[]).map((w) => w.work_id)
  const stale = heldIds.filter((id) => !desired.has(id))
  const missing = [...desired].filter((id) => !heldIds.includes(id))

  if (stale.length > 0) {
    const { error } = await supabase
      .from('work_members')
      .delete()
      .eq('user_id', userId)
      .in('work_id', stale)
    if (error) throw new Error(error.message)
  }
  if (missing.length > 0) {
    const { error } = await supabase
      .from('work_members')
      .insert(missing.map((workId) => ({ work_id: workId, user_id: userId })))
    if (error) throw new Error(error.message)
  }
}

/**
 * GS, viewer, storekeeper and contractor accounts with their projects and work grants. Read directly
 * through RLS -- the admin policies on `profiles`, `project_members` and
 * `work_members` already permit it, so no privileged call is needed for a
 * plain listing. Hidden accounts (0028) are left out unless asked for.
 */
export async function listGsUsers(includeHidden = false): Promise<GsUser[]> {
  let query = supabase
    .from('profiles')
    .select(
      'id, username, full_name, active, role, hidden, '
      + 'project_members(project_id, all_works, projects(name)), work_members(work_id)',
    )
    .in('role', ['gs', 'viewer', 'storekeeper', 'contractor'])
  if (!includeHidden) query = query.eq('hidden', false)
  const { data, error } = await query.order('username')
  if (error) throw new Error(error.message)

  // The works, once, for the "n/m công việc" figure and to sort each grant
  // under its project. Small: a handful of rows per project.
  const { data: workRows, error: worksError } = await supabase.from('works').select('id, project_id')
  if (worksError) throw new Error(worksError.message)
  const works = (workRows ?? []) as { id: string; project_id: string }[]

  // Typed by hand and cast through `unknown`: no generated Database type is
  // supplied to the client, so supabase-js cannot parse a two-embed select and
  // falls back to an error type. `projects` is a single object at runtime (a
  // many-to-one embed), whatever the inferred query type would have said. Do
  // not "simplify" this back to a direct cast or an array-shaped access.
  interface ProfileRow {
    id: string
    username: string
    full_name: string
    active: boolean
    role: string
    hidden: boolean | null
    project_members: { project_id: string; all_works: boolean; projects: { name: string } | null }[] | null
    work_members: { work_id: string }[] | null
  }
  return ((data ?? []) as unknown as ProfileRow[]).map((row) => {
    const memberships = row.project_members ?? []
    const grants = new Set((row.work_members ?? []).map((g) => g.work_id))
    return {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      active: row.active,
      role: row.role as AccountRole,
      hidden: Boolean(row.hidden),
      // A membership whose project embed came back null is dropped rather than
      // carried with a blank name: the project can be deleted between the two
      // halves of this read, and a chip reading "undefined" is worse than one
      // chip fewer.
      projects: memberships
        .filter((m) => m.projects !== null)
        .map((m) => {
          const projectWorks = works.filter((w) => w.project_id === m.project_id).map((w) => w.id)
          return {
            id: m.project_id,
            name: m.projects!.name,
            allWorks: m.all_works !== false,
            workIds: projectWorks.filter((id) => grants.has(id)),
            workCount: projectWorks.length,
          }
        }),
    }
  })
}
