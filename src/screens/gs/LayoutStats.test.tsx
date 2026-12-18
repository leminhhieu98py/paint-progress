import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LayoutStats } from './LayoutStats'

/** Linh's example (contract §4.5): two 1.000 m² layouts at 50 % and 80 %, weights 0,6 / 0,4. */
const L1 = { id: 'L1', name: 'Mặt trên', total: 1000, done: 500, pct: 0.5 }
const L2 = { id: 'L2', name: 'Mặt dưới', total: 1000, done: 800, pct: 0.8 }
const DECK = { total: 2000, done: 1300, pct: 0.62 }

const rowsOf = (block: HTMLElement) =>
  within(block).getAllByTestId('layout-stat-row').map((r) => r.textContent)

describe('LayoutStats (R8-SAN-9, CR5-22)', () => {
  it('shows the selected layout as «Bản vẽ» and the deck as «Cả sàn», weighted', () => {
    render(<LayoutStats layouts={[L1]} deck={DECK} unit="m²" />)
    const [drawing, deck] = screen.getAllByTestId('layout-stat-block')
    expect(within(drawing).getByText('Bản vẽ')).toBeInTheDocument()
    expect(within(drawing).getByText('Mặt trên')).toBeInTheDocument()
    expect(rowsOf(drawing)).toEqual(['Tổng1.000,00 m²', 'Đã làm500,00 m²', 'Tiến độ50,00%'])
    expect(within(deck).getByText('Cả sàn')).toBeInTheDocument()
    expect(rowsOf(deck)).toEqual(['Tổng2.000,00 m²', 'Đã làm1.300,00 m²', 'Tiến độ (theo tỷ trọng)62,00%'])
  })

  it('gives every layout its own «Bản vẽ» block under «Tất cả», then «Cả sàn»', () => {
    render(<LayoutStats layouts={[L1, L2]} deck={DECK} unit="m²" />)
    const blocks = screen.getAllByTestId('layout-stat-block')
    expect(blocks).toHaveLength(3)
    expect(within(blocks[1]).getByText('Mặt dưới')).toBeInTheDocument()
    expect(rowsOf(blocks[1])).toEqual(['Tổng1.000,00 m²', 'Đã làm800,00 m²', 'Tiến độ80,00%'])
    expect(within(blocks[2]).getByText('Cả sàn')).toBeInTheDocument()
  })

  it('prints the work\'s own unit', () => {
    render(<LayoutStats layouts={[L1]} deck={DECK} unit="tấn" />)
    expect(screen.getAllByText('1.000,00 tấn')).toHaveLength(1)
  })

  it('stands the blocks side by side on the deck panel, one under another on the GS rail', () => {
    const { unmount } = render(<LayoutStats layouts={[L1]} deck={DECK} unit="m²" variant="admin" />)
    expect(screen.getByTestId('layout-stats')).toHaveStyle({ display: 'grid' })
    unmount()
    render(<LayoutStats layouts={[L1]} deck={DECK} unit="m²" />)
    expect(screen.getByTestId('layout-stats')).toHaveStyle({ display: 'flex', flexDirection: 'column' })
  })
})
