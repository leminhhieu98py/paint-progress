import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtAuditRow, GtContractorAccount, GtPackageData } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { AuditLogCard } from './AuditLogCard'

const api = vi.hoisted(() => ({ listAuditLog: vi.fn() }))
vi.mock('../../../lib/goithauApi/audit', () => ({ listAuditLog: (p: string) => api.listAuditLog(p) }))

const P = DAILY_RP.pkg.id
let nextId = 100
const row = (
  tableName: string, op: GtAuditRow['op'], oldRow: Record<string, unknown> | null, newRow: Record<string, unknown> | null,
  rowId = 'r',
): GtAuditRow => ({
  id: nextId--, packageId: P, tableName, rowId, op, oldRow, newRow, actorName: 'Linh', at: '2026-12-14T03:05:00Z',
})

const STAMPS = { created_at: 'a', created_by: 'u1', created_by_name: 'Linh', updated_at: 'b', updated_by: 'u1', updated_by_name: 'Linh' }
const zone = (code: string, areaM2: number) => ({ id: 'z-s1', package_id: P, drawing_id: 'dr-1', item_id: 'it-struct',
  code, x: 0, y: 0, w: 0.1, h: 0.1, area_m2: areaM2, area_manual: false, ...STAMPS })

// Newest first, as listAuditLog returns them.
const ROWS: GtAuditRow[] = [
  row('gt_packages', 'UPDATE',
    { id: P, status: 'active', start_date: '2026-12-01', code: 'BB1_CPPTS', ...STAMPS },
    { id: P, status: 'done', start_date: '2026-12-02', code: 'BB1_CPPTS', ...STAMPS, updated_at: 'c' }),
  // A zone renamed S1 → X1 by gt_save_zones, through its temporary '~' code (AM-9).
  row('gt_zones', 'UPDATE', zone('~z-s1', 100), zone('X1', 120), 'z-s1'),
  row('gt_zones', 'UPDATE', zone('S1', 100), zone('~z-s1', 100), 'z-s1'),
  // A zone that kept its code: only its area changed.
  row('gt_zones', 'UPDATE', { ...zone('~z-s2', 200), id: 'z-s2' }, { ...zone('S2', 210), id: 'z-s2' }, 'z-s2'),
  row('gt_zones', 'UPDATE', { ...zone('S2', 200), id: 'z-s2' }, { ...zone('~z-s2', 200), id: 'z-s2' }, 'z-s2'),
  row('gt_items', 'UPDATE',
    { id: 'it-floor', name: 'Floor CD', mode: 'zones', drawing_id: null, weight: 0.45 },
    { id: 'it-floor', name: 'Floor CD', mode: 'percent', drawing_id: 'dr-1', weight: 0.45 }),
  row('gt_steps', 'UPDATE',
    { id: 'st-s1', item_id: 'it-struct', name: 'Lớp 1', weight: 0.25, color: '#fadb14', seq: 1 },
    { id: 'st-s1', item_id: 'it-struct', name: 'Lớp A', weight: 0.3, color: '#fadb14', seq: 1 }),
  row('gt_package_accounts', 'INSERT', null, { package_id: P, user_id: 'u-an', ...STAMPS }),
  row('gt_drawings', 'DELETE', { id: 'dr-old', name: 'Bản cũ', image_path: 'x.png' }, null),
  row('gt_items', 'INSERT', null, { id: 'it-struct', name: 'Structure', weight: 0.9, mode: 'zones' }),
]

const ACCOUNTS: GtContractorAccount[] = [{
  userId: 'u-an', username: 'an.tpp', fullName: 'Nguyễn An', active: true, hidden: false, contractorId: 'ct-tpp', packageIds: [P],
}]

function Card({ data = DAILY_RP }: { data?: GtPackageData }) {
  return (
    <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
      <AuditLogCard accounts={ACCOUNTS} />
    </GtPackageContext.Provider>
  )
}

function renderCard() {
  return renderApp(<Card />)
}

const toggle = () => userEvent.click(screen.getByRole('button', { name: 'Nhật ký cấu hình' }))

const rows = () => [...document.querySelectorAll('tbody tr.ant-table-row')] as HTMLElement[]
const cells = (r: HTMLElement) => [...r.querySelectorAll('td')].map((td) => td.textContent ?? '')

beforeEach(() => {
  api.listAuditLog.mockReset()
  api.listAuditLog.mockResolvedValue(ROWS)
})

