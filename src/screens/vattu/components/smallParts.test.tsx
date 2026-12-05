import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { AlertTag } from './AlertTag'
import { ExportButton } from './ExportButton'
import { VtQtyInput } from './VtQtyInput'

const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => download(...a) }))

let restore: () => void = () => {}
beforeEach(() => {
  download.mockReset()
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-05 09:00 in UTC+7.
  vi.setSystemTime(new Date('2026-12-05T02:00:00Z'))
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('AlertTag', () => {
  it.each([
    ['late_delivery', 'Quá hạn giao hàng', '#B42318'],
    ['over_budget', 'Vượt dự trù', '#9A5B12'],
    ['below_threshold', 'Tồn kho dưới ngưỡng', '#735B00'],
  ] as const)('shows %s by its title in the tone of its severity (CR-13)', (kind, title, color) => {
    renderApp(<AlertTag kind={kind} />)
    expect(screen.getByText(title)).toHaveStyle({ color })
  })

  it('adds how late, when given', () => {
    renderApp(<AlertTag kind="late_delivery" days={3} />)
    expect(screen.getByText('Quá hạn giao hàng · trễ 3 ngày')).toBeInTheDocument()
  })
})

describe('ExportButton', () => {
  it('is a text button Xuất Excel on a desktop, saving <Section>_<yyyymmdd>.xlsx', async () => {
    restore = setViewport(1280)
    const blob = new Blob(['x'])
    const build = vi.fn().mockResolvedValue(blob)
    renderApp(<ExportButton section="TonKho" build={build} />)
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'TonKho_20261205.xlsx'))
  })

  it('is an item of a ⋯ menu on a phone', async () => {
    restore = setViewport(390)
    const build = vi.fn().mockResolvedValue(new Blob(['x']))
    renderApp(<ExportButton section="CapPhat" build={build} />)
    expect(screen.queryByRole('button', { name: 'Xuất Excel' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }))
    await userEvent.click(within(await screen.findByRole('menu')).getByText('Xuất Excel'))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'CapPhat_20261205.xlsx'))
  })

  it('reports a failed build and saves nothing', async () => {
    restore = setViewport(1280)
    renderApp(<ExportButton section="TonKho" build={() => Promise.reject(new Error('Không đọc được dữ liệu'))} />)
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    expect(await screen.findByText('Không xuất được Excel: Không đọc được dữ liệu')).toBeInTheDocument()
    expect(download).not.toHaveBeenCalled()
  })

  it('can be disabled', () => {
    restore = setViewport(1280)
    renderApp(<ExportButton section="TonKho" build={vi.fn()} disabled />)
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeDisabled()
  })
})

describe('VtQtyInput', () => {
  it('reads a decimal comma and keeps two decimals', async () => {
    const onChange = vi.fn()
    renderApp(<VtQtyInput value={null} onChange={onChange} ariaLabel="Số lượng" />)
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '2,5')
    expect(onChange).toHaveBeenLastCalledWith(2.5)
  })

  it('reads whole numbers only when integer, a dot as thousands', async () => {
    const onChange = vi.fn()
    renderApp(<VtQtyInput value={null} onChange={onChange} integer ariaLabel="Số lượng" />)
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '1.230')
    expect(onChange).toHaveBeenLastCalledWith(1230)
  })

  it('refuses a negative number and caps at max', () => {
    renderApp(<VtQtyInput value={3} onChange={() => {}} max={5} ariaLabel="Số lượng" />)
    const input = screen.getByRole('spinbutton', { name: 'Số lượng' })
    expect(input).toHaveAttribute('aria-valuemin', '0')
    expect(input).toHaveAttribute('aria-valuemax', '5')
  })
})
