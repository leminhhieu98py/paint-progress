import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_DRAWINGS, RP_ZONE_EVENTS } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { HistoryTab } from './HistoryTab'

const role = vi.hoisted(() => ({ current: 'contractor' }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.current, active: true } }),
}))
const api = vi.hoisted(() => ({ undoZoneEvent: vi.fn(), undoPctEvent: vi.fn() }))
vi.mock('../../../lib/goithauApi/progress', () => ({
  undoZoneEvent: (id: number) => api.undoZoneEvent(id),
  undoPctEvent: (id: number) => api.undoPctEvent(id),
}))

const reload = vi.fn()

function renderTab(data: GtPackageData = DAILY_RP) {
  const value = { data, urls: {}, ...derivePackage(data), reload }
  return renderApp(
    <MemoryRouter>
      <GtPackageContext.Provider value={value}><HistoryTab /></GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

const bodyRows = () => [...document.querySelectorAll<HTMLElement>('.ant-table-tbody > tr.ant-table-row')]
const rowWith = (text: string) => {
  const row = bodyRows().find((r) => r.textContent?.includes(text))
  if (!row) throw new Error(`no row with ${text}`)
  return within(row)
}

beforeEach(() => {
  setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.current = 'contractor'
  reload.mockReset().mockResolvedValue(undefined)
  api.undoZoneEvent.mockReset().mockResolvedValue(undefined)
  api.undoPctEvent.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('HistoryTab (contract §6.8, GT-UPD-8)', () => {
  it('lists zone and percent updates, newest first', async () => {
    renderTab()
    await waitFor(() => expect(bodyRows()).toHaveLength(10))
    // 11/12 percent batch (05:00) before the 11/12 zone updates (03:00).
    expect(bodyRows()[0]).toHaveTextContent('Lớp 4: 0,00% → 20,00%')
    expect(bodyRows()[4]).toHaveTextContent('T2 · 1.1.2 Truss Row')
  })

  it('words a zone row: zone · item, step change, current zone area, who, when, note', async () => {
    renderTab()
    await chooseOption('Hạng mục', '1.1.1 Structure')
    expect(bodyRows()).toHaveLength(5)
    const row = rowWith('S2 · 1.1.1 Structure')
    expect(row.getByText('Lớp 1 → Lớp 3')).toBeInTheDocument()
    expect(row.getByText('200,00')).toBeInTheDocument()
    expect(row.getByText('Thợ TPP')).toBeInTheDocument()
    expect(row.getByText('10:00 11/12/2026')).toBeInTheDocument()
    expect(row.getByText('Xong lớp 3')).toBeInTheDocument()
    expect(rowWith('S1 · 1.1.1 Structure').getByText('Chưa bắt đầu → Final')).toBeInTheDocument()
  })

  it('words a percent row: step % change and the signed m² of the change', async () => {
    const lowered = {
      ...DAILY_RP.pctEvents[6], id: 8, batchId: 'b-p3', fromPct: 20, toPct: 10, workDate: '2026-12-12',
      createdAt: '2026-12-12T05:00:00Z',
    }
    renderTab({ ...DAILY_RP, pctEvents: [...DAILY_RP.pctEvents, lowered] })
    await chooseOption('Hạng mục', '1.2 Floor CD')
    expect(bodyRows()).toHaveLength(8)
    const row = rowWith('Lớp 1: 50,00% → 80,00%')
    expect(row.getByText('1.2 Floor CD')).toBeInTheDocument()
    expect(row.getByText('1.350,00')).toBeInTheDocument()
    expect(rowWith('Lớp 4: 20,00% → 10,00%').getByText('-450,00')).toBeInTheDocument()
  })

  it('marks an undone update «Đã hoàn tác»', async () => {
    renderTab()
    await chooseOption('Hạng mục', '1.1.2 Truss Row')
    expect(rowWith('T2 · 1.1.2 Truss Row').getByText('Đã hoàn tác')).toBeInTheDocument()
    expect(rowWith('T1 · 1.1.2 Truss Row').queryByText('Đã hoàn tác')).toBeNull()
  })

  it('filters by drawing, by who and by work date, each as it changes', async () => {
    const other = { ...RP_ZONE_EVENTS[0], id: 9, zoneId: 'z-s4', zoneCode: 'S4', batchId: 'b-z9', fromStepId: null,
      toStepId: 'st-s1', fromStepName: null, toStepName: 'Lớp 1', fromSeq: 0, toSeq: 1, workDate: '2026-12-12',
      createdAt: '2026-12-12T02:00:00Z', createdById: 'u-admin', createdByName: 'Admin' }
    const second = { ...RP_DRAWINGS[0], id: 'dr-2', seq: 2, name: 'Mặt bằng tầng 2' }
    renderTab({ ...DAILY_RP, drawings: [...RP_DRAWINGS, second], zoneEvents: [...DAILY_RP.zoneEvents, other] })

    await chooseOption('Người cập nhật', 'Admin')
    expect(bodyRows()).toHaveLength(1)
    expect(bodyRows()[0]).toHaveTextContent('S4 · 1.1.1 Structure')
    await chooseOption('Người cập nhật', 'Tất cả người cập nhật')

    await userEvent.click(screen.getByPlaceholderText('Từ ngày'))
    const cell = async (day: string) => waitFor(() => {
      const td = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
      if (!td) throw new Error(day)
      return td
    })
    await userEvent.click(await cell('2026-12-10'))
    await userEvent.click(await cell('2026-12-10'))
    await waitFor(() => expect(bodyRows()).toHaveLength(3))
    expect(bodyRows().every((r) => r.textContent?.includes('10/12/2026'))).toBe(true)

    await chooseOption('Bản vẽ', 'Mặt bằng tầng 2')
    expect(await screen.findByText('Không có cập nhật phù hợp bộ lọc')).toBeInTheDocument()
  })

  it('filters by item as it changes', async () => {
    renderTab()
    await chooseOption('Hạng mục', '1.1.2 Truss Row')
    expect(bodyRows()).toHaveLength(2)
    expect(bodyRows().every((r) => r.textContent?.includes('1.1.2 Truss Row'))).toBe(true)
    await chooseOption('Hạng mục', 'Tất cả hạng mục')
    expect(bodyRows()).toHaveLength(10)
  })

  it('counts a percent item on the drawing that holds its zones', async () => {
    renderTab()
    await chooseOption('Bản vẽ', 'Mặt bằng tầng 1')
    await waitFor(() => expect(bodyRows()).toHaveLength(10))
    expect(bodyRows()[0]).toHaveTextContent('Lớp 4: 0,00% → 20,00%')
    await chooseOption('Hạng mục', '1.2 Floor CD')
    expect(bodyRows()).toHaveLength(7)
  })

  it('says when nothing was ever recorded', async () => {
    renderTab({ ...DAILY_RP, zoneEvents: [], pctEvents: [] })
    expect(await screen.findByText('Chưa có cập nhật nào')).toBeInTheDocument()
  })

  describe('Hoàn tác (GT-UPD-7)', () => {
    it('offers a contractor only the latest update of each zone inside the window, and undoes it', async () => {
      renderTab()
      await chooseOption('Hạng mục', '1.1.1 Structure')
      expect(rowWith('S1 · 1.1.1 Structure').queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
      expect(rowWith('Lớp 2 → Lớp 1').queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
      expect(rowWith('Chưa bắt đầu → Lớp 1').queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
      await userEvent.click(rowWith('Lớp 1 → Lớp 3').getByRole('button', { name: 'Hoàn tác' }))
      expect(await screen.findByText('Hoàn tác cập nhật?')).toBeInTheDocument()
      expect(screen.getByText('Zone S2 trở về Lớp 1')).toBeInTheDocument()
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(api.undoZoneEvent).toHaveBeenCalledWith(5))
      expect(await screen.findByText('Đã hoàn tác')).toBeInTheDocument()
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('stays busy until the package is read again, so the stale row cannot be undone twice', async () => {
      let reloaded: () => void = () => {}
      reload.mockImplementation(() => new Promise<void>((resolve) => { reloaded = resolve }))
      renderTab()
      await chooseOption('Hạng mục', '1.1.1 Structure')
      await userEvent.click(rowWith('Lớp 1 → Lớp 3').getByRole('button', { name: 'Hoàn tác' }))
      const dialog = within(await screen.findByRole('dialog'))
      await userEvent.click(dialog.getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
      const ok = () => dialog.getByRole('button', { name: /Hoàn tác/ })
      expect(ok()).toHaveClass('ant-btn-loading')
      await userEvent.click(ok())
      expect(api.undoZoneEvent).toHaveBeenCalledTimes(1)
      expect(document.querySelector('.ant-message')?.textContent ?? '').not.toContain('Đã hoàn tác')
      reloaded()
      await waitFor(() => expect(document.querySelector('.ant-message')).toHaveTextContent('Đã hoàn tác'))
    })

    it('offers the latest percent batch on each of its rows and undoes the whole batch', async () => {
      renderTab()
      await chooseOption('Hạng mục', '1.2 Floor CD')
      expect(rowWith('Lớp 1: 0,00% → 50,00%').queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
      expect(rowWith('Lớp 4: 0,00% → 20,00%').getByRole('button', { name: 'Hoàn tác' })).toBeInTheDocument()
      await userEvent.click(rowWith('Lớp 1: 50,00% → 80,00%').getByRole('button', { name: 'Hoàn tác' }))
      expect(await screen.findByText('Hoàn tác cả 4 bước của lần nhập ngày 11/12/2026')).toBeInTheDocument()
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(api.undoPctEvent).toHaveBeenCalledWith(4))
    })

    it('says a refused undo inside the confirmation', async () => {
      api.undoZoneEvent.mockRejectedValue(new Error('Chỉ hoàn tác được lần cập nhật gần nhất của zone'))
      renderTab()
      await chooseOption('Hạng mục', '1.1.1 Structure')
      await userEvent.click(rowWith('Lớp 1 → Lớp 3').getByRole('button', { name: 'Hoàn tác' }))
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Hoàn tác' }))
      expect(await screen.findByText('Chỉ hoàn tác được lần cập nhật gần nhất của zone')).toBeInTheDocument()
      expect(reload).not.toHaveBeenCalled()
    })

    it('gives «Thao tác» room for its header on one line (MOB-01)', async () => {
      renderTab()
      await screen.findByText('Lớp 1 → Lớp 3')
      expect(document.querySelector('col[style*="width: 110px"]')).not.toBeNull()
    })

    it('offers the admin every zone\'s latest update, whatever its date', async () => {
      role.current = 'admin'
      renderTab()
      await chooseOption('Hạng mục', '1.1.1 Structure')
      expect(rowWith('S1 · 1.1.1 Structure').getByRole('button', { name: 'Hoàn tác' })).toBeInTheDocument()
      expect(rowWith('Lớp 2 → Lớp 1').getByRole('button', { name: 'Hoàn tác' })).toBeInTheDocument()
      expect(rowWith('Chưa bắt đầu → Lớp 2').queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    })

    it('offers nothing on a done package to its contractor (CR-12)', async () => {
      renderTab({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, status: 'done' } })
      await waitFor(() => expect(bodyRows()).toHaveLength(10))
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    })

    it('offers a GS the undo on an active package, nothing on a done one (R8-ROLE-2)', async () => {
      role.current = 'gs'
      const { unmount } = renderTab()
      await chooseOption('Hạng mục', '1.2 Floor CD')
      expect(rowWith('Lớp 4: 0,00% → 20,00%').getByRole('button', { name: 'Hoàn tác' })).toBeInTheDocument()
      unmount()
      renderTab({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, status: 'done' } })
      await waitFor(() => expect(bodyRows()).toHaveLength(10))
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    })

    for (const r of ['viewer', 'storekeeper']) {
      it(`gives ${r} no undo and no action column (AC-2)`, async () => {
        role.current = r
        renderTab()
        await waitFor(() => expect(bodyRows()).toHaveLength(10))
        expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
        expect(screen.queryByText('Thao tác')).toBeNull()
      })
    }
  })

  it('opens the filters in a sheet on a phone', async () => {
    setViewport(390)
    renderTab()
    expect(await screen.findByRole('button', { name: 'Bộ lọc' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Hạng mục' })).toBeNull()
  })
})
