import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { CATEGORY_TONE } from '../../../components/categoryTone'
import {
  DAILY_RP, RP_ISSUES, RP_ITEMS, RP_MATERIALS, RP_PAINT_SYSTEMS, RP_RECEIPTS, RP_STOCK,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import { buildItemTree, itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtPackage, GtStockSlice } from '../../../domain/goithau/types'
import { expectLeft } from '../../../test/alignment'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { StockTab } from './StockTab'

const role = vi.hoisted(() => ({ value: 'contractor' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  loadStockSlice: vi.fn(), saveReceipt: vi.fn(), deleteReceipt: vi.fn(), saveIssue: vi.fn(), deleteIssue: vi.fn(),
  saveReceiptSlip: vi.fn(), saveIssueSlip: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/stock', () => ({
  loadStockSlice: (p: string) => api.loadStockSlice(p),
  saveReceipt: (input: unknown) => api.saveReceipt(input),
  deleteReceipt: (id: string) => api.deleteReceipt(id),
  saveIssue: (input: unknown) => api.saveIssue(input),
  deleteIssue: (id: string) => api.deleteIssue(id),
  saveReceiptSlip: (input: unknown) => api.saveReceiptSlip(input),
  saveIssueSlip: (input: unknown) => api.saveIssueSlip(input),
}))

const SLICE: GtStockSlice = {
  materials: RP_MATERIALS, systems: RP_PAINT_SYSTEMS, stock: RP_STOCK, receipts: RP_RECEIPTS, issues: RP_ISSUES,
}
/** A second Interzinc receipt (40 L): the first one (60 L) can go, 100 − 60 − 28 ≥ 0. */
const MORE_INTERZINC: GtStockSlice = {
  ...SLICE,
  receipts: [...RP_RECEIPTS, { ...RP_RECEIPTS[0], id: 'r-5', qty: 40, slipNo: 'PN-003' }],
  stock: RP_STOCK.map((r) => (r.materialId === 'm-01' ? { ...r, received: 100 } : r)),
}
const labels = new Map(leafNodes(buildItemTree(RP_ITEMS)).map((n) => [n.item.id, itemLabel(n)]))
const label = (id: string) => labels.get(id) as string

function Where() {
  const location = useLocation()
  return <div data-testid="where">{location.search}</div>
}

function renderTab(opts: { pkg?: GtPackage; url?: string } = {}) {
  const data = { ...DAILY_RP, pkg: opts.pkg ?? DAILY_RP.pkg }
  return renderApp(
    <MemoryRouter initialEntries={[opts.url ?? '/']}>
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
        <StockTab />
        <Where />
      </GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

const cardOf = (title: string) => (screen.queryByRole('heading', { name: title })?.closest('section') ?? null) as HTMLElement | null
/** A card's main table: the first one (a ledger's totals table follows it). */
const tableOf = (title: string) => cardOf(title)?.querySelector('.ant-table') ?? null
const rowsOf = (title: string) =>
  [...(tableOf(title)?.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row') ?? [])]
const cellsOf = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => (td.textContent ?? '').replace(/\s+/g, ' ').trim())
const headersOf = (title: string) =>
  [...(tableOf(title)?.querySelectorAll('.ant-table-thead th') ?? [])].map((th) => th.textContent)
/** The totals under a ledger (R8-VT-5): «Vật tư», «Tổng», «ĐVT» per material. */
const totalsOf = (title: string) => {
  const totals = within(cardOf(title) as HTMLElement).getByRole('region', { name: 'Tổng theo vật tư' })
  return {
    headers: [...totals.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent),
    rows: [...totals.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row')].map(cellsOf),
    bordered: totals.querySelector('.ant-table-bordered') !== null,
  }
}
const rowWith = (title: string, text: string) => rowsOf(title).find((r) => cellsOf(r).includes(text)) as HTMLElement
const filterBar = () => screen.getByRole('search') as HTMLElement

/**
 * Picks an option of the named Select inside `root`. Unlike `chooseOption`,
 * the option is looked up in every dropdown still shown: a select closed a
 * moment ago may still be leaving (jsdom ends no motion), later in the DOM.
 */
async function pick(name: string, option: string, root: HTMLElement) {
  await userEvent.click(within(root).getByRole('combobox', { name }))
  const el = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')]
      .flatMap((d) => [...d.querySelectorAll<HTMLElement>('.ant-select-item-option')])
      .find((o) => o.getAttribute('title') === option)
    if (!found) throw new Error(`no option ${option} in ${name}`)
    return found
  })
  await userEvent.click(el)
}

function setToday(day: DayKey) {
  vi.setSystemTime(new Date(`${day}T03:00:00Z`))
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  setToday('2026-12-12')
  role.value = 'contractor'
  api.loadStockSlice.mockReset().mockResolvedValue(SLICE)
  api.saveReceipt.mockReset().mockResolvedValue('r-new')
  api.deleteReceipt.mockReset().mockResolvedValue(undefined)
  api.saveIssue.mockReset().mockResolvedValue('i-new')
  api.deleteIssue.mockReset().mockResolvedValue(undefined)
  api.saveReceiptSlip.mockReset().mockResolvedValue({ slipId: 's-1', ids: ['r-new'] })
  api.saveIssueSlip.mockReset().mockResolvedValue({ slipId: 's-2', ids: ['i-new'] })
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('StockTab (GT-STK-1..6, GT-MAT-5)', () => {
  it('reads the tab\'s own slice of the package and says why it could not', async () => {
    api.loadStockSlice.mockRejectedValue(new Error('Mất kết nối'))
    renderTab()
    expect(await screen.findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
    expect(api.loadStockSlice).toHaveBeenCalledWith(DAILY_RP.pkg.id)
  })

  describe('sections (?muc=)', () => {
    it('opens on «Tổng hợp» and moves between the four sections through the address (R8-VT-1)', async () => {
      renderTab()
      expect(await screen.findByRole('heading', { name: 'Bảng vật tư' })).toBeInTheDocument()
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
        'Tổng hợp', 'Kiểm soát sơn', 'Sổ nhận', 'Sổ xuất',
      ])
      await userEvent.click(screen.getByRole('tab', { name: 'Kiểm soát sơn' }))
      expect(await screen.findByRole('heading', { name: 'Kiểm soát sơn' })).toBeInTheDocument()
      expect(screen.getByTestId('where')).toHaveTextContent('?muc=son')
      expect(screen.queryByRole('heading', { name: 'Bảng vật tư' })).toBeNull()
      await userEvent.click(screen.getByRole('tab', { name: 'Sổ nhận' }))
      expect(screen.getByTestId('where')).toHaveTextContent('?muc=nhan')
      expectNoSpecIds()
    })

    it.each([
      ['son', 'Kiểm soát sơn', 'Kiểm soát sơn'], ['nhan', 'Sổ nhận', 'Sổ nhận'], ['xuat', 'Sổ xuất', 'Sổ xuất'],
      ['tong-hop', 'Tổng hợp', 'Bảng vật tư'], ['thinner', 'Tổng hợp', 'Bảng vật tư'], ['khac', 'Tổng hợp', 'Bảng vật tư'],
      ['la', 'Tổng hợp', 'Bảng vật tư'],
    ])('?muc=%s opens «%s»', async (slug, tab, heading) => {
      renderTab({ url: `/?muc=${slug}` })
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
    })
  })

  describe('Tổng hợp = Bảng vật tư (R8-VT-2)', () => {
    it('shows a contractor every material in one bordered table, the effective plan only (AC-9)', async () => {
      renderTab()
      await waitFor(() => expect(rowsOf('Bảng vật tư').length).toBeGreaterThan(0))
      expect(headersOf('Bảng vật tư')).toEqual([
        'Tên vật tư', 'ĐVT', 'Nhóm vật tư', 'PMC dự kiến cấp', 'Đã nhận', '% đã nhận', 'Đã xuất', 'Tồn kho',
        'SL còn phải cấp', 'Trạng thái',
      ])
      expect(cardOf('Bảng vật tư')!.querySelector('.ant-table-bordered')).not.toBeNull()
      expect(screen.queryByText('Tính theo định mức')).toBeNull()
      expect(screen.queryByText('PMC chốt')).toBeNull()
      // Fixture areas: Interzinc plan ⌈32,6923 + 26,1538⌉ = 59, received 60 → over; SL còn phải cấp max(0, 59 − 60) = 0.
      expect(cellsOf(rowWith('Bảng vật tư', 'Interzinc 52E, Grey'))).toEqual([
        'Interzinc 52E, Grey', 'Lít', 'Sơn', '59', '60', '101,69%', '28', '32', '0', 'Nhận vượt dự kiến',
      ])
      expectLeft(rowWith('Bảng vật tư', 'Interzinc 52E, Grey').querySelectorAll('td')[0])
      expectLeft(rowWith('Bảng vật tư', 'Interzinc 52E, Grey').querySelectorAll('td')[1])
      // Paint, thinner, solvent and other materials in one list: 18 materials, 10 a page.
      expect(rowsOf('Bảng vật tư').map((r) => cellsOf(r)[0]).slice(0, 2)).toEqual(['Interzinc 52E, Grey', 'Intergard 475HS, Sliver Grey'])
      expect(rowsOf('Bảng vật tư')).toHaveLength(10)
      expect(cardOf('Bảng vật tư')!.querySelector('.ant-pagination')).not.toBeNull()
      expect(CATEGORY_TONE.gtReceiptStatus).toEqual({
        'Chưa nhận': 'off', 'Đang nhận': 'info', 'Đã nhận đủ': 'ok', 'Nhận vượt dự kiến': 'warn',
      })
    })

    it('gives the admin the computed and override columns before «PMC dự kiến cấp»', async () => {
      role.value = 'admin'
      renderTab()
      await waitFor(() => expect(rowsOf('Bảng vật tư').length).toBeGreaterThan(0))
      expect(headersOf('Bảng vật tư')).toEqual([
        'Tên vật tư', 'ĐVT', 'Nhóm vật tư', 'Tính theo định mức', 'PMC chốt', 'PMC dự kiến cấp', 'Đã nhận', '% đã nhận',
        'Đã xuất', 'Tồn kho', 'SL còn phải cấp', 'Trạng thái',
      ])
      expect(cellsOf(rowWith('Bảng vật tư', 'Interzinc 52E, Grey')).slice(3, 6)).toEqual(['59', '-', '59'])
    })

    it('fits the admin\'s twelve columns in a 1280 px card, narrow figures, a capped name; narrower scrolls', async () => {
      role.value = 'admin'
      renderTab()
      await waitFor(() => expect(rowsOf('Bảng vật tư').length).toBeGreaterThan(0))
      const card = cardOf('Bảng vật tư') as HTMLElement
      // The card's width, at least: it scrolls sideways only below what its columns need (a tablet), never clips.
      const table = card.querySelector('.ant-table-content table') as HTMLElement
      expect([table.style.width, table.style.minWidth]).toEqual(['auto', '100%'])
      const widths = [...card.querySelectorAll('colgroup col')].map((c) => (c as HTMLElement).style.width)
      expect(widths).toEqual(['', '64px', '96px', '104px', '104px', '104px', '96px', '84px', '96px', '96px', '104px', '150px'])
      const fixed = widths.slice(1).reduce((sum, w) => sum + Number.parseInt(w, 10), 0)
      // What is left of a 1280 px card for the name, which wraps to two lines and keeps the rest in its tooltip.
      expect(1280 - fixed).toBeGreaterThanOrEqual(160)
      const name = rowWith('Bảng vật tư', 'Interzinc 52E, Grey').querySelector('td div') as HTMLElement
      expect(name).toHaveAttribute('title', 'Interzinc 52E, Grey')
      expect(name).toHaveStyle({ overflow: 'hidden', whiteSpace: 'normal' })
      expect(card.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(0)
    })

    it('filters by group and by name as they change; SL còn phải cấp for every material; no plan → no status', async () => {
      api.loadStockSlice.mockResolvedValue({
        ...SLICE, materials: RP_MATERIALS.map((m) => (m.id === 'm-18' ? { ...m, planQty: null } : m)),
      })
      renderTab()
      await waitFor(() => expect(rowsOf('Bảng vật tư')).toHaveLength(10))
      await pick('Nhóm vật tư', 'Dung môi', filterBar())
      expect(rowsOf('Bảng vật tư').map((r) => cellsOf(r)[0])).toEqual(['Acetone'])
      expect(cellsOf(rowsOf('Bảng vật tư')[0])).toEqual([
        'Acetone', 'Lít', 'Dung môi', '3.000', '200', '6,67%', '50', '150', '2.800', 'Đang nhận',
      ])
      await pick('Nhóm vật tư', 'Khác', filterBar())
      expect(cellsOf(rowWith('Bảng vật tư', 'Garnet 20/40')).slice(-2)).toEqual(['120', 'Chưa nhận'])
      expect(cellsOf(rowWith('Bảng vật tư', 'Antiskid Aluminium')).slice(3)).toEqual(['-', '0', '-', '0', '0', '-', '-'])
      await pick('Nhóm vật tư', 'Tất cả nhóm', filterBar())
      await userEvent.type(within(filterBar()).getByRole('textbox', { name: 'Tìm vật tư' }), 'gta')
      await waitFor(() => expect(rowsOf('Bảng vật tư').map((r) => cellsOf(r)[0])).toEqual(['GTA220', 'GTA007', 'GTA713']))
    })
  })

  it('«Kiểm soát sơn»: bordered, per leaf × step with KL thi công and a leaf total; Structure Lớp 1 over by +7,06 % (R3-8, R8-VT-3)', async () => {
    renderTab({ url: '/?muc=son' })
    await waitFor(() => expect(rowsOf('Kiểm soát sơn').length).toBeGreaterThan(0))
    expect(headersOf('Kiểm soát sơn')).toEqual([
      'Hạng mục', 'Bước', 'Sơn', 'KL thi công (m²)', 'KL hoàn thành (m²)', 'Lượng cần (L)', 'Lý thuyết theo KL (L)',
      'Đã xuất (L)', 'LF lý thuyết', 'LF thực tế', 'Chênh lượng (L)', 'Đánh giá',
    ])
    expect(cardOf('Kiểm soát sơn')!.querySelector('.ant-table-bordered')).not.toBeNull()
    const s1 = cellsOf(rowsOf('Kiểm soát sơn')[0])
    expect(s1[0]).toBe(label('it-struct'))
    // Lớp 1 has a 25 % coefficient: 400 m² done → 100 m² built.
    expect(s1.slice(1, 5)).toEqual(['Lớp 1', 'Interzinc 52E, Grey', '100,00', '400,00'])
    expect(s1.slice(6)).toEqual(['26,154', '28', '50,00%', '53,30%', '+1,846 (+7,06%)', 'Vượt định mức'])
    // Structure has four steps with a system (Final has none), then its total, in bold, KL cells blank.
    const total = rowsOf('Kiểm soát sơn')[4]
    expect(cellsOf(total)[0]).toBe(`Cộng ${label('it-struct')}`)
    expect(cellsOf(total).slice(3, 5)).toEqual(['', ''])
    expect(cellsOf(total)[7]).toBe('28')
    // Its «LF lý thuyết»: 1 − Σ net ÷ Σ theoretical over the rows with a theoretical figure (LF 50 % and 45 % rows).
    expect(cellsOf(total)[8]).toBe('47,40%')
    expect(total.querySelector('td')).toHaveStyle({ fontWeight: '600' })
    expect(rowsOf('Kiểm soát sơn').map((r) => cellsOf(r)[0]).filter((t) => t.startsWith('Cộng'))).toEqual([
      `Cộng ${label('it-struct')}`, `Cộng ${label('it-truss')}`, `Cộng ${label('it-floor')}`,
    ])
    await pick('Hạng mục', label('it-floor'), filterBar())
    expect(rowsOf('Kiểm soát sơn')).toHaveLength(5)
    expect(CATEGORY_TONE.gtPaintStatus).toMatchObject({ 'Vượt định mức': 'danger', 'Trong định mức': 'ok' })
  })

  it('«Kiểm soát sơn» shows a negative actual LF when less was issued than the area done needs (R8-VT-3)', async () => {
    api.loadStockSlice.mockResolvedValue({ ...SLICE, issues: RP_ISSUES.map((i) => (i.id === 'i-1' ? { ...i, qty: 10 } : i)) })
    renderTab({ url: '/?muc=son' })
    await waitFor(() => expect(rowsOf('Kiểm soát sơn').length).toBeGreaterThan(0))
    expect(cellsOf(rowsOf('Kiểm soát sơn')[0]).slice(7, 10)).toEqual(['10', '50,00%', '-30,77%'])
    expect(cellsOf(rowsOf('Kiểm soát sơn')[4]).slice(7, 10)).toEqual(['10', '47,40%', '-30,77%'])
  })

  it('«Kiểm soát sơn» says so when no paint system is declared', async () => {
    api.loadStockSlice.mockResolvedValue({ ...SLICE, systems: [] })
    renderTab({ url: '/?muc=son' })
    expect(await screen.findByText('Chưa khai báo hệ sơn')).toBeInTheDocument()
  })

  it('«Thinner» sits right below «Kiểm soát sơn»: Floor CD GTA220 13 % against 10 % is within (R3-9); package rows last', async () => {
    renderTab({ url: '/?muc=son' })
    await waitFor(() => expect(rowsOf('Thinner').length).toBeGreaterThan(0))
    const paint = cardOf('Kiểm soát sơn') as HTMLElement
    const thinner = cardOf('Thinner') as HTMLElement
    expect(paint.compareDocumentPosition(thinner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(headersOf('Thinner')).toEqual([
      'Hạng mục', 'Thinner', 'Sơn đã xuất (L)', 'Thinner đã xuất (L)', 'Thinner / sơn thực tế (%)', 'Định mức (%)',
      'Chênh (điểm %)', 'Đánh giá',
    ])
    expect(rowsOf('Thinner').map(cellsOf)).toEqual([
      [label('it-struct'), 'GTA220', '28', '0', '0', '10', '−10,00 điểm', 'Dưới định mức thinner'],
      [label('it-floor'), 'GTA220', '100', '13', '13', '10', '+3,00 điểm', 'Trong định mức'],
      ['Cả gói', 'GTA220', '128', '13', '10,16', '10', '+0,16 điểm', 'Trong định mức'],
    ])
    // The «Hạng mục» filter applies to both tables; the package rows only under «Tất cả hạng mục».
    await pick('Hạng mục', label('it-floor'), filterBar())
    expect(rowsOf('Thinner').map((r) => cellsOf(r)[0])).toEqual([label('it-floor')])
    await pick('Hạng mục', 'Tất cả hạng mục', filterBar())
    expect(rowsOf('Thinner').map((r) => cellsOf(r)[0])).toEqual([label('it-struct'), label('it-floor'), 'Cả gói'])
    expect(CATEGORY_TONE.gtThinnerStatus).toMatchObject({ 'Vượt định mức thinner': 'danger', 'Trong định mức': 'ok' })
  })

  it('«Thinner» pages its rows like any list (UI-05)', async () => {
    const extra = ['it-struct', 'it-truss', 'it-floor'].flatMap((itemId) => ['m-14', 'm-15', 'm-16']
      .map((materialId) => ({ ...RP_ISSUES[2], id: `t-${itemId}-${materialId}`, itemId, materialId, qty: 1 })))
    api.loadStockSlice.mockResolvedValue({ ...SLICE, issues: extra })
    renderTab({ url: '/?muc=son' })
    // 9 leaf × thinner rows and 3 package rows: 10 on the first page.
    await waitFor(() => expect(rowsOf('Thinner')).toHaveLength(10))
    expect(cardOf('Thinner')!.querySelector('.ant-pagination')).not.toBeNull()
  })

  describe('Sổ nhận / Sổ xuất', () => {
    it('lists receipts newest first; a contractor edits none outside the window, the admin every one', async () => {
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(4))
      expect(headersOf('Sổ nhận')).toEqual([
        'Ngày nhận', 'Số phiếu', 'Vật tư', 'Số lượng', 'ĐVT', 'Ghi chú', 'Người nhập',
      ])
      expect(cellsOf(rowsOf('Sổ nhận')[0]).slice(0, 7)).toEqual([
        '08/12/2026', 'PN-001', 'Interzinc 52E, Grey', '60', 'Lít', '-', 'Thợ TPP',
      ])
      // 08/12 is before the window (12/12 − 3 days): no action for the contractor.
      expect(within(cardOf('Sổ nhận')!).queryByRole('button', { name: 'Sửa dòng phiếu nhận' })).toBeNull()
      expect(within(cardOf('Sổ nhận')!).queryByRole('button', { name: 'Xoá dòng phiếu nhận' })).toBeNull()
    })

    it('«Sổ nhận»: a multi-select «Vật tư» filter and per-material totals under the table (R8-VT-5)', async () => {
      api.loadStockSlice.mockResolvedValue({
        ...SLICE, receipts: [...RP_RECEIPTS, { ...RP_RECEIPTS[3], id: 'r-6', qty: 25.5, createdByName: null }],
      })
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(5))
      // A null name (an admin's line, R8-NAME) reads «-».
      expect(cellsOf(rowsOf('Sổ nhận').find((r) => cellsOf(r)[3] === '25,5') as HTMLElement)[6]).toBe('-')
      // Nothing chosen: one total per material present, in material order, title-less and bordered.
      expect(totalsOf('Sổ nhận')).toEqual({
        headers: ['Vật tư', 'Tổng', 'ĐVT'],
        rows: [
          ['Interzinc 52E, Grey', '60', 'Lít'], ['Intergard 251, Grey', '120', 'Lít'], ['Acetone', '225,5', 'Lít'],
          ['GTA220', '20', 'Lít'],
        ],
        bordered: true,
      })
      expect(within(filterBar()).getByText('Tất cả vật tư')).toBeInTheDocument()
      await pick('Vật tư', 'Acetone', filterBar())
      await pick('Vật tư', 'Garnet 20/40', filterBar())
      expect(within(filterBar()).getByText('2 vật tư')).toBeInTheDocument()
      expect(rowsOf('Sổ nhận').map((r) => cellsOf(r)[2])).toEqual(['Acetone', 'Acetone'])
      // A chosen material with no line totals 0.
      expect(totalsOf('Sổ nhận').rows).toEqual([['Acetone', '225,5', 'Lít'], ['Garnet 20/40', '0', 'Tấn']])
    })

    it('refuses before asking a delete that would take the stock below 0 (GT-STK-5)', async () => {
      role.value = 'admin'
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(4))
      // r-1: 60 L of Interzinc received, 28 L issued: without it the stock is −28.
      await userEvent.click(within(rowsOf('Sổ nhận')[0]).getByRole('button', { name: 'Xoá dòng phiếu nhận' }))
      expect(await screen.findByText('Không thể giảm phiếu nhận: tồn sẽ âm')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(api.deleteReceipt).not.toHaveBeenCalled()
    })

    it('lets the admin delete a receipt after the confirmation, then reads the slice again', async () => {
      role.value = 'admin'
      api.loadStockSlice.mockResolvedValue(MORE_INTERZINC)
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(5))
      await userEvent.click(within(rowsOf('Sổ nhận')[0]).getByRole('button', { name: 'Xoá dòng phiếu nhận' }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('Xoá dòng phiếu nhận ngày 08/12/2026?')).toBeInTheDocument()
      expect(within(dialog).getByText('Interzinc 52E, Grey: 60 Lít')).toBeInTheDocument()
      expect(within(dialog).getByText('Không hoàn tác được')).toBeInTheDocument()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá dòng phiếu nhận' }))
      await waitFor(() => expect(api.deleteReceipt).toHaveBeenCalledWith('r-1'))
      expect(await screen.findByText('Đã xoá dòng phiếu nhận')).toBeInTheDocument()
      await waitFor(() => expect(api.loadStockSlice).toHaveBeenCalledTimes(2))
    })

    it('shows the server\'s refusal of a delete as it is', async () => {
      role.value = 'admin'
      api.loadStockSlice.mockResolvedValue(MORE_INTERZINC)
      api.deleteReceipt.mockRejectedValue(new Error('Không tìm thấy phiếu nhận'))
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(5))
      await userEvent.click(within(rowsOf('Sổ nhận')[0]).getByRole('button', { name: 'Xoá dòng phiếu nhận' }))
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xoá dòng phiếu nhận' }))
      expect(await screen.findByText('Không tìm thấy phiếu nhận')).toBeInTheDocument()
    })

    it('lists issues with their slip number and hạng mục, no step column (R8-VT-5, CR5-14)', async () => {
      const slip = {
        ...RP_ISSUES[0], id: 'i-9', workDate: '2026-12-11', createdAt: '2026-12-11T06:00:00Z', slipId: 's-1', slipNo: 'PX-01',
        createdByName: null,
      }
      api.loadStockSlice.mockResolvedValue({ ...SLICE, issues: [...RP_ISSUES, slip] })
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(5))
      expect(headersOf('Sổ xuất')).toEqual([
        'Ngày xuất', 'Số phiếu', 'Hạng mục', 'Vật tư', 'Số lượng', 'ĐVT', 'Ghi chú', 'Người nhập', 'Thao tác',
      ])
      expect(rowsOf('Sổ xuất').map((r) => cellsOf(r).slice(0, 5))).toEqual([
        ['11/12/2026', 'PX-01', label('it-struct'), 'Interzinc 52E, Grey', '28'],
        ['10/12/2026', '-', 'Chung cả gói', 'Acetone', '50'],
        ['09/12/2026', '-', label('it-struct'), 'Interzinc 52E, Grey', '28'],
        ['09/12/2026', '-', label('it-floor'), 'Intergard 251, Grey', '100'],
        ['09/12/2026', '-', label('it-floor'), 'GTA220', '13'],
      ])
      expect(cellsOf(rowsOf('Sổ xuất')[0])[7]).toBe('-')
      expect(cellsOf(rowsOf('Sổ xuất')[1])[7]).toBe('Thợ TPP')
      expect(totalsOf('Sổ xuất').rows).toEqual([
        ['Interzinc 52E, Grey', '56', 'Lít'], ['Intergard 251, Grey', '100', 'Lít'], ['Acetone', '50', 'Lít'],
        ['GTA220', '13', 'Lít'],
      ])
      await pick('Hạng mục', 'Chung cả gói', filterBar())
      expect(rowsOf('Sổ xuất').map((r) => cellsOf(r)[3])).toEqual(['Acetone'])
      expect(totalsOf('Sổ xuất').rows).toEqual([['Acetone', '50', 'Lít']])
      await pick('Hạng mục', label('it-struct'), filterBar())
      await pick('Vật tư', 'Acetone', filterBar())
      expect(await screen.findByText('Không có phiếu xuất phù hợp bộ lọc')).toBeInTheDocument()
      expect(totalsOf('Sổ xuất').rows).toEqual([['Acetone', '0', 'Lít']])
    })

    it('offers a contractor edit and delete only on issues of the window\'s days (stored date)', async () => {
      setToday('2026-12-13')
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(4))
      const editable = rowsOf('Sổ xuất').filter((r) => within(r).queryByRole('button', { name: 'Sửa dòng phiếu xuất' }))
      expect(editable.map((r) => cellsOf(r)[0])).toEqual(['10/12/2026'])
      expect(within(editable[0]).getByRole('button', { name: 'Xoá dòng phiếu xuất' })).toBeInTheDocument()
    })

    it('says so when nothing was entered yet', async () => {
      api.loadStockSlice.mockResolvedValue({ ...SLICE, receipts: [], issues: [] })
      renderTab({ url: '/?muc=nhan' })
      expect(await screen.findByText('Chưa có phiếu nhận nào')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: 'Sổ xuất' }))
      expect(await screen.findByText('Chưa có phiếu xuất nào')).toBeInTheDocument()
    })
  })

  describe('writers and read-only roles', () => {
    it('gives a writer «Thêm phiếu nhận» and «Thêm phiếu xuất», opening the multi-line slips (R8-VT-4)', async () => {
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Thêm phiếu nhận' }))
      const receipt = await screen.findByRole('dialog', { name: 'Phiếu nhận' })
      expect(within(receipt).getByRole('button', { name: 'Thêm dòng' })).toBeInTheDocument()
      await userEvent.click(within(receipt).getByRole('button', { name: 'Huỷ' }))
      await userEvent.click(screen.getByRole('button', { name: 'Thêm phiếu xuất' }))
      const issue = await screen.findByRole('dialog', { name: 'Phiếu xuất' })
      expect(within(issue).getByRole('combobox', { name: 'Hạng mục' })).toBeInTheDocument()
    })

    it('reads the slice again after a slip is saved', async () => {
      renderTab({ url: '/?muc=nhan' })
      await userEvent.click(await screen.findByRole('button', { name: 'Thêm phiếu nhận' }))
      const dialog = await screen.findByRole('dialog', { name: 'Phiếu nhận' })
      await pick('Vật tư dòng 1', 'Acetone (Lít)', dialog)
      await userEvent.type(within(dialog).getByRole('spinbutton', { name: 'Số lượng dòng 1' }), '5')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveReceiptSlip).toHaveBeenCalledWith(expect.objectContaining({
        packageId: DAILY_RP.pkg.id, lines: [{ materialId: 'm-13', qty: 5 }],
      })))
      await waitFor(() => expect(api.loadStockSlice).toHaveBeenCalledTimes(2))
    })

    it('opens a stored issue in its edit form and reads the slice again after a save', async () => {
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(4))
      await userEvent.click(within(rowsOf('Sổ xuất')[0]).getByRole('button', { name: 'Sửa dòng phiếu xuất' }))
      const dialog = await screen.findByRole('dialog', { name: 'Sửa dòng phiếu xuất' })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveIssue).toHaveBeenCalledWith(expect.objectContaining({ id: 'i-4', qty: 50 })))
      await waitFor(() => expect(api.loadStockSlice).toHaveBeenCalledTimes(2))
    })

    it('gives a GS of an active package «Thêm phiếu nhận» and «Thêm phiếu xuất» (R8-ROLE-2)', async () => {
      role.value = 'gs'
      renderTab()
      expect(await screen.findByRole('button', { name: 'Thêm phiếu nhận' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Thêm phiếu xuất' })).toBeInTheDocument()
    })

    it.each<[string, Role, GtPackage['status']]>([
      ['a GS of a done package', 'gs', 'done'], ['a viewer', 'viewer', 'active'], ['Thủ kho', 'storekeeper', 'active'],
      ['a contractor of a done package', 'contractor', 'done'],
    ])('%s reads every section with no write control', async (_name, r, status) => {
      role.value = r
      renderTab({ pkg: { ...DAILY_RP.pkg, status }, url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(4))
      expect(screen.queryByRole('button', { name: 'Thêm phiếu nhận' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Thêm phiếu xuất' })).toBeNull()
      expect(headersOf('Sổ xuất')).not.toContain('Thao tác')
      expect(within(cardOf('Sổ xuất')!).queryAllByRole('button').filter((b) => /phiếu/.test(b.getAttribute('aria-label') ?? ''))).toEqual([])
      await userEvent.click(screen.getByRole('tab', { name: 'Sổ nhận' }))
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(4))
      expect(headersOf('Sổ nhận')).not.toContain('Thao tác')
    })

    it('at 390 px: the two adds as a full-width pair, one narrow fixed column, the form in a bottom drawer', async () => {
      restore()
      restore = setViewport(390)
      renderTab()
      const add = await screen.findByRole('button', { name: 'Thêm phiếu nhận' })
      expect(add).toHaveStyle({ width: '100%' })
      expect(screen.getByRole('button', { name: 'Thêm phiếu xuất' })).toHaveStyle({ width: '100%' })
      await waitFor(() => expect(rowsOf('Bảng vật tư').length).toBeGreaterThan(0))
      for (const row of rowsOf('Bảng vật tư')) expect(row.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(1)
      const name = rowsOf('Bảng vật tư')[0].querySelector('td.ant-table-cell-fix-left span') as HTMLElement
      expect(name).toHaveAttribute('title', 'Interzinc 52E, Grey')
      expect(name).toHaveStyle({ maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
      const summary = cardOf('Bảng vật tư') as HTMLElement
      expect((summary.querySelector('.ant-table-content table') as HTMLElement).style.width).toBe('max-content')
      expect([...summary.querySelectorAll('colgroup col')].filter((c) => (c as HTMLElement).style.width !== '')).toEqual([])
      await userEvent.click(add)
      await waitFor(() => expect(document.querySelector('.ant-drawer-bottom .ant-drawer-title')).toHaveTextContent('Phiếu nhận'))
      expect(document.querySelector('.ant-modal')).toBeNull()
    })

    it('at 390 px a writer\'s log keeps one fixed column: the actions scroll with the row', async () => {
      restore()
      restore = setViewport(390)
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(4))
      expect(within(rowsOf('Sổ xuất')[0]).getByRole('button', { name: 'Sửa dòng phiếu xuất' })).toBeInTheDocument()
      for (const row of rowsOf('Sổ xuất')) {
        expect(row.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(1)
        expect(row.querySelectorAll('td.ant-table-cell-fix-right')).toHaveLength(0)
      }
    })
  })
})
