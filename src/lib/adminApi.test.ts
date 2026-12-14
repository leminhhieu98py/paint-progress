import { FunctionsHttpError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  changeRole, createGsUser, deactivateGsUser, hideUser, listGsUsers, reactivateUser, renameAccount, renameUser,
  revealPassword, setMemberships, setPassword, unhideUser,
} from './adminApi'

// vi.mock factories are hoisted above the whole file, so a plain `const invoke =
// vi.fn()` here would still be in its temporal dead zone when the factory below
// runs. vi.hoisted() hoists the declaration itself alongside the mock call.
const invoke = vi.hoisted(() => vi.fn())
const from = vi.hoisted(() => vi.fn())

vi.mock('./supabase', () => ({
  supabase: { functions: { invoke }, from },
}))

beforeEach(() => {
  invoke.mockReset()
  from.mockReset()
})

/** The PostgREST builder shape: every method chains, and awaiting resolves to
 *  `{ data, error }` -- postgrest-js reports failure as a value, never a throw. */
function builder(result: { data?: unknown; error?: unknown } = {}) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'insert', 'upsert', 'update', 'delete', 'eq', 'in', 'order', 'limit', 'single']) {
    b[m] = vi.fn(() => b)
  }
  b.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve)
  return b
}

/** listGsUsers reads profiles, then works. */
function listReads(profiles: unknown[], works: unknown[] = []) {
  from
    .mockImplementationOnce(() => builder({ data: profiles }))
    .mockImplementationOnce(() => builder({ data: works }))
}

