import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WASTE_REASONS, wasteReasonLabel } from '../../../domain/effort'
import { DAILY_RP, RP_ITEMS, RP_STEPS, RP_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackage, GtZoneEvent, GtZoneState } from '../../../domain/goithau/types'
import type { CellNote } from '../../../lib/progressApi'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtZoneModal } from './GtZoneModal'

const role = vi.hoisted(() => ({ current: 'contractor' }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.current, active: true } }),
}))
const api = vi.hoisted(() => ({ setZoneSteps: vi.fn(), undoZoneEvent: vi.fn(), listZoneNotes: vi.fn() }))
vi.mock('../../../lib/goithauApi/progress', () => ({
  setZoneSteps: (input: unknown) => api.setZoneSteps(input),
  undoZoneEvent: (id: number) => api.undoZoneEvent(id),
  listZoneNotes: (id: string) => api.listZoneNotes(id),
}))

const STRUCTURE = RP_ITEMS.find((i) => i.id === 'it-struct')!
const STATES = new Map<string, GtZoneState>(DAILY_RP.states.map((s) => [s.zoneId, s]))
/** The latest live event per zone, as ProgressTab hands it over. */
const LATEST = new Map<string, GtZoneEvent>()
for (const e of DAILY_RP.zoneEvents) {
  if (e.undoneAt !== null) continue
  const seen = LATEST.get(e.zoneId)
  if (!seen || e.id > seen.id) LATEST.set(e.zoneId, e)
}
const zonesOf = (...codes: string[]) => codes.map((c) => RP_ZONES.find((z) => z.code === c)!)

const onClose = vi.fn()
const onSaved = vi.fn()

const PLAN_LINES = [{ name: 'Khu A', stageName: 'Lớp 3', range: '12/12 – 16/12' }]

function renderModal(
  codes: string[],
  over: { readOnly?: boolean; pkg?: GtPackage; planLines?: { name: string; stageName: string; range: string }[] } = {},
) {
  return renderApp(
    <GtZoneModal
      open
      zones={zonesOf(...codes)}
      item={STRUCTURE}
      label="1.1.1 Structure"
      steps={RP_STEPS}
      states={STATES}
      latest={LATEST}
      pkg={over.pkg ?? DAILY_RP.pkg}
      readOnly={over.readOnly ?? false}
      planLines={over.planLines}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}

const info = () => within(screen.getByTestId('cell-stage-info'))
const confirm = () => userEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))
const wasteInput = () => screen.getByRole('spinbutton', { name: 'Giờ hao phí' })
/** «Giờ hao phí» typed in (R8-WASTE-1): every save needs it, 0 when nothing was lost. */
const typeWaste = (value: string) => userEvent.type(wasteInput(), value)
/** What the step Select shows as chosen. */
const selectedStep = () => screen.getByRole('combobox', { name: 'Bước' })
  .closest('.ant-select')?.querySelector('.ant-select-selection-item')?.textContent

