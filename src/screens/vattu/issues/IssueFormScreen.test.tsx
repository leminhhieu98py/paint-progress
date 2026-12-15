import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { expectOneHeight } from '../../../test/controls'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import type { VtMasters } from '../vtMasters'
import {
  asset, batch, budgetLine, figures, issue, issueLine, masters, material, person, project, ref, stockRow, warehouse,
} from './issueFixtures'
import { IssueFormScreen } from './IssueFormScreen'

const api = vi.hoisted(() => ({
  listStock: vi.fn(),
  listBatches: vi.fn(),
  listAssets: vi.fn(),
  listBudgetLines: vi.fn(),
  listProjectFigures: vi.fn(),
  listIssues: vi.fn(),
  listIssueLines: vi.fn(),
  createIssue: vi.fn(),
  editIssue: vi.fn(),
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

const SON = material('SON01', 'Lít', 'VTTH_SON', { name: 'Sơn lót', batchTracked: true })
const BULONG = material('BL01', 'Cái', 'VTTH', { name: 'Bulong' })
const KHOAN = material('KHOAN', 'Cái', 'CCDC', { name: 'Máy khoan' })
const STOPPED = material('CU01', 'Cái', 'VTTH', { name: 'Vật tư cũ', active: false })
const KHO_A = warehouse('Kho A')
const KHO_B = warehouse('Kho B')
const ME = person('account', 'u1', 'Thủ Kho')
const BINH = person('employee', 'e2', 'Bình')
const AN = person('employee', 'e3', 'An')
const ROW_DEC = 'Kho B · Lô B-DEC · HSD 20/12/2026 · còn 3'
const ROW_JAN = 'Kho A · Lô B-JAN · HSD 10/01/2027 · còn 5'
const ROW_OLD = 'Kho A · Lô B-OLD · HSD 01/12/2026 · còn 2'

const RESULT = { issueId: 'i9', lines: [{ lineId: 'x9', seq: 1, stockBefore: 10, stockAfter: 8, outsideBudget: false }] }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T03:00:00Z'))
  role.value = 'storekeeper'
  vt.masters = masters({
    materials: [SON, BULONG, KHOAN, STOPPED],
    projects: [project('LDV', 'Lạc Đà Vàng'), project('OLD', 'Dự án cũ', { active: false })],
    warehouses: [KHO_A, KHO_B],
    usageLocations: [{ id: 'ul1', name: 'Xưởng 1', active: true, sort: 1 }],
    people: [ME, BINH, AN],
  })
  for (const fn of Object.values(api)) fn.mockReset()
  api.listStock.mockResolvedValue([
    stockRow(SON.id, KHO_B.id, 3, { batchId: 'b-dec', firstInOn: '2026-11-02' }),
    stockRow(SON.id, KHO_A.id, 5, { batchId: 'b-jan' }),
    stockRow(SON.id, KHO_A.id, 2, { batchId: 'b-old' }),
    stockRow(BULONG.id, KHO_A.id, 10),
    stockRow(STOPPED.id, KHO_A.id, 1),
  ])
  api.listBatches.mockResolvedValue([
    batch('b-dec', SON.id, 'B-DEC', '2026-12-20'),
    batch('b-jan', SON.id, 'B-JAN', '2027-01-10'),
    batch('b-old', SON.id, 'B-OLD', '2026-12-01'),
  ])
  api.listAssets.mockResolvedValue([
    asset('KH-01', KHOAN.id, { warehouseId: KHO_A.id }),
    asset('KH-02', KHOAN.id, { warehouseId: KHO_A.id }),
    asset('KH-03', KHOAN.id, { warehouseId: KHO_B.id }),
  ])
  api.listBudgetLines.mockResolvedValue([budgetLine('p:LDV', SON.id, 10)])
  api.listProjectFigures.mockResolvedValue([figures('p:LDV', SON.id, { budget: 10, requested: 4, delivered: 4 })])
  api.listIssues.mockResolvedValue([])
  api.listIssueLines.mockResolvedValue([])
  api.createIssue.mockResolvedValue(RESULT)
  api.editIssue.mockResolvedValue(RESULT)
})
afterEach(() => vi.useRealTimers())

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>
}