describe('adminApi', () => {
  it('calls the create action and returns the new user id', async () => {
    invoke.mockResolvedValue({ data: { userId: 'u1' }, error: null })

    const id = await createGsUser({
      username: 'gs1',
      fullName: 'GS Một',
      password: 'pw',
      projectId: 'p1',
      role: 'viewer',
    })

    expect(id).toBe('u1')
    expect(invoke).toHaveBeenCalledWith('admin-users', {
      body: { action: 'create', username: 'gs1', fullName: 'GS Một', password: 'pw', projectId: 'p1', role: 'viewer' },
    })
  })

  it('sends no project for a Visitor created without one (NL-05)', async () => {
    invoke.mockResolvedValue({ data: { userId: 'u2' }, error: null })
    await createGsUser({ username: 'sep.a', fullName: 'Sếp A', password: 'pw', role: 'viewer' })
    expect(invoke).toHaveBeenCalledWith('admin-users', {
      body: { action: 'create', username: 'sep.a', fullName: 'Sếp A', password: 'pw', role: 'viewer' },
    })
  })

  it('sends no project for a Thủ kho (VT-ROLE-1)', async () => {
    invoke.mockResolvedValue({ data: { userId: 'u3' }, error: null })
    await createGsUser({ username: 'kho.a', fullName: 'Kho A', password: 'pw', role: 'storekeeper' })
    expect(invoke).toHaveBeenCalledWith('admin-users', {
      body: { action: 'create', username: 'kho.a', fullName: 'Kho A', password: 'pw', role: 'storekeeper' },
    })
  })

  it('creates a Nhà thầu with no project, as Gói thầu does (GT-ROLE-7)', async () => {
    invoke.mockResolvedValue({ data: { userId: 'u4' }, error: null })
    await expect(createGsUser({ username: 'nt.a', fullName: 'Nhà thầu A', password: 'pw', role: 'contractor' })).resolves.toBe('u4')
    expect(invoke).toHaveBeenCalledWith('admin-users', {
      body: { action: 'create', username: 'nt.a', fullName: 'Nhà thầu A', password: 'pw', role: 'contractor' },
    })
  })

  it('surfaces a function-level error as a thrown Error, in Vietnamese when it came in English (M2)', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(revealPassword('u1')).rejects.toThrow('Máy chủ từ chối thao tác này. Thử lại sau.')
  })

  it('passes a Vietnamese server message through unchanged', async () => {
    invoke.mockResolvedValue({ data: { error: 'Tên đăng nhập này đã có người dùng' }, error: null })
    await expect(revealPassword('u1')).rejects.toThrow('Tên đăng nhập này đã có người dùng')
  })

  it('surfaces an application error returned in the body, in Vietnamese', async () => {
    invoke.mockResolvedValue({ data: { error: 'No stored credential' }, error: null })
    await expect(revealPassword('u1')).rejects.toThrow('Tài khoản này chưa có mật khẩu được lưu.')
  })

  it('says the English refusals of a role change in Vietnamese (M2)', async () => {
    const refuse = (message: string) => invoke.mockResolvedValueOnce({
      data: null, error: new FunctionsHttpError(new Response(JSON.stringify({ error: message }), { status: 400 })),
    })
    refuse('username is required')
    await expect(changeRole({ kind: 'employee', id: 'e1', role: 'gs' })).rejects.toThrow('Cần tên đăng nhập cho tài khoản mới.')
    refuse('password is required')
    await expect(changeRole({ kind: 'employee', id: 'e1', role: 'gs' })).rejects.toThrow('Cần mật khẩu cho tài khoản.')
    refuse('projectId is required for a GS account')
    await expect(changeRole({ kind: 'employee', id: 'e1', role: 'gs' })).rejects.toThrow('Tài khoản GS cần một dự án.')
    refuse('This action is only available for GS, viewer and storekeeper accounts')
    await expect(changeRole({ kind: 'account', id: 'u1', role: 'storekeeper' }))
      .rejects.toThrow('Thao tác này chỉ dành cho tài khoản GS, Visitor và Thủ kho.')
    refuse('Too many password reveals in the last hour. Try again later.')
    await expect(revealPassword('u1')).rejects.toThrow('Đã xem mật khẩu quá nhiều lần trong một giờ qua. Thử lại sau.')
  })

  it('says the Nhà thầu refusals of the redeployed function in Vietnamese (GT-ROLE-7, R-ROLECHG)', async () => {
    const refuse = (message: string) => invoke.mockResolvedValueOnce({
      data: null, error: new FunctionsHttpError(new Response(JSON.stringify({ error: message }), { status: 400 })),
    })
    refuse('This action is only available for GS, viewer, storekeeper and contractor accounts')
    await expect(revealPassword('u1')).rejects.toThrow('Thao tác này chỉ dành cho tài khoản GS, Visitor, Thủ kho và Nhà thầu.')
    refuse('Contractor accounts are created in Goi thau and their role cannot be changed')
    await expect(changeRole({ kind: 'account', id: 'u1', role: 'viewer' }))
      .rejects.toThrow('Tài khoản Nhà thầu được tạo ở mục Gói thầu và không đổi được phân quyền.')
    refuse('role must be gs, viewer, storekeeper or contractor')
    await expect(createGsUser({ username: 'nt.a', fullName: 'Nhà thầu A', password: 'pw', role: 'contractor' }))
      .rejects.toThrow('Phân quyền không hợp lệ.')
  })

  // supabase-js converts any non-2xx invoke response into a FunctionsHttpError
  // whose own `.message` is a generic "non-2xx status code" -- the function's
  // real `{ error: string }` body only lives on `.context`, the raw Response.
  it('reads the real error message out of a FunctionsHttpError context', async () => {
    const context = new Response(JSON.stringify({ error: 'No stored credential' }), { status: 404 })
    invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(context) })
    await expect(revealPassword('u1')).rejects.toThrow('Tài khoản này chưa có mật khẩu được lưu.')
  })

  it('falls back to a generic Vietnamese message when the context body is not usable JSON', async () => {
    const context = new Response('not json', { status: 500 })
    invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(context) })
    await expect(revealPassword('u1')).rejects.toThrow('Máy chủ từ chối thao tác này. Thử lại sau.')
  })

  it('returns the revealed password', async () => {
    invoke.mockResolvedValue({ data: { password: 's3cret' }, error: null })
    await expect(revealPassword('u1')).resolves.toBe('s3cret')
  })

  it('calls the set-password action with the user id and new password', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    await setPassword('u1', 'newpw')
    expect(invoke).toHaveBeenCalledWith('admin-users', {
      body: { action: 'set-password', userId: 'u1', password: 'newpw' },
    })
  })

  it('calls the deactivate action with the user id', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    await deactivateGsUser('u1')
    expect(invoke).toHaveBeenCalledWith('admin-users', {
      body: { action: 'deactivate', userId: 'u1' },
    })
  })

  it('maps the 0028 account actions onto the function', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    await reactivateUser('u1')
    await renameUser('u1', 'gs.moi')
    await hideUser('u1')
    await unhideUser('u1')
    expect(invoke.mock.calls.map((c) => c[1].body)).toEqual([
      { action: 'reactivate', userId: 'u1' },
      { action: 'rename', userId: 'u1', username: 'gs.moi' },
      { action: 'hide', userId: 'u1' },
      { action: 'unhide', userId: 'u1' },
    ])
  })

  it('maps change_role onto the function, sending only the fields given (NL-04)', async () => {
    invoke.mockResolvedValueOnce({ data: { userId: 'u5', username: 'gs.hai', reactivated: false }, error: null })
    invoke.mockResolvedValueOnce({ data: { employeeId: 'e9' }, error: null })
    expect(await changeRole({ kind: 'employee', id: 'e1', role: 'gs', username: 'gs.hai', password: 'pw', projectId: 'p1' }))
      .toEqual({ userId: 'u5', username: 'gs.hai', reactivated: false })
    expect(await changeRole({ kind: 'account', id: 'u7', role: 'employee' })).toEqual({ employeeId: 'e9' })
    expect(invoke.mock.calls.map((c) => c[1].body)).toEqual([
      { action: 'change_role', kind: 'employee', id: 'e1', role: 'gs', username: 'gs.hai', password: 'pw', projectId: 'p1' },
      { action: 'change_role', kind: 'account', id: 'u7', role: 'employee' },
    ])
  })
})

