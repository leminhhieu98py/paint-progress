import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { COPYRIGHT } from '../../../test/copy'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { asset, batch, location, masters, material, movement, warehouse } from '../stock/stockFixtures'
import type { VtMasters } from '../vtMasters'
import { OtherInScreen } from './OtherInScreen'

const api = vi.hoisted(() => ({
  listPendingPutAway: vi.fn(),
  listRequests: vi.fn(),
  listBatches: vi.fn(),
  listAssets: vi.fn(),
  listMovements: vi.fn(),
  otherIn: vi.fn(),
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
  material('VT09', 'Cái', 'VTTH', { name: 'Đinh cũ', active: false }),
  material('MAYHAN', 'Cái', 'MMTB', { name: 'Máy hàn' }),
]

const submit = () => userEvent.click(screen.getByRole('button', { name: 'Ghi nhận nhập khác' }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  role.value = 'storekeeper'
  vt.masters = masters({
    materials: MATERIALS,
    warehouses: [warehouse('Kho A'), warehouse('Kho B')],
    locations: [location('Kho A', 'Kệ 1')],
  })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listPendingPutAway.mockResolvedValue([])
  api.listRequests.mockResolvedValue([])
  api.listBatches.mockResolvedValue([batch('b1', 'm:SON01', 'L-01', '2027-01-01')])
  api.listAssets.mockResolvedValue([asset('MH-01', 'm:MAYHAN', 'in_stock')])
  api.listMovements.mockResolvedValue([
    movement('mv1', 'other_in', 'm:VT01', 2, { reason: 'Hàng tặng', createdAt: '2026-12-04T03:00:00Z' }),
    movement('mv2', 'putaway', 'm:VT01', 3, { createdAt: '2026-12-04T04:00:00Z' }),
  ])
  api.otherIn.mockResolvedValue({ movementIds: ['x'], assetIds: [] })
})
afterEach(() => vi.useRealTimers())

describe.each([['phone', 390], ['desktop', 1280]] as const)('OtherInScreen on a %s (STK-2)', (_label, width) => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(width)
  })
  afterEach(() => restore())

  it('records a quantity with its reason and shows the material image (C2)', async () => {
    renderApp(<OtherInScreen />)
    await chooseOption('Vật tư', 'VT01 · Bulong M12')
    await chooseOption('Kho', 'Kho A')
    await chooseOption('Vị trí', 'Kệ 1')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '2,5')
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Trả lại từ công trình')
    await submit()
    await waitFor(() => expect(api.otherIn).toHaveBeenCalledWith({
      materialId: 'm:VT01',
      warehouseId: 'w:Kho A',
      locationId: 'l:Kệ 1',
      occurredOn: '2026-12-05',
      reason: 'Trả lại từ công trình',
      parts: [{ qty: 2.5, batch: null }],
      assets: [],
    }))
    expect(await screen.findByText('Đã nhập khác 2,5 Cái VT01')).toBeInTheDocument()
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('puts the primary action in reach and every control at one height', async () => {
    renderApp(<OtherInScreen />)
    await chooseOption('Vật tư', 'SON01 · Sơn lót epoxy')
    expect(screen.getByRole('img', { name: 'Sơn lót epoxy' })).toHaveAttribute('src', expect.stringContaining('materials/m-son.jpg'))
    const action = screen.getByRole('button', { name: 'Ghi nhận nhập khác' }).parentElement as HTMLElement
    expect(action.style.position).toBe(width < 768 ? 'sticky' : '')
    expectOneHeight(document.body)
  })
})

describe('OtherInScreen', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(390)
  })
  afterEach(() => restore())

  it('needs a reason', async () => {
    renderApp(<OtherInScreen />)
    await chooseOption('Vật tư', 'VT01 · Bulong M12')
    await chooseOption('Kho', 'Kho B')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '1')
    await submit()
    expect(await screen.findByText('Cần nhập lý do')).toBeInTheDocument()
    expect(api.otherIn).not.toHaveBeenCalled()
  })

  it('offers no material out of use (B26)', async () => {
    renderApp(<OtherInScreen />)
    expect(await optionTitles('Vật tư')).not.toContain('VT09 · Đinh cũ')
  })

  it('registers MMTB by Mã quản lý', async () => {
    renderApp(<OtherInScreen />)
    await chooseOption('Vật tư', 'MAYHAN · Máy hàn')
    await chooseOption('Kho', 'Kho B')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '2')
    await userEvent.type(screen.getByRole('textbox', { name: 'Mã quản lý 1' }), 'MH-02')
    await userEvent.type(screen.getByRole('textbox', { name: 'Mã quản lý 2' }), 'MH-03')
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Kiểm kê thừa')
    await submit()
    await waitFor(() => expect(api.otherIn).toHaveBeenCalledWith(expect.objectContaining({
      materialId: 'm:MAYHAN', parts: [], assets: [{ mgmtCode: 'MH-02' }, { mgmtCode: 'MH-03' }], reason: 'Kiểm kê thừa',
    })))
  })

  it('caps one Nhập khác at 500 Mã quản lý', async () => {
    renderApp(<OtherInScreen />)
    await chooseOption('Vật tư', 'MAYHAN · Máy hàn')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '600')
    expect(document.querySelectorAll('input[aria-label^="Mã quản lý"]').length).toBeLessThanOrEqual(500)
  })

  it('shows a server refusal as it is said', async () => {
    api.otherIn.mockRejectedValue(new Error('Vật tư đã ngừng sử dụng'))
    renderApp(<OtherInScreen />)
    await chooseOption('Vật tư', 'VT01 · Bulong M12')
    await chooseOption('Kho', 'Kho B')
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '1')
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'x')
    await submit()
    expect(await screen.findByText('Vật tư đã ngừng sử dụng')).toBeInTheDocument()
  })

  it('lists the recent Nhập khác only', async () => {
    renderApp(<OtherInScreen />)
    const recent = await screen.findByRole('list', { name: 'Nhập khác gần đây' })
    expect(within(recent).getAllByRole('listitem')).toHaveLength(1)
  })

  it.each(['gs', 'viewer'] as const)('gives a %s no form (AC-2)', async (r) => {
    role.value = r
    renderApp(<OtherInScreen />)
    await screen.findByRole('list', { name: 'Nhập khác gần đây' })
    expect(screen.queryByRole('combobox', { name: 'Vật tư' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ghi nhận nhập khác' })).toBeNull()
  })
})
