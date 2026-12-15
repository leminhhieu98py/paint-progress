import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtItem, GtPackage, GtPackageData } from '../../../domain/goithau/types'
import { keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { ItemsCard } from './ItemsCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  saveItem: vi.fn(), reorderItems: vi.fn(), deleteItem: vi.fn(), listPackages: vi.fn(), copyConfig: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/items', () => ({
  saveItem: (input: unknown) => api.saveItem(input),
  reorderItems: (p: string, parent: string | null, ids: string[]) => api.reorderItems(p, parent, ids),
  deleteItem: (id: string) => api.deleteItem(id),
}))
vi.mock('../../../lib/goithauApi/packages', () => ({
  listPackages: () => api.listPackages(),
  copyConfig: (t: string, s: string) => api.copyConfig(t, s),
}))

const reload = vi.fn()

function renderCard(data: GtPackageData = DAILY_RP) {
  return renderApp(
    <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload }}>
      <ItemsCard />
    </GtPackageContext.Provider>,
  )
}

const rows = () => [...document.querySelectorAll('tbody tr.ant-table-row')] as HTMLElement[]
const rowOf = (name: string) => rows().find((r) => within(r).queryByText(name, { exact: true })) as HTMLElement
const cells = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent ?? '')

const OTHER: GtPackage = { ...DAILY_RP.pkg, id: 'pk-tpp', code: 'TPP', name: 'Sơn TPP' }

beforeEach(() => {
  role.value = 'admin'
  reload.mockReset()
  reload.mockResolvedValue(undefined)
  for (const fn of Object.values(api)) fn.mockReset()
  api.reorderItems.mockResolvedValue(undefined)
  api.deleteItem.mockResolvedValue(undefined)
  api.listPackages.mockResolvedValue([DAILY_RP.pkg, OTHER])
  api.copyConfig.mockResolvedValue(5)
})

