import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_MANPOWER, RP_OVERTIME, RP_ROLES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { DayKey, GtManpowerSheetData, GtRole, GtShift } from '../../../domain/goithau/types'
import { expectOneHeight } from '../../../test/controls'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { ManpowerEntryCard, type ManpowerRequest } from './ManpowerEntryCard'

const role = vi.hoisted(() => ({ value: 'contractor' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ loadManpowerSheet: vi.fn(), saveManpowerSheet: vi.fn() }))
vi.mock('../../../lib/goithauApi/manpower', () => ({
  loadManpowerSheet: (p: string, d: string, s: string) => api.loadManpowerSheet(p, d, s),
  saveManpowerSheet: (input: unknown) => api.saveManpowerSheet(input),
}))

const TODAY = '2026-12-12'
const PKG_ID = DAILY_RP.pkg.id

/** The fixture's sheet of (day, shift), as loadManpowerSheet returns it. */
function sheetOf(day: DayKey, shift: GtShift): GtManpowerSheetData {
  const rows = RP_MANPOWER.filter((r) => r.workDate === day && r.shift === shift)
    .map(({ roleId, itemId, headcount }) => ({ roleId, itemId, headcount }))
  const overtime = RP_OVERTIME.filter((o) => o.workDate === day && o.shift === shift)
    .map(({ itemId, hours }) => ({ itemId, hours }))
  return {
    sheet: rows.length + overtime.length === 0
      ? null
      : { packageId: PKG_ID, workDate: day, shift, note: '', updatedAt: `${day}T10:00:00Z`, updatedByName: 'Thợ TPP' },
    rows,
    overtime,
  }
}

const onSaved = vi.fn()
const onBusy = vi.fn()

function renderCard(
  { roles = RP_ROLES, request = null, today = TODAY, hoursPerShift = DAILY_RP.pkg.hoursPerShift, onClose }: {
    roles?: GtRole[]; request?: ManpowerRequest | null; today?: DayKey; hoursPerShift?: number; onClose?: () => void
  } = {},
) {
  const data = { ...DAILY_RP, pkg: { ...DAILY_RP.pkg, hoursPerShift } }
  const value = { data, urls: {}, ...derivePackage(data), reload: vi.fn() }
  const ui = (r: ManpowerRequest | null) => (
    <MemoryRouter>
      <GtPackageContext.Provider value={value}>
        <ManpowerEntryCard roles={roles} today={today} request={r} onSaved={onSaved} onBusy={onBusy} onClose={onClose} />
      </GtPackageContext.Provider>
    </MemoryRouter>
  )
  const view = renderApp(ui(request))
  // renderApp's AntApp wrapper is part of the tree: a rerender without it would mount the card afresh.
  return { ...view, rerenderWith: (r: ManpowerRequest | null) => view.rerender(<AntApp>{ui(r)}</AntApp>) }
}

const input = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement
const card = () => screen.getByRole('heading', { name: 'Nhập nhân lực' }).closest('section') as HTMLElement
const lastDialog = () => screen.getAllByRole('dialog').at(-1) as HTMLElement

async function typeInto(name: string, text: string) {
  const el = input(name)
  await userEvent.clear(el)
  if (text !== '') await userEvent.type(el, text)
  fireEvent.blur(el)
}

async function pickDay(day: DayKey) {
  await userEvent.click(screen.getByLabelText('Ngày'))
  const cell = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
    if (!found) throw new Error(`no cell ${day}`)
    return found
  })
  await userEvent.click(cell)
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'contractor'
  onSaved.mockReset()
  onBusy.mockReset()
  api.loadManpowerSheet.mockReset().mockImplementation((_p: string, d: DayKey, s: GtShift) => Promise.resolve(sheetOf(d, s)))
  api.saveManpowerSheet.mockReset().mockResolvedValue(undefined)
})
afterEach(() => restore())

