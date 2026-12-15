import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { SETTINGS } from '../../../domain/vattu/__fixtures__/context'
import { COPYRIGHT } from '../../../test/copy'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import { OpeningScreen } from './OpeningScreen'
import { batch, location, masters, material, movement, warehouse } from './stockFixtures'

const api = vi.hoisted(() => ({
  listMovements: vi.fn(),
  listBatches: vi.fn(),
  saveOpening: vi.fn(),
  cancelMovement: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({ ...api, vattuSignedUrls: async () => new Map() }))
const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null, reload: vi.fn() }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: vt.reload }),
}))
const buildXlsx = vi.hoisted(() => vi.fn())
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', async (original) => ({
  ...(await original<typeof import('../../../lib/vattu/export')>()),
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (_b: Blob, name: string) => download(name) }))

const MATERIALS = [
  material('SON01', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy' }),
  material('VT01', 'Cái', 'VTTH', { name: 'Bulong M12' }),
  material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' }),
]

const bodyRows = () => [...document.querySelectorAll('.ant-table-tbody tr.ant-table-row')] as HTMLElement[]
const dialog = () => screen.getByRole('dialog')

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  vt.masters = masters({
    materials: MATERIALS,
    warehouses: [warehouse('Kho A'), warehouse('Kho B')],
    locations: [location('Kho A', 'Kệ 1')],
  })
  vt.reload.mockReset().mockResolvedValue(undefined)
  for (const fn of Object.values(api)) fn.mockReset()
  api.listMovements.mockResolvedValue([
    movement('o1', 'opening', 'm:VT01', 12, { occurredOn: '2026-12-01', locationId: 'l:Kệ 1' }),
    movement('o2', 'opening', 'm:SON01', 4, { occurredOn: '2026-12-01', warehouseId: 'w:Kho B', batchId: 'b1' }),
    movement('o3', 'opening', 'm:VT01', 9, { occurredOn: '2026-12-01', cancelled: true }),
    movement('x1', 'adjust', 'm:VT01', 1, { occurredOn: '2026-12-01' }),
  ])
  api.listBatches.mockResolvedValue([batch('b1', 'm:SON01', 'L-01', '2027-01-01', '2026-01-01')])
  api.saveOpening.mockResolvedValue('o9')
  api.cancelMovement.mockResolvedValue(undefined)
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
  download.mockReset()
})
afterEach(() => restore())

