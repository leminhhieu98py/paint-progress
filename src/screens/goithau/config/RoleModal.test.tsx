import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RP_ROLES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtRole } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { RoleModal } from './RoleModal'

const saveRole = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/roles', () => ({ saveRole: (input: unknown) => saveRole(input) }))

const onClose = vi.fn()
const onSaved = vi.fn()

function renderModal(role: GtRole | null) {
  return renderApp(<RoleModal open packageId="pk-rp" role={role} onClose={onClose} onSaved={onSaved} />)
}

const dialog = () => screen.getByRole('dialog')
const nameBox = () => within(dialog()).getByRole('textbox', { name: 'Tên vai trò' })
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))

beforeEach(() => {
  saveRole.mockReset()
  saveRole.mockResolvedValue('ro-new')
  onClose.mockReset()
  onSaved.mockReset()
})

describe('RoleModal (GT-MP-1)', () => {
  it('adds a direct role in use by default, the name trimmed', async () => {
    renderModal(null)
    expect(within(dialog()).getByText('Thêm vai trò')).toBeInTheDocument()
    await userEvent.type(nameBox(), '  Scaffolder ')
    await save()
    await waitFor(() => expect(saveRole).toHaveBeenCalledWith({
      id: null, packageId: 'pk-rp', name: 'Scaffolder', kind: 'direct', active: true,
    }))
    expect(await screen.findByText('Đã thêm vai trò Scaffolder')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('edits a role: renames it, changes its kind and stops using it', async () => {
    const foreman = RP_ROLES[0]
    renderModal(foreman)
    expect(within(dialog()).getByText('Sửa vai trò')).toBeInTheDocument()
    expect(nameBox()).toHaveValue('Foreman')
    expect(await optionTitles('Loại', dialog())).toEqual(['Trực tiếp', 'Gián tiếp'])
    await userEvent.keyboard('{Escape}')
    await userEvent.clear(nameBox())
    await userEvent.type(nameBox(), 'Lead foreman')
    await chooseOption('Loại', 'Trực tiếp', dialog())
    await chooseOption('Trạng thái', 'Ngưng dùng', dialog())
    await save()
    await waitFor(() => expect(saveRole).toHaveBeenCalledWith({
      id: foreman.id, packageId: 'pk-rp', name: 'Lead foreman', kind: 'direct', active: false,
    }))
    expect(await screen.findByText('Đã lưu vai trò Lead foreman')).toBeInTheDocument()
  })

  it('names a missing name before asking the server, and takes no more than 100 characters', async () => {
    renderModal(null)
    await userEvent.type(nameBox(), '   ')
    await save()
    expect(await within(dialog()).findByText(GT_MSG.roleNameRequired)).toBeInTheDocument()
    expect(saveRole).not.toHaveBeenCalled()
    await userEvent.type(nameBox(), 'x'.repeat(101))
    expect((nameBox() as HTMLInputElement).value.trim()).toHaveLength(97)
  })

  it.each([GT_MSG.roleKindLocked, GT_MSG.uniqueRole])('keeps the dialog open on «%s», shown as is', async (text) => {
    saveRole.mockRejectedValue(new Error(text))
    renderModal(RP_ROLES[3])
    await save()
    expect(await within(dialog()).findByText(text)).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('saves once on a double click', async () => {
    let finish!: (id: string) => void
    saveRole.mockReturnValue(new Promise<string>((res) => { finish = res }))
    renderModal(RP_ROLES[3])
    await userEvent.dblClick(within(dialog()).getByRole('button', { name: 'Lưu' }))
    finish('ro-bl')
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(saveRole).toHaveBeenCalledTimes(1)
  })
})
