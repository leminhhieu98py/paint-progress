import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckLayout, WorkLayout } from '../../../domain/types'
import { renderApp } from '../../../test/renderApp'
import { consequenceItems } from '../../../test/copy'
import { chooseOption } from '../../../test/select'
import { LayoutListCard } from './LayoutListCard'

const createLayout = vi.hoisted(() => vi.fn())
const updateLayout = vi.hoisted(() => vi.fn())
const uploadLayoutDrawing = vi.hoisted(() => vi.fn())
const reorderLayouts = vi.hoisted(() => vi.fn())
const layoutImpact = vi.hoisted(() => vi.fn())
const deleteLayout = vi.hoisted(() => vi.fn())
const listLayoutCells = vi.hoisted(() => vi.fn())
const saveLayoutCells = vi.hoisted(() => vi.fn())
const pdfPageCount = vi.hoisted(() => vi.fn())
const renderPdfPage = vi.hoisted(() => vi.fn())

vi.mock('../../../lib/decksApi', () => ({
  createLayout: (i: unknown) => createLayout(i),
  updateLayout: (i: unknown) => updateLayout(i),
  uploadLayoutDrawing: (i: unknown) => uploadLayoutDrawing(i),
  reorderLayouts: (d: string, ids: string[]) => reorderLayouts(d, ids),
  layoutImpact: (id: string) => layoutImpact(id),
  deleteLayout: (id: string, name: string) => deleteLayout(id, name),
  listLayoutCells: (id: string) => listLayoutCells(id),
  saveLayoutCells: (id: string, cells: unknown, opts?: unknown) => saveLayoutCells(id, cells, opts),
}))
vi.mock('../../../lib/pdfToPng', () => ({
  pdfPageCount: (f: File) => pdfPageCount(f),
  renderPdfPage: (f: File, n: number) => renderPdfPage(f, n),
  PDF_RENDER_WIDTH: 2000,
}))
// Its own test file; here only whether the header opens it.
vi.mock('./CopyFromGtModal', () => ({
  CopyFromGtModal: ({ open }: { open: boolean }) => (open ? <div>sao chép mở</div> : null),
}))

const layout = (id: string, seq: number, over: Partial<DeckLayout> = {}): DeckLayout => ({
  id, deckId: 'd1', seq, name: `Bản vẽ ${seq}`,
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalQty: 0, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  ...over,
})
const TOP = layout('L1', 1, {
  name: 'Mặt trên', totalQty: 1000, imagePath: 'p1/d1/L1.png', imageW: 2000, imageH: 1400, drawingName: 'tren.pdf',
})
const BOTTOM = layout('L2', 2, { name: 'Mặt dưới', gsEdit: true, gsCeilingQty: 600, qtyMode: 'manual' })
const DECK = {
  id: 'd1', projectId: 'p1', seq: 1, name: 'Main Deck', code: 'MD',
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalAreaM2: 1250, areaSource: 'prorated' as const, cellCount: 7, layouts: [TOP, BOTTOM],
}
const WORK = {
  id: 'w1', projectId: 'p1', seq: 1, name: 'Sơn', kind: 'bays' as const, weight: 1, counts: true, manualProgress: 0,
  quantityLabel: 'Diện tích', unit: 'm²',
}
const WEIGHTS: WorkLayout[] = [
  { workId: 'w1', deckId: 'd1', layoutId: 'L1', weight: 0.6 },
  { workId: 'w1', deckId: 'd1', layoutId: 'L2', weight: 0.4 },
]
const SUMS = new Map([['L2', { qty: 250, count: 5 }]])

const onChanged = vi.fn()
const onDraw = vi.fn()
const onImageChanged = vi.fn()

const renderCard = (over: Partial<Parameters<typeof LayoutListCard>[0]> = {}) => renderApp(
  <LayoutListCard
    deck={DECK}
    editable
    works={[{ work: WORK, weight: 1, stages: [], layoutStages: undefined }]}
    weights={WEIGHTS}
    cellSums={SUMS}
    onChanged={onChanged}
    onDraw={onDraw}
    onImageChanged={onImageChanged}
    {...over}
  />,
)

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement
/** The open dialog whose title is `title` (the header button may carry the same words). */
const dialogTitled = async (title: string) => {
  const inModal = (await screen.findAllByText(title)).find((el) => el.closest('.ant-modal'))
  if (!inModal) throw new Error(`no dialog titled ${title}`)
  return inModal.closest('.ant-modal') as HTMLElement
}

