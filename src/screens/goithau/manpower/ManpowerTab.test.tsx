import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { CATEGORY_TONE } from '../../../components/categoryTone'
import {
  DAILY_RP, RP_DIRECT_HOURS, RP_MANPOWER, RP_MANPOWER_DAYS, RP_OVERTIME, RP_ROLES,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import type { DayKey, GtManpowerSheetData, GtManpowerSlice, GtPackage, GtShift } from '../../../domain/goithau/types'
import { expectLeft } from '../../../test/alignment'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { ManpowerTab } from './ManpowerTab'

const role = vi.hoisted(() => ({ value: 'contractor' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ loadManpowerSlice: vi.fn(), loadManpowerSheet: vi.fn(), saveManpowerSheet: vi.fn() }))
vi.mock('../../../lib/goithauApi/manpower', () => ({
  loadManpowerSlice: (p: string) => api.loadManpowerSlice(p),
  loadManpowerSheet: (p: string, d: string, s: string) => api.loadManpowerSheet(p, d, s),
  saveManpowerSheet: (input: unknown) => api.saveManpowerSheet(input),
}))
/** The chart card is its own lazy chunk with its own tests: here it only says it is there and what it was given. */
const chart = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))
vi.mock('./GtManpowerChartCard', () => ({
  default: (props: Record<string, unknown>) => {
    chart.props.push(props)
    return <section><h2>Nhân lực theo ngày</h2></section>
  },
}))

const PKG_ID = DAILY_RP.pkg.id
const SLICE: GtManpowerSlice = { roles: RP_ROLES, days: RP_MANPOWER_DAYS, hours: RP_DIRECT_HOURS }

function sheetOf(day: DayKey, shift: GtShift): GtManpowerSheetData {
  const rows = RP_MANPOWER.filter((r) => r.workDate === day && r.shift === shift)
    .map(({ roleId, itemId, headcount }) => ({ roleId, itemId, headcount }))
  const overtime = RP_OVERTIME.filter((o) => o.workDate === day && o.shift === shift)
    .map(({ itemId, hours }) => ({ itemId, hours }))
  return {
    sheet: rows.length + overtime.length === 0
      ? null
      : { packageId: PKG_ID, workDate: day, shift, note: '', updatedAt: `${day}T10:00:00Z`, updatedByName: 'Thợ TPP' },
    rows,
    overtime,
  }
}

