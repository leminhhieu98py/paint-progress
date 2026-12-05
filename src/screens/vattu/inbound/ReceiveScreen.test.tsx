import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { delivery, line, masters, material, progress, project, request, warehouse } from '../requests/requestFixtures'
import type { VtMasters } from '../vtMasters'
import { ReceiveScreen } from './ReceiveScreen'

const api = vi.hoisted(() => ({
  listRequests: vi.fn(),
  listRequestLines: vi.fn(),
  listLineProgress: vi.fn(),
  listDeliveries: vi.fn(),
  addDelivery: vi.fn(),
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
  material('VT01', 'Cái', 'VTTH', { imagePath: 'materials/m-vt01.jpg', name: 'Bulong M12' }),
  material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan cầm tay' }),
]
const WAREHOUSES = [warehouse('Kho A'), warehouse('Kho B'), warehouse('Kho cũ', { active: false })]
const LINES = [
  line('l1', 'r1', 'm:VT01', 1, 10, { needBy: '2026-11-30' }),
  line('l2', 'r1', 'm:KHOAN', 2, 3, { needBy: '2026-12-20' }),
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  role.value = 'storekeeper'
  vt.masters = masters({ materials: MATERIALS, projects: [project('LDV', 'Lạc Đà Vàng')], warehouses: WAREHOUSES })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listRequests.mockResolvedValue([request('r1', '0100-2026-YCDX-LDV', 'p:LDV', '2026-11-20')])
  api.listRequestLines.mockResolvedValue(LINES)
  api.listLineProgress.mockResolvedValue([progress('l1', 6)])
  api.listDeliveries.mockResolvedValue([
    delivery('d1', 'l1', '2026-12-01', 6, { warehouseId: 'w:Kho A', createdByName: 'Thủ Kho' }),
  ])
  api.addDelivery.mockResolvedValue('d2')
})
afterEach(() => vi.useRealTimers())

async function pickLine(name: RegExp) {
  await userEvent.click(await screen.findByRole('button', { name }))
}

describe.each([['phone', 390], ['desktop', 1280]] as const)('ReceiveScreen on a %s (RCV-1)', (_label, width) => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(width)
  })
  afterEach(() => restore())

  it('finds an open line by phiếu or code, shows its image, and records the delivery', async () => {
    renderApp(<ReceiveScreen />)
    await userEvent.type(await screen.findByRole('textbox', { name: 'Tìm phiếu, mã, tên vật tư' }), 'bulong')
    await waitFor(() => expect(screen.queryByRole('button', { name: /KHOAN/ })).toBeNull())
    await pickLine(/VT01/)
    expect(screen.getByRole('img', { name: 'Bulong M12' })).toHaveAttribute('src', expect.stringContaining('materials/m-vt01.jpg'))
    expect(screen.getByText('Còn lại 4 Cái')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '4')
    await chooseOption('Kho nhận', 'Kho B')
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú' }), 'xe 2')
    await userEvent.click(screen.getByRole('button', { name: 'Ghi nhận giao hàng' }))
    await waitFor(() => expect(api.addDelivery).toHaveBeenCalledWith({
      lineId: 'l1', deliveredOn: '2026-12-05', qty: 4, warehouseId: 'w:Kho B', note: 'xe 2',
    }))
    expect(await screen.findByText('Đã nhận 4 Cái VT01')).toBeInTheDocument()
    expect(api.listDeliveries).toHaveBeenCalledTimes(2)
  })

  it('refuses more than remains, and says why', async () => {
    renderApp(<ReceiveScreen />)
    await pickLine(/VT01/)
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '5')
    await chooseOption('Kho nhận', 'Kho A')
    await userEvent.click(screen.getByRole('button', { name: 'Ghi nhận giao hàng' }))
    expect(await screen.findByText('Số lượng vượt số còn lại (4)')).toBeInTheDocument()
    expect(api.addDelivery).not.toHaveBeenCalled()
  })

  it('puts the primary action in reach and every control at one height', async () => {
    renderApp(<ReceiveScreen />)
    await pickLine(/VT01/)
    const action = screen.getByRole('button', { name: 'Ghi nhận giao hàng' }).parentElement as HTMLElement
    expect(action.style.position).toBe(width < 768 ? 'sticky' : '')
    // Sticky only sticks when nothing between the bar and the window clips it.
    for (let el = action.parentElement; el !== null; el = el.parentElement) {
      expect(el.style.overflow).not.toBe('hidden')
    }
    expectOneHeight(document.body)
  })
})

describe('ReceiveScreen', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(390)
  })
  afterEach(() => restore())

  it('offers only active warehouses and needs one', async () => {
    renderApp(<ReceiveScreen />)
    await pickLine(/VT01/)
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '1')
    await userEvent.click(screen.getByRole('button', { name: 'Ghi nhận giao hàng' }))
    expect(await screen.findByText('Cần chọn kho nhận')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('combobox', { name: 'Kho nhận' }))
    expect(screen.queryByTitle('Kho cũ')).toBeNull()
  })

  it('takes whole numbers only for CCDC/MMTB (B34)', async () => {
    renderApp(<ReceiveScreen />)
    await pickLine(/KHOAN/)
    expect(screen.getByText('Còn lại 3 Cái')).toBeInTheDocument()
    // The whole-number input drops what follows the decimal comma.
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '1,5')
    await chooseOption('Kho nhận', 'Kho A')
    await userEvent.click(screen.getByRole('button', { name: 'Ghi nhận giao hàng' }))
    await waitFor(() => expect(api.addDelivery).toHaveBeenCalledWith(expect.objectContaining({ lineId: 'l2', qty: 1 })))
  })

  it('shows a server refusal as it is said and keeps the form', async () => {
    api.addDelivery.mockRejectedValue(new Error('Dòng đã đóng'))
    renderApp(<ReceiveScreen />)
    await pickLine(/VT01/)
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Số lượng' }), '1')
    await chooseOption('Kho nhận', 'Kho A')
    await userEvent.click(screen.getByRole('button', { name: 'Ghi nhận giao hàng' }))
    expect(await screen.findByText('Dòng đã đóng')).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'Số lượng' })).toHaveValue('1')
  })

  it('lists the recent deliveries', async () => {
    renderApp(<ReceiveScreen />)
    const recent = await screen.findByRole('list', { name: 'Giao hàng gần đây' })
    expect(within(recent).getByText('01/12/2026 · 6 Cái')).toBeInTheDocument()
    expect(within(recent).getByText('VT01 · Bulong M12')).toBeInTheDocument()
    expect(within(recent).getByText('0100-2026-YCDX-LDV · Kho A · Thủ Kho')).toBeInTheDocument()
  })

  it.each(['gs', 'viewer'] as const)('gives a %s no form to write with (AC-2)', async (r) => {
    role.value = r
    renderApp(<ReceiveScreen />)
    await screen.findByRole('list', { name: 'Giao hàng gần đây' })
    expect(screen.queryByRole('textbox', { name: 'Tìm phiếu, mã, tên vật tư' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ghi nhận giao hàng' })).toBeNull()
  })
})
