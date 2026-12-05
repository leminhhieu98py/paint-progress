import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Location, Person, VtProject, Warehouse } from '../../../domain/vattu/types'
import { chooseOption, openDropdown, optionTitles } from '../../../test/select'
import { PersonSelect } from './PersonSelect'
import { VtProjectSelect } from './VtProjectSelect'
import { WarehouseLocationSelect } from './WarehouseLocationSelect'

const project = (id: string, code: string, name: string, active = true): VtProject => ({
  id, code, name, active, manager: null, startDate: null, endDate: null, phase: null,
})
const PROJECTS = [
  project('p1', 'BB1_CPPTS', 'BlockB1'),
  project('p2', 'FM1', 'Formosa 1', false),
  project('p3', 'DH', 'Đại Hùng'),
]

describe('VtProjectSelect', () => {
  it('offers the active projects as "name (code)" for an input', async () => {
    render(<VtProjectSelect projects={PROJECTS} value={null} onChange={() => {}} mode="input" />)
    expect(await optionTitles('Dự án')).toEqual(['BlockB1 (BB1_CPPTS)', 'Đại Hùng (DH)'])
  })

  it('keeps an inactive project that is already chosen in an input', async () => {
    render(<VtProjectSelect projects={PROJECTS} value="p2" onChange={() => {}} mode="input" />)
    expect(await optionTitles('Dự án')).toContain('Formosa 1 (FM1) (Ngưng)')
  })

  it('offers every project for a filter, the inactive ones marked (Ngưng)', async () => {
    const onChange = vi.fn()
    render(<VtProjectSelect projects={PROJECTS} value={null} onChange={onChange} mode="filter" />)
    expect(await optionTitles('Dự án')).toEqual(['BlockB1 (BB1_CPPTS)', 'Formosa 1 (FM1) (Ngưng)', 'Đại Hùng (DH)'])
    await chooseOption('Dự án', 'Formosa 1 (FM1) (Ngưng)')
    expect(onChange).toHaveBeenCalledWith('p2')
  })
})

const PEOPLE: Person[] = [
  { kind: 'employee', id: 'e1', name: 'Nguyễn Văn An', role: null },
  { kind: 'account', id: 'u1', name: 'Trần Thủ Kho', role: 'storekeeper' },
]

describe('PersonSelect', () => {
  it('offers employees and accounts by name, an account captioned Tài khoản (B2)', async () => {
    render(<PersonSelect people={PEOPLE} value={null} onChange={() => {}} ariaLabel="Người nhận" />)
    expect(await optionTitles('Người nhận')).toEqual(['Nguyễn Văn An', 'Trần Thủ Kho'])
    const dropdown = await openDropdown('Người nhận')
    expect(within(within(dropdown).getByTitle('Trần Thủ Kho')).getByText('Tài khoản')).toBeInTheDocument()
    expect(within(within(dropdown).getByTitle('Nguyễn Văn An')).queryByText('Tài khoản')).toBeNull()
  })

  it('hands back an employee or an account as a person reference', async () => {
    const onChange = vi.fn()
    render(<PersonSelect people={PEOPLE} value={null} onChange={onChange} ariaLabel="Người nhận" />)
    await chooseOption('Người nhận', 'Trần Thủ Kho')
    expect(onChange).toHaveBeenLastCalledWith({ employeeId: null, profileId: 'u1', name: 'Trần Thủ Kho' })
    await chooseOption('Người nhận', 'Nguyễn Văn An')
    expect(onChange).toHaveBeenLastCalledWith({ employeeId: 'e1', profileId: null, name: 'Nguyễn Văn An' })
  })

  it('shows a stored name that matches nobody in the list as it was saved', () => {
    render(
      <PersonSelect
        people={PEOPLE}
        value={{ employeeId: null, profileId: null, name: 'Người cũ' }}
        onChange={() => {}}
        ariaLabel="Người nhận"
      />,
    )
    expect(screen.getByTitle('Người cũ')).toBeInTheDocument()
  })
})

const WAREHOUSES: Warehouse[] = [
  { id: 'w1', name: 'KXDVTH', active: true, sort: 1 },
  { id: 'w2', name: 'Kho cũ', active: false, sort: 2 },
  { id: 'w3', name: 'Kho B', active: true, sort: 3 },
]
const LOCATIONS: Location[] = [
  { id: 'l1', warehouseId: 'w1', name: 'Kệ A', active: true, sort: 1 },
  { id: 'l2', warehouseId: 'w1', name: 'Kệ cũ', active: false, sort: 2 },
  { id: 'l3', warehouseId: 'w3', name: 'Kệ B', active: true, sort: 1 },
]

describe('WarehouseLocationSelect', () => {
  it('offers the active warehouses, then the active locations of the chosen one and "(Không có vị trí)"', async () => {
    render(
      <WarehouseLocationSelect
        warehouses={WAREHOUSES}
        locations={LOCATIONS}
        value={{ warehouseId: 'w1', locationId: null }}
        onChange={() => {}}
        activeOnly
      />,
    )
    expect(await optionTitles('Kho')).toEqual(['KXDVTH', 'Kho B'])
    expect(await optionTitles('Vị trí')).toEqual(['(Không có vị trí)', 'Kệ A'])
  })

  it('keeps an inactive warehouse or location that is already chosen', async () => {
    render(
      <WarehouseLocationSelect
        warehouses={WAREHOUSES}
        locations={LOCATIONS}
        value={{ warehouseId: 'w1', locationId: 'l2' }}
        onChange={() => {}}
        activeOnly
      />,
    )
    expect(await optionTitles('Vị trí')).toEqual(['(Không có vị trí)', 'Kệ A', 'Kệ cũ'])
  })

  it('clears the location when the warehouse changes, and reads "(Không có vị trí)" as none', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <WarehouseLocationSelect
        warehouses={WAREHOUSES}
        locations={LOCATIONS}
        value={{ warehouseId: 'w1', locationId: 'l1' }}
        onChange={onChange}
      />,
    )
    await chooseOption('Kho', 'Kho B')
    expect(onChange).toHaveBeenLastCalledWith({ warehouseId: 'w3', locationId: null })
    rerender(
      <WarehouseLocationSelect
        warehouses={WAREHOUSES}
        locations={LOCATIONS}
        value={{ warehouseId: 'w1', locationId: 'l1' }}
        onChange={onChange}
      />,
    )
    await chooseOption('Vị trí', '(Không có vị trí)')
    expect(onChange).toHaveBeenLastCalledWith({ warehouseId: 'w1', locationId: null })
  })

  it('names both selects after the picker when it has a name, and has no location without a warehouse', () => {
    render(
      <WarehouseLocationSelect
        warehouses={WAREHOUSES}
        locations={LOCATIONS}
        value={{ warehouseId: null, locationId: null }}
        onChange={() => {}}
        ariaLabel="Kho đến"
      />,
    )
    expect(screen.getByRole('combobox', { name: 'Kho đến' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Kho đến · Vị trí' })).toBeDisabled()
  })
})
