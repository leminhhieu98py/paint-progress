import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_PLAN_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPlanZone } from '../../../domain/goithau/types'
import { keyFactTexts } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { derivePackage } from '../package/usePackageData'
import { PlanZoneTable } from './PlanZoneTable'

const api = vi.hoisted(() => ({ deletePlanZone: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  deletePlanZone: (id: string) => api.deletePlanZone(id),
}))

const onDelete = vi.fn()

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{`${pathname}${search}`}</div>
}

function renderTable({ admin, planZones = RP_PLAN_ZONES }: { admin: boolean; planZones?: GtPlanZone[] }) {
  const table = (
    <PlanZoneTable
      planZones={planZones}
      zones={DAILY_RP.zones}
      steps={DAILY_RP.steps}
      drawings={DAILY_RP.drawings}
      nodes={derivePackage(DAILY_RP).nodes}
      admin={admin}
      onDelete={admin ? onDelete : undefined}
    />
  )
  return renderApp(
    <MemoryRouter initialEntries={['/goi-thau/pk-rp/kpi']}>
      <Routes>
        <Route path="/goi-thau/:packageId/kpi" element={table} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const card = () => screen.getByRole('heading', { name: 'Zone kế hoạch' }).closest('section') as HTMLElement
const rowsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.ant-table-tbody tr.ant-table-row')]
const cells = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent)
const headers = (root: HTMLElement) => [...root.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  api.deletePlanZone.mockReset().mockResolvedValue(undefined)
  onDelete.mockReset()
})
afterEach(() => {
  restore()
})

describe('PlanZoneTable (GT-PLAN-3/5)', () => {
  it('lists the plan zones with their colour, item, step, drawing, dates, zone count and live m²', () => {
    renderTable({ admin: false })
    expect(rowsOf(card())).toHaveLength(1)
    expect(headers(card())).toEqual([
      'Tên zone kế hoạch', 'Hạng mục', 'Bước', 'Bản vẽ', 'Bắt đầu', 'Kết thúc', 'Số zone', 'Diện tích (m²)',
    ])
    expect(cells(rowsOf(card())[0])).toEqual([
      'Khu A', '1.1.1 Structure', 'Lớp 3', 'Mặt bằng tầng 1', '12/12/2026', '16/12/2026', '3', '400,00',
    ])
    // The first palette colour no step of Structure wears.
    expect(card().querySelector('[data-testid="plan-zone-color"]')?.getAttribute('data-color')).toBe('#eb2f96')
    expect(keyFactTexts(card())).toEqual(['1 zone kế hoạch'])
  })

  it('a reader at 390 px: no «Thao tác», no button, the first column fixed (AC-9, MOB-01)', () => {
    restore()
    restore = setViewport(390)
    renderTable({ admin: false })
    expect(headers(card())).not.toContain('Thao tác')
    expect(within(card()).queryAllByRole('button')).toEqual([])
    expect(card().querySelector('.ant-table-thead th')?.className).toContain('ant-table-cell-fix-left')
  })

  it('empty: «Chưa có zone kế hoạch»', () => {
    renderTable({ admin: false, planZones: [] })
    expect(screen.getByText('Chưa có zone kế hoạch')).toBeInTheDocument()
  })

  it('admin: «Mở bản vẽ» opens the drawing editor in its Kế hoạch mode', async () => {
    renderTable({ admin: true })
    await userEvent.click(screen.getByRole('button', { name: 'Mở bản vẽ' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/goi-thau/pk-rp/cau-hinh/ban-ve/dr-1?che-do=ke-hoach')
  })

  it('admin: deletes a plan zone after a confirmation that says what stays', async () => {
    renderTable({ admin: true })
    await userEvent.click(screen.getByRole('button', { name: 'Xoá zone kế hoạch' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Xoá zone kế hoạch «Khu A»?')).toBeInTheDocument()
    const list = within(dialog.getByRole('list', { name: 'Hệ quả' }))
    expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Tiến độ đã ghi của các zone không đổi', 'Không hoàn tác được',
    ])
    await userEvent.click(dialog.getByRole('button', { name: 'Xoá zone kế hoạch' }))
    await waitFor(() => expect(api.deletePlanZone).toHaveBeenCalledWith('pz-a'))
    expect(await screen.findByText('Đã xoá zone kế hoạch')).toBeInTheDocument()
    expect(onDelete).toHaveBeenCalledWith(RP_PLAN_ZONES[0])
  })
})
