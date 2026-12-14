import { describe, expect, it } from 'vitest'
import type { GsUser } from '../../lib/adminApi'
import type { Employee } from '../../lib/employeesApi'
import { CATEGORY_TONE } from '../../components/categoryTone'
import {
  DEFAULT_FILTERS, ROLE_DESCRIPTION, ROLE_LABEL, ROLE_OPTIONS, buildRows, countFacts, filterRows, isFiltered,
  loginClash, nameClash, parkedAccountFor,
} from './nhanLuc'
import { ROLE_RADIOS } from './nhanLucForm'
import { expectHelperText } from '../../test/copy'

const account = (over: Partial<GsUser>): GsUser => ({
  id: 'u1', username: 'gs1', fullName: 'GS Một', active: true, role: 'gs', hidden: false, projects: [], ...over,
})
const employee = (over: Partial<Employee>): Employee => ({ id: 'e1', fullName: 'Lê Văn A', active: true, ...over })

const ACCOUNTS = [
  account({ id: 'u1', username: 'gs.bich', fullName: 'Bích Trần' }),
  account({ id: 'u2', username: 'sep.an', fullName: 'Ân Lê', role: 'viewer', active: false }),
  account({ id: 'u3', username: 'lan.cu', fullName: 'Trần Thị Lan', role: 'viewer', active: false, hidden: true }),
]
const EMPLOYEES = [
  employee({ id: 'e1', fullName: 'Đoàn Công Linh' }),
  employee({ id: 'e2', fullName: 'An Nguyễn', active: false }),
  employee({ id: 'e3', fullName: 'trần thị lan' }),
]

describe('buildRows (NL-01)', () => {
  it('lists GS, then Visitor, then Nhân viên, each by name in Vietnamese order (NL-08)', () => {
    const rows = buildRows(ACCOUNTS, EMPLOYEES)
    expect(rows.map((r) => r.key)).toEqual(['account:u1', 'account:u2', 'account:u3', 'employee:e2', 'employee:e1', 'employee:e3'])
    expect(rows.map((r) => r.fullName)).toEqual(['Bích Trần', 'Ân Lê', 'Trần Thị Lan', 'An Nguyễn', 'Đoàn Công Linh', 'trần thị lan'])
  })

  it('keeps the role order however the two lists arrive, a Visitor named A after a GS named Z (NL-08)', () => {
    const rows = buildRows(
      [account({ id: 'v', fullName: 'An Visitor', role: 'viewer' }), account({ id: 'g', fullName: 'Zung GS' })],
      [employee({ id: 'a', fullName: 'Ánh Nhân' })],
    )
    expect(rows.map((r) => r.role)).toEqual(['gs', 'viewer', 'employee'])
  })

  it('lists a Thủ kho after Visitor and before Nhân viên (VT-ROLE-1)', () => {
    const rows = buildRows(
      [account({ id: 'k', fullName: 'An Kho', role: 'storekeeper' }), account({ id: 'v', fullName: 'Zung Visitor', role: 'viewer' }), account({ id: 'g', fullName: 'Zung GS' })],
      [employee({ id: 'a', fullName: 'Ánh Nhân' })],
    )
    expect(rows.map((r) => r.role)).toEqual(['gs', 'viewer', 'storekeeper', 'employee'])
  })

  it('lists a Nhà thầu after Thủ kho and before Nhân viên (GT-ROLE-7)', () => {
    const rows = buildRows(
      [account({ id: 'n', fullName: 'An Nhà thầu', role: 'contractor' }), account({ id: 'k', fullName: 'Zung Kho', role: 'storekeeper' }), account({ id: 'g', fullName: 'Zung GS' })],
      [employee({ id: 'a', fullName: 'Ánh Nhân' })],
    )
    expect(rows.map((r) => r.role)).toEqual(['gs', 'storekeeper', 'contractor', 'employee'])
  })

  it('gives each row its Phân quyền and its Trạng thái', () => {
    const byKey = Object.fromEntries(buildRows(ACCOUNTS, EMPLOYEES).map((r) => [r.key, [r.role, r.status]]))
    expect(byKey).toEqual({
      'account:u1': ['gs', 'Đang dùng'],
      'account:u2': ['viewer', 'Đã khoá'],
      'account:u3': ['viewer', 'Đã ẩn'],
      'employee:e1': ['employee', 'Đang làm'],
      'employee:e2': ['employee', 'Đã nghỉ'],
      'employee:e3': ['employee', 'Đang làm'],
    })
  })
})

