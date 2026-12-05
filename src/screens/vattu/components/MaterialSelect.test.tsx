import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Material } from '../../../domain/vattu/types'
import { endSession } from '../../../lib/sessionCache'
import { openDropdown, optionTitles } from '../../../test/select'
import { MaterialSelect } from './MaterialSelect'

vi.mock('../../../lib/vattuApi', () => ({
  vattuSignedUrls: async (paths: string[]) => new Map(paths.map((p) => [p, `https://s.test/${p}`])),
}))

function material(over: Partial<Material> & Pick<Material, 'id' | 'code' | 'name'>): Material {
  return {
    grp: 'VTTH', unit: 'Cái', spec: null, imagePath: null, unitPrice: null, warnThreshold: null, batchTracked: false,
    active: true, inUse: false, openingQty: 0,
    createdAt: '2026-12-01T00:00:00Z', createdByName: null, updatedAt: '2026-12-01T00:00:00Z', updatedByName: null,
    ...over,
  }
}

const MATERIALS = [
  material({ id: 'm2', code: 'VT002', name: 'Găng tay' }),
  material({ id: 'm1', code: 'VT001', name: 'Sơn lót Epoxy', imagePath: 'materials/m1.jpg' }),
  material({ id: 'm3', code: 'VT003', name: 'Chổi quét cũ', active: false }),
  material({ id: 'm4', code: 'VT004', name: 'Bàn chải thép cũ', active: false }),
]

beforeEach(() => endSession())

describe('MaterialSelect', () => {
  it('lists active materials by code as "Mã · Tên" for an input, the inactive ones hidden (B26)', async () => {
    render(<MaterialSelect materials={MATERIALS} value={null} onChange={() => {}} mode="input" />)
    expect(await optionTitles('Vật tư')).toEqual(['VT001 · Sơn lót Epoxy', 'VT002 · Găng tay'])
  })

  it('keeps an inactive material that is already chosen in an input', async () => {
    render(<MaterialSelect materials={MATERIALS} value="m3" onChange={() => {}} mode="input" />)
    expect(await optionTitles('Vật tư')).toEqual(['VT001 · Sơn lót Epoxy', 'VT002 · Găng tay', 'VT003 · Chổi quét cũ'])
  })

  it('shows an inactive material for an issue only while it has stock, with its badge (B26)', async () => {
    render(
      <MaterialSelect
        materials={MATERIALS}
        value={null}
        onChange={() => {}}
        mode="issue"
        stock={new Map([['m3', 4], ['m4', 0]])}
      />,
    )
    expect(await optionTitles('Vật tư')).toEqual(['VT001 · Sơn lót Epoxy', 'VT002 · Găng tay', 'VT003 · Chổi quét cũ'])
    const dropdown = await openDropdown('Vật tư')
    const inactive = within(dropdown).getByTitle('VT003 · Chổi quét cũ')
    expect(within(inactive).getByText('Ngừng sử dụng')).toBeInTheDocument()
    expect(within(within(dropdown).getByTitle('VT001 · Sơn lót Epoxy')).queryByText('Ngừng sử dụng')).toBeNull()
  })

  it('lists every material for a filter', async () => {
    render(<MaterialSelect materials={MATERIALS} value={null} onChange={() => {}} mode="filter" ariaLabel="Mã vật tư" />)
    expect(await optionTitles('Mã vật tư')).toHaveLength(4)
  })

  it('finds a material by code or by name typed without tones, and hands back its id', async () => {
    const onChange = vi.fn()
    render(<MaterialSelect materials={MATERIALS} value={null} onChange={onChange} mode="input" />)
    const box = screen.getByRole('combobox', { name: 'Vật tư' })
    await userEvent.type(box, 'son lot')
    const dropdown = await openDropdown('Vật tư')
    expect([...dropdown.querySelectorAll('.ant-select-item-option')].map((o) => o.getAttribute('title')))
      .toEqual(['VT001 · Sơn lót Epoxy'])
    await userEvent.click(within(dropdown).getByTitle('VT001 · Sơn lót Epoxy'))
    expect(onChange).toHaveBeenCalledWith('m1')
  })

  it('draws a 24 px thumbnail before each option', async () => {
    render(<MaterialSelect materials={MATERIALS} value={null} onChange={() => {}} mode="input" />)
    const dropdown = await openDropdown('Vật tư')
    const option = within(dropdown).getByTitle('VT002 · Găng tay')
    expect(option.querySelector('[aria-hidden="true"]')).toHaveStyle({ width: '24px', height: '24px' })
  })
})
