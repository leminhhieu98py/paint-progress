import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme as antdTheme } from 'antd'
import { SEARCH_DEBOUNCE_MS } from '../../components/useDebouncedValue'
import { renderApp } from '../../test/renderApp'
import { palette } from '../../theme'
import { NhanLucScreen } from './NhanLucScreen'
import { expectLeft } from '../../test/alignment'
import { weightOf } from '../../test/typography'
import { consequenceItems, expectHelperText, expectNoSpecIds, keyFactTexts, pageSubtitle, ruleTexts } from '../../test/copy'
import { chooseOption, optionTitles } from '../../test/select'

const listGsUsers = vi.fn()
const revealPassword = vi.fn()
const setPassword = vi.fn()
const deactivateGsUser = vi.fn()
const createGsUser = vi.fn()
const reactivateUser = vi.fn()
const renameUser = vi.fn()
const renameAccount = vi.fn()
const hideUser = vi.fn()
const unhideUser = vi.fn()
const setMemberships = vi.fn()
const changeRole = vi.fn()
const listProjectNames = vi.fn()
const listWorks = vi.fn()
const listEmployees = vi.fn()
const createEmployee = vi.fn()
const updateEmployee = vi.fn()
const buildEmployeesXlsx = vi.fn()
const downloadWorkbook = vi.fn()

vi.mock('../../lib/adminApi', () => ({
  listGsUsers: (includeHidden?: boolean) => listGsUsers(includeHidden),
  revealPassword: (id: string) => revealPassword(id),
  createGsUser: (input: unknown) => createGsUser(input),
  setPassword: (id: string, pw: string) => setPassword(id, pw),
  deactivateGsUser: (id: string) => deactivateGsUser(id),
  reactivateUser: (id: string) => reactivateUser(id),
  renameUser: (id: string, name: string) => renameUser(id, name),
  renameAccount: (id: string, name: string) => renameAccount(id, name),
  hideUser: (id: string) => hideUser(id),
  unhideUser: (id: string) => unhideUser(id),
  setMemberships: (id: string, rows: unknown) => setMemberships(id, rows),
  changeRole: (input: unknown) => changeRole(input),
}))

vi.mock('../../lib/employeesApi', () => ({
  listEmployees: (includeRetired: boolean) => listEmployees(includeRetired),
  createEmployee: (name: string) => createEmployee(name),
  updateEmployee: (id: string, fields: unknown) => updateEmployee(id, fields),
}))

vi.mock('../../lib/employeesXlsx', () => ({
  buildEmployeesXlsx: (rows: unknown) => buildEmployeesXlsx(rows),
  employeesFileName: (today: string) => `nhan-vien-${today}.xlsx`,
}))

vi.mock('../../lib/projectReport', () => ({
  downloadWorkbook: (blob: unknown, name: string) => downloadWorkbook(blob, name),
}))

vi.mock('../../lib/projectsApi', () => ({
  listProjectNames: (o?: unknown) => listProjectNames(o),
}))

vi.mock('../../lib/worksApi', () => ({
  listWorks: (projectId: string) => listWorks(projectId),
}))

vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({
    profile: { id: 'a1', username: 'admin.linh', fullName: 'Nguyễn Thị Linh', role: 'admin', active: true },
  }),
}))

/** A membership as listGsUsers returns it since 0028: every work, unless said otherwise. */
const member = (id: string, name: string, over: Partial<{ allWorks: boolean; workIds: string[]; workCount: number }> = {}) =>
  ({ id, name, allWorks: true, workIds: [], workCount: 2, ...over })

const account = (over: Record<string, unknown>) => ({
  id: 'u7', username: 'gs1', fullName: 'GS Một', active: true, role: 'gs', hidden: false, projects: [], ...over,
})

// Ids deliberately do not coincide with the rows' positions: per-row state
// keyed by index instead of id would show up here.
const ACCOUNTS = [
  account({ id: 'u7', username: 'gs1', fullName: 'GS Một', role: 'gs', projects: [member('p1', 'BB1')] }),
  account({ id: 'u9', username: 'gs2', fullName: 'GS Hai', role: 'viewer', projects: [member('p2', 'BB2')] }),
]
const EMPLOYEES = [
  { id: 'e1', fullName: 'Lê Văn A', active: true },
  { id: 'e2', fullName: 'Trần Thị B', active: false },
]
const PROJECTS = [{ id: 'p1', name: 'BB1', code: 'BB1', active: true }, { id: 'p2', name: 'BB2', code: 'BB2', active: true }]

const renderScreen = () => renderApp(<NhanLucScreen />)
/** The table row of the person with this name. */
const rowOf = (name: string) =>
  screen.getAllByText(name).map((el) => el.closest('tr.ant-table-row')).find(Boolean) as HTMLElement
/** The row's Sửa dialog (NL-09), open. */
const openEdit = async (name: string) => {
  await userEvent.click(within(rowOf(name)).getByRole('button', { name: 'Sửa' }))
  return screen.findByRole('dialog', { name: `Sửa · ${name}` })
}
const bar = () => screen.getByRole('search', { name: 'Bộ lọc' })
const search = () => within(bar()).getByRole('textbox', { name: 'Tìm nhân lực' })
/** The names on screen, in order. */
const shownNames = () =>
  [...document.querySelectorAll('.ant-table-tbody .ant-table-row')].map((tr) => tr.querySelector('td div > div')?.textContent)
/** The validation messages a form shows, in order. */
const errorsIn = (root: HTMLElement) =>
  [...root.querySelectorAll('.ant-form-item-explain-error')].map((e) => e.textContent)

beforeEach(() => {
  for (const m of [
    listGsUsers, revealPassword, setPassword, deactivateGsUser, createGsUser, reactivateUser, renameUser, renameAccount,
    hideUser, unhideUser, setMemberships, changeRole, listProjectNames, listWorks, listEmployees,
    createEmployee, updateEmployee, buildEmployeesXlsx, downloadWorkbook,
  ]) {
    m.mockReset()
    m.mockResolvedValue(undefined)
  }
  listGsUsers.mockResolvedValue(ACCOUNTS)
  listEmployees.mockResolvedValue(EMPLOYEES)
  listProjectNames.mockResolvedValue([])
  listWorks.mockResolvedValue([])
  createGsUser.mockResolvedValue('u-new')
  createEmployee.mockResolvedValue('e9')
  buildEmployeesXlsx.mockResolvedValue(new Blob(['x']))
})

describe('NhanLucScreen — one list (NL-01)', () => {
  it('lists accounts and employees together, by name, with hidden accounts and retired employees behind the filter', async () => {
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Nhân lực' })).toBeInTheDocument()
    await screen.findByText('gs1')
    expect(listGsUsers).toHaveBeenCalledWith(true)
    expect(listEmployees).toHaveBeenCalledWith(true)
    expect(shownNames()).toEqual(['GS Một', 'GS Hai', 'Lê Văn A'])
    expect(screen.queryByText('Trần Thị B')).toBeNull()
  })

  it('counts what is on screen beside the title as KeyFacts, with no subtitle line (HLT-01)', async () => {
    listEmployees.mockReturnValue(new Promise(() => {}))
    const { unmount } = renderScreen()
    // Nothing yet, and no line held under the title: the facts sit on its line.
    expect(keyFactTexts()).toEqual([])
    expect(pageSubtitle()).toBeNull()
    unmount()

    listEmployees.mockResolvedValue(EMPLOYEES)
    renderScreen()
    await screen.findByText('gs1')
    const titleLine = screen.getByRole('heading', { level: 1, name: 'Nhân lực' }).parentElement as HTMLElement
    expect(keyFactTexts(titleLine)).toEqual(['2 tài khoản', '1 nhân viên'])
    expect(pageSubtitle()).toBeNull()
  })

  it('names each row\'s Phân quyền, and puts "-" where an employee has no data', async () => {
    renderScreen()
    await screen.findByText('gs1')
    expect(within(rowOf('GS Một')).getByText('GS')).toBeInTheDocument()
    expect(within(rowOf('GS Một')).queryByRole('button', { name: 'Phân quyền' })).toBeNull()
    expect(within(rowOf('GS Hai')).getByText('Visitor')).toBeInTheDocument()
    const employee = rowOf('Lê Văn A')
    expect(within(employee).getByText('Nhân viên')).toBeInTheDocument()
    // The badge says what the role means, in the dialogs' own words (NL-01 amendment).
    await userEvent.hover(within(rowOf('GS Một')).getByText('GS'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('GS đăng nhập trên máy tính bảng và ghi tiến độ ở các dự án được gán.')
    expect(within(employee).getAllByText('-')).toHaveLength(2)
    expect(within(employee).getByText('Đang làm')).toBeInTheDocument()
  })

  it('shows the spinner alone while the list is read, never «Chưa có ai trong danh sách» under it', async () => {
    listEmployees.mockReturnValue(new Promise(() => {}))
    renderScreen()
    await waitFor(() => expect(document.querySelector('.ant-spin-spinning')).not.toBeNull())
    expect(screen.queryByText(/Chưa có ai trong danh sách/)).toBeNull()
  })

  it('shows either read failing as an error with a retry', async () => {
    listEmployees.mockRejectedValueOnce(new Error('mất kết nối'))
    renderScreen()
    expect(await screen.findByText('mất kết nối')).toBeInTheDocument()
    expect(screen.getByText('Không tải được danh sách nhân lực')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('Lê Văn A')).toBeInTheDocument()
  })

  it('shows a failed account read too', async () => {
    listGsUsers.mockRejectedValueOnce(new Error('hết hạn phiên'))
    renderScreen()
    expect(await screen.findByText('hết hạn phiên')).toBeInTheDocument()
  })

  it('lists the columns in order, the actions pinned right on a sideways-scrolling table', async () => {
    renderScreen()
    await screen.findByText('gs1')
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent))
      .toEqual(['Họ tên', 'Tên đăng nhập', 'Phân quyền', 'Dự án', 'Trạng thái', 'Thao tác'])
    const actions = screen.getByRole('columnheader', { name: 'Thao tác' })
    expect(actions).toHaveClass('ant-table-cell-fix-right')
    expect(actions.closest('table')).toHaveStyle({ width: 'max-content' })
  })

  it('keeps typed text left and centres everything else, header included (UI-03, UI-06)', async () => {
    renderScreen()
    await screen.findByText('GS Một')
    const th = (label: string) => screen.getByRole('columnheader', { name: label })
    for (const label of ['Họ tên', 'Tên đăng nhập', 'Dự án']) expectLeft(th(label))
    expectLeft(screen.getByText('gs1').closest('td'))
    expectLeft(screen.getByText('Lê Văn A').closest('td'))
    for (const label of ['Phân quyền', 'Trạng thái', 'Thao tác']) {
      expect(th(label)).toHaveStyle({ textAlign: 'center' })
    }
    expect(screen.getAllByText('Đang dùng')[0].closest('td')).toHaveStyle({ textAlign: 'center' })
    expect(within(rowOf('Lê Văn A')).getByRole('button', { name: 'Sửa' }).closest('td')).toHaveStyle({ textAlign: 'center' })
  })

  it('sets the person\'s name as body text: the row is not a heading (TYP-02)', async () => {
    renderScreen()
    const name = await screen.findByText('GS Một')
    expect(weightOf(name)).toBe(400)
    expect(name).toHaveStyle({ fontSize: '13px' })
  })

  it('sets an active account\'s projects in the text colour of every other name (AD5, UI-06)', async () => {
    renderScreen()
    await screen.findByText('GS Một')
    expect(within(rowOf('GS Một')).getByText('BB1')).toHaveStyle({ color: palette.text })
  })

  it('gives the project list a fixed 280 px column, so a long list wraps (UI-06)', async () => {
    renderScreen()
    await screen.findByText('GS Một')
    const header = screen.getByRole('columnheader', { name: 'Dự án' })
    const index = [...(header.parentElement as HTMLElement).children].indexOf(header)
    const col = header.closest('table')?.querySelectorAll('colgroup col')[index] as HTMLElement
    expect(col).toHaveStyle({ width: '280px' })
  })
})

