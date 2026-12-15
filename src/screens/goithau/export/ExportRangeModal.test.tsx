import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RP_PACKAGE } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackage } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { ExportRangeModal } from './ExportRangeModal'

const onClose = vi.fn()
const onExport = vi.fn()

function renderModal(pkg: GtPackage = RP_PACKAGE) {
  return renderApp(<ExportRangeModal open pkg={pkg} onClose={onClose} onExport={onExport} />)
}

const dialog = () => screen.getByRole('dialog')
const pickerCell = (day: string) => waitFor(() => {
  const td = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
  if (!td) throw new Error(day)
  return td
})

let restoreViewport: () => void = () => {}
beforeEach(() => {
  // A desktop unless a test says otherwise: jsdom answers no media query, which reads as a phone.
  restoreViewport = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-14 10:00 in UTC+7.
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  onClose.mockReset()
  onExport.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  restoreViewport()
})

describe('ExportRangeModal (GT-XLS-2, contract-p23 §5.10)', () => {
  it('asks for the range, from the package start to today by default', () => {
    renderModal()
    expect(within(dialog()).getByText('Xuất Excel', { selector: '.ant-modal-title' })).toBeInTheDocument()
    expect(within(dialog()).getByPlaceholderText('Từ ngày')).toHaveValue('01/12/2026')
    expect(within(dialog()).getByPlaceholderText('Đến ngày')).toHaveValue('14/12/2026')
    expect(within(dialog()).getByRole('button', { name: 'Huỷ' })).toBeEnabled()
    expect(within(dialog()).getByRole('button', { name: 'Xuất Excel' })).toBeEnabled()
    expect(document.querySelector('[aria-label="Khoảng ngày"]')).not.toBeNull()
  })

  it('exports the default range', async () => {
    renderModal()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Xuất Excel' }))
    expect(onExport).toHaveBeenCalledWith('2026-12-01', '2026-12-14')
  })

  it('offers no day before the package start nor after today', async () => {
    renderModal()
    await userEvent.click(within(dialog()).getByPlaceholderText('Từ ngày'))
    expect(await pickerCell('2026-11-30')).toHaveClass('ant-picker-cell-disabled')
    expect(await pickerCell('2026-12-01')).not.toHaveClass('ant-picker-cell-disabled')
    expect(await pickerCell('2026-12-14')).not.toHaveClass('ant-picker-cell-disabled')
    expect(await pickerCell('2026-12-15')).toHaveClass('ant-picker-cell-disabled')
  })

  it('exports the range picked', async () => {
    renderModal()
    await userEvent.click(within(dialog()).getByPlaceholderText('Từ ngày'))
    await userEvent.click(await pickerCell('2026-12-05'))
    await userEvent.click(await pickerCell('2026-12-10'))
    await waitFor(() => expect(within(dialog()).getByPlaceholderText('Đến ngày')).toHaveValue('10/12/2026'))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Xuất Excel' }))
    expect(onExport).toHaveBeenCalledWith('2026-12-05', '2026-12-10')
  })

  it('a package not started yet defaults to today alone, today still offered', async () => {
    renderModal({ ...RP_PACKAGE, startDate: '2026-12-20' })
    expect(within(dialog()).getByPlaceholderText('Từ ngày')).toHaveValue('14/12/2026')
    expect(within(dialog()).getByPlaceholderText('Đến ngày')).toHaveValue('14/12/2026')
    await userEvent.click(within(dialog()).getByPlaceholderText('Từ ngày'))
    expect(await pickerCell('2026-12-14')).not.toHaveClass('ant-picker-cell-disabled')
    expect(await pickerCell('2026-12-13')).toHaveClass('ant-picker-cell-disabled')
    expect(await pickerCell('2026-12-15')).toHaveClass('ant-picker-cell-disabled')
  })

  it('at 390 px asks for the range in two date fields, each a one-month calendar that fits the phone', async () => {
    const restore = setViewport(390)
    try {
      renderModal()
      expect(dialog().querySelector('.ant-picker-range')).toBeNull()
      const from = within(dialog()).getByRole('textbox', { name: 'Khoảng ngày – từ ngày' })
      const to = within(dialog()).getByRole('textbox', { name: 'Khoảng ngày – đến ngày' })
      expect([from, to].map((i) => (i as HTMLInputElement).value)).toEqual(['01/12/2026', '14/12/2026'])
      /** A day of the calendar now open: the dropdown still shown, the last one in the DOM. */
      const shownCell = (day: string) => waitFor(() => {
        const open = [...document.querySelectorAll<HTMLElement>('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')].at(-1)
        const td = open?.querySelector<HTMLElement>(`td[title="${day}"]`)
        if (!td) throw new Error(day)
        return td
      })
      await userEvent.click(from)
      expect(await shownCell('2026-11-30')).toHaveClass('ant-picker-cell-disabled')
      await userEvent.click(await shownCell('2026-12-05'))
      await waitFor(() => expect(from).toHaveValue('05/12/2026'))
      await userEvent.click(to)
      expect(await shownCell('2026-12-04')).toHaveClass('ant-picker-cell-disabled')
      await userEvent.click(await shownCell('2026-12-10'))
      await waitFor(() => expect(to).toHaveValue('10/12/2026'))
      await userEvent.click(within(dialog()).getByRole('button', { name: 'Xuất Excel' }))
      expect(onExport).toHaveBeenCalledWith('2026-12-05', '2026-12-10')
    } finally {
      restore()
    }
  })

  it('Huỷ closes without exporting', async () => {
    renderModal()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Huỷ' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onExport).not.toHaveBeenCalled()
  })

  it('shows the export running and cannot be closed meanwhile', async () => {
    let finish: () => void = () => {}
    onExport.mockReturnValue(new Promise<void>((resolve) => { finish = resolve }))
    renderModal()
    const ok = within(dialog()).getByRole('button', { name: 'Xuất Excel' })
    await userEvent.click(ok)
    await waitFor(() => expect(ok).toHaveClass('ant-btn-loading'))
    expect(within(dialog()).getByRole('button', { name: 'Huỷ' })).toBeDisabled()
    finish()
    await waitFor(() => expect(ok).not.toHaveClass('ant-btn-loading'))
  })
})
