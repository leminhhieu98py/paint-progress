import { Select } from 'antd'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import type { Location, Warehouse } from '../../../domain/vattu/types'
import { space } from '../../../theme'

export interface WarehouseLocation {
  warehouseId: string | null
  locationId: string | null
}

/** The Vị trí option of a stock row without a location (CR-5); a select cannot hold null. */
const NO_LOCATION = ''

/**
 * Kho, then Vị trí of that kho -- optional (CR-5): "(Không có vị trí)" is
 * the first choice, and a warehouse without locations has only it. Changing
 * the warehouse clears the location. With `activeOnly`, inactive
 * warehouses and locations are hidden unless already chosen.
 */
export function WarehouseLocationSelect({
  warehouses, locations, value, onChange, activeOnly, required, ariaLabel,
}: {
  warehouses: Warehouse[]
  locations: Location[]
  value: WarehouseLocation
  onChange: (v: WarehouseLocation) => void
  activeOnly?: boolean
  /** The warehouse cannot be cleared. */
  required?: boolean
  /** Names the pair when a form has two (Chuyển: from, to); "Kho" by default. */
  ariaLabel?: string
}) {
  const fullOptions = useFullOptionsProps()
  const warehouseLabel = ariaLabel ?? 'Kho'
  const locationLabel = ariaLabel === undefined ? 'Vị trí' : `${ariaLabel} · Vị trí`
  const warehouseOptions = warehouses
    .filter((w) => !activeOnly || w.active || w.id === value.warehouseId)
    .map((w) => ({ value: w.id, label: w.name, title: w.name }))
  const locationOptions = [
    { value: NO_LOCATION, label: '(Không có vị trí)', title: '(Không có vị trí)' },
    ...locations
      .filter((l) => l.warehouseId === value.warehouseId && (!activeOnly || l.active || l.id === value.locationId))
      .map((l) => ({ value: l.id, label: l.name, title: l.name })),
  ]

  return (
    <div style={{ display: 'flex', gap: space.md, flexWrap: 'wrap', minWidth: 0 }}>
      <Select
        aria-label={warehouseLabel}
        placeholder={warehouseLabel}
        {...searchSelectProps}
        {...fullOptions}
        style={{ flex: '1 1 160px', minWidth: 0 }}
        value={value.warehouseId}
        allowClear={!required}
        onChange={(id: string | undefined) => onChange({ warehouseId: id ?? null, locationId: null })}
        options={warehouseOptions}
      />
      <Select
        aria-label={locationLabel}
        placeholder={locationLabel}
        {...searchSelectProps}
        {...fullOptions}
        style={{ flex: '1 1 160px', minWidth: 0 }}
        disabled={value.warehouseId === null}
        value={value.warehouseId === null ? null : (value.locationId ?? NO_LOCATION)}
        onChange={(id: string) => onChange({ warehouseId: value.warehouseId, locationId: id === NO_LOCATION ? null : id })}
        options={locationOptions}
      />
    </div>
  )
}