describe('NhanLucScreen — filter bar (FLT-01, RV7-3)', () => {
  it('holds a search, Phân quyền and Trạng thái under the title, and no Đặt lại or Tìm (RV7-3)', async () => {
    renderScreen()
    await screen.findByText('gs1')
    // Short enough to read whole in its 260 px (M18).
    expect(search()).toHaveAttribute('placeholder', 'Tìm tên, tên đăng nhập')
    expect(within(bar()).getByRole('combobox', { name: 'Phân quyền' })).toBeInTheDocument()
    expect(within(bar()).getByRole('combobox', { name: 'Trạng thái' })).toBeInTheDocument()
    expect(within(bar()).queryByRole('button', { name: 'Đặt lại' })).toBeNull()
    expect(within(bar()).queryByRole('button', { name: 'Tìm' })).toBeNull()
    expect(within(bar()).queryByRole('button', { name: /Thêm nhân lực|Xuất danh sách/ })).toBeNull()
    expect(await optionTitles('Phân quyền', bar())).toEqual(['Tất cả phân quyền', 'Nhân viên', 'GS', 'Visitor', 'Thủ kho', 'Nhà thầu'])
    expect(await optionTitles('Trạng thái', bar()))
      .toEqual(['Trừ đã ẩn, đã nghỉ', 'Tất cả trạng thái', 'Đang dùng', 'Đang làm', 'Đã khoá', 'Đã nghỉ', 'Đã ẩn'])
  })

  describe('the search box filters as you type (RV7-3)', () => {
    afterEach(() => {
      vi.useRealTimers()
    })
    /** The list on screen, then a clock the test moves by hand. */
    const loaded = async () => {
      renderScreen()
      await screen.findByText('gs1')
      vi.useFakeTimers()
    }
    const typeQuery = (text: string) => fireEvent.change(search(), { target: { value: text } })

    it('applies once the typing pauses for 250 ms, then counts the match against the whole list', async () => {
      await loaded()
      typeQuery('le')
      act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1))
      typeQuery('le van')
      act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1))
      // Every keystroke starts the wait again; the box shows what is typed at once.
      expect(search()).toHaveValue('le van')
      expect(shownNames()).toHaveLength(3)
      act(() => vi.advanceTimersByTime(1))
      expect(shownNames()).toEqual(['Lê Văn A'])
      expect(keyFactTexts()).toEqual(['1/4 dòng khớp bộ lọc'])
    })

    it('applies at once on Enter, without waiting for the pause', async () => {
      await loaded()
      typeQuery('gs2')
      fireEvent.keyDown(search(), { key: 'Enter', code: 'Enter', keyCode: 13 })
      expect(shownNames()).toEqual(['GS Hai'])
    })

    it('drops the pending pause on Enter: nothing applies again 250 ms later', async () => {
      listGsUsers.mockResolvedValue([])
      listEmployees.mockResolvedValue(Array.from({ length: 30 }, (_, i) => ({
        id: `e${i}`, fullName: `NV${String(i).padStart(2, '0')} - ${i < 12 ? 'Cao Minh Hải' : 'Trần Văn Bình'}`, active: true,
      })))
      renderScreen()
      await screen.findByText('NV00 - Cao Minh Hải')
      vi.useFakeTimers()
      typeQuery('hai')
      fireEvent.keyDown(search(), { key: 'Enter', code: 'Enter', keyCode: 13 })
      expect(shownNames()).toHaveLength(10)
      fireEvent.click(screen.getByTitle('2'))
      expect(screen.getByTitle('2')).toHaveClass('ant-pagination-item-active')
      // A second apply would send the pager back to page 1.
      act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))
      expect(screen.getByTitle('2')).toHaveClass('ant-pagination-item-active')
    })

    it('applies at once when cleared with its x', async () => {
      await loaded()
      typeQuery('le van')
      act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))
      expect(shownNames()).toEqual(['Lê Văn A'])
      fireEvent.click(bar().querySelector('.ant-input-clear-icon') as HTMLElement)
      expect(search()).toHaveValue('')
      expect(shownNames()).toHaveLength(3)
    })
  })

  it('applies on Enter in the search box, and matches the login as well as the name', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.type(search(), 'GS2{Enter}')
    expect(shownNames()).toEqual(['GS Hai'])
  })

  it('reaches a name behind đ, ignoring case and tones', async () => {
    listEmployees.mockResolvedValue([{ id: 'e3', fullName: 'MC005594 - Đoàn Công Linh', active: true }])
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.type(search(), 'doan cong{Enter}')
    expect(shownNames()).toEqual(['MC005594 - Đoàn Công Linh'])
    // The roster stores the code and the name as one string: the code matches too.
    await userEvent.clear(search())
    await userEvent.type(search(), '005594{Enter}')
    expect(shownNames()).toEqual(['MC005594 - Đoàn Công Linh'])
  })

  it('narrows by Phân quyền and finds retired employees and hidden accounts by Trạng thái, each on change (RV7-3)', async () => {
    listGsUsers.mockResolvedValue([...ACCOUNTS, account({ id: 'u5', username: 'cu', fullName: 'Cũ Ẩn', active: false, hidden: true })])
    renderScreen()
    await screen.findByText('gs1')
    await chooseOption('Phân quyền', 'Nhân viên', bar())
    expect(shownNames()).toEqual(['Lê Văn A'])

    await chooseOption('Phân quyền', 'Tất cả phân quyền', bar())
    await chooseOption('Trạng thái', 'Đã nghỉ', bar())
    expect(shownNames()).toEqual(['Trần Thị B'])
    expect(within(rowOf('Trần Thị B')).getByText('Đã nghỉ')).toBeInTheDocument()

    await chooseOption('Trạng thái', 'Đã ẩn', bar())
    expect(shownNames()).toEqual(['Cũ Ẩn'])

    await chooseOption('Trạng thái', 'Trừ đã ẩn, đã nghỉ', bar())
    expect(shownNames()).toEqual(['GS Một', 'GS Hai', 'Lê Văn A'])
  })

  it('says when the filter matches nobody, rather than looking like an empty list', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.type(search(), 'zzz{Enter}')
    expect(screen.getByText('Không có dòng nào khớp bộ lọc')).toBeInTheDocument()
  })

  it('tells the admin an empty list blocks the foreman', async () => {
    listGsUsers.mockResolvedValue([])
    listEmployees.mockResolvedValue([])
    renderScreen()
    expect(await screen.findByText('Chưa có ai trong danh sách. Thêm nhân viên để GS ghi được tiến độ.')).toBeInTheDocument()
  })
})

describe('NhanLucScreen — pagination (UI-05, UI-06)', () => {
  it('shows no pager under a short list', async () => {
    renderScreen()
    await screen.findByText('GS Một')
    expect(document.querySelector('.ant-pagination')).toBeNull()
  })

  it('pages ten at a time from the eleventh row, with a size changer', async () => {
    listGsUsers.mockResolvedValue(Array.from({ length: 11 }, (_, i) => account({
      id: `u${i + 20}`, username: `gs${i + 20}`, fullName: `GS ${i + 20}`, projects: [member('p1', 'BB1')],
    })))
    listEmployees.mockResolvedValue([])
    renderScreen()
    await screen.findByText('GS 20')
    expect(document.querySelectorAll('.ant-table-tbody .ant-table-row')).toHaveLength(10)
    expect(screen.queryByText('GS 30')).not.toBeInTheDocument()
    expect(document.querySelector('.ant-pagination-options')).not.toBeNull()
  })

  it('goes back to page 1 when a filter is applied, so the first matches are not hidden', async () => {
    listGsUsers.mockResolvedValue([])
    listEmployees.mockResolvedValue(Array.from({ length: 30 }, (_, i) => ({
      id: `e${i}`, fullName: `NV${String(i).padStart(2, '0')} - ${i < 12 ? 'Cao Minh Hải' : 'Trần Văn Bình'}`, active: true,
    })))
    renderScreen()
    await screen.findByText('NV00 - Cao Minh Hải')
    await userEvent.click(screen.getByTitle('3'))
    expect(await screen.findByText('NV20 - Trần Văn Bình')).toBeInTheDocument()

    await userEvent.type(search(), 'hai{Enter}')
    await waitFor(() => expect(shownNames()[0]).toBe('NV00 - Cao Minh Hải'))
    expect(shownNames()).toHaveLength(10)
    expect(screen.getByTitle('1')).toHaveClass('ant-pagination-item-active')
  })
})

