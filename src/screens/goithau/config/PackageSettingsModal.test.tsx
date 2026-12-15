import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import { renderApp } from '../../../test/renderApp'
import { PackageSettingsModal } from './PackageSettingsModal'

const savePackageSettings = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/packages', () => ({
  savePackageSettings: (input: unknown) => savePackageSettings(input),
}))

const onClose = vi.fn()
const onSaved = vi.fn()

function renderModal(pkg = DAILY_RP.pkg) {
  return renderApp(<PackageSettingsModal open pkg={pkg} onClose={onClose} onSaved={onSaved} />)
}

const dialog = () => screen.getByRole('dialog')
const field = (name: string) => within(dialog()).getByRole('spinbutton', { name })
const HOURS = 'Số giờ mỗi ca'
const WARN = 'Ngưỡng cảnh báo vượt / dưới định mức (%)'
const NORM = 'Định mức thinner so với sơn (%)'

async function retype(name: string, text: string) {
  await userEvent.clear(field(name))
  if (text !== '') await userEvent.type(field(name), text)
}

beforeEach(() => {
  savePackageSettings.mockReset()
  savePackageSettings.mockResolvedValue(undefined)
  onClose.mockReset()
  onSaved.mockReset()
})

describe('PackageSettingsModal (R3-SETTINGS)', () => {
  it('opens on the package\'s three settings', () => {
    renderModal({ ...DAILY_RP.pkg, hoursPerShift: 8, warnPct: 5, thinnerNormPct: 10 })
    expect(within(dialog()).getByText('Thông số gói')).toBeInTheDocument()
    expect(field(HOURS)).toHaveValue('8,00')
    expect(field(WARN)).toHaveValue('5,00')
    expect(field(NORM)).toHaveValue('10,00')
    expect(within(dialog()).getByRole('button', { name: 'Huỷ' })).toBeInTheDocument()
  })

  it('shows a figure typed with a dot in the vi form once the field is left', async () => {
    renderModal()
    await retype(HOURS, '7.5')
    await userEvent.tab()
    expect(field(HOURS)).toHaveValue('7,50')
  })

  it('saves the three figures as numbers, says so and hands back', async () => {
    renderModal()
    await retype(HOURS, '7,5')
    await retype(WARN, '3')
    await retype(NORM, '12,25')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(savePackageSettings).toHaveBeenCalledWith({
      packageId: DAILY_RP.pkg.id, hoursPerShift: 7.5, warnPct: 3, thinnerNormPct: 12.25,
    }))
    expect(await screen.findByText('Đã lưu thông số gói')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it.each([
    [HOURS, GT_MSG.settingsHours],
    [WARN, GT_MSG.settingsWarn],
    [NORM, GT_MSG.thinnerNormInvalid],
  ])('refuses an empty «%s» with the server\'s words, before calling it', async (name, text) => {
    renderModal()
    await retype(name, '')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText(text)).toBeInTheDocument()
    expect(savePackageSettings).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('keeps the dialog open on the server\'s refusal and shows it as is', async () => {
    savePackageSettings.mockRejectedValue(new Error(GT_MSG.settingsHours))
    renderModal()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText(GT_MSG.settingsHours)).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('saves once on a double click', async () => {
    let finish!: () => void
    savePackageSettings.mockReturnValue(new Promise<void>((res) => { finish = res }))
    renderModal()
    const save = within(dialog()).getByRole('button', { name: 'Lưu' })
    await userEvent.dblClick(save)
    finish()
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(savePackageSettings).toHaveBeenCalledTimes(1)
  })
})
