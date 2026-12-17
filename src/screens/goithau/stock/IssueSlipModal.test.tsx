import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import {
  DAILY_RP, RP_ITEMS, RP_MATERIALS, RP_PAINT_SYSTEMS, RP_STEPS, RP_STOCK,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import { buildItemTree, itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtPaintSystem, GtStockRow } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { IssueSlipModal } from './IssueSlipModal'

const role = vi.hoisted(() => ({ value: 'contractor' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ saveIssueSlip: vi.fn() }))
vi.mock('../../../lib/goithauApi/stock', () => ({ saveIssueSlip: (input: unknown) => api.saveIssueSlip(input) }))

const nodes = buildItemTree(RP_ITEMS)
const labels = new Map(leafNodes(nodes).map((n) => [n.item.id, itemLabel(n)]))
const label = (id: string) => labels.get(id) as string
const onClose = vi.fn()
const onSaved = vi.fn()
/** Lớp 2 and Lớp 3 of Structure both use Intergard 475HS Sliver Grey (m-02), 32 L of it in stock. */
const ASK_SYSTEMS = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s3' ? { ...s, paintId: 'm-02' } : s))
const ASK_STOCK: GtStockRow[] = RP_STOCK.map((r) => (r.materialId === 'm-02' ? { ...r, received: 32 } : r))

function renderModal(opts: { systems?: GtPaintSystem[]; stock?: GtStockRow[] } = {}) {
  return renderApp(
    <IssueSlipModal
      materials={RP_MATERIALS}
      systems={opts.systems ?? RP_PAINT_SYSTEMS}
      steps={RP_STEPS}
      nodes={nodes}
      stock={opts.stock ?? RP_STOCK}
      pkg={DAILY_RP.pkg}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}

const dialog = () => screen.getByRole('dialog') as HTMLElement
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
const addLine = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Thêm dòng' }))
const headers = () => [...within(dialog()).getByRole('table').querySelectorAll('thead th')].map((th) => th.textContent).filter(Boolean)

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
  api.saveIssueSlip.mockReset().mockResolvedValue({ slipId: 's-1', ids: ['i-a', 'i-b'] })
  onClose.mockReset()
  onSaved.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('IssueSlipModal («Phiếu xuất», R8-VT-4)', () => {
  it('saves one hạng mục for the slip and several lines, each system paint on its step', async () => {
    renderModal()
    expect(screen.getByRole('dialog', { name: 'Phiếu xuất' })).toBeInTheDocument()
    expect(await optionTitles('Hạng mục', dialog())).toEqual(['Chung cả gói', ...leafNodes(nodes).map(itemLabel)])
    await userEvent.keyboard('{Escape}')
    await pick('Hạng mục', label('it-struct'), dialog())
    await fillLine(1, 'Interzinc 52E, Grey (Lít)', '10')
    expect(within(dialog()).getByText('Tồn: 32 Lít')).toBeInTheDocument()
    await addLine()
    expect(within(dialog()).getByRole('combobox', { name: 'Vật tư dòng 2' })).toHaveFocus()
    await fillLine(2, 'Acetone (Lít)', '5')
    // No line asks for its step: no «Lớp» column.
    expect(headers()).toEqual(['Vật tư', 'Số lượng'])
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Số phiếu' }), 'PX-7')
    await save()
    await waitFor(() => expect(api.saveIssueSlip).toHaveBeenCalledWith({
      packageId: DAILY_RP.pkg.id, workDate: '2026-12-12', slipNo: 'PX-7', itemId: 'it-struct', note: '',
      lines: [{ materialId: 'm-01', stepId: 'st-s1', qty: 10 }, { materialId: 'm-13', stepId: null, qty: 5 }],
    }))
    expect(await screen.findByText('Đã lưu phiếu xuất')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalled()
  })

  it('shows «Lớp» when a paint serves several steps of the hạng mục, offering only those', async () => {
    renderModal({ systems: ASK_SYSTEMS, stock: ASK_STOCK })
    await pick('Hạng mục', label('it-struct'), dialog())
    await fillLine(1, 'Intergard 475HS, Sliver Grey (Lít)', '20')
    expect(headers()).toEqual(['Vật tư', 'Số lượng', 'Lớp'])
    expect(await optionTitles('Lớp dòng 1', dialog())).toEqual(['Lớp 2', 'Lớp 3'])
    await userEvent.keyboard('{Escape}')
    await save()
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Dòng 1: Chọn lớp sơn')
    await pick('Lớp dòng 1', 'Lớp 2', dialog())
    await addLine()
    await fillLine(2, 'Intergard 475HS, Sliver Grey (Lít)', '20')
    await pick('Lớp dòng 2', 'Lớp 3', dialog())
    // The earlier line takes 20 of the 32 L first.
    expect(within(dialog()).getByText('Tồn: 12 Lít')).toBeInTheDocument()
    await save()
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Dòng 2: Xuất vượt tồn: còn 12 Lít')
    expect(api.saveIssueSlip).not.toHaveBeenCalled()
  })

  it('refuses a system paint on «Chung cả gói», naming the line', async () => {
    renderModal()
    await fillLine(1, 'Acetone (Lít)', '1')
    await addLine()
    await fillLine(2, 'Interzinc 52E, Grey (Lít)', '1')
    await save()
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Dòng 2: Sơn này thuộc hệ sơn, chọn hạng mục')
    expect(within(dialog()).getAllByRole('row')[2].querySelector('.ant-select-status-error')).not.toBeNull()
    expect(api.saveIssueSlip).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal under the lines and stays open', async () => {
    api.saveIssueSlip.mockRejectedValue(new Error('Dòng 1: Xuất vượt tồn: còn 2 Lít'))
    renderModal()
    await fillLine(1, 'Acetone (Lít)', '3')
    await save()
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Dòng 1: Xuất vượt tồn: còn 2 Lít')
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('at 390 px: a full-height bottom drawer, each line a block with full-width fields', async () => {
    restore()
    restore = setViewport(390)
    renderModal({ systems: ASK_SYSTEMS, stock: ASK_STOCK })
    await waitFor(() => expect(document.querySelector('.ant-drawer-bottom .ant-drawer-title')).toHaveTextContent('Phiếu xuất'))
    const drawer = document.querySelector('.ant-drawer-content') as HTMLElement
    expect(within(drawer).queryByRole('table')).toBeNull()
    await pick('Hạng mục', label('it-struct'), drawer)
    await pick('Vật tư dòng 1', 'Intergard 475HS, Sliver Grey (Lít)', drawer)
    expect(within(drawer).getByRole('combobox', { name: 'Lớp dòng 1' }).closest('.ant-select')).toHaveStyle({ width: '100%' })
    expect(within(drawer).getByRole('combobox', { name: 'Hạng mục' }).closest('.ant-select')).toHaveStyle({ width: '100%' })
  })
})
