import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { SETTINGS, material, person, project, warehouse } from '../../../domain/vattu/__fixtures__/context'
import type { Person } from '../../../domain/vattu/types'
import { COPYRIGHT } from '../../../test/copy'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import { asset, issued } from './assetFixtures'
import { ReturnScreen } from './ReturnScreen'

const api = vi.hoisted(() => ({
  listAssets: vi.fn(),
  createReturn: vi.fn(),
  uploadVattuFile: vi.fn(),
  setReturnFile: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({
  ...api,
  repairFilePath: (id: string, ext: string) => `repairs/${id}.${ext}`,
  vattuSignedUrls: async () => new Map(),
}))
const role = vi.hoisted(() => ({ value: 'storekeeper' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tk', fullName: 'Thủ Kho', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: async () => {} }),
}))

const ME: Person = { kind: 'account', id: 'u1', name: 'Thủ Kho', role: 'storekeeper' }
const AN: Person = { ...person('employee', 'Nguyễn Văn An'), id: 'e:Nguyễn Văn An' }
const PEOPLE = [AN, person('employee', 'Trần Bình'), ME]
const ASSETS = [
  issued('MQL-01', 'Nguyễn Văn An', 'p:LDV', { materialId: 'm:KHOAN', name: 'Máy khoan 1', returnDueOn: '2026-12-01' }),
  issued('MQL-02', 'Nguyễn Văn An', 'p:LDV', { materialId: 'm:KHOAN', name: 'Máy khoan 2' }),
  issued('MQL-03', 'Trần Bình', 'p:BB1', { name: 'Tời điện' }),
  asset('MQL-04', { name: 'Máy mài trong kho' }),
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  role.value = 'storekeeper'
  vt.masters = {
    settings: SETTINGS,
    materials: [material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' })],
    projects: [project('LDV', { name: 'Lạc Đà Vàng' }), project('BB1', { name: 'Bình Bình' })],
    warehouses: [warehouse('Kho A'), warehouse('Kho B'), warehouse('Kho cũ', { active: false })],
    locations: [],
    usageLocations: [],
    people: PEOPLE,
  }
  for (const fn of Object.values(api)) fn.mockReset()
  api.listAssets.mockResolvedValue(ASSETS)
  api.createReturn.mockImplementation(async (i: { assetIds: string[] }) => i.assetIds.map((id) => `r-${id}`))
  api.uploadVattuFile.mockResolvedValue(undefined)
  api.setReturnFile.mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())

const list = () => screen.findByRole('list', { name: 'Tài sản đang cấp' })
const pick = async (code: string) => userEvent.click(within(await list()).getByRole('checkbox', { name: new RegExp(code) }))
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Ghi nhận hoàn trả' }))

describe.each([['phone', 390], ['desktop', 1280]] as const)('ReturnScreen on a %s (RET-1)', (_label, width) => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(width)
  })
  afterEach(() => restore())

  it('returns the picked assets in good condition to a warehouse, the shared holder and project by default', async () => {
    renderApp(<ReturnScreen />)
    const items = within(await list()).getAllByRole('listitem')
    // Only issued assets are offered.
    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('Quá hạn 4 ngày')).toBeInTheDocument()
    await pick('MQL-01')
    await pick('MQL-02')
    expect(screen.getByText('Đã chọn 2 tài sản')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Người trả' }).closest('.ant-select')).toHaveTextContent('Nguyễn Văn An')
    expect(screen.getByRole('combobox', { name: 'Dự án' }).closest('.ant-select')).toHaveTextContent('Lạc Đà Vàng (LDV)')
    expect(screen.getByRole('combobox', { name: 'Người tiếp nhận' }).closest('.ant-select')).toHaveTextContent('Thủ Kho')
    await chooseOption('Tình trạng', 'Tốt')
    await chooseOption('Kho nhận', 'Kho B')
    await submit()
    await waitFor(() => expect(api.createReturn).toHaveBeenCalledWith({
      assetIds: ['a:MQL-01', 'a:MQL-02'],
      returnedOn: '2026-12-05',
      projectId: null,
      returner: { employeeId: 'e:Nguyễn Văn An', profileId: null, name: 'Nguyễn Văn An' },
      receiver: { employeeId: null, profileId: 'u1', name: 'Thủ Kho' },
      condition: 'good',
      warehouseId: 'w:Kho B',
      locationId: null,
      damageNote: null,
      repairSlipNo: null,
    }))
    expect(await screen.findByText('Đã ghi nhận hoàn trả 2 tài sản')).toBeInTheDocument()
    expect(api.listAssets).toHaveBeenCalledTimes(2)
    expect(api.uploadVattuFile).not.toHaveBeenCalled()
  })

  it('puts the primary action in reach and every control at one height', async () => {
    renderApp(<ReturnScreen />)
    await pick('MQL-03')
    const action = screen.getByRole('button', { name: 'Ghi nhận hoàn trả' }).parentElement as HTMLElement
    expect(action.style.position).toBe(width < 768 ? 'sticky' : '')
    for (let el = action.parentElement; el !== null; el = el.parentElement) {
      expect(el.style.overflow).not.toBe('hidden')
    }
    expectOneHeight(document.body)
    expect(screen.getByText(COPYRIGHT)).toBeInTheDocument()
  })
})

