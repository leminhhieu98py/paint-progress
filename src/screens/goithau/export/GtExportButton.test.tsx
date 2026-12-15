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

const EXTRA = { from: '2026-12-01', to: '2026-12-14', marker: 'extra' }

function renderButton(data: GtPackageData = DAILY_RP) {
  const value = { data, urls: {}, ...derivePackage(data), reload: vi.fn() }
  return renderApp(<GtPackageContext.Provider value={value}><GtExportButton /></GtPackageContext.Provider>)
}

const dialog = () => screen.findByRole('dialog')
const exportFromDialog = async () => {
  await userEvent.click(within(await dialog()).getByRole('button', { name: 'Xuất Excel' }))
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
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

describe('GtExportButton (GT-XLS-1/2, contract-p23 §5.10)', () => {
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

  it('on a desktop, a text button that asks for the range, then saves GoiThau_<code>_<from>_<to>.xlsx', async () => {
    restore = setViewport(1280)
    const blob = new Blob(['wb'])
    build.mockResolvedValue(blob)
    renderButton()
    const button = screen.getByRole('button', { name: 'Xuất Excel' })
    expect(button.querySelector('.anticon-file-excel')).not.toBeNull()
    await userEvent.click(button)
    expect(within(await dialog()).getByPlaceholderText('Từ ngày')).toHaveValue('01/12/2026')
    expect(build).not.toHaveBeenCalled()
    await exportFromDialog()
    await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'GoiThau_BB1_CPPTS_20261201_20261214.xlsx'))
    expect(loadExtra).toHaveBeenCalledWith('pk-rp', '2026-12-01', '2026-12-14', false)
    expect(build).toHaveBeenCalledWith(DAILY_RP, '2026-12-14', EXTRA)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('reads the computed / override split for the admin only (AC-9)', async () => {
    restore = setViewport(1280)
    role.current = 'admin'
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await exportFromDialog()
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    expect(loadExtra).toHaveBeenCalledWith('pk-rp', '2026-12-01', '2026-12-14', true)
  })

  it('on a phone, an item of the ⋯ menu that asks for the range', async () => {
    restore = setViewport(390)
    renderButton()
    expect(screen.queryByRole('button', { name: 'Xuất Excel' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }))
    await userEvent.click(within(await screen.findByRole('menu')).getByText('Xuất Excel'))
    await exportFromDialog()
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'GoiThau_BB1_CPPTS_20261201_20261214.xlsx'))
  })

  it('builds once for a double click', async () => {
    restore = setViewport(1280)
    let finish: (b: Blob) => void = () => {}
    build.mockReturnValue(new Promise<Blob>((resolve) => { finish = resolve }))
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    const ok = within(await dialog()).getByRole('button', { name: 'Xuất Excel' })
    await userEvent.dblClick(ok)
    finish(new Blob(['x']))
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    expect(build).toHaveBeenCalledTimes(1)
    expect(loadExtra).toHaveBeenCalledTimes(1)
  })

  it('says why when the workbook cannot be built, saves nothing and keeps the dialog', async () => {
    restore = setViewport(1280)
    build.mockRejectedValue(new Error('Hết bộ nhớ'))
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await exportFromDialog()
    expect(await screen.findByText('Không xuất được Excel: Hết bộ nhớ')).toBeInTheDocument()
    expect(download).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('says why when the report data cannot be read', async () => {
    restore = setViewport(1280)
    loadExtra.mockRejectedValue(new Error('Bạn không có quyền thực hiện thao tác này'))
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await exportFromDialog()
    expect(await screen.findByText('Không xuất được Excel: Bạn không có quyền thực hiện thao tác này')).toBeInTheDocument()
    expect(build).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it('Huỷ closes the dialog without exporting', async () => {
    restore = setViewport(1280)
    renderButton()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await userEvent.click(within(await dialog()).getByRole('button', { name: 'Huỷ' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(loadExtra).not.toHaveBeenCalled()
  })
})