describe('OpeningScreen (STK-3)', () => {
  it('lists the live opening rows of Ngày tồn đầu, by code', async () => {
    renderApp(<OpeningScreen />)
    await waitFor(() => expect(bodyRows()).toHaveLength(2))
    expect(api.listMovements).toHaveBeenCalledWith({ from: '2026-12-01', to: '2026-12-01' })
    expect(screen.getByText('01/12/2026')).toBeInTheDocument()
    const cells = bodyRows().map((r) => [...r.querySelectorAll('td')].slice(0, 7).map((c) => c.textContent))
    expect(cells).toEqual([
      ['SON01', 'Sơn lót epoxy', 'Kho B', 'L-01', '01/01/2026', '01/01/2027', '4 Lít'],
      ['VT01', 'Bulong M12', 'Kho A / Kệ 1', '-', '-', '-', '12 Cái'],
    ])
    expect(screen.getByRole('button', { name: /Nhập Tồn đầu/ })).toBeInTheDocument()
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
    expectOneHeight(document.body)
  })

  it('shows the spinner alone while the rows are read, never «Chưa có tồn đầu» under it', async () => {
    api.listMovements.mockReturnValue(new Promise(() => {}))
    renderApp(<OpeningScreen />)
    await waitFor(() => expect(document.querySelector('.ant-spin-spinning')).not.toBeNull())
    expect(screen.queryByText('Chưa có tồn đầu')).toBeNull()
  })

  it('adds a row of a stored batch with its own dates, never offering CCDC/MMTB (B9, B16)', async () => {
    renderApp(<OpeningScreen />)
    await userEvent.click(await screen.findByRole('button', { name: 'Thêm tồn đầu' }))
    expect(await optionTitles('Vật tư', dialog())).toEqual(['SON01 · Sơn lót epoxy', 'VT01 · Bulong M12'])
    await chooseOption('Vật tư', 'SON01 · Sơn lót epoxy', dialog())
    await chooseOption('Kho', 'Kho A', dialog())
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Batch No' }), 'L-01')
    expect(within(dialog()).getByRole('textbox', { name: 'HSD' })).toHaveValue('01/01/2027')
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng' }), '3')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveOpening).toHaveBeenCalledWith(null, {
      materialId: 'm:SON01', warehouseId: 'w:Kho A', locationId: null,
      batch: { batchNo: 'L-01', mfgDate: '2026-01-01', expiryDate: '2027-01-01' }, qty: 3,
    }))
    expect(await screen.findByText('Đã thêm tồn đầu SON01')).toBeInTheDocument()
    expect(vt.reload).toHaveBeenCalled()
  })

  it('needs Batch No and HSD for a new batch', async () => {
    renderApp(<OpeningScreen />)
    await userEvent.click(await screen.findByRole('button', { name: 'Thêm tồn đầu' }))
    await chooseOption('Vật tư', 'SON01 · Sơn lót epoxy', dialog())
    await chooseOption('Kho', 'Kho A', dialog())
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Batch No' }), 'L-09')
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng' }), '3')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText('Vật tư quản lý theo batch: cần Batch No và HSD')).toBeInTheDocument()
    expect(api.saveOpening).not.toHaveBeenCalled()
  })

  it('changes the quantity of a row and nothing else', async () => {
    renderApp(<OpeningScreen />)
    await waitFor(() => expect(bodyRows()).toHaveLength(2))
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Sửa số lượng' }))
    expect(within(dialog()).queryByRole('combobox', { name: 'Vật tư' })).toBeNull()
    expect(within(dialog()).getByRole('textbox', { name: 'Dòng tồn đầu' })).toHaveValue('VT01 · Bulong M12 · Kho A / Kệ 1')
    const qty = within(dialog()).getByRole('spinbutton', { name: 'Số lượng' })
    await userEvent.clear(qty)
    await userEvent.type(qty, '15')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveOpening).toHaveBeenCalledWith('o1', {
      materialId: 'm:VT01', warehouseId: 'w:Kho A', locationId: 'l:Kệ 1', batch: null, qty: 15,
    }))
    expect(await screen.findByText('Đã sửa tồn đầu VT01')).toBeInTheDocument()
  })

  it('cancels a row after a confirmation and shows a refusal as it is said (B18)', async () => {
    api.cancelMovement.mockRejectedValueOnce(new Error('Không đủ tồn để huỷ'))
    renderApp(<OpeningScreen />)
    await waitFor(() => expect(bodyRows()).toHaveLength(2))
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Huỷ dòng tồn đầu' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Huỷ dòng' }))
    expect(await within(dialog()).findByText('Không đủ tồn để huỷ')).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Huỷ dòng' }))
    await waitFor(() => expect(api.cancelMovement).toHaveBeenLastCalledWith('o1'))
    expect(await screen.findByText('Đã huỷ dòng tồn đầu VT01')).toBeInTheDocument()
  })

  it('takes no entry before Ngày tồn đầu is set', async () => {
    vt.masters = { ...(vt.masters as VtMasters), settings: { ...SETTINGS, openingDate: null } }
    renderApp(<OpeningScreen />)
    expect(await screen.findByText('Chưa đặt Ngày tồn đầu ở Cấu hình')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Thêm tồn đầu' })).toBeNull()
    expect(api.listMovements).not.toHaveBeenCalled()
  })

  it('exports the rows the filters show as TonDau_<date> (final review I-2)', async () => {
    renderApp(<OpeningScreen />)
    await waitFor(() => expect(bodyRows()).toHaveLength(2))
    await chooseOption('Kho', 'Kho B')
    await waitFor(() => expect(bodyRows()).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalledTimes(1))
    const arg = buildXlsx.mock.calls[0][0] as {
      rows: unknown[]
      columns: Array<{ header: string; value: (r: unknown) => unknown }>
    }
    expect(arg.columns.map((c) => c.header)).toEqual(['Mã VTTB', 'Tên TTTB', 'Kho / Vị trí', 'Lô', 'NSX', 'HSD', 'Số lượng', 'Đơn vị'])
    expect(arg.rows).toHaveLength(1)
    expect(arg.columns.map((c) => c.value(arg.rows[0]))).toEqual([
      'SON01', 'Sơn lót epoxy', 'Kho B', 'L-01', new Date('2026-01-01T00:00:00.000Z'), new Date('2027-01-01T00:00:00.000Z'), 4, 'Lít',
    ])
    expect(download).toHaveBeenCalledWith(expect.stringMatching(/^TonDau_\d{8}\.xlsx$/))
  })

  it.each(['storekeeper', 'gs', 'viewer'] as const)('gives a %s no write control', async (r) => {
    role.value = r
    renderApp(<OpeningScreen />)
    await waitFor(() => expect(bodyRows()).toHaveLength(2))
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Thêm tồn đầu' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Nhập Tồn đầu/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sửa số lượng' })).toBeNull()
  })
})
