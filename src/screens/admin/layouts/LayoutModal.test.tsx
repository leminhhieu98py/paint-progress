import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckLayout } from '../../../domain/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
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
})