describe('AuditLogCard (GT-AUD)', () => {
  it('is closed, and reads nothing, until opened', async () => {
    renderCard()
    expect(screen.getByText('Nhật ký cấu hình')).toBeInTheDocument()
    expect(document.querySelector('.ant-table')).toBeNull()
    await act(async () => {})
    expect(api.listAuditLog).not.toHaveBeenCalled()
    await toggle()
    expect(document.querySelector('.ant-table')).not.toBeNull()
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledWith(P))
  })

  it('reads the log once: closing and opening again shows what it read', async () => {
    renderCard()
    await toggle()
    await waitFor(() => expect(rows().length).toBeGreaterThan(0))
    await toggle()
    await toggle()
    await waitFor(() => expect(rows().length).toBeGreaterThan(0))
    expect(api.listAuditLog).toHaveBeenCalledTimes(1)
  })

  it('reads again when the package is read again while it is open', async () => {
    const view = renderCard()
    await toggle()
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(1))
    view.rerender(<AntApp><Card data={{ ...DAILY_RP }} /></AntApp>)
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(2))
  })

  it('waits for the next opening when the package is read again while it is closed', async () => {
    const view = renderCard()
    await toggle()
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(1))
    await toggle()
    view.rerender(<AntApp><Card data={{ ...DAILY_RP }} /></AntApp>)
    await act(async () => {})
    // Still the same card, still closed: nothing read.
    expect(screen.getByRole('button', { name: 'Nhật ký cấu hình' })).toHaveAttribute('aria-expanded', 'false')
    expect(api.listAuditLog).toHaveBeenCalledTimes(1)
    await toggle()
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(2))
  })

  it('lists who changed what, when, and the changed fields; the temporary zone codes never show', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Nhật ký cấu hình' }))
    await waitFor(() => expect(rows().length).toBeGreaterThan(0))
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).toEqual(['Thời điểm', 'Người thực hiện', 'Đối tượng', 'Thao tác', 'Chi tiết'])
    expect(rows().map(cells)).toEqual([
      ['10:05 14/12/2026', 'Linh', 'Gói thầu BB1_CPPTS', 'Sửa',
        'trạng thái: Đang thi công → Hoàn thànhngày bắt đầu: 01/12/2026 → 02/12/2026'],
      ['10:05 14/12/2026', 'Linh', 'Zone X1', 'Sửa', 'mã: S1 → X1diện tích: 100,00 → 120,00'],
      ['10:05 14/12/2026', 'Linh', 'Zone S2', 'Sửa', 'diện tích: 200,00 → 210,00'],
      ['10:05 14/12/2026', 'Linh', 'Hạng mục Floor CD', 'Sửa', 'loại: Theo zone → Theo %bản vẽ: - → Mặt bằng tầng 1'],
      ['10:05 14/12/2026', 'Linh', 'Bước Lớp A', 'Sửa', 'tên: Lớp 1 → Lớp Atỉ trọng: 25,00% → 30,00%'],
      ['10:05 14/12/2026', 'Linh', 'Tài khoản được giao Nguyễn An (an.tpp)', 'Thêm', '-'],
      ['10:05 14/12/2026', 'Linh', 'Bản vẽ Bản cũ', 'Xoá', '-'],
      ['10:05 14/12/2026', 'Linh', 'Hạng mục Structure', 'Thêm', '-'],
    ])
    expect(document.body.textContent).not.toContain('~')
  })

  it('names the 4.1.0 configuration and stock tables in Vietnamese', async () => {
    api.listAuditLog.mockResolvedValue([
      row('gt_roles', 'INSERT', null, { id: 'ro-x', name: 'Scaffolder', kind: 'direct', ...STAMPS }),
      row('gt_plans', 'UPDATE', { id: 'pl-1', start_date: '2026-12-01' }, { id: 'pl-1', start_date: '2026-12-02' }),
      row('gt_plan_zones', 'INSERT', null, { id: 'pz-1', name: 'Đợt 1' }),
      row('gt_plan_zone_members', 'INSERT', null, { plan_zone_id: 'pz-1', zone_id: 'z-s1' }),
      row('gt_materials', 'INSERT', null, { id: 'm-1', name: 'Interzinc 52E' }),
      row('gt_paint_systems', 'DELETE', { id: 'ps-1', step_id: 'st-s1' }, null),
      row('gt_receipts', 'DELETE', { id: 'rc-1', qty: 28 }, null),
      row('gt_issues', 'DELETE', { id: 'is-1', qty: 4 }, null),
    ])
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Nhật ký cấu hình' }))
    await waitFor(() => expect(rows()).toHaveLength(8))
    expect(rows().map((r) => cells(r)[2])).toEqual([
      'Vai trò Scaffolder', 'Kế hoạch', 'Zone kế hoạch Đợt 1', 'Zone trong zone kế hoạch', 'Vật tư Interzinc 52E',
      'Hệ sơn', 'Phiếu nhận', 'Phiếu xuất',
    ])
    expect(document.body.textContent).not.toMatch(/gt_/)
  })

  it('says when nothing has been logged', async () => {
    api.listAuditLog.mockResolvedValue([])
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Nhật ký cấu hình' }))
    expect(await screen.findByText('Chưa có thay đổi cấu hình nào')).toBeInTheDocument()
  })

  it('says when the log could not be read', async () => {
    api.listAuditLog.mockRejectedValue(new Error('lỗi mạng'))
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Nhật ký cấu hình' }))
    expect(await screen.findByText('lỗi mạng')).toBeInTheDocument()
  })
})
