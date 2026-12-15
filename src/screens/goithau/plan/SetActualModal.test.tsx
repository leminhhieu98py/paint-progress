import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DAILY_RP, RP_ITEMS, RP_PLAN_ZONES, RP_STEPS, RP_ZONES,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPlanZone, GtZone } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { SetActualModal } from './SetActualModal'

const api = vi.hoisted(() => ({ setZoneSteps: vi.fn() }))
vi.mock('../../../lib/goithauApi/progress', () => ({
  setZoneSteps: (input: unknown) => api.setZoneSteps(input),
}))

const STRUCTURE = RP_ITEMS.find((i) => i.id === 'it-struct')!
const KHU_A = RP_PLAN_ZONES[0]
const onClose = vi.fn()
const onDone = vi.fn()

function renderModal(planZone: GtPlanZone = KHU_A, zones: GtZone[] = RP_ZONES) {
  return renderApp(
    <SetActualModal
      open
      planZone={planZone}
      item={STRUCTURE}
      steps={RP_STEPS}
      zones={zones}
      states={DAILY_RP.states}
      zoneEvents={DAILY_RP.zoneEvents}
      pkg={DAILY_RP.pkg}
      onClose={onClose}
      onDone={onDone}
    />,
  )
}

const dialog = () => within(screen.getByRole('dialog'))

/** The day cell of the open DatePicker panel. */
async function dayCell(day: string): Promise<HTMLElement> {
  await userEvent.click(screen.getByLabelText('Ngày thi công'))
  return waitFor(() => {
    const cell = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
    if (!cell) throw new Error(`no cell ${day}`)
    return cell
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  api.setZoneSteps.mockReset().mockResolvedValue({ changed: 2, skipped: 0 })
  onClose.mockReset()
  onDone.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SetActualModal (GT-PLAN-5, R3-PZ)', () => {
  it('lists the zones below the step and the ones skipped, then sends only those', async () => {
    renderModal()
    expect(await screen.findByText('Cập nhật cả zone kế hoạch lên lớp này?')).toBeInTheDocument()
    expect(dialog().getByText('«Khu A» · Lớp 3')).toBeInTheDocument()
    const list = within(dialog().getByRole('list', { name: 'Hệ quả' }))
    // S3 (Lớp 1) and S4 (not started) are below Lớp 3; S2 is already there.
    expect(list.getByText('2 zone · 200,00 m² lên Lớp 3')).toBeInTheDocument()
    expect(list.getByText('Bỏ qua 1 zone đã đạt hoặc vượt Lớp 3')).toBeInTheDocument()

    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
    expect(api.setZoneSteps).toHaveBeenCalledWith({
      zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s3', workDate: '2026-12-14', note: '',
    })
    expect(await screen.findByText('Đã cập nhật 2 zone')).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('sends the chosen work date; days before the zones\' latest update are not offered', async () => {
    renderModal()
    await screen.findByText('Cập nhật cả zone kế hoạch lên lớp này?')
    // S3's latest live update is on 10/12: the admin may go back to it, not before (latestZoneUpdate).
    const before = await dayCell('2026-12-09')
    expect(before.classList.contains('ant-picker-cell-disabled')).toBe(true)
    expect((await dayCell('2026-12-15')).classList.contains('ant-picker-cell-disabled')).toBe(true)
    await userEvent.click(await dayCell('2026-12-12'))
    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledWith(
      expect.objectContaining({ workDate: '2026-12-12' }),
    ))
  })

  it('shows no skipped line when every live member is below the step', async () => {
    renderModal({ ...KHU_A, zoneIds: ['z-s3', 'z-s4'] })
    await screen.findByText('Cập nhật cả zone kế hoạch lên lớp này?')
    const list = within(dialog().getByRole('list', { name: 'Hệ quả' }))
    expect(list.getAllByRole('listitem')).toHaveLength(1)
  })

  it('says the server refusal inside the dialog, as is, and stays open', async () => {
    api.setZoneSteps.mockRejectedValue(new Error('Ngày thi công không được trước 10/12/2026 (Zone S3)'))
    renderModal()
    await userEvent.click(await screen.findByRole('button', { name: 'Cập nhật' }))
    expect(await dialog().findByText('Ngày thi công không được trước 10/12/2026 (Zone S3)')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('refuses more than 500 zones before calling', async () => {
    const many: GtZone[] = Array.from({ length: 501 }, (_v, i) => ({
      ...RP_ZONES[3], id: `z-m${i}`, code: `M${i}`, areaM2: 1,
    }))
    renderModal({ ...KHU_A, zoneIds: many.map((z) => z.id) }, [...RP_ZONES, ...many])
    expect(await dialog().findByText(GT_MSG.zonesTooMany)).toBeInTheDocument()
    expect(dialog().getByText('501 zone · 501,00 m² lên Lớp 3')).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    expect(api.setZoneSteps).not.toHaveBeenCalled()
  })

  it('closes with an info when every zone has reached the step', async () => {
    renderModal({ ...KHU_A, zoneIds: ['z-s1', 'z-s2'] })
    expect(await screen.findByText(GT_MSG.planZoneAllReached)).toBeInTheDocument()
    expect(onClose).toHaveBeenCalled()
    expect(screen.queryByText('Cập nhật cả zone kế hoạch lên lớp này?')).toBeNull()
    expect(api.setZoneSteps).not.toHaveBeenCalled()
  })
})
