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

function renderButton(data: GtPackageData = DAILY_RP) {
  const value = { data, urls: {}, ...derivePackage(data), reload: vi.fn() }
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
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('GtExportButton (GT-XLS-1, contract §6.9)', () => {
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

  it('on a desktop, a text button with the Excel icon that saves GoiThau_<code>_<yyyymmdd>.xlsx', async () => {
    restore = setViewport(1280)
    const blob = new Blob(['wb'])
    build.mockResolvedValue(blob)
    renderButton()
    const button = screen.getByRole('button', { name: 'Xuất Excel' })
    expect(button.querySelector('.anticon-file-excel')).not.toBeNull()
    await userEvent.click(button)
    await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'GoiThau_BB1_CPPTS_20261214.xlsx'))
    expect(build).toHaveBeenCalledWith(DAILY_RP, '2026-12-14')
  })

  it('on a phone, an item of the ⋯ menu', async () => {
    restore = setViewport(390)
    renderButton()
    expect(screen.queryByRole('button', { name: 'Xuất Excel' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }))
    await userEvent.click(within(await screen.findByRole('menu')).getByText('Xuất Excel'))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'GoiThau_BB1_CPPTS_20261214.xlsx'))
  })

  it('builds once for a double click', async () => {
    restore = setViewport(1280)
    let finish: (b: Blob) => void = () => {}
    build.mockReturnValue(new Promise<Blob>((resolve) => { finish = resolve }))
    renderButton()
    const button = screen.getByRole('button', { name: 'Xuất Excel' })
    await userEvent.click(button)
    await userEvent.click(button)
    finish(new Blob(['x']))
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    expect(build).toHaveBeenCalledTimes(1)
  })

  it('says why when the workbook cannot be built, and saves nothing', async () => {
    restore = setViewport(1280)
    build.mockRejectedValue(new Error('Hết bộ nhớ'))
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    expect(await screen.findByText('Không xuất được Excel: Hết bộ nhớ')).toBeInTheDocument()
    expect(download).not.toHaveBeenCalled()
  })
})
