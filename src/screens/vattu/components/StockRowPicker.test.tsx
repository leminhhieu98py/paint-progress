import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Batch, Location, Material, StockPick, StockRow, Warehouse } from '../../../domain/vattu/types'
import { chooseOption, openDropdown, optionTitles } from '../../../test/select'
import { StockRowPicker } from './StockRowPicker'

const TODAY = '2026-12-05'

const MATERIAL: Material = {
  id: 'm1', code: 'SON01', name: 'Sơn lót', grp: 'VTTH_SON', unit: 'Lít', spec: null, imagePath: null, unitPrice: null,
  warnThreshold: null, batchTracked: true, active: true, inUse: true, openingQty: 0,
  createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
}
const WAREHOUSES: Warehouse[] = [
  { id: 'w1', name: 'Kho A', active: true, sort: 1 },
  { id: 'w2', name: 'Kho B', active: true, sort: 2 },
]
const LOCATIONS: Location[] = [{ id: 'l1', warehouseId: 'w1', name: 'Kệ 1', active: true, sort: 1 }]
const BATCHES = new Map<string, Batch>([
  ['b1', { id: 'b1', materialId: 'm1', batchNo: 'B-JAN', mfgDate: null, expiryDate: '2027-01-10' }],
  ['b2', { id: 'b2', materialId: 'm1', batchNo: 'B-DEC', mfgDate: null, expiryDate: '2026-12-20' }],
  ['b3', { id: 'b3', materialId: 'm1', batchNo: 'B-OLD', mfgDate: null, expiryDate: '2026-12-01' }],
])
const STOCK: StockRow[] = [
  { materialId: 'm1', warehouseId: 'w1', locationId: 'l1', batchId: 'b1', qty: 5, firstInOn: '2026-11-01' },
  { materialId: 'm1', warehouseId: 'w2', locationId: null, batchId: 'b2', qty: 3, firstInOn: '2026-11-02' },
  { materialId: 'm1', warehouseId: 'w1', locationId: null, batchId: 'b3', qty: 2, firstInOn: '2026-10-01' },
  { materialId: 'm2', warehouseId: 'w1', locationId: null, batchId: null, qty: 9, firstInOn: null },
]

const pickOf = (warehouseId: string, locationId: string | null, batchId: string | null): StockPick =>
  ({ warehouseId, locationId, batchId })

function renderPicker(over: Partial<Parameters<typeof StockRowPicker>[0]> = {}) {
  const props = {
    material: MATERIAL, stock: STOCK, batches: BATCHES, warehouses: WAREHOUSES, locations: LOCATIONS,
    value: null, onChange: vi.fn(), today: TODAY, qty: 1, ...over,
  }
  return { ...render(<StockRowPicker {...props} />), props }
}

beforeEach(() => vi.clearAllMocks())

describe('StockRowPicker', () => {
  it('defaults to the earliest expiry workshop-wide (FEFO, C21)', () => {
    const { props } = renderPicker()
    expect(props.onChange).toHaveBeenCalledWith(pickOf('w2', null, 'b2'))
  })

  it('lists every stock row as "Kho / Vị trí · Lô · HSD · còn X", first expiry first, the expired one last and tagged', async () => {
    renderPicker({ value: pickOf('w2', null, 'b2') })
    expect(await optionTitles('Lấy từ')).toEqual([
      'Kho B · Lô B-DEC · HSD 20/12/2026 · còn 3',
      'Kho A / Kệ 1 · Lô B-JAN · HSD 10/01/2027 · còn 5',
      'Kho A · Lô B-OLD · HSD 01/12/2026 · còn 2',
    ])
    const dropdown = await openDropdown('Lấy từ')
    const expired = within(dropdown).getByTitle('Kho A · Lô B-OLD · HSD 01/12/2026 · còn 2')
    expect(within(expired).getByText('Lô đã hết hạn')).toBeInTheDocument()
    expect(within(within(dropdown).getByTitle('Kho B · Lô B-DEC · HSD 20/12/2026 · còn 3')).queryByText('Lô đã hết hạn')).toBeNull()
  })

  it('never defaults to an expired batch, and tags it when picked by hand (B35)', async () => {
    const onChange = vi.fn()
    const { rerender, props } = renderPicker({ onChange })
    await chooseOption('Lấy từ', 'Kho A · Lô B-OLD · HSD 01/12/2026 · còn 2')
    expect(onChange).toHaveBeenLastCalledWith(pickOf('w1', null, 'b3'))
    rerender(<StockRowPicker {...props} value={pickOf('w1', null, 'b3')} />)
    // Beside the select, not only on its (now closed) option; the select shows the row's text alone.
    const outside = screen.getAllByText('Lô đã hết hạn').filter((el) => !el.closest('.ant-select-dropdown'))
    expect(outside).toHaveLength(1)
    expect(outside[0].closest('.ant-select')).toBeNull()
  })

  it('names a picked row that no longer holds stock by its place and batch, never by its key', () => {
    renderPicker({ value: pickOf('w2', null, 'b1') })
    const box = screen.getByRole('combobox', { name: 'Lấy từ' }).closest('.ant-select') as HTMLElement
    expect(box).toHaveTextContent('Kho B · Lô B-JAN · HSD 10/01/2027')
    expect(box).not.toHaveTextContent('w2|')
  })

  it('says where an earlier expiry is when another warehouse is picked (C21)', () => {
    renderPicker({ value: pickOf('w1', 'l1', 'b1') })
    expect(screen.getByText('Lô hết hạn sớm hơn đang ở Kho B')).toBeInTheDocument()
  })

  it('says nothing more on the FEFO row itself', () => {
    renderPicker({ value: pickOf('w2', null, 'b2') })
    expect(screen.queryByText(/Lô hết hạn sớm hơn/)).toBeNull()
    expect(screen.queryByText('Lô đã hết hạn')).toBeNull()
  })

  it('offers "Thêm lô" when the quantity is more than the row holds (B24)', async () => {
    const onAddLine = vi.fn()
    const { rerender, props } = renderPicker({ value: pickOf('w2', null, 'b2'), qty: 3, onAddLine })
    expect(screen.queryByRole('button', { name: 'Thêm lô' })).toBeNull()
    rerender(<StockRowPicker {...props} qty={3.5} />)
    await userEvent.click(screen.getByRole('button', { name: 'Thêm lô' }))
    expect(onAddLine).toHaveBeenCalledOnce()
  })

  it('defaults a material without batches to its only row, and to nothing when it has two (ISS-1)', () => {
    const plain = { ...MATERIAL, id: 'm2', batchTracked: false }
    const one = renderPicker({ material: plain })
    expect(one.props.onChange).toHaveBeenCalledWith(pickOf('w1', null, null))
    one.unmount()
    const two = renderPicker({
      material: plain,
      stock: [...STOCK, { materialId: 'm2', warehouseId: 'w2', locationId: null, batchId: null, qty: 1, firstInOn: null }],
    })
    expect(two.props.onChange).not.toHaveBeenCalled()
  })
})
