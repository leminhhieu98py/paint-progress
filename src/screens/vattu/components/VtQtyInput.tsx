import { InputNumber } from 'antd'
import { viIntegerInputProps, viNumberInputProps } from '../../../components/viNumberInput'

/**
 * A Vật tư quantity (Q7): up to two decimals, typed the Vietnamese way
 * ("2,5"), never negative; `integer` for counted items -- CCDC/MMTB, whose
 * quantities are whole (B34).
 */
export function VtQtyInput({ value, onChange, integer, max, ariaLabel }: {
  value: number | null
  onChange: (v: number | null) => void
  integer?: boolean
  max?: number
  ariaLabel: string
}) {
  return (
    <InputNumber<number>
      aria-label={ariaLabel}
      {...(integer ? viIntegerInputProps : viNumberInputProps)}
      min={0}
      max={max}
      style={{ width: '100%' }}
      value={value}
      // Rounded, not shown with a fixed precision: 5 stays "5", never "5,00".
      onChange={(v) => onChange(v === null ? null : Math.round(v * 100) / 100)}
    />
  )
}
