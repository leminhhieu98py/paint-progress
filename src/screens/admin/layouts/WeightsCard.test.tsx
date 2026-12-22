import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckLayout, WorkLayout } from '../../../domain/types'
import { renderApp } from '../../../test/renderApp'
import { WeightsCard } from './WeightsCard'

const saveWorkLayoutWeights = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/decksApi', () => ({
  saveWorkLayoutWeights: (w: string, d: string, rows: unknown) => saveWorkLayoutWeights(w, d, rows),
}))

const layout = (id: string, seq: number, name: string): DeckLayout => ({
  id, deckId: 'd1', seq, name,
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
})
const LAYOUTS = [layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới')]
const WEIGHTS: WorkLayout[] = [
  { workId: 'w1', deckId: 'd1', layoutId: 'L1', weight: 0.6 },
  { workId: 'w1', deckId: 'd1', layoutId: 'L2', weight: 0.4 },
  // Another work's row, never this card's.
  { workId: 'w2', deckId: 'd1', layoutId: 'L1', weight: 1 },
]
const onSaved = vi.fn()

const renderCard = (editable = true) => renderApp(
  <WeightsCard workId="w1" workName="Sơn" deckId="d1" layouts={LAYOUTS} weights={WEIGHTS} editable={editable} onSaved={onSaved} />,
)
const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement
const setPct = async (name: string, value: string) => {
  const box = within(rowOf(name)).getByRole('spinbutton', { name: `Tỷ trọng (%) ${name}` })
  await userEvent.clear(box)
  await userEvent.type(box, value)
  box.blur()
}

beforeEach(() => {
  saveWorkLayoutWeights.mockReset()
  saveWorkLayoutWeights.mockResolvedValue(undefined)
  onSaved.mockReset()
})

describe('WeightsCard (R8-SAN-2)', () => {
  it('lists this work\'s weight of each drawing, with the total', () => {
    renderCard(false)
    // Named by its work: one card per work, beside that work's coats.
    expect(screen.getByText('Tỷ trọng bản vẽ · Sơn')).toBeInTheDocument()
    // A3.5 is a card of DeckProgressPanel, on the same page.
    expect(screen.getByText('A3.10')).toBeInTheDocument()
    expect([...document.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Bản vẽ', 'Tỷ trọng (%)'])
    expect(within(rowOf('Mặt trên')).getByText('60,00%')).toBeInTheDocument()
    expect(within(rowOf('Mặt dưới')).getByText('40,00%')).toBeInTheDocument()
    expect(within(rowOf('Tổng')).getByText('100,00%')).toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })

  it('saves new weights after the «% sàn sẽ thay đổi» warning', async () => {
    renderCard()
    await setPct('Mặt trên', '70')
    await setPct('Mặt dưới', '30')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu tỷ trọng bản vẽ' }))
    const dialog = (await screen.findByText('% sàn sẽ thay đổi')).closest('.ant-modal') as HTMLElement
    expect(within(dialog).getByText('Đổi tỷ trọng bản vẽ làm thay đổi % tiến độ của sàn và của dự án.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Huỷ' })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(saveWorkLayoutWeights).toHaveBeenCalledWith('w1', 'd1', [
      { layoutId: 'L1', weight: 0.7 }, { layoutId: 'L2', weight: 0.3 },
    ]))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })

  it('refuses a total other than 100 % and keeps Lưu disabled', async () => {
    renderCard()
    await setPct('Mặt trên', '70')
    expect(await screen.findByText('Tổng tỷ trọng các bản vẽ phải bằng 100%')).toBeInTheDocument()
    expect(within(rowOf('Tổng')).getByText('110,00%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lưu tỷ trọng bản vẽ' })).toBeDisabled()
  })

  it('says a refused save inside the warning', async () => {
    saveWorkLayoutWeights.mockRejectedValue(new Error('Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại'))
    renderCard()
    await setPct('Mặt trên', '50')
    await setPct('Mặt dưới', '50')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu tỷ trọng bản vẽ' }))
    const dialog = (await screen.findByText('% sàn sẽ thay đổi')).closest('.ant-modal') as HTMLElement
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText('Danh sách bản vẽ đã thay đổi, tải lại rồi thử lại')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })
})
