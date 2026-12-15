import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RP_MATERIALS } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtMaterial } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { MaterialModal } from './MaterialModal'

const saveMaterial = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/materials', () => ({ saveMaterial: (input: unknown) => saveMaterial(input) }))

const onClose = vi.fn()
const onSaved = vi.fn()
const byId = (id: string) => RP_MATERIALS.find((m) => m.id === id) as GtMaterial

function renderModal(material: GtMaterial | null, plan: { value: number | null; computed: number | null } = { value: null, computed: null }) {
  return renderApp(
    <MaterialModal
      open
      packageId="pk-rp"
      material={material}
      materials={RP_MATERIALS}
      plan={plan.value}
      computed={plan.computed}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}

const dialog = () => screen.getByRole('dialog')
const text = (name: string) => within(dialog()).getByRole('textbox', { name })
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))

beforeEach(() => {
  saveMaterial.mockReset()
  saveMaterial.mockResolvedValue('m-new')
  onClose.mockReset()
  onSaved.mockReset()
})

describe('MaterialModal (GT-MAT-1)', () => {
  it('adds a paint by default, in use, its plan field «Kế hoạch»', async () => {
    renderModal(null)
    expect(within(dialog()).getByText('Thêm vật tư')).toBeInTheDocument()
    for (const label of ['Mã VT', 'Tên vật tư', 'Đơn vị tính', 'Nhóm', 'Thinner đi kèm', 'Kế hoạch', 'Trạng thái']) {
      expect(within(dialog()).getByText(label)).toBeInTheDocument()
    }
    expect(within(dialog()).queryByText('PMC chốt')).toBeNull()
    await userEvent.type(text('Mã VT'), ' VT-01 ')
    await userEvent.type(text('Tên vật tư'), 'Interseal 670HS')
    await userEvent.type(text('Đơn vị tính'), 'Lít')
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Kế hoạch' }), '1.540,5')
    await save()
    await waitFor(() => expect(saveMaterial).toHaveBeenCalledWith({
      id: null, packageId: 'pk-rp', code: 'VT-01', name: 'Interseal 670HS', unit: 'Lít', grp: 'paint', thinnerId: null,
      planQty: 1540.5, active: true,
    }))
    expect(await screen.findByText('Đã thêm vật tư Interseal 670HS')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('offers a paint «Không có» and the package\'s thinners only, and saves the one picked', async () => {
    renderModal(null)
    expect(await optionTitles('Thinner đi kèm')).toEqual(['Không có', 'GTA220', 'GTA007', 'GTA713'])
    await chooseOption('Thinner đi kèm', 'GTA007')
    await userEvent.type(text('Tên vật tư'), 'Interseal 670HS')
    await userEvent.type(text('Đơn vị tính'), 'Lít')
    await save()
    await waitFor(() => expect(saveMaterial).toHaveBeenCalledWith(expect.objectContaining({ grp: 'paint', thinnerId: 'm-15' })))
  })

  it('has no thinner for any other group, and sends none when a paint becomes one', async () => {
    renderModal(byId('m-01'))
    expect(within(dialog()).getByText('Sửa vật tư')).toBeInTheDocument()
    expect(within(dialog()).getByRole('combobox', { name: 'Thinner đi kèm' })).toBeInTheDocument()
    expect(within(dialog()).getByTitle('GTA220')).toBeInTheDocument()
    await chooseOption('Nhóm', 'Dung môi')
    expect(within(dialog()).queryByRole('combobox', { name: 'Thinner đi kèm' })).toBeNull()
    expect(within(dialog()).queryByText('Thinner đi kèm')).toBeNull()
    await save()
    await waitFor(() => expect(saveMaterial).toHaveBeenCalledWith({
      id: 'm-01', packageId: 'pk-rp', code: null, name: 'Interzinc 52E, Grey', unit: 'Lít', grp: 'solvent', thinnerId: null,
      planQty: null, active: true,
    }))
  })

  it('offers the four groups by their Vietnamese names', async () => {
    renderModal(null)
    expect(await optionTitles('Nhóm')).toEqual(['Sơn', 'Thinner', 'Dung môi', 'Khác'])
  })

  it('names the plan of a computed material «PMC chốt», with the computed figure as its placeholder', async () => {
    renderModal(byId('m-01'), { value: null, computed: 59 })
    const field = within(dialog()).getByRole('spinbutton', { name: 'PMC chốt' })
    expect(field).toHaveAttribute('placeholder', 'Tính theo định mức: 59')
    expect(field).toHaveValue('')
    expect(within(dialog()).queryByText('Kế hoạch')).toBeNull()
    await userEvent.type(field, '400')
    await save()
    await waitFor(() => expect(saveMaterial).toHaveBeenCalledWith(expect.objectContaining({ id: 'm-01', planQty: 400 })))
  })

  it('opens an other material on its plan and status', async () => {
    renderModal({ ...byId('m-13'), active: false }, { value: 3000, computed: null })
    expect(within(dialog()).getByRole('spinbutton', { name: 'Kế hoạch' })).toHaveValue('3000')
    expect(text('Mã VT')).toHaveValue('003.009.001.006')
    expect(within(dialog()).getByTitle('Ngưng dùng')).toBeInTheDocument()
    await save()
    await waitFor(() => expect(saveMaterial).toHaveBeenCalledWith({
      id: 'm-13', packageId: 'pk-rp', code: '003.009.001.006', name: 'Acetone', unit: 'Lít', grp: 'solvent', thinnerId: null,
      planQty: 3000, active: false,
    }))
  })

  it('names a missing name, unit and an invalid plan beside their fields, asking the server nothing', async () => {
    renderModal(null)
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: 'Kế hoạch' }), '1,2345')
    await save()
    expect(within(dialog()).getByText(GT_MSG.materialNameRequired)).toBeInTheDocument()
    expect(within(dialog()).getByText(GT_MSG.materialUnitRequired)).toBeInTheDocument()
    expect(within(dialog()).getByText(GT_MSG.materialPlanInvalid)).toBeInTheDocument()
    expect(saveMaterial).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal at the top and stays open', async () => {
    saveMaterial.mockRejectedValue(new Error(GT_MSG.materialNameDuplicate('Acetone')))
    renderModal(null)
    await userEvent.type(text('Tên vật tư'), 'acetone')
    await userEvent.type(text('Đơn vị tính'), 'Lít')
    await save()
    expect(await within(dialog()).findByText('Vật tư «Acetone» đã có')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })
})
