import type { CategoryValue } from '../../components/categoryTone'
import type { KeyFact } from '../../components/KeyFacts'
import type { AccountRole, GsUser, StaffRole } from '../../lib/adminApi'
import type { Employee } from '../../lib/employeesApi'
import { nameTakenMessage, personNameKey } from '../../lib/personName'
import { matchesSearch } from '../../lib/search'

/**
 * Nhân lực (NL-01): GS/Visitor accounts and employees as one list. The two
 * tables stay what they are -- an account signs in, an employee is a name the
 * foreman picks -- and this file is how the screen lays them side by side.
 */

/**
 * The Phân quyền badge; the database keeps `viewer` for Visitor, `storekeeper`
 * for Thủ kho and `contractor` for Nhà thầu.
 */
export const ROLE_LABEL = {
  employee: 'Nhân viên',
  gs: 'GS',
  viewer: 'Visitor',
  storekeeper: 'Thủ kho',
  contractor: 'Nhà thầu',
} as const satisfies Record<StaffRole, CategoryValue<'role'>>

/**
 * What each Phân quyền means, in one sentence: the create dialog's helper and
 * the list's Quy tắc áp dụng read these same strings (owner, NL-02).
 */
export const ROLE_DESCRIPTION: Record<StaffRole, string> = {
  employee: 'Nhân viên không đăng nhập và được GS chọn làm nhóm trưởng hoặc thợ chính khi ghi tiến độ.',
  gs: 'GS đăng nhập trên máy tính bảng và ghi tiến độ ở các dự án được gán.',
  viewer: 'Visitor đăng nhập, xem mọi dự án và mọi công việc, tải được báo cáo nhưng không ghi được gì.',
  storekeeper: 'Thủ kho đăng nhập để nhập kho, cấp phát và nhận hoàn trả vật tư.',
  contractor: 'Nhà thầu đăng nhập để cập nhật tiến độ các gói thầu được giao.',
}

/** What a Nhà thầu account covers, where a GS names its projects (GT-ROLE-7): its packages, kept by Gói thầu. */
export const CONTRACTOR_SCOPE = 'Gói thầu được giao'

export type StaffStatus = CategoryValue<'accountStatus'> | CategoryValue<'employeeStatus'>

interface RowBase {
  /** `kind:id`: the two tables' ids never meet, but the key must not depend on it. */
  key: string
  id: string
  fullName: string
  status: StaffStatus
}

export type StaffRow =
  | (RowBase & { kind: 'account'; role: AccountRole; status: CategoryValue<'accountStatus'>; account: GsUser })
  | (RowBase & { kind: 'employee'; role: 'employee'; status: CategoryValue<'employeeStatus'>; employee: Employee })

const statusOfAccount = (a: GsUser): CategoryValue<'accountStatus'> => (a.hidden ? 'Đã ẩn' : a.active ? 'Đang dùng' : 'Đã khoá')

/**
 * The list's role order (NL-08): the accounts that sign in first, GS before
 * Visitor before Thủ kho before Nhà thầu, then the roster.
 */
const ROLE_ORDER: Record<StaffRole, number> = { gs: 0, viewer: 1, storekeeper: 2, contractor: 3, employee: 4 }

/** Both lists, one row per person: GS, Visitor, Thủ kho, Nhà thầu, then Nhân viên, each by full name in Vietnamese order (NL-08). */
export function buildRows(accounts: GsUser[], employees: Employee[]): StaffRow[] {
  const rows: StaffRow[] = [
    ...accounts.map((a): StaffRow => ({
      key: `account:${a.id}`, kind: 'account', id: a.id, fullName: a.fullName, role: a.role,
      status: statusOfAccount(a), account: a,
    })),
    ...employees.map((e): StaffRow => ({
      key: `employee:${e.id}`, kind: 'employee', id: e.id, fullName: e.fullName, role: 'employee',
      status: e.active ? 'Đang làm' : 'Đã nghỉ', employee: e,
    })),
  ]
  return rows.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]
    || a.fullName.localeCompare(b.fullName, 'vi')
    || a.key.localeCompare(b.key))
}

/** `listed`: everyone but hidden accounts and retired employees -- the default. */
export type StatusFilter = 'listed' | 'all' | StaffStatus
export type RoleFilter = 'all' | StaffRole

export interface StaffFilters {
  query: string
  role: RoleFilter
  status: StatusFilter
}

export const DEFAULT_FILTERS: StaffFilters = { query: '', role: 'all', status: 'listed' }