function renderTab(pkg: GtPackage = DAILY_RP.pkg) {
  const data = { ...DAILY_RP, pkg }
  return renderApp(
    <MemoryRouter>
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
        <ManpowerTab />
      </GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

const cardOf = (title: string) => (screen.queryByRole('heading', { name: title })?.closest('section') ?? null) as HTMLElement | null
const logRows = () => [...(cardOf('Nhật ký nhân lực')?.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row') ?? [])]
const rowText = () => logRows().map((r) => [...r.querySelectorAll('td')].slice(0, 2).map((td) => td.textContent).join(' '))
const logFilters = () => screen.getByRole('search', { name: 'Bộ lọc nhật ký' }) as HTMLElement
const sections = () => [...document.querySelectorAll('section h2')].map((h) => h.textContent)
const updateButton = () => screen.queryByRole('button', { name: 'Cập nhật nhân lực' })
/** `a` comes before `b` in the document. */
const precedes = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
const missingCard = () => waitFor(() => cardOf('Chưa nhập nhân lực') ?? Promise.reject(new Error('no card')))

function setToday(day: DayKey) {
  vi.setSystemTime(new Date(`${day}T03:00:00Z`))
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  setToday('2026-12-12')
  role.value = 'contractor'
  chart.props = []
  localStorage.clear()
  api.loadManpowerSlice.mockReset().mockResolvedValue(SLICE)
  api.loadManpowerSheet.mockReset().mockImplementation((_p: string, d: DayKey, s: GtShift) => Promise.resolve(sheetOf(d, s)))
  api.saveManpowerSheet.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('ManpowerTab (R8-MP-1, GT-MP-2..4, GT-CALC-15)', () => {
  it('reads the tab\'s own slice of the package and says why it could not, under the chart', async () => {
    api.loadManpowerSlice.mockRejectedValue(new Error('Mất kết nối'))
    renderTab()
    expect(await screen.findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
    expect(api.loadManpowerSlice).toHaveBeenCalledWith(PKG_ID)
    expect(await screen.findByRole('heading', { name: 'Nhân lực theo ngày' })).toBeInTheDocument()
  })

  it('opens on the chart, every filter and the roles offered', async () => {
    renderTab()
    expect(await screen.findByRole('heading', { name: 'Nhân lực theo ngày' })).toBeInTheDocument()
    expect(chart.props.at(-1)).toMatchObject({ filters: ['item', 'shift', 'kind'], roleOptions: true })
    expectNoSpecIds()
  })

  describe('order (R8-MP-1)', () => {
    it.each([1512, 1024, 768, 390])('at %i px a contractor gets the chart, «Cập nhật nhân lực», then the missing days; no log', async (width) => {
      restore()
      restore = setViewport(width)
      renderTab()
      await missingCard()
      expect(sections()).toEqual(['Nhân lực theo ngày', 'Chưa nhập nhân lực'])
      const button = updateButton() as HTMLElement
      expect(button).toHaveClass('ant-btn-primary')
      const chartCard = cardOf('Nhân lực theo ngày') as HTMLElement
      expect(precedes(chartCard, button)).toBe(true)
      expect(precedes(button, cardOf('Chưa nhập nhân lực') as HTMLElement)).toBe(true)
      expect(cardOf('Nhập nhân lực')).toBeNull()
      expect(cardOf('Nhật ký nhân lực')).toBeNull()
      expect(button.style.width).toBe(width < 768 ? '100%' : '')
    })

    it.each([1512, 1024, 768])('at %i px the admin also gets the log, last', async (width) => {
      restore()
      restore = setViewport(width)
      role.value = 'admin'
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      expect(sections()).toEqual(['Nhân lực theo ngày', 'Chưa nhập nhân lực', 'Nhật ký nhân lực'])
      expect(updateButton()).toBeInTheDocument()
    })

    it('at 390 px a GS of an active package gets the button and the missing days, as a contractor does (R8-ROLE-2)', async () => {
      restore()
      restore = setViewport(390)
      role.value = 'gs'
      renderTab()
      await missingCard()
      expect(updateButton()).toBeInTheDocument()
      expect(cardOf('Nhật ký nhân lực')).toBeNull()
    })

    it.each<[string, Role, GtPackage['status']]>([
      ['a GS of a done package', 'gs', 'done'],
      ['viewer', 'viewer', 'active'],
      ['Thủ kho', 'storekeeper', 'active'],
      ['a contractor of a done package', 'contractor', 'done'],
    ])('at 390 px %s gets the chart only, and the tab reads no entry data', async (_name, r, status) => {
      restore()
      restore = setViewport(390)
      role.value = r
      renderTab({ ...DAILY_RP.pkg, status })
      expect(await screen.findByRole('heading', { name: 'Nhân lực theo ngày' })).toBeInTheDocument()
      expect(sections()).toEqual(['Nhân lực theo ngày'])
      expect(updateButton()).toBeNull()
      expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
      expect(api.loadManpowerSlice).not.toHaveBeenCalled()
    })
  })

  describe('«Cập nhật nhân lực»', () => {
    it('reveals the entry card on today\'s day shift, in place of the button', async () => {
      renderTab()
      await missingCard()
      expect(api.loadManpowerSheet).not.toHaveBeenCalled()
      await userEvent.click(updateButton() as HTMLElement)
      const entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-12', 'day'))
      expect(within(entry).getByLabelText('Ngày')).toHaveValue('12/12/2026')
      expect(updateButton()).toBeNull()
      expect(sections()).toEqual(['Nhân lực theo ngày', 'Nhập nhân lực', 'Chưa nhập nhân lực'])
    })

    it('«Đóng» hides the card again and brings the button back; reopening starts on today\'s day shift', async () => {
      renderTab()
      const missing = await missingCard()
      await userEvent.click(within(missing).getAllByRole('button', { name: 'Nhập nhân lực' })[0])
      let entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
      await waitFor(() => expect(within(entry).getByLabelText('Ngày')).toHaveValue('11/12/2026'))
      await userEvent.click(within(entry).getByRole('button', { name: 'Đóng' }))
      expect(cardOf('Nhập nhân lực')).toBeNull()
      await userEvent.click(updateButton() as HTMLElement)
      entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
      expect(within(entry).getByLabelText('Ngày')).toHaveValue('12/12/2026')
      expect(within(entry).getByText('Ca ngày')).toBeInTheDocument()
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenLastCalledWith(PKG_ID, '2026-12-12', 'day'))
    })

    it('reads the slice and the chart again after a save', async () => {
      renderTab()
      await missingCard()
      await userEvent.click(updateButton() as HTMLElement)
      const entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
      const refreshes = () => new Set(chart.props.map((p) => p.refreshKey)).size
      expect(refreshes()).toBe(1)
      await userEvent.type(await within(entry).findByRole('spinbutton', { name: 'Foreman' }), '2')
      await userEvent.click(within(entry).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(api.loadManpowerSlice).toHaveBeenCalledTimes(2))
      expect(refreshes()).toBe(2)
    })
  })

  describe('Chưa nhập nhân lực', () => {
    it('lists the days and leaves with progress but no manpower, newest first, for a writer', async () => {
      renderTab()
      const card = await missingCard()
      expect(within(card).getByTestId('key-facts')).toHaveTextContent('2 ngày')
      const rows = [...card.querySelectorAll('.ant-table-tbody > tr.ant-table-row')]
        .map((r) => [...r.querySelectorAll('td')].slice(0, 2).map((td) => td.textContent).join(' '))
      expect(rows).toEqual(['11/12/2026 1.2 Floor CD', '09/12/2026 1.2 Floor CD'])
      expectLeft(card.querySelectorAll('.ant-table-tbody > tr.ant-table-row td')[1])
    })

    it('opens the hidden entry card on the day shift of a missing day', async () => {
      renderTab()
      const card = await missingCard()
      const first = card.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row')[0]
      await userEvent.click(within(first).getByRole('button', { name: 'Nhập nhân lực' }))
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-11', 'day'))
      expect(api.loadManpowerSheet).toHaveBeenCalledTimes(1)
      expect(within(cardOf('Nhập nhân lực') as HTMLElement).getByLabelText('Ngày')).toHaveValue('11/12/2026')
    })

    it('shows the missing day\'s leaf even when «Hạng mục hiển thị» hides it', async () => {
      localStorage.setItem(`pp:gtMpLeaves:u1:${PKG_ID}`, JSON.stringify(['it-floor']))
      renderTab()
      const card = await missingCard()
      const first = card.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row')[0]
      await userEvent.click(within(first).getByRole('button', { name: 'Nhập nhân lực' }))
      const entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
      expect(await within(entry).findByRole('spinbutton', { name: 'Blaster · 1.2 Floor CD' })).toBeInTheDocument()
      expect(JSON.parse(localStorage.getItem(`pp:gtMpLeaves:u1:${PKG_ID}`) ?? '[]')).toEqual(['it-floor'])
    })

    it('offers no way in for a day the contractor\'s window has passed', async () => {
      setToday('2026-12-14')
      renderTab()
      const card = await missingCard()
      const rows = [...card.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row')]
      expect(within(rows[0]).getByRole('button', { name: 'Nhập nhân lực' })).toBeInTheDocument()
      expect(within(rows[1]).queryByRole('button', { name: 'Nhập nhân lực' })).toBeNull()
    })

    it('is not shown when every day with progress has manpower', async () => {
      api.loadManpowerSlice.mockResolvedValue({
        ...SLICE,
        hours: [...RP_DIRECT_HOURS, { packageId: PKG_ID, itemId: 'it-floor', workDate: '2026-12-09', hours: 8, otHours: 0 },
          { packageId: PKG_ID, itemId: 'it-floor', workDate: '2026-12-11', hours: 0, otHours: 2 }],
      })
      renderTab()
      await waitFor(() => expect(api.loadManpowerSlice).toHaveBeenCalled())
      await waitFor(() => expect(updateButton()).toBeInTheDocument())
      expect(cardOf('Chưa nhập nhân lực')).toBeNull()
    })

    it('offers no way into another sheet while a save is in flight', async () => {
      let finish: () => void = () => {}
      api.saveManpowerSheet.mockImplementation(() => new Promise<void>((r) => { finish = r }))
      role.value = 'admin'
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      await userEvent.click(updateButton() as HTMLElement)
      const entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
      await userEvent.type(await within(entry).findByRole('spinbutton', { name: 'Foreman' }), '2')
      await userEvent.click(within(entry).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Sửa nhân lực' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true))
      expect(screen.getAllByRole('button', { name: 'Nhập nhân lực' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true)
      finish()
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Sửa nhân lực' }).every((b) => !(b as HTMLButtonElement).disabled)).toBe(true))
      expect(screen.getAllByRole('button', { name: 'Nhập nhân lực' }).every((b) => !(b as HTMLButtonElement).disabled)).toBe(true)
    })
  })

  describe('Nhật ký nhân lực (admin only)', () => {
    beforeEach(() => {
      role.value = 'admin'
    })

    it('lists every saved (day, shift), newest day first and the day shift before the night shift', async () => {
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      expect(rowText()).toEqual([
        '11/12/2026 Ca ngày', '11/12/2026 Ca đêm', '10/12/2026 Ca ngày',
        '09/12/2026 Ca ngày', '09/12/2026 Ca đêm', '08/12/2026 Ca ngày',
      ])
      const headers = [...cardOf('Nhật ký nhân lực')!.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
      expect(headers).toEqual([
        'Ngày', 'Ca', 'Gián tiếp (người)', 'Giờ gián tiếp', 'Trực tiếp (người)', 'Giờ trực tiếp', 'Tăng ca (giờ)',
        'Tổng giờ', 'Người cập nhật', 'Ghi chú', 'Thao tác',
      ])
      const cells = [...logRows()[2].querySelectorAll('td')].map((td) => td.textContent)
      expect(cells.slice(2, 10)).toEqual(['3', '24,00', '15', '120,00', '30,00', '174,00', 'Thợ TPP', 'Tăng ca phun lớp 1'])
      expect([...logRows()[0].querySelectorAll('td')][9].textContent).toBe('-')
      expectLeft(logRows()[0].querySelectorAll('td')[8])
      expectLeft(logRows()[0].querySelectorAll('td')[9])
      // The shift is a badge of its own set.
      expect(within(logRows()[1]).getByText('Ca đêm')).toBeInTheDocument()
      expect(CATEGORY_TONE.gtShift).toEqual({ 'Ca ngày': 'info', 'Ca đêm': 'accent' })
      expect(cardOf('Nhật ký nhân lực')!.querySelector('.ant-pagination')).toBeNull()
      expectNoSpecIds()
    })

    it('filters by shift and by days from its own card header, as the filters change', async () => {
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      expect(cardOf('Nhật ký nhân lực')!.contains(logFilters())).toBe(true)
      await chooseOption('Ca', 'Ca đêm', logFilters())
      expect(rowText()).toEqual(['11/12/2026 Ca đêm', '09/12/2026 Ca đêm'])
      await chooseOption('Ca', 'Tất cả ca', logFilters())
      await userEvent.click(within(logFilters()).getByPlaceholderText('Từ ngày'))
      const cell = (day: string) => waitFor(() => {
        const td = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
        if (!td) throw new Error(day)
        return td
      })
      await userEvent.click(await cell('2026-12-09'))
      await userEvent.click(await cell('2026-12-10'))
      await waitFor(() => expect(rowText()).toEqual(['10/12/2026 Ca ngày', '09/12/2026 Ca ngày', '09/12/2026 Ca đêm']))
    })

    it('says so when nothing matches the filters', async () => {
      api.loadManpowerSlice.mockResolvedValue({ ...SLICE, days: RP_MANPOWER_DAYS.filter((d) => d.shift === 'day') })
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(4))
      await chooseOption('Ca', 'Ca đêm', logFilters())
      expect(await screen.findByText('Không có ngày phù hợp bộ lọc')).toBeInTheDocument()
    })

    it('says no day was entered yet, without filters', async () => {
      api.loadManpowerSlice.mockResolvedValue({ ...SLICE, days: [] })
      renderTab()
      expect(await screen.findByText('Chưa có ngày nào được nhập nhân lực')).toBeInTheDocument()
      expect(screen.queryByRole('search', { name: 'Bộ lọc nhật ký' })).toBeNull()
    })

    it('opens a row to its sheet per leaf: people, hours, OT', async () => {
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      await userEvent.click(within(logRows()[0]).getByRole('button', { name: 'Xem chi tiết' }))
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-11', 'day'))
      const detail = await screen.findByTestId('mp-detail')
      await waitFor(() => expect(detail.querySelectorAll('.ant-table-tbody > tr.ant-table-row')).toHaveLength(2))
      const lines = [...detail.querySelectorAll('.ant-table-tbody > tr.ant-table-row')]
        .map((r) => [...r.querySelectorAll('td')].map((td) => td.textContent))
      expect(lines).toEqual([
        ['1.1.1 Structure', '15', '120,00', '0,00'],
        ['1.1.2 Truss Row', '2', '16,00', '4,00'],
      ])
      const heads = [...detail.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
      expect(heads).toEqual(['Hạng mục', 'Người', 'Giờ', 'Tăng ca'])
      // Closed again.
      await userEvent.click(within(logRows()[0]).getByRole('button', { name: 'Xem chi tiết' }))
      await waitFor(() => expect(screen.queryByTestId('mp-detail')).not.toBeVisible())
      // Reading a sheet does not open the entry card.
      expect(cardOf('Nhập nhân lực')).toBeNull()
    })

    it('offers «Sửa nhân lực» on every day, which opens the hidden entry card on that sheet', async () => {
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      expect(logRows().every((r) => within(r).queryByRole('button', { name: 'Sửa nhân lực' }) !== null)).toBe(true)
      expect(cardOf('Nhập nhân lực')).toBeNull()
      await userEvent.click(within(logRows()[5]).getByRole('button', { name: 'Sửa nhân lực' }))
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-08', 'day'))
      const entry = cardOf('Nhập nhân lực') as HTMLElement
      expect(within(entry).getByLabelText('Ngày')).toHaveValue('08/12/2026')
      expect(within(entry).getByText('Ca ngày')).toBeInTheDocument()
      await waitFor(() => expect(within(entry).getByRole('spinbutton', { name: 'Blaster · 1.1.1 Structure' })).toHaveValue('10'))
      expect(updateButton()).toBeNull()
    })

    it('at 390 px puts the log filters in their own sheet', async () => {
      restore()
      restore = setViewport(390)
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      expect(within(logFilters()).getByRole('button', { name: 'Bộ lọc nhật ký' })).toBeInTheDocument()
      expect(within(logFilters()).queryByRole('combobox', { name: 'Ca' })).toBeNull()
    })
  })
})
