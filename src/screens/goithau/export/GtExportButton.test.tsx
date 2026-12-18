import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { GtExportButton } from './GtExportButton'

const role = vi.hoisted(() => ({ current: 'viewer' }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'u', fullName: 'U', role: role.current, active: true } }),
}))
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => download(...a) }))
const build = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithau/export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/goithau/export')>()),
  buildGtWorkbook: (...a: unknown[]) => build(...a),
}))
const loadExtra = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/report', () => ({ loadReportExtra: (...a: unknown[]) => loadExtra(...a) }))
const sign = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/storage', () => ({ gtSignedUrls: (...a: unknown[]) => sign(...a) }))

/** The loader's lists the range reads: the earliest work date is a receipt of 28/11, before the start (01/12). */
const EXTRA = {
  from: '1900-01-01', to: '2026-12-14', marker: 'extra',
  days: [{ workDate: '2026-12-08' }], receipts: [{ workDate: '2026-11-28' }], issues: [{ workDate: '2026-12-09' }],
}
/** What the page signed when it loaded (possibly an hour ago). */
const URLS = { 'dr-1': 'https://storage.test/dr-1.png?token=old' }
const FRESH = 'https://storage.test/dr-1.png?token=fresh'

function renderButton(data: GtPackageData = DAILY_RP) {
  const value = { data, urls: URLS, ...derivePackage(data), reload: vi.fn() }
  return renderApp(<GtPackageContext.Provider value={value}><GtExportButton /></GtPackageContext.Provider>)
}

let restore: () => void = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-12-14 10:00 in UTC+7.
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.current = 'viewer'
  download.mockReset()
  build.mockReset().mockResolvedValue(new Blob(['x']))
  loadExtra.mockReset().mockResolvedValue(EXTRA)
  sign.mockReset().mockImplementation(async (paths: string[]) => new Map(paths.map((p) => [p, FRESH])))
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('GtExportButton (GT-XLS-1/2, R8-XLS-1)', () => {
  it.each(['admin', 'viewer', 'storekeeper', 'gs', 'contractor'])('is offered to %s', (r) => {
    restore = setViewport(1280)
    role.current = r
    renderButton()
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeEnabled()
  })

  it('is offered to a contractor on a done package too', () => {
    restore = setViewport(1280)
    role.current = 'contractor'
    renderButton({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, status: 'done' } })
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
  })

  it('on a desktop, downloads at once from the earliest data to today, no dialog (R8-XLS-1)', async () => {
    restore = setViewport(1280)
    const blob = new Blob(['wb'])
    build.mockResolvedValue(blob)
    renderButton()
    const button = screen.getByRole('button', { name: 'Xuất Excel' })
    expect(button.querySelector('.anticon-file-excel')).not.toBeNull()
    await userEvent.click(button)
    await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'GoiThau_BB1_CPPTS_20261128_20261214.xlsx'))
    expect(screen.queryByRole('dialog')).toBeNull()
    // Every row up to today is read; the range is then taken from what came back (gtExportRange).
    expect(loadExtra).toHaveBeenCalledWith('pk-rp', '1900-01-01', '2026-12-14', false)
    // The drawings are signed again for five minutes: the page's URLs may have expired.
    expect(sign).toHaveBeenCalledWith([DAILY_RP.drawings[0].imagePath], 300)
    expect(build).toHaveBeenCalledWith(
      DAILY_RP, '2026-12-14', { ...EXTRA, from: '2026-11-28', to: '2026-12-14' }, { 'dr-1': FRESH },
    )
  })

  it('falls back to the page\'s URLs when the drawings cannot be signed again', async () => {
    restore = setViewport(1280)
    sign.mockRejectedValue(new Error('offline'))
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    expect(build.mock.calls[0][3]).toEqual(URLS)
  })

  it('starts at the package start when no data is older (R8-XLS-1)', async () => {
    restore = setViewport(1280)
    loadExtra.mockResolvedValue({ ...EXTRA, receipts: [] })
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'GoiThau_BB1_CPPTS_20261201_20261214.xlsx'))
  })

  it('reads the computed / override split for the admin only (AC-9)', async () => {
    restore = setViewport(1280)
    role.current = 'admin'
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    expect(loadExtra).toHaveBeenCalledWith('pk-rp', '1900-01-01', '2026-12-14', true)
  })

  it('on a phone, an item of the ⋯ menu that downloads at once', async () => {
    restore = setViewport(390)
    renderButton()
    expect(screen.queryByRole('button', { name: 'Xuất Excel' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }))
    await userEvent.click(within(await screen.findByRole('menu')).getByText('Xuất Excel'))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'GoiThau_BB1_CPPTS_20261128_20261214.xlsx'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows it is working and builds once for a double click', async () => {
    restore = setViewport(1280)
    let finish: (b: Blob) => void = () => {}
    build.mockReturnValue(new Promise<Blob>((resolve) => { finish = resolve }))
    renderButton()
    const button = screen.getByRole('button', { name: 'Xuất Excel' })
    await userEvent.dblClick(button)
    await waitFor(() => expect(build).toHaveBeenCalledTimes(1))
    expect(button).toHaveClass('ant-btn-loading')
    finish(new Blob(['x']))
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    expect(build).toHaveBeenCalledTimes(1)
    expect(loadExtra).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(button).not.toHaveClass('ant-btn-loading'))
  })

  it('says why when the workbook cannot be built and saves nothing', async () => {
    restore = setViewport(1280)
    build.mockRejectedValue(new Error('Hết bộ nhớ'))
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    expect(await screen.findByText('Không xuất được Excel: Hết bộ nhớ')).toBeInTheDocument()
    expect(download).not.toHaveBeenCalled()
  })

  it('says why when the report data cannot be read', async () => {
    restore = setViewport(1280)
    loadExtra.mockRejectedValue(new Error('Bạn không có quyền thực hiện thao tác này'))
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    expect(await screen.findByText('Không xuất được Excel: Bạn không có quyền thực hiện thao tác này')).toBeInTheDocument()
    expect(build).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })
})