/** The day cell of the open DatePicker panel. */
async function dayCell(day: string): Promise<HTMLElement> {
  await userEvent.click(screen.getByLabelText('Ngày thi công'))
  return waitFor(() => {
    const cell = document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)
    if (!cell) throw new Error(`no cell ${day}`)
    return cell
  })
}
const disabled = (cell: HTMLElement) => cell.classList.contains('ant-picker-cell-disabled')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.current = 'contractor'
  api.setZoneSteps.mockReset().mockResolvedValue({ changed: 1, skipped: 0 })
  api.undoZoneEvent.mockReset().mockResolvedValue(undefined)
  api.listZoneNotes.mockReset().mockResolvedValue([])
  onClose.mockReset()
  onSaved.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('GtZoneModal (contract §6.7, GT-UPD-2/3)', () => {
  it('records one zone through the cell dialog in Gói thầu words, with no Giờ công', async () => {
    renderModal(['S3'])
    expect(await screen.findByText('Zone S3 · 1.1.1 Structure')).toBeInTheDocument()
    expect(info().getByText('Mã zone')).toBeInTheDocument()
    expect(info().getByText('S3')).toBeInTheDocument()
    expect(info().getByText('Bước hiện tại')).toBeInTheDocument()
    expect(info().getByText('Lớp 1')).toBeInTheDocument()
    expect(screen.queryByTestId('cell-effort')).toBeNull()
    expect(api.listZoneNotes).toHaveBeenCalledWith('z-s3')

    await chooseOption('Bước', 'Lớp 3')
    await typeWaste('0')
    await userEvent.type(screen.getByLabelText(/Ghi chú/), 'Xong lớp 3')
    await confirm()

    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
    expect(api.setZoneSteps).toHaveBeenCalledWith({
      zoneIds: ['z-s3'], stepId: 'st-s3', workDate: '2026-12-14', note: 'Xong lớp 3', wasteHours: 0, wasteReason: null,
    })
    expect(await screen.findByText('Đã cập nhật 1 zone')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('warns «Tiến độ giảm so với hiện tại» on a decrease and still saves it', async () => {
    renderModal(['S2'])
    await chooseOption('Bước', 'Lớp 1')
    await typeWaste('0')
    expect(screen.getByText('Tiến độ giảm so với hiện tại')).toBeInTheDocument()
    await confirm()
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledWith(expect.objectContaining({ stepId: 'st-s1' })))
  })

  it('refuses the step a zone already has', async () => {
    renderModal(['S3'])
    await chooseOption('Bước', 'Lớp 1')
    await typeWaste('0')
    await confirm()
    expect(await screen.findByText('Chọn bước khác bước hiện tại.')).toBeInTheDocument()
    expect(api.setZoneSteps).not.toHaveBeenCalled()
  })

  it('updates several zones of one item in one call, «Khác nhau» when their steps differ', async () => {
    api.setZoneSteps.mockResolvedValue({ changed: 2, skipped: 0 })
    renderModal(['S3', 'S4'])
    expect(await screen.findByText('2 zone · 1.1.1 Structure')).toBeInTheDocument()
    expect(info().getByText('Khác nhau')).toBeInTheDocument()
    expect(info().getByText('200,00 m²')).toBeInTheDocument()
    expect(api.listZoneNotes).not.toHaveBeenCalled()

    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    await confirm()
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
    expect(api.setZoneSteps).toHaveBeenCalledWith({
      zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s2', workDate: '2026-12-14', note: '', wasteHours: 0, wasteReason: null,
    })
    expect(await screen.findByText('Đã cập nhật 2 zone')).toBeInTheDocument()
  })

  it('warns on a multi-zone decrease when any zone is further on', async () => {
    renderModal(['S2', 'S4'])
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    expect(screen.getByText('Tiến độ giảm so với hiện tại')).toBeInTheDocument()
  })

  describe('Ngày thi công (GT-UPD-6)', () => {
    it('offers a contractor the window, not before the zone\'s latest update, never the future', async () => {
      renderModal(['S2'])
      expect(screen.getByLabelText('Ngày thi công')).toHaveValue('14/12/2026')
      expect(disabled(await dayCell('2026-12-10'))).toBe(true)
      expect(disabled(await dayCell('2026-12-11'))).toBe(false)
      expect(disabled(await dayCell('2026-12-15'))).toBe(true)
    })

    it('offers a contractor the last edit_window_days days on a fresh zone', async () => {
      renderModal(['S4'])
      expect(disabled(await dayCell('2026-12-10'))).toBe(true)
      expect(disabled(await dayCell('2026-12-11'))).toBe(false)
    })

    it('offers the admin every day from the package start', async () => {
      role.current = 'admin'
      renderModal(['S4'])
      expect(disabled(await dayCell('2026-12-02'))).toBe(false)
      expect(disabled(await dayCell('2026-11-30'))).toBe(true)
    })

    it('checks the latest update of the zones that will change and keeps the dialog open (AM-12)', async () => {
      role.current = 'admin'
      renderModal(['S2', 'S4'])
      await userEvent.click(await dayCell('2026-12-05'))
      await chooseOption('Bước', 'Lớp 2')
      await typeWaste('0')
      await confirm()
      expect(await screen.findByText('Zone S2 đã có cập nhật ngày 11/12/2026')).toBeInTheDocument()
      expect(api.setZoneSteps).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('leaves a zone already at the chosen step out of that check', async () => {
      role.current = 'admin'
      renderModal(['S2', 'S4'])
      await userEvent.click(await dayCell('2026-12-05'))
      await chooseOption('Bước', 'Lớp 3')
      await typeWaste('0')
      await confirm()
      await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledWith(
        expect.objectContaining({ zoneIds: ['z-s2', 'z-s4'], stepId: 'st-s3', workDate: '2026-12-05' }),
      ))
    })
  })

  it('keeps the dialog open on a refusal, saying it inside, with the step and note kept', async () => {
    api.setZoneSteps.mockRejectedValue(new Error('Gói đã hoàn thành, chỉ admin được cập nhật tiến độ'))
    renderModal(['S3'])
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    await userEvent.type(screen.getByLabelText(/Ghi chú/), 'Bề mặt ẩm')
    await confirm()
    const alert = await screen.findByText('Gói đã hoàn thành, chỉ admin được cập nhật tiến độ')
    expect(alert.closest('[role="alert"]')).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(selectedStep()).toBe('Lớp 2')
    expect(screen.getByLabelText(/Ghi chú/)).toHaveValue('Bề mặt ẩm')
  })

  it('sends once while a save is pending, saying «Đang lưu…», and closes when it lands', async () => {
    let resolve: (v: { changed: number; skipped: number }) => void = () => {}
    api.setZoneSteps.mockReturnValue(new Promise((r) => { resolve = r }))
    renderModal(['S3'])
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    await confirm()
    expect(await screen.findByText('Đang lưu…')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    await confirm()
    expect(api.setZoneSteps).toHaveBeenCalledTimes(1)
    resolve({ changed: 1, skipped: 0 })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Đã cập nhật 1 zone')).toBeInTheDocument()
  })

  it('cannot be dismissed while a save is pending: a later refusal is said inside it', async () => {
    let reject: (e: Error) => void = () => {}
    api.setZoneSteps.mockReturnValue(new Promise((_r, j) => { reject = j }))
    renderModal(['S3'])
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    await confirm()
    await screen.findByText('Đang lưu…')
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    expect(onClose).not.toHaveBeenCalled()
    reject(new Error('Zone S3 đã có cập nhật ngày 14/12/2026'))
    expect(await screen.findByText('Zone S3 đã có cập nhật ngày 14/12/2026')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    // Answered: Huỷ closes it again, first time.
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes once when a save pressed Huỷ on lands', async () => {
    let resolve: (v: { changed: number; skipped: number }) => void = () => {}
    api.setZoneSteps.mockReturnValue(new Promise((r) => { resolve = r }))
    renderModal(['S3'])
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    await confirm()
    await screen.findByText('Đang lưu…')
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    resolve({ changed: 1, skipped: 0 })
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('says a note over 1000 characters inside the dialog, without a call', async () => {
    renderModal(['S3'])
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    const note = screen.getByLabelText(/Ghi chú/)
    await userEvent.click(note)
    await userEvent.paste('a'.repeat(1001))
    await confirm()
    const alert = await screen.findByText('Ghi chú tối đa 1000 ký tự')
    expect(alert.closest('[role="alert"]')).not.toBeNull()
    expect(api.setZoneSteps).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('measures the note as the server does: 1000 composed characters typed decomposed and padded pass', async () => {
    renderModal(['S3'])
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    const note = screen.getByLabelText(/Ghi chú/)
    await userEvent.click(note)
    await userEvent.paste('  ' + 'e\u0301'.repeat(1000) + '  ')
    await confirm()
    await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
  })

  it('opens several zones on mixed steps at the furthest one, so only a lower pick warns', async () => {
    renderModal(['S2', 'S4'])
    await screen.findByText('2 zone · 1.1.1 Structure')
    expect(info().getByText('Khác nhau')).toBeInTheDocument()
    expect(selectedStep()).toBe('Lớp 3')
    expect(screen.queryByText('Tiến độ giảm so với hiện tại')).toBeNull()
    await chooseOption('Bước', 'Lớp 2')
    await typeWaste('0')
    expect(screen.getByText('Tiến độ giảm so với hiện tại')).toBeInTheDocument()
  })

  describe('Giờ hao phí (R8-WASTE-1)', () => {
    let undoViewport = () => {}
    afterEach(() => {
      undoViewport()
      undoViewport = () => {}
    })

    it('refuses «Giờ hao phí» left empty under the field, the dialog open, without a call', async () => {
      renderModal(['S3'])
      await chooseOption('Bước', 'Lớp 2')
      expect(wasteInput()).toHaveValue('')
      await confirm()
      const said = await screen.findByText('Nhập giờ hao phí (0 nếu không hao phí)')
      expect(said.closest('[role="alert"]')).not.toBeNull()
      expect(api.setZoneSteps).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      // Typed in, the same dialog saves.
      await typeWaste('0')
      await confirm()
      await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
    })

    it('asks «Lý do hao phí» above 0 from the Sàn list and sends it once for several zones', async () => {
      api.setZoneSteps.mockResolvedValue({ changed: 2, skipped: 0 })
      renderModal(['S3', 'S4'])
      await chooseOption('Bước', 'Lớp 2')
      expect(screen.queryByRole('combobox', { name: 'Lý do hao phí' })).toBeNull()
      await typeWaste('1')
      await confirm()
      expect(await screen.findByText('Chọn lý do hao phí')).toBeInTheDocument()
      expect(api.setZoneSteps).not.toHaveBeenCalled()
      expect(await optionTitles('Lý do hao phí')).toEqual(WASTE_REASONS.map(wasteReasonLabel))
      await chooseOption('Lý do hao phí', '5.4 Thiếu nguồn lực')
      await confirm()
      await waitFor(() => expect(api.setZoneSteps).toHaveBeenCalledTimes(1))
      // The server splits the hours over the zones (CR5-9); the dialog sends the total once.
      expect(api.setZoneSteps).toHaveBeenCalledWith({
        zoneIds: ['z-s3', 'z-s4'], stepId: 'st-s2', workDate: '2026-12-14', note: '',
        wasteHours: 1, wasteReason: '5.4 Thiếu nguồn lực',
      })
    })

    it('lays the fields full width on a 390 px phone: Bước, Ngày thi công, Giờ hao phí, Ghi chú', async () => {
      undoViewport = setViewport(390)
      renderModal(['S3'])
      await screen.findByText('Zone S3 · 1.1.1 Structure')
      await typeWaste('2')
      expect(wasteInput().closest('.ant-input-number')).toHaveStyle({ width: '100%' })
      expect(screen.getByRole('combobox', { name: 'Lý do hao phí' }).closest('.ant-select')).toHaveStyle({ width: '100%' })
      const order = [
        screen.getByRole('combobox', { name: 'Bước' }),
        screen.getByLabelText('Ngày thi công'),
        wasteInput(),
        screen.getByRole('combobox', { name: 'Lý do hao phí' }),
        screen.getByLabelText(/Ghi chú/),
      ]
      for (let i = 1; i < order.length; i += 1) {
        expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    })
  })

  describe('Hoàn tác (GT-UPD-7)', () => {
    it('offers a contractor the zone\'s latest update inside the window and undoes it', async () => {
      renderModal(['S2'])
      expect(await screen.findByText('Cập nhật gần nhất: Lớp 3 · 11/12/2026 · Thợ TPP')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác lần cập nhật này' }))
      expect(await screen.findByText('Hoàn tác cập nhật?')).toBeInTheDocument()
      expect(screen.getByText('Zone S2 trở về Lớp 1')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(api.undoZoneEvent).toHaveBeenCalledWith(5))
      expect(await screen.findByText('Đã hoàn tác')).toBeInTheDocument()
      expect(onSaved).toHaveBeenCalledTimes(1)
    })

    it('offers no undo to a contractor outside the window, but to the admin', async () => {
      const { unmount } = renderModal(['S1'])
      await screen.findByText('Zone S1 · 1.1.1 Structure')
      expect(screen.queryByRole('button', { name: 'Hoàn tác lần cập nhật này' })).toBeNull()
      unmount()
      role.current = 'admin'
      renderModal(['S1'])
      expect(await screen.findByRole('button', { name: 'Hoàn tác lần cập nhật này' })).toBeInTheDocument()
    })

    it('offers no undo on several zones, nor on a zone never updated', async () => {
      const { unmount } = renderModal(['S2', 'S3'])
      await screen.findByText('2 zone · 1.1.1 Structure')
      expect(screen.queryByRole('button', { name: 'Hoàn tác lần cập nhật này' })).toBeNull()
      unmount()
      renderModal(['S4'])
      await screen.findByText('Zone S4 · 1.1.1 Structure')
      expect(screen.queryByRole('button', { name: 'Hoàn tác lần cập nhật này' })).toBeNull()
    })

    it('says a refused undo inside the confirmation', async () => {
      api.undoZoneEvent.mockRejectedValue(new Error('Zone đã thay đổi, tải lại rồi thử lại'))
      renderModal(['S2'])
      await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác lần cập nhật này' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
      expect(await screen.findByText('Zone đã thay đổi, tải lại rồi thử lại')).toBeInTheDocument()
      expect(onSaved).not.toHaveBeenCalled()
    })
  })

  it('opens read-only: the facts and one Đóng, no step, date, note or undo (GT-UPD-9, AC-2)', async () => {
    role.current = 'viewer'
    renderModal(['S2'], { readOnly: true })
    expect(await screen.findByText('Zone S2 · 1.1.1 Structure')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Bước' })).toBeNull()
    expect(screen.queryByLabelText('Ngày thi công')).toBeNull()
    expect(screen.queryByLabelText(/Ghi chú/)).toBeNull()
    expect(screen.queryByLabelText('Giờ hao phí')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hoàn tác lần cập nhật này' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xác nhận' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Đóng' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('names the zone\'s plan zones like the GS dialog; several zones show none (R3-PZ)', async () => {
    const { unmount } = renderModal(['S3'], { planLines: PLAN_LINES })
    await screen.findByText('Zone S3 · 1.1.1 Structure')
    expect(info().getByText('Kế hoạch')).toBeInTheDocument()
    expect(info().getByText('Khu A · Lớp 3 · 12/12 – 16/12')).toBeInTheDocument()
    unmount()

    renderModal(['S3', 'S4'], { planLines: PLAN_LINES })
    await screen.findByText('2 zone · 1.1.1 Structure')
    expect(info().queryByText('Kế hoạch')).toBeNull()
  })

  it('signs a note whose writer has no stored name «-», not «Không rõ người ghi» (R8-NAME)', async () => {
    // An admin's name is never stored in Gói thầu (R8-NAME): the note's author is null.
    const note: CellNote = {
      id: 7, at: '2026-12-13T08:00:00Z', stageName: 'Lớp 2', note: 'Sửa lại góc', byName: null, byUsername: null,
      byId: null, workName: null, reportNote: null, reportHidden: false, reportEditedByName: null, reportEditedAt: null,
    }
    api.listZoneNotes.mockResolvedValue([note])
    renderModal(['S3'])
    const thread = await screen.findByTestId('note-thread')
    expect(within(thread).getByText('-')).toBeInTheDocument()
    expect(screen.queryByText('Không rõ người ghi')).toBeNull()
  })
})