describe('NhanLucScreen — accounts, as before (USR)', () => {
  it('lists every project a GS covers as plain text, the whole list, no chips (UI-06)', async () => {
    listGsUsers.mockResolvedValue([account({
      projects: [member('p1', 'Bạch Hổ BH-7'), member('p2', 'Rạng Đông RD-2'), member('p3', 'Đại Hùng DH-1')],
    })])
    renderScreen()
    const list = await screen.findByText('Bạch Hổ BH-7, Rạng Đông RD-2, Đại Hùng DH-1')
    expect(screen.queryByText('+1')).toBeNull()
    const cell = list.closest('td') as HTMLElement
    expectLeft(cell)
    expect(cell.querySelectorAll('span, div').length).toBeLessThanOrEqual(1)
    expect(list.style.background).toBe('')
    expect(list.style.padding).toBe('')
  })

  it('shows a Thủ kho with its badge and "-" for projects, whatever memberships it kept (VT-ROLE-1)', async () => {
    listGsUsers.mockResolvedValue([account({ id: 'u8', username: 'kho1', fullName: 'Kho Một', role: 'storekeeper', projects: [member('p1', 'BB1')] })])
    listEmployees.mockResolvedValue([])
    renderScreen()
    await screen.findByText('kho1')
    expect(within(rowOf('Kho Một')).getByText('Thủ kho')).toBeInTheDocument()
    expect(within(rowOf('Kho Một')).getByText('-')).toBeInTheDocument()
    expect(within(rowOf('Kho Một')).queryByText('BB1')).toBeNull()
  })

  it('shows a Nhà thầu with its badge and "-" for projects, whatever memberships it holds (GT-ROLE-7)', async () => {
    listGsUsers.mockResolvedValue([account({ id: 'u6', username: 'nt1', fullName: 'Thầu Một', role: 'contractor', projects: [member('p1', 'BB1')] })])
    listEmployees.mockResolvedValue([])
    renderScreen()
    await screen.findByText('nt1')
    expect(within(rowOf('Thầu Một')).getByText('Nhà thầu')).toBeInTheDocument()
    expect(within(rowOf('Thầu Một')).getByText('-')).toBeInTheDocument()
    expect(within(rowOf('Thầu Một')).queryByText('BB1')).toBeNull()
  })

  it('puts "-" in the project cell of an unassigned GS', async () => {
    listGsUsers.mockResolvedValue([account({ projects: [] })])
    listEmployees.mockResolvedValue([])
    renderScreen()
    await screen.findByText('gs1')
    expect(within(rowOf('GS Một')).getByText('-')).toBeInTheDocument()
  })

  it('names a restricted membership\'s work count, and shows a Visitor as Mọi dự án (QA F5)', async () => {
    listGsUsers.mockResolvedValue([
      account({ projects: [member('p1', 'BB1', { allWorks: false, workIds: ['w1'], workCount: 3 })] }),
      account({ id: 'u9', username: 'boss', fullName: 'Sếp', role: 'viewer', projects: [member('p2', 'BB2', { allWorks: false, workIds: ['w1'], workCount: 1 })] }),
    ])
    renderScreen()
    await screen.findByText('gs1')
    expect(screen.getByText('BB1 · 1/3 công việc')).toBeInTheDocument()
    const all = screen.getByText('Mọi dự án')
    expect(all.style.background).toBe('')
    expect(screen.queryByText('BB2 · 1/1 công việc')).toBeNull()
  })

  it('does not render any password before it is requested', async () => {
    revealPassword.mockResolvedValue('s3cret')
    renderScreen()
    await screen.findByText('gs1')
    expect(screen.queryByText('s3cret')).toBeNull()
    expect(revealPassword).not.toHaveBeenCalled()
  })

  it('reveals a password from the row, only for that row, with the password and a copy icon and nothing else (NL-09 am. 2)', async () => {
    revealPassword.mockImplementation((id: string) => Promise.resolve(id === 'u7' ? 's3cret' : 'other-secret'))
    renderScreen()
    await screen.findByText('gs1')
    expect(revealPassword).not.toHaveBeenCalled()
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Xem mật khẩu' }))
    const reveal = await screen.findByRole('dialog', { name: 'Mật khẩu của gs1' })
    await waitFor(() => expect(within(reveal).getByText('s3cret')).toBeInTheDocument())
    // The logging API, once per click; no log text on screen.
    expect(revealPassword).toHaveBeenCalledTimes(1)
    expect(revealPassword).toHaveBeenCalledWith('u7')
    expect(screen.queryByText('other-secret')).toBeNull()
    expect(within(reveal).getByRole('button', { name: /Sao chép|copy/i })).toBeInTheDocument()
    expect(screen.queryByText(/Đã ghi log/)).toBeNull()

    await userEvent.click(within(reveal).getByRole('button', { name: 'Đóng' }))
    await waitFor(() => expect(screen.queryByText('s3cret')).toBeNull())
  })

  describe('copying a revealed password', () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    afterEach(() => {
      if (original) Object.defineProperty(navigator, 'clipboard', original)
      else Reflect.deleteProperty(navigator, 'clipboard')
    })
    const stubClipboard = (writeText: unknown) =>
      Object.defineProperty(navigator, 'clipboard', { value: writeText === undefined ? undefined : { writeText }, configurable: true })
    const openRowReveal = async () => {
      revealPassword.mockResolvedValue('s3cret')
      renderScreen()
      await screen.findByText('gs1')
      await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Xem mật khẩu' }))
      const reveal = await screen.findByRole('dialog', { name: 'Mật khẩu của gs1' })
      await within(reveal).findByText('s3cret')
      return reveal
    }
    // userEvent.click installs its own clipboard stub; fireEvent keeps ours.
    const copy = (root: HTMLElement) => fireEvent.click(within(root).getByRole('button', { name: 'Sao chép mật khẩu' }))

    it('says it copied, in Vietnamese, from the row reveal', async () => {
      const reveal = await openRowReveal()
      const writeText = vi.fn().mockResolvedValue(undefined)
      stubClipboard(writeText)
      copy(reveal)
      expect(await screen.findByText('Đã sao chép mật khẩu')).toBeInTheDocument()
      expect(writeText).toHaveBeenCalledWith('s3cret')
    })

    it('says so when the browser has no clipboard, or refuses it', async () => {
      const reveal = await openRowReveal()
      stubClipboard(undefined)
      copy(reveal)
      expect(await screen.findByText(/Không sao chép được mật khẩu/)).toBeInTheDocument()
      stubClipboard(vi.fn().mockRejectedValue(new Error('NotAllowedError')))
      copy(reveal)
      await waitFor(() => expect(screen.getAllByText(/Không sao chép được mật khẩu/).length).toBeGreaterThan(0))
    })

    it('says it copied from the Sửa dialog\'s field too', async () => {
      revealPassword.mockResolvedValue('s3cret')
      renderScreen()
      await screen.findByText('gs1')
      const dialog = await openEdit('GS Một')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Hiện mật khẩu' }))
      await waitFor(() => expect(within(dialog).getByLabelText('Mật khẩu')).toHaveValue('s3cret'))
      const writeText = vi.fn().mockResolvedValue(undefined)
      stubClipboard(writeText)
      copy(dialog)
      expect(await screen.findByText('Đã sao chép mật khẩu')).toBeInTheDocument()
      expect(writeText).toHaveBeenCalledWith('s3cret')
    })
  })

  it('shows an error when reveal fails', async () => {
    revealPassword.mockRejectedValue(new Error('No stored credential'))
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Xem mật khẩu' }))
    expect(await screen.findByText('No stored credential')).toBeInTheDocument()
  })

  it('reveals the stored password inside the Sửa dialog\'s one field, from its eye, silently (NL-09 am. 2)', async () => {
    revealPassword.mockResolvedValue('s3cret')
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    const field = within(dialog).getByLabelText('Mật khẩu') as HTMLInputElement
    expect(field).toHaveAttribute('type', 'password')
    expect(field.value).toBe('')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hiện mật khẩu' }))
    await waitFor(() => expect(field.value).toBe('s3cret'))
    expect(field).toHaveAttribute('type', 'text')
    expect(revealPassword).toHaveBeenCalledTimes(1)
    expect(within(dialog).getByRole('button', { name: 'Sao chép mật khẩu' })).toBeInTheDocument()
    expect(screen.queryByText(/Đã ghi log|xem là được ghi log/)).toBeNull()
    // Seeing the stored password changes nothing: nothing to save.
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeDisabled()
    // The eye hides it again without asking the server a second time.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ẩn mật khẩu' }))
    expect(field).toHaveAttribute('type', 'password')
    expect(revealPassword).toHaveBeenCalledTimes(1)
  })

  it('locks only after the consequences have been confirmed, and says so', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Khoá tài khoản' }))
    expect(deactivateGsUser).not.toHaveBeenCalled()
    // Each consequence its own item, not prose (RUL-01).
    expect(await screen.findByText('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi tiến độ')).toBeInTheDocument()
    expect(consequenceItems()).toEqual([
      'Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi tiến độ',
      'Dự án và công việc đã gán giữ nguyên cho lần mở khoá',
      'Lịch sử ghi nhận vẫn mang tên người này',
    ])
    expect(screen.getByText('Dự án và công việc đã gán giữ nguyên cho lần mở khoá')).toBeInTheDocument()
    expect(screen.getByText('Lịch sử ghi nhận vẫn mang tên người này')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Vẫn khoá/ }))
    await waitFor(() => expect(deactivateGsUser).toHaveBeenCalledWith('u7'))
    expect(await screen.findByText('Đã khoá tài khoản')).toBeInTheDocument()
  })

  it.each([
    ['Khoá tài khoản', /cho lần mở khoá/],
    ['Ẩn tài khoản', /Tìm lại bằng Trạng thái «Đã ẩn»/],
    ['Sửa', /Phân quyền/],
  ])('names no spec id in the %s dialog (CPY-04)', async (action, marker) => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: action }))
    expect((await screen.findAllByText(marker)).length).toBeGreaterThan(0)
    expectNoSpecIds()
  })

  it('offers unlock, not lock, on a locked account', async () => {
    listGsUsers.mockResolvedValue([account({ id: 'u9', username: 'gs2', fullName: 'GS Hai', active: false })])
    renderScreen()
    await screen.findByText('gs2')
    expect(screen.getByText('Đã khoá')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Khoá tài khoản' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Mở khoá' }))
    await waitFor(() => expect(reactivateUser).toHaveBeenCalledWith('u9'))
    expect(await screen.findByText('Đã mở khoá tài khoản')).toBeInTheDocument()
  })

  it('warns before a reset, then hands the new password straight to the reveal dialog', async () => {
    renderScreen()
    await screen.findByText('gs1')
    // A new password typed in the Sửa dialog (NL-09), behind the same warning.
    const dialog = await openEdit('GS Một')
    expect(screen.queryByText(/GS không đăng nhập được cho tới khi bạn giao mật khẩu mới/)).toBeNull()
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await screen.findByText('Đổi mật khẩu cho gs1?')).toBeInTheDocument()
    expect(consequenceItems()).toEqual(['Người dùng không nhận được thông báo nào', 'Anh tự giao mật khẩu mới, hiện ra ngay sau bước này'])
    expect(screen.getByText('Anh tự giao mật khẩu mới, hiện ra ngay sau bước này')).toBeInTheDocument()
    expect(setPassword).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(setPassword).toHaveBeenCalledWith('u7', 'Bh7@Deck2026'))
    expect(await screen.findByText('Bh7@Deck2026')).toBeInTheDocument()
    expect(await screen.findByText('Đã đổi mật khẩu')).toBeInTheDocument()
  })

  it('refuses a password too short to survive being guessed, and offers a generated one', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'gs2024')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText(/Tối thiểu 12 ký tự/)).toBeInTheDocument()
    expect(setPassword).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sinh mật khẩu' }))
    expect((within(dialog).getByLabelText('Mật khẩu') as HTMLInputElement).value.length).toBeGreaterThanOrEqual(12)
  })

  it('renames a login from the Sửa dialog, prefilled with the current one (NL-09)', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const edit = within(rowOf('GS Một')).getByRole('button', { name: 'Sửa' })
    expect(screen.getByText('GS Một').closest('td')).not.toContainElement(edit)
    const dialog = await openEdit('GS Một')
    const field = within(dialog).getByLabelText('Tên đăng nhập')
    expect(field).toHaveValue('gs1')
    await userEvent.clear(field)
    await userEvent.type(field, 'gs.moi')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(renameUser).toHaveBeenCalledWith('u7', 'gs.moi'))
    expect(await screen.findByText('Đã đổi tên đăng nhập')).toBeInTheDocument()
  })

  it('hides an account after confirming, finds it under Đã ẩn, and brings it back', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Ẩn tài khoản' }))
    expect(hideUser).not.toHaveBeenCalled()
    expect(await screen.findByText('Tìm lại bằng Trạng thái «Đã ẩn»')).toBeInTheDocument()
    expect(screen.getByText('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi tiến độ')).toBeInTheDocument()
    expect(screen.getByText('Lịch sử ghi nhận vẫn mang tên người này')).toBeInTheDocument()
    listGsUsers.mockResolvedValue([account({ active: false, hidden: true })])
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn ẩn' }))
    await waitFor(() => expect(hideUser).toHaveBeenCalledWith('u7'))
    await waitFor(() => expect(screen.queryByText('gs1')).toBeNull())

    await chooseOption('Trạng thái', 'Đã ẩn', bar())
    expect(await screen.findByText('Đã ẩn', { selector: '.ant-table-cell *' })).toBeInTheDocument()
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Hiện lại' }))
    await waitFor(() => expect(unhideUser).toHaveBeenCalledWith('u7'))
  })

  it('saves project membership and the works within it from the Sửa dialog (NL-09)', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    listWorks.mockImplementation((projectId: string) => Promise.resolve(
      projectId === 'p1' ? [{ id: 'w1', name: 'Sơn' }, { id: 'w2', name: 'Tháo giáo' }] : [{ id: 'w3', name: 'Chứng từ' }],
    ))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    // "Dự án và công việc" names the section: "Phân quyền" is the role, on this screen (review I-2).
    expect(within(dialog).getByText('Dự án và công việc')).toBeInTheDocument()
    expect(screen.queryByText(/Tick dự án tài khoản được vào/)).toBeNull()
    await userEvent.click(await within(dialog).findByRole('switch', { name: 'Tất cả công việc BB1' }))
    await userEvent.type(within(dialog).getByRole('combobox', { name: 'Công việc BB1' }), 'Sơ')
    await screen.findByTitle('Sơn')
    expect(screen.queryByTitle('Tháo giáo')).toBeNull()
    await userEvent.click(screen.getByTitle('Sơn'))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Thành viên BB2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(setMemberships).toHaveBeenCalledWith('u7', [
      { projectId: 'p1', allWorks: false, workIds: ['w1'] },
      { projectId: 'p2', allWorks: true, workIds: [] },
    ]))
    expect(await screen.findByText('Đã cập nhật quyền')).toBeInTheDocument()
  })

  it('tells the admin a Visitor sees everything, and offers no matrix to save (RV6-25)', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    renderScreen()
    await screen.findByText('gs2')
    const dialog = await openEdit('GS Hai')
    expect(await within(dialog).findByText('Tài khoản Visitor thấy mọi dự án và mọi công việc.')).toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: 'Thành viên BB1' })).toBeNull()
    // Nothing changed, nothing to save.
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeDisabled()
    expect(listWorks).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))
    await waitFor(() => expect(screen.queryByText('Tài khoản Visitor thấy mọi dự án và mọi công việc.')).toBeNull())
    expect(setMemberships).not.toHaveBeenCalled()
  })
})

