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
}))
vi.mock('../../../lib/goithauApi/stock', () => ({
  loadStockSlice: (p: string) => api.loadStockSlice(p),
  saveReceipt: (input: unknown) => api.saveReceipt(input),
  deleteReceipt: (id: string) => api.deleteReceipt(id),
  saveIssue: (input: unknown) => api.saveIssue(input),
  deleteIssue: (id: string) => api.deleteIssue(id),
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
const rowsOf = (title: string) =>
  [...(cardOf(title)?.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row') ?? [])]
const cellsOf = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => (td.textContent ?? '').replace(/\s+/g, ' ').trim())
const headersOf = (title: string) =>
  [...(cardOf(title)?.querySelectorAll('.ant-table-thead th') ?? [])].map((th) => th.textContent)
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
    it('opens on «Tổng hợp» and moves between the six sections through the address', async () => {
      renderTab()
      expect(await screen.findByRole('heading', { name: 'Tổng hợp' })).toBeInTheDocument()
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
        'Tổng hợp', 'Kiểm soát sơn', 'Thinner', 'Vật tư khác', 'Sổ nhận', 'Sổ xuất',
      ])
      await userEvent.click(screen.getByRole('tab', { name: 'Thinner' }))
      expect(await screen.findByRole('heading', { name: 'Thinner' })).toBeInTheDocument()
      expect(screen.getByTestId('where')).toHaveTextContent('?muc=thinner')
      expect(screen.queryByRole('heading', { name: 'Tổng hợp' })).toBeNull()
      await userEvent.click(screen.getByRole('tab', { name: 'Sổ nhận' }))
      expect(screen.getByTestId('where')).toHaveTextContent('?muc=nhan')
      expectNoSpecIds()
    })

    it.each([
      ['son', 'Kiểm soát sơn'], ['thinner', 'Thinner'], ['khac', 'Vật tư khác'], ['nhan', 'Sổ nhận'], ['xuat', 'Sổ xuất'],
      ['tong-hop', 'Tổng hợp'], ['la', 'Tổng hợp'],
    ])('?muc=%s opens «%s»', async (slug, title) => {
      renderTab({ url: `/?muc=${slug}` })
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: title })).toHaveAttribute('aria-selected', 'true')
    })
  })

  describe('Tổng hợp', () => {
    it('shows a contractor the effective plan only (AC-9) with the receipt status', async () => {
      renderTab()
      await waitFor(() => expect(rowsOf('Tổng hợp').length).toBeGreaterThan(0))
      expect(headersOf('Tổng hợp')).toEqual([
        'Vật tư', 'ĐVT', 'Nhóm', 'PMC dự kiến cấp', 'Đã nhận', '% nhận', 'Đã xuất', 'Tồn kho', 'Còn phải cấp', 'Trạng thái',
      ])
      expect(screen.queryByText('Tính theo định mức')).toBeNull()
      expect(screen.queryByText('PMC chốt')).toBeNull()
      // Fixture areas: Interzinc plan ⌈32,6923 + 26,1538⌉ = 59, received 60 → over.
      expect(cellsOf(rowWith('Tổng hợp', 'Interzinc 52E, Grey'))).toEqual([
        'Interzinc 52E, Grey', 'Lít', 'Sơn', '59', '60', '101,69%', '28', '32', '0', 'Nhận vượt dự kiến',
      ])
      expectLeft(rowWith('Tổng hợp', 'Interzinc 52E, Grey').querySelectorAll('td')[0])
      expectLeft(rowWith('Tổng hợp', 'Interzinc 52E, Grey').querySelectorAll('td')[1])
      expect(CATEGORY_TONE.gtReceiptStatus).toEqual({
        'Chưa nhận': 'off', 'Đang nhận': 'info', 'Đã nhận đủ': 'ok', 'Nhận vượt dự kiến': 'warn',
      })
    })

    it('gives the admin the computed and override columns too', async () => {
      role.value = 'admin'
      renderTab()
      await waitFor(() => expect(rowsOf('Tổng hợp').length).toBeGreaterThan(0))
      expect(headersOf('Tổng hợp')).toEqual([
        'Vật tư', 'ĐVT', 'Nhóm', 'Tính theo định mức', 'PMC chốt', 'PMC dự kiến cấp', 'Đã nhận', '% nhận', 'Đã xuất',
        'Tồn kho', 'Còn phải cấp', 'Trạng thái',
      ])
      expect(cellsOf(rowWith('Tổng hợp', 'Interzinc 52E, Grey')).slice(3, 6)).toEqual(['59', '-', '59'])
    })

    it('fits the admin\'s twelve columns in a 1280 px card, narrow figures, a capped name; narrower scrolls', async () => {
      role.value = 'admin'
      renderTab()
      await waitFor(() => expect(rowsOf('Tổng hợp').length).toBeGreaterThan(0))
      const card = cardOf('Tổng hợp') as HTMLElement
      // The card's width, at least: it scrolls sideways only below what its columns need (a tablet), never clips.
      const table = card.querySelector('.ant-table-content table') as HTMLElement
      expect([table.style.width, table.style.minWidth]).toEqual(['auto', '100%'])
      const widths = [...card.querySelectorAll('colgroup col')].map((c) => (c as HTMLElement).style.width)
      expect(widths).toEqual(['', '64px', '96px', '104px', '104px', '104px', '96px', '84px', '96px', '96px', '104px', '150px'])
      const fixed = widths.slice(1).reduce((sum, w) => sum + Number.parseInt(w, 10), 0)
      // What is left of a 1280 px card for the name, which wraps to two lines and keeps the rest in its tooltip.
      expect(1280 - fixed).toBeGreaterThanOrEqual(160)
      const name = rowWith('Tổng hợp', 'Interzinc 52E, Grey').querySelector('td div') as HTMLElement
      expect(name).toHaveAttribute('title', 'Interzinc 52E, Grey')
      expect(name).toHaveStyle({ overflow: 'hidden', whiteSpace: 'normal' })
      expect(card.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(0)
    })

    it('filters by group and by name as they change; no plan → no status', async () => {
      api.loadStockSlice.mockResolvedValue({
        ...SLICE, materials: RP_MATERIALS.map((m) => (m.id === 'm-18' ? { ...m, planQty: null } : m)),
      })
      renderTab()
      await waitFor(() => expect(rowsOf('Tổng hợp')).toHaveLength(10))
      await pick('Nhóm', 'Dung môi', filterBar())
      expect(rowsOf('Tổng hợp').map((r) => cellsOf(r)[0])).toEqual(['Acetone'])
      expect(cellsOf(rowsOf('Tổng hợp')[0])).toEqual([
        'Acetone', 'Lít', 'Dung môi', '3.000', '200', '6,67%', '50', '150', '2.800', 'Đang nhận',
      ])
      await pick('Nhóm', 'Khác', filterBar())
      expect(cellsOf(rowWith('Tổng hợp', 'Garnet 20/40')).at(-1)).toBe('Chưa nhận')
      expect(cellsOf(rowWith('Tổng hợp', 'Antiskid Aluminium')).slice(3)).toEqual(['-', '0', '-', '0', '0', '-', '-'])
      await pick('Nhóm', 'Tất cả nhóm', filterBar())
      await userEvent.type(within(filterBar()).getByRole('textbox', { name: 'Tìm vật tư' }), 'gta')
      await waitFor(() => expect(rowsOf('Tổng hợp').map((r) => cellsOf(r)[0])).toEqual(['GTA220', 'GTA007', 'GTA713']))
    })
  })

  it('«Kiểm soát sơn»: per leaf × step with a leaf total; Structure Lớp 1 over by +7,06 % (R3-8)', async () => {
    renderTab({ url: '/?muc=son' })
    await waitFor(() => expect(rowsOf('Kiểm soát sơn').length).toBeGreaterThan(0))
    expect(headersOf('Kiểm soát sơn')).toEqual([
      'Hạng mục', 'Bước', 'Sơn', 'KL hoàn thành (m²)', 'Lượng cần (L)', 'Lý thuyết theo KL (L)', 'Đã xuất (L)',
      'LF lý thuyết', 'LF thực tế', 'Chênh lượng (L)', 'Đánh giá',
    ])
    const s1 = cellsOf(rowsOf('Kiểm soát sơn')[0])
    expect(s1[0]).toBe(label('it-struct'))
    expect(s1.slice(1, 4)).toEqual(['Lớp 1', 'Interzinc 52E, Grey', '400,00'])
    expect(s1.slice(5)).toEqual(['26,154', '28', '50,00%', '53,30%', '+1,846 (+7,06%)', 'Vượt định mức'])
    // Structure has four steps with a system (Final has none), then its total, in bold.
    const total = rowsOf('Kiểm soát sơn')[4]
    expect(cellsOf(total)[0]).toBe(`Cộng ${label('it-struct')}`)
    expect(cellsOf(total)[6]).toBe('28')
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
    expect(cellsOf(rowsOf('Kiểm soát sơn')[0]).slice(6, 9)).toEqual(['10', '50,00%', '-30,77%'])
    expect(cellsOf(rowsOf('Kiểm soát sơn')[4]).slice(6, 9)).toEqual(['10', '', '-30,77%'])
  })

  it('«Kiểm soát sơn» says so when no paint system is declared', async () => {
    api.loadStockSlice.mockResolvedValue({ ...SLICE, systems: [] })
    renderTab({ url: '/?muc=son' })
    expect(await screen.findByText('Chưa khai báo hệ sơn')).toBeInTheDocument()
  })

  it('«Thinner»: Floor CD GTA220 13 % against 10 % is within (R3-9); package rows last', async () => {
    renderTab({ url: '/?muc=thinner' })
    await waitFor(() => expect(rowsOf('Thinner').length).toBeGreaterThan(0))
    expect(headersOf('Thinner')).toEqual([
      'Hạng mục', 'Thinner', 'Sơn đã xuất (L)', 'Thinner đã xuất (L)', 'Thinner / sơn thực tế (%)', 'Định mức (%)',
      'Chênh (điểm %)', 'Đánh giá',
    ])
    expect(rowsOf('Thinner').map(cellsOf)).toEqual([
      [label('it-struct'), 'GTA220', '28', '0', '0', '10', '−10,00 điểm', 'Dưới định mức thinner'],
      [label('it-floor'), 'GTA220', '100', '13', '13', '10', '+3,00 điểm', 'Trong định mức'],
      ['Cả gói', 'GTA220', '128', '13', '10,16', '10', '+0,16 điểm', 'Trong định mức'],
    ])
    expect(CATEGORY_TONE.gtThinnerStatus).toMatchObject({ 'Vượt định mức thinner': 'danger', 'Trong định mức': 'ok' })
  })

  it('«Thinner» pages its rows like any list (UI-05)', async () => {
    const extra = ['it-struct', 'it-truss', 'it-floor'].flatMap((itemId) => ['m-14', 'm-15', 'm-16']
      .map((materialId) => ({ ...RP_ISSUES[2], id: `t-${itemId}-${materialId}`, itemId, materialId, qty: 1 })))
    api.loadStockSlice.mockResolvedValue({ ...SLICE, issues: extra })
    renderTab({ url: '/?muc=thinner' })
    // 9 leaf × thinner rows and 3 package rows: 10 on the first page.
    await waitFor(() => expect(rowsOf('Thinner')).toHaveLength(10))
    expect(cardOf('Thinner')!.querySelector('.ant-pagination')).not.toBeNull()
  })

  it('«Vật tư khác»: solvents, other materials and paints no system computes, plan against issued', async () => {
    renderTab({ url: '/?muc=khac' })
    await waitFor(() => expect(rowsOf('Vật tư khác').length).toBeGreaterThan(0))
    expect(headersOf('Vật tư khác')).toEqual(['Vật tư', 'ĐVT', 'Nhóm', 'Kế hoạch', 'Đã xuất', 'Còn lại', '% đã xuất'])
    expect(rowsOf('Vật tư khác').map((r) => cellsOf(r)[0])).toEqual([
      'Interbond 2340UPC, Pink', 'Interbond 2340UPC, White Ral 9003', 'Interthane 990, White Ral 9003',
      'Interthane 990 – Signal Green RAL 6032', 'Acetone', 'Garnet 20/40', 'Antiskid Aluminium',
    ])
    expect(cellsOf(rowWith('Vật tư khác', 'Acetone'))).toEqual(['Acetone', 'Lít', 'Dung môi', '3.000', '50', '2.950', '1,67%'])
  })

  describe('Sổ nhận / Sổ xuất', () => {
    it('lists receipts newest first; a contractor edits none outside the window, the admin every one', async () => {
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(4))
      expect(headersOf('Sổ nhận')).toEqual([
        'Ngày nhận', 'Vật tư', 'Số lượng', 'ĐVT', 'Số phiếu', 'Ghi chú', 'Người nhập',
      ])
      expect(cellsOf(rowsOf('Sổ nhận')[0]).slice(0, 7)).toEqual([
        '08/12/2026', 'Interzinc 52E, Grey', '60', 'Lít', 'PN-001', '-', 'Thợ TPP',
      ])
      // 08/12 is before the window (12/12 − 3 days): no action for the contractor.
      expect(within(cardOf('Sổ nhận')!).queryByRole('button', { name: 'Sửa phiếu nhận' })).toBeNull()
      expect(within(cardOf('Sổ nhận')!).queryByRole('button', { name: 'Xoá phiếu nhận' })).toBeNull()
    })

    it('refuses before asking a delete that would take the stock below 0 (GT-STK-5)', async () => {
      role.value = 'admin'
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(4))
      // r-1: 60 L of Interzinc received, 28 L issued: without it the stock is −28.
      await userEvent.click(within(rowsOf('Sổ nhận')[0]).getByRole('button', { name: 'Xoá phiếu nhận' }))
      expect(await screen.findByText('Không thể giảm phiếu nhận: tồn sẽ âm')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(api.deleteReceipt).not.toHaveBeenCalled()
    })

    it('lets the admin delete a receipt after the confirmation, then reads the slice again', async () => {
      role.value = 'admin'
      api.loadStockSlice.mockResolvedValue(MORE_INTERZINC)
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(5))
      await userEvent.click(within(rowsOf('Sổ nhận')[0]).getByRole('button', { name: 'Xoá phiếu nhận' }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('Xoá phiếu nhận ngày 08/12/2026?')).toBeInTheDocument()
      expect(within(dialog).getByText('Interzinc 52E, Grey: 60 Lít')).toBeInTheDocument()
      expect(within(dialog).getByText('Không hoàn tác được')).toBeInTheDocument()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Xoá phiếu nhận' }))
      await waitFor(() => expect(api.deleteReceipt).toHaveBeenCalledWith('r-1'))
      expect(await screen.findByText('Đã xoá phiếu nhận')).toBeInTheDocument()
      await waitFor(() => expect(api.loadStockSlice).toHaveBeenCalledTimes(2))
    })

    it('shows the server\'s refusal of a delete as it is', async () => {
      role.value = 'admin'
      api.loadStockSlice.mockResolvedValue(MORE_INTERZINC)
      api.deleteReceipt.mockRejectedValue(new Error('Không tìm thấy phiếu nhận'))
      renderTab({ url: '/?muc=nhan' })
      await waitFor(() => expect(rowsOf('Sổ nhận')).toHaveLength(5))
      await userEvent.click(within(rowsOf('Sổ nhận')[0]).getByRole('button', { name: 'Xoá phiếu nhận' }))
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xoá phiếu nhận' }))
      expect(await screen.findByText('Không tìm thấy phiếu nhận')).toBeInTheDocument()
    })

    it('lists issues with their target and step; «Chưa rõ lớp» for a system paint without one (AM3-11)', async () => {
      const orphan = { ...RP_ISSUES[0], id: 'i-9', stepId: null, workDate: '2026-12-11', createdAt: '2026-12-11T06:00:00Z' }
      api.loadStockSlice.mockResolvedValue({ ...SLICE, issues: [...RP_ISSUES, orphan] })
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(5))
      expect(headersOf('Sổ xuất')).toEqual([
        'Ngày xuất', 'Nơi dùng', 'Bước', 'Vật tư', 'Số lượng', 'ĐVT', 'Ghi chú', 'Người nhập', 'Thao tác',
      ])
      expect(rowsOf('Sổ xuất').map((r) => cellsOf(r).slice(0, 5))).toEqual([
        ['11/12/2026', label('it-struct'), 'Chưa rõ lớp', 'Interzinc 52E, Grey', '28'],
        ['10/12/2026', 'Chung cả gói', '-', 'Acetone', '50'],
        ['09/12/2026', label('it-struct'), 'Lớp 1', 'Interzinc 52E, Grey', '28'],
        ['09/12/2026', label('it-floor'), 'Lớp 1', 'Intergard 251, Grey', '100'],
        ['09/12/2026', label('it-floor'), '-', 'GTA220', '13'],
      ])
      await pick('Nơi dùng', 'Chung cả gói', filterBar())
      expect(rowsOf('Sổ xuất').map((r) => cellsOf(r)[3])).toEqual(['Acetone'])
      await pick('Nơi dùng', label('it-struct'), filterBar())
      await pick('Vật tư', 'Acetone', filterBar())
      expect(await screen.findByText('Không có phiếu xuất phù hợp bộ lọc')).toBeInTheDocument()
    })

    it('offers a contractor edit and delete only on issues of the window\'s days (stored date)', async () => {
      setToday('2026-12-13')
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(4))
      const editable = rowsOf('Sổ xuất').filter((r) => within(r).queryByRole('button', { name: 'Sửa phiếu xuất' }))
      expect(editable.map((r) => cellsOf(r)[0])).toEqual(['10/12/2026'])
      expect(within(editable[0]).getByRole('button', { name: 'Xoá phiếu xuất' })).toBeInTheDocument()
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
    it('gives a writer «Thêm phiếu nhận» and «Thêm phiếu xuất», opening their forms', async () => {
      renderTab()
      await userEvent.click(await screen.findByRole('button', { name: 'Thêm phiếu nhận' }))
      expect(await screen.findByRole('dialog', { name: 'Thêm phiếu nhận' })).toBeInTheDocument()
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Thêm phiếu nhận' })).getByRole('button', { name: 'Huỷ' }))
      await userEvent.click(screen.getByRole('button', { name: 'Thêm phiếu xuất' }))
      expect(await screen.findByRole('dialog', { name: 'Thêm phiếu xuất' })).toBeInTheDocument()
    })

    it('opens a stored issue in its edit form and reads the slice again after a save', async () => {
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(4))
      await userEvent.click(within(rowsOf('Sổ xuất')[0]).getByRole('button', { name: 'Sửa phiếu xuất' }))
      const dialog = await screen.findByRole('dialog', { name: 'Sửa phiếu xuất' })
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
      await waitFor(() => expect(rowsOf('Tổng hợp').length).toBeGreaterThan(0))
      for (const row of rowsOf('Tổng hợp')) expect(row.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(1)
      const name = rowsOf('Tổng hợp')[0].querySelector('td.ant-table-cell-fix-left span') as HTMLElement
      expect(name).toHaveAttribute('title', 'Interzinc 52E, Grey')
      expect(name).toHaveStyle({ maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
      const summary = cardOf('Tổng hợp') as HTMLElement
      expect((summary.querySelector('.ant-table-content table') as HTMLElement).style.width).toBe('max-content')
      expect([...summary.querySelectorAll('colgroup col')].filter((c) => (c as HTMLElement).style.width !== '')).toEqual([])
      await userEvent.click(add)
      await waitFor(() => expect(document.querySelector('.ant-drawer-bottom .ant-drawer-title')).toHaveTextContent('Thêm phiếu nhận'))
      expect(document.querySelector('.ant-modal')).toBeNull()
    })

    it('at 390 px a writer\'s log keeps one fixed column: the actions scroll with the row', async () => {
      restore()
      restore = setViewport(390)
      renderTab({ url: '/?muc=xuat' })
      await waitFor(() => expect(rowsOf('Sổ xuất')).toHaveLength(4))
      expect(within(rowsOf('Sổ xuất')[0]).getByRole('button', { name: 'Sửa phiếu xuất' })).toBeInTheDocument()
      for (const row of rowsOf('Sổ xuất')) {
        expect(row.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(1)
        expect(row.querySelectorAll('td.ant-table-cell-fix-right')).toHaveLength(0)
      }
    })
  })
})