describe('ManpowerEntryCard (GT-MP-2, GT-MP-4)', () => {
  it('opens today\'s day shift and reads that sheet', async () => {
    renderCard()
    await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, TODAY, 'day'))
    expect(screen.getByLabelText('Ngày')).toHaveValue('12/12/2026')
    expect(within(card()).getByText('Ca ngày')).toBeInTheDocument()
    expect(await screen.findByRole('spinbutton', { name: 'Foreman' })).toHaveValue('')
    expectNoSpecIds()
  })

  it('loads the chosen (day, shift) into the form: indirect roles, one card per leaf with its direct roles and OT', async () => {
    renderCard({ request: { day: '2026-12-11', shift: 'day', seq: 1 } })
    await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-11', 'day'))
    await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
    expect(input('Line QC')).toHaveValue('1')
    expect(input('Supervisor')).toHaveValue('1')
    // Indirect roles have no item; direct roles are per leaf.
    expect(screen.queryByRole('spinbutton', { name: 'Painter' })).toBeNull()
    expect(input('Painter · 1.1.1 Structure')).toHaveValue('10')
    expect(input('Helper · 1.1.1 Structure')).toHaveValue('5')
    expect(input('Blaster · 1.1.1 Structure')).toHaveValue('')
    expect(input('Painter · 1.1.2 Truss Row')).toHaveValue('2')
    expect(input('Tăng ca (giờ) · 1.1.2 Truss Row')).toHaveValue('4,00')
    expect(input('Tăng ca (giờ) · 1.2 Floor CD')).toHaveValue('')
    const leafTitles = [...card().querySelectorAll('[data-testid="mp-leaf"] h3')].map((h) => h.textContent)
    expect(leafTitles).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD'])
    expect(screen.getByRole('textbox', { name: 'Ghi chú' })).toHaveValue('')
  })

  it('shows the totals of the sheet and of each leaf, hours = people × hours per shift + OT', async () => {
    renderCard({ request: { day: '2026-12-11', shift: 'day', seq: 1 } })
    await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
    // 3 indirect + 17 direct people; 24 + 136 + 4 OT hours.
    expect(screen.getByTestId('mp-total')).toHaveTextContent('Tổng: 20 người · 164,00 giờ')
    const leaf = (label: string) => [...card().querySelectorAll<HTMLElement>('[data-testid="mp-leaf"]')]
      .find((el) => el.querySelector('h3')?.textContent === label) as HTMLElement
    expect(leaf('1.1.1 Structure')).toHaveTextContent('Tổng: 15 người · 120,00 giờ')
    expect(leaf('1.1.2 Truss Row')).toHaveTextContent('Tổng: 2 người · 20,00 giờ')
    expect(leaf('1.2 Floor CD')).toHaveTextContent('Tổng: 0 người · 0,00 giờ')
    // A role line's hours caption.
    expect(within(leaf('1.1.1 Structure')).getByText('80,00 giờ')).toBeInTheDocument()

    await typeInto('Blaster · 1.2 Floor CD', '4')
    expect(screen.getByTestId('mp-total')).toHaveTextContent('Tổng: 24 người · 196,00 giờ')
    expect(leaf('1.2 Floor CD')).toHaveTextContent('Tổng: 4 người · 32,00 giờ')
  })

  it('saves the whole sheet: zeros and blanks dropped, indirect rows without an item', async () => {
    renderCard({ request: { day: '2026-12-11', shift: 'day', seq: 1 } })
    await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
    expect(screen.queryByRole('button', { name: 'Huỷ thay đổi' })).toBeNull()
    await typeInto('Painter · 1.1.1 Structure', '0')
    await typeInto('Line QC', '')
    await typeInto('Blaster · 1.2 Floor CD', '3')
    await typeInto('Tăng ca (giờ) · 1.2 Floor CD', '2,5')
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú' }), 'Mưa chiều')
    expect(screen.getByRole('button', { name: 'Huỷ thay đổi' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
    const sent = api.saveManpowerSheet.mock.calls[0][0]
    expect(sent).toMatchObject({ packageId: PKG_ID, workDate: '2026-12-11', shift: 'day', note: 'Mưa chiều' })
    expect(sent.rows).toHaveLength(5)
    expect(sent.rows).toEqual(expect.arrayContaining([
      { roleId: 'ro-fm', itemId: null, headcount: 1 },
      { roleId: 'ro-sv', itemId: null, headcount: 1 },
      { roleId: 'ro-hp', itemId: 'it-struct', headcount: 5 },
      { roleId: 'ro-pt', itemId: 'it-truss', headcount: 2 },
      { roleId: 'ro-bl', itemId: 'it-floor', headcount: 3 },
    ]))
    expect(sent.overtime).toEqual(expect.arrayContaining([
      { itemId: 'it-truss', hours: 4 },
      { itemId: 'it-floor', hours: 2.5 },
    ]))
    expect(sent.overtime).toHaveLength(2)
    expect(await screen.findByText('Đã lưu nhân lực ngày 11/12/2026 · Ca ngày')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
    // The sheet is read again; the form is clean.
    await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', { name: 'Huỷ thay đổi' })).toBeNull()
  })

  it('saves once on a double tap', async () => {
    let finish: () => void = () => {}
    api.saveManpowerSheet.mockImplementation(() => new Promise<void>((r) => { finish = r }))
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await typeInto('Foreman', '2')
    const save = screen.getByRole('button', { name: 'Lưu' })
    fireEvent.click(save)
    fireEvent.click(save)
    finish()
    await screen.findByText('Đã lưu nhân lực ngày 12/12/2026 · Ca ngày')
    expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1)
  })

  it('says «Đã xoá» when an emptied sheet is saved (the server deletes it)', async () => {
    renderCard({ request: { day: '2026-12-09', shift: 'night', seq: 1 } })
    await waitFor(() => expect(input('Painter · 1.1.1 Structure')).toHaveValue('5'))
    await typeInto('Painter · 1.1.1 Structure', '')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledWith({
      packageId: PKG_ID, workDate: '2026-12-09', shift: 'night', rows: [], overtime: [], note: '',
    }))
    expect(await screen.findByText('Đã xoá nhân lực ngày 09/12/2026 · Ca đêm')).toBeInTheDocument()
  })

  it('offers no save while nothing has changed, and «Huỷ thay đổi» puts the stored sheet back', async () => {
    renderCard({ request: { day: '2026-12-11', shift: 'day', seq: 1 } })
    await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
    expect(screen.getByRole('button', { name: 'Lưu' })).toBeDisabled()
    await typeInto('Foreman', '4')
    expect(screen.getByRole('button', { name: 'Lưu' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ thay đổi' }))
    expect(input('Foreman')).toHaveValue('1')
    expect(screen.getByRole('button', { name: 'Lưu' })).toBeDisabled()
  })

  it('shows the server\'s refusal as is and keeps what was typed', async () => {
    api.saveManpowerSheet.mockRejectedValue(new Error(GT_MSG.entryWindow(3)))
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await typeInto('Foreman', '2')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    expect(await screen.findByText('Chỉ được nhập trong 3 ngày gần nhất')).toBeInTheDocument()
    expect(input('Foreman')).toHaveValue('2')
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('refuses a note over 1000 characters before calling the server', async () => {
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    // The field's maxLength stops typing; a change that slips past it is still refused here.
    fireEvent.change(screen.getByRole('textbox', { name: 'Ghi chú' }), { target: { value: 'x'.repeat(1001) } })
    expect(await screen.findByText(GT_MSG.noteTooLong)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    expect(api.saveManpowerSheet).not.toHaveBeenCalled()
  })

  it('asks before dropping unsaved figures when the day changes', async () => {
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await typeInto('Foreman', '2')
    await pickDay('2026-12-10')
    const confirm = lastDialog()
    expect(confirm).toHaveTextContent('Bỏ thay đổi chưa lưu?')
    expect(confirm).toHaveTextContent('Số liệu vừa nhập của ngày 12/12/2026 · Ca ngày chưa được lưu')
    expect(api.loadManpowerSheet).not.toHaveBeenCalledWith(PKG_ID, '2026-12-10', 'day')
    // Kept: the day and the figure stay.
    await userEvent.click(within(confirm).getByRole('button', { name: 'Huỷ' }))
    expect(screen.getByLabelText('Ngày')).toHaveValue('12/12/2026')
    expect(input('Foreman')).toHaveValue('2')
    // Dropped: the other day is read.
    await pickDay('2026-12-10')
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Bỏ thay đổi' }))
    await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-10', 'day'))
    expect(screen.getByLabelText('Ngày')).toHaveValue('10/12/2026')
    await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
  })

  it('asks before dropping unsaved figures when the shift changes, and changes freely when clean', async () => {
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await chooseOption('Ca', 'Ca đêm')
    await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, TODAY, 'night'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await typeInto('Foreman', '2')
    await chooseOption('Ca', 'Ca ngày')
    expect(lastDialog()).toHaveTextContent('Số liệu vừa nhập của ngày 12/12/2026 · Ca đêm chưa được lưu')
  })

  it('asks before a request from the list or the missing panel replaces unsaved figures', async () => {
    const { rerenderWith } = renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await typeInto('Foreman', '2')
    rerenderWith({ day: '2026-12-09', shift: 'day', seq: 1 })
    await waitFor(() => expect(lastDialog()).toHaveTextContent('Bỏ thay đổi chưa lưu?'))
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Bỏ thay đổi' }))
    await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-09', 'day'))
    expect(screen.getByLabelText('Ngày')).toHaveValue('09/12/2026')
  })

  it('offers a contractor only the days of the window, the admin every day from the package start', async () => {
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await userEvent.click(screen.getByLabelText('Ngày'))
    const cell = (day: string) => document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)!
    await waitFor(() => expect(cell('2026-12-08')).not.toBeNull())
    // Window 3 days: 09/12..12/12.
    expect(cell('2026-12-08')).toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-09')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-12')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-13')).toHaveClass('ant-picker-cell-disabled')
  })

  it('lets the admin pick any day from the package start to today', async () => {
    role.value = 'admin'
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await userEvent.click(screen.getByLabelText('Ngày'))
    const cell = (day: string) => document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)!
    await waitFor(() => expect(cell('2026-12-01')).not.toBeNull())
    expect(cell('2026-11-30')).toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-01')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-08')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-13')).toHaveClass('ant-picker-cell-disabled')
  })

  it('shows an inactive role only where it holds a figure, marked «(ngưng dùng)»', async () => {
    const roles = RP_ROLES.map((r) => (r.id === 'ro-qc' || r.id === 'ro-hp' ? { ...r, active: false } : r))
    renderCard({ roles, request: { day: '2026-12-11', shift: 'day', seq: 1 } })
    await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
    expect(input('Line QC (ngưng dùng)')).toHaveValue('1')
    expect(input('Helper (ngưng dùng) · 1.1.1 Structure')).toHaveValue('5')
    expect(screen.queryByRole('spinbutton', { name: /Helper.*1\.1\.2 Truss Row/ })).toBeNull()
  })

  it('says there is no role yet, with the way to Cấu hình for the admin only', async () => {
    renderCard({ roles: [] })
    expect(await screen.findByText('Chưa có vai trò nhân lực')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Mở Cấu hình' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull()
  })

  it('links the admin to Cấu hình when there is no role', async () => {
    role.value = 'admin'
    renderCard({ roles: [] })
    expect(await screen.findByRole('link', { name: 'Mở Cấu hình' })).toHaveAttribute('href', expect.stringMatching(/\/pk-rp\/cau-hinh$/))
  })

  it('at 390 px: number inputs open the numeric keypad, one control height, the save bar sticks above the tab bar', async () => {
    restore()
    restore = setViewport(390)
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    expect(input('Foreman')).toHaveAttribute('inputmode', 'numeric')
    expect(input('Tăng ca (giờ) · 1.1.1 Structure')).toHaveAttribute('inputmode', 'decimal')
    const bar = screen.getByTestId('mp-save-bar')
    expect(bar.style.position).toBe('sticky')
    expect(card().contains(bar)).toBe(false)
    expect(within(bar).getByRole('button', { name: 'Lưu' })).toBeInTheDocument()
    expectOneHeight(card())
    await typeInto('Foreman', '2')
    expect(within(bar).getByRole('button', { name: 'Huỷ thay đổi' })).toBeInTheDocument()
    expectOneHeight(bar)
  })

  it('at 390 px lays the save bar out in two fixed rows: the totals, then «Huỷ thay đổi» and «Lưu» side by side', async () => {
    restore()
    restore = setViewport(390)
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    const bar = screen.getByTestId('mp-save-bar')
    // Row 1, the totals; row 2, the buttons: nothing moves when a change makes «Huỷ thay đổi» usable.
    expect(within(bar).getByTestId('mp-total').style.flex).toBe('1 1 100%')
    const actions = within(bar).getByTestId('mp-save-actions')
    expect(actions.style.flex).toBe('1 1 100%')
    expect(actions).toHaveStyle({ display: 'flex', flexWrap: 'nowrap' })
    const discard = within(actions).getByRole('button', { name: 'Huỷ thay đổi' })
    const save = within(actions).getByRole('button', { name: 'Lưu' })
    expect(discard).toHaveTextContent('Huỷ thay đổi')
    expect([discard, save].map((b) => b.style.flex)).toEqual(['1 1 0px', '1 1 0px'])
    expect(discard).toBeDisabled()
    expect(save).toBeDisabled()
    await typeInto('Foreman', '2')
    expect(within(actions).getByRole('button', { name: 'Huỷ thay đổi' })).toBeEnabled()
    expect(within(actions).getByRole('button', { name: 'Lưu' })).toBeEnabled()
  })

  it('at 390 px a refused save says why in the save bar, where the thumb is', async () => {
    restore()
    restore = setViewport(390)
    api.saveManpowerSheet.mockRejectedValue(new Error(GT_MSG.entryWindow(3)))
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await typeInto('Foreman', '2')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    const bar = screen.getByTestId('mp-save-bar')
    expect(await within(bar).findByText('Chỉ được nhập trong 3 ngày gần nhất')).toBeInTheDocument()
  })

  it('counts hours with the package\'s hours per shift (10)', async () => {
    renderCard({ hoursPerShift: 10, request: { day: '2026-12-11', shift: 'day', seq: 1 } })
    await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
    // 20 people × 10 + 4 OT.
    expect(screen.getByTestId('mp-total')).toHaveTextContent('Tổng: 20 người · 204,00 giờ')
    const leaf = [...card().querySelectorAll<HTMLElement>('[data-testid="mp-leaf"]')]
      .find((el) => el.querySelector('h3')?.textContent === '1.1.1 Structure') as HTMLElement
    expect(leaf).toHaveTextContent('Tổng: 15 người · 150,00 giờ')
    expect(within(leaf).getByText('100,00 giờ')).toBeInTheDocument()
  })

  it('does not count a note of spaces only as a change', async () => {
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú' }), '   ')
    expect(screen.queryByRole('button', { name: 'Huỷ thay đổi' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Lưu' })).toBeDisabled()
  })

  describe('a save in flight', () => {
    it('locks the day and the shift until it is done', async () => {
      let finish: () => void = () => {}
      api.saveManpowerSheet.mockImplementation(() => new Promise<void>((r) => { finish = r }))
      renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await typeInto('Foreman', '2')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(screen.getByLabelText('Ngày')).toBeDisabled())
      expect(screen.getByRole('combobox', { name: 'Ca' })).toBeDisabled()
      // Nothing typed meanwhile could be lost when the saved sheet is read back.
      expect(screen.getAllByRole('spinbutton').every((el) => (el as HTMLInputElement).disabled)).toBe(true)
      expect(screen.getByRole('textbox', { name: 'Ghi chú' })).toBeDisabled()
      expect(onBusy).toHaveBeenLastCalledWith(true)
      finish()
      await waitFor(() => expect(screen.getByLabelText('Ngày')).toBeEnabled())
      expect(screen.getByRole('combobox', { name: 'Ca' })).toBeEnabled()
      expect(screen.getAllByRole('spinbutton').every((el) => !(el as HTMLInputElement).disabled)).toBe(true)
      expect(screen.getByRole('textbox', { name: 'Ghi chú' })).toBeEnabled()
      expect(onBusy).toHaveBeenLastCalledWith(false)
    })

    it('ends the save when the saved sheet cannot be read back', async () => {
      renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      api.loadManpowerSheet.mockRejectedValueOnce(new Error('Mất kết nối'))
      await typeInto('Foreman', '2')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      expect(await screen.findByText('Mất kết nối')).toBeInTheDocument()
      expect(screen.getByLabelText('Ngày')).toBeEnabled()
      expect(screen.getByRole('combobox', { name: 'Ca' })).toBeEnabled()
      expect(onBusy).toHaveBeenLastCalledWith(false)
    })

    it('tells the tab the save is over when the card goes away mid-save', async () => {
      api.saveManpowerSheet.mockImplementation(() => new Promise<void>(() => {}))
      const { unmount } = renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await typeInto('Foreman', '2')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(true))
      unmount()
      expect(onBusy).toHaveBeenLastCalledWith(false)
    })

    it('leaves the form on the (day, shift) chosen meanwhile, without reading the saved one again', async () => {
      let finish: () => void = () => {}
      api.saveManpowerSheet.mockImplementation(() => new Promise<void>((r) => { finish = r }))
      const { rerenderWith } = renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await typeInto('Foreman', '2')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
      // The log's «Sửa nhân lực» on another sheet, confirmed while the save is held.
      rerenderWith({ day: '2026-12-11', shift: 'day', seq: 1 })
      await waitFor(() => expect(lastDialog()).toHaveTextContent('Bỏ thay đổi chưa lưu?'))
      await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Bỏ thay đổi' }))
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-11', 'day'))
      finish()
      await waitFor(() => expect(input('Painter · 1.1.1 Structure')).toHaveValue('10'))
      expect(screen.getByLabelText('Ngày')).toHaveValue('11/12/2026')
      expect(input('Foreman')).toHaveValue('1')
      await waitFor(() => expect(screen.getByLabelText('Ngày')).toBeEnabled())
      expect(api.loadManpowerSheet.mock.calls.map((c) => `${c[1]} ${c[2]}`)).toEqual(['2026-12-12 day', '2026-12-11 day'])
    })

    it('drops a late read of an earlier (day, shift)', async () => {
      const held: Record<string, (d: GtManpowerSheetData) => void> = {}
      api.loadManpowerSheet.mockImplementation((_p: string, d: DayKey, sh: GtShift) => (d === '2026-12-10'
        ? new Promise<GtManpowerSheetData>((r) => { held[d] = r })
        : Promise.resolve(sheetOf(d, sh))))
      renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await pickDay('2026-12-10')
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-10', 'day'))
      await pickDay('2026-12-11')
      await waitFor(() => expect(input('Painter · 1.1.1 Structure')).toHaveValue('10'))
      held['2026-12-10']({ ...sheetOf('2026-12-10', 'day'), rows: [{ roleId: 'ro-fm', itemId: null, headcount: 9 }] })
      await new Promise((r) => setTimeout(r, 0))
      expect(input('Foreman')).toHaveValue('1')
      expect(screen.getByLabelText('Ngày')).toHaveValue('11/12/2026')
    })
  })

  it('on a desktop the save bar is the card footer', async () => {
    renderCard()
    await screen.findByRole('spinbutton', { name: 'Foreman' })
    const bar = screen.getByTestId('mp-save-bar')
    expect(card().contains(bar)).toBe(true)
    expect(bar.style.position).not.toBe('sticky')
  })

  describe('«Hạng mục hiển thị» (R8-MP-2)', () => {
    const STORAGE_KEY = `pp:gtMpLeaves:u1:${PKG_ID}`
    const leafTitles = () => [...card().querySelectorAll('[data-testid="mp-leaf"] h3')].map((h) => h.textContent)
    const chooser = () => within(card()).getByRole('combobox', { name: 'Hạng mục hiển thị' }).closest('.ant-select') as HTMLElement

    beforeEach(() => localStorage.clear())

    it('shows every leaf by default, the select summarising «Tất cả hạng mục»', async () => {
      renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD'])
      expect(chooser()).toHaveTextContent('Tất cả hạng mục')
      expect(chooser()).not.toHaveTextContent('+')
    })

    it('hides a leaf card for display only, says «N hạng mục», and remembers it per user and package', async () => {
      const view = renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await chooseOption('Hạng mục hiển thị', '1.1.1 Structure', card())
      await waitFor(() => expect(leafTitles()).toEqual(['1.1.2 Truss Row', '1.2 Floor CD']))
      expect(chooser()).toHaveTextContent('2 hạng mục')
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')).toEqual(['it-struct'])
      // Indirect roles are never hidden.
      expect(input('Foreman')).toBeInTheDocument()
      view.unmount()
      renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      expect(leafTitles()).toEqual(['1.1.2 Truss Row', '1.2 Floor CD'])
      await chooseOption('Hạng mục hiển thị', '1.1.1 Structure', card())
      await waitFor(() => expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD']))
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it('keeps a hidden leaf\'s stored figures on save (Review Focus 4)', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(['it-struct']))
      renderCard({ request: { day: '2026-12-11', shift: 'day', seq: 1 } })
      await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
      expect(screen.queryByRole('spinbutton', { name: 'Painter · 1.1.1 Structure' })).toBeNull()
      await typeInto('Painter · 1.1.2 Truss Row', '3')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
      const sent = api.saveManpowerSheet.mock.calls[0][0]
      expect(sent.rows).toHaveLength(6)
      expect(sent.rows).toEqual(expect.arrayContaining([
        { roleId: 'ro-fm', itemId: null, headcount: 1 },
        { roleId: 'ro-qc', itemId: null, headcount: 1 },
        { roleId: 'ro-sv', itemId: null, headcount: 1 },
        { roleId: 'ro-pt', itemId: 'it-struct', headcount: 10 },
        { roleId: 'ro-hp', itemId: 'it-struct', headcount: 5 },
        { roleId: 'ro-pt', itemId: 'it-truss', headcount: 3 },
      ]))
      expect(sent.overtime).toEqual([{ itemId: 'it-truss', hours: 4 }])
    })

    it('saves a leaf hidden after an edit with its stored figures, and a change on hidden leaves only is no change', async () => {
      renderCard({ request: { day: '2026-12-11', shift: 'day', seq: 1 } })
      await waitFor(() => expect(input('Painter · 1.1.1 Structure')).toHaveValue('10'))
      await typeInto('Painter · 1.1.1 Structure', '7')
      expect(screen.getByRole('button', { name: 'Lưu' })).toBeEnabled()
      await chooseOption('Hạng mục hiển thị', '1.1.1 Structure', card())
      await waitFor(() => expect(leafTitles()).toEqual(['1.1.2 Truss Row', '1.2 Floor CD']))
      expect(screen.getByRole('button', { name: 'Lưu' })).toBeDisabled()
      // The totals count what a save would keep.
      expect(screen.getByTestId('mp-total')).toHaveTextContent('Tổng: 20 người · 164,00 giờ')
      await typeInto('Foreman', '2')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
      const sent = api.saveManpowerSheet.mock.calls[0][0]
      expect(sent.rows).toEqual(expect.arrayContaining([
        { roleId: 'ro-fm', itemId: null, headcount: 2 },
        { roleId: 'ro-pt', itemId: 'it-struct', headcount: 10 },
        { roleId: 'ro-hp', itemId: 'it-struct', headcount: 5 },
      ]))
    })

    it('keeps a hidden leaf\'s stored OT on save', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(['it-truss']))
      renderCard({ request: { day: '2026-12-11', shift: 'day', seq: 1 } })
      await waitFor(() => expect(input('Painter · 1.1.1 Structure')).toHaveValue('10'))
      expect(screen.queryByRole('spinbutton', { name: 'Tăng ca (giờ) · 1.1.2 Truss Row' })).toBeNull()
      await typeInto('Tăng ca (giờ) · 1.1.1 Structure', '1,5')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
      const sent = api.saveManpowerSheet.mock.calls[0][0]
      expect(sent.overtime).toHaveLength(2)
      expect(sent.overtime).toEqual(expect.arrayContaining([
        { itemId: 'it-truss', hours: 4 },
        { itemId: 'it-struct', hours: 1.5 },
      ]))
      expect(sent.rows).toEqual(expect.arrayContaining([{ roleId: 'ro-pt', itemId: 'it-truss', headcount: 2 }]))
    })

    it('shows a hidden leaf a missing day asks for, once, without remembering it', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(['it-floor']))
      const { rerenderWith } = renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row'])
      rerenderWith({ day: '2026-12-11', shift: 'day', itemId: 'it-floor', seq: 1 })
      await waitFor(() => expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD']))
      await waitFor(() => expect(screen.getByLabelText('Ngày')).toHaveValue('11/12/2026'))
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')).toEqual(['it-floor'])
      // The next ask without a leaf goes back to the remembered choice.
      rerenderWith({ day: '2026-12-10', shift: 'day', seq: 2 })
      await waitFor(() => expect(screen.getByLabelText('Ngày')).toHaveValue('10/12/2026'))
      expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row'])
    })

    it('keeps an asked leaf and its figures when a second missing row of the same sheet asks for another', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(['it-floor', 'it-truss']))
      const { rerenderWith } = renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      rerenderWith({ day: '2026-12-11', shift: 'day', itemId: 'it-floor', seq: 1 })
      await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
      await typeInto('Blaster · 1.2 Floor CD', '3')
      rerenderWith({ day: '2026-12-11', shift: 'day', itemId: 'it-truss', seq: 2 })
      await waitFor(() => expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD']))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(input('Blaster · 1.2 Floor CD')).toHaveValue('3')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
      expect(api.saveManpowerSheet.mock.calls[0][0].rows).toEqual(expect.arrayContaining([
        { roleId: 'ro-bl', itemId: 'it-floor', headcount: 3 },
      ]))
    })

    it('keeps an asked leaf shown and its figures unsaved when another day\'s ask is refused with «Huỷ»', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(['it-floor']))
      const { rerenderWith } = renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      rerenderWith({ day: '2026-12-11', shift: 'day', itemId: 'it-floor', seq: 1 })
      await waitFor(() => expect(input('Foreman')).toHaveValue('1'))
      await typeInto('Blaster · 1.2 Floor CD', '3')
      rerenderWith({ day: '2026-12-09', shift: 'day', itemId: 'it-truss', seq: 2 })
      await waitFor(() => expect(lastDialog()).toHaveTextContent('Bỏ thay đổi chưa lưu?'))
      await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Huỷ' }))
      expect(leafTitles()).toContain('1.2 Floor CD')
      expect(input('Blaster · 1.2 Floor CD')).toHaveValue('3')
      expect(screen.getByRole('button', { name: 'Lưu' })).toBeEnabled()
      // Another sheet, accepted: only that ask's leaf is shown beyond the choice.
      rerenderWith({ day: '2026-12-10', shift: 'day', itemId: 'it-struct', seq: 3 })
      await waitFor(() => expect(lastDialog()).toHaveTextContent('Bỏ thay đổi chưa lưu?'))
      await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Bỏ thay đổi' }))
      await waitFor(() => expect(screen.getByLabelText('Ngày')).toHaveValue('10/12/2026'))
      expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row'])
    })

    it('shows every leaf when the storage cannot be read', async () => {
      const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
      try {
        renderCard()
        await screen.findByRole('spinbutton', { name: 'Foreman' })
        expect(leafTitles()).toEqual(['1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD'])
      } finally {
        spy.mockRestore()
      }
    })

    it('at 390 px the chooser spans the card under the day and the shift', async () => {
      restore()
      restore = setViewport(390)
      renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      expect(chooser().style.width).toBe('100%')
      expectOneHeight(card())
    })
  })

  describe('«Đóng»', () => {
    const close = () => within(card()).getByRole('button', { name: 'Đóng' })

    it('is offered only when the host can close the card', async () => {
      renderCard()
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      expect(within(card()).queryByRole('button', { name: 'Đóng' })).toBeNull()
    })

    it('closes at once when nothing is unsaved', async () => {
      const onClose = vi.fn()
      renderCard({ onClose })
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await userEvent.click(close())
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('asks before dropping unsaved figures: «Huỷ» keeps them, «Bỏ thay đổi» closes', async () => {
      const onClose = vi.fn()
      renderCard({ onClose })
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await typeInto('Foreman', '2')
      await userEvent.click(close())
      await waitFor(() => expect(lastDialog()).toHaveTextContent('Bỏ thay đổi chưa lưu?'))
      await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Huỷ' }))
      expect(onClose).not.toHaveBeenCalled()
      expect(input('Foreman')).toHaveValue('2')
      await userEvent.click(close())
      await waitFor(() => expect(lastDialog()).toHaveTextContent('Bỏ thay đổi chưa lưu?'))
      await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Bỏ thay đổi' }))
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('waits while a save is in flight', async () => {
      let finish: () => void = () => {}
      api.saveManpowerSheet.mockImplementation(() => new Promise<void>((r) => { finish = r }))
      renderCard({ onClose: vi.fn() })
      await screen.findByRole('spinbutton', { name: 'Foreman' })
      await typeInto('Foreman', '2')
      await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(close()).toBeDisabled())
      finish()
      await waitFor(() => expect(close()).toBeEnabled())
    })
  })
})
