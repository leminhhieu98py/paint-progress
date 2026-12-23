import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WASTE_REASONS, wasteReasonLabel } from '../../../domain/effort'
import {
  DAILY_RP, RP_ITEMS, RP_PLAN_ZONES, RP_STEPS, RP_ZONES,
} from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPlanZone, GtZone, GtZoneState } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { SetActualModal } from './SetActualModal'

const api = vi.hoisted(() => ({ setZoneSteps: vi.fn() }))
vi.mock('../../../lib/goithauApi/progress', () => ({
  setZoneSteps: (input: unknown) => api.setZoneSteps(input),
}))

const STRUCTURE = RP_ITEMS.find((i) => i.id === 'it-struct')!
const KHU_A = RP_PLAN_ZONES[0]
const onClose = vi.fn()
const onDone = vi.fn()
/** What the package read on opening brings: the states as they are now on the server, or a failure. */
const server = vi.hoisted(() => ({ states: null as GtZoneState[] | null, fail: false }))
const refresh = vi.fn()

/** The page around the dialog: its package rows, read again by `refresh` (the core reload). */
function Page({ planZone, zones }: { planZone: GtPlanZone; zones: GtZone[] }) {
  const [states, setStates] = useState(DAILY_RP.states)
  refresh.mockImplementation(async () => {
    // The core reload keeps the rows on a failure (it says it with a toast) and never throws.
    if (server.fail) return
    setStates([...(server.states ?? DAILY_RP.states)])
  })
  return (
    <SetActualModal
      open
      planZone={planZone}
      item={STRUCTURE}
      steps={RP_STEPS}
      zones={zones}
      states={states}
      zoneEvents={DAILY_RP.zoneEvents}
      pkg={DAILY_RP.pkg}
      refresh={refresh}
      onClose={onClose}
      onDone={onDone}
    />
  )
}

function renderModal(planZone: GtPlanZone = KHU_A, zones: GtZone[] = RP_ZONES) {
  return renderApp(<Page planZone={planZone} zones={zones} />)
}