describe('setMemberships', () => {
  const WORKS = [
    { id: 'w1', project_id: 'p1' }, { id: 'w2', project_id: 'p1' }, { id: 'w3', project_id: 'p2' },
  ]

  it('upserts the memberships and grants exactly the listed works of a restricted project', async () => {
    const pmUpsert = builder()
    const wmInsert = builder()
    from
      .mockImplementationOnce(() => builder({ data: WORKS }))            // works
      .mockImplementationOnce(() => builder({ data: [] }))               // current memberships
      .mockImplementationOnce(() => pmUpsert)                            // upsert memberships
      .mockImplementationOnce(() => builder({ data: [] }))               // held grants
      .mockImplementationOnce(() => wmInsert)                            // insert grants

    await setMemberships('u1', [
      { projectId: 'p1', allWorks: false, workIds: ['w1', 'w3'] },   // w3 is p2's: dropped
      { projectId: 'p2', allWorks: true, workIds: ['w3'] },          // all works: no grant rows
    ])

    expect(pmUpsert.upsert).toHaveBeenCalledWith(
      [
        { project_id: 'p1', user_id: 'u1', all_works: false },
        { project_id: 'p2', user_id: 'u1', all_works: true },
      ],
      { onConflict: 'project_id,user_id' },
    )
    expect(wmInsert.insert).toHaveBeenCalledWith([{ work_id: 'w1', user_id: 'u1' }])
  })

  it('removes a project the account is no longer in, with its work grants', async () => {
    const pmDelete = builder()
    const wmDeleteOrphans = builder()
    const wmDeleteStale = builder()
    from
      .mockImplementationOnce(() => builder({ data: WORKS }))
      .mockImplementationOnce(() => builder({ data: [{ project_id: 'p1' }, { project_id: 'p2' }] }))
      .mockImplementationOnce(() => pmDelete)
      .mockImplementationOnce(() => wmDeleteOrphans)
      .mockImplementationOnce(() => builder())                           // upsert p1
      .mockImplementationOnce(() => builder({ data: [{ work_id: 'w1' }] })) // held: w1 stale now
      .mockImplementationOnce(() => wmDeleteStale)

    await setMemberships('u1', [{ projectId: 'p1', allWorks: true, workIds: [] }])

    expect(pmDelete.delete).toHaveBeenCalled()
    expect(pmDelete.in).toHaveBeenCalledWith('project_id', ['p2'])
    expect(wmDeleteOrphans.in).toHaveBeenCalledWith('work_id', ['w3'])
    expect(wmDeleteStale.in).toHaveBeenCalledWith('work_id', ['w1'])
    expect(from).toHaveBeenCalledTimes(7)
  })
})

