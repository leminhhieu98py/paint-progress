import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RP_ROLES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { roleDefaultColor } from '../../../domain/goithau/colors'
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
  return renderApp(<RoleModal open packageId="pk-rp" role={role} nextSeq={7} onClose={onClose} onSaved={onSaved} />)
}

const dialog = () => screen.getByRole('dialog')
const nameBox = () => within(dialog()).getByRole('textbox', { name: 'Tên vai trò' })
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
const hexBox = () => within(dialog()).getByRole('textbox', { name: 'Mã màu · Màu' })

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
      // Colour untouched: null, so the server picks the palette colour of the seq it really assigns.
      id: null, packageId: 'pk-rp', name: 'Scaffolder', kind: 'direct', active: true, color: null,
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
      id: foreman.id, packageId: 'pk-rp', name: 'Lead foreman', kind: 'direct', active: false, color: foreman.color,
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

  describe('«Màu» (R8-MP-4, contract-rel5 §5.2)', () => {
    it('offers a new role the palette colour of its place, an edited one its stored colour', () => {
      const { unmount } = renderModal(null)
      expect(within(dialog()).getByText('Màu')).toBeInTheDocument()
      expect(hexBox()).toHaveValue(roleDefaultColor(7))
      unmount()
      renderModal({ ...RP_ROLES[1], color: '#ff8800' })
      expect(hexBox()).toHaveValue('#ff8800')
    })

    it('saves a typed colour lowercased', async () => {
      renderModal(RP_ROLES[4])
      await userEvent.clear(hexBox())
      await userEvent.type(hexBox(), '#12AB3C')
      await save()
      await waitFor(() => expect(saveRole).toHaveBeenCalledWith({
        id: 'ro-pt', packageId: 'pk-rp', name: 'Painter', kind: 'direct', active: true, color: '#12ab3c',
      }))
    })

    it('saves a swatch pick', async () => {
      renderModal(null)
      await userEvent.type(nameBox(), 'Rigger')
      fireEvent.change(within(dialog()).getByLabelText('Chọn màu · Màu'), { target: { value: '#00ff00' } })
      await save()
      await waitFor(() => expect(saveRole).toHaveBeenCalledWith(expect.objectContaining({ name: 'Rigger', color: '#00ff00' })))
    })

    it('keeps the last complete colour when the typed one is not finished', async () => {
      renderModal(RP_ROLES[4])
      await userEvent.clear(hexBox())
      await userEvent.type(hexBox(), '#12')
      await save()
      await waitFor(() => expect(saveRole).toHaveBeenCalledWith(expect.objectContaining({ id: 'ro-pt', color: RP_ROLES[4].color })))
    })
  })
})