describe('NhanLucScreen — employees, as before (Rv4, Rv5)', () => {
  it('locks an employee after confirming and brings one back with Mở khoá, deleting nothing (NL-09 amendment)', async () => {
    renderScreen()
    await screen.findByText('Lê Văn A')
    // No Đang làm switch any more: Khoá/Mở khoá, like an account's.
    expect(screen.queryByRole('switch', { name: /^Đang làm/ })).toBeNull()
    await userEvent.click(within(rowOf('Lê Văn A')).getByRole('button', { name: 'Khoá nhân viên' }))
    const dialog = (await screen.findByText('Khoá nhân viên Lê Văn A?')).closest('.ant-modal') as HTMLElement
    expect(consequenceItems(dialog)).toEqual([
      'Không còn trong ô chọn nhóm trưởng, thợ chính của GS',
      'Các lần cập nhật đã ghi vẫn giữ tên',
      'Mở khoá là đưa lại vào ô chọn',
    ])
    expect(updateEmployee).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: /Vẫn khoá/ }))
    await waitFor(() => expect(updateEmployee).toHaveBeenCalledWith('e1', { active: false }))
    expect(await screen.findByText('Đã khoá nhân viên')).toBeInTheDocument()

    await chooseOption('Trạng thái', 'Đã nghỉ', bar())
    await userEvent.click(within(rowOf('Trần Thị B')).getByRole('button', { name: 'Mở khoá' }))
    await waitFor(() => expect(updateEmployee).toHaveBeenCalledWith('e2', { active: true }))
    expect(await screen.findByText('Đã mở khoá nhân viên')).toBeInTheDocument()
  })

  it('renames one person', async () => {
    renderScreen()
    await screen.findByText('Lê Văn A')
    const dialog = await openEdit('Lê Văn A')
    const name = within(dialog).getByLabelText('Họ tên')
    await userEvent.clear(name)
    await userEvent.type(name, 'Lê Văn A2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(updateEmployee).toHaveBeenCalledWith('e1', { fullName: 'Lê Văn A2' }))
    expect(await screen.findByText('Đã đổi tên')).toBeInTheDocument()
  })

  it('refuses a rename onto a name already on the list, beside the field', async () => {
    renderScreen()
    await screen.findByText('Lê Văn A')
    const dialog = await openEdit('Lê Văn A')
    const name = within(dialog).getByLabelText('Họ tên')
    await userEvent.clear(name)
    await userEvent.type(name, 'gs một')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Đã có tài khoản GS/Visitor/Thủ kho/Nhà thầu tên "GS Một".')).toBeInTheDocument()
    expect(updateEmployee).not.toHaveBeenCalled()
  })

  it('exports every employee, retired included, whatever the filter shows (RV5-08)', async () => {
    renderScreen()
    await screen.findByText('Lê Văn A')
    await userEvent.type(search(), 'le{Enter}')
    await userEvent.hover(screen.getByRole('button', { name: /Xuất danh sách/ }))
    expect(await screen.findByText(/cả người đã nghỉ/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Xuất danh sách/ }))
    await waitFor(() => expect(buildEmployeesXlsx).toHaveBeenCalledWith(EMPLOYEES))
    await waitFor(() => expect(downloadWorkbook).toHaveBeenCalledWith(
      expect.any(Blob), expect.stringMatching(/^nhan-vien-\d{4}-\d{2}-\d{2}\.xlsx$/),
    ))
  })

  it('surfaces a failed export instead of leaving the button spinning', async () => {
    buildEmployeesXlsx.mockRejectedValue(new Error('hết bộ nhớ'))
    renderScreen()
    await screen.findByText('Lê Văn A')
    await userEvent.click(screen.getByRole('button', { name: /Xuất danh sách/ }))
    expect((await screen.findAllByText('hết bộ nhớ')).length).toBeGreaterThan(0)
  })
})

describe('NhanLucScreen — Thêm nhân lực (NL-02)', () => {
  const open = async () => {
    await screen.findByText('gs1')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm nhân lực' }))
    return screen.findByRole('dialog', { name: 'Thêm nhân lực' })
  }
  const pick = async (label: string) => userEvent.click(within(screen.getByRole('radiogroup', { name: 'Phân quyền' })).getByLabelText(label))

  it('starts on Nhân viên, asks only the name, and says what the role means', async () => {
    renderScreen()
    const dialog = await open()
    expect(within(dialog).getByRole('radio', { name: 'Nhân viên' })).toBeChecked()
    expect(within(dialog).getByLabelText('Họ tên')).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Tên đăng nhập')).toBeNull()
    expect(within(dialog).queryByLabelText('Mật khẩu')).toBeNull()
    expect(within(dialog).queryByRole('combobox', { name: 'Dự án' })).toBeNull()
    expect(within(dialog).getByText('Nhân viên không đăng nhập và được GS chọn làm nhóm trưởng hoặc thợ chính khi ghi tiến độ.')).toBeInTheDocument()
  })

  it('adds an employee and re-reads the list', async () => {
    renderScreen()
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Nguyễn Văn C')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    await waitFor(() => expect(createEmployee).toHaveBeenCalledWith('Nguyễn Văn C'))
    await waitFor(() => expect(listEmployees).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Đã thêm nhân viên')).toBeInTheDocument()
    expect(createGsUser).not.toHaveBeenCalled()
  })

  it('refuses a name already on the list before asking the server, for either list', async () => {
    renderScreen()
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), ' lê văn a ')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    expect(await within(dialog).findByText('Đã có nhân viên tên "Lê Văn A".')).toBeInTheDocument()

    await userEvent.clear(within(dialog).getByLabelText('Họ tên'))
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'GS Hai')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    expect(await within(dialog).findByText('Đã có tài khoản GS/Visitor/Thủ kho/Nhà thầu tên "GS Hai".')).toBeInTheDocument()
    expect(createEmployee).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal inside the dialog', async () => {
    createEmployee.mockRejectedValue(new Error('Đã có tài khoản GS/Visitor/Thủ kho/Nhà thầu tên "Người Ẩn".'))
    renderScreen()
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Người Ẩn')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    expect(await within(dialog).findByText('Đã có tài khoản GS/Visitor/Thủ kho/Nhà thầu tên "Người Ẩn".')).toBeInTheDocument()
  })

  it('creates a GS with a login, a password and a project', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    renderScreen()
    const dialog = await open()
    await pick('GS')
    expect(within(dialog).getByText('GS đăng nhập trên máy tính bảng và ghi tiến độ ở các dự án được gán.')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Lê Trung Hiếu')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'gs.hieu')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await chooseOption('Dự án', 'BB1', dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    await waitFor(() => expect(createGsUser).toHaveBeenCalledWith({
      username: 'gs.hieu', fullName: 'Lê Trung Hiếu', password: 'Bh7@Deck2026', role: 'gs', projectId: 'p1',
    }))
    expect(await screen.findByText('Đã tạo tài khoản')).toBeInTheDocument()
  })

  it('needs the login, the password and the project of a GS', async () => {
    renderScreen()
    const dialog = await open()
    await pick('GS')
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Lê Trung Hiếu')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    // Each field shows its message from a timer of its own: the first one on screen does not mean all three are.
    await waitFor(() => expect(errorsIn(dialog)).toEqual(['Nhập tên đăng nhập', 'Nhập mật khẩu', 'Chọn dự án']))
    expect(createGsUser).not.toHaveBeenCalled()
  })

  it('gives the new password the Sửa field: masked, eye inside, copy and generate joined, no access log (NL-10)', async () => {
    renderScreen()
    const dialog = await open()
    await pick('Visitor')
    const field = within(dialog).getByLabelText('Mật khẩu') as HTMLInputElement
    expect(field).toHaveAttribute('type', 'password')
    const group = field.closest('.ant-space-compact') as HTMLElement
    const copy = within(dialog).getByRole('button', { name: 'Sao chép mật khẩu' })
    const generate = within(dialog).getByRole('button', { name: 'Sinh mật khẩu' })
    for (const b of [copy, generate]) {
      expect(b.parentElement).toBe(group)
      expect(b).toHaveClass('ant-btn-compact-item')
    }
    expect((field.closest('.ant-input-affix-wrapper') as HTMLElement).style.height)
      .toBe(`${antdTheme.getDesignToken().controlHeight}px`)
    expect(copy).toBeDisabled()
    // Generated: still masked.
    await userEvent.click(generate)
    expect(field.value.length).toBeGreaterThanOrEqual(12)
    expect(field).toHaveAttribute('type', 'password')
    expect(copy).toBeEnabled()
    // The eye shows what is in the field; nothing is stored yet, so nothing is fetched or logged.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hiện mật khẩu' }))
    expect(field).toHaveAttribute('type', 'text')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ẩn mật khẩu' }))
    expect(field).toHaveAttribute('type', 'password')
    // An empty field's eye only unmasks, too.
    await userEvent.clear(field)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hiện mật khẩu' }))
    expect(field).toHaveAttribute('type', 'text')
    expect(revealPassword).not.toHaveBeenCalled()
  })

  it('says under Dự án why a GS cannot be created when the project list failed, and still creates the others (NL-10 review M1)', async () => {
    listProjectNames.mockRejectedValue(new Error('network down'))
    renderScreen()
    let dialog = await open()
    await pick('GS')
    expect(await within(dialog).findByText('Không tải được danh sách dự án. Tải lại trang để thử lại.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Thêm' })).toBeDisabled()
    await pick('Visitor')
    expect(within(dialog).queryByText(/Không tải được danh sách dự án/)).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Thêm' })).toBeEnabled()
    await pick('Nhân viên')
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Nguyễn Mới')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    await waitFor(() => expect(createEmployee).toHaveBeenCalledWith('Nguyễn Mới'))
  })

  it('creates a Thủ kho with a login, no project field, and sends no project (VT-ROLE-1)', async () => {
    renderScreen()
    const dialog = await open()
    await pick('Thủ kho')
    expect(within(dialog).queryByRole('combobox', { name: 'Dự án' })).toBeNull()
    expect(within(dialog).getByText('Thủ kho đăng nhập để nhập kho, cấp phát và nhận hoàn trả vật tư.')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Kho A')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'Kho.A')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sinh mật khẩu' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    await waitFor(() => expect(createGsUser).toHaveBeenCalledTimes(1))
    const sent = createGsUser.mock.calls[0][0] as Record<string, unknown>
    expect(sent).toMatchObject({ username: 'kho.a', fullName: 'Kho A', role: 'storekeeper' })
    expect(sent.projectId).toBeUndefined()
  })

  it('offers no Nhà thầu: those accounts are created in Gói thầu (GT-ROLE-7)', async () => {
    renderScreen()
    const dialog = await open()
    const radios = within(within(dialog).getByRole('radiogroup', { name: 'Phân quyền' })).getAllByRole('radio')
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['Nhân viên', 'GS', 'Visitor', 'Thủ kho'])
    expect(within(dialog).queryByText('Nhà thầu')).toBeNull()
  })

  it('creates a Visitor with no project field and sends no project (NL-05)', async () => {
    renderScreen()
    const dialog = await open()
    await pick('Visitor')
    expect(within(dialog).queryByRole('combobox', { name: 'Dự án' })).toBeNull()
    expect(within(dialog).getByText('Visitor đăng nhập, xem mọi dự án và mọi công việc, tải được báo cáo nhưng không ghi được gì.')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'Sếp A')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'Sep.A')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sinh mật khẩu' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    await waitFor(() => expect(createGsUser).toHaveBeenCalledTimes(1))
    const sent = createGsUser.mock.calls[0][0] as Record<string, unknown>
    expect(sent).toMatchObject({ username: 'sep.a', fullName: 'Sếp A', role: 'viewer' })
    expect(sent.projectId).toBeUndefined()
    expect(String(sent.password).length).toBeGreaterThanOrEqual(12)
  })

  it('drops a name error that no longer applies when the role changes (review minor 5)', async () => {
    listGsUsers.mockResolvedValue([...ACCOUNTS, account({ id: 'u5', username: 'an.cu', fullName: 'Người Ẩn', role: 'viewer', active: false, hidden: true })])
    renderScreen()
    const dialog = await open()
    await pick('GS')
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'người ẩn')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    expect(await within(dialog).findByText('Đã có tài khoản GS/Visitor/Thủ kho/Nhà thầu tên "Người Ẩn" (đã ẩn; chọn Trạng thái «Đã ẩn» để thấy).')).toBeInTheDocument()
    // An employee may share a hidden account's name (A1): the error goes.
    await pick('Nhân viên')
    await waitFor(() => expect(within(dialog).queryByText(/Đã có tài khoản .* tên "Người Ẩn"/)).toBeNull())
  })

  it('refuses a login or a name an account already has', async () => {
    renderScreen()
    const dialog = await open()
    await pick('Visitor')
    await userEvent.type(within(dialog).getByLabelText('Họ tên'), 'lê văn a')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'GS1')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm' }))
    expect(await within(dialog).findByText('Tên đăng nhập này đã có người dùng')).toBeInTheDocument()
    expect(within(dialog).getByText('Đã có nhân viên tên "Lê Văn A".')).toBeInTheDocument()
    expect(createGsUser).not.toHaveBeenCalled()
  })
})

