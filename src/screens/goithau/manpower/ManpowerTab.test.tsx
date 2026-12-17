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
const filterBar = () => screen.getByRole('search') as HTMLElement

function setToday(day: DayKey) {
  vi.setSystemTime(new Date(`${day}T03:00:00Z`))
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  setToday('2026-12-12')
  role.value = 'contractor'
  api.loadManpowerSlice.mockReset().mockResolvedValue(SLICE)
  api.loadManpowerSheet.mockReset().mockImplementation((_p: string, d: DayKey, s: GtShift) => Promise.resolve(sheetOf(d, s)))
  api.saveManpowerSheet.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('ManpowerTab (GT-MP-2..4, GT-CALC-15)', () => {
  it('reads the tab\'s own slice of the package and says why it could not', async () => {
    api.loadManpowerSlice.mockRejectedValue(new Error('Mất kết nối'))
    renderTab()
    expect(await screen.findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
    expect(api.loadManpowerSlice).toHaveBeenCalledWith(PKG_ID)
  })

  describe('Nhật ký nhân lực', () => {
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

    it('filters by shift and by days as the filters change', async () => {
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      await chooseOption('Ca', 'Ca đêm', filterBar())
      expect(rowText()).toEqual(['11/12/2026 Ca đêm', '09/12/2026 Ca đêm'])
      await chooseOption('Ca', 'Tất cả ca', filterBar())
      await userEvent.click(within(filterBar()).getByPlaceholderText('Từ ngày'))
      const cell = (day: string) => waitFor(() => {
        const td = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
        if (!td) throw new Error(day)
        return td
      })
      await userEvent.click(await cell('2026-12-09'))
      await userEvent.click(await cell('2026-12-10'))
      await waitFor(() => expect(rowText()).toEqual(['10/12/2026 Ca ngày', '09/12/2026 Ca ngày', '09/12/2026 Ca đêm']))
    })

    it('says so when nothing matches the filters, and when nothing was ever entered', async () => {
      api.loadManpowerSlice.mockResolvedValue({ ...SLICE, days: RP_MANPOWER_DAYS.filter((d) => d.shift === 'day') })
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(4))
      await chooseOption('Ca', 'Ca đêm', filterBar())
      expect(await screen.findByText('Không có ngày phù hợp bộ lọc')).toBeInTheDocument()
    })

    it('says no day was entered yet, without a filter bar', async () => {
      api.loadManpowerSlice.mockResolvedValue({ ...SLICE, days: [] })
      renderTab()
      expect(await screen.findByText('Chưa có ngày nào được nhập nhân lực')).toBeInTheDocument()
      expect(screen.queryByRole('search')).toBeNull()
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
    })

    it('offers a contractor «Sửa nhân lực» only on days inside the window, and loads that sheet into the form', async () => {
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      const edits = logRows().map((r) => within(r).queryByRole('button', { name: 'Sửa nhân lực' }) !== null)
      // Window of 3 days before 12/12: 09/12 on.
      expect(edits).toEqual([true, true, true, true, true, false])
      await userEvent.click(within(logRows()[4]).getByRole('button', { name: 'Sửa nhân lực' }))
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-09', 'night'))
      const entry = cardOf('Nhập nhân lực') as HTMLElement
      expect(within(entry).getByLabelText('Ngày')).toHaveValue('09/12/2026')
      expect(within(entry).getByText('Ca đêm')).toBeInTheDocument()
      await waitFor(() => expect(within(entry).getByRole('spinbutton', { name: 'Painter · 1.1.1 Structure' })).toHaveValue('5'))
    })

    it('offers the admin «Sửa nhân lực» on every day', async () => {
      role.value = 'admin'
      renderTab()
      await waitFor(() => expect(logRows()).toHaveLength(6))
      expect(logRows().every((r) => within(r).queryByRole('button', { name: 'Sửa nhân lực' }) !== null)).toBe(true)
    })
  })

  describe('Chưa nhập nhân lực', () => {
    it('lists the days and leaves with progress but no manpower, newest first, for a writer', async () => {
      renderTab()
      const card = await waitFor(() => {
        const found = cardOf('Chưa nhập nhân lực')
        if (!found) throw new Error('no card')
        return found
      })
      expect(within(card).getByTestId('key-facts')).toHaveTextContent('2 ngày')
      const rows = [...card.querySelectorAll('.ant-table-tbody > tr.ant-table-row')]
        .map((r) => [...r.querySelectorAll('td')].slice(0, 2).map((td) => td.textContent).join(' '))
      expect(rows).toEqual(['11/12/2026 1.2 Floor CD', '09/12/2026 1.2 Floor CD'])
      expectLeft(card.querySelectorAll('.ant-table-tbody > tr.ant-table-row td')[1])
    })

    it('opens the form on the day shift of a missing day', async () => {
      renderTab()
      const card = await waitFor(() => cardOf('Chưa nhập nhân lực') ?? Promise.reject(new Error('no card')))
      const first = card.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row')[0]
      await userEvent.click(within(first).getByRole('button', { name: 'Nhập nhân lực' }))
      await waitFor(() => expect(api.loadManpowerSheet).toHaveBeenCalledWith(PKG_ID, '2026-12-11', 'day'))
      expect(within(cardOf('Nhập nhân lực') as HTMLElement).getByLabelText('Ngày')).toHaveValue('11/12/2026')
    })

    it('offers no way in for a day the contractor\'s window has passed', async () => {
      setToday('2026-12-14')
      renderTab()
      const card = await waitFor(() => cardOf('Chưa nhập nhân lực') ?? Promise.reject(new Error('no card')))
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
      await waitFor(() => expect(logRows()).toHaveLength(6))
      expect(cardOf('Chưa nhập nhân lực')).toBeNull()
    })
  })

  it('reads the slice again after a save', async () => {
    renderTab()
    const entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
    const foreman = await within(entry).findByRole('spinbutton', { name: 'Foreman' })
    await userEvent.type(foreman, '2')
    await userEvent.click(within(entry).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveManpowerSheet).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(api.loadManpowerSlice).toHaveBeenCalledTimes(2))
  })

  it('offers no way into another sheet while a save is in flight', async () => {
    let finish: () => void = () => {}
    api.saveManpowerSheet.mockImplementation(() => new Promise<void>((r) => { finish = r }))
    renderTab()
    const entry = await waitFor(() => cardOf('Nhập nhân lực') ?? Promise.reject(new Error('no form')))
    await userEvent.type(await within(entry).findByRole('spinbutton', { name: 'Foreman' }), '2')
    await userEvent.click(within(entry).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Sửa nhân lực' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true))
    expect(screen.getAllByRole('button', { name: 'Nhập nhân lực' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true)
    finish()
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Sửa nhân lực' }).every((b) => !(b as HTMLButtonElement).disabled)).toBe(true))
    expect(screen.getAllByRole('button', { name: 'Nhập nhân lực' }).every((b) => !(b as HTMLButtonElement).disabled)).toBe(true)
  })

  it('at 390 px a contractor gets the form above the log, filters in a sheet', async () => {
    restore()
    restore = setViewport(390)
    renderTab()
    await waitFor(() => expect(logRows()).toHaveLength(6))
    expect(cardOf('Nhập nhân lực')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Bộ lọc' })).toBeInTheDocument()
    const sections = [...document.querySelectorAll('section h2')].map((h) => h.textContent)
    expect(sections).toEqual(['Nhập nhân lực', 'Chưa nhập nhân lực', 'Nhật ký nhân lực'])
  })

  it('at 390 px a GS of an active package gets the form, as a contractor does (R8-ROLE-2)', async () => {
    restore()
    restore = setViewport(390)
    role.value = 'gs'
    renderTab()
    await waitFor(() => expect(logRows()).toHaveLength(6))
    expect(cardOf('Nhập nhân lực')).not.toBeNull()
    expect(cardOf('Chưa nhập nhân lực')).not.toBeNull()
  })

  it.each<[string, Role, GtPackage['status']]>([
    ['a GS of a done package', 'gs', 'done'],
    ['viewer', 'viewer', 'active'],
    ['Thủ kho', 'storekeeper', 'active'],
    ['a contractor of a done package', 'contractor', 'done'],
  ])('at 390 px %s reads the log only: no form, no missing panel, no edit', async (_name, r, status) => {
    restore()
    restore = setViewport(390)
    role.value = r
    renderTab({ ...DAILY_RP.pkg, status })
    await waitFor(() => expect(logRows()).toHaveLength(6))
    expect(cardOf('Nhập nhân lực')).toBeNull()
    expect(cardOf('Chưa nhập nhân lực')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sửa nhân lực' })).toBeNull()
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
    expect(screen.getAllByRole('button', { name: 'Xem chi tiết' })).toHaveLength(6)
  })
})
