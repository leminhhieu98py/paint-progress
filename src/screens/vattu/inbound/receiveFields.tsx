import { DatePicker, Form, Input, Select } from 'antd'
import dayjs from 'dayjs'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import type { DayKey, Warehouse } from '../../../domain/vattu/types'
import { useFieldPhone } from '../../gs/fieldSections'
import { VtQtyInput } from '../components/VtQtyInput'
import type { DeliveryDraft } from './receiveForm'

/**
 * The fields of a delivery, one column (Nhận hàng is designed at 390 px
 * first): Số lượng (whole for CCDC/MMTB, B34), Ngày giao (up to today),
 * Kho nhận (C4; active warehouses, keeping one already chosen), Ghi chú.
 * The admin's delivery edit uses the same fields.
 */
export function DeliveryFields({ value, onChange, warehouses, integer, unit, today }: {
  value: DeliveryDraft
  onChange: (next: DeliveryDraft) => void
  warehouses: Warehouse[]
  integer: boolean
  unit: string
  today: DayKey
}) {
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const options = warehouses
    .filter((w) => w.active || w.id === value.warehouseId)
    .map((w) => ({ value: w.id, label: w.name, title: w.name }))
  return (
    <Form layout="vertical" component="div" style={{ minWidth: 0 }}>
      <Form.Item label={`Số lượng (${unit})`}>
        <VtQtyInput
          ariaLabel="Số lượng"
          integer={integer}
          value={value.qty}
          onChange={(qty) => onChange({ ...value, qty })}
        />
      </Form.Item>
      <Form.Item label="Ngày giao">
        <DatePicker
          inputReadOnly={phone}
          aria-label="Ngày giao"
          format="DD/MM/YYYY"
          allowClear={false}
          style={{ width: '100%' }}
          value={value.day === null ? null : dayjs(value.day)}
          // Today is the Vietnam day (`today`), not the browser's clock.
          disabledDate={(d) => d.format('YYYY-MM-DD') > today}
          onChange={(d) => onChange({ ...value, day: d === null ? null : d.format('YYYY-MM-DD') })}
        />
      </Form.Item>
      <Form.Item label="Kho nhận">
        <Select
          aria-label="Kho nhận"
          placeholder="Kho nhận"
          {...searchSelectProps}
          {...fullOptions}
          style={{ width: '100%' }}
          value={value.warehouseId}
          onChange={(id: string) => onChange({ ...value, warehouseId: id })}
          options={options}
        />
      </Form.Item>
      <Form.Item label="Ghi chú" style={{ marginBottom: 0 }}>
        <Input
          aria-label="Ghi chú"
          value={value.note}
          maxLength={500}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
        />
      </Form.Item>
    </Form>
  )
}
