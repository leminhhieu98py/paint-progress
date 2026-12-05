import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import YCDX_XML from '../../../domain/vattu/__fixtures__/ycdx2675.xml?raw'
import { YCDX2675_LINES } from '../../../domain/vattu/__fixtures__/ycdx2675'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, openDropdown } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import { delivery, line, masters, material, progress, project, request, warehouse } from './requestFixtures'
import { RequestsScreen } from './RequestsScreen'

const api = vi.hoisted(() => ({
  listRequests: vi.fn(),
  listRequestLines: vi.fn(),
  listLineProgress: vi.fn(),
  listDeliveries: vi.fn(),
  saveRequest: vi.fn(),
  updateRequest: vi.fn(),
  updateRequestLines: vi.fn(),
  cancelRequestLine: vi.fn(),
  editDelivery: vi.fn(),
  cancelDelivery: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({ ...api, vattuSignedUrls: async () => new Map() }))
const role = vi.hoisted(() => ({ value: 'storekeeper' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tk', fullName: 'Thủ Kho', role: role.value, active: true } }),
}))
const vt = vi.hoisted(() => ({ masters: null as VtMasters | null }))
vi.mock('../vtMasters', () => ({
  useVtMasters: () => ({ data: vt.masters, loading: false, error: null, reload: async () => {} }),
}))
const exportXlsx = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/export', async (original) => ({
  ...(await original<typeof import('../../../lib/vattu/export')>()),
  buildVtTableXlsx: (i: unknown) => exportXlsx(i),
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: () => {} }))

const NUMBER = '2675-2026-YCDX-BB1 (CPP-TS DVTH)'
const SAMPLE = YCDX2675_LINES.map((l) => material(l.code, l.unit.trim()))
const MATERIALS = [material('VT01', 'Cái'), material('SON02', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy' }), ...SAMPLE]
const PROJECTS = [project('BB1_CPPTS', 'BlockB1'), project('LDV', 'Lạc Đà Vàng'), project('FM1', 'Formosa 1')]
const WAREHOUSES = [warehouse('Kho A'), warehouse('Kho B')]

const R1 = request('r1', '0100-2026-YCDX-LDV', 'p:LDV', '2026-11-20', { approverName: 'Trần Duyệt' })
const LINES = [
  line('l1', 'r1', 'm:VT01', 1, 10, { needBy: '2026-11-30', ycxkNo: 'YC-1' }),
  line('l2', 'r1', 'm:SON02', 2, 5, { needBy: '2026-12-10' }),
  line('l3', 'r1', 'm:003.010.006.025', 3, 2, { closed: true }),
]
const PROGRESS = [
  progress('l1', 6, { lastDeliveredOn: '2026-11-28', deliveryCount: 1, places: 'Kho A / Kệ 1' }),
]
const DELIVERIES = [delivery('d1', 'l1', '2026-12-01', 6, { warehouseId: 'w:Kho A', note: 'đủ hàng' })]

const sampleFile = (name = 'YCDX 2675.doc') => new File([YCDX_XML], name, { type: 'application/msword' })
const pick = (file: File) => userEvent.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file)
const rowOf = (text: string) => screen.getByRole('row', { name: new RegExp(text) })
/** The dialog holding `title`: a ConsequenceModal names itself by no title. */
const dialogWith = async (title: string | RegExp) => (await screen.findByText(title)).closest('[role="dialog"]') as HTMLElement

let restore = () => {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  restore = setViewport(1280)
  role.value = 'storekeeper'
  vt.masters = masters({ materials: MATERIALS, projects: PROJECTS, warehouses: WAREHOUSES })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listRequests.mockResolvedValue([R1])
  api.listRequestLines.mockResolvedValue(LINES)
  api.listLineProgress.mockResolvedValue(PROGRESS)
  api.listDeliveries.mockResolvedValue(DELIVERIES)
  api.updateRequestLines.mockImplementation(async (ids: string[]) => ids.length)
  exportXlsx.mockReset()
  exportXlsx.mockResolvedValue(new Blob(['x']))
})
afterEach(() => {
  restore()
  vi.useRealTimers()
})