describe('NhanLucScreen — Đổi phân quyền, from the Sửa dialog (NL-04, NL-09)', () => {
  // The role is the Sửa dialog's first field; Lưu runs the change-role flow.
  const openChange = openEdit
  const pickNew = async (dialog: HTMLElement, label: string) =>
    userEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Phân quyền' })).getByLabelText(label))
  const next = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))

  it('turns an employee into a GS after saying what happens, with a new login', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    changeRole.mockResolvedValue({ userId: 'u5', username: 'gs.a', reactivated: false })
    renderScreen()
    await screen.findByText('Lê Văn A')
    const dialog = await openChange('Lê Văn A')
    expect(within(dialog).getByRole('radio', { name: 'Nhân viên' })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeDisabled()
    await pickNew(dialog, 'GS')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'gs.a')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await chooseOption('Dự án', 'BB1', dialog)
    await next(dialog)

    expect(await screen.findByText('Đổi Lê Văn A thành GS?')).toBeInTheDocument()
    expect(screen.getByText('Tài khoản mới gs.a')).toBeInTheDocument()
    expect(screen.getByText('Đăng nhập được bằng tài khoản mới')).toBeInTheDocument()
    expect(screen.getByText('Không còn trong ô chọn nhóm trưởng, thợ chính của GS')).toBeInTheDocument()
    expect(screen.getByText('Các lần cập nhật đã ghi vẫn giữ tên')).toBeInTheDocument()
    expect(changeRole).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({
      kind: 'employee', id: 'e1', role: 'gs', username: 'gs.a', password: 'Bh7@Deck2026', projectId: 'p1',
    }))
    expect(await screen.findByText('Đã tạo tài khoản gs.a')).toBeInTheDocument()
    await waitFor(() => expect(listGsUsers).toHaveBeenCalledTimes(2))
  })

  it('turns a GS into a Thủ kho with its own confirmation, no project and no GS text (VT-ROLE-4)', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    changeRole.mockResolvedValue({ ok: true })
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openChange('GS Một')
    await pickNew(dialog, 'Thủ kho')
    expect(within(dialog).queryByRole('combobox', { name: 'Dự án' })).toBeNull()
    await next(dialog)
    expect(await screen.findByText('Đổi gs1 thành Thủ kho?')).toBeInTheDocument()
    expect(screen.getByText('Gỡ khỏi các dự án đã gán')).toBeInTheDocument()
    expect(screen.queryByText(/ghi được tiến độ ở các dự án này/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({ kind: 'account', id: 'u7', role: 'storekeeper' }))
    expect(await screen.findByText('Đã đổi phân quyền')).toBeInTheDocument()
  })

  it('re-opens the hidden account of the same name instead of asking for a login (A1)', async () => {
    listGsUsers.mockResolvedValue([...ACCOUNTS, account({ id: 'u3', username: 'a.cu', fullName: 'lê văn a', role: 'viewer', active: false, hidden: true })])
    changeRole.mockResolvedValue({ userId: 'u3', username: 'a.cu', reactivated: true })
    renderScreen()
    await screen.findByText('Lê Văn A')
    const dialog = await openChange('Lê Văn A')
    await pickNew(dialog, 'Visitor')
    expect(within(dialog).getByText('Mở lại tài khoản đã ẩn a.cu')).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Tên đăng nhập')).toBeNull()
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await next(dialog)
    expect(await screen.findByText('Mở lại tài khoản a.cu')).toBeInTheDocument()
    expect(screen.getByText('Tài khoản cũ mở khoá với mật khẩu mới')).toBeInTheDocument()
    expect(screen.getByText('Không còn trong ô chọn nhóm trưởng, thợ chính của GS')).toBeInTheDocument()
    expect(screen.getByText('Các lần cập nhật đã ghi vẫn giữ tên')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({
      kind: 'employee', id: 'e1', role: 'viewer', password: 'Bh7@Deck2026',
    }))
    expect(await screen.findByText('Đã mở lại tài khoản a.cu')).toBeInTheDocument()
  })

  it('plans a rename plus role change with the new name: no hidden account under it, so a login is asked (M2)', async () => {
    listGsUsers.mockResolvedValue([...ACCOUNTS, account({ id: 'u3', username: 'a.cu', fullName: 'lê văn a', role: 'viewer', active: false, hidden: true })])
    changeRole.mockResolvedValue({ userId: 'u5', username: 'c.moi', reactivated: false })
    renderScreen()
    await screen.findByText('Lê Văn A')
    const dialog = await openChange('Lê Văn A')
    const name = within(dialog).getByLabelText('Họ tên')
    await userEvent.clear(name)
    await userEvent.type(name, 'Lê Văn C')
    await pickNew(dialog, 'Visitor')
    expect(within(dialog).queryByText('Mở lại tài khoản đã ẩn a.cu')).toBeNull()
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'c.moi')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await next(dialog)
    expect(await screen.findByText('Đổi Lê Văn C thành Visitor?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({
      kind: 'employee', id: 'e1', role: 'viewer', username: 'c.moi', password: 'Bh7@Deck2026',
    }))
    expect(updateEmployee).toHaveBeenCalledWith('e1', { fullName: 'Lê Văn C' })
  })

  it('plans a rename plus role change with the new name: the hidden account under it is re-opened (M2)', async () => {
    listGsUsers.mockResolvedValue([...ACCOUNTS, account({ id: 'u3', username: 'c.cu', fullName: 'lê văn c', role: 'viewer', active: false, hidden: true })])
    changeRole.mockResolvedValue({ userId: 'u3', username: 'c.cu', reactivated: true })
    renderScreen()
    await screen.findByText('Lê Văn A')
    const dialog = await openChange('Lê Văn A')
    const name = within(dialog).getByLabelText('Họ tên')
    await userEvent.clear(name)
    await userEvent.type(name, 'Lê Văn C')
    await pickNew(dialog, 'Visitor')
    expect(within(dialog).getByText('Mở lại tài khoản đã ẩn c.cu')).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Tên đăng nhập')).toBeNull()
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await next(dialog)
    expect(await screen.findByText('Mở lại tài khoản c.cu')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({
      kind: 'employee', id: 'e1', role: 'viewer', password: 'Bh7@Deck2026',
    }))
  })

  it('turns a GS into an employee: locked and hidden, never deleted', async () => {
    changeRole.mockResolvedValue({ employeeId: 'e9' })
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openChange('GS Một')
    await pickNew(dialog, 'Nhân viên')
    expect(within(dialog).queryByLabelText('Mật khẩu')).toBeNull()
    await next(dialog)
    expect(await screen.findByText('Tài khoản bị khoá và ẩn, không bị xoá:')).toBeInTheDocument()
    // The same lock as Khoá: access ends at once (staff.ts sets active = false).
    expect(consequenceItems()).toEqual([
      'Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi tiến độ',
      'Lịch sử ghi nhận vẫn mang tên người này',
      'Một nhân viên đang làm cùng tên được thêm vào ô chọn của GS',
      'Đổi lại thành GS, Visitor hoặc Thủ kho là mở lại đúng tài khoản này',
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({ kind: 'account', id: 'u7', role: 'employee' }))
    expect(await screen.findByText('Đã chuyển thành nhân viên')).toBeInTheDocument()
  })

  it('turns a GS into a Visitor with no field to fill', async () => {
    changeRole.mockResolvedValue({ ok: true })
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openChange('GS Một')
    await pickNew(dialog, 'Visitor')
    await next(dialog)
    expect(await screen.findByText('Xem được mọi dự án và công việc')).toBeInTheDocument()
    expect(screen.getByText('Không ghi được tiến độ nữa')).toBeInTheDocument()
    expect(screen.getByText('Dự án đã gán được giữ lại, không dùng khi là Visitor')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({ kind: 'account', id: 'u7', role: 'viewer' }))
    expect(await screen.findByText('Đã đổi phân quyền')).toBeInTheDocument()
  })

  it('needs a project to turn a Visitor into a GS', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    changeRole.mockResolvedValue({ ok: true })
    renderScreen()
    await screen.findByText('gs2')
    const dialog = await openChange('GS Hai')
    await pickNew(dialog, 'GS')
    await next(dialog)
    await waitFor(() => expect(errorsIn(dialog)).toEqual(['Chọn dự án']))
    await chooseOption('Dự án', 'BB1', dialog)
    await next(dialog)
    // Every project the account will write to is named, the kept ones too (review minor 2).
    const confirm = (await screen.findByText('Tài khoản thành GS, ghi được tiến độ ở các dự án này:')).closest('.ant-modal') as HTMLElement
    expect(within(confirm).getByText('Đổi gs2 thành GS?')).toBeInTheDocument()
    expect(within(confirm).getByText('BB1')).toBeInTheDocument()
    expect(within(confirm).getByText('mới gán')).toBeInTheDocument()
    expect(within(confirm).getByText('BB2')).toBeInTheDocument()
    expect(within(confirm).getByText('giữ lại · mọi công việc')).toBeInTheDocument()
    expect(within(confirm).getByText('Không còn xem được dự án ngoài các dự án trên')).toBeInTheDocument()
    expect(within(confirm).getByText('Bỏ bớt dự án ở mục «Dự án và công việc» của hộp Sửa sau khi đổi')).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith({ kind: 'account', id: 'u9', role: 'gs', projectId: 'p1' }))
  })

  it('refuses turning a hidden account into an employee whose name is taken, before asking the server (review minor 3)', async () => {
    listGsUsers.mockResolvedValue([...ACCOUNTS, account({ id: 'u5', username: 'b.cu', fullName: 'trần thị b', role: 'viewer', active: false, hidden: true })])
    renderScreen()
    await screen.findByText('gs1')
    await chooseOption('Trạng thái', 'Đã ẩn', bar())
    const dialog = await openChange('trần thị b')
    await pickNew(dialog, 'Nhân viên')
    expect(within(dialog).getByText('Đã có nhân viên tên "Trần Thị B" (đã nghỉ; chọn Trạng thái «Đã nghỉ» để thấy).')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeDisabled()
    expect(changeRole).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal inside the dialog, which stays open with what was typed (review minor 4)', async () => {
    changeRole.mockRejectedValue(new Error('Tên đăng nhập này đã có người dùng'))
    renderScreen()
    await screen.findByText('Lê Văn A')
    const dialog = await openChange('Lê Văn A')
    await pickNew(dialog, 'Visitor')
    await userEvent.type(within(dialog).getByLabelText('Tên đăng nhập'), 'da.co')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await next(dialog)
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đổi' }))
    // Says what was not saved, and why (NL-09).
    expect(await within(dialog).findByText(/Chưa lưu: Phân quyền -- Tên đăng nhập này đã có người dùng/)).toBeInTheDocument()
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeEnabled()
    expect(within(dialog).getByLabelText('Tên đăng nhập')).toHaveValue('da.co')
    expect(within(dialog).getByLabelText('Mật khẩu')).toHaveValue('Bh7@Deck2026')
  })
})

