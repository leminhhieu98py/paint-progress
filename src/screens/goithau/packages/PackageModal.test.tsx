import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtContractor, GtPackage } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, openDropdown } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { PackageModal } from './PackageModal'

const api = vi.hoisted(() => ({ savePackage: vi.fn(), listContractors: vi.fn(), saveContractor: vi.fn() }))
vi.mock('../../../lib/goithauApi/packages', () => ({ savePackage: (input: unknown) => api.savePackage(input) }))
vi.mock('../../../lib/goithauApi/contractors', () => ({
  listContractors: () => api.listContractors(),
  saveContractor: (input: unknown) => api.saveContractor(input),
}))

const stamps = { createdAt: '', createdByName: null, updatedAt: '', updatedByName: null }
const HP: GtContractor = { id: 'ct-1', name: 'Hưng Phát', note: null, active: true, ...stamps }
const OLD: GtContractor = { id: 'ct-9', name: 'Cũ', note: null, active: false, ...stamps }
const PROJECTS = [{ id: 'pr-1', name: 'BlockB1', code: 'BB1' }, { id: 'pr-2', name: 'Đại Hùng', code: 'DH' }]

const PKG: GtPackage = {
  id: 'pk-1', code: 'TPP', name: 'Sơn TPP', projectId: 'pr-2', projectCode: 'DH', projectName: 'Đại Hùng',
  contractorId: 'ct-9', contractorName: 'Cũ', startDate: '2026-12-01', endDate: '2027-01-31', status: 'done',
  editWindowDays: 5, ...stamps, hoursPerShift: 8, warnPct: 5, thinnerNormPct: 10,
}

const onSaved = vi.fn()
const onClose = vi.fn()

function renderModal(initial: GtPackage | null = null) {
  return renderApp(
    <PackageModal open initial={initial} contractors={[HP, OLD]} projects={PROJECTS} onClose={onClose} onSaved={onSaved} />,
  )
}

/**
 * The dialog whose title is `title`. Under test antd gives every modal title
 * the same id, so two open dialogs share one accessible name: find by title.
 */
const dialogTitled = (title: string) =>
  screen.getByText(title, { selector: '.ant-modal-title' }).closest('[role="dialog"]') as HTMLElement
const dialog = () => dialogTitled(document.querySelector('.ant-modal-title')?.textContent ?? '')
/** The messages under the dialog's fields. */
const helps = () => [...dialog().querySelectorAll('.ant-form-item-explain-error')].map((e) => e.textContent)
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))

/** Types a day into a DatePicker and confirms it, as a keyboard user would. */
async function typeDay(label: string, ddmmyyyy: string) {
  const input = screen.getByRole('textbox', { name: label })
  await userEvent.click(input)
  await userEvent.type(input, `${ddmmyyyy}{Enter}`)
}

beforeEach(() => {
  setViewport(1280)
  for (const fn of Object.values(api)) fn.mockReset()
  onSaved.mockReset()
  onClose.mockReset()
})

describe('PackageModal (GT-PKG-2)', () => {
  it('asks for every missing field, and sends nothing', async () => {
    renderModal()
    expect(dialogTitled('Thêm gói thầu')).toBeInTheDocument()
    await save()
    await waitFor(() => expect(helps()).toEqual([
      GT_MSG.projectRequired, GT_MSG.contractorRequired, GT_MSG.packageCodeRequired, GT_MSG.packageNameRequired,
      GT_MSG.packageDatesRequired,
    ]))
    expect(api.savePackage).not.toHaveBeenCalled()
  })

  it('refuses an end before the start', async () => {
    renderModal()
    await typeDay('Ngày bắt đầu', '10/12/2026')
    await typeDay('Ngày kết thúc', '01/12/2026')
    await waitFor(() => expect(helps()).toEqual([GT_MSG.packageEndBeforeStart]))
  })

  it('offers only active contractors for a new package', async () => {
    renderModal()
    const dropdown = await openDropdown('Nhà thầu')
    expect([...dropdown.querySelectorAll('.ant-select-item-option')].map((o) => o.getAttribute('title'))).toEqual(['Hưng Phát'])
  })

  it('saves a new package with every field, then hands back its id', async () => {
    api.savePackage.mockResolvedValue('pk-new')
    renderModal()
    await chooseOption('Dự án', 'BlockB1 (BB1)')
    await chooseOption('Nhà thầu', 'Hưng Phát')
    await userEvent.type(screen.getByRole('textbox', { name: 'Mã gói' }), ' RP ')
    await userEvent.type(screen.getByRole('textbox', { name: 'Tên gói' }), 'DailyRP')
    await typeDay('Ngày bắt đầu', '01/12/2026')
    await typeDay('Ngày kết thúc', '31/01/2027')
    await save()
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('pk-new'))
    expect(api.savePackage).toHaveBeenCalledWith({
      id: null, projectId: 'pr-1', contractorId: 'ct-1', code: 'RP', name: 'DailyRP', startDate: '2026-12-01',
      endDate: '2027-01-31', status: 'active', editWindowDays: 3,
    })
  })

  it('edits a package with its values, its own contractor kept even when no longer worked with', async () => {
    api.savePackage.mockResolvedValue('pk-1')
    renderModal(PKG)
    expect(dialogTitled('Sửa gói thầu')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Mã gói' })).toHaveValue('TPP')
    expect(screen.getByRole('spinbutton', { name: 'Số ngày được sửa' })).toHaveValue('5')
    await save()
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('pk-1'))
    expect(api.savePackage).toHaveBeenCalledWith({
      id: 'pk-1', projectId: 'pr-2', contractorId: 'ct-9', code: 'TPP', name: 'Sơn TPP', startDate: '2026-12-01',
      endDate: '2027-01-31', status: 'done', editWindowDays: 5,
    })
  })

  it('names the package\'s own project and contractor before the lists arrive', () => {
    renderApp(<PackageModal open initial={PKG} contractors={[]} projects={[]} onClose={onClose} onSaved={onSaved} />)
    expect(within(dialog()).getByTitle('Đại Hùng (DH)')).toBeInTheDocument()
    expect(within(dialog()).getByTitle('Cũ')).toBeInTheDocument()
  })

  it('shows what the server refuses, and stays open', async () => {
    api.savePackage.mockRejectedValue(new Error(GT_MSG.packageCodeDuplicate('TPP')))
    renderModal(PKG)
    await save()
    expect(await within(dialog()).findByText('Mã gói «TPP» đã có')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('adds a contractor from the list and picks it', async () => {
    api.saveContractor.mockResolvedValue('ct-new')
    api.listContractors.mockResolvedValue([HP, OLD, { ...HP, id: 'ct-new', name: 'Thành Công' }])
    renderModal()
    const dropdown = await openDropdown('Nhà thầu')
    await userEvent.click(within(dropdown).getByRole('button', { name: 'Thêm nhà thầu' }))
    await screen.findByText('Thêm nhà thầu', { selector: '.ant-modal-title' })
    const sub = dialogTitled('Thêm nhà thầu')
    await userEvent.type(within(sub).getByRole('textbox', { name: 'Tên nhà thầu' }), 'Thành Công')
    await userEvent.click(within(sub).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(screen.queryByText('Thêm nhà thầu', { selector: '.ant-modal-title' })).toBeNull())
    await waitFor(() => expect(within(dialog()).getByTitle('Thành Công')).toBeInTheDocument())
  })
})