function renderAt(url = '/vat-tu/de-xuat') {
  renderApp(<MemoryRouter initialEntries={[url]}><RequestsScreen /></MemoryRouter>)
}

async function renderScreen() {
  renderAt()
  await screen.findByRole('row', { name: /VT01/ })
}

describe('RequestsScreen table (PDX-4)', () => {
  it('lists one row per line with the PDX-4 columns', async () => {
    await renderScreen()
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent).filter((t) => t !== '')
    expect(headers).toEqual([
      'Số phiếu', 'Dự án', 'Ngày đề xuất', 'Người duyệt', 'Mã', 'Tên', 'ĐVT', 'SL đề xuất', 'Ngày cần hàng', 'Đã giao',
      'Còn lại', 'Ngày giao gần nhất', 'Trạng thái', 'Trễ', 'YCXK', 'Kho nhận', 'Vị trí lưu kho', 'Ghi chú',
      'Thao tác',
    ])
    const l1 = rowOf('VT01')
    for (const text of ['0100-2026-YCDX-LDV', 'Lạc Đà Vàng (LDV)', '20/11/2026', 'Trần Duyệt', 'Nhận một phần',
      '5 ngày', 'YC-1', 'Kho A / Kệ 1', '28/11/2026']) {
      expect(within(l1).getByText(text)).toBeInTheDocument()
    }
    expect(within(rowOf('003.010.006.025')).getByText('Giao thiếu (đóng)')).toBeInTheDocument()
    expect(within(l1).getByRole('link', { name: 'VT01' })).toHaveAttribute('href', '/vat-tu/truy-xuat?code=VT01')
    expect(within(l1).getByRole('link', { name: 'Lạc Đà Vàng (LDV)' })).toHaveAttribute('href', '/vat-tu/truy-xuat?project=LDV')
    const facts = screen.getByTestId('key-facts')
    expect(within(facts).getByText('3')).toBeInTheDocument()
    expect(within(facts).getByText('dòng trễ')).toBeInTheDocument()
  })

  it('a Số phiếu click searches this list for that phiếu, without leaving it (final review I-4)', async () => {
    await renderScreen()
    await userEvent.click(within(rowOf('VT01')).getByRole('button', { name: '0100-2026-YCDX-LDV' }))
    expect(screen.getByRole('textbox', { name: 'Tìm mã, tên vật tư, số phiếu, YCXK' })).toHaveValue('0100-2026-YCDX-LDV')
    expect(rowOf('SON02')).toBeInTheDocument()
  })

  it('links the project of a grouped phiếu to its trace (final review I-4)', async () => {
    await renderScreen()
    await chooseOption('Hiển thị', 'Nhóm theo phiếu')
    const group = rowOf('3 dòng')
    expect(within(group).getByRole('link', { name: 'Lạc Đà Vàng (LDV)' }))
      .toHaveAttribute('href', '/vat-tu/truy-xuat?project=LDV')
    await userEvent.click(within(group).getByRole('button', { name: '0100-2026-YCDX-LDV' }))
    expect(screen.getByRole('textbox', { name: 'Tìm mã, tên vật tư, số phiếu, YCXK' })).toHaveValue('0100-2026-YCDX-LDV')
  })

  it('filters by status, late lines and code or name as they change', async () => {
    await renderScreen()
    await chooseOption('Trạng thái', 'Đã đề xuất')
    expect(screen.queryByRole('row', { name: /VT01/ })).toBeNull()
    expect(rowOf('SON02')).toBeInTheDocument()
    await userEvent.click(within(await openDropdown('Trạng thái')).getByTitle('Nhận một phần'))
    expect(rowOf('VT01')).toBeInTheDocument()
  })

  it('opens searched for the phiếu or YCXK number in ?q= (a Truy xuất link)', async () => {
    renderAt('/vat-tu/de-xuat?q=YC-1')
    expect(await screen.findByRole('row', { name: /VT01/ })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Tìm mã, tên vật tư, số phiếu, YCXK' })).toHaveValue('YC-1')
    expect(screen.queryByRole('row', { name: /SON02/ })).toBeNull()
  })

  it('finds a material by name typed without tones', async () => {
    await renderScreen()
    await userEvent.type(screen.getByRole('textbox', { name: 'Tìm mã, tên vật tư, số phiếu, YCXK' }), 'son lot')
    await waitFor(() => expect(screen.queryByRole('row', { name: /VT01/ })).toBeNull())
    expect(rowOf('SON02')).toBeInTheDocument()
  })

  it('shows only the late lines when asked', async () => {
    await renderScreen()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Chỉ dòng trễ' }))
    expect(rowOf('VT01')).toBeInTheDocument()
    expect(screen.queryByRole('row', { name: /SON02/ })).toBeNull()
  })

  it('groups the lines by phiếu', async () => {
    await renderScreen()
    await chooseOption('Hiển thị', 'Nhóm theo phiếu')
    const group = rowOf('3 dòng')
    expect(within(group).getByText('0100-2026-YCDX-LDV')).toBeInTheDocument()
    expect(within(group).getByText('1 dòng trễ')).toBeInTheDocument()
    // Ticking the phiếu selects its lines: the whole phiếu's status in one go.
    await userEvent.click(within(group).getByRole('checkbox'))
    expect(screen.getByText('Đã chọn 3 dòng')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Đặt trạng thái' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Đang giao' }))
    await waitFor(() => expect(api.updateRequestLines).toHaveBeenCalledWith(['l1', 'l2', 'l3'], { purchaseStatus: 'shipping' }))
  })

  it('exports the rows the filters show', async () => {
    await renderScreen()
    await chooseOption('Trạng thái', 'Đã đề xuất')
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(exportXlsx).toHaveBeenCalledTimes(1))
    const arg = exportXlsx.mock.calls[0][0] as { rows: Array<{ key: string }>; columns: Array<{ header: string }> }
    expect(arg.rows.map((r) => r.key)).toEqual(['l2'])
    expect(arg.columns.map((c) => c.header)).toContain('Người duyệt')
    expect(arg.columns.map((c) => c.header)).not.toContain('Thao tác')
  })

  it('exports Kho nhận and Vị trí lưu kho under the names Truy xuất and Nhận hàng use (final review I-1)', async () => {
    await renderScreen()
    await userEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
    await waitFor(() => expect(exportXlsx).toHaveBeenCalledTimes(1))
    const arg = exportXlsx.mock.calls[0][0] as {
      rows: Array<{ key: string }>
      columns: Array<{ header: string; value: (r: unknown) => unknown }>
    }
    const headers = arg.columns.map((c) => c.header)
    expect(headers).not.toContain('Kho đã nhập')
    const l1 = arg.rows.find((r) => r.key === 'l1')
    expect(arg.columns.find((c) => c.header === 'Kho nhận')?.value(l1)).toBe('Kho A')
    expect(arg.columns.find((c) => c.header === 'Vị trí lưu kho')?.value(l1)).toBe('Kho A / Kệ 1')
  })
})