describe('NhanLucScreen — rules (RUL-01, CPY-05)', () => {
  it('states each role in the words the create dialog uses, and the list\'s own rules', async () => {
    renderScreen()
    await screen.findByText('gs1')
    expect(screen.queryByText(/GS đăng nhập trên máy tính bảng/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Quy tắc áp dụng/ }))
    for (const text of [
      'Nhân viên không đăng nhập và được GS chọn làm nhóm trưởng hoặc thợ chính khi ghi tiến độ.',
      'GS đăng nhập trên máy tính bảng và ghi tiến độ ở các dự án được gán.',
      'Visitor đăng nhập, xem mọi dự án và mọi công việc, tải được báo cáo nhưng không ghi được gì.',
      'Thủ kho đăng nhập để nhập kho, cấp phát và nhận hoàn trả vật tư.',
    ]) expect(screen.getByText(text)).toBeInTheDocument()
    // Every entry one present-tense helper sentence (RUL-01).
    expect(ruleTexts().slice(4)).toEqual([
      'Nhà thầu đăng nhập để cập nhật tiến độ các gói thầu được giao.',
      'Tài khoản Nhà thầu được tạo ở mục Gói thầu và không đổi được phân quyền.',
      'Họ tên và tên đăng nhập không trùng với người đã có trong danh sách.',
      'Tài khoản chỉ khoá hoặc ẩn được, không xoá được.',
      'Đổi tài khoản thành nhân viên thì tài khoản bị khoá và ẩn.',
      'Đổi nhân viên đó lại thành GS, Visitor hoặc Thủ kho thì mở lại đúng tài khoản cũ.',
      'Mỗi lần xem mật khẩu đều được ghi vào nhật ký, kèm người xem, tài khoản và thời điểm.',
      'Giới hạn công việc chỉ ẩn tiến độ của công việc không được gán và không ẩn sàn nào.',
      'Người đã tắt Đang làm không còn trong ô chọn của GS nhưng vẫn giữ tên trên các lần cập nhật đã ghi.',
    ])
    expectHelperText(ruleTexts())
    expectNoSpecIds()
  })
})

