import { Select } from 'antd'
import { searchSelectProps } from '../../../components/searchSelect'
import type { GtPackage } from '../../../domain/goithau/types'

/**
 * A choice of packages (contract §6.2), one or several, each «<Tên gói>
 * (<Mã gói>)», searchable as every Select (UI-02). `excludeId` leaves one
 * out (the package being configured, when copying from another).
 */
export function PackageSelect({ packages, value, onChange, multiple = false, excludeId, ariaLabel, placeholder }: {
  packages: GtPackage[]
  value: string | string[] | null
  onChange: (value: string | string[] | null) => void
  multiple?: boolean
  excludeId?: string
  ariaLabel: string
  placeholder: string
}) {
  const options = packages
    .filter((p) => p.id !== excludeId)
    .map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))
  return (
    <Select<string | string[]>
      aria-label={ariaLabel}
      {...searchSelectProps}
      mode={multiple ? 'multiple' : undefined}
      allowClear={multiple}
      placeholder={placeholder}
      value={value ?? undefined}
      onChange={(v) => onChange(v ?? (multiple ? [] : null))}
      options={options}
      style={{ width: '100%' }}
    />
  )
}
