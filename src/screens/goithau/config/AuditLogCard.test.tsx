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

function Card({ data = DAILY_RP, version }: { data?: GtPackageData; version?: number }) {
  return (
    <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
      <AuditLogCard accounts={ACCOUNTS} version={version} />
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

  it('reads again when the configuration changed while it is open, and at the next opening while closed', async () => {
    const view = renderApp(<Card version={0} />)
    await toggle()
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(1))
    view.rerender(<AntApp><Card version={1} /></AntApp>)
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(2))
    await toggle()
    view.rerender(<AntApp><Card version={2} /></AntApp>)
    await act(async () => {})
    expect(api.listAuditLog).toHaveBeenCalledTimes(2)
    await toggle()
    await waitFor(() => expect(api.listAuditLog).toHaveBeenCalledTimes(3))
    // Same version, closed and opened again: what it read stays.
    await toggle()
    await toggle()
    await act(async () => {})
    expect(api.listAuditLog).toHaveBeenCalledTimes(3)
  })

  /** The details of the only line of a log of these rows. */
  async function detailsOf(...logged: GtAuditRow[]): Promise<string[][]> {
    api.listAuditLog.mockResolvedValue(logged)
    renderCard()
    await toggle()
    await waitFor(() => expect(rows().length).toBeGreaterThan(0))
    return rows().map((r) => [...r.querySelectorAll('td')[4].querySelectorAll('div')].map((d) => d.textContent ?? ''))
  }

  it('shows a change of the package settings (R3-SETTINGS)', async () => {
    expect(await detailsOf(row('gt_packages', 'UPDATE',
      { id: P, code: 'BB1_CPPTS', hours_per_shift: 8, warn_pct: 5, thinner_norm_pct: 10 },
      { id: P, code: 'BB1_CPPTS', hours_per_shift: 7.5, warn_pct: 3, thinner_norm_pct: 12.5 }))).toEqual([[
      'số giờ mỗi ca: 8,00 → 7,50',
      'ngưỡng cảnh báo vật tư (%): 5,00 → 3,00',
      'định mức thinner (%): 10,00 → 12,50',
    ]])
  })

  it('shows a role\'s kind, and its status in its own words', async () => {
    expect(await detailsOf(row('gt_roles', 'UPDATE',
      { id: 'ro-fm', name: 'Foreman', kind: 'indirect', active: true, seq: 1 },
      { id: 'ro-fm', name: 'Foreman', kind: 'direct', active: false, seq: 1 }))).toEqual([[
      'trạng thái: Đang dùng → Ngưng dùng',
      'loại vai trò: Gián tiếp → Trực tiếp',
    ]])
  })

  it('keeps a contractor\'s status in the words of 4.0.0', async () => {
    expect(await detailsOf(row('gt_contractors', 'UPDATE',
      { id: 'ct-tpp', name: 'TPP', active: true }, { id: 'ct-tpp', name: 'TPP', active: false }))).toEqual([[
      'đang hợp tác: Có → Không',
    ]])
  })

  it('shows a plan and a plan zone change by name, step and dates (P2)', async () => {
    expect(await detailsOf(
      row('gt_plan_zones', 'UPDATE',
        { id: 'pz-1', name: 'Đợt 1', step_id: 'st-s1', start_date: '2026-12-01', end_date: '2026-12-05', color: null },
        { id: 'pz-1', name: 'Đợt 1A', step_id: 'st-s2', start_date: '2026-12-01', end_date: '2026-12-06', color: '#ff0000' }),
      row('gt_plans', 'UPDATE',
        { id: 'pl-1', item_id: 'it-struct', step_id: 'st-s1', start_date: '2026-12-01', end_date: '2026-12-10', planned_area_m2: null },
        { id: 'pl-1', item_id: 'it-struct', step_id: 'st-s1', start_date: '2026-12-02', end_date: '2026-12-10', planned_area_m2: 120 }),
    )).toEqual([
      ['tên: Đợt 1 → Đợt 1A', 'bước: Lớp 1 → Lớp 2', 'màu: - → #ff0000', 'ngày kết thúc: 05/12/2026 → 06/12/2026'],
      ['ngày bắt đầu: 01/12/2026 → 02/12/2026', 'diện tích kế hoạch: Còn lại → 120,00'],
    ])
  })

  it('shows material, paint system, receipt and issue changes, never a material id (P3)', async () => {
    expect(await detailsOf(
      row('gt_issues', 'UPDATE',
        { id: 'is-1', work_date: '2026-12-03', item_id: null, step_id: null, material_id: 'm-1', qty: 4, note: '' },
        { id: 'is-1', work_date: '2026-12-03', item_id: 'it-struct', step_id: 'st-s3', material_id: 'm-2', qty: 4.5, note: 'bù' }),
      row('gt_receipts', 'UPDATE',
        { id: 'rc-1', work_date: '2026-12-02', material_id: 'm-1', qty: 28, slip_no: null, note: '' },
        { id: 'rc-1', work_date: '2026-12-03', material_id: 'm-1', qty: 1540.5, slip_no: 'PN-01', note: '' }),
      row('gt_paint_systems', 'UPDATE',
        { id: 'ps-1', paint_id: 'm-1', thinner_id: null, ndft_um: 75, vs_pct: 60, lf_pct: 40, coef_pct: 100, thinner_norm_pct: null },
        { id: 'ps-1', paint_id: 'm-2', thinner_id: 'm-9', ndft_um: 80, vs_pct: 58, lf_pct: 35, coef_pct: 110, thinner_norm_pct: 12 }),
      row('gt_materials', 'UPDATE',
        { id: 'm-1', code: null, name: 'Interzinc 52E', unit: 'L', grp: 'paint', thinner_id: null, plan_qty: null, active: true },
        { id: 'm-1', code: 'VT01', name: 'Interzinc 52E', unit: 'Lít', grp: 'thinner', thinner_id: null, plan_qty: 408, active: false }),
      // Only a material id changed: said without the id (AM3-13), never invisible.
      row('gt_receipts', 'UPDATE', { id: 'rc-2', material_id: 'm-1', qty: 1 }, { id: 'rc-2', material_id: 'm-2', qty: 1 }),
    )).toEqual([
      ['hạng mục: Chung cả gói → Structure', 'bước: - → Lớp 3', 'số lượng: 4 → 4,5', 'ghi chú: - → bù', 'vật tư: đã đổi'],
      ['ngày: 02/12/2026 → 03/12/2026', 'số lượng: 28 → 1.540,5', 'số phiếu: - → PN-01'],
      ['NDFT (µm): 75,00 → 80,00', 'VS (%): 60,00 → 58,00', 'LF (%): 40,00 → 35,00', 'hệ số (%): 100,00 → 110,00',
        'định mức thinner (%): Theo gói → 12,00', 'sơn: đã đổi', 'thinner: đã đổi'],
      ['mã: - → VT01', 'trạng thái: Đang dùng → Ngưng dùng', 'đơn vị tính: L → Lít', 'nhóm: Sơn → Thinner',
        'kế hoạch: - → 408'],
      ['vật tư: đã đổi'],
    ])
    expect(document.body.textContent).not.toMatch(/\bm-\d/)
  })

  it('says a swapped material, paint or thinner without its id (AM3-13)', async () => {
    expect(await detailsOf(
      row('gt_materials', 'UPDATE',
        { id: 'm-1', name: 'Interzinc 52E', grp: 'paint', thinner_id: 'm-14' },
        { id: 'm-1', name: 'Interzinc 52E', grp: 'paint', thinner_id: 'm-15' }),
      row('gt_paint_systems', 'UPDATE',
        { id: 'ps-1', step_id: 'st-s1', paint_id: 'm-1', thinner_id: 'm-14' },
        { id: 'ps-1', step_id: 'st-s1', paint_id: 'm-1', thinner_id: null }),
      row('gt_issues', 'UPDATE', { id: 'is-1', material_id: 'm-13', qty: 5 }, { id: 'is-1', material_id: 'm-14', qty: 5 }),
    )).toEqual([['thinner: đã đổi'], ['thinner: đã đổi'], ['vật tư: đã đổi']])
    expect(document.body.textContent).not.toMatch(/\bm-\d/)
  })

  it('shows the spinner alone while the log is read, never the nothing-logged text under it', async () => {
    api.listAuditLog.mockReturnValue(new Promise(() => {}))
    renderCard()
    await toggle()
    await waitFor(() => expect(document.querySelector('.ant-spin-spinning')).not.toBeNull())
    expect(screen.queryByText('Chưa có thay đổi cấu hình nào')).toBeNull()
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
