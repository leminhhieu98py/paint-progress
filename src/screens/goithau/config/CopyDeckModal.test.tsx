import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { LAYOUT_MSG } from '../../../domain/layouts'
import type { DeckLayout } from '../../../domain/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, openDropdown } from '../../../test/select'
import { CopyDeckModal } from './CopyDeckModal'

/*
  «Sao chép bản vẽ từ màn Sàn» on a deck of several drawings (5.0.0,
  R8-SAN-12, CR5-16): pick the deck, then the layout. The 4.1.0 deck rows
  (no layouts) are covered in DrawingsCard.test.tsx.
*/

const api = vi.hoisted(() => ({ copyDeckDrawing: vi.fn(), listDecks: vi.fn(), listProjectNames: vi.fn() }))
vi.mock('../../../lib/goithauApi/drawings', () => ({
  copyDeckDrawing: (...a: unknown[]) => api.copyDeckDrawing(...a),
}))
vi.mock('../../../lib/decksApi', () => ({ listDecks: (p: string) => api.listDecks(p) }))
vi.mock('../../../lib/projectsApi', () => ({ listProjectNames: (o: unknown) => api.listProjectNames(o) }))

const layout = (id: string, deckId: string, seq: number, name: string, imagePath: string | null): DeckLayout => ({
  id, deckId, seq, name, imagePath, imageW: imagePath ? 2000 : null, imageH: imagePath ? 1000 : null,
  drawingName: null, drawingPage: null, totalQty: 100, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
})
const PKG = DAILY_RP.pkg
const DECKS = [
  {
    id: 'dk-1', projectId: PKG.projectId, seq: 1, name: 'Helideck', code: 'HD', imagePath: null,
    layouts: [
      layout('L1', 'dk-1', 1, 'Mặt trên', `${PKG.projectId}/dk-1/L1.png`),
      layout('L2', 'dk-1', 2, 'Mặt dưới', `${PKG.projectId}/dk-1/L2.png`),
      layout('L3', 'dk-1', 3, 'Lan can', null),
    ],
  },
  {
    // A deck created in 5.0.0: no legacy image, its one layout has one.
    id: 'dk-2', projectId: PKG.projectId, seq: 2, name: 'Main Deck', code: 'MD', imagePath: null,
    layouts: [layout('M1', 'dk-2', 1, 'Bản vẽ 1', `${PKG.projectId}/dk-2/M1.png`)],
  },
  {
    id: 'dk-3', projectId: PKG.projectId, seq: 3, name: 'Cellar Deck', code: 'CD', imagePath: null,
    layouts: [layout('C1', 'dk-3', 1, 'Bản vẽ 1', null)],
  },
]

const onSaved = vi.fn()
const dialog = () => screen.getByRole('dialog')
const renderModal = () => renderApp(<CopyDeckModal open pkg={PKG} onClose={vi.fn()} onSaved={onSaved} />)

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  onSaved.mockReset()
  api.listProjectNames.mockResolvedValue([{ id: PKG.projectId, name: PKG.projectName, code: PKG.projectCode }])
  api.listDecks.mockResolvedValue(DECKS)
  api.copyDeckDrawing.mockResolvedValue({ drawingId: 'dr-new', zones: 7 })
})

describe('CopyDeckModal: a deck of several drawings (R8-SAN-12)', () => {
  it('offers the layouts with an image after «Sàn» and copies the chosen one with its cells', async () => {
    renderModal()
    await chooseOption('Sàn', 'Helideck (HD)', dialog())
    const options = await openDropdown('Bản vẽ của sàn', dialog())
    expect([...options.querySelectorAll('.ant-select-item-option')].map((o) => o.getAttribute('title')))
      .toEqual(['Mặt trên', 'Mặt dưới'])
    await userEvent.click(within(options).getByTitle('Mặt dưới'))
    // The new drawing is named after the deck and the layout until the admin types a name.
    expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('Helideck · Mặt dưới')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Sao chép' }))
    await waitFor(() => expect(api.copyDeckDrawing).toHaveBeenCalledWith(
      PKG.id, 'Helideck · Mặt dưới',
      { id: 'dk-1', imagePath: `${PKG.projectId}/dk-1/L2.png` },
      { id: 'L2', imagePath: `${PKG.projectId}/dk-1/L2.png` },
    ))
    expect(onSaved).toHaveBeenCalledWith('dr-new')
  })

  it('refuses to copy before a layout is chosen on a deck of several, with the server\'s words', async () => {
    renderModal()
    await chooseOption('Sàn', 'Helideck (HD)', dialog())
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Sao chép' }))
    expect(await within(dialog()).findByText(LAYOUT_MSG.gtCopyPickLayout)).toBeInTheDocument()
    expect(api.copyDeckDrawing).not.toHaveBeenCalled()
  })

  it('preselects the only layout with an image, the name following the deck', async () => {
    renderModal()
    await chooseOption('Sàn', 'Main Deck (MD)', dialog())
    const picker = within(dialog()).getByRole('combobox', { name: 'Bản vẽ của sàn' }).closest('.ant-select') as HTMLElement
    expect(within(picker).getByTitle('Bản vẽ 1')).toBeInTheDocument()
    expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('Main Deck')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Sao chép' }))
    await waitFor(() => expect(api.copyDeckDrawing).toHaveBeenCalledWith(
      PKG.id, 'Main Deck',
      { id: 'dk-2', imagePath: `${PKG.projectId}/dk-2/M1.png` },
      { id: 'M1', imagePath: `${PKG.projectId}/dk-2/M1.png` },
    ))
  })

  it('lists a deck none of whose layouts has an image, but not as a choice', async () => {
    renderModal()
    const options = await openDropdown('Sàn', dialog())
    const none = within(options).getByTitle('Cellar Deck (CD) · Sàn chưa có bản vẽ')
    expect(none.closest('.ant-select-item-option')).toHaveClass('ant-select-item-option-disabled')
  })
})
