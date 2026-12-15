import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RP_ITEMS, RP_PLAN_ZONES, RP_STEPS, RP_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPlanZone } from '../../../domain/goithau/types'
import { ZONE_PALETTE } from '../../../domain/lens'
import { renderApp } from '../../../test/renderApp'
import { chooseOption } from '../../../test/select'
import { PlanZoneModal } from './PlanZoneModal'

const api = vi.hoisted(() => ({ savePlanZone: vi.fn() }))
vi.mock('../../../lib/goithauApi/plans', () => ({
  savePlanZone: (input: unknown) => api.savePlanZone(input),
}))

const STRUCTURE = RP_ITEMS.find((i) => i.id === 'it-struct')!
const KHU_A = RP_PLAN_ZONES[0]
const onClose = vi.fn()
const onSaved = vi.fn()

function renderModal(over: { initial?: GtPlanZone | null; selected?: string[]; usedColors?: string[] } = {}) {
  const initial = over.initial ?? null
  return renderApp(
    <PlanZoneModal
      open
      mode={initial === null ? 'create' : 'edit'}
      drawingId="dr-1"
      item={STRUCTURE}
      steps={RP_STEPS}
      initial={initial}
      selectedZoneIds={over.selected ?? []}
      zones={RP_ZONES}
      usedColors={over.usedColors}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}

const dialog = () => within(screen.getByRole('dialog'))
const retype = async (input: HTMLElement, value: string) => {
  await userEvent.clear(input)
  await userEvent.type(input, value)
  await userEvent.keyboard('{Enter}')
}
const swatch = (color: string) => dialog().getByRole('radio', { name: `Màu ${color}` })

beforeEach(() => {
  api.savePlanZone.mockReset().mockResolvedValue('pz-new')
  onClose.mockReset()
  onSaved.mockReset()
})

describe('PlanZoneModal (GT-PLAN-3)', () => {
  it('creates a plan zone from the selected zones: name, step, dates, a colour no step wears', async () => {
    renderModal({ selected: ['z-s3', 'z-s4'] })
    expect(await screen.findByText('Gộp thành zone kế hoạch')).toBeInTheDocument()
    expect(dialog().getByText('2 zone · 200,00 m²')).toBeInTheDocument()
    // Only the palette colours Structure's steps do not wear (Final is purple); the first one picked.
    const radios = dialog().getAllByRole('radio').map((r) => r.getAttribute('data-color'))
    expect(radios).toEqual(ZONE_PALETTE.filter((c) => c !== '#722ed1'))
    expect(swatch(ZONE_PALETTE[0])).toHaveAttribute('aria-checked', 'true')

    await userEvent.type(dialog().getByRole('textbox', { name: 'Tên zone kế hoạch' }), '  Khu B ')
    await chooseOption('Bước', 'Lớp 2')
    await retype(dialog().getByPlaceholderText('Từ ngày'), '12/12/2026')
    await retype(dialog().getByPlaceholderText('Đến ngày'), '20/12/2026')
    await userEvent.click(swatch(ZONE_PALETTE[2]))
    await userEvent.click(dialog().getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.savePlanZone).toHaveBeenCalledWith({
      id: null, drawingId: 'dr-1', stepId: 'st-s2', name: 'Khu B',
      startDate: '2026-12-12', endDate: '2026-12-20', color: ZONE_PALETTE[2], zoneIds: ['z-s3', 'z-s4'],
    }))
    expect(await screen.findByText('Đã lưu zone kế hoạch')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('defaults to a colour no other plan zone of the item wears', async () => {
    renderModal({ selected: ['z-s3'], usedColors: [ZONE_PALETTE[0], ZONE_PALETTE[1]] })
    await screen.findByText('Gộp thành zone kế hoạch')
    expect(swatch(ZONE_PALETTE[2])).toHaveAttribute('aria-checked', 'true')
  })

  it('names what is missing inside the dialog, before any call (planZoneDraftError)', async () => {
    renderModal({ selected: ['z-s3'] })
    await screen.findByText('Gộp thành zone kế hoạch')
    await userEvent.click(dialog().getByRole('button', { name: 'Lưu' }))
    expect(await dialog().findByText(GT_MSG.chooseStep)).toBeInTheDocument()
    await chooseOption('Bước', 'Lớp 1')
    await userEvent.click(dialog().getByRole('button', { name: 'Lưu' }))
    expect(await dialog().findByText(GT_MSG.planZoneNameRequired)).toBeInTheDocument()
    await userEvent.type(dialog().getByRole('textbox', { name: 'Tên zone kế hoạch' }), 'Khu C')
    await userEvent.click(dialog().getByRole('button', { name: 'Lưu' }))
    expect(await dialog().findByText(GT_MSG.packageDatesRequired)).toBeInTheDocument()
    expect(api.savePlanZone).not.toHaveBeenCalled()
  })

  it('says the server refusal as is and stays open', async () => {
    api.savePlanZone.mockRejectedValue(new Error('Zone S3 đã thuộc zone kế hoạch «Khu A» của bước này'))
    renderModal({ initial: KHU_A })
    await userEvent.click(await screen.findByRole('button', { name: 'Lưu' }))
    expect(await dialog().findByText('Zone S3 đã thuộc zone kế hoạch «Khu A» của bước này')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('edits a plan zone: its values filled in, its own zones kept unless replaced by the selection', async () => {
    renderModal({ initial: KHU_A, selected: ['z-s4'] })
    expect(await screen.findByText('Sửa zone kế hoạch')).toBeInTheDocument()
    expect(dialog().getByRole('textbox', { name: 'Tên zone kế hoạch' })).toHaveValue('Khu A')
    expect((dialog().getByPlaceholderText('Từ ngày') as HTMLInputElement).value).toBe('12/12/2026')
    expect((dialog().getByPlaceholderText('Đến ngày') as HTMLInputElement).value).toBe('16/12/2026')
    expect(dialog().getByText('3 zone · 400,00 m²')).toBeInTheDocument()

    await userEvent.click(dialog().getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.savePlanZone).toHaveBeenLastCalledWith({
      id: 'pz-a', drawingId: 'dr-1', stepId: 'st-s3', name: 'Khu A',
      startDate: '2026-12-12', endDate: '2026-12-16', color: ZONE_PALETTE[0], zoneIds: ['z-s2', 'z-s3', 'z-s4'],
    }))
  })

  it('edit with a selection: «Thay bằng N zone đang chọn» sends the selection instead', async () => {
    renderModal({ initial: KHU_A, selected: ['z-s4'] })
    await screen.findByText('Sửa zone kế hoạch')
    await userEvent.click(dialog().getByRole('checkbox', { name: 'Thay bằng 1 zone đang chọn' }))
    expect(dialog().getByText('1 zone · 100,00 m²')).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.savePlanZone).toHaveBeenCalledWith(expect.objectContaining({ zoneIds: ['z-s4'] })))
  })

  it('edit without a selection offers no replacement', async () => {
    renderModal({ initial: KHU_A })
    await screen.findByText('Sửa zone kế hoạch')
    expect(dialog().queryByRole('checkbox')).toBeNull()
  })
})