beforeEach(() => {
  for (const m of [
    createLayout, updateLayout, uploadLayoutDrawing, reorderLayouts, layoutImpact, deleteLayout,
    listLayoutCells, saveLayoutCells, pdfPageCount, renderPdfPage, onChanged, onDraw, onImageChanged,
  ]) m.mockReset()
  createLayout.mockResolvedValue('L9')
  updateLayout.mockResolvedValue(undefined)
  uploadLayoutDrawing.mockResolvedValue('p1/d1/L1.png')
  reorderLayouts.mockResolvedValue(undefined)
  deleteLayout.mockResolvedValue({ impact: {}, drawingRemoved: true })
  saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 2, deleted: 0 })
  pdfPageCount.mockResolvedValue(1)
  renderPdfPage.mockResolvedValue({ blob: new Blob(['x']), width: 2000, height: 1400 })
})

describe('LayoutListCard', () => {
  it('lists each drawing with its total, how it is split, GS drawing and ceiling', async () => {
    renderCard()
    expect(screen.getByText('Bản vẽ')).toBeInTheDocument()
    // A3.4 is a card of DeckProgressPanel, on the same page.
    expect(screen.getByText('A3.9')).toBeInTheDocument()
    const headers = [...document.querySelectorAll('th')].map((th) => th.textContent)
    expect(headers).toEqual(expect.arrayContaining([
      'Tên bản vẽ', 'Tổng khối lượng', 'Cách chia', 'GS tự vẽ ô', 'Khối lượng trần',
    ]))
    const top = rowOf('Mặt trên')
    expect(within(top).getByText('1.000,00')).toBeInTheDocument()
    expect(within(top).getByText('Theo diện tích vẽ')).toBeInTheDocument()
    expect(within(top).getByText('Không')).toBeInTheDocument()
    expect(within(top).getByText('-')).toBeInTheDocument()
    expect(within(top).getByText('tren.pdf')).toBeInTheDocument()
    const bottom = rowOf('Mặt dưới')
    // A GS layout's total is what the GS drew (R8-SAN-5), not the ceiling.
    expect(within(bottom).getByText('250,00')).toBeInTheDocument()
    expect(within(bottom).getByText('Nhập tay')).toBeInTheDocument()
    expect(within(bottom).getByText('Có')).toBeInTheDocument()
    expect(within(bottom).getByText('600,00')).toBeInTheDocument()
    expect(within(bottom).getByText('Chưa có ảnh')).toBeInTheDocument()
  })

  it('offers no change while the deck is in Xem', () => {
    renderCard({ editable: false })
    expect(screen.queryByRole('button', { name: 'Thêm bản vẽ' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sao chép từ gói thầu' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Sắp xếp/ })).toBeNull()
  })

  it('adds a drawing after showing each work\'s new weights (R8-RUL-4)', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    const dialog = await dialogTitled('Thêm bản vẽ')
    await userEvent.type(within(dialog).getByLabelText('Tên bản vẽ'), 'Mặt bên')
    const total = within(dialog).getByLabelText('Tổng khối lượng')
    await userEvent.clear(total)
    await userEvent.type(total, '1000')

    // q: Mặt trên 1.000, Mặt dưới 250 (its bays), new 1.000 → s = 1.000 / 2.250.
    expect(within(dialog).getByText('% sàn sẽ thay đổi')).toBeInTheDocument()
    expect(within(dialog).getByText('Sơn')).toBeInTheDocument()
    expect(within(dialog).getByText('Mặt trên: 60,00% → 33,33%')).toBeInTheDocument()
    expect(within(dialog).getByText('Mặt dưới: 40,00% → 22,22%')).toBeInTheDocument()
    expect(within(dialog).getByText('Mặt bên: - → 44,44%')).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm bản vẽ' }))
    await waitFor(() => expect(createLayout).toHaveBeenCalledWith({
      deckId: 'd1', name: 'Mặt bên', totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, gsAreaSplit: false,
    }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('adds a drawing the GS draws, with its ceiling, split «Chia đều» unused', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    const dialog = await dialogTitled('Thêm bản vẽ')
    await userEvent.type(within(dialog).getByLabelText('Tên bản vẽ'), 'Mặt bên')
    await chooseOption('Cách chia khối lượng', 'Chia đều', dialog)
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Cho Giám sát tự vẽ ô' }))
    // The GS types every bay: the admin total and the split no longer apply.
    expect(within(dialog).getByLabelText('Tổng khối lượng')).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm bản vẽ' }))
    expect(await within(dialog).findByText('Nhập khối lượng trần khi cho Giám sát tự vẽ ô')).toBeInTheDocument()
    expect(createLayout).not.toHaveBeenCalled()

    await userEvent.type(within(dialog).getByLabelText('Khối lượng trần'), '800')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm bản vẽ' }))
    await waitFor(() => expect(createLayout).toHaveBeenCalledWith({
      deckId: 'd1', name: 'Mặt bên', totalQty: 0, qtyMode: 'even', gsEdit: true, gsCeilingQty: 800, gsAreaSplit: false,
    }))
  })

  it('refuses a name the deck already has, in the server\'s words, whatever its case', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    const dialog = await dialogTitled('Thêm bản vẽ')
    await userEvent.type(within(dialog).getByLabelText('Tên bản vẽ'), 'mặt trên ')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thêm bản vẽ' }))
    expect(await within(dialog).findByText('Bản vẽ «mặt trên» đã có trong sàn')).toBeInTheDocument()
    expect(createLayout).not.toHaveBeenCalled()
  })

  it('re-splits the bays when the total changes, scoped to that one drawing', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', layoutId: 'L1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 500, qtyManual: false },
      { id: 'c2', layoutId: 'L1', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 500, qtyManual: false },
    ])
    renderCard()
    await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Sửa' }))
    const dialog = await dialogTitled('Sửa bản vẽ')
    const total = within(dialog).getByLabelText('Tổng khối lượng')
    await userEvent.clear(total)
    await userEvent.type(total, '1200')
    expect(within(dialog).getByText('Khối lượng các ô được chia lại theo tổng và cách chia mới')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(listLayoutCells).toHaveBeenCalledWith('L1')
    expect(saveLayoutCells).toHaveBeenCalledWith('L1', [
      { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 600, qtyManual: false },
      { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 600, qtyManual: false },
    ], { totalQty: 1200, qtyMode: 'area' })
    // Only the total changed: the name, GS and ceiling are not rewritten.
    expect(updateLayout).not.toHaveBeenCalled()
  })

  it('re-splits by the shape of a bay drawn free, and sends its corners back', async () => {
    const poly = [[0, 0], [0.5, 0], [0, 1]]
    listLayoutCells.mockResolvedValue([
      { id: 'c1', layoutId: 'L1', code: 'X1', x: 0, y: 0, w: 0.5, h: 1, poly, areaM2: 500, qtyManual: false },
      { id: 'c2', layoutId: 'L1', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, poly: null, areaM2: 500, qtyManual: false },
    ])
    renderCard()
    await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Sửa' }))
    const dialog = await dialogTitled('Sửa bản vẽ')
    const total = within(dialog).getByLabelText('Tổng khối lượng')
    await userEvent.clear(total)
    await userEvent.type(total, '1200')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([
      { code: 'X1', x: 0, y: 0, w: 0.5, h: 1, poly, areaM2: 400, qtyManual: false },
      { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 800, qtyManual: false },
    ])
  })

  it('shows a GS drawing that shares by area with its ceiling as the total, and changes it through the one call', async () => {
    const confirmDrop = vi.fn((_id: string, then: () => void) => then())
    renderCard({ deck: { ...DECK, layouts: [TOP, { ...BOTTOM, gsAreaSplit: true }] }, confirmDrop })
    const row = rowOf('Mặt dưới')
    expect(within(row).getAllByText('600,00')).toHaveLength(2)
    expect(within(row).getByText('Theo diện tích vẽ')).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Sửa' }))
    const dialog = await dialogTitled('Sửa bản vẽ')
    const total = within(dialog).getByLabelText('Tổng khối lượng')
    await userEvent.clear(total)
    await userEvent.type(total, '700')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(updateLayout).toHaveBeenCalledWith({
      layoutId: 'L2', name: 'Mặt dưới', gsEdit: true, gsCeilingQty: 700, gsAreaSplit: true,
    }))
    // The server shares the bays again: unsaved ones in the editor would go, and none is sent from here.
    expect(confirmDrop).toHaveBeenCalledWith('L2', expect.any(Function))
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('asks before switching «Theo diện tích vẽ» on for a GS drawing', async () => {
    const confirmDrop = vi.fn()
    renderCard({ confirmDrop })
    await userEvent.click(within(rowOf('Mặt dưới')).getByRole('button', { name: 'Sửa' }))
    const dialog = await dialogTitled('Sửa bản vẽ')
    await chooseOption('Cách chia khối lượng', 'Theo diện tích vẽ', dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(confirmDrop).toHaveBeenCalledWith('L2', expect.any(Function)))
    expect(updateLayout).not.toHaveBeenCalled()
  })

  it('renames without touching a bay', async () => {
    renderCard()
    await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Sửa' }))
    const dialog = await dialogTitled('Sửa bản vẽ')
    const name = within(dialog).getByLabelText('Tên bản vẽ')
    await userEvent.clear(name)
    await userEvent.type(name, 'Mặt trên A')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(updateLayout).toHaveBeenCalledWith({
      layoutId: 'L1', name: 'Mặt trên A', gsEdit: false, gsCeilingQty: null, gsAreaSplit: false,
    }))
    expect(listLayoutCells).not.toHaveBeenCalled()
    expect(saveLayoutCells).not.toHaveBeenCalled()
    expect(onImageChanged).not.toHaveBeenCalled()
  })

  it('refuses a total below the bays typed by hand, before writing anything', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', layoutId: 'L1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 800, qtyManual: true },
      { id: 'c2', layoutId: 'L1', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 200, qtyManual: false },
    ])
    renderCard()
    await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Sửa' }))
    const dialog = await dialogTitled('Sửa bản vẽ')
    const total = within(dialog).getByLabelText('Tổng khối lượng')
    await userEvent.clear(total)
    await userEvent.type(total, '500')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Tổng khối lượng nhập tay (800) vượt tổng khối lượng bản vẽ (500)'))
      .toBeInTheDocument()
    expect(saveLayoutCells).not.toHaveBeenCalled()
    expect(updateLayout).not.toHaveBeenCalled()
  })

  it('deletes a drawing with no progress after a plain confirm that shows the new weights', async () => {
    layoutImpact.mockResolvedValue({ cells: 5, cellsWithProgress: 0, workHours: 0, wasteHours: 0, zones: 0 })
    renderCard()
    await userEvent.click(within(rowOf('Mặt dưới')).getByRole('button', { name: 'Xoá' }))
    const dialog = await dialogTitled('Xoá bản vẽ «Mặt dưới»?')
    expect(layoutImpact).toHaveBeenCalledWith('L2')
    // The weight rows sit under their «% sàn sẽ thay đổi» heading.
    expect(within(dialog).getByText('% sàn sẽ thay đổi')).toBeInTheDocument()
    expect(within(dialog).getByText('Sơn · Mặt trên')).toBeInTheDocument()
    expect(within(dialog).getByText('60,00% → 100,00%')).toBeInTheDocument()
    // Its steps and KPI windows go too (0065), with progress or without.
    expect(within(dialog).getByText('Các bước thi công và kế hoạch KPI của bản vẽ cũng bị xoá.')).toBeInTheDocument()
    expect(within(dialog).queryByPlaceholderText('Gõ đúng tên bản vẽ để xác nhận')).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: /^Xoá$/ }))
    await waitFor(() => expect(deleteLayout).toHaveBeenCalledWith('L2', 'Mặt dưới'))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('asks for the exact name before deleting a drawing with progress, with the counts (R8-RUL-1)', async () => {
    layoutImpact.mockResolvedValue({ cells: 10, cellsWithProgress: 4, workHours: 12.5, wasteHours: 1.5, zones: 2 })
    renderCard()
    await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Xoá' }))
    const dialog = await dialogTitled('Xoá bản vẽ «Mặt trên»')
    expect(within(dialog).getByText(
      'Bản vẽ này có 4 ô đã cập nhật tiến độ, 12,50 giờ công và 1,50 giờ hao phí đã ghi. Xoá bản vẽ sẽ xoá toàn bộ ô, '
      + 'tiến độ và giờ đã ghi trên bản vẽ này; % sàn sẽ được tính lại.',
    )).toBeInTheDocument()
    expect(within(dialog).getByText('Các bước thi công, kế hoạch KPI và 2 zone kế hoạch của bản vẽ cũng bị xoá.')).toBeInTheDocument()
    expect(consequenceItems(dialog)).toEqual([])
    const ok = within(dialog).getByRole('button', { name: /Xoá bản vẽ/ })
    expect(ok).toBeDisabled()
    expect(within(dialog).getByText('% sàn sẽ thay đổi')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByPlaceholderText('Gõ đúng tên bản vẽ để xác nhận'), 'Mặt trên')
    await userEvent.click(ok)
    await waitFor(() => expect(deleteLayout).toHaveBeenCalledWith('L1', 'Mặt trên'))
  })

  it('asks for the name when only waste hours were logged, and counts them', async () => {
    layoutImpact.mockResolvedValue({ cells: 3, cellsWithProgress: 0, workHours: 0, wasteHours: 2, zones: 0 })
    renderCard()
    await userEvent.click(within(rowOf('Mặt dưới')).getByRole('button', { name: 'Xoá' }))
    const dialog = await dialogTitled('Xoá bản vẽ «Mặt dưới»')
    expect(within(dialog).getByText(/0,00 giờ công và 2,00 giờ hao phí đã ghi/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Xoá bản vẽ/ })).toBeDisabled()
    expect(within(dialog).getByPlaceholderText('Gõ đúng tên bản vẽ để xác nhận')).toBeInTheDocument()
  })

  it('says a refused delete inside the dialog', async () => {
    layoutImpact.mockResolvedValue({ cells: 0, cellsWithProgress: 0, workHours: 0, wasteHours: 0, zones: 0 })
    deleteLayout.mockRejectedValue(new Error('Sàn phải có ít nhất một bản vẽ'))
    renderCard()
    await userEvent.click(within(rowOf('Mặt dưới')).getByRole('button', { name: 'Xoá' }))
    const dialog = await dialogTitled('Xoá bản vẽ «Mặt dưới»?')
    await userEvent.click(within(dialog).getByRole('button', { name: /^Xoá$/ }))
    expect(await within(dialog).findByText('Sàn phải có ít nhất một bản vẽ')).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('never offers to delete the last drawing of a deck', () => {
    renderCard({ deck: { ...DECK, layouts: [TOP] } })
    expect(within(rowOf('Mặt trên')).getByRole('button', { name: 'Xoá' })).toBeDisabled()
  })

  it('opens a drawing in the cell editor from «Vẽ ô»', async () => {
    renderCard()
    await userEvent.click(within(rowOf('Mặt dưới')).getByRole('button', { name: 'Vẽ ô' }))
    expect(onDraw).toHaveBeenCalledWith('L2')
  })

  it('uploads a PDF page as the drawing of that one layout', async () => {
    renderCard()
    await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Tải bản vẽ' }))
    const dialog = await dialogTitled('Tải bản vẽ «Mặt trên»')
    expect(within(dialog).getByText('Tệp mới thay bản vẽ hiện tại và giữ nguyên các ô đã dựng.')).toBeInTheDocument()
    await userEvent.upload(within(dialog).getByLabelText('Bản vẽ (PDF)'), new File(['%PDF'], 'moi.pdf', { type: 'application/pdf' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tải lên' }))
    await waitFor(() => expect(uploadLayoutDrawing).toHaveBeenCalledTimes(1))
    expect(renderPdfPage).toHaveBeenCalledWith(expect.any(File), 1)
    expect(uploadLayoutDrawing).toHaveBeenCalledWith({
      layout: { id: 'L1', deckId: 'd1' }, projectId: 'p1', png: expect.any(Blob), width: 2000, height: 1400,
      origin: { name: 'moi.pdf', page: null },
    })
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(onImageChanged).toHaveBeenCalledTimes(1)
  })

  it('renders the page chosen from a multi-page PDF and records it', async () => {
    pdfPageCount.mockResolvedValue(3)
    renderCard()
    await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Tải bản vẽ' }))
    const dialog = await dialogTitled('Tải bản vẽ «Mặt trên»')
    await userEvent.upload(within(dialog).getByLabelText('Bản vẽ (PDF)'), new File(['%PDF'], 'moi.pdf', { type: 'application/pdf' }))
    await within(dialog).findByText('Tệp có 3 trang')
    await userEvent.type(within(dialog).getByLabelText('Trang'), '{Backspace}2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tải lên' }))
    await waitFor(() => expect(renderPdfPage).toHaveBeenCalledWith(expect.any(File), 2))
    expect(uploadLayoutDrawing.mock.calls[0][0]).toMatchObject({ origin: { name: 'moi.pdf', page: 2 } })
  })

  it('saves a new order on Alt+↓ as the deck\'s whole list (ORD-01)', async () => {
    renderCard()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Sắp xếp Mặt trên' }), { key: 'ArrowDown', altKey: true })
    await waitFor(() => expect(reorderLayouts).toHaveBeenCalledWith('d1', ['L2', 'L1']))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('opens «Sao chép từ gói thầu»', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Sao chép từ gói thầu' }))
    expect(await screen.findByText('sao chép mở')).toBeInTheDocument()
  })

  describe('the bays open in the cell editor', () => {
    const held: (() => void)[] = []
    const confirmDrop = vi.fn((_id: string, then: () => void) => { held.push(then) })
    beforeEach(() => {
      held.length = 0
      confirmDrop.mockClear()
      listLayoutCells.mockResolvedValue([])
    })

    it('asks before a new total re-splits them, and writes nothing until the admin drops them', async () => {
      renderCard({ confirmDrop })
      await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Sửa' }))
      const dialog = await dialogTitled('Sửa bản vẽ')
      const total = within(dialog).getByLabelText('Tổng khối lượng')
      await userEvent.clear(total)
      await userEvent.type(total, '1200')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      expect(confirmDrop).toHaveBeenCalledWith('L1', expect.any(Function))
      // Huỷ in the screen's dialog = `then` never runs: nothing is written.
      expect(saveLayoutCells).not.toHaveBeenCalled()
      expect(listLayoutCells).not.toHaveBeenCalled()
      held[0]()
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledWith('L1', [], { totalQty: 1200, qtyMode: 'area' }))
    })

    it('asks before deleting the layout', async () => {
      layoutImpact.mockResolvedValue({ cells: 5, cellsWithProgress: 0, workHours: 0, wasteHours: 0, zones: 0 })
      renderCard({ confirmDrop })
      await userEvent.click(within(rowOf('Mặt dưới')).getByRole('button', { name: 'Xoá' }))
      const dialog = await dialogTitled('Xoá bản vẽ «Mặt dưới»?')
      await userEvent.click(within(dialog).getByRole('button', { name: /^Xoá$/ }))
      expect(confirmDrop).toHaveBeenCalledWith('L2', expect.any(Function))
      expect(deleteLayout).not.toHaveBeenCalled()
      held[0]()
      await waitFor(() => expect(deleteLayout).toHaveBeenCalledWith('L2', 'Mặt dưới'))
    })

    it('does not ask for a rename, which leaves the bays alone', async () => {
      renderCard({ confirmDrop })
      await userEvent.click(within(rowOf('Mặt trên')).getByRole('button', { name: 'Sửa' }))
      const dialog = await dialogTitled('Sửa bản vẽ')
      const name = within(dialog).getByLabelText('Tên bản vẽ')
      await userEvent.clear(name)
      await userEvent.type(name, 'Mặt trên A')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(updateLayout).toHaveBeenCalled())
      expect(confirmDrop).not.toHaveBeenCalled()
    })
  })
})
