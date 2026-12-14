import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { DEFAULT_STEPS } from '../../../domain/goithau/defaults'
import { GT_MSG } from '../../../domain/goithau/messages'
import { buildItemTree, flattenTree, itemFacts, type GtItemNode } from '../../../domain/goithau/tree'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { ItemModal } from './ItemModal'

const api = vi.hoisted(() => ({ saveItem: vi.fn() }))
vi.mock('../../../lib/goithauApi/items', () => ({ saveItem: (input: unknown) => api.saveItem(input) }))

const nodes = flattenTree(buildItemTree(DAILY_RP.items))
const node = (id: string) => nodes.find((n) => n.item.id === id) as GtItemNode
const facts = itemFacts(DAILY_RP)
const LOCKED = new Set(['st-s1', 'st-s2', 'st-s3', 'st-s5'])

function renderModal({ parent = null, initial = null }: { parent?: GtItemNode | null; initial?: GtItemNode | null } = {}) {
  const onSaved = vi.fn()
  const onClose = vi.fn()
  renderApp(
    <ItemModal
      open
      packageId={DAILY_RP.pkg.id}
      parent={parent}
      initial={initial}
      drawings={DAILY_RP.drawings}
      facts={facts}
      steps={DAILY_RP.steps}
      lockedStepIds={LOCKED}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
  return { onSaved, onClose }
}

const dialog = () => screen.getByRole('dialog')
const stepNames = () => within(dialog()).queryAllByRole('textbox', { name: 'Tên bước' }).map((i) => (i as HTMLInputElement).value)
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))

async function fillNameAndWeight(name: string, weight: string) {
  await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Tên hạng mục' }), name)
  await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Tỉ trọng (%)' }), weight)
}

beforeEach(() => {
  api.saveItem.mockReset()
  api.saveItem.mockResolvedValue('it-new')
})

// Many typed fields per test: generous under a loaded full run.
describe('ItemModal: a new item is a group or a leaf (GT-CFG-3, R-GROUP)', { timeout: 20000 }, () => {
  it('offers a group or a leaf of either mode; a new leaf starts with the default steps', async () => {
    renderModal()
    expect(within(dialog()).getByText('Thêm hạng mục')).toBeInTheDocument()
    expect(await optionTitles('Loại')).toEqual(['Nhóm hạng mục', 'Theo zone', 'Theo %'])
    // Theo zone by default: a drawing, the steps, no area.
    expect(within(dialog()).getByRole('combobox', { name: 'Bản vẽ' })).toBeInTheDocument()
    expect(within(dialog()).queryByRole('spinbutton', { name: 'Diện tích (m²)' })).toBeNull()
    expect(stepNames()).toEqual(['Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Final'])
  })

  it('saves a zones leaf with its drawing and the default steps', async () => {
    const { onSaved } = renderModal()
    await fillNameAndWeight('Structure', '90')
    expect(await optionTitles('Bản vẽ')).toEqual(['Chưa chọn', 'Mặt bằng tầng 1'])
    await chooseOption('Bản vẽ', 'Mặt bằng tầng 1')
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem).toHaveBeenCalledWith({
      id: null, packageId: DAILY_RP.pkg.id, parentId: null, name: 'Structure', weight: 0.9,
      leaf: { mode: 'zones', drawingId: 'dr-1', areaM2: null, steps: DEFAULT_STEPS },
    })
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('it-new'))
    expect(await screen.findByText('Đã thêm hạng mục Structure')).toBeInTheDocument()
  })

  it('saves a percent leaf with its area and no drawing field', async () => {
    renderModal()
    await chooseOption('Loại', 'Theo %')
    expect(within(dialog()).queryByRole('combobox', { name: 'Bản vẽ' })).toBeNull()
    await fillNameAndWeight('Floor CD', '45')
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Diện tích (m²)' }), '4500')
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem.mock.calls[0][0]).toMatchObject({
      name: 'Floor CD', weight: 0.45, leaf: { mode: 'percent', drawingId: null, areaM2: 4500 },
    })
  })

  it('saves a group with a name and a weight only', async () => {
    renderModal()
    await chooseOption('Loại', 'Nhóm hạng mục')
    expect(stepNames()).toEqual([])
    expect(within(dialog()).queryByRole('combobox', { name: 'Bản vẽ' })).toBeNull()
    await fillNameAndWeight('DailyRP', '100')
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem.mock.calls[0][0]).toMatchObject({ name: 'DailyRP', weight: 1, leaf: null })
  })

  it('offers a group under a level-2 parent', async () => {
    renderModal({ parent: node('it-11') })
    expect(await optionTitles('Loại')).toEqual(['Nhóm hạng mục', 'Theo zone', 'Theo %'])
  })

  it('names the parent of a child and offers no group at level 4', async () => {
    // A group at level 3: its children are at level 4.
    const group3: GtItemNode = { item: { ...node('it-11').item, level: 3 }, stt: '1.1', children: [], isLeaf: false }
    renderModal({ parent: group3 })
    expect(within(dialog()).getByText('Thêm hạng mục con của 1.1')).toBeInTheDocument()
    expect(await optionTitles('Loại')).toEqual(['Theo zone', 'Theo %'])
    await fillNameAndWeight('Sub', '10')
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem.mock.calls[0][0]).toMatchObject({ parentId: 'it-11' })
  })

  it('says a missing name or weight beside the field and does not save', async () => {
    renderModal()
    await save()
    expect(within(dialog()).getByText(GT_MSG.itemNameRequired)).toBeInTheDocument()
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Tên hạng mục' }), 'A')
    expect(within(dialog()).getByText(GT_MSG.itemWeight)).toBeInTheDocument()
    expect(api.saveItem).not.toHaveBeenCalled()
  })

  it('says what is wrong with the steps and does not save', async () => {
    renderModal()
    await fillNameAndWeight('A', '50')
    const weight = within(dialog()).getByRole('spinbutton', { name: 'Tỉ trọng · Final' })
    await userEvent.clear(weight)
    await userEvent.type(weight, '5')
    await save()
    expect(within(dialog()).getByText(GT_MSG.stepsSum(0.95))).toBeInTheDocument()
    expect(api.saveItem).not.toHaveBeenCalled()
  })

  it('shows what the server refused and stays open', async () => {
    api.saveItem.mockRejectedValue(new Error(GT_MSG.itemNameDuplicate('A')))
    const { onSaved } = renderModal()
    await fillNameAndWeight('A', '50')
    await save()
    expect(await within(dialog()).findByText(GT_MSG.itemNameDuplicate('A'))).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })
})