const dialog = () => within(screen.getByRole('dialog'))
const wasteInput = () => screen.getByRole('spinbutton', { name: 'Giờ hao phí' })
/** «Giờ hao phí» typed in (R8-WASTE-1): every raise needs it, 0 when nothing was lost. */
const typeWaste = (value: string) => userEvent.type(wasteInput(), value)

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
  server.states = null
  server.fail = false
  refresh.mockReset()
  onClose.mockReset()
  onDone.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SetActualModal (GT-PLAN-5, R3-PZ)', () => {
  it('lists the zones below the step and the ones skipped, then sends only those', async () => {
    renderModal()
    expect(await screen.findByText('Cập nhật cả zone kế hoạch lên bước này?')).toBeInTheDocument()
    expect(dialog().getByText('«Khu A» · Lớp 3')).toBeInTheDocument()
    const list = within(dialog().getByRole('list', { name: 'Hệ quả' }))
    // S3 (Lớp 1) and S4 (not started) are below Lớp 3; S2 is already there.
    expect(list.getByText('2 zone · 200,00 m² lên Lớp 3')).toBeInTheDocument()
    expect(list.getByText('Bỏ qua 1 zone đã đạt hoặc vượt Lớp 3')).toBeInTheDocument()

    await typeWaste('0')
    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
    expect(api.setZoneSteps).toHaveBeenCalledWith({
      zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s3', workDate: '2026-12-14', note: '', wasteHours: 0, wasteReason: null,
    })
    expect(await screen.findByText('Đã cập nhật 2 zone')).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('sends the chosen work date; days before the zones\' latest update are not offered', async () => {
    renderModal()
    await screen.findByText('Cập nhật cả zone kế hoạch lên bước này?')
    // S3's latest live update is on 10/12: the admin may go back to it, not before (latestZoneUpdate).
    const before = await dayCell('2026-12-09')
    expect(before.classList.contains('ant-picker-cell-disabled')).toBe(true)
    expect((await dayCell('2026-12-15')).classList.contains('ant-picker-cell-disabled')).toBe(true)
    await userEvent.click(await dayCell('2026-12-12'))
    await typeWaste('0')
    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledWith(
      expect.objectContaining({ workDate: '2026-12-12' }),
    ))
  })

  it('shows no skipped line when every live member is below the step', async () => {
    renderModal({ ...KHU_A, zoneIds: ['z-s3', 'z-s4'] })
    await screen.findByText('Cập nhật cả zone kế hoạch lên bước này?')
    const list = within(dialog().getByRole('list', { name: 'Hệ quả' }))
    expect(list.getAllByRole('listitem')).toHaveLength(1)
  })

  it('says the server refusal inside the dialog, as is, and stays open', async () => {
    api.setZoneSteps.mockRejectedValue(new Error('Ngày thi công không được trước 10/12/2026 (Zone S3)'))
    renderModal()
    await dialog().findByRole('list', { name: 'Hệ quả' })
    await typeWaste('0')
    await userEvent.click(screen.getByRole('button', { name: 'Cập nhật' }))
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
    // Counted on the fresh rows; the dialog, shown while they were read, offers nothing.
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('list', { name: 'Hệ quả' })).toBeNull()
    expect(api.setZoneSteps).not.toHaveBeenCalled()
  })

  it('reads the package again on opening and counts from the fresh rows: a zone raised meanwhile is not sent', async () => {
    // Since the page loaded, someone recorded S4 at Lớp 4, past the plan zone's Lớp 3.
    server.states = [...DAILY_RP.states, { ...DAILY_RP.states[2], zoneId: 'z-s4', stepId: 'st-s4' }]
    renderModal()
    const list = within(await dialog().findByRole('list', { name: 'Hệ quả' }))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(list.getByText('1 zone · 100,00 m² lên Lớp 3')).toBeInTheDocument()
    expect(list.getByText('Bỏ qua 2 zone đã đạt hoặc vượt Lớp 3')).toBeInTheDocument()
    await typeWaste('0')
    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledWith(expect.objectContaining({ zoneIds: ['z-s3'] })))
  })

  it('while the package is read again: a spinner, no count, and Cập nhật sends nothing', async () => {
    let land: () => void = () => {}
    renderApp(
      <SetActualModal
        open
        planZone={KHU_A}
        item={STRUCTURE}
        steps={RP_STEPS}
        zones={RP_ZONES}
        states={DAILY_RP.states}
        zoneEvents={DAILY_RP.zoneEvents}
        pkg={DAILY_RP.pkg}
        refresh={() => new Promise<void>((resolve) => { land = resolve })}
        onClose={onClose}
        onDone={onDone}
      />,
    )
    expect(await dialog().findByTestId('set-actual-loading')).toBeInTheDocument()
    expect(dialog().queryByRole('list', { name: 'Hệ quả' })).toBeNull()
    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    expect(api.setZoneSteps).not.toHaveBeenCalled()
    await act(async () => land())
  })

  it('a failed read says so and sends nothing', async () => {
    server.fail = true
    renderModal()
    expect(await dialog().findByText('Không tải lại được tiến độ mới nhất, chưa cập nhật zone nào')).toBeInTheDocument()
    expect(dialog().queryByRole('list', { name: 'Hệ quả' })).toBeNull()
    await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
    expect(api.setZoneSteps).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  describe('Giờ hao phí (R8-WASTE-1)', () => {
    let undoViewport = () => {}
    afterEach(() => {
      undoViewport()
      undoViewport = () => {}
    })

    it('refuses «Giờ hao phí» left empty under the field, the dialog open, without a call', async () => {
      renderModal()
      await dialog().findByRole('list', { name: 'Hệ quả' })
      expect(wasteInput()).toHaveValue('')
      await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
      const said = await dialog().findByText(GT_MSG.wasteHours)
      expect(said.closest('[role="alert"]')).not.toBeNull()
      expect(api.setZoneSteps).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      // Typed in, the same dialog raises.
      await typeWaste('0')
      await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
      await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
    })

    it('asks «Lý do hao phí» above 0 from the Sàn list and sends the total once for the plan zone', async () => {
      renderModal()
      await dialog().findByRole('list', { name: 'Hệ quả' })
      expect(screen.queryByRole('combobox', { name: 'Lý do hao phí' })).toBeNull()
      await typeWaste('1,5')
      await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
      expect(await dialog().findByText(GT_MSG.wasteReason)).toBeInTheDocument()
      expect(api.setZoneSteps).not.toHaveBeenCalled()
      expect(await optionTitles('Lý do hao phí')).toEqual(WASTE_REASONS.map(wasteReasonLabel))
      await chooseOption('Lý do hao phí', '5.4 Thiếu nguồn lực')
      await userEvent.click(dialog().getByRole('button', { name: 'Cập nhật' }))
      await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
      // The server splits the hours over the zones (CR5-9); the dialog sends the total once.
      expect(api.setZoneSteps).toHaveBeenCalledWith({
        zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s3', workDate: '2026-12-14', note: '',
        wasteHours: 1.5, wasteReason: '5.4 Thiếu nguồn lực',
      })
    })

    it('lays the fields full width on a 390 px phone, under Ngày thi công', async () => {
      undoViewport = setViewport(390)
      renderModal()
      await dialog().findByRole('list', { name: 'Hệ quả' })
      await typeWaste('2')
      expect(wasteInput().closest('.ant-input-number')).toHaveStyle({ width: '100%' })
      const reason = screen.getByRole('combobox', { name: 'Lý do hao phí' })
      expect(reason.closest('.ant-select')).toHaveStyle({ width: '100%' })
      const order = [screen.getByLabelText('Ngày thi công'), wasteInput(), reason]
      for (let i = 1; i < order.length; i += 1) {
        expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    })
  })
})