export const ROLE_OPTIONS: { value: RoleFilter; label: string }[] = [
  { value: 'all', label: 'Tất cả phân quyền' },
  { value: 'employee', label: ROLE_LABEL.employee },
  { value: 'gs', label: ROLE_LABEL.gs },
  { value: 'viewer', label: ROLE_LABEL.viewer },
  { value: 'storekeeper', label: ROLE_LABEL.storekeeper },
  { value: 'contractor', label: ROLE_LABEL.contractor },
]

export const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'listed', label: 'Trừ đã ẩn, đã nghỉ' },
  { value: 'all', label: 'Tất cả trạng thái' },
  { value: 'Đang dùng', label: 'Đang dùng' },
  { value: 'Đang làm', label: 'Đang làm' },
  { value: 'Đã khoá', label: 'Đã khoá' },
  { value: 'Đã nghỉ', label: 'Đã nghỉ' },
  { value: 'Đã ẩn', label: 'Đã ẩn' },
]

const OUT_OF_LIST: StaffStatus[] = ['Đã ẩn', 'Đã nghỉ']

export function filterRows(rows: StaffRow[], f: StaffFilters): StaffRow[] {
  return rows.filter((r) => {
    if (f.role !== 'all' && r.role !== f.role) return false
    if (f.status === 'listed' && OUT_OF_LIST.includes(r.status)) return false
    if (f.status !== 'listed' && f.status !== 'all' && r.status !== f.status) return false
    return matchesSearch(r.fullName, f.query) || (r.kind === 'account' && matchesSearch(r.account.username, f.query))
  })
}

export const isFiltered = (f: StaffFilters) =>
  f.query.trim() !== '' || f.role !== DEFAULT_FILTERS.role || f.status !== DEFAULT_FILTERS.status

/** The facts beside the title (HLT-01): what is on screen, or how much of the whole a filter kept. */
export function countFacts(all: StaffRow[], shown: StaffRow[], filtered: boolean): KeyFact[] {
  if (filtered) return [{ value: `${shown.length}/${all.length}`, label: 'dòng khớp bộ lọc' }]
  const accounts = shown.filter((r) => r.kind === 'account').length
  return [{ value: accounts, label: 'tài khoản' }, { value: shown.length - accounts, label: 'nhân viên' }]
}

/**
 * The inline error for a name the database would refuse (0037), or null. An
 * account's name may match no other account, hidden included, and no
 * employee; an employee's may match no employee and no visible account. The
 * database decides; this only says it before the round trip.
 */
export function nameClash(rows: StaffRow[], name: string, target: 'employee' | 'account', exceptKey?: string): string | null {
  const key = personNameKey(name)
  if (key === '') return null
  const same = rows.filter((r) => r.key !== exceptKey && personNameKey(r.fullName) === key)
  // The name as the list stores it, as Hiện lại says it, not as typed (NL-10).
  const employees = same.filter((r) => r.kind === 'employee')
  if (employees.length > 0) {
    const active = employees.find((r) => r.status === 'Đang làm')
    return nameTakenMessage((active ?? employees[0]).fullName, active ? 'employee' : 'retired_employee')
  }
  const accounts = same.filter((r) => r.kind === 'account')
  const visible = accounts.filter((r) => r.status !== 'Đã ẩn')
  if (visible.length > 0) return nameTakenMessage(visible[0].fullName, 'account')
  // A hidden account blocks a new account, never an employee (0037, A1).
  return target === 'account' && accounts.length > 0 ? nameTakenMessage(accounts[0].fullName, 'hidden_account') : null
}

/** A login already taken by any account on the list, hidden ones included. */
export function loginClash(rows: StaffRow[], username: string): string | null {
  const wanted = username.trim().toLowerCase()
  return rows.some((r) => r.kind === 'account' && r.account.username === wanted)
    ? 'Tên đăng nhập này đã có người dùng'
    : null
}

/**
 * The hidden account an employee of this name re-opens when made GS/Visitor
 * (A1). Never a Nhà thầu: admin-users does not re-open one (R-ROLECHG).
 */
export function parkedAccountFor(rows: StaffRow[], name: string): GsUser | null {
  const key = personNameKey(name)
  const row = rows.find((r) => r.kind === 'account' && r.account.hidden && r.account.role !== 'contractor'
    && personNameKey(r.fullName) === key)
  return row?.kind === 'account' ? row.account : null
}