describe('filterRows (NL-01, FLT-02)', () => {
  const rows = buildRows(ACCOUNTS, EMPLOYEES)
  const keys = (f: Partial<typeof DEFAULT_FILTERS>) => filterRows(rows, { ...DEFAULT_FILTERS, ...f }).map((r) => r.key)

  it('leaves hidden accounts and retired employees out by default', () => {
    expect(keys({})).toEqual(['account:u1', 'account:u2', 'employee:e1', 'employee:e3'])
  })

  it('shows every row on Tất cả trạng thái, and one status on its own', () => {
    expect(keys({ status: 'all' })).toHaveLength(6)
    expect(keys({ status: 'Đã ẩn' })).toEqual(['account:u3'])
    expect(keys({ status: 'Đã nghỉ' })).toEqual(['employee:e2'])
    expect(keys({ status: 'Đã khoá' })).toEqual(['account:u2'])
  })

  it('narrows by Phân quyền', () => {
    expect(keys({ role: 'employee' })).toEqual(['employee:e1', 'employee:e3'])
    expect(keys({ role: 'viewer', status: 'all' })).toEqual(['account:u2', 'account:u3'])
  })

  it('searches the name and the login, ignoring case and tones', () => {
    expect(keys({ query: 'doan cong' })).toEqual(['employee:e1'])
    expect(keys({ query: 'SEP.' })).toEqual(['account:u2'])
    expect(keys({ query: '  ' })).toHaveLength(4)
  })

  it('knows when the applied filters are the defaults', () => {
    expect(isFiltered(DEFAULT_FILTERS)).toBe(false)
    expect(isFiltered({ ...DEFAULT_FILTERS, query: ' ' })).toBe(false)
    expect(isFiltered({ ...DEFAULT_FILTERS, role: 'gs' })).toBe(true)
  })
})

describe('countFacts (HLT-01)', () => {
  const rows = buildRows(ACCOUNTS, EMPLOYEES)

  it('counts the accounts and employees on screen', () => {
    expect(countFacts(rows, filterRows(rows, DEFAULT_FILTERS), false)).toEqual([
      { value: 2, label: 'tài khoản' },
      { value: 2, label: 'nhân viên' },
    ])
  })

  it('says how many of the whole list a filter kept', () => {
    expect(countFacts(rows, filterRows(rows, { ...DEFAULT_FILTERS, role: 'gs' }), true))
      .toEqual([{ value: '1/6', label: 'dòng khớp bộ lọc' }])
  })
})