describe('listGsUsers', () => {
  it('returns every project a GS can reach, with its work scope', async () => {
    // project_members is many-to-many and always was; the mapper took [0] and
    // threw the rest away, so an account added to a second platform still
    // looked single-project on the only screen that shows it.
    listReads(
      [
        {
          id: 'u1', username: 'gs1', full_name: 'GS Một', active: true, role: 'gs', hidden: false,
          project_members: [
            { project_id: 'p1', all_works: true, projects: { name: 'Bạch Hổ BH-7' } },
            { project_id: 'p2', all_works: false, projects: { name: 'Rạng Đông RD-2' } },
          ],
          work_members: [{ work_id: 'w3' }],
        },
      ],
      [{ id: 'w1', project_id: 'p1' }, { id: 'w3', project_id: 'p2' }, { id: 'w4', project_id: 'p2' }],
    )

    const users = await listGsUsers()

    expect(from).toHaveBeenCalledWith('profiles')
    expect(users).toEqual([
      {
        id: 'u1', username: 'gs1', fullName: 'GS Một', active: true, role: 'gs', hidden: false,
        projects: [
          { id: 'p1', name: 'Bạch Hổ BH-7', allWorks: true, workIds: [], workCount: 1 },
          { id: 'p2', name: 'Rạng Đông RD-2', allWorks: false, workIds: ['w3'], workCount: 2 },
        ],
      },
    ])
  })

  it('leaves hidden accounts out unless asked, and asks the database, not the client', async () => {
    listReads([])
    await listGsUsers()
    const profiles = from.mock.results[0].value as { eq: ReturnType<typeof vi.fn>; in: ReturnType<typeof vi.fn> }
    expect(profiles.in).toHaveBeenCalledWith('role', ['gs', 'viewer', 'storekeeper', 'contractor'])
    expect(profiles.eq).toHaveBeenCalledWith('hidden', false)

    from.mockReset()
    listReads([])
    await listGsUsers(true)
    const all = from.mock.results[0].value as { eq: ReturnType<typeof vi.fn> }
    expect(all.eq).not.toHaveBeenCalled()
  })

  it('lists a Thủ kho account too, with no project (VT-ROLE-1)', async () => {
    listReads([
      { id: 'u9', username: 'kho1', full_name: 'Thủ Kho Một', active: true, role: 'storekeeper', hidden: false, project_members: [], work_members: [] },
    ])

    await expect(listGsUsers()).resolves.toEqual([
      { id: 'u9', username: 'kho1', fullName: 'Thủ Kho Một', active: true, role: 'storekeeper', hidden: false, projects: [] },
    ])
  })

  it('lists a Nhà thầu account too, with no project (GT-ROLE-7)', async () => {
    listReads([
      { id: 'u8', username: 'nt1', full_name: 'Nhà Thầu Một', active: true, role: 'contractor', hidden: false, project_members: [], work_members: [] },
    ])

    await expect(listGsUsers()).resolves.toEqual([
      { id: 'u8', username: 'nt1', fullName: 'Nhà Thầu Một', active: true, role: 'contractor', hidden: false, projects: [] },
    ])
  })

  it('yields an empty list for a GS with no membership, rather than throwing', async () => {
    listReads([
      { id: 'u2', username: 'gs2', full_name: 'GS Hai', active: true, role: 'gs', hidden: false, project_members: [], work_members: [] },
    ])

    await expect(listGsUsers()).resolves.toEqual([
      { id: 'u2', username: 'gs2', fullName: 'GS Hai', active: true, role: 'gs', hidden: false, projects: [] },
    ])
  })

  it('drops a membership whose project row did not come back', async () => {
    // The embed is nullable: a project deleted between the two halves of the
    // read leaves { project_id, projects: null }. A chip labelled "undefined"
    // is worse than one fewer chip.
    listReads([
      {
        id: 'u3', username: 'gs3', full_name: 'GS Ba', active: false, role: 'viewer', hidden: true,
        project_members: [
          { project_id: 'p1', all_works: true, projects: null },
          { project_id: 'p2', all_works: true, projects: { name: 'Rạng Đông RD-2' } },
        ],
        work_members: [],
      },
    ])

    const [user] = await listGsUsers(true)
    expect(user.projects).toEqual([{ id: 'p2', name: 'Rạng Đông RD-2', allWorks: true, workIds: [], workCount: 0 }])
    expect(user.role).toBe('viewer')
    expect(user.hidden).toBe(true)
  })
})

describe('renameAccount (NL-09)', () => {
  it('writes the trimmed full name onto the profile, under the admin RLS policy', async () => {
    const b = builder({ data: [{ id: 'u7' }] })
    from.mockReturnValue(b)
    await renameAccount('u7', '  GS Một Mới ')
    expect(from).toHaveBeenCalledWith('profiles')
    expect(b.update).toHaveBeenCalledWith({ full_name: 'GS Một Mới' })
    expect(b.eq).toHaveBeenCalledWith('id', 'u7')
    expect(b.select).toHaveBeenCalledWith('id')
  })

  it('refuses an update that touched no row, instead of reporting success (M4)', async () => {
    from.mockReturnValue(builder({ data: [] }))
    await expect(renameAccount('u7', 'GS Một Mới')).rejects.toThrow('Không đổi được họ tên: tài khoản không còn, hoặc anh không có quyền sửa.')
  })

  it('refuses an empty name without writing', async () => {
    await expect(renameAccount('u7', '   ')).rejects.toThrow('Họ tên không được để trống.')
    expect(from).not.toHaveBeenCalled()
  })

  it('says in Vietnamese who already holds the name when the database refuses it (0037)', async () => {
    from.mockReturnValue(builder({ error: { code: 'PPDUP', message: 'duplicate_person_name: x', details: 'employee' } }))
    await expect(renameAccount('u7', 'Lê Văn A')).rejects.toThrow(/Lê Văn A/)
  })
})
