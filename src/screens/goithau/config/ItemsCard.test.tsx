import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtItem, GtPackage, GtPackageData } from '../../../domain/goithau/types'
import { consequenceItems, keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import type { ItemDeleteImpact } from '../../../lib/goithauApi/items'
import { ItemsCard } from './ItemsCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  saveItem: vi.fn(), reorderItems: vi.fn(), deleteItem: vi.fn(), itemDeleteImpact: vi.fn(), listPackages: vi.fn(), copyConfig: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/items', () => ({
  saveItem: (input: unknown) => api.saveItem(input),
  reorderItems: (p: string, parent: string | null, ids: string[]) => api.reorderItems(p, parent, ids),
  deleteItem: (...args: unknown[]) => api.deleteItem(...args),
  itemDeleteImpact: (id: string) => api.itemDeleteImpact(id),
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

/** The card under a package whose next read is `next`, as after another tab's write. */
function renderLive(next: GtPackageData) {
  function Live() {
    const [data, setData] = useState(DAILY_RP)
    const read = async () => setData(next)
    return (
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: read }}>
        <ItemsCard />
      </GtPackageContext.Provider>
    )
  }
  return renderApp(<Live />)
}

/** What deleting an item without progress, manpower or issues takes. */
const NO_DATA: ItemDeleteImpact = {
  items: 1, zones: 0, zonesWithProgress: 0, progressEvents: 0, wasteHours: 0, manpowerRows: 0, manpowerHours: 0,
  overtimeRows: 0, overtimeHours: 0, issues: 0, plans: 0, planZones: 0, paintSystems: 0,
}
const TYPE_NAME = 'Gõ đúng tên hạng mục để xác nhận'

/** The dialog's lines of what is lost, «label: count», in order: the rows above the consequences. */
const lossLines = (dialog: HTMLElement) =>
  [...(dialog.querySelector('ul[aria-label="Hệ quả"]') as HTMLElement).parentElement!.children]
    .filter((el) => el.tagName !== 'UL')
    .map((el) => [...el.children].map((c) => c.textContent).join(': '))

/** «Xoá hạng mục» of a row or of the dialog. */
const bin = (root: HTMLElement) => within(root).getByRole('button', { name: 'Xoá hạng mục' })

/** Impact reads that answer when told to: per item id, one `land` per call. */
function lateImpacts(): Record<string, ((impact: ItemDeleteImpact) => void)[]> {
  const read: Record<string, ((impact: ItemDeleteImpact) => void)[]> = {}
  api.itemDeleteImpact.mockImplementation((id: string) => new Promise((land) => { (read[id] ??= []).push(land) }))
  return read
}

/** Clicks the bin of `name` and waits for the dialog. */
async function openDelete(name: string): Promise<HTMLElement> {
  await userEvent.click(within(rowOf(name)).getByRole('button', { name: 'Xoá hạng mục' }))
  return screen.findByRole('dialog')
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
  api.itemDeleteImpact.mockResolvedValue(NO_DATA)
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

  it('deletes an item without data after today\'s confirmation', async () => {
    renderCard()
    const dialog = await openDelete('Truss Row')
    expect(api.itemDeleteImpact).toHaveBeenCalledWith('it-truss')
    expect(dialog).toHaveTextContent('Xoá hạng mục 1.1.2 Truss Row?')
    expect(consequenceItems(dialog)).toEqual(['Xoá cả hạng mục con và các bước', 'Zone của hạng mục trở thành chưa gán'])
    expect(within(dialog).queryByPlaceholderText(TYPE_NAME)).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá hạng mục' }))
    await waitFor(() => expect(api.deleteItem).toHaveBeenCalledWith('it-truss'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(await screen.findByText('Đã xoá hạng mục Truss Row')).toBeInTheDocument()
  })

  it('lists the data that goes and asks for the exact name when there is any (R9B-DEL)', async () => {
    api.itemDeleteImpact.mockResolvedValue({
      items: 1, zones: 4, zonesWithProgress: 2, progressEvents: 7, wasteHours: 1.25, manpowerRows: 5, manpowerHours: 40.5,
      overtimeRows: 1, overtimeHours: 2.5, issues: 6, plans: 2, planZones: 9, paintSystems: 3,
    })
    renderCard()
    const dialog = await openDelete('Structure')
    expect(dialog).toHaveTextContent('Mất vĩnh viễn theo hạng mục:')
    expect(lossLines(dialog)).toEqual([
      'Hạng mục: 1', 'Tiến độ của zone: 2', 'Lần cập nhật tiến độ: 7', 'Giờ hao phí: 1,25', 'Dòng nhân lực: 5',
      'Giờ công: 40,50', 'Tăng ca: 1 dòng · 2,50 giờ', 'Dòng phiếu xuất vật tư: 6', 'Kế hoạch theo bước: 2', 'Zone kế hoạch: 9',
      'Hệ sơn: 3',
    ])
    expect(consequenceItems(dialog)).toEqual([
      'Không khôi phục được',
      'Xoá cả hạng mục con và các bước',
      '4 zone của hạng mục trở thành chưa gán',
      'Tồn kho của gói tăng lại theo số vật tư đã xuất',
    ])
    const ok = within(dialog).getByRole('button', { name: 'Xoá hạng mục' })
    expect(ok).toBeDisabled()
    await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structur')
    expect(ok).toBeDisabled()
    await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'e')
    await userEvent.click(ok)
    await waitFor(() => expect(api.deleteItem).toHaveBeenCalledWith('it-struct', 'Structure'))
    expect(await screen.findByText('Đã xoá hạng mục Structure')).toBeInTheDocument()
  })

  it.each([
    ['undone progress', { progressEvents: 2 }, 'Lần cập nhật tiến độ: 2'],
    ['manpower', { manpowerRows: 1 }, 'Dòng nhân lực: 1'],
    // A server that does not count the hours yet.
    ['overtime', { overtimeRows: 1 }, 'Tăng ca: 1 dòng'],
    ['issues', { issues: 1 }, 'Dòng phiếu xuất vật tư: 1'],
  ])('asks for the name for %s alone, without the lines at zero', async (_what, part, line) => {
    api.itemDeleteImpact.mockResolvedValue({ ...NO_DATA, ...part })
    renderCard()
    const dialog = await openDelete('Floor CD')
    expect(within(dialog).getByRole('button', { name: 'Xoá hạng mục' })).toBeDisabled()
    expect(lossLines(dialog)).toEqual(['Hạng mục: 1', line])
    expect(consequenceItems(dialog).some((c) => c.startsWith('Tồn kho'))).toBe(line.startsWith('Dòng phiếu xuất'))
  })

  it('keeps the plain dialog for plans and paint systems alone, and says they go', async () => {
    api.itemDeleteImpact.mockResolvedValue({ ...NO_DATA, plans: 2, planZones: 9, paintSystems: 3 })
    renderCard()
    const dialog = await openDelete('Structure')
    expect(within(dialog).queryByPlaceholderText(TYPE_NAME)).toBeNull()
    expect(lossLines(dialog)).toEqual([])
    expect(consequenceItems(dialog)).toEqual([
      'Xoá cả hạng mục con và các bước',
      'Xoá 2 kế hoạch theo bước',
      'Xoá 9 zone kế hoạch',
      'Xoá 3 hệ sơn',
      'Zone của hạng mục trở thành chưa gán',
    ])
    await userEvent.click(bin(dialog))
    await waitFor(() => expect(api.deleteItem).toHaveBeenCalledWith('it-struct'))
  })

  it.each(['wasteHours', 'overtimeHours', 'plans', 'planZones', 'paintSystems'] as const)('asks again when %s grew', async (key) => {
    const listed = { ...NO_DATA, progressEvents: 1, overtimeRows: 1 }
    api.itemDeleteImpact.mockResolvedValueOnce(listed).mockResolvedValue({ ...listed, [key]: 1 })
    renderCard()
    const dialog = await openDelete('Structure')
    await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
    await userEvent.click(bin(dialog))
    expect(await within(dialog).findByText(GT_MSG.itemDataChanged)).toBeInTheDocument()
    expect(api.deleteItem).not.toHaveBeenCalled()
  })

  it('opens no dialog when the impact cannot be read', async () => {
    api.itemDeleteImpact.mockRejectedValue(new Error('Mất kết nối'))
    renderCard()
    await userEvent.click(within(rowOf('Structure')).getByRole('button', { name: 'Xoá hạng mục' }))
    expect(await screen.findByText('Mất kết nối')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reloads when the item is already gone at the first read', async () => {
    api.itemDeleteImpact.mockRejectedValue(new Error(GT_MSG.itemNotFound))
    renderCard()
    await userEvent.click(within(rowOf('Structure')).getByRole('button', { name: 'Xoá hạng mục' }))
    expect(await screen.findByText(GT_MSG.itemNotFound)).toBeInTheDocument()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(rowOf('Floor CD')).getByRole('button', { name: 'Xoá hạng mục' })).toBeEnabled()
  })

  it('reads the impact again when data arrived after the dialog opened, and then asks for the name', async () => {
    api.itemDeleteImpact.mockResolvedValueOnce(NO_DATA).mockResolvedValue({ ...NO_DATA, zonesWithProgress: 1, progressEvents: 1 })
    api.deleteItem.mockRejectedValueOnce(new Error(GT_MSG.itemHasProgress))
    renderCard()
    const dialog = await openDelete('Structure')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá hạng mục' }))
    expect(await within(dialog).findByText(GT_MSG.itemDataChanged)).toBeInTheDocument()
    expect(within(dialog).getByText('Lần cập nhật tiến độ')).toBeInTheDocument()
    expect(reload).toHaveBeenCalled()
    await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá hạng mục' }))
    await waitFor(() => expect(api.deleteItem).toHaveBeenLastCalledWith('it-struct', 'Structure'))
    expect(await screen.findByText('Đã xoá hạng mục Structure')).toBeInTheDocument()
  })

  it('asks for the new name when the item was renamed meanwhile', async () => {
    api.itemDeleteImpact.mockResolvedValue({ ...NO_DATA, manpowerRows: 1 })
    api.deleteItem.mockRejectedValueOnce(new Error(GT_MSG.itemHasManpower))
    const renamed = { ...DAILY_RP, items: DAILY_RP.items.map((i) => (i.id === 'it-struct' ? { ...i, name: 'Kết cấu' } : i)) }
    renderLive(renamed)
    const dialog = await openDelete('Structure')
    await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá hạng mục' }))
    expect(await within(dialog).findByText(GT_MSG.itemDataChanged)).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Xoá hạng mục 1.1.1 Kết cấu')
    expect(within(dialog).getByRole('button', { name: 'Xoá hạng mục' })).toBeDisabled()
  })

  it('closes and reloads when the item is already gone', async () => {
    api.deleteItem.mockRejectedValue(new Error(GT_MSG.itemNotFound))
    renderCard()
    const dialog = await openDelete('Structure')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá hạng mục' }))
    expect(await screen.findByText(GT_MSG.itemNotFound)).toBeInTheDocument()
    expect(within(dialog).queryByText(GT_MSG.itemNotFound)).toBeNull()
    await waitFor(() => expect(reload).toHaveBeenCalled())
    // Closing: jsdom never ends antd's leave motion, so its class is what says so.
    await waitFor(() => expect(dialog.className).toMatch(/zoom-leave/))
  })

  it('says any other refusal in the dialog, which stays open to retry', async () => {
    api.itemDeleteImpact.mockResolvedValueOnce(NO_DATA).mockRejectedValueOnce(new Error('Mất kết nối'))
    api.deleteItem.mockRejectedValue(new Error('Mất kết nối'))
    renderCard()
    const dialog = await openDelete('Structure')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá hạng mục' }))
    expect(await within(dialog).findByText('Mất kết nối')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Xoá hạng mục' })).toBeEnabled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('counts the zones that become unassigned without data too', async () => {
    api.itemDeleteImpact.mockResolvedValue({ ...NO_DATA, zones: 4 })
    renderCard()
    expect(consequenceItems(await openDelete('Structure')))
      .toEqual(['Xoá cả hạng mục con và các bước', '4 zone của hạng mục trở thành chưa gán'])
  })

  it('deletes nothing when a count grew since the dialog opened, and asks again with the new ones', async () => {
    api.itemDeleteImpact.mockResolvedValueOnce({ ...NO_DATA, issues: 1 }).mockResolvedValue({ ...NO_DATA, issues: 3 })
    renderCard()
    const dialog = await openDelete('Structure')
    await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
    await userEvent.click(bin(dialog))
    expect(await within(dialog).findByText(GT_MSG.itemDataChanged)).toBeInTheDocument()
    expect(within(dialog).getByText('Dòng phiếu xuất vật tư').parentElement).toHaveTextContent(/3$/)
    expect(api.deleteItem).not.toHaveBeenCalled()
    await userEvent.click(bin(dialog))
    await waitFor(() => expect(api.deleteItem).toHaveBeenCalledWith('it-struct', 'Structure'))
  })

  it('deletes nothing when the counts cannot be read again', async () => {
    api.itemDeleteImpact.mockResolvedValueOnce({ ...NO_DATA, issues: 1 }).mockRejectedValue(new Error('Mất kết nối'))
    renderCard()
    const dialog = await openDelete('Structure')
    await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
    await userEvent.click(bin(dialog))
    expect(await within(dialog).findByText('Mất kết nối')).toBeInTheDocument()
    expect(api.deleteItem).not.toHaveBeenCalled()
    expect(bin(dialog)).toBeEnabled()
  })

  describe('one impact at a time', () => {
    const DATA = { ...NO_DATA, progressEvents: 2 }

    it('shows the bin loading and holds the others while an impact is read', async () => {
      const read = lateImpacts()
      renderCard()
      await userEvent.click(bin(rowOf('Structure')))
      expect(bin(rowOf('Structure'))).toHaveClass('ant-btn-loading')
      expect(bin(rowOf('Truss Row'))).toBeDisabled()
      await userEvent.click(bin(rowOf('Structure')))
      await userEvent.click(bin(rowOf('Truss Row')))
      expect(api.itemDeleteImpact.mock.calls).toEqual([['it-struct']])
      await act(async () => read['it-struct'][0](NO_DATA))
      expect(await screen.findByRole('dialog')).toHaveTextContent('Xoá hạng mục 1.1.1 Structure?')
      expect(bin(rowOf('Structure'))).not.toHaveClass('ant-btn-loading')
      expect(bin(rowOf('Truss Row'))).toBeEnabled()
    })

    // Both clicks before a render, past the held bins: only the later one may land.
    it.each([
      ['the first answers last, no data', NO_DATA, false],
      ['the first answers first, no data', NO_DATA, true],
      ['the first answers last, with data', DATA, false],
      ['the first answers first, with data', DATA, true],
    ])('two bins, equal names: %s', async (_what, impact, firstFirst) => {
      const read = lateImpacts()
      const items = DAILY_RP.items.map((i) => (i.name === 'Floor CD' ? { ...i, name: 'Structure' } : i))
      const second = items.find((i) => i.name === 'Structure' && i.id !== 'it-struct') as GtItem
      renderCard({ ...DAILY_RP, items })
      const [a, b] = rows().filter((r) => within(r).queryByText('Structure', { exact: true })).map(bin)
      act(() => {
        a.click()
        b.click()
      })
      const landA = () => act(async () => read['it-struct'][0](impact))
      const landB = () => act(async () => read[second.id][0](impact))
      if (firstFirst) {
        await landA()
        expect(screen.queryByRole('dialog')).toBeNull()
        await landB()
      } else {
        await landB()
        const dialog = await screen.findByRole('dialog')
        if (impact === DATA) await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
        await landA()
      }
      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveTextContent('Xoá hạng mục 1.2 Structure')
      if (impact === DATA && firstFirst) await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
      await userEvent.click(bin(dialog))
      if (impact === DATA) await act(async () => read[second.id][1](impact))
      await waitFor(() => expect(api.deleteItem).toHaveBeenCalledTimes(1))
      expect(api.deleteItem.mock.calls[0][0]).toBe(second.id)
    })

    it('starts every item with an empty name field, an equal name included', async () => {
      api.itemDeleteImpact.mockResolvedValue(DATA)
      renderCard({ ...DAILY_RP, items: DAILY_RP.items.map((i) => (i.name === 'Floor CD' ? { ...i, name: 'Structure' } : i)) })
      const [a, b] = rows().filter((r) => within(r).queryByText('Structure', { exact: true })).map(bin)
      await userEvent.click(a)
      await userEvent.type(await screen.findByPlaceholderText(TYPE_NAME), 'Structure')
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }))
      fireEvent.click(b)
      await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('Xoá hạng mục 1.2 Structure'))
      expect(screen.getByPlaceholderText(TYPE_NAME)).toHaveValue('')
      expect(bin(screen.getByRole('dialog'))).toBeDisabled()
    })

    it('opens nothing on a late answer once another dialog was opened', async () => {
      const read = lateImpacts()
      renderCard()
      await userEvent.click(bin(rowOf('Structure')))
      await userEvent.click(within(rowOf('Truss Row')).getByRole('button', { name: 'Sửa hạng mục' }))
      await act(async () => read['it-struct'][0](NO_DATA))
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
      expect(screen.getByRole('dialog')).toHaveTextContent('Sửa hạng mục 1.1.2')
      expect(bin(rowOf('Truss Row'))).toBeEnabled()
    })

    it('deletes and opens nothing when Huỷ comes before the counts are read again', async () => {
      const read = lateImpacts()
      renderCard()
      await userEvent.click(bin(rowOf('Structure')))
      await act(async () => read['it-struct'][0](DATA))
      const dialog = await screen.findByRole('dialog')
      await userEvent.type(within(dialog).getByPlaceholderText(TYPE_NAME), 'Structure')
      await userEvent.click(bin(dialog))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))
      await act(async () => read['it-struct'][1](DATA))
      expect(api.deleteItem).not.toHaveBeenCalled()
      expect(dialog.className).toMatch(/zoom-leave/)
    })

    it('stays closed when Huỷ comes during the read after a refusal', async () => {
      const read = lateImpacts()
      api.deleteItem.mockRejectedValue(new Error(GT_MSG.itemHasProgress))
      renderCard()
      await userEvent.click(bin(rowOf('Structure')))
      await act(async () => read['it-struct'][0](NO_DATA))
      const dialog = await screen.findByRole('dialog')
      await userEvent.click(bin(dialog))
      await waitFor(() => expect(read['it-struct']).toHaveLength(2))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))
      await act(async () => read['it-struct'][1](DATA))
      expect(dialog.className).toMatch(/zoom-leave/)
    })

    it('says nothing after the page is left', async () => {
      let fail: (e: Error) => void = () => {}
      api.itemDeleteImpact.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
      const { unmount } = renderCard()
      await userEvent.click(bin(rowOf('Structure')))
      unmount()
      await act(async () => fail(new Error('Mất kết nối')))
      expect(document.body).not.toHaveTextContent('Mất kết nối')
      expect(screen.queryByRole('dialog')).toBeNull()
    })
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