describe('ReturnScreen', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(390)
  })
  afterEach(() => restore())

  it('filters the issued assets by project', async () => {
    renderApp(<ReturnScreen />)
    await list()
    await chooseOption('Lọc dự án', 'Bình Bình (BB1)')
    await waitFor(async () => expect(within(await list()).getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      expect.stringContaining('MQL-03'),
    ]))
  })

  it('filters the issued assets by holder, material and code, and picks every one shown', async () => {
    renderApp(<ReturnScreen />)
    await list()
    await chooseOption('Lọc người giữ', 'Nguyễn Văn An')
    await chooseOption('Lọc vật tư', 'KHOAN · Máy khoan')
    await waitFor(async () => expect(within(await list()).getAllByRole('listitem')).toHaveLength(2))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Chọn tất cả 2 tài sản' }))
    expect(screen.getByText('Đã chọn 2 tài sản')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã quản lý, tên' }), 'khoan 2')
    await waitFor(async () => expect(within(await list()).getAllByRole('listitem')).toHaveLength(1))
  })

  it('needs a damage note and slip for Hư hỏng, then stores the repair file under each return', async () => {
    renderApp(<ReturnScreen />)
    await pick('MQL-01')
    await pick('MQL-02')
    await chooseOption('Tình trạng', 'Hư hỏng – cần sửa chữa')
    await chooseOption('Kho nhận', 'Kho A')
    await submit()
    expect(await screen.findByText('Hư hỏng: cần ghi chú hư hỏng và số phiếu sửa chữa')).toBeInTheDocument()
    expect(api.createReturn).not.toHaveBeenCalled()
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú hư hỏng' }), 'Gãy chổi than')
    await userEvent.type(screen.getByRole('textbox', { name: 'Số phiếu sửa chữa' }), 'SC-9')
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' })
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 })
    // rc-upload renders a fresh input after each pick: found again each time.
    const input = () => document.querySelector('input[type=file]') as HTMLInputElement
    await userEvent.upload(input(), big)
    expect(await screen.findByText('File vượt quá 10 MB')).toBeInTheDocument()
    const slip = new File(['%PDF'], 'phieu.pdf', { type: 'application/pdf' })
    await userEvent.upload(input(), slip)
    expect(await screen.findByText('phieu.pdf')).toBeInTheDocument()
    await submit()
    await waitFor(() => expect(api.setReturnFile).toHaveBeenCalledTimes(2))
    expect(api.createReturn).toHaveBeenCalledWith(expect.objectContaining({
      condition: 'damaged', damageNote: 'Gãy chổi than', repairSlipNo: 'SC-9', warehouseId: 'w:Kho A',
    }))
    expect(api.uploadVattuFile).toHaveBeenCalledWith('repairs/r-a:MQL-01.pdf', slip, 'application/pdf')
    expect(api.setReturnFile).toHaveBeenCalledWith('r-a:MQL-02', 'repairs/r-a:MQL-02.pdf')
    expect(await screen.findByText('Đã ghi nhận hoàn trả 2 tài sản')).toBeInTheDocument()
  })

  it('says when the repair file could not be stored, the return being recorded', async () => {
    api.uploadVattuFile.mockRejectedValue(new Error('Bạn không có quyền thực hiện thao tác này'))
    renderApp(<ReturnScreen />)
    await pick('MQL-03')
    await chooseOption('Tình trạng', 'Hư hỏng – cần sửa chữa')
    await chooseOption('Kho nhận', 'Kho A')
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú hư hỏng' }), 'Cháy mô tơ')
    await userEvent.type(screen.getByRole('textbox', { name: 'Số phiếu sửa chữa' }), 'SC-1')
    await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File(['p'], 'a.png', { type: 'image/png' }))
    await submit()
    expect(await screen.findByText('Đã ghi nhận hoàn trả 1 tài sản, chưa lưu được file của MQL-03: Bạn không có quyền thực hiện thao tác này'))
      .toBeInTheDocument()
  })

  it('names the assets whose repair file was not stored, the others kept', async () => {
    api.uploadVattuFile.mockImplementation(async (path: string) => {
      if (path.includes('MQL-02')) throw new Error('Mạng lỗi')
    })
    renderApp(<ReturnScreen />)
    await pick('MQL-01')
    await pick('MQL-02')
    await chooseOption('Tình trạng', 'Hư hỏng – cần sửa chữa')
    await chooseOption('Kho nhận', 'Kho A')
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú hư hỏng' }), 'Gãy')
    await userEvent.type(screen.getByRole('textbox', { name: 'Số phiếu sửa chữa' }), 'SC-2')
    await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File(['p'], 'a.pdf', { type: 'application/pdf' }))
    await submit()
    expect(await screen.findByText('Đã ghi nhận hoàn trả 2 tài sản, chưa lưu được file của MQL-02: Mạng lỗi')).toBeInTheDocument()
    expect(api.setReturnFile).toHaveBeenCalledWith('r-a:MQL-01', 'repairs/r-a:MQL-01.pdf')
    expect(api.setReturnFile).toHaveBeenCalledTimes(1)
  })

  it('shows the count on Thanh lý, asks to confirm, and sends no place', async () => {
    renderApp(<ReturnScreen />)
    await pick('MQL-01')
    await pick('MQL-03')
    await chooseOption('Tình trạng', 'Thanh lý – trả lại XTBTH')
    expect(screen.queryByRole('combobox', { name: 'Kho nhận' })).toBeNull()
    expect(screen.getByText('Thanh lý 2 tài sản')).toBeInTheDocument()
    await submit()
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Thanh lý 2 tài sản?')).toBeInTheDocument()
    expect(within(dialog).getByText('MQL-01 · Máy khoan 1')).toBeInTheDocument()
    expect(api.createReturn).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Thanh lý' }))
    await waitFor(() => expect(api.createReturn).toHaveBeenCalledWith(expect.objectContaining({
      assetIds: ['a:MQL-01', 'a:MQL-03'], condition: 'disposed', warehouseId: null, locationId: null, projectId: null,
    })))
    expect(await screen.findByText('Đã thanh lý 2 tài sản')).toBeInTheDocument()
  })

  it('says the project is each asset’s own when the picked ones span projects (M-5)', async () => {
    renderApp(<ReturnScreen />)
    await pick('MQL-01')
    await pick('MQL-03')
    const box = screen.getByRole('combobox', { name: 'Dự án' }).closest('.ant-select') as HTMLElement
    expect(box).toHaveTextContent('Dự án của từng tài sản')
    expect(screen.getByRole('combobox', { name: 'Người trả' }).closest('.ant-select')).not.toHaveTextContent('Nguyễn Văn An')
  })

  it('shows a server refusal as it is said and keeps the form', async () => {
    api.createReturn.mockRejectedValue(new Error('Ngày trả trước ngày cấp phát'))
    renderApp(<ReturnScreen />)
    await pick('MQL-03')
    await chooseOption('Tình trạng', 'Mới')
    await chooseOption('Kho nhận', 'Kho A')
    await submit()
    expect(await screen.findByText('Ngày trả trước ngày cấp phát')).toBeInTheDocument()
    expect(screen.getByText('Đã chọn 1 tài sản')).toBeInTheDocument()
  })

  it('records one return per double tap', async () => {
    let resolve: (ids: string[]) => void = () => {}
    api.createReturn.mockImplementation(() => new Promise<string[]>((r) => { resolve = r }))
    renderApp(<ReturnScreen />)
    await pick('MQL-03')
    await chooseOption('Tình trạng', 'Tốt')
    await chooseOption('Kho nhận', 'Kho A')
    const button = screen.getByRole('button', { name: 'Ghi nhận hoàn trả' })
    await userEvent.dblClick(button)
    resolve(['r1'])
    await screen.findByText('Đã ghi nhận hoàn trả 1 tài sản')
    expect(api.createReturn).toHaveBeenCalledTimes(1)
  })

  it.each(['gs', 'viewer'] as const)('gives a %s no form to write with (AC-2)', async (r) => {
    role.value = r
    renderApp(<ReturnScreen />)
    await screen.findByText(COPYRIGHT)
    expect(screen.queryByRole('list', { name: 'Tài sản đang cấp' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ghi nhận hoàn trả' })).toBeNull()
  })
})
