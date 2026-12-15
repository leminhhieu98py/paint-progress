import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { COPYRIGHT } from '../../../test/copy'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import {
  asset, batch, location, masters, material, movement, pending, project, request, warehouse,
} from '../stock/stockFixtures'
import type { VtMasters } from '../vtMasters'
import { InboundScreen } from './InboundScreen'

const api = vi.hoisted(() => ({
  listPendingPutAway: vi.fn(),
  listRequests: vi.fn(),
  listBatches: vi.fn(),
  listAssets: vi.fn(),
  listMovements: vi.fn(),
  putAway: vi.fn(),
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
const buildXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', () => ({
  buildVtTableXlsx: (i: unknown) => buildXlsx(i),
  vtDayCell: (d: string | null) => d,
  vtExportFileName: (s: string) => `${s}.xlsx`,
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: () => {} }))

const MATERIALS = [
  material('SON01', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy', imagePath: 'materials/m-son.jpg' }),
  material('VT01', 'Cái', 'VTTH', { name: 'Bulong M12' }),
  material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' }),
]

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

function renderScreen() {
  return renderApp(
    <MemoryRouter initialEntries={['/vat-tu/nhap-kho']}>
      <Routes>
        <Route path="/vat-tu/nhap-kho" element={<InboundScreen />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const pick = async (name: RegExp) => userEvent.click(await screen.findByRole('button', { name }))
const dialog = () => screen.getByRole('dialog')
/** A day picked the way a phone does (its date fields take no typing): tap the field, page to the month, tap the day. */
async function tapDay(field: HTMLElement, day: string) {
  await userEvent.click(field)
  const open = () => [...document.querySelectorAll<HTMLElement>('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')].at(-1)!
  for (let i = 0; i < 36 && !open().querySelector(`td[title="${day}"]`); i++) {
    const shown = open().querySelector('td.ant-picker-cell-in-view')?.getAttribute('title') ?? ''
    await userEvent.click(open().querySelector<HTMLElement>(day < shown ? '.ant-picker-header-prev-btn' : '.ant-picker-header-next-btn')!)
  }
  await userEvent.click(open().querySelector<HTMLElement>(`td[title="${day}"]`)!)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  role.value = 'storekeeper'
  vt.masters = masters({
    materials: MATERIALS,
    projects: [project('LDV', { name: 'Lạc Đà Vàng' })],
    warehouses: [warehouse('Kho A'), warehouse('Kho B'), warehouse('Kho cũ', { active: false })],
    locations: [location('Kho A', 'Kệ 1'), location('Kho B', 'Kệ 9')],
  })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listPendingPutAway.mockResolvedValue([
    pending('d1', 'm:SON01', 10, 10),
    pending('d2', 'm:KHOAN', 3, 3, { deliveredOn: '2026-12-03', warehouseId: 'w:Kho cũ' }),
    pending('d3', 'm:VT01', 8, 5, { deliveredOn: '2026-12-04' }),
  ])
  api.listRequests.mockResolvedValue([request('r1', '0100-2026-YCDX-LDV')])
  api.listBatches.mockResolvedValue([batch('b1', 'm:SON01', 'L-01', '2027-01-01', '2026-01-01')])
  api.listAssets.mockResolvedValue([asset('KH-001', 'm:KHOAN', 'in_stock')])
  api.listMovements.mockResolvedValue([
    movement('mv1', 'putaway', 'm:VT01', 3, { deliveryId: 'd3', createdAt: '2026-12-04T02:00:00Z', locationId: 'l:Kệ 1' }),
    movement('mv2', 'other_in', 'm:VT01', 2, { reason: 'Hàng tặng', createdAt: '2026-12-04T03:00:00Z' }),
    movement('mv3', 'issue', 'm:VT01', -1, { createdAt: '2026-12-04T04:00:00Z' }),
  ])
  api.putAway.mockResolvedValue({ movementIds: ['x'], assetIds: [] })
  api.cancelMovement.mockResolvedValue(undefined)
  buildXlsx.mockReset().mockResolvedValue(new Blob(['x']))
})
afterEach(() => vi.useRealTimers())

describe.each([['phone', 390], ['desktop', 1280]] as const)('InboundScreen on a %s (STK-1)', (_label, width) => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(width)
  })
  afterEach(() => restore())

  it('lists what waits, oldest delivery first, each with its image (C2)', async () => {
    renderScreen()
    const list = await screen.findByRole('list', { name: 'Chờ nhập kho' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((i) => i.textContent?.split(' · ')[0])).toEqual(['SON01', 'KHOAN', 'VT01'])
    expect(within(items[2]).getByText('Chờ nhập kho 5 / 8 Cái')).toBeInTheDocument()
    expect(within(items[0]).getByText('0100-2026-YCDX-LDV · Lạc Đà Vàng (LDV)')).toBeInTheDocument()
    expect(within(items[0]).getByText('Giao 02/12/2026 · Kho A')).toBeInTheDocument()
    expect(items[0].querySelector('img')).toHaveAttribute('src', expect.stringContaining('materials/m-son.jpg'))
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })

  it('puts a batch-tracked delivery away in two batches, a stored batch with its own dates (B16)', async () => {
    renderScreen()
    await pick(/SON01/)
    expect(within(dialog()).getByRole('img', { name: 'Sơn lót epoxy' })).toBeInTheDocument()
    expect(within(dialog()).getByText('Chờ nhập kho 10 Lít')).toBeInTheDocument()
    // The delivery's Kho nhận comes first (C4).
    expect(within(dialog()).getByRole('combobox', { name: 'Kho' }).closest('.ant-select')).toHaveTextContent('Kho A')
    await chooseOption('Vị trí', 'Kệ 1', dialog())
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Batch No 1' }), 'L-02')
    const hsd = within(dialog()).getByRole('textbox', { name: 'HSD 1' })
    if (width < 768) await tapDay(hsd, '2027-05-01')
    else await userEvent.type(hsd, '01/05/2027{Enter}')
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng lô 1' }), '6')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Thêm lô' }))
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Batch No 2' }), 'l-01')
    expect(within(dialog()).getByRole('textbox', { name: 'HSD 2' })).toBeDisabled()
    expect(within(dialog()).getByRole('textbox', { name: 'HSD 2' })).toHaveValue('01/01/2027')
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng lô 2' }), '4')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập kho' }))
    await waitFor(() => expect(api.putAway).toHaveBeenCalledWith({
      deliveryId: 'd1',
      warehouseId: 'w:Kho A',
      locationId: 'l:Kệ 1',
      occurredOn: '2026-12-05',
      parts: [
        { qty: 6, batch: { batchNo: 'L-02', mfgDate: null, expiryDate: '2027-05-01' } },
        { qty: 4, batch: { batchNo: 'L-01', mfgDate: '2026-01-01', expiryDate: '2027-01-01' } },
      ],
      assets: [],
    }))
    expect(await screen.findByText('Đã nhập kho 10 Lít SON01')).toBeInTheDocument()
    expect(api.listPendingPutAway).toHaveBeenCalledTimes(2)
  })

  it('registers one asset per unit of CCDC from a prefix and a start number (CR-11)', async () => {
    renderScreen()
    await pick(/KHOAN/)
    // The Kho nhận stopped since: the writer picks another.
    await chooseOption('Kho', 'Kho B', dialog())
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng' }), '3')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Tiền tố' }), 'KH-')
    const start = within(dialog()).getByRole('textbox', { name: 'Số bắt đầu' })
    await userEvent.clear(start)
    await userEvent.type(start, '008')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Tạo mã' }))
    expect(within(dialog()).getByRole('textbox', { name: 'Mã quản lý 3' })).toHaveValue('KH-010')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập kho' }))
    await waitFor(() => expect(api.putAway).toHaveBeenCalledWith(expect.objectContaining({
      deliveryId: 'd2', warehouseId: 'w:Kho B', locationId: null, parts: [],
      assets: [{ mgmtCode: 'KH-008' }, { mgmtCode: 'KH-009' }, { mgmtCode: 'KH-010' }],
    })))
  })

  it('keeps every control at one height', async () => {
    renderScreen()
    await pick(/VT01/)
    expectOneHeight(document.body)
  })
})

