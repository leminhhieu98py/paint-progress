import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { COPYRIGHT } from '../../../test/copy'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import { TransferScreen } from './TransferScreen'
import { asset, batch, location, masters, material, movement, stockRow, warehouse } from './stockFixtures'

const api = vi.hoisted(() => ({
  listStock: vi.fn(),
  listBatches: vi.fn(),
  listAssets: vi.fn(),
  listMovements: vi.fn(),
  transferStock: vi.fn(),
  transferAsset: vi.fn(),
  cancelMovement: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({
  ...api,
  vattuSignedUrls: async (paths: string[]) => new Map(paths.map((p) => [p, `https://s.test/${p}`])),
}))
const role = vi.hoisted(() => ({ value: 'storekeeper' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tk', fullName: 'Thủ Kho', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: async () => {} }),
}))

const MATERIALS = [
  material('SON01', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy', imagePath: 'materials/m-son.jpg' }),
  material('VT01', 'Cái', 'VTTH', { name: 'Bulong M12' }),
  material('VT02', 'Cái', 'VTTH', { name: 'Đai ốc' }),
  material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' }),
]

const submit = () => userEvent.click(screen.getByRole('button', { name: 'Ghi nhận chuyển' }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  role.value = 'storekeeper'
  vt.masters = masters({
    materials: MATERIALS,
    warehouses: [warehouse('Kho A'), warehouse('Kho B', { sort: 2 })],
    locations: [location('Kho A', 'Kệ 1'), location('Kho B', 'Kệ 9')],
  })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listStock.mockResolvedValue([
    stockRow('m:SON01', 'w:Kho A', 6, { locationId: 'l:Kệ 1', batchId: 'b1' }),
    stockRow('m:VT01', 'w:Kho A', 30),
  ])
  api.listBatches.mockResolvedValue([batch('b1', 'm:SON01', 'L-01', '2027-01-01')])
  api.listAssets.mockResolvedValue([
    asset('KH-001', 'm:KHOAN', 'in_stock', { locationId: 'l:Kệ 1' }),
    asset('KH-002', 'm:KHOAN', 'issued'),
    asset('X-1', null, 'repair', { name: 'Tời cũ' }),
  ])
  api.listMovements.mockResolvedValue([
    movement('t1', 'transfer_out', 'm:VT01', -5, { pairId: 'pr1', createdAt: '2026-12-04T02:00:00Z' }),
    movement('t2', 'transfer_in', 'm:VT01', 5, { pairId: 'pr1', warehouseId: 'w:Kho B', locationId: 'l:Kệ 9', createdAt: '2026-12-04T02:00:00Z' }),
  ])
  api.transferStock.mockResolvedValue('pr2')
  api.transferAsset.mockResolvedValue(undefined)
  api.cancelMovement.mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())

describe.each([['phone', 390], ['desktop', 1280]] as const)('TransferScreen on a %s (STK-5)', (_label, width) => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(width)
  })
  afterEach(() => restore())

  it('moves part of a stock row to another place', async () => {
    renderApp(<TransferScreen />)
    await chooseOption('Vật tư', 'SON01 · Sơn lót epoxy')
    expect(screen.getByRole('img', { name: 'Sơn lót epoxy' })).toBeInTheDocument()
    // The only row of the material is picked for the user.
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Lấy từ' }).closest('.ant-select')).toHaveTextContent('Kho A / Kệ 1 · Lô L-01'))
    await chooseOption('Đến kho', 'Kho B')
    await chooseOption('Đến kho · Vị trí', 'Kệ 9')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '4')
    await submit()
    await waitFor(() => expect(api.transferStock).toHaveBeenCalledWith({
      materialId: 'm:SON01', fromWarehouseId: 'w:Kho A', fromLocationId: 'l:Kệ 1', batchId: 'b1',
      toWarehouseId: 'w:Kho B', toLocationId: 'l:Kệ 9', qty: 4, occurredOn: '2026-12-05',
    }))
    expect(await screen.findByText('Đã chuyển 4 Lít SON01 đến Kho B / Kệ 9')).toBeInTheDocument()
    expect(api.listStock).toHaveBeenCalledTimes(2)
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('moves an asset in stock or waiting for repair', async () => {
    renderApp(<TransferScreen />)
    // antd hides the radio itself: the user taps its label.
    await userEvent.click((await screen.findByRole('radio', { name: 'Tài sản' })).closest('label') as HTMLElement)
    expect(await optionTitles('Tài sản')).toEqual(['KH-001 · Tài sản KH-001 · Kho A / Kệ 1', 'X-1 · Tời cũ · Kho A · Chờ sửa'])
    await chooseOption('Tài sản', 'KH-001 · Tài sản KH-001 · Kho A / Kệ 1')
    await chooseOption('Đến kho', 'Kho B')
    const action = screen.getByRole('button', { name: 'Ghi nhận chuyển' }).parentElement as HTMLElement
    expect(action.style.position).toBe(width < 768 ? 'sticky' : '')
    expectOneHeight(document.body)
    await submit()
    await waitFor(() => expect(api.transferAsset).toHaveBeenCalledWith({
      assetId: 'KH-001', warehouseId: 'w:Kho B', locationId: null, on: '2026-12-05',
    }))
    expect(await screen.findByText('Đã chuyển KH-001 đến Kho B')).toBeInTheDocument()
  })
})

describe('TransferScreen', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(390)
  })
  afterEach(() => restore())

  it('picks the row whose batch expires first (FEFO)', async () => {
    api.listStock.mockResolvedValue([
      stockRow('m:SON01', 'w:Kho B', 3, { batchId: 'b2', firstInOn: '2026-11-01' }),
      stockRow('m:SON01', 'w:Kho A', 6, { locationId: 'l:Kệ 1', batchId: 'b1', firstInOn: '2026-12-01' }),
    ])
    api.listBatches.mockResolvedValue([batch('b1', 'm:SON01', 'L-01', '2027-01-01'), batch('b2', 'm:SON01', 'L-02', '2027-08-01')])
    renderApp(<TransferScreen />)
    await chooseOption('Vật tư', 'SON01 · Sơn lót epoxy')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Lấy từ' }).closest('.ant-select')).toHaveTextContent('Kho A / Kệ 1 · Lô L-01'))
  })

  it('offers only materials counted in quantity that hold stock', async () => {
    renderApp(<TransferScreen />)
    expect(await optionTitles('Vật tư')).toEqual(['SON01 · Sơn lót epoxy', 'VT01 · Bulong M12'])
  })

  it('refuses the same place and more than the row holds, in the server\'s words', async () => {
    renderApp(<TransferScreen />)
    await chooseOption('Vật tư', 'VT01 · Bulong M12')
    await chooseOption('Đến kho', 'Kho A')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '5')
    await submit()
    expect(await screen.findByText('Vị trí đích trùng vị trí nguồn')).toBeInTheDocument()
    await chooseOption('Đến kho', 'Kho B')
    const qty = screen.getByRole('spinbutton', { name: 'Số lượng' })
    await userEvent.clear(qty)
    await userEvent.type(qty, '31')
    await submit()
    expect(await screen.findByText('Không đủ tồn: còn 30')).toBeInTheDocument()
    expect(api.transferStock).not.toHaveBeenCalled()
  })

  it('lists recent transfers; the admin cancels one, both halves', async () => {
    role.value = 'admin'
    renderApp(<TransferScreen />)
    const recent = await screen.findByRole('list', { name: 'Chuyển gần đây' })
    const item = within(recent).getByRole('listitem')
    expect(within(item).getByText('Kho A → Kho B / Kệ 9 · Thủ Kho')).toBeInTheDocument()
    await userEvent.click(within(item).getByRole('button', { name: 'Huỷ chuyển' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ chuyển' }))
    await waitFor(() => expect(api.cancelMovement).toHaveBeenCalledWith('t1'))
    expect(await screen.findByText('Đã huỷ chuyển VT01')).toBeInTheDocument()
  })

  it('gives the Thủ kho no cancel', async () => {
    renderApp(<TransferScreen />)
    await screen.findByRole('list', { name: 'Chuyển gần đây' })
    expect(screen.queryByRole('button', { name: 'Huỷ chuyển' })).toBeNull()
  })

  it.each(['gs', 'viewer'] as const)('gives a %s no form (AC-2)', async (r) => {
    role.value = r
    renderApp(<TransferScreen />)
    await screen.findByRole('list', { name: 'Chuyển gần đây' })
    expect(screen.queryByRole('combobox', { name: 'Vật tư' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ghi nhận chuyển' })).toBeNull()
  })
})