describe('ItemModal: editing', { timeout: 20000 }, () => {
  it('edits a leaf with progress: its steps, its mode locked, no delete on referenced steps', async () => {
    renderModal({ initial: node('it-struct') })
    expect(within(dialog()).getByText('Sửa hạng mục 1.1.1')).toBeInTheDocument()
    expect(within(dialog()).getByRole('textbox', { name: 'Tên hạng mục' })).toHaveValue('Structure')
    expect(within(dialog()).getByRole('spinbutton', { name: 'Tỉ trọng (%)' })).toHaveValue('90,00')
    const mode = within(dialog()).getByRole('combobox', { name: 'Loại' })
    expect(mode).toBeDisabled()
    expect(within(dialog()).getByText('Theo zone')).toBeInTheDocument()
    expect(within(dialog()).getByLabelText('Đã có tiến độ')).toBeInTheDocument()
    expect(stepNames()).toEqual(['Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Final'])
    // Only Lớp 4 is not referenced by progress.
    expect(within(dialog()).getAllByRole('button', { name: 'Xoá bước' })).toHaveLength(1)
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    const input = api.saveItem.mock.calls[0][0]
    expect(input).toMatchObject({ id: 'it-struct', parentId: 'it-11', name: 'Structure', weight: 0.9 })
    expect(input.leaf).toMatchObject({ mode: 'zones', drawingId: 'dr-1', areaM2: null })
    expect(input.leaf.steps.map((s: { id: string }) => s.id)).toEqual(['st-s1', 'st-s2', 'st-s3', 'st-s4', 'st-s5'])
    expect(await screen.findByText('Đã lưu hạng mục Structure')).toBeInTheDocument()
  })

  it('keeps a percent leaf\'s drawing, which only the drawing editor assigns', async () => {
    renderModal({ initial: { ...node('it-floor'), item: { ...node('it-floor').item, drawingId: 'dr-1' } } })
    expect(within(dialog()).getByRole('spinbutton', { name: 'Diện tích (m²)' })).toHaveValue('4500,00')
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem.mock.calls[0][0].leaf).toMatchObject({ mode: 'percent', drawingId: 'dr-1', areaM2: 4500 })
  })

  it('turns a group left without children into a leaf (AM-7)', async () => {
    const empty: GtItemNode = {
      item: { ...node('it-root').item, id: 'it-empty', name: 'Nhóm trống', weight: 0.2, seq: 2 },
      stt: '2', children: [], isLeaf: false,
    }
    renderModal({ initial: empty })
    expect(within(dialog()).getByText('Sửa hạng mục 2')).toBeInTheDocument()
    expect(stepNames()).toEqual([])
    expect(await optionTitles('Loại')).toEqual(['Nhóm hạng mục', 'Theo zone', 'Theo %'])
    await chooseOption('Loại', 'Theo zone')
    expect(stepNames()).toEqual(['Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Final'])
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem).toHaveBeenCalledWith({
      id: 'it-empty', packageId: DAILY_RP.pkg.id, parentId: null, name: 'Nhóm trống', weight: 0.2,
      leaf: { mode: 'zones', drawingId: null, areaM2: null, steps: DEFAULT_STEPS },
    })
  })

  it('keeps a group left without children a group when saved as one', async () => {
    const empty: GtItemNode = {
      item: { ...node('it-root').item, id: 'it-empty', name: 'Nhóm trống', weight: 0.2, seq: 2 },
      stt: '2', children: [], isLeaf: false,
    }
    renderModal({ initial: empty })
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem.mock.calls[0][0]).toMatchObject({ id: 'it-empty', leaf: null })
  })

  it('edits a group that has children by its name and weight only', async () => {
    renderModal({ initial: node('it-11') })
    expect(within(dialog()).getByText('Sửa hạng mục 1.1')).toBeInTheDocument()
    expect(within(dialog()).queryByRole('combobox', { name: 'Loại' })).toBeNull()
    expect(stepNames()).toEqual([])
    await save()
    await waitFor(() => expect(api.saveItem).toHaveBeenCalledTimes(1))
    expect(api.saveItem.mock.calls[0][0]).toMatchObject({ id: 'it-11', name: 'Structure & Truss Row', weight: 0.55, leaf: null })
  })
})
