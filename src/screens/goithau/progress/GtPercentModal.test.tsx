import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_ITEMS, RP_STEPS } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtPctEvent } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { GtPercentModal } from './GtPercentModal'

const role = vi.hoisted(() => ({ current: 'contractor' }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'tpp', fullName: 'Thợ TPP', role: role.current, active: true } }),
}))
const api = vi.hoisted(() => ({ setItemPcts: vi.fn(), undoPctEvent: vi.fn() }))
vi.mock('../../../lib/goithauApi/progress', () => ({
  setItemPcts: (input: unknown) => api.setItemPcts(input),
  undoPctEvent: (id: number) => api.undoPctEvent(id),
}))

const FLOOR = RP_ITEMS.find((i) => i.id === 'it-floor')!
const PCTS: Record<string, number> = Object.fromEntries(DAILY_RP.pcts.map((p) => [p.stepId, p.pct]))
const BATCH: GtPctEvent[] = DAILY_RP.pctEvents.filter((e) => e.batchId === 'b-p2')

const onClose = vi.fn()
const onSaved = vi.fn()

function renderModal(over: { readOnly?: boolean; latestBatch?: GtPctEvent[] | null } = {}) {
  return renderApp(
    <GtPercentModal
      open
      item={FLOOR}
      label="1.2 Floor CD"
      steps={RP_STEPS}
      pcts={PCTS}
      latestBatch={over.latestBatch === undefined ? BATCH : over.latestBatch}
      pkg={DAILY_RP.pkg}
      readOnly={over.readOnly ?? false}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}

const input = (step: string) => screen.getByRole('spinbutton', { name: `Mới (%) ${step}` })
async function setPct(step: string, value: string) {
  await userEvent.clear(input(step))
  await userEvent.type(input(step), value)
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Lưu' }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T03:00:00Z'))
  role.current = 'contractor'
  api.setItemPcts.mockReset().mockResolvedValue({ changed: 1 })
  api.undoPctEvent.mockReset().mockResolvedValue(undefined)
  onClose.mockReset()
  onSaved.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('GtPercentModal (contract §6.7, GT-UPD-5, R-PCT)', () => {
  it('lists every step with its current % and saves them all in one batch', async () => {
    renderModal()
    expect(await screen.findByText('Nhập % · 1.2 Floor CD')).toBeInTheDocument()
    expect(screen.getByText('4.500,00')).toBeInTheDocument()
    expect(screen.getByText('11/12/2026')).toBeInTheDocument()
    const lop1 = screen.getByRole('row', { name: /Lớp 1/ })
    expect(within(lop1).getByText('80,00%')).toBeInTheDocument()
    expect(input('Final')).toHaveValue('0')

    await setPct('Lớp 4', '30')
    await userEvent.type(screen.getByLabelText(/Ghi chú/), 'Sơn xong khu B')
    await save()

    await waitFor(() => expect(api.setItemPcts).toHaveBeenCalledTimes(1))
    expect(api.setItemPcts).toHaveBeenCalledWith({
      itemId: 'it-floor',
      pcts: [
        { stepId: 'st-f1', pct: 80 }, { stepId: 'st-f2', pct: 60 }, { stepId: 'st-f3', pct: 40 },
        { stepId: 'st-f4', pct: 30 }, { stepId: 'st-f5', pct: 0 },
      ],
      workDate: '2026-12-14',
      note: 'Sơn xong khu B',
    })
    expect(await screen.findByText('Đã cập nhật % hạng mục')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('refuses a later step ahead of the one before it, inline, without a call', async () => {
    renderModal()
    await setPct('Lớp 2', '90')
    await save()
    expect(await screen.findByText('% Lớp 2 không được lớn hơn % Lớp 1')).toBeInTheDocument()
    expect(api.setItemPcts).not.toHaveBeenCalled()
  })

  it('refuses a step left empty', async () => {
    renderModal()
    await userEvent.clear(input('Lớp 3'))
    await save()
    expect(await screen.findByText('Thiếu % của bước «Lớp 3»')).toBeInTheDocument()
    expect(api.setItemPcts).not.toHaveBeenCalled()
  })

  it('warns «Tiến độ giảm so với hiện tại» when a step goes down, and still saves', async () => {
    renderModal()
    expect(screen.queryByText('Tiến độ giảm so với hiện tại')).toBeNull()
    await setPct('Lớp 1', '70')
    expect(screen.getByText('Tiến độ giảm so với hiện tại')).toBeInTheDocument()
    await save()
    await waitFor(() => expect(api.setItemPcts).toHaveBeenCalledTimes(1))
  })

  it('checks the note before «no change», on its trimmed NFC length (server order)', async () => {
    renderModal()
    const note = screen.getByLabelText(/Ghi chú/)
    await userEvent.click(note)
    await userEvent.paste('a'.repeat(1001))
    await save()
    expect(await screen.findByText('Ghi chú tối đa 1000 ký tự')).toBeInTheDocument()
    expect(screen.queryByText('Không có thay đổi nào để lưu')).toBeNull()
    expect(api.setItemPcts).not.toHaveBeenCalled()
  })

  it('takes a note of 1000 composed characters typed decomposed and padded', async () => {
    renderModal()
    await setPct('Lớp 4', '30')
    const note = screen.getByLabelText(/Ghi chú/)
    await userEvent.click(note)
    await userEvent.paste('  ' + 'e\u0301'.repeat(1000) + '  ')
    await save()
    await waitFor(() => expect(api.setItemPcts).toHaveBeenCalledTimes(1))
  })

  it('says the server\'s refusal inside the dialog and stays open', async () => {
    api.setItemPcts.mockRejectedValue(new Error('Hạng mục Floor CD đã có cập nhật ngày 11/12/2026'))
    renderModal()
    await setPct('Lớp 4', '30')
    await save()
    expect(await screen.findByText('Hạng mục Floor CD đã có cập nhật ngày 11/12/2026')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('offers a contractor the window from the item\'s latest update', async () => {
    renderModal()
    expect(screen.getByLabelText('Ngày thi công')).toHaveValue('14/12/2026')
    await userEvent.click(screen.getByLabelText('Ngày thi công'))
    const cell = (day: string) => document.querySelector<HTMLElement>(`.ant-picker-dropdown td[title="${day}"]`)!
    await waitFor(() => expect(cell('2026-12-10')).not.toBeNull())
    expect(cell('2026-12-10')).toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-11')).not.toHaveClass('ant-picker-cell-disabled')
    expect(cell('2026-12-15')).toHaveClass('ant-picker-cell-disabled')
  })

  describe('Hoàn tác (GT-UPD-7, CR-17)', () => {
    it('undoes the whole latest batch inside the window', async () => {
      renderModal()
      await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác lần nhập này' }))
      expect(await screen.findByText('Hoàn tác cập nhật?')).toBeInTheDocument()
      expect(screen.getByText('Hoàn tác cả 4 bước của lần nhập ngày 11/12/2026')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(api.undoPctEvent).toHaveBeenCalledWith(4))
      expect(await screen.findByText('Đã hoàn tác')).toBeInTheDocument()
      expect(onSaved).toHaveBeenCalledTimes(1)
    })

    it('offers no undo outside a contractor\'s window, nor without a batch', async () => {
      const old = DAILY_RP.pctEvents.filter((e) => e.batchId === 'b-p1')
      const { unmount } = renderModal({ latestBatch: old })
      await screen.findByText('Nhập % · 1.2 Floor CD')
      expect(screen.queryByRole('button', { name: 'Hoàn tác lần nhập này' })).toBeNull()
      unmount()
      renderModal({ latestBatch: null })
      await screen.findByText('Nhập % · 1.2 Floor CD')
      expect(screen.queryByRole('button', { name: 'Hoàn tác lần nhập này' })).toBeNull()
    })
  })

  it('opens read-only: the steps\' %, one Đóng, no inputs, date, note or undo (GT-UPD-9, AC-2)', async () => {
    role.current = 'viewer'
    renderModal({ readOnly: true })
    expect(await screen.findByText('1.2 Floor CD')).toBeInTheDocument()
    expect(screen.queryByText('Nhập % · 1.2 Floor CD')).toBeNull()
    expect(screen.getByText('80,00%')).toBeInTheDocument()
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
    expect(screen.queryByLabelText('Ngày thi công')).toBeNull()
    expect(screen.queryByLabelText(/Ghi chú/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hoàn tác lần nhập này' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Đóng' }))
    expect(onClose).toHaveBeenCalled()
  })
})