describe('one person, one row (NL-02, 0037)', () => {
  const rows = buildRows(ACCOUNTS, EMPLOYEES)

  // The name quoted is the one stored, as Hiện lại says it, not as typed (NL-10).
  it('refuses a new employee named like an employee or a visible account', () => {
    expect(nameClash(rows, ' ĐOÀN CÔNG LINH ', 'employee')).toBe('Đã có nhân viên tên "Đoàn Công Linh".')
    expect(nameClash(rows, 'bích trần', 'employee')).toBe('Đã có tài khoản GS/Visitor/Thủ kho/Nhà thầu tên "Bích Trần".')
    expect(nameClash(rows, 'Nguyễn Mới', 'employee')).toBeNull()
  })

  it('lets an employee share the name of a hidden account, as the database does (A1)', () => {
    expect(nameClash(rows.filter((r) => r.key !== 'employee:e3'), 'Trần Thị Lan', 'employee')).toBeNull()
  })

  it('refuses a new account named like any account, hidden included, or an employee', () => {
    expect(nameClash(rows, 'Trần thị Lan', 'account')).toBe('Đã có nhân viên tên "trần thị lan".')
    expect(nameClash(rows.filter((r) => r.kind === 'account'), 'Trần thị Lan', 'account'))
      .toBe('Đã có tài khoản GS/Visitor/Thủ kho/Nhà thầu tên "Trần Thị Lan" (đã ẩn; chọn Trạng thái «Đã ẩn» để thấy).')
    expect(nameClash(rows, '  an nguyễn ', 'account'))
      .toBe('Đã có nhân viên tên "An Nguyễn" (đã nghỉ; chọn Trạng thái «Đã nghỉ» để thấy).')
  })

  it('does not count the row being renamed against itself', () => {
    expect(nameClash(rows, 'Đoàn Công Linh', 'employee', 'employee:e1')).toBeNull()
  })

  it('refuses a login already taken, hidden accounts included', () => {
    expect(loginClash(rows, ' LAN.CU ')).toBe('Tên đăng nhập này đã có người dùng')
    expect(loginClash(rows, 'moi.tinh')).toBeNull()
  })

  it('finds the hidden account an employee would re-open', () => {
    expect(parkedAccountFor(rows, ' TRẦN THỊ LAN')?.id).toBe('u3')
    expect(parkedAccountFor(rows, 'Bích Trần')).toBeNull()
  })

  it('never offers a hidden Nhà thầu for an employee to re-open, as the server never re-opens one (R-ROLECHG)', () => {
    const withContractor = buildRows(
      [account({ id: 'n', username: 'nt.cu', fullName: 'Ngô Thầu', role: 'contractor', active: false, hidden: true })],
      [],
    )
    expect(parkedAccountFor(withContractor, 'ngô thầu')).toBeNull()
  })
})

describe('role texts', () => {
  it('labels the five roles as the badge does', () => {
    expect(ROLE_LABEL).toEqual({ employee: 'Nhân viên', gs: 'GS', viewer: 'Visitor', storekeeper: 'Thủ kho', contractor: 'Nhà thầu' })
  })

  it('gives Nhà thầu its own badge tone and filter option, and no create or change radio (GT-ROLE-7, R-ROLECHG)', () => {
    expect(CATEGORY_TONE.role['Nhà thầu']).toBe('gold')
    expect(ROLE_OPTIONS.map((o) => o.label)).toEqual(['Tất cả phân quyền', 'Nhân viên', 'GS', 'Visitor', 'Thủ kho', 'Nhà thầu'])
    expect(ROLE_RADIOS.map((r) => r.value)).not.toContain('contractor')
    expect(ROLE_DESCRIPTION.contractor).toBe('Nhà thầu đăng nhập để cập nhật tiến độ các gói thầu được giao.')
  })

  it('gives Thủ kho its own badge tone, and offers it in the filter and the dialogs (VT-ROLE-1)', () => {
    expect(CATEGORY_TONE.role['Thủ kho']).toBe('warn')
    expect(ROLE_OPTIONS.map((o) => o.label)).toEqual(['Tất cả phân quyền', 'Nhân viên', 'GS', 'Visitor', 'Thủ kho', 'Nhà thầu'])
    expect(ROLE_RADIOS).toEqual([
      { value: 'employee', label: 'Nhân viên' },
      { value: 'gs', label: 'GS' },
      { value: 'viewer', label: 'Visitor' },
      { value: 'storekeeper', label: 'Thủ kho' },
    ])
    expect(ROLE_DESCRIPTION.storekeeper).toBe('Thủ kho đăng nhập để nhập kho, cấp phát và nhận hoàn trả vật tư.')
  })

  it('describes each role in one sentence, the same wherever it is shown', () => {
    for (const text of Object.values(ROLE_DESCRIPTION)) {
      expect(text).toMatch(/^[^.]+\.$/)
    }
    // Helper text (RUL-01): no second clause after a semicolon.
    expectHelperText(Object.values(ROLE_DESCRIPTION))
  })
})
