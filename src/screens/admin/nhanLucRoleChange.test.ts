import { describe, expect, it } from 'vitest'
import { CONTRACTOR_ROLE_LOCKED_TEXT, serverMessage, type GsUser } from '../../lib/adminApi'
import type { Employee } from '../../lib/employeesApi'
import { expectConsequenceItem } from '../../test/copy'
import { buildRows, type StaffRow } from './nhanLuc'
import { planRoleChange } from './nhanLucRoleChange'

const account = (over: Partial<GsUser>): GsUser => ({
  id: 'u1', username: 'gs1', fullName: 'GS Một', active: true, role: 'gs', hidden: false, projects: [], ...over,
})
const employee = (over: Partial<Employee>): Employee => ({ id: 'e1', fullName: 'Lê Văn A', active: true, ...over })

const P1 = { id: 'p1', name: 'Bạch Hổ', allWorks: true, workIds: [], workCount: 2 }
const ROWS = buildRows(
  [
    account({ id: 'u-gs', username: 'gs.mot', fullName: 'GS Một', projects: [P1] }),
    account({ id: 'u-view', username: 'sep.mot', fullName: 'Sếp Một', role: 'viewer', projects: [P1] }),
    account({ id: 'u-kho', username: 'kho.mot', fullName: 'Kho Một', role: 'storekeeper' }),
  ],
  [employee({ id: 'e-hai', fullName: 'Cao Minh Hải' })],
)
const PROJECTS = [{ value: 'p1', label: 'Bạch Hổ' }, { value: 'p2', label: 'Rạng Đông' }]
const row = (key: string): StaffRow => ROWS.find((r) => r.key === key)!

describe('planRoleChange: Nhà thầu (R-ROLECHG)', () => {
  const contractor = buildRows([account({ id: 'u-nt', username: 'nt.mot', fullName: 'Nhà Thầu Một', role: 'contractor' })], [])

  it.each(['gs', 'viewer', 'storekeeper', 'employee'] as const)('plans no change of a Nhà thầu into %s', (role) => {
    expect(() => planRoleChange(contractor[0], contractor, PROJECTS, { role, projectId: 'p1' }))
      .toThrow('Tài khoản Nhà thầu được tạo ở mục Gói thầu và không đổi được phân quyền.')
  })

  it('says it in the words the Edge Function\'s refusal is shown in, from one constant', () => {
    expect(CONTRACTOR_ROLE_LOCKED_TEXT)
      .toBe(serverMessage('Contractor accounts are created in Goi thau and their role cannot be changed'))
    expect(() => planRoleChange(contractor[0], contractor, PROJECTS, { role: 'gs' })).toThrow(CONTRACTOR_ROLE_LOCKED_TEXT)
  })

  it.each(['account:u-gs', 'employee:e-hai'])('plans no change of %s into a Nhà thầu', (key) => {
    expect(() => planRoleChange(row(key), ROWS, PROJECTS, { role: 'contractor', username: 'nt.a', password: 'x' }))
      .toThrow('Tài khoản Nhà thầu được tạo ở mục Gói thầu và không đổi được phân quyền.')
  })
})

describe('planRoleChange: Thủ kho (VT-ROLE-1, VT-ROLE-4)', () => {
  it.each([
    ['account:u-gs', 'gs.mot'],
    ['account:u-view', 'sep.mot'],
  ])('turns %s into a Thủ kho with no project and no GS text', (key, username) => {
    const { request, confirmation } = planRoleChange(row(key), ROWS, PROJECTS, { role: 'storekeeper', projectId: 'p2' })
    expect(request).toEqual({ kind: 'account', id: row(key).id, role: 'storekeeper' })
    expect(confirmation.title).toBe(`Đổi ${username} thành Thủ kho?`)
    expect(confirmation.description).toBe('Phân quyền của tài khoản đổi thành Thủ kho:')
    expect(confirmation.items).toHaveLength(1)
    expect(confirmation.consequences).toEqual([
      'Nhập kho, cấp phát và nhận hoàn trả vật tư',
      'Không xem được tiến độ sơn và Piping nữa',
      'Gỡ khỏi các dự án đã gán',
    ])
    const text = JSON.stringify(confirmation)
    expect(text).not.toMatch(/thành GS|ghi được tiến độ ở các dự án|Visitor/)
    confirmation.consequences.forEach(expectConsequenceItem)
  })

  it('makes an employee a Thủ kho with a login and a password, and no project', () => {
    const { request, confirmation } = planRoleChange(row('employee:e-hai'), ROWS, PROJECTS, {
      role: 'storekeeper', username: ' Kho.Hai ', password: 'pw', projectId: 'p2',
    })
    expect(request).toEqual({ kind: 'employee', id: 'e-hai', role: 'storekeeper', username: 'kho.hai', password: 'pw' })
    expect(confirmation.title).toBe('Đổi Cao Minh Hải thành Thủ kho?')
    expect(confirmation.items).toEqual([{ label: 'Tài khoản mới kho.hai', meta: 'Kho vật tư' }])
  })

  it('needs a project to turn a Thủ kho into a GS, and says it stops writing Vật tư', () => {
    const { request, confirmation } = planRoleChange(row('account:u-kho'), ROWS, PROJECTS, { role: 'gs', projectId: 'p2' })
    expect(request).toEqual({ kind: 'account', id: 'u-kho', role: 'gs', projectId: 'p2' })
    expect(confirmation.items).toEqual([{ label: 'Rạng Đông', meta: 'mới gán' }])
    expect(confirmation.consequences).toContain('Không ghi được vật tư nữa')
    expect(confirmation.consequences).not.toContain('Không còn xem được dự án ngoài các dự án trên')
  })

  it('turns a Thủ kho into a Visitor without saying it stops recording progress it never recorded', () => {
    const { request, confirmation } = planRoleChange(row('account:u-kho'), ROWS, PROJECTS, { role: 'viewer' })
    expect(request).toEqual({ kind: 'account', id: 'u-kho', role: 'viewer' })
    expect(confirmation.consequences).toEqual([
      'Xem được mọi dự án và công việc',
      'Không ghi được vật tư nữa',
      'Dự án đã gán được giữ lại, không dùng khi là Visitor',
    ])
  })

  it('tells the admin a Thủ kho made an employee stops recording Vật tư and comes back as the same account', () => {
    const { confirmation } = planRoleChange(row('account:u-kho'), ROWS, PROJECTS, { role: 'employee' })
    expect(confirmation.consequences).toContain('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi vật tư')
    expect(confirmation.consequences).not.toContain('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi tiến độ')
    expect(confirmation.consequences).toContain('Đổi lại thành GS, Visitor hoặc Thủ kho là mở lại đúng tài khoản này')
    expect(planRoleChange(row('account:u-gs'), ROWS, PROJECTS, { role: 'employee' }).confirmation.consequences)
      .toContain('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi tiến độ')
  })

  it('keeps the GS and Visitor texts as they were', () => {
    expect(planRoleChange(row('account:u-view'), ROWS, PROJECTS, { role: 'gs', projectId: 'p2' }).confirmation.consequences)
      .toContain('Không còn xem được dự án ngoài các dự án trên')
    expect(planRoleChange(row('account:u-gs'), ROWS, PROJECTS, { role: 'viewer' }).confirmation.consequences)
      .toContain('Không ghi được tiến độ nữa')
  })
})