describe('ItemsCard: the item tree (GT-CFG-2)', () => {
  it('lists the tree with STT, weight, mode, drawing, area, zones and progress', () => {
    renderCard()
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).toEqual([
      'Kéo để sắp xếp', 'STT', 'Tên hạng mục', 'Tỉ trọng (%)', 'Loại', 'Bản vẽ', 'Diện tích (m²)', 'Số zone', 'Tiến độ (%)', 'Thao tác',
    ])
    expect(rows().map((r) => r.querySelectorAll('td')[1].textContent)).toEqual(['1', '1.1', '1.1.1', '1.1.2', '1.2'])
    expect(cells(rowOf('Structure')).slice(1, 9))
      .toEqual(['1.1.1', 'Structure', '90,00%', 'Theo zone', 'Mặt bằng tầng 1', '500,00', '4', '55,00%'])
    expect(cells(rowOf('Floor CD')).slice(1, 9))
      .toEqual(['1.2', 'Floor CD', '45,00%', 'Theo %', '-', '4.500,00', '1', '54,00%'])
    // A group: its weight and progress only.
    expect(cells(rowOf('Structure & Truss Row')).slice(1, 9))
      .toEqual(['1.1', 'Structure & Truss Row', '55,00%', '-', '-', '-', '-', '52,25%'])
  })

  it('offers a child only on a group below level 4, never on a leaf with steps', async () => {
    // A group-shaped item at level 4 (no mode, no zone, step or progress): only the level rule keeps it childless.
    const items: GtItem[] = [
      ...DAILY_RP.items,
      { id: 'it-g3', packageId: DAILY_RP.pkg.id, parentId: 'it-11', seq: 3, name: 'Nhóm 3', weight: 0.1, level: 3,
        mode: null, drawingId: null, areaM2: null },
      { id: 'it-g4', packageId: DAILY_RP.pkg.id, parentId: 'it-g3', seq: 1, name: 'Nhóm 4', weight: 1, level: 4,
        mode: null, drawingId: null, areaM2: null },
    ]
    renderCard({ ...DAILY_RP, items })
    const add = (name: string) => within(rowOf(name)).queryByRole('button', { name: 'Thêm hạng mục con' })
    expect(add('DailyRP')).not.toBeNull()
    expect(add('Nhóm 3')).not.toBeNull()
    expect(add('Nhóm 4')).toBeNull()
    expect(add('Structure')).toBeNull()
    // A child of a level-3 group is at level 4: a leaf, never a group.
    await userEvent.click(add('Nhóm 3') as HTMLElement)
    expect(await screen.findByText('Thêm hạng mục con của 1.1.3')).toBeInTheDocument()
    expect(await optionTitles('Loại')).toEqual(['Theo zone', 'Theo %'])
  })

  it('shows a group left without children as a group (AM-7)', () => {
    const items: GtItem[] = [
      ...DAILY_RP.items,
      { id: 'it-empty', packageId: DAILY_RP.pkg.id, parentId: null, seq: 2, name: 'Nhóm trống', weight: 0.1, level: 1,
        mode: null, drawingId: null, areaM2: null },
    ]
    renderCard({ ...DAILY_RP, items })
    const row = rowOf('Nhóm trống')
    expect(cells(row).slice(1, 8)).toEqual(['2', 'Nhóm trống', '10,00%', '-', '-', '-', '-'])
    expect(within(row).getByRole('button', { name: 'Thêm hạng mục con' })).toBeInTheDocument()
  })

  it('shows one amber pill naming every group whose weights are not 100%', () => {
    const items = DAILY_RP.items.map((i) => (i.id === 'it-truss' ? { ...i, weight: 0.05 } : i))
    renderCard({ ...DAILY_RP, items })
    expect(keyFactTexts()).toEqual(['Tỉ trọng chưa đủ 100%'])
    expect(screen.getByLabelText('1.1: 95,00%')).toBeInTheDocument()
  })

  it('names a level-1 group as «Cấp 1»', () => {
    const items = DAILY_RP.items.map((i) => (i.id === 'it-root' ? { ...i, weight: 0.9 } : i))
    renderCard({ ...DAILY_RP, items })
    expect(screen.getByLabelText('Cấp 1: 90,00%')).toBeInTheDocument()
  })

  it('shows no pill when every group sums to 100%', () => {
    renderCard()
    expect(keyFactTexts()).toEqual([])
  })

  it('opens the item dialog to add, add a child and edit', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm hạng mục' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('Thêm hạng mục')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }))
    await userEvent.click(within(rowOf('Structure & Truss Row')).getByRole('button', { name: 'Thêm hạng mục con' }))
    expect(await screen.findByText('Thêm hạng mục con của 1.1')).toBeInTheDocument()
    await userEvent.click(within(screen.getAllByRole('dialog').at(-1) as HTMLElement).getByRole('button', { name: 'Huỷ' }))
    await userEvent.click(within(rowOf('Structure')).getByRole('button', { name: 'Sửa hạng mục' }))
    expect(await screen.findByText('Sửa hạng mục 1.1.1')).toBeInTheDocument()
  })

  it('reloads the package after an item is saved', async () => {
    api.saveItem.mockResolvedValue('it-new')
    renderCard()
    await userEvent.click(within(rowOf('Structure')).getByRole('button', { name: 'Sửa hạng mục' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })

  it('deletes an item after a confirmation that says what goes with it', async () => {
    renderCard()
    await userEvent.click(within(rowOf('Truss Row')).getByRole('button', { name: 'Xoá hạng mục' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Xoá hạng mục 1.1.2 Truss Row?')
    expect(dialog).toHaveTextContent('Xoá cả hạng mục con và các bước')
    expect(dialog).toHaveTextContent('Zone của hạng mục trở thành chưa gán')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá hạng mục' }))
    await waitFor(() => expect(api.deleteItem).toHaveBeenCalledWith('it-truss'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(await screen.findByText('Đã xoá hạng mục Truss Row')).toBeInTheDocument()
  })

  it('shows the server\'s refusal to delete an item with progress', async () => {
    api.deleteItem.mockRejectedValue(new Error(GT_MSG.itemHasProgress))
    renderCard()
    await userEvent.click(within(rowOf('Structure')).getByRole('button', { name: 'Xoá hạng mục' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xoá hạng mục' }))
    expect(await screen.findByText(GT_MSG.itemHasProgress)).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reorders siblings by drag and saves the new order', async () => {
    renderCard()
    fireEvent.dragStart(rowOf('Truss Row'))
    fireEvent.dragOver(rowOf('Structure'))
    fireEvent.drop(rowOf('Structure'))
    await waitFor(() => expect(api.reorderItems).toHaveBeenCalledWith(DAILY_RP.pkg.id, 'it-11', ['it-truss', 'it-struct']))
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })

  it('holds the rows still while a new order is being saved', async () => {
    let finish: () => void = () => {}
    api.reorderItems.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    renderCard()
    fireEvent.dragStart(rowOf('Truss Row'))
    fireEvent.drop(rowOf('Structure'))
    await waitFor(() => expect(rowOf('Structure')).toHaveAttribute('draggable', 'false'))
    fireEvent.dragStart(rowOf('Floor CD'))
    fireEvent.drop(rowOf('Structure & Truss Row'))
    expect(api.reorderItems).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(() => expect(rowOf('Structure')).toHaveAttribute('draggable', 'true'))
    expect(reload).toHaveBeenCalled()
  })

  it('does not move an item to another parent', () => {
    renderCard()
    fireEvent.dragStart(rowOf('Truss Row'))
    fireEvent.drop(rowOf('Floor CD'))
    expect(api.reorderItems).not.toHaveBeenCalled()
  })

  it('reloads and says why when a reorder is refused', async () => {
    api.reorderItems.mockRejectedValue(new Error(GT_MSG.siblingsChanged))
    renderCard()
    fireEvent.dragStart(rowOf('Truss Row'))
    fireEvent.drop(rowOf('Structure'))
    expect(await screen.findByText(GT_MSG.siblingsChanged)).toBeInTheDocument()
    expect(reload).toHaveBeenCalled()
  })
})

describe('ItemsCard: copy the configuration of another package (GT-PKG-3)', () => {
  const EMPTY: GtPackageData = { ...DAILY_RP, items: [], steps: [], zones: [], zoneEvents: [], pctEvents: [], states: [], pcts: [] }

  it('is offered only while the package has no items', () => {
    renderCard()
    expect(screen.queryByRole('button', { name: 'Sao chép cấu hình từ gói khác' })).toBeNull()
  })

  it('copies from a chosen package, the current one not offered', async () => {
    renderCard(EMPTY)
    expect(screen.getByText('Chưa có hạng mục nào')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sao chép cấu hình từ gói khác' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Sao chép hạng mục, tỉ trọng, loại, diện tích hạng mục theo % và các bước')
    expect(dialog).toHaveTextContent('Không sao chép bản vẽ, zone, kế hoạch và số liệu')
    await waitFor(() => expect(api.listPackages).toHaveBeenCalled())
    await chooseOption('Gói nguồn', 'Sơn TPP (TPP)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sao chép' }))
    await waitFor(() => expect(api.copyConfig).toHaveBeenCalledWith(DAILY_RP.pkg.id, 'pk-tpp'))
    expect(await screen.findByText('Đã sao chép 5 hạng mục')).toBeInTheDocument()
    expect(reload).toHaveBeenCalled()
  })

  it('shows the server\'s refusal and stays open', async () => {
    api.copyConfig.mockRejectedValue(new Error(GT_MSG.copySourceEmpty))
    renderCard(EMPTY)
    await userEvent.click(screen.getByRole('button', { name: 'Sao chép cấu hình từ gói khác' }))
    const dialog = await screen.findByRole('dialog')
    await chooseOption('Gói nguồn', 'Sơn TPP (TPP)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sao chép' }))
    expect(await within(dialog).findByText(GT_MSG.copySourceEmpty)).toBeInTheDocument()
  })
})

describe('ItemsCard: read-only roles (AC-2)', () => {
  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as Role[])('%s sees the tree and no write control', (r) => {
    role.value = r
    renderCard()
    expect(rows()).toHaveLength(5)
    // The tree's own expand toggles are the only buttons.
    expect(screen.queryAllByRole('button').filter((b) => !b.classList.contains('ant-table-row-expand-icon'))).toEqual([])
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).not.toContain('Thao tác')
    expect(headers).not.toContain('Kéo để sắp xếp')
    expect(rows()[0]).not.toHaveAttribute('draggable', 'true')
  })
})