function renderForm(path = '/vat-tu/cap-phat/moi') {
  return renderApp(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/vat-tu/cap-phat/moi" element={<IssueFormScreen />} />
        <Route path="/vat-tu/cap-phat/:issueId/sua" element={<IssueFormScreen />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const card = (name: string) => screen.getByRole('group', { name })

/** The header every test fills: the project and the receiver. */
async function fillHeader() {
  await chooseOption('Dự án', 'Lạc Đà Vàng (LDV)')
  await chooseOption('Người nhận', 'Bình')
}

async function chooseMaterial(line: string, title: string) {
  await chooseOption('Vật tư', title, card(line))
}

async function typeQty(line: string, qty: string) {
  const input = within(card(line)).getByRole('spinbutton', { name: 'Số lượng' })
  await userEvent.clear(input)
  await userEvent.type(input, qty)
}

const save = async () => userEvent.click(screen.getByRole('button', { name: 'Lưu phiếu cấp phát' }))

const sonLine = (extra: object = {}) => ({
  materialId: SON.id, qty: 2, warehouseId: KHO_B.id, locationId: null, batchId: 'b-dec', assetId: null,
  expiredConfirmed: false, returnDueOn: null, ...extra,
})

describe.each([['phone', 390], ['desktop', 1280]] as const)('IssueFormScreen on a %s (ISS-1)', (_label, width) => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(width)
  })
  afterEach(() => restore())

  it('issues a batch line from the workshop-wide FEFO row, the current user as Người cấp', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await fillHeader()
    await chooseMaterial('Dòng 1', 'SON01 · Sơn lót')
    expect(within(card('Dòng 1')).getByTitle(ROW_DEC)).toBeInTheDocument()
    await typeQty('Dòng 1', '2')
    await save()
    await waitFor(() => expect(api.createIssue).toHaveBeenCalledWith({
      projectId: 'p:LDV', issuedOn: '2026-12-05', requester: null, issuer: ref(ME), receiver: ref(BINH),
      usageLocationId: null, note: null, returnDueOn: null, lines: [sonLine()],
    }))
    expect(await screen.findByText('Đã lưu phiếu cấp phát: 1 dòng')).toBeInTheDocument()
  })

  it('takes the dates without the keyboard on a phone, typed on a desktop', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    const day = screen.getByRole('textbox', { name: 'Ngày cấp phát' })
    if (width < 768) expect(day).toHaveAttribute('readonly')
    else expect(day).not.toHaveAttribute('readonly')
  })

  it('keeps the primary action in reach and every control at one height', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    const action = screen.getByRole('button', { name: 'Lưu phiếu cấp phát' }).parentElement as HTMLElement
    expect(action.style.position).toBe(width < 768 ? 'sticky' : '')
    for (let el = action.parentElement; el !== null; el = el.parentElement) {
      expect(el.style.overflow).not.toBe('hidden')
    }
    expectOneHeight(document.body)
  })
})