describe('InboundScreen', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(390)
  })
  afterEach(() => restore())

  it('refuses more than waits, and an asset code already used, before sending', async () => {
    renderScreen()
    await pick(/VT01/)
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng' }), '6')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập kho' }))
    expect(await within(dialog()).findByText('Số lượng vượt số chờ nhập kho (5)')).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Huỷ' }))
    await pick(/KHOAN/)
    await chooseOption('Kho', 'Kho A', dialog())
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng' }), '1')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Mã quản lý 1' }), 'kh-001')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập kho' }))
    expect(await within(dialog()).findByText('Mã quản lý đã tồn tại: kh-001')).toBeInTheDocument()
    expect(api.putAway).not.toHaveBeenCalled()
  })

  it('keeps the dialog\'s action in reach on a phone: the body scrolls, the footer stays', async () => {
    renderScreen()
    await pick(/SON01/)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Thêm lô' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Thêm lô' }))
    expect(within(dialog()).getAllByRole('group')).toHaveLength(3)
    const body = dialog().querySelector('.ant-modal-body') as HTMLElement
    expect(body.style.maxHeight).toContain('100dvh')
    expect(body.style.overflowY).toBe('auto')
    const footer = dialog().querySelector('.ant-modal-footer') as HTMLElement
    expect(body.contains(within(footer).getByRole('button', { name: 'Nhập kho' }))).toBe(false)
  })

  it('never offers more Mã quản lý than wait', async () => {
    renderScreen()
    await pick(/KHOAN/)
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng' }), '9')
    expect(dialog().querySelectorAll('input[aria-label^="Mã quản lý"]').length).toBeLessThanOrEqual(3)
  })

  it('shows a server refusal as it is said and keeps the dialog', async () => {
    api.putAway.mockRejectedValue(new Error('Ngày trước Ngày tồn đầu (01/12/2026)'))
    renderScreen()
    await pick(/VT01/)
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Số lượng' }), '5')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập kho' }))
    expect(await within(dialog()).findByText('Ngày trước Ngày tồn đầu (01/12/2026)')).toBeInTheDocument()
  })

  it('leads writers to Nhận hàng and Nhập khác', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Nhập khác' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/vat-tu/nhap-kho/nhap-khac')
  })

  it('lists the recent stock-ins; the admin cancels one', async () => {
    role.value = 'admin'
    renderScreen()
    const recent = await screen.findByRole('list', { name: 'Nhập kho gần đây' })
    const items = within(recent).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Nhập khác · Kho A · Hàng tặng · Thủ Kho')).toBeInTheDocument()
    expect(within(items[1]).getByText('Nhập kho · Kho A / Kệ 1 · Thủ Kho')).toBeInTheDocument()
    await userEvent.click(within(items[1]).getByRole('button', { name: 'Huỷ phiếu' }))
    expect(await screen.findByText('Huỷ phiếu nhập kho VT01?')).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Huỷ phiếu' }))
    await waitFor(() => expect(api.cancelMovement).toHaveBeenCalledWith('mv1'))
    expect(await screen.findByText('Đã huỷ phiếu nhập kho VT01')).toBeInTheDocument()
  })

  it('gives the Thủ kho no cancel', async () => {
    renderScreen()
    await screen.findByRole('list', { name: 'Nhập kho gần đây' })
    expect(screen.queryByRole('button', { name: 'Huỷ phiếu' })).toBeNull()
  })

  it.each(['gs', 'viewer'] as const)('gives a %s nothing to write with (AC-2)', async (r) => {
    role.value = r
    renderScreen()
    const list = await screen.findByRole('list', { name: 'Chờ nhập kho' })
    expect(within(list).queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Nhận hàng' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Nhập khác' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Huỷ phiếu' })).toBeNull()
  })

  it('exports the filtered list', async () => {
    restore()
    restore = setViewport(1280)
    renderScreen()
    await screen.findByRole('list', { name: 'Chờ nhập kho' })
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm phiếu, mã, tên vật tư' }), 'bulong')
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Chờ nhập kho' })).getAllByRole('listitem')).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(buildXlsx).toHaveBeenCalled())
    const { rows } = buildXlsx.mock.calls[0][0] as { rows: Array<{ pending: { deliveryId: string } }> }
    expect(rows.map((r) => r.pending.deliveryId)).toEqual(['d3'])
  })
})