describe('NhanLucScreen — actions and dialogs (M7, M8, M9, NL-09)', () => {
  const dialogOf = async (title: string) => (await screen.findByText(title)).closest('.ant-modal') as HTMLElement
  const actionsOf = (name: string) => within(rowOf(name)).getByRole('button', { name: 'Sửa' }).closest('td')!.firstElementChild as HTMLElement

  it('keeps every row to Sửa, Khoá/Mở khoá and Ẩn/Hiện lại in one slot order, right-aligned (M7, NL-09)', async () => {
    listGsUsers.mockResolvedValue([
      ...ACCOUNTS,
      account({ id: 'u3', username: 'gs3', fullName: 'GS Ba', active: false, hidden: true }),
    ])
    renderScreen()
    await screen.findByText('gs1')
    const names = (el: HTMLElement) => within(el).queryAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names(actionsOf('GS Một'))).toEqual(['Sửa', 'Xem mật khẩu', 'Khoá tài khoản', 'Ẩn tài khoản'])
    // An employee: Sửa and Khoá, the reveal and hide slots kept empty so the columns line up.
    expect(names(actionsOf('Lê Văn A'))).toEqual(['Sửa', 'Khoá nhân viên'])
    for (const name of ['GS Một', 'Lê Văn A']) {
      expect(actionsOf(name)).toHaveStyle({ justifyContent: 'flex-end' })
      expect(actionsOf(name).children).toHaveLength(4)
    }
    // The other old row icons are in the Sửa dialog now.
    for (const gone of ['Đổi tên đăng nhập', 'Dự án và công việc', 'Đổi mật khẩu', 'Đổi phân quyền']) {
      expect(within(rowOf('GS Một')).queryByRole('button', { name: gone })).toBeNull()
    }
    await chooseOption('Trạng thái', 'Đã ẩn', bar())
    await screen.findByText('gs3')
    // A hidden account has no lock: its slot is kept empty rather than closed up.
    const hidden = actionsOf('GS Ba')
    expect(hidden).toHaveStyle({ justifyContent: 'flex-end' })
    expect(hidden.children).toHaveLength(4)
  })

  it('brings a hidden account back from an icon button like the rest (M7)', async () => {
    listGsUsers.mockResolvedValue([account({ active: false, hidden: true })])
    renderScreen()
    await chooseOption('Trạng thái', 'Đã ẩn', bar())
    const back = await within(await waitFor(() => rowOf('GS Một'))).findByRole('button', { name: 'Hiện lại' })
    expect(back).toHaveClass('ant-btn-icon-only')
    expect(back).toHaveTextContent('')
  })

  it('titles the Sửa dialog with "·", and says "Đổi mật khẩu" on the confirmation and the toast (M7)', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    expect(within(dialog).getByText('Sửa · GS Một')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đổi' }))
    expect(await screen.findByText('Đã đổi mật khẩu')).toBeInTheDocument()
  })

  it('spins the password change while it writes, and says a refusal in the Sửa dialog (M8, NL-09)', async () => {
    let fail: (e: Error) => void = () => {}
    setPassword.mockReturnValue(new Promise((_res, rej) => { fail = rej }))
    renderScreen()
    await screen.findByText('gs1')
    const edit = await openEdit('GS Một')
    await userEvent.type(within(edit).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    const confirm = await dialogOf('Đổi mật khẩu cho gs1?')
    await userEvent.click(within(confirm).getByRole('button', { name: /Vẫn đổi/ }))
    await waitFor(() => expect(within(confirm).getByRole('button', { name: /Vẫn đổi/ })).toHaveClass('ant-btn-loading'))
    fail(new Error('Mật khẩu bị từ chối'))
    expect(await within(edit).findByText(/Chưa lưu: Mật khẩu -- Mật khẩu bị từ chối/)).toBeInTheDocument()
  })

  it('keeps a refused login rename inside the Sửa dialog, which stays open (M8, NL-09)', async () => {
    renameUser.mockRejectedValue(new Error('Tên đăng nhập này đã có người dùng'))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    const field = within(dialog).getByLabelText('Tên đăng nhập')
    await userEvent.clear(field)
    await userEvent.type(field, 'gs.moi')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText(/Tên đăng nhập này đã có người dùng/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Tên đăng nhập')).toHaveValue('gs.moi')
  })

  it('keeps a refused permissions save inside the Sửa dialog (M8, NL-09)', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    setMemberships.mockRejectedValue(new Error('Không lưu được quyền'))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Thành viên BB2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText(/Chưa lưu: Dự án và công việc -- Không lưu được quyền/)).toBeInTheDocument()
  })

  it('saves only what changed, in order, and stops at a refusal saying what was saved (NL-09)', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    setPassword.mockRejectedValue(new Error('Mật khẩu bị từ chối'))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    const login = within(dialog).getByLabelText('Tên đăng nhập')
    await userEvent.clear(login)
    await userEvent.type(login, 'gs.moi')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Thành viên BB2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đổi' }))
    expect(await within(dialog).findByText(
      /Đã lưu: Tên đăng nhập\. Chưa lưu: Mật khẩu, Dự án và công việc -- Mật khẩu bị từ chối/,
    )).toBeInTheDocument()
    expect(renameUser).toHaveBeenCalledWith('u7', 'gs.moi')
    expect(setMemberships).not.toHaveBeenCalled()
    // What was saved is re-read; the dialog keeps what was typed.
    await waitFor(() => expect(listGsUsers).toHaveBeenCalledTimes(2))
    expect(within(dialog).getByLabelText('Mật khẩu')).toHaveValue('Bh7@Deck2026')
  })

  it('re-runs only the steps not yet saved when Lưu is pressed again after a refusal (M3)', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    setPassword.mockRejectedValueOnce(new Error('Mật khẩu bị từ chối'))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    const login = within(dialog).getByLabelText('Tên đăng nhập')
    await userEvent.clear(login)
    await userEvent.type(login, 'gs.moi')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Thành viên BB2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đổi' }))
    expect(await within(dialog).findByText(/Đã lưu: Tên đăng nhập\. Chưa lưu: Mật khẩu, Dự án và công việc/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đổi' }))
    expect(await screen.findByText('Đã lưu: Tên đăng nhập, Mật khẩu, Dự án và công việc')).toBeInTheDocument()
    expect(renameUser).toHaveBeenCalledTimes(1)
    expect(setPassword).toHaveBeenCalledTimes(2)
    expect(setMemberships).toHaveBeenCalledTimes(1)
  })

  it('names the new login in the password confirmation and the reveal when both change in one save (N3)', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    const login = within(dialog).getByLabelText('Tên đăng nhập')
    await userEvent.clear(login)
    await userEvent.type(login, 'gs.moi')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await screen.findByText('Đổi mật khẩu cho gs.moi?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn đổi' }))
    expect(await screen.findByText('Mật khẩu của gs.moi')).toBeInTheDocument()
    expect(screen.queryByText('Mật khẩu của gs1')).toBeNull()
  })

  it('joins the password field, its copy and its generate buttons into one compact group (N2)', async () => {
    revealPassword.mockResolvedValue('s3cret')
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    const input = within(dialog).getByLabelText('Mật khẩu')
    const group = input.closest('.ant-space-compact') as HTMLElement
    const check = () => {
      const copy = within(dialog).getByRole('button', { name: 'Sao chép mật khẩu' })
      const generate = within(dialog).getByRole('button', { name: 'Sinh mật khẩu' })
      // Direct children, so the compact join reaches them: no wrapper span.
      for (const b of [copy, generate]) {
        expect(b.parentElement).toBe(group)
        expect(b).toHaveClass('ant-btn-compact-item')
      }
      expect(generate).toHaveClass('ant-btn-compact-last-item')
      // One control height (CTL-02): no size of their own, and the field at
      // the theme's height like its buttons (an affix input is a pixel taller
      // by itself; 38 in the admin theme, antd's default in this render).
      expect((input.closest('.ant-input-affix-wrapper') as HTMLElement).style.height)
        .toBe(`${antdTheme.getDesignToken().controlHeight}px`)
      expect(copy).not.toHaveClass('ant-btn-sm')
      expect(copy).not.toHaveClass('ant-btn-lg')
    }
    // Disabled while empty, enabled once the eye has filled it.
    expect(within(dialog).getByRole('button', { name: 'Sao chép mật khẩu' })).toBeDisabled()
    check()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hiện mật khẩu' }))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Sao chép mật khẩu' })).toBeEnabled())
    check()
  })

  it('does not hold a rename back on a stored legacy password shorter than the rule, shown by the eye (N4)', async () => {
    revealPassword.mockResolvedValue('abc')
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hiện mật khẩu' }))
    await waitFor(() => expect(within(dialog).getByLabelText('Mật khẩu')).toHaveValue('abc'))
    await new Promise((r) => setTimeout(r, 50))
    expect(within(dialog).queryByText(/Tối thiểu/)).toBeNull()
    const name = within(dialog).getByLabelText('Họ tên')
    await userEvent.clear(name)
    await userEvent.type(name, 'GS Một Mới')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(renameAccount).toHaveBeenCalledWith('u7', 'GS Một Mới'))
    expect(setPassword).not.toHaveBeenCalled()
    expect(screen.queryByText(/Tối thiểu/)).toBeNull()
  })

  it('does not ask again for a password already saved when a later step is retried (M3)', async () => {
    listProjectNames.mockResolvedValue(PROJECTS)
    setMemberships.mockRejectedValueOnce(new Error('Không lưu được quyền'))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Thành viên BB2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn đổi' }))
    expect(await within(dialog).findByText(/Đã lưu: Mật khẩu\. Chưa lưu: Dự án và công việc -- Không lưu được quyền/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    // The new password is the admin's to read out: it still opens once everything is saved.
    // (By text: the closing Sửa dialog lingers in jsdom.)
    expect(await screen.findByText('Mật khẩu của gs1')).toBeInTheDocument()
    expect(await screen.findByText('Bh7@Deck2026')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Vẫn đổi' })).toBeNull()
    expect(setPassword).toHaveBeenCalledTimes(1)
    expect(setMemberships).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('Đã lưu: Mật khẩu, Dự án và công việc')).toBeInTheDocument()
  })

  it('renames an account\'s full name from the Sửa dialog (NL-09)', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    const name = within(dialog).getByLabelText('Họ tên')
    expect(name).toHaveValue('GS Một')
    await userEvent.clear(name)
    await userEvent.type(name, 'GS Một Mới')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(renameAccount).toHaveBeenCalledWith('u7', 'GS Một Mới'))
    expect(await screen.findByText('Đã đổi tên')).toBeInTheDocument()
    expect(setPassword).not.toHaveBeenCalled()
    expect(renameUser).not.toHaveBeenCalled()
  })

  it('shows the GS project matrix only once the project list has loaded, and a late list changes nothing (C1)', async () => {
    let resolveProjects: (rows: typeof PROJECTS) => void = () => {}
    listProjectNames.mockReturnValue(new Promise((resolve) => { resolveProjects = resolve }))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    expect(within(dialog).getByText('Đang tải danh sách dự án…')).toBeInTheDocument()
    expect(within(dialog).queryAllByRole('checkbox')).toHaveLength(0)
    const lưu = within(dialog).getByRole('button', { name: 'Lưu' })
    expect(lưu).toBeDisabled()
    const name = within(dialog).getByLabelText('Họ tên')
    await userEvent.clear(name)
    await userEvent.type(name, 'GS Một Mới')
    // Still loading: nothing is sent before the admin can see the memberships.
    expect(lưu).toBeDisabled()
    resolveProjects(PROJECTS)
    expect(await within(dialog).findByRole('checkbox', { name: 'Thành viên BB1' })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'Thành viên BB2' })).not.toBeChecked()
    expect(within(dialog).queryByText('Đang tải danh sách dự án…')).toBeNull()
    await waitFor(() => expect(lưu).toBeEnabled())
    await userEvent.click(lưu)
    await waitFor(() => expect(renameAccount).toHaveBeenCalledWith('u7', 'GS Một Mới'))
    expect(await screen.findByText('Đã đổi tên')).toBeInTheDocument()
    expect(setMemberships).not.toHaveBeenCalled()
  })

  it('keeps Lưu disabled when the project list arrives after the dialog opened and nothing changed (C1)', async () => {
    let resolveProjects: (rows: typeof PROJECTS) => void = () => {}
    listProjectNames.mockReturnValue(new Promise((resolve) => { resolveProjects = resolve }))
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    resolveProjects(PROJECTS)
    expect(await within(dialog).findByRole('checkbox', { name: 'Thành viên BB1' })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeDisabled()
  })

  describe('when the project list fails, only what needs it waits (N1)', () => {
    const rename = async (dialog: HTMLElement, to: string) => {
      const name = within(dialog).getByLabelText('Họ tên')
      await userEvent.clear(name)
      await userEvent.type(name, to)
    }

    it('saves a Visitor rename while the list is still loading', async () => {
      listProjectNames.mockReturnValue(new Promise(() => {}))
      renderScreen()
      await screen.findByText('gs2')
      const dialog = await openEdit('GS Hai')
      await rename(dialog, 'GS Hai Mới')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(renameAccount).toHaveBeenCalledWith('u9', 'GS Hai Mới'))
    })

    it('saves a Visitor rename after the list failed', async () => {
      listProjectNames.mockRejectedValue(new Error('network down'))
      renderScreen()
      await screen.findByText('gs2')
      const dialog = await openEdit('GS Hai')
      await rename(dialog, 'GS Hai Mới')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(renameAccount).toHaveBeenCalledWith('u9', 'GS Hai Mới'))
    })

    it('saves an employee rename after the list failed', async () => {
      listProjectNames.mockRejectedValue(new Error('network down'))
      renderScreen()
      await screen.findByText('Lê Văn A')
      const dialog = await openEdit('Lê Văn A')
      await rename(dialog, 'Lê Văn Á')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(updateEmployee).toHaveBeenCalledWith('e1', { fullName: 'Lê Văn Á' }))
    })

    it('says in the GS dialog why the matrix is missing, and still saves the other fields', async () => {
      listProjectNames.mockRejectedValue(new Error('network down'))
      renderScreen()
      await screen.findByText('gs1')
      const dialog = await openEdit('GS Một')
      expect(await within(dialog).findByText(/Không tải được danh sách dự án/)).toBeInTheDocument()
      expect(within(dialog).queryByText('Đang tải danh sách dự án…')).toBeNull()
      expect(within(dialog).queryAllByRole('checkbox')).toHaveLength(0)
      await rename(dialog, 'GS Một Mới')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(renameAccount).toHaveBeenCalledWith('u7', 'GS Một Mới'))
      expect(setMemberships).not.toHaveBeenCalled()
    })

    it('blocks a change to GS, which needs a project, and says why', async () => {
      listProjectNames.mockRejectedValue(new Error('network down'))
      renderScreen()
      await screen.findByText('Lê Văn A')
      const dialog = await openEdit('Lê Văn A')
      await userEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Phân quyền' })).getByLabelText('GS'))
      expect(await within(dialog).findByText(/Không tải được danh sách dự án/)).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeDisabled()
    })
  })

  it('keeps a membership of a project missing from the list when another project changes (C1)', async () => {
    listGsUsers.mockResolvedValue([
      account({ id: 'u7', username: 'gs1', fullName: 'GS Một', role: 'gs', projects: [member('p1', 'BB1'), member('p3', 'BB3', { allWorks: false, workIds: ['w9'] })] }),
    ])
    listProjectNames.mockResolvedValue(PROJECTS)
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Thành viên BB2' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(setMemberships).toHaveBeenCalledTimes(1))
    expect(setMemberships.mock.calls[0][1]).toEqual([
      { projectId: 'p1', allWorks: true, workIds: [] },
      { projectId: 'p2', allWorks: true, workIds: [] },
      { projectId: 'p3', allWorks: false, workIds: ['w9'] },
    ])
  })

  it('says "Mọi dự án" for a Visitor in the lock, hide and password dialogs, and names no GS (M9)', async () => {
    renderScreen()
    await screen.findByText('gs2')
    await userEvent.click(within(rowOf('GS Hai')).getByRole('button', { name: 'Khoá tài khoản' }))
    let dialog = await dialogOf('Khoá tài khoản gs2?')
    expect(within(dialog).getByText('Mọi dự án')).toBeInTheDocument()
    expect(within(dialog).queryByText('BB2')).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))

    await userEvent.click(within(rowOf('GS Hai')).getByRole('button', { name: 'Ẩn tài khoản' }))
    dialog = await dialogOf('Ẩn tài khoản gs2?')
    expect(within(dialog).getByText('Mọi dự án')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))

    await userEvent.click(within(rowOf('GS Hai')).getByRole('button', { name: 'Sửa' }))
    // By its title: the two closed confirmations are still leaving the DOM in jsdom.
    const edit = await dialogOf('Sửa · GS Hai')
    await userEvent.type(within(edit).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    dialog = await dialogOf('Đổi mật khẩu cho gs2?')
    expect(within(dialog).getByText('Mọi dự án')).toBeInTheDocument()
    expect(consequenceItems(dialog)).toEqual(['Người dùng không nhận được thông báo nào', 'Anh tự giao mật khẩu mới, hiện ra ngay sau bước này'])
  })
})

describe('NhanLucScreen — Ngưng projects in the GS assignment (R-INACTIVE)', () => {
  const WITH_NGUNG = [...PROJECTS, { id: 'p3', name: 'BB3 cũ', code: 'BB3', active: false }]

  beforeEach(() => {
    listProjectNames.mockResolvedValue(WITH_NGUNG)
    listGsUsers.mockResolvedValue([
      account({ id: 'u7', username: 'gs1', fullName: 'GS Một', role: 'gs', projects: [member('p1', 'BB1'), member('p3', 'BB3 cũ')] }),
      account({ id: 'u8', username: 'gs3', fullName: 'GS Ba', role: 'gs', projects: [member('p1', 'BB1')] }),
    ])
  })

  it('reads every project, Ngưng included, so no membership can drop out of the list', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await waitFor(() => expect(listProjectNames).toHaveBeenCalled())
    for (const [options] of listProjectNames.mock.calls) {
      expect((options as { activeOnly?: boolean } | undefined)?.activeOnly).toBeFalsy()
    }
  })

  it('offers no Ngưng project to a new GS', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm nhân lực' }))
    const dialog = await screen.findByRole('dialog', { name: 'Thêm nhân lực' })
    await userEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Phân quyền' })).getByLabelText('GS'))
    expect(await optionTitles('Dự án', dialog)).toEqual(['BB1', 'BB2'])
  })

  it('keeps a Ngưng project in the matrix of a GS assigned to it, ticked, so it can be removed', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    expect(await within(dialog).findByRole('checkbox', { name: 'Thành viên BB3 cũ' })).toBeChecked()
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Thành viên BB3 cũ' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(setMemberships).toHaveBeenCalledWith('u7', [
      { projectId: 'p1', allWorks: true, workIds: [] },
    ]))
  })

  it('hides a Ngưng project from the matrix of a GS not assigned to it', async () => {
    renderScreen()
    await screen.findByText('gs3')
    const dialog = await openEdit('GS Ba')
    expect(await within(dialog).findByRole('checkbox', { name: 'Thành viên BB2' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: 'Thành viên BB3 cũ' })).toBeNull()
  })
})