describe('IssueFormScreen', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(390)
  })
  afterEach(() => restore())

  it('offers active projects only, and a stopped material only while it has stock, badged (B26)', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    expect(await optionTitles('Dự án')).toEqual(['Lạc Đà Vàng (LDV)'])
    expect(await optionTitles('Vật tư')).toContain('CU01 · Vật tư cũ')
  })

  it('warns per line before saving and again after it, from the same figures (C15)', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await fillHeader()
    await chooseMaterial('Dòng 1', 'SON01 · Sơn lót')
    await typeQty('Dòng 1', '5')
    const before = within(card('Dòng 1'))
    expect(before.getByText('Vượt Budget')).toBeInTheDocument()
    expect(before.getByText('Vượt số lượng mua')).toBeInTheDocument()
    expect(before.queryByText('Ngoài budget')).toBeNull()
    await save()
    const dialog = await screen.findByRole('dialog', { name: 'Cảnh báo sau khi lưu' })
    expect(within(dialog).getByText('Vượt Budget')).toBeInTheDocument()
    expect(within(dialog).getByText('Vượt số lượng mua')).toBeInTheDocument()
    expect(within(dialog).getByText('Tồn xưởng 10 → 8')).toBeInTheDocument()
    // The figures are not read again for it.
    expect(api.listProjectFigures).toHaveBeenCalledTimes(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }))
    await waitFor(() => expect(within(card('Dòng 1')).queryByText('Vượt Budget')).toBeNull())
  })

  it.each(['storekeeper', 'admin'] as const)('asks a %s to confirm an expired batch, then records it (BAT-3)', async (r) => {
    role.value = r
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await fillHeader()
    await chooseMaterial('Dòng 1', 'SON01 · Sơn lót')
    await chooseOption('Lấy từ', ROW_OLD, card('Dòng 1'))
    expect(within(card('Dòng 1')).getAllByText('Lô đã hết hạn').length).toBeGreaterThan(0)
    await typeQty('Dòng 1', '1')
    await save()
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Cấp phát lô đã hết hạn?')).toBeInTheDocument()
    expect(within(dialog).getByText('SON01 · Sơn lót')).toBeInTheDocument()
    expect(api.createIssue).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vẫn cấp phát' }))
    await waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({
      lines: [sonLine({ qty: 1, warehouseId: KHO_A.id, batchId: 'b-old', expiredConfirmed: true })],
    })))
  })

  it('shows a server refusal as it is said and keeps the form (ISS-2)', async () => {
    api.createIssue.mockRejectedValue(new Error('Dòng 1: Không đủ tồn: còn 3'))
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await fillHeader()
    await chooseMaterial('Dòng 1', 'SON01 · Sơn lót')
    await typeQty('Dòng 1', '4')
    await save()
    expect(await screen.findByText('Dòng 1: Không đủ tồn: còn 3')).toBeInTheDocument()
    expect(within(card('Dòng 1')).getByRole('spinbutton', { name: 'Số lượng' })).toHaveValue('4')
  })

  it('says what is missing before asking the server', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await chooseOption('Dự án', 'Lạc Đà Vàng (LDV)')
    await save()
    expect(await screen.findByText('Cần chọn người nhận')).toBeInTheDocument()
    expect(api.createIssue).not.toHaveBeenCalled()
  })

  it('splits a line past its batch with Thêm lô: the next line defaults to the next batch (B24)', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await fillHeader()
    await chooseMaterial('Dòng 1', 'SON01 · Sơn lót')
    await typeQty('Dòng 1', '5')
    await userEvent.click(within(card('Dòng 1')).getByRole('button', { name: 'Thêm lô' }))
    expect(within(card('Dòng 1')).getByRole('spinbutton', { name: 'Số lượng' })).toHaveValue('3')
    const second = await screen.findByRole('group', { name: 'Dòng 2' })
    expect(within(second).getByRole('spinbutton', { name: 'Số lượng' })).toHaveValue('2')
    await waitFor(() => expect(within(second).getByTitle(ROW_JAN)).toBeInTheDocument())
    await save()
    await waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({
      lines: [sonLine({ qty: 3 }), sonLine({ qty: 2, warehouseId: KHO_A.id, batchId: 'b-jan' })],
    })))
  })

  it('offers no Thêm lô on a row the lines above emptied', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await fillHeader()
    await chooseMaterial('Dòng 1', 'SON01 · Sơn lót')
    await typeQty('Dòng 1', '1')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm dòng' }))
    await chooseMaterial('Dòng 2', 'SON01 · Sơn lót')
    await waitFor(() => expect(within(card('Dòng 2')).getByTitle('Kho B · Lô B-DEC · HSD 20/12/2026 · còn 2')).toBeInTheDocument())
    await typeQty('Dòng 2', '2')
    // Line 1 now takes the whole row line 2 points at.
    await typeQty('Dòng 1', '3')
    expect(within(card('Dòng 2')).queryByRole('button', { name: 'Thêm lô' })).toBeNull()
  })

  it('issues CCDC by Mã quản lý at a warehouse, qty = count, with a Hạn trả', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await fillHeader()
    await chooseMaterial('Dòng 1', 'KHOAN · Máy khoan')
    expect(within(card('Dòng 1')).queryByRole('spinbutton', { name: 'Số lượng' })).toBeNull()
    await chooseOption('Kho', 'Kho A', card('Dòng 1'))
    expect(await optionTitles('Mã quản lý', card('Dòng 1'))).toEqual(['KH-01', 'KH-02'])
    await chooseOption('Mã quản lý', 'KH-01', card('Dòng 1'))
    await chooseOption('Mã quản lý', 'KH-02', card('Dòng 1'))
    expect(await screen.findByRole('group', { name: 'Dòng 1–2' })).toHaveTextContent('Số lượng: 2 Cái')
    expect(screen.getByLabelText('Hạn trả')).toBeInTheDocument()
    await save()
    const assetLine = (code: string) => ({
      materialId: KHOAN.id, qty: 1, warehouseId: KHO_A.id, locationId: null, batchId: null, assetId: `a:${code}`,
      expiredConfirmed: false, returnDueOn: null,
    })
    await waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({
      returnDueOn: null, lines: [assetLine('KH-01'), assetLine('KH-02')],
    })))
  })

  it('adds and removes lines', async () => {
    renderForm()
    await screen.findByRole('group', { name: 'Dòng 1' })
    await userEvent.click(screen.getByRole('button', { name: 'Thêm dòng' }))
    expect(await screen.findByRole('group', { name: 'Dòng 2' })).toBeInTheDocument()
    await userEvent.click(within(card('Dòng 2')).getByRole('button', { name: 'Xoá dòng' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Dòng 2' })).toBeNull())
  })
})

describe('IssueFormScreen editing (ISS-4, admin)', () => {
  let restore = () => {}
  beforeEach(() => {
    restore = setViewport(1280)
    role.value = 'admin'
    const left = { employeeId: 'e-left', profileId: null, name: 'Người đã nghỉ' }
    api.listIssues.mockResolvedValue([
      issue('i1', 'p:LDV', '2026-12-02', { issuer: ref(ME), receiver: left, usageLocationId: 'ul1', note: 'ca 2' }),
    ])
    api.listIssueLines.mockResolvedValue([
      issueLine('x1', 'i1', 1, SON.id, 2, { warehouseId: KHO_B.id, batchId: 'b-dec' }),
    ])
    // The issue took 2 of the 3: the row holds 1 now.
    api.listStock.mockResolvedValue([stockRow(SON.id, KHO_B.id, 1, { batchId: 'b-dec' })])
  })
  afterEach(() => restore())

  it('shows the lines with their own quantity back in stock and keeps a person no longer active', async () => {
    renderForm('/vat-tu/cap-phat/i1/sua')
    const line = await screen.findByRole('group', { name: 'Dòng 1' })
    expect(within(line).getByTitle(ROW_DEC)).toBeInTheDocument()
    expect(within(line).getByRole('spinbutton', { name: 'Số lượng' })).toHaveValue('2')
    expect(screen.getByTitle('Người đã nghỉ')).toBeInTheDocument()
    await typeQty('Dòng 1', '3')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => expect(api.editIssue).toHaveBeenCalledWith('i1', {
      projectId: 'p:LDV', issuedOn: '2026-12-02', requester: null, issuer: ref(ME),
      receiver: { employeeId: 'e-left', profileId: null, name: 'Người đã nghỉ' },
      usageLocationId: 'ul1', note: 'ca 2', returnDueOn: null, lines: [sonLine({ qty: 3 })],
    }))
    expect(await screen.findByText('Đã lưu thay đổi phiếu cấp phát: 1 dòng')).toBeInTheDocument()
    expect(await screen.findByTestId('where')).toHaveTextContent('/vat-tu/cap-phat')
  })

  it('sends a stored name-only person back as it is (R-KEEPNAME)', async () => {
    const gone = { employeeId: null, profileId: null, name: 'Người đã xoá' }
    api.listIssues.mockResolvedValue([issue('i1', 'p:LDV', '2026-12-02', { issuer: gone, receiver: gone })])
    renderForm('/vat-tu/cap-phat/i1/sua')
    await screen.findByRole('group', { name: 'Dòng 1' })
    await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => expect(api.editIssue).toHaveBeenCalledWith('i1', expect.objectContaining({ issuer: gone, receiver: gone })))
  })

  it('says up front that an issue whose asset came back cannot be edited (B20)', async () => {
    api.listIssueLines.mockResolvedValue([
      issueLine('x1', 'i1', 1, KHOAN.id, 1, { warehouseId: KHO_A.id, assetId: 'a:KH-01' }),
    ])
    // KH-01 was returned: in stock again.
    renderForm('/vat-tu/cap-phat/i1/sua')
    expect(await screen.findByText('Tài sản đã hoàn trả, huỷ phiếu trả trước')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu thay đổi' })).toBeNull()
  })

  it('says so when the issue does not exist', async () => {
    renderForm('/vat-tu/cap-phat/nope/sua')
    expect(await screen.findByText('Không tìm thấy phiếu cấp phát')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu thay đổi' })).toBeNull()
  })
})
