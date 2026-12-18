import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_MATERIALS } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { DayKey } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { ReceiptSlipModal } from './ReceiptSlipModal'

const role = vi.hoisted(() => ({ value: 'contractor' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ saveReceiptSlip: vi.fn() }))
vi.mock('../../../lib/goithauApi/stock', () => ({ saveReceiptSlip: (input: unknown) => api.saveReceiptSlip(input) }))

const onClose = vi.fn()
const onSaved = vi.fn()

function renderModal(materials = RP_MATERIALS) {
  return renderApp(<ReceiptSlipModal materials={materials} pkg={DAILY_RP.pkg} onClose={onClose} onSaved={onSaved} />)
}

const dialog = () => screen.getByRole('dialog') as HTMLElement
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
const addLine = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Thêm dòng' }))

/**
 * Picks an option of the named Select inside `root`, in the dropdown that is
 * opening: every line's material select offers the same titles, and the one
 * closed a moment ago may still be leaving (jsdom ends no motion).
 */
async function pick(name: string, option: string, root: HTMLElement) {
  await userEvent.click(within(root).getByRole('combobox', { name }))
  const el = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>(
      '.ant-select-dropdown:not(.ant-select-dropdown-hidden):not(.ant-slide-up-leave)',
    )]
      .flatMap((d) => [...d.querySelectorAll<HTMLElement>('.ant-select-item-option')])
      .filter((o) => o.getAttribute('title') === option)
      .at(-1)
    if (!found) throw new Error(`no option ${option} in ${name}`)
    return found
  })
  await userEvent.click(el)
}

async function fillLine(n: number, material: string, qty?: string) {
  await pick(`Vật tư dòng ${n}`, material, dialog())
  if (qty !== undefined) await userEvent.type(within(dialog()).getByRole('spinbutton', { name: `Số lượng dòng ${n}` }), qty)
}