describe('NhanLucScreen — a Thủ kho in the confirmations (VT-ROLE-1)', () => {
  const dialogOf = async (title: string) => (await screen.findByText(title)).closest('.ant-modal') as HTMLElement

  it('names Kho vật tư, not a project, in the lock and hide dialogs', async () => {
    listGsUsers.mockResolvedValue([account({ id: 'u8', username: 'kho1', fullName: 'Kho Một', role: 'storekeeper', projects: [] })])
    renderScreen()
    await screen.findByText('kho1')
    await userEvent.click(within(rowOf('Kho Một')).getByRole('button', { name: 'Khoá tài khoản' }))
    let dialog = await dialogOf('Khoá tài khoản kho1?')
    expect(within(dialog).getByText('Kho vật tư')).toBeInTheDocument()
    expect(within(dialog).queryByText('chưa gán dự án')).toBeNull()
    expect(within(dialog).getByText('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi vật tư')).toBeInTheDocument()
    expect(within(dialog).queryByText(/ngừng ghi tiến độ/)).toBeNull()
    // A Thủ kho holds no project (R-SKMEM): nothing to keep for the unlock.
    expect(within(dialog).queryByText('Dự án và công việc đã gán giữ nguyên cho lần mở khoá')).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))

    await userEvent.click(within(rowOf('Kho Một')).getByRole('button', { name: 'Ẩn tài khoản' }))
    dialog = await dialogOf('Ẩn tài khoản kho1?')
    expect(within(dialog).getByText('Kho vật tư')).toBeInTheDocument()
    expect(within(dialog).getByText('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi vật tư')).toBeInTheDocument()
    expect(within(dialog).queryByText(/ngừng ghi tiến độ/)).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))

    await userEvent.click(within(rowOf('Kho Một')).getByRole('button', { name: 'Sửa' }))
    const edit = await dialogOf('Sửa · Kho Một')
    await userEvent.type(within(edit).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    dialog = await dialogOf('Đổi mật khẩu cho kho1?')
    expect(within(dialog).getByText('Kho vật tư')).toBeInTheDocument()
  })

  it('asks a Thủ kho turning GS for a project', async () => {
    listGsUsers.mockResolvedValue([account({ id: 'u8', username: 'kho1', fullName: 'Kho Một', role: 'storekeeper', projects: [] })])
    listProjectNames.mockResolvedValue(PROJECTS)
    renderScreen()
    await screen.findByText('kho1')
    await userEvent.click(within(rowOf('Kho Một')).getByRole('button', { name: 'Sửa' }))
    const edit = await dialogOf('Sửa · Kho Một')
    await userEvent.click(within(within(edit).getByRole('radiogroup', { name: 'Phân quyền' })).getByLabelText('GS'))
    expect(await within(edit).findByRole('combobox', { name: 'Dự án' })).toBeInTheDocument()
  })
})

describe('NhanLucScreen — no trash icon where nothing is deleted (NL-10)', () => {
  /** The confirmation holding this text: its head icon, as an antd icon class. */
  const headIcon = async (text: string | RegExp) => {
    const modal = (await screen.findByText(text)).closest('.ant-modal') as HTMLElement
    expect(modal.querySelector('.anticon-delete')).toBeNull()
    return modal
  }

  it('locks an account under a lock', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Khoá tài khoản' }))
    expect((await headIcon('Tài khoản bị khoá, không bị xoá:')).querySelector('.anticon-lock')).not.toBeNull()
  })

  it('hides an account under an eye-invisible', async () => {
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Ẩn tài khoản' }))
    const modal = await headIcon('Tài khoản bị khoá và ẩn khỏi danh sách, không bị xoá:')
    expect(modal.querySelector('.anticon-eye-invisible')).not.toBeNull()
  })

  it('locks an employee under a lock', async () => {
    renderScreen()
    await screen.findByText('Lê Văn A')
    await userEvent.click(within(rowOf('Lê Văn A')).getByRole('button', { name: 'Khoá nhân viên' }))
    expect((await headIcon('Nhân viên nghỉ làm, không bị xoá:')).querySelector('.anticon-lock')).not.toBeNull()
  })

  it('turns a GS into an employee under a lock', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    await userEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Phân quyền' })).getByLabelText('Nhân viên'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect((await headIcon('Tài khoản bị khoá và ẩn, không bị xoá:')).querySelector('.anticon-lock')).not.toBeNull()
  })

  it('replaces a password under a key, not a trash can', async () => {
    renderScreen()
    await screen.findByText('gs1')
    const dialog = await openEdit('GS Một')
    await userEvent.type(within(dialog).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect((await headIcon('Đổi mật khẩu cho gs1?')).querySelector('.anticon-key')).not.toBeNull()
  })
})

describe('NhanLucScreen — the page error clears on the next step (NL-10)', () => {
  const failReveal = async () => {
    revealPassword.mockRejectedValue(new Error('Không đọc được mật khẩu'))
    renderScreen()
    await screen.findByText('gs1')
    await userEvent.click(within(rowOf('GS Một')).getByRole('button', { name: 'Xem mật khẩu' }))
    expect(await screen.findByText('Không đọc được mật khẩu')).toBeInTheDocument()
  }

  it('clears when a filter of the bar changes', async () => {
    await failReveal()
    await chooseOption('Phân quyền', 'GS', bar())
    await waitFor(() => expect(screen.queryByText('Không đọc được mật khẩu')).toBeNull())
  })

  it('clears when a typed search applies', async () => {
    await failReveal()
    await userEvent.type(search(), 'gs')
    await waitFor(() => expect(screen.queryByText('Không đọc được mật khẩu')).toBeNull())
  })

  it('clears when the filter bar is applied with Enter', async () => {
    await failReveal()
    await userEvent.type(search(), 'gs{Enter}')
    await waitFor(() => expect(screen.queryByText('Không đọc được mật khẩu')).toBeNull())
  })

  it('clears when another row action starts', async () => {
    await failReveal()
    await userEvent.click(within(rowOf('Lê Văn A')).getByRole('button', { name: 'Khoá nhân viên' }))
    await waitFor(() => expect(screen.queryByText('Không đọc được mật khẩu')).toBeNull())
  })

  it('clears when a row action that runs at once starts, before its own result', async () => {
    await failReveal()
    let settle!: (p: string) => void
    revealPassword.mockReturnValue(new Promise<string>((resolve) => { settle = resolve }))
    await userEvent.click(within(rowOf('GS Hai')).getByRole('button', { name: 'Xem mật khẩu' }))
    await waitFor(() => expect(screen.queryByText('Không đọc được mật khẩu')).toBeNull())
    settle('x')
  })
})

describe('NhanLucScreen — a Nhà thầu (GT-ROLE-7, R-ROLECHG)', () => {
  const dialogOf = async (title: string) => (await screen.findByText(title)).closest('.ant-modal') as HTMLElement
  const NT = account({ id: 'u6', username: 'nt1', fullName: 'Thầu Một', role: 'contractor', projects: [] })

  it('shows the role read-only in Sửa, with no way to change it and no projects', async () => {
    listGsUsers.mockResolvedValue([NT])
    listProjectNames.mockResolvedValue(PROJECTS)
    renderScreen()
    await screen.findByText('nt1')
    const edit = within(rowOf('Thầu Một')).getByRole('button', { name: 'Sửa' })
    await userEvent.hover(edit.parentElement as HTMLElement)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Sửa · họ tên, đăng nhập, mật khẩu')
    await userEvent.click(edit)
    // By its title: the tooltip left in the page can take the dialog's test id.
    const dialog = await dialogOf('Sửa · Thầu Một')
    expect(within(dialog).queryByRole('radiogroup', { name: 'Phân quyền' })).toBeNull()
    expect(within(dialog).queryAllByRole('radio')).toEqual([])
    expect(within(dialog).getByText('Nhà thầu')).toBeInTheDocument()
    expect(within(dialog).getByText('Nhà thầu đăng nhập để cập nhật tiến độ các gói thầu được giao.')).toBeInTheDocument()
    expect(within(dialog).queryByText('Dự án và công việc')).toBeNull()
    expect(within(dialog).queryByRole('combobox', { name: 'Dự án' })).toBeNull()
    expect(within(dialog).getByLabelText('Tên đăng nhập')).toHaveValue('nt1')
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toBeDisabled()
  })

  it('still renames it and sets its password, and never asks to change its role', async () => {
    listGsUsers.mockResolvedValue([NT])
    renderScreen()
    await screen.findByText('nt1')
    await userEvent.click(within(rowOf('Thầu Một')).getByRole('button', { name: 'Sửa' }))
    const edit = await dialogOf('Sửa · Thầu Một')
    const name = within(edit).getByLabelText('Họ tên')
    await userEvent.clear(name)
    await userEvent.type(name, 'Thầu Hai')
    await userEvent.type(within(edit).getByLabelText('Mật khẩu'), 'Bh7@Deck2026')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    const confirm = await dialogOf('Đổi mật khẩu cho nt1?')
    expect(within(confirm).getByText('Gói thầu được giao')).toBeInTheDocument()
    expect(within(confirm).queryByText('chưa gán dự án')).toBeNull()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Vẫn đổi' }))
    await waitFor(() => expect(setPassword).toHaveBeenCalledWith('u6', 'Bh7@Deck2026'))
    expect(renameAccount).toHaveBeenCalledWith('u6', 'Thầu Hai')
    expect(changeRole).not.toHaveBeenCalled()
    expect(setMemberships).not.toHaveBeenCalled()
  })

  it('names its packages, not a project, in the lock and hide dialogs', async () => {
    listGsUsers.mockResolvedValue([NT])
    renderScreen()
    await screen.findByText('nt1')
    await userEvent.click(within(rowOf('Thầu Một')).getByRole('button', { name: 'Khoá tài khoản' }))
    let dialog = await dialogOf('Khoá tài khoản nt1?')
    expect(within(dialog).getByText('Gói thầu được giao')).toBeInTheDocument()
    expect(within(dialog).queryByText('chưa gán dự án')).toBeNull()
    expect(within(dialog).getByText('Mất quyền truy cập ngay, cả máy tính bảng đang mở cũng ngừng ghi tiến độ')).toBeInTheDocument()
    expect(within(dialog).getByText('Gói thầu đã giao giữ nguyên cho lần mở khoá')).toBeInTheDocument()
    expect(within(dialog).queryByText('Dự án và công việc đã gán giữ nguyên cho lần mở khoá')).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vẫn khoá' }))
    await waitFor(() => expect(deactivateGsUser).toHaveBeenCalledWith('u6'))

    await userEvent.click(within(rowOf('Thầu Một')).getByRole('button', { name: 'Ẩn tài khoản' }))
    dialog = await dialogOf('Ẩn tài khoản nt1?')
    expect(within(dialog).getByText('Gói thầu được giao')).toBeInTheDocument()
  })

  it.each([
    ['a locked Nhà thầu', account({ id: 'u6', username: 'nt1', fullName: 'Thầu Một', role: 'contractor', active: false }), 'Thầu Một',
      'Mở khoá · đăng nhập lại được, gói thầu giữ nguyên'],
    ['a locked GS', account({ id: 'u7', username: 'gs1', fullName: 'GS Một', active: false }), 'GS Một',
      'Mở khoá · đăng nhập lại được, dự án giữ nguyên'],
  ])('says what %s keeps on Mở khoá', async (_who, user, name, tooltip) => {
    listGsUsers.mockResolvedValue([user])
    renderScreen()
    await screen.findByText(name)
    const unlock = within(rowOf(name)).getByRole('button', { name: 'Mở khoá' })
    await userEvent.hover(unlock.parentElement as HTMLElement)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(tooltip)
  })
})
