import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_PLAN_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { GT_HREF } from '../gtSections'
import { PlanZoneDetailModal } from './PlanZoneDetailModal'
import { planListRows } from './planView'

const api = vi.hoisted(() => ({ deletePlanZone: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  deletePlanZone: (id: string) => api.deletePlanZone(id),
}))

const ROW = planListRows(RP_PLAN_ZONES, DAILY_RP.zones, DAILY_RP.states, DAILY_RP.steps, { 'pz-a': '#eb2f96' })[0]
const onClose = vi.fn()
const onSetActual = vi.fn()
const onDeleted = vi.fn()

function Where() {
  const at = useLocation()
  return <div data-testid="at">{`${at.pathname}${at.search}`}</div>
}

function renderModal(admin: boolean) {
  return renderApp(
    <MemoryRouter initialEntries={[`${GT_HREF}/pk-rp/tien-do`]}>
      <Routes>
        <Route
          path="*"
          element={(
            <>
              <Where />
              <PlanZoneDetailModal
                row={ROW} admin={admin} onClose={onClose} onSetActual={onSetActual} onDeleted={onDeleted}
              />
            </>
          )}
        />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  setViewport(1280)
  api.deletePlanZone.mockReset().mockResolvedValue(undefined)
  onClose.mockReset()
  onSetActual.mockReset()
  onDeleted.mockReset()
})

describe('PlanZoneDetailModal (R8-PROG-2)', () => {
  it('reads the plan zone: step, dates, planned and done m², %, its zones -- and only «Đóng» for a non-admin', async () => {
    renderModal(false)
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Zone kế hoạch · Khu A')).toBeInTheDocument()
    const value = (label: string) => dialog.getByText(label).nextElementSibling?.textContent
    expect(value('Bước')).toBe('Lớp 3')
    expect(value('Thời gian')).toBe('12/12 – 16/12')
    expect(value('m² kế hoạch')).toBe('400,00')
    expect(value('m² đã làm')).toBe('200,00')
    expect(value('Tiến độ')).toBe('50,00%')
    expect(value('Zone')).toBe('S2, S3, S4')
    expect(dialog.getAllByRole('button').map((b) => b.textContent).filter((t) => t !== '')).toEqual(['Đóng'])
    await userEvent.click(dialog.getByRole('button', { name: 'Đóng' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('gives the admin «Mở trong trình vẽ», «Cập nhật cả zone kế hoạch lên bước này», «Xoá» and «Đóng»', async () => {
    renderModal(true)
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getAllByRole('button').map((b) => b.textContent).filter((t) => t !== '')).toEqual([
      'Mở trong trình vẽ', 'Cập nhật cả zone kế hoạch lên bước này', 'Xoá', 'Đóng',
    ])
    await userEvent.click(dialog.getByRole('button', { name: 'Cập nhật cả zone kế hoạch lên bước này' }))
    expect(onSetActual).toHaveBeenCalledWith(RP_PLAN_ZONES[0])
    await userEvent.click(dialog.getByRole('button', { name: 'Mở trong trình vẽ' }))
    expect(screen.getByTestId('at')).toHaveTextContent(`${GT_HREF}/pk-rp/cau-hinh/ban-ve/dr-1?che-do=ke-hoach`)
  })

  it('deletes after the existing confirmation and says a refusal inside it', async () => {
    api.deletePlanZone.mockRejectedValueOnce(new Error('Không xoá được'))
    renderModal(true)
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xoá' }))
    expect(await screen.findByText('Xoá zone kế hoạch «Khu A»?')).toBeInTheDocument()
    expect(screen.getByText('Tiến độ đã ghi của các zone không đổi')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Xoá zone kế hoạch' }))
    expect(await screen.findByText('Không xoá được')).toBeInTheDocument()
    expect(onDeleted).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Xoá zone kế hoạch' }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(RP_PLAN_ZONES[0]))
    expect(api.deletePlanZone).toHaveBeenCalledWith('pz-a')
    expect(await screen.findByText('Đã xoá zone kế hoạch')).toBeInTheDocument()
  })
})
