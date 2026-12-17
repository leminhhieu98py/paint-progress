import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { CopyFromGtModal } from './CopyFromGtModal'

const listPackages = vi.hoisted(() => vi.fn())
const loadPackageData = vi.hoisted(() => vi.fn())
const copyGtDrawingToDeck = vi.hoisted(() => vi.fn())

vi.mock('../../../lib/goithauApi/packages', () => ({
  listPackages: () => listPackages(),
  loadPackageData: (id: string) => loadPackageData(id),
}))
vi.mock('../../../lib/decksApi', () => ({
  copyGtDrawingToDeck: (i: unknown) => copyGtDrawingToDeck(i),
}))

const pkg = (id: string, projectId: string, name: string, code: string) => ({ id, projectId, name, code })
const drawing = (id: string, name: string, imagePath: string | null) => ({
  id, packageId: 'g1', seq: 1, name, imagePath, imageW: imagePath ? 1600 : null, imageH: imagePath ? 900 : null,
  sourceDeckId: null, drawingName: `${name}.pdf`, drawingPage: 2,
})
const zone = (drawingId: string, areaM2: number) => ({ id: `${drawingId}-${areaM2}`, drawingId, areaM2 })

const DECK = {
  id: 'd1', projectId: 'p1', seq: 1, name: 'Main Deck', code: 'MD',
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalAreaM2: 1000, areaSource: 'prorated' as const, cellCount: 2,
}
const onDone = vi.fn()
const onCancel = vi.fn()
const preview = vi.fn()

beforeEach(() => {
  for (const m of [listPackages, loadPackageData, copyGtDrawingToDeck, onDone, onCancel, preview]) m.mockReset()
  listPackages.mockResolvedValue([
    pkg('g1', 'p1', 'Sơn boong', 'GT01'), pkg('g2', 'p9', 'Dự án khác', 'GT99'),
  ])
  loadPackageData.mockResolvedValue({
    drawings: [drawing('a', 'Boong A', 'g1/a.png'), drawing('b', 'Boong B', null), drawing('c', 'Boong C', 'g1/c.png')],
    zones: [zone('a', 120.5), zone('a', 79.5), zone('b', 10)],
  })
  copyGtDrawingToDeck.mockResolvedValue({ layoutId: 'L9', drawingCopied: true })
  preview.mockReturnValue([{ workId: 'w1', workName: 'Sơn', rows: [{ layoutId: null, name: 'Boong A', from: null, to: 0.2 }] }])
})

const renderModal = () => renderApp(
  <CopyFromGtModal open deck={DECK} otherNames={['Mặt trên']} preview={preview} onCancel={onCancel} onDone={onDone} />,
)

describe('CopyFromGtModal (R8-SAN-12)', () => {
  it('offers the project\'s packages, then their drawings that have an image and zones', async () => {
    renderModal()
    const dialog = (await screen.findByText('Sao chép từ gói thầu')).closest('.ant-modal') as HTMLElement
    expect(await optionTitles('Gói thầu', dialog)).toEqual(['Sơn boong (GT01)'])
    await chooseOption('Gói thầu', 'Sơn boong (GT01)', dialog)
    await waitFor(() => expect(loadPackageData).toHaveBeenCalledWith('g1'))
    expect(await optionTitles('Bản vẽ', dialog)).toEqual(['Boong A'])
  })

  it('names the new layout after the drawing, previews the weights, and copies it', async () => {
    renderModal()
    const dialog = (await screen.findByText('Sao chép từ gói thầu')).closest('.ant-modal') as HTMLElement
    await chooseOption('Gói thầu', 'Sơn boong (GT01)', dialog)
    await chooseOption('Bản vẽ', 'Boong A', dialog)
    expect(within(dialog).getByLabelText('Tên bản vẽ')).toHaveValue('Boong A')
    // The new layout's quantity is the drawing's zones (Σ 200).
    expect(preview).toHaveBeenLastCalledWith('Boong A', 200)
    expect(within(dialog).getByText('% sàn sẽ thay đổi')).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Sao chép' }))
    await waitFor(() => expect(copyGtDrawingToDeck).toHaveBeenCalledWith({
      deck: { id: 'd1' },
      projectId: 'p1',
      drawing: { id: 'a', imagePath: 'g1/a.png', imageW: 1600, imageH: 900, drawingName: 'Boong A.pdf', drawingPage: 2 },
      name: 'Boong A',
    }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('refuses a name the deck already has before calling', async () => {
    renderModal()
    const dialog = (await screen.findByText('Sao chép từ gói thầu')).closest('.ant-modal') as HTMLElement
    await chooseOption('Gói thầu', 'Sơn boong (GT01)', dialog)
    await chooseOption('Bản vẽ', 'Boong A', dialog)
    const name = within(dialog).getByLabelText('Tên bản vẽ')
    await userEvent.clear(name)
    await userEvent.type(name, 'MẶT TRÊN')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sao chép' }))
    expect(await within(dialog).findByText('Bản vẽ «MẶT TRÊN» đã có trong sàn')).toBeInTheDocument()
    expect(copyGtDrawingToDeck).not.toHaveBeenCalled()
  })

  it('keeps the layout and says so when the picture could not be copied', async () => {
    copyGtDrawingToDeck.mockResolvedValue({ layoutId: 'L9', drawingCopied: false })
    renderModal()
    const dialog = (await screen.findByText('Sao chép từ gói thầu')).closest('.ant-modal') as HTMLElement
    await chooseOption('Gói thầu', 'Sơn boong (GT01)', dialog)
    await chooseOption('Bản vẽ', 'Boong A', dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sao chép' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(await screen.findByText(/chưa sao chép được ảnh bản vẽ/)).toBeInTheDocument()
  })

  it('says a refusal from the server inside the dialog', async () => {
    copyGtDrawingToDeck.mockRejectedValue(new Error('Bản vẽ gói thầu chưa có zone'))
    renderModal()
    const dialog = (await screen.findByText('Sao chép từ gói thầu')).closest('.ant-modal') as HTMLElement
    await chooseOption('Gói thầu', 'Sơn boong (GT01)', dialog)
    await chooseOption('Bản vẽ', 'Boong A', dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sao chép' }))
    expect(await within(dialog).findByText('Bản vẽ gói thầu chưa có zone')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })
})
