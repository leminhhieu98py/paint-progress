import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../../test/renderApp'
import { ImportErrorsButton } from './ImportErrorsButton'

const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => download(...a) }))

beforeEach(() => {
  download.mockReset()
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-05 09:00 in UTC+7.
  vi.setSystemTime(new Date('2026-12-05T02:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('ImportErrorsButton', () => {
  it('saves the refused rows as LoiImport_<yyyymmdd>.xlsx with a row and an error per line', async () => {
    renderApp(<ImportErrorsButton fileName="XDVTH.xlsx" errors={[{ row: 2094, message: 'Thiếu Số lượng cấp phát' }]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Tải danh sách lỗi' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'LoiImport_20261205.xlsx'))
    const { Workbook } = await import('exceljs')
    const wb = new Workbook()
    await wb.xlsx.load(await (download.mock.calls[0][0] as Blob).arrayBuffer())
    expect(wb.worksheets[0].getCell('A3').value).toBe(2094)
    expect(wb.worksheets[0].getCell('B3').value).toBe('Thiếu Số lượng cấp phát')
  })
})