function setToday(day: DayKey) {
  vi.setSystemTime(new Date(`${day}T03:00:00Z`))
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  setToday('2026-12-12')
  role.value = 'contractor'
  api.saveReceiptSlip.mockReset().mockResolvedValue({ slipId: 's-1', ids: ['r-a', 'r-b'] })
  onClose.mockReset()
  onSaved.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('ReceiptSlipModal («Phiếu nhận», R8-VT-4)', () => {
  it('saves a header and several lines at once, in screen order', async () => {
    renderModal()
    expect(screen.getByRole('dialog', { name: 'Phiếu nhận' })).toBeInTheDocument()
    expect(within(dialog()).getByRole('textbox', { name: 'Số phiếu' })).toBeInTheDocument()
    expect(within(dialog()).getByRole('textbox', { name: 'Ghi chú' })).toBeInTheDocument()
    const lines = within(dialog()).getByRole('table')
    expect([...lines.querySelectorAll('thead th')].map((th) => th.textContent).filter(Boolean)).toEqual(['Vật tư', 'Số lượng'])
    await fillLine(1, 'Interzinc 52E, Grey (Lít)', '10')
    expect(within(dialog()).getByText('Lít')).toBeInTheDocument()
    await addLine()
    // The new line's material is where the cursor goes.
    expect(within(dialog()).getByRole('combobox', { name: 'Vật tư dòng 2' })).toHaveFocus()
    await fillLine(2, 'Acetone (Lít)', '5,5')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Số phiếu' }), ' PN-9 ')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Ghi chú' }), 'Nhập kho')
    await save()
    await waitFor(() => expect(api.saveReceiptSlip).toHaveBeenCalledWith({
      packageId: DAILY_RP.pkg.id, workDate: '2026-12-12', slipNo: 'PN-9', note: 'Nhập kho',
      lines: [{ materialId: 'm-01', qty: 10 }, { materialId: 'm-13', qty: 5.5 }],
    }))
    expect(await screen.findByText('Đã lưu phiếu nhận')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalled()
  })

  it('names the faulty line before calling and marks it: a duplicate, a missing quantity', async () => {
    renderModal()
    await fillLine(1, 'Interzinc 52E, Grey (Lít)', '10')
    await addLine()
    await fillLine(2, 'Interzinc 52E, Grey (Lít)', '1')
    await save()
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Dòng 2: Vật tư «Interzinc 52E, Grey» bị trùng với dòng 1')
    const rows = within(dialog()).getAllByRole('row').slice(1)
    expect(rows[1].querySelector('.ant-select-status-error')).not.toBeNull()
    expect(rows[0].querySelector('.ant-select-status-error')).toBeNull()
    await pick('Vật tư dòng 2', 'Acetone (Lít)', dialog())
    // Changing the marked line clears its refusal.
    expect(within(dialog()).queryByRole('alert')).toBeNull()
    expect(rows[1].querySelector('.ant-select-status-error')).toBeNull()
    await userEvent.clear(within(dialog()).getByRole('spinbutton', { name: 'Số lượng dòng 2' }))
    await save()
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Dòng 2: Số lượng phải lớn hơn 0')
    expect(api.saveReceiptSlip).not.toHaveBeenCalled()
  })

  it('removes a line with «Xoá dòng»; the last line stays', async () => {
    renderModal()
    const removeButtons = () => within(dialog()).getAllByRole('button', { name: 'Xoá dòng' })
    expect(removeButtons()).toHaveLength(1)
    expect(removeButtons()[0]).toBeDisabled()
    await fillLine(1, 'Interzinc 52E, Grey (Lít)', '10')
    await addLine()
    await fillLine(2, 'Acetone (Lít)', '2')
    await userEvent.click(removeButtons()[0])
    expect(removeButtons()).toHaveLength(1)
    await save()
    await waitFor(() => expect(api.saveReceiptSlip).toHaveBeenCalledWith(expect.objectContaining({
      lines: [{ materialId: 'm-13', qty: 2 }],
    })))
  })

  it('shows the server\'s refusal under the lines, marks the line it names, and stays open', async () => {
    api.saveReceiptSlip.mockRejectedValue(new Error('Dòng 1: Vật tư «Interzinc 52E, Grey» đã ngưng dùng'))
    renderModal()
    await fillLine(1, 'Interzinc 52E, Grey (Lít)', '10')
    await save()
    const alert = await within(dialog()).findByRole('alert')
    expect(alert).toHaveTextContent('Dòng 1: Vật tư «Interzinc 52E, Grey» đã ngưng dùng')
    // Under the lines: after the table in the dialog.
    expect(within(dialog()).getByRole('table').compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(dialog()).getAllByRole('row')[1].querySelector('.ant-select-status-error')).not.toBeNull()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('offers active materials only', async () => {
    renderModal(RP_MATERIALS.map((m) => (m.id === 'm-13' ? { ...m, active: false } : m)))
    const offered = await optionTitles('Vật tư dòng 1', dialog())
    expect(offered).toContain('Interzinc 52E, Grey (Lít)')
    expect(offered).not.toContain('Acetone (Lít)')
  })

  it('offers a contractor only the window\'s days for «Ngày»', async () => {
    renderModal()
    await userEvent.click(within(dialog()).getByLabelText('Ngày'))
    const cell = (day: string) => document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)!
    await waitFor(() => expect(cell('2026-12-08')).not.toBeNull())
    expect(cell('2026-12-08')).toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-09')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-13')).toHaveClass('ant-picker-cell-disabled')
  })

  it.each([1512, 1024, 768])('at %i px: a dialog, its lines a table', async (width) => {
    restore()
    restore = setViewport(width)
    renderModal()
    expect(document.querySelector('.ant-modal')).not.toBeNull()
    expect(document.querySelector('.ant-drawer')).toBeNull()
    expect(within(dialog()).getByRole('table')).toBeInTheDocument()
    expect(within(dialog()).queryByText('Dòng 1')).toBeNull()
  })

  it('at 390 px: a full-height bottom drawer, each line a block with full-width fields', async () => {
    restore()
    restore = setViewport(390)
    renderModal()
    await waitFor(() => expect(document.querySelector('.ant-drawer-bottom .ant-drawer-title')).toHaveTextContent('Phiếu nhận'))
    expect(document.querySelector('.ant-modal')).toBeNull()
    const drawer = document.querySelector('.ant-drawer-content') as HTMLElement
    expect(within(drawer).queryByRole('table')).toBeNull()
    expect(within(drawer).getByText('Dòng 1')).toBeInTheDocument()
    expect(within(drawer).getByRole('combobox', { name: 'Vật tư dòng 1' }).closest('.ant-select')).toHaveStyle({ width: '100%' })
    expect(within(drawer).getByRole('button', { name: 'Thêm dòng' })).toHaveStyle({ width: '100%' })
  })
})