describe('RequestsScreen for read-only roles (AC-2)', () => {
  it.each(['gs', 'viewer'] as const)('a %s sees no write control, can export and read the deliveries', async (r) => {
    role.value = r
    await renderScreen()
    expect(screen.queryByRole('button', { name: /Nhập phiếu đề xuất/ })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Dự án của phiếu' })).toBeNull()
    expect(within(rowOf('VT01')).queryByRole('checkbox')).toBeNull()
    for (const name of ['Sửa dòng', 'Đóng dòng', 'Mở lại dòng', 'Huỷ dòng']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeInTheDocument()
    await userEvent.click(within(rowOf('VT01')).getByRole('button', { name: 'Lần giao hàng' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('đủ hàng')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Sửa lần giao' })).toBeNull()
  })
})

describe('RequestsScreen upload (PDX-1..3, AC-5)', () => {
  it('reads Linh\'s sample, fills the suggested project and saves the request', async () => {
    api.saveRequest.mockResolvedValue({ requestId: 'r2', logId: 'g', added: 29, changed: 0, cancelled: 0, unchanged: 0 })
    await renderScreen()
    await pick(sampleFile())
    const dialog = await screen.findByRole('dialog', { name: 'Xem trước phiếu đề xuất' })
    expect(within(dialog).getByText('YCDX 2675.doc')).toBeInTheDocument()
    expect(within(dialog).getByText('29')).toBeInTheDocument()
    expect(within(dialog).getByTitle('BlockB1 (BB1_CPPTS)')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu phiếu' }))
    await waitFor(() => expect(api.saveRequest).toHaveBeenCalledTimes(1))
    const input = api.saveRequest.mock.calls[0][0]
    expect(input).toMatchObject({
      number: NUMBER, projectId: 'p:BB1_CPPTS', requestDate: '2026-04-24', approverName: null, note: null,
      sourceFile: 'YCDX 2675.doc',
    })
    expect(input.lines).toHaveLength(29)
    expect(input.lines[0]).toEqual({ seq: 1, materialId: 'm:003.010.006.025', unit: 'Cuộn', qty: 25, qtyOnHand: 0, needBy: '2026-05-15' })
    expect(input.lines[5].qty).toBe(1540)
    expect(input.lines[24].qty).toBe(10500)
    expect(await screen.findByText(`Đã lưu phiếu ${NUMBER}: 29 thêm, 0 sửa, 0 huỷ, 0 không đổi`)).toBeInTheDocument()
    expect(api.listRequests).toHaveBeenCalledTimes(2)
  })

  it('says "không đổi" for a re-upload of the same file and offers no save', async () => {
    const stored = request('r2', NUMBER, 'p:BB1_CPPTS', '2026-04-24')
    const doc = (await import('../../../lib/vattu/docx')).readRequestDocument
    const { parseRequestDocument } = await import('../../../domain/vattu/imports/pdx')
    const parsed = parseRequestDocument(await doc(sampleFile()), {
      today: '2026-12-05', settings: vt.masters!.settings, materials: MATERIALS, projects: PROJECTS, warehouses: [],
      locations: [], people: [], isAdmin: false,
    })
    api.listRequests.mockResolvedValue([R1, stored])
    api.listRequestLines.mockResolvedValue([...LINES, ...parsed.lines.map((l) => line(`s${l.seq}`, 'r2', l.materialId, l.seq, l.qty, {
      qtyOnHand: l.qtyOnHand, needBy: l.needBy,
    }))])
    await renderScreen()
    await pick(sampleFile())
    const dialog = await screen.findByRole('dialog', { name: 'Xem trước phiếu đề xuất' })
    expect(within(dialog).getByText('không đổi')).toBeInTheDocument()
    expect(within(dialog).getByText(`Phiếu ${NUMBER} không đổi`)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Lưu phiếu' })).toBeDisabled()
  })

  it('marks a stored line the file no longer has as Huỷ', async () => {
    const stored = request('r2', NUMBER, 'p:BB1_CPPTS', '2026-04-24')
    api.listRequests.mockResolvedValue([R1, stored])
    api.listRequestLines.mockResolvedValue([...LINES, line('s1', 'r2', 'm:VT01', 30, 3)])
    renderAt()
    await screen.findAllByRole('row', { name: /VT01/ })
    await pick(sampleFile())
    const dialog = await screen.findByRole('dialog', { name: 'Xem trước phiếu đề xuất' })
    // 29 added lines first, ten a page: the cancelled one is last, on page 3.
    await userEvent.click(within(dialog).getByTitle('3'))
    const cancelled = within(dialog).getByText('Huỷ dòng').closest('tr') as HTMLElement
    expect(within(cancelled).getByText('VT01 · Tên VT01')).toBeInTheDocument()
    expect(within(cancelled).getByText('Huỷ')).toBeInTheDocument()
  })

  it('refuses a stored number of another project before anything is written', async () => {
    api.listRequests.mockResolvedValue([R1, request('r2', NUMBER, 'p:BB1_CPPTS', '2026-04-24')])
    await renderScreen()
    await chooseOption('Dự án của phiếu', 'Lạc Đà Vàng (LDV)')
    await pick(sampleFile())
    const dialog = await screen.findByRole('dialog', { name: 'Xem trước phiếu đề xuất' })
    expect(within(dialog).getByText(`Phiếu ${NUMBER} đã thuộc dự án khác (BlockB1 (BB1_CPPTS))`)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Lưu phiếu' })).toBeDisabled()
  })

  it('keeps the project picked before the file and warns when the number names another one', async () => {
    await renderScreen()
    await chooseOption('Dự án của phiếu', 'Formosa 1 (FM1)')
    await pick(sampleFile())
    const dialog = await screen.findByRole('dialog', { name: 'Xem trước phiếu đề xuất' })
    expect(within(dialog).getByText('Số phiếu mang mã BB1, không khớp dự án đã chọn Formosa 1 (FM1)')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Lưu phiếu' })).toBeEnabled()
  })

  it('lists the errors of a file whose codes are not in the catalogue and writes nothing', async () => {
    vt.masters = masters({ materials: MATERIALS.filter((m) => m.code !== '002.008.050'), projects: PROJECTS, warehouses: WAREHOUSES })
    await renderScreen()
    await pick(sampleFile())
    const dialog = await screen.findByRole('dialog', { name: 'Không nhập được YCDX 2675.doc' })
    expect(within(dialog).getByText('1 lỗi · phiếu chưa được lưu')).toBeInTheDocument()
    expect(api.saveRequest).not.toHaveBeenCalled()
  })

  it('says a legacy binary .doc must be saved as .docx', async () => {
    await renderScreen()
    await pick(new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0])], 'cu.doc'))
    const dialog = await screen.findByRole('dialog', { name: 'Không nhập được cu.doc' })
    expect(within(dialog).getByText('File .doc kiểu cũ: mở bằng Word và lưu lại dạng .docx')).toBeInTheDocument()
  })
})

describe('RequestsScreen upload on a phone', () => {
  it('gives the upload its own full-width row in the page body at 390 px', async () => {
    restore()
    restore = setViewport(390)
    await renderScreen()
    const row = screen.getByRole('group', { name: 'Tải phiếu đề xuất' })
    expect(within(row).getByRole('combobox', { name: 'Dự án của phiếu' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: /Nhập phiếu đề xuất/ })).toHaveClass('ant-btn-block')
    for (const el of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
      const width = /^(\d+(?:\.\d+)?)px$/.exec(el.style.width)
      if (width) expect(Number(width[1])).toBeLessThanOrEqual(390)
      expect(el.style.width === '' || el.style.width === '100%' || width !== null).toBe(true)
    }
    // Before the table, not squeezed into the filter row's actions.
    expect(row.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('RequestsScreen writer actions', () => {
  it('sets the purchase status of the selected lines', async () => {
    await renderScreen()
    await userEvent.click(within(rowOf('VT01')).getByRole('checkbox'))
    await userEvent.click(within(rowOf('SON02')).getByRole('checkbox'))
    expect(screen.getByText('Đã chọn 2 dòng')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Đặt trạng thái' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Đang mua' }))
    await waitFor(() => expect(api.updateRequestLines).toHaveBeenCalledWith(['l1', 'l2'], { purchaseStatus: 'buying' }))
    expect(await screen.findByText('Đã cập nhật 2 dòng')).toBeInTheDocument()
  })

  it('writes one YCXK number to the selected lines', async () => {
    await renderScreen()
    await userEvent.click(within(rowOf('SON02')).getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Nhập số YCXK' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nhập số YCXK cho 1 dòng' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Số YCXK' }), ' YC-9 ')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.updateRequestLines).toHaveBeenCalledWith(['l2'], { ycxkNo: 'YC-9' }))
  })

  it('closes a line after a confirmation, and reopens a closed one (B33)', async () => {
    await renderScreen()
    await userEvent.click(within(rowOf('SON02')).getByRole('button', { name: 'Đóng dòng' }))
    const dialog = await dialogWith('Đóng 1 dòng?')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Đóng dòng' }))
    await waitFor(() => expect(api.updateRequestLines).toHaveBeenCalledWith(['l2'], { closed: true }))
    await userEvent.click(within(rowOf('003.010.006.025')).getByRole('button', { name: 'Mở lại dòng' }))
    await waitFor(() => expect(api.updateRequestLines).toHaveBeenCalledWith(['l3'], { closed: false }))
  })

  it('cancels a line with no delivery; a delivered line offers no cancel', async () => {
    await renderScreen()
    expect(within(rowOf('VT01')).queryByRole('button', { name: 'Huỷ dòng' })).toBeNull()
    await userEvent.click(within(rowOf('SON02')).getByRole('button', { name: 'Huỷ dòng' }))
    const dialog = await dialogWith('Huỷ dòng SON02?')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ dòng' }))
    await waitFor(() => expect(api.cancelRequestLine).toHaveBeenCalledWith('l2'))
  })

  it('shows a server refusal as it is said', async () => {
    api.cancelRequestLine.mockRejectedValue(new Error('Dòng đã giao hàng, không huỷ được'))
    await renderScreen()
    await userEvent.click(within(rowOf('SON02')).getByRole('button', { name: 'Huỷ dòng' }))
    await userEvent.click(within(await dialogWith('Huỷ dòng SON02?')).getByRole('button', { name: 'Huỷ dòng' }))
    expect(await screen.findByText('Dòng đã giao hàng, không huỷ được')).toBeInTheDocument()
  })

  it('edits the YCXK number and note of a line, and the approver of its phiếu', async () => {
    await renderScreen()
    await userEvent.click(within(rowOf('SON02')).getByRole('button', { name: 'Sửa dòng' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sửa dòng SON02' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Số YCXK' }), 'YC-2')
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Ghi chú' }), 'gấp')
    const approver = within(dialog).getByRole('textbox', { name: 'Người duyệt' })
    await userEvent.clear(approver)
    await userEvent.type(approver, 'Lê Duyệt')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.updateRequestLines).toHaveBeenCalledWith(['l2'], { ycxkNo: 'YC-2', note: 'gấp' }))
    expect(api.updateRequest).toHaveBeenCalledWith('r1', { approverName: 'Lê Duyệt', note: null })
  })
})

describe('RequestsScreen deliveries (B17)', () => {
  it('lets the admin edit and cancel a delivery from the line\'s list', async () => {
    role.value = 'admin'
    api.editDelivery.mockResolvedValue('d9')
    await renderScreen()
    await userEvent.click(within(rowOf('VT01')).getByRole('button', { name: 'Lần giao hàng' }))
    let dialog = await screen.findByRole('dialog', { name: 'Lần giao hàng · VT01' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sửa lần giao' }))
    // Under test antd gives every dialog title one id, so a nested dialog is found by its title text.
    const edit = await dialogWith('Sửa lần giao 01/12/2026')
    const qty = within(edit).getByRole('spinbutton', { name: 'Số lượng' })
    await userEvent.clear(qty)
    await userEvent.type(qty, '8')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.editDelivery).toHaveBeenCalledWith('d1', {
      deliveredOn: '2026-12-01', qty: 8, warehouseId: 'w:Kho A', note: 'đủ hàng',
    }))
    dialog = await screen.findByRole('dialog', { name: 'Lần giao hàng · VT01' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ lần giao' }))
    const confirm = await dialogWith('Huỷ lần giao ngày 01/12/2026?')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Huỷ lần giao' }))
    await waitFor(() => expect(api.cancelDelivery).toHaveBeenCalledWith('d1'))
  })

  it('shows the Thủ kho the deliveries without edit or cancel', async () => {
    await renderScreen()
    await userEvent.click(within(rowOf('VT01')).getByRole('button', { name: 'Lần giao hàng' }))
    const dialog = await screen.findByRole('dialog', { name: 'Lần giao hàng · VT01' })
    expect(within(dialog).getByText('Kho A')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Sửa lần giao' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Huỷ lần giao' })).toBeNull()
  })
})
