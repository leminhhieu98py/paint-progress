import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckLayout } from '../../../domain/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { LayoutModal } from './LayoutModal'

const LAYOUT: DeckLayout = {
  id: 'L1', deckId: 'd1', seq: 1, name: 'Mặt trên',
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
}
const onSubmit = vi.fn()
beforeEach(() => onSubmit.mockReset())

const renderModal = (layout: DeckLayout | null) => renderApp(
  <LayoutModal layout={layout} otherNames={[]} busy={false} error={null} onCancel={() => {}} onSubmit={onSubmit} />,
)

describe('LayoutModal', () => {
  it('takes the total from the bays in «Nhập tay»: the box is closed and says so', async () => {
    renderModal(LAYOUT)
    expect(screen.getByLabelText('Tổng khối lượng')).not.toBeDisabled()
    await chooseOption('Cách chia khối lượng', 'Nhập tay')
    expect(screen.getByLabelText('Tổng khối lượng')).toBeDisabled()
    expect(screen.getByText('= Σ khối lượng ô')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    // The stored total goes back unchanged: the server sets it to Σ bays.
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ qtyMode: 'manual', totalQty: 1000 })))
  })

  it('says a layout the GS drew becomes «Nhập tay» with total = Σ bays when GS drawing is turned off', async () => {
    renderModal({ ...LAYOUT, gsEdit: true, gsCeilingQty: 800 })
    expect(screen.queryByText(/chuyển sang Nhập tay/)).toBeNull()
    await userEvent.click(screen.getByRole('switch', { name: 'Cho Giám sát tự vẽ ô' }))
    expect(screen.getByText('Bản vẽ chuyển sang Nhập tay, tổng khối lượng = Σ khối lượng các ô')).toBeInTheDocument()
  })

  it('creates a «Nhập tay» layout at total 0 and says its default weight is 0 % until it has bays', async () => {
    const NOTE = 'Tỷ trọng mặc định 0 % cho tới khi có khối lượng ô — chỉnh ở Tỷ trọng bản vẽ'
    renderModal(null)
    expect(screen.queryByText(NOTE)).toBeNull()
    await userEvent.type(screen.getByLabelText('Tên bản vẽ'), 'Mặt bên')
    await chooseOption('Cách chia khối lượng', 'Nhập tay')
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ qtyMode: 'manual', totalQty: 0 })))
  })

  it('does not repeat the note when editing a «Nhập tay» layout', () => {
    renderModal({ ...LAYOUT, qtyMode: 'manual' })
    expect(screen.queryByText(/Tỷ trọng mặc định 0 %/)).toBeNull()
  })

  describe('«Theo diện tích vẽ» for a layout the GS draws (R9B-SHAPE)', () => {
    const GS: DeckLayout = { ...LAYOUT, gsEdit: true, gsCeilingQty: 800, qtyMode: 'manual', totalQty: 0 }
    const MOVES = 'Mỗi lần thêm ô, khối lượng và % các ô đã vẽ thay đổi cho tới khi vẽ xong'
    const FREES = 'Khối lượng đã nhập tay của các ô sẽ được chia lại theo diện tích'
    const RESHARES = 'Khối lượng các ô được chia lại theo tổng và cách chia mới'
    const save = () => userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    const total = () => screen.getByLabelText('Tổng khối lượng')

    it('starts typed, and offers typed or by area, never «Chia đều»', async () => {
      renderModal(GS)
      expect(screen.queryByText(MOVES)).toBeNull()
      expect(await optionTitles('Cách chia khối lượng')).toEqual(['Theo diện tích vẽ', 'Nhập tay'])
    })

    it('switched on over typed quantities: warns twice, calls the ceiling «Tổng khối lượng», and hands the flag back', async () => {
      renderModal(GS)
      await chooseOption('Cách chia khối lượng', 'Theo diện tích vẽ')
      expect(screen.getByText(MOVES)).toBeInTheDocument()
      expect(screen.getByText(FREES)).toBeInTheDocument()
      expect(screen.queryByText(RESHARES)).toBeNull()
      expect(screen.queryByLabelText('Khối lượng trần')).toBeNull()
      expect(total()).not.toBeDisabled()
      expect(total()).toHaveValue('800')
      await save()
      await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
        gsEdit: true, gsAreaSplit: true, gsCeilingQty: 800, qtyMode: 'manual',
      })))
    })

    it('switched on over a layout shared by area: its typed bays stay typed, the rest are shared again', async () => {
      renderModal(LAYOUT)
      await userEvent.click(screen.getByRole('switch', { name: 'Cho Giám sát tự vẽ ô' }))
      await chooseOption('Cách chia khối lượng', 'Theo diện tích vẽ')
      expect(screen.queryByText(FREES)).toBeNull()
      expect(screen.getByText(RESHARES)).toBeInTheDocument()
      await save()
      expect(await screen.findByText('Nhập tổng khối lượng để chia theo diện tích vẽ')).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('already on: says the bays are shared again only when the total changes', async () => {
      renderModal({ ...GS, gsAreaSplit: true })
      expect(screen.getByText(MOVES)).toBeInTheDocument()
      expect(screen.queryByText(FREES)).toBeNull()
      expect(screen.queryByText(RESHARES)).toBeNull()
      await userEvent.clear(total())
      await userEvent.type(total(), '900')
      expect(screen.getByText(RESHARES)).toBeInTheDocument()
    })

    it('GS drawing turned off in this mode: stays «Theo diện tích vẽ» with the same total', async () => {
      renderModal({ ...GS, gsAreaSplit: true })
      await userEvent.click(screen.getByRole('switch', { name: 'Cho Giám sát tự vẽ ô' }))
      expect(screen.getByText('Bản vẽ chuyển sang Theo diện tích vẽ, tổng khối lượng giữ nguyên')).toBeInTheDocument()
      expect(screen.queryByText(/chuyển sang Nhập tay/)).toBeNull()
      expect(screen.queryByText(MOVES)).toBeNull()
      await save()
      await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ gsEdit: false, gsAreaSplit: false })))
    })
  })
})
