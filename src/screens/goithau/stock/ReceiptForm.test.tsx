import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_MATERIALS, RP_RECEIPTS, RP_STOCK } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { DayKey, GtMaterial, GtReceipt } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { ReceiptForm } from './ReceiptForm'

const role = vi.hoisted(() => ({ value: 'contractor' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ saveReceipt: vi.fn() }))
vi.mock('../../../lib/goithauApi/stock', () => ({ saveReceipt: (input: unknown) => api.saveReceipt(input) }))

const onClose = vi.fn()
const onSaved = vi.fn()

/** r-4 (200 L of Acetone, 50 L issued) moved into the contractor's window: a line he may edit. */
const OWN: GtReceipt = { ...RP_RECEIPTS[3], workDate: '2026-12-11' }

function renderForm(opts: { initial?: GtReceipt; materials?: GtMaterial[] } = {}) {
  return renderApp(
    <ReceiptForm
      open
      initial={opts.initial ?? OWN}
      materials={opts.materials ?? RP_MATERIALS}
      stock={RP_STOCK}
      pkg={DAILY_RP.pkg}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}

const dialog = () => screen.getByRole('dialog') as HTMLElement
const qtyInput = () => within(dialog()).getByRole('spinbutton', { name: 'Số lượng' })
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
async function typeQty(qty: string) {
  await userEvent.clear(qtyInput())
  await userEvent.type(qtyInput(), qty)
}

/**
 * Picks an option of the named Select inside `root`. Unlike `chooseOption`,
 * the option is looked up in every dropdown still shown: a select closed a
 * moment ago may still be leaving (jsdom ends no motion), later in the DOM.
 */
async function pick(name: string, option: string, root: HTMLElement) {
  await userEvent.click(within(root).getByRole('combobox', { name }))
  const el = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')]
      .flatMap((d) => [...d.querySelectorAll<HTMLElement>('.ant-select-item-option')])
      .find((o) => o.getAttribute('title') === option)
    if (!found) throw new Error(`no option ${option} in ${name}`)
    return found
  })
  await userEvent.click(el)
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
  api.saveReceipt.mockReset().mockResolvedValue('r-new')
  onClose.mockReset()
  onSaved.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('ReceiptForm (GT-STK-1)', () => {
  it('saves an edited line with the material\'s unit beside the quantity', async () => {
    renderForm()
    expect(screen.getByRole('dialog', { name: 'Sửa dòng phiếu nhận' })).toBeInTheDocument()
    expect(within(dialog()).getByLabelText('Ngày nhận')).toHaveValue('11/12/2026')
    expect(within(dialog()).getByText('Lít')).toBeInTheDocument()
    await typeQty('150,5')
    const slip = within(dialog()).getByRole('textbox', { name: 'Số phiếu' })
    await userEvent.clear(slip)
    await userEvent.type(slip, ' PN-010 ')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Ghi chú' }), 'Lô 2')
    await save()
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledWith({
      id: 'r-4', packageId: DAILY_RP.pkg.id, workDate: '2026-12-11', materialId: 'm-13', qty: 150.5, slipNo: 'PN-010',
      note: 'Lô 2',
    }))
    expect(await screen.findByText('Đã lưu phiếu nhận')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalled()
  })

  it('keeps the slip number of a line saved with a slip: read-only, sent as it is', async () => {
    renderForm({ initial: { ...OWN, slipId: 's-1', slipNo: 'PN-9' } })
    const slip = within(dialog()).getByRole('textbox', { name: 'Số phiếu' })
    expect(slip).toHaveAttribute('readonly')
    await userEvent.type(slip, 'x')
    expect(slip).toHaveValue('PN-9')
    await save()
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledWith(expect.objectContaining({ id: 'r-4', slipNo: 'PN-9' })))
  })

  it('names a bad quantity before calling', async () => {
    renderForm()
    await userEvent.clear(qtyInput())
    await save()
    expect(await within(dialog()).findByText('Số lượng phải lớn hơn 0')).toBeInTheDocument()
    await typeQty('200,2345')
    await save()
    expect(await within(dialog()).findByText('Số lượng tối đa 3 chữ số thập phân')).toBeInTheDocument()
    expect(api.saveReceipt).not.toHaveBeenCalled()
  })

  it('refuses before calling an edit that would take the stock below 0', async () => {
    role.value = 'admin'
    // r-1: 60 L of Interzinc, of which 28 L are issued.
    renderForm({ initial: RP_RECEIPTS[0] })
    expect(screen.getByRole('dialog', { name: 'Sửa dòng phiếu nhận' })).toBeInTheDocument()
    await typeQty('20')
    await save()
    expect(await within(dialog()).findByText('Không thể giảm phiếu nhận: tồn sẽ âm')).toBeInTheDocument()
    await pick('Vật tư', 'Acetone (Lít)', dialog())
    await typeQty('60')
    await save()
    expect(await within(dialog()).findByText('Không thể giảm phiếu nhận: tồn sẽ âm')).toBeInTheDocument()
    expect(api.saveReceipt).not.toHaveBeenCalled()
    await pick('Vật tư', 'Interzinc 52E, Grey (Lít)', dialog())
    await typeQty('28')
    await save()
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledWith(expect.objectContaining({ id: 'r-1', qty: 28 })))
  })

  it('shows the server\'s refusal inside the dialog, which stays open', async () => {
    api.saveReceipt.mockRejectedValue(new Error('Chỉ được nhập trong 3 ngày gần nhất'))
    renderForm()
    await save()
    expect(await within(dialog()).findByText('Chỉ được nhập trong 3 ngày gần nhất')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('offers no inactive material, except the one the edited line already holds', async () => {
    role.value = 'admin'
    const materials = RP_MATERIALS.map((m) => (m.id === 'm-01' || m.id === 'm-17' ? { ...m, active: false } : m))
    renderForm({ initial: RP_RECEIPTS[0], materials })
    expect(within(dialog()).getByRole('combobox', { name: 'Vật tư' }).closest('.ant-select'))
      .toHaveTextContent('Interzinc 52E, Grey (Lít)')
    const titles = await optionTitles('Vật tư', dialog())
    expect(titles).toContain('Interzinc 52E, Grey (Lít)')
    expect(titles).not.toContain('Garnet 20/40 (Tấn)')
  })

  it('offers a contractor only the window\'s days', async () => {
    renderForm()
    await userEvent.click(within(dialog()).getByLabelText('Ngày nhận'))
    const cell = (day: string) => document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)!
    await waitFor(() => expect(cell('2026-12-08')).not.toBeNull())
    expect(cell('2026-12-08')).toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-09')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-13')).toHaveClass('ant-picker-cell-disabled')
  })

  it('at 390 px opens as a full-height bottom drawer', async () => {
    restore()
    restore = setViewport(390)
    renderForm()
    await waitFor(() => expect(document.querySelector('.ant-drawer-bottom .ant-drawer-title')).toHaveTextContent('Sửa dòng phiếu nhận'))
    expect(document.querySelector('.ant-modal')).toBeNull()
    expect(document.querySelector<HTMLElement>('.ant-drawer-content-wrapper')).toHaveStyle({ height: '100%' })
  })
})
