import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { palette } from '../theme'
import { StatusPill } from './StatusPill'

describe('StatusPill', () => {
  it('renders its label', () => {
    render(<StatusPill tone="ok">Đã có</StatusPill>)
    expect(screen.getByText('Đã có')).toBeInTheDocument()
  })

  it.each([
    ['ok' as const, palette.successBg],
    ['warn' as const, palette.warningBg],
    ['off' as const, palette.bgHover],
    ['accent' as const, palette.accentTint],
    ['slate' as const, palette.track],
    ['danger' as const, palette.errorBg],
  ])('gives the %s tone its own background', (tone, background) => {
    render(<StatusPill tone={tone}>x</StatusPill>)
    expect(screen.getByText('x')).toHaveStyle({ background })
  })

  // CR-13: the Vật tư yellow severity (ALR-11) has a tone of its own, AA on its text.
  it('gives the gold tone a pale yellow with dark gold text at 4.5:1 or more', () => {
    render(<StatusPill tone="gold">Tồn kho dưới ngưỡng</StatusPill>)
    expect(screen.getByText('Tồn kho dưới ngưỡng')).toHaveStyle({ background: '#FDF3C7', color: '#735B00' })
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (luminance('#FDF3C7') + 0.05) / (luminance('#735B00') + 0.05)
    expect(ratio).toBeGreaterThanOrEqual(4.5)
  })

  it('is micro text, 11/600 (TYP-01)', () => {
    render(<StatusPill tone="ok">x</StatusPill>)
    expect(screen.getByText('x')).toHaveStyle({ fontSize: '11px', fontWeight: '600' })
  })
})
