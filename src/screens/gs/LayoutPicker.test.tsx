import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { DeckLayout } from '../../domain/types'
import { LayoutPicker } from './LayoutPicker'
import { layoutPickerTheme } from './layoutPickerTheme'
import { ALL_LAYOUTS } from './lastLayout'

const layout = (id: string, seq: number, name: string): DeckLayout => ({
  id, deckId: 'd1', seq, name, imagePath: null, imageW: null, imageH: null,
  drawingName: null, drawingPage: null, totalQty: 100, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
})

describe('LayoutPicker (R8-SAN-9, CR5-17)', () => {
  it('lists the layouts in seq order, then «Tất cả»', () => {
    render(<LayoutPicker layouts={[layout('L2', 2, 'Mặt dưới'), layout('L1', 1, 'Mặt trên')]} value="L1" onChange={() => {}} />)
    const group = screen.getByRole('radiogroup', { name: 'Bản vẽ' })
    expect(group).toHaveClass('ant-segmented')
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual(['Mặt trên', 'Mặt dưới', 'Tất cả'])
    expect(screen.getByRole('radio', { name: 'Mặt trên' })).toBeChecked()
  })

  it('reports the pick, «Tất cả» as ALL_LAYOUTS', async () => {
    const onChange = vi.fn()
    render(<LayoutPicker layouts={[layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới')]} value="L1" onChange={onChange} />)
    await userEvent.click(screen.getByText('Mặt dưới'))
    expect(onChange).toHaveBeenLastCalledWith('L2')
    await userEvent.click(screen.getByText('Tất cả'))
    expect(onChange).toHaveBeenLastCalledWith(ALL_LAYOUTS)
  })

  it('is not shown for a deck with one layout', () => {
    const { container } = render(<LayoutPicker layouts={[layout('L1', 1, 'Bản vẽ 1')]} value="L1" onChange={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('scrolls inside its own row on a phone, never the page', () => {
    render(<LayoutPicker layouts={[layout('L1', 1, 'A'), layout('L2', 2, 'B')]} value="L1" onChange={() => {}} />)
    const row = screen.getByTestId('layout-picker')
    expect(row).toHaveStyle({ overflowX: 'auto', maxWidth: '100%' })
  })

  it('gives each item a 48 px tap target on a phone, through its own theme (no field theme edit)', () => {
    // antd: item min-height = controlHeight - 2 x trackPadding.
    const seg = layoutPickerTheme(true).components!.Segmented!
    expect((seg.controlHeight as number) - 2 * (seg.trackPadding as number)).toBe(48)
    expect(layoutPickerTheme(false)).toEqual({})
    render(<LayoutPicker layouts={[layout('L1', 1, 'A'), layout('L2', 2, 'B')]} value="L1" onChange={() => {}} touch />)
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('')
    expect(css).toMatch(/min-height:48px/)
  })
})
