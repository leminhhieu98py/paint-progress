import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import {
  DAILY_RP, RP_ISSUES, RP_ITEMS, RP_MATERIALS, RP_PAINT_SYSTEMS, RP_STEPS, RP_STOCK,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import { buildItemTree, itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtIssue, GtPaintSystem } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { IssueForm } from './IssueForm'

const role = vi.hoisted(() => ({ value: 'contractor' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ saveIssue: vi.fn() }))
vi.mock('../../../lib/goithauApi/stock', () => ({ saveIssue: (input: unknown) => api.saveIssue(input) }))

const nodes = buildItemTree(RP_ITEMS)
const labels = new Map(leafNodes(nodes).map((n) => [n.item.id, itemLabel(n)]))
const label = (id: string) => labels.get(id) as string
const onClose = vi.fn()
const onSaved = vi.fn()

/** i-4 (50 L of Acetone to «Chung cả gói», 10/12): inside the contractor's window. */
const OWN: GtIssue = RP_ISSUES[3]

function renderForm(opts: { initial?: GtIssue; systems?: GtPaintSystem[] } = {}) {
  return renderApp(
    <IssueForm
      open
      initial={opts.initial ?? OWN}
      materials={RP_MATERIALS}
      systems={opts.systems ?? RP_PAINT_SYSTEMS}
      steps={RP_STEPS}
      nodes={nodes}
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
async function fill(target: string, material: string, qty?: string) {
  await pick('Hạng mục', target, dialog())
  await pick('Vật tư', material, dialog())
  if (qty !== undefined) {
    await userEvent.clear(qtyInput())
    await userEvent.type(qtyInput(), qty)
  }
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
  api.saveIssue.mockReset().mockResolvedValue('i-new')
  onClose.mockReset()
  onSaved.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('IssueForm (GT-STK-2/3/5)', () => {
  it('takes the one step a system paint serves on the leaf, says it, and saves it', async () => {
    renderForm()
    expect(screen.getByRole('dialog', { name: 'Sửa dòng phiếu xuất' })).toBeInTheDocument()
    await fill(label('it-struct'), 'Interzinc 52E, Grey (Lít)', '10')
    expect(within(dialog()).getByText('Bước: Lớp 1')).toBeInTheDocument()
    expect(within(dialog()).queryByRole('combobox', { name: 'Bước' })).toBeNull()
    expect(within(dialog()).getByText('Tồn: 32 Lít')).toBeInTheDocument()
    await save()
    await waitFor(() => expect(api.saveIssue).toHaveBeenCalledWith({
      id: 'i-4', packageId: DAILY_RP.pkg.id, workDate: '2026-12-10', itemId: 'it-struct', stepId: 'st-s1',
      materialId: 'm-01', qty: 10, note: '',
    }))
    expect(await screen.findByText('Đã lưu phiếu xuất')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalled()
  })

  it('asks for the step when the paint serves several steps of the leaf, offering only those', async () => {
    const systems = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s3' ? { ...s, paintId: 'm-02' } : s))
    api.saveIssue.mockResolvedValue('i-new')
    renderForm({ systems })
    await fill(label('it-struct'), 'Intergard 475HS, Sliver Grey (Lít)', '1')
    expect(await optionTitles('Bước', dialog())).toEqual(['Lớp 2', 'Lớp 3'])
    await userEvent.keyboard('{Escape}')
    await save()
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Chọn lớp sơn')
    expect(api.saveIssue).not.toHaveBeenCalled()
  })

  it('refuses a system paint on a leaf whose systems do not use it, and on «Chung cả gói»', async () => {
    renderForm()
    await fill(label('it-floor'), 'Interzinc 52E, Grey (Lít)', '1')
    expect(within(dialog()).getByText('Sơn này không thuộc hệ sơn của hạng mục')).toBeInTheDocument()
    await save()
    expect(within(dialog()).getAllByText('Sơn này không thuộc hệ sơn của hạng mục')).toHaveLength(1)
    await pick('Hạng mục', 'Chung cả gói', dialog())
    expect(within(dialog()).getByText('Sơn này thuộc hệ sơn, chọn hạng mục')).toBeInTheDocument()
    await save()
    expect(api.saveIssue).not.toHaveBeenCalled()
  })

  it('issues a solvent to «Chung cả gói» with no step', async () => {
    renderForm()
    await fill('Chung cả gói', 'Acetone (Lít)', '5')
    expect(within(dialog()).queryByText(/^Bước/)).toBeNull()
    await save()
    await waitFor(() => expect(api.saveIssue).toHaveBeenCalledWith(expect.objectContaining({
      itemId: null, stepId: null, materialId: 'm-13', qty: 5,
    })))
  })

  it('blocks an issue above the stock before calling (GT-STK-5)', async () => {
    renderForm()
    await fill(label('it-struct'), 'Interzinc 52E, Grey (Lít)', '33')
    await save()
    expect(await within(dialog()).findByText('Xuất vượt tồn: còn 32 Lít')).toBeInTheDocument()
    expect(api.saveIssue).not.toHaveBeenCalled()
  })

  it('counts the edited issue\'s own quantity in what may be issued', async () => {
    renderForm({ initial: RP_ISSUES[0] })
    expect(screen.getByRole('dialog', { name: 'Sửa dòng phiếu xuất' })).toBeInTheDocument()
    expect(within(dialog()).getByText('Tồn: 60 Lít')).toBeInTheDocument()
    await userEvent.clear(qtyInput())
    await userEvent.type(qtyInput(), '61')
    await save()
    expect(await within(dialog()).findByText('Xuất vượt tồn: còn 60 Lít')).toBeInTheDocument()
    expect(api.saveIssue).not.toHaveBeenCalled()
    await userEvent.clear(qtyInput())
    await userEvent.type(qtyInput(), '60')
    await save()
    await waitFor(() => expect(api.saveIssue).toHaveBeenCalledWith({
      id: 'i-1', packageId: DAILY_RP.pkg.id, workDate: '2026-12-09', itemId: 'it-struct', stepId: 'st-s1',
      materialId: 'm-01', qty: 60, note: '',
    }))
  })

  it('opens an issue whose step was removed with the step select, prefilled with the one step left (AM3-11)', async () => {
    renderForm({ initial: { ...RP_ISSUES[0], stepId: null } })
    const step = within(dialog()).getByRole('combobox', { name: 'Bước' })
    expect(step.closest('.ant-select')).toHaveTextContent('Lớp 1')
    await save()
    await waitFor(() => expect(api.saveIssue).toHaveBeenCalledWith(expect.objectContaining({ id: 'i-1', stepId: 'st-s1' })))
  })

  it('opens such an issue with the step required when the paint now serves several steps (AM3-11)', async () => {
    const systems = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s2' ? { ...s, paintId: 'm-01' } : s))
    renderForm({ initial: { ...RP_ISSUES[0], stepId: null }, systems })
    await save()
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Chọn lớp sơn')
    await pick('Bước', 'Lớp 2', dialog())
    await save()
    await waitFor(() => expect(api.saveIssue).toHaveBeenCalledWith(expect.objectContaining({ stepId: 'st-s2' })))
  })

  it('shows the server\'s refusal inside the dialog, which stays open', async () => {
    api.saveIssue.mockRejectedValue(new Error('Xuất vượt tồn: còn 5 Lít'))
    renderForm()
    await fill(label('it-struct'), 'Interzinc 52E, Grey (Lít)', '10')
    await save()
    expect(await within(dialog()).findByText('Xuất vượt tồn: còn 5 Lít')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('offers a contractor only the window\'s days; offers no other inactive material', async () => {
    renderApp(
      <IssueForm
        open initial={OWN} materials={RP_MATERIALS.map((m) => (m.id === 'm-17' ? { ...m, active: false } : m))}
        systems={RP_PAINT_SYSTEMS} steps={RP_STEPS} nodes={nodes} stock={RP_STOCK} pkg={DAILY_RP.pkg}
        onClose={onClose} onSaved={onSaved}
      />,
    )
    expect(within(dialog()).getByLabelText('Ngày xuất')).toHaveValue('10/12/2026')
    await userEvent.click(within(dialog()).getByLabelText('Ngày xuất'))
    const cell = (day: string) => document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)!
    await waitFor(() => expect(cell('2026-12-08')).not.toBeNull())
    expect(cell('2026-12-08')).toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-09')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-13')).toHaveClass('ant-picker-cell-disabled')
    await userEvent.keyboard('{Escape}')
    expect(await optionTitles('Vật tư', dialog())).not.toContain('Garnet 20/40 (Tấn)')
  })

  it('at 390 px opens as a full-height bottom drawer', async () => {
    restore()
    restore = setViewport(390)
    renderForm()
    await waitFor(() => expect(document.querySelector('.ant-drawer-bottom .ant-drawer-title')).toHaveTextContent('Sửa dòng phiếu xuất'))
    expect(document.querySelector('.ant-modal')).toBeNull()
    expect(document.querySelector<HTMLElement>('.ant-drawer-content-wrapper')).toHaveStyle({ height: '100%' })
  })
})
