import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { VtLongText } from './VtLongText'

const LONG = 'Phụ kiện súng rửa nước áp lực HD 10/25 S, hiệu Karcher/ Đức, bao gồm: 01 Bằng súng 4775-463 + 01 Thân súng 4.760-660.0'

describe('VtLongText', () => {
  it('shows the text in a box no wider than the cap (320px), clamped to two lines, the whole text in its tooltip', () => {
    render(<VtLongText text={LONG} />)
    const box = screen.getByText(LONG)
    expect(box).toHaveAttribute('title', LONG)
    expect(box).toHaveStyle({ maxWidth: '320px', whiteSpace: 'normal', overflow: 'hidden' })
    expect(box.style.webkitLineClamp).toBe('2')
  })

  it('takes a narrower cap', () => {
    render(<VtLongText text="Đang cấp · MC004541 - Phạm Ngọc Trường" maxWidth={240} />)
    expect(screen.getByText('Đang cấp · MC004541 - Phạm Ngọc Trường')).toHaveStyle({ maxWidth: '240px' })
  })

  it('sits in the middle of a centred cell when asked', () => {
    render(<VtLongText text="Trong kho · Kho GG" maxWidth={240} center />)
    expect(screen.getByText('Trong kho · Kho GG').style.marginInline).toBe('auto')
  })

  it('shows "-" for a missing text', () => {
    const { container } = render(<VtLongText text={null} />)
    expect(container.textContent).toBe('-')
  })
})
