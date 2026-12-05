import { Button, Select } from 'antd'
import { useEffect, useMemo } from 'react'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { fefoCandidates, fefoDefault, isExpired, type FefoCandidate } from '../../../domain/vattu/fefo'
import { formatDay, formatQty } from '../../../domain/vattu/format'
import type { Batch, DayKey, Location, Material, StockPick, StockRow, Warehouse } from '../../../domain/vattu/types'
import { space } from '../../../theme'
import { compareVt } from './vtCompare'

const keyOf = (p: StockPick) => `${p.warehouseId}|${p.locationId ?? ''}|${p.batchId ?? ''}`
const pickOf = (c: FefoCandidate): StockPick => ({ warehouseId: c.warehouseId, locationId: c.locationId, batchId: c.batchId })

/**
 * The stock row a Cấp phát line takes from (B23): warehouse × location ×
 * batch, as "Kho / Vị trí · Lô · HSD · còn X".
 *
 * With nothing picked it picks the FEFO default (BAT-2, C21): the earliest
 * non-expired expiry of the whole workshop, or a batch-less material's only
 * row. An expired batch is listed last and tagged "Lô đã hết hạn" but never
 * picked by default (B35); the screen confirms it (BAT-3). A row in another
 * warehouse than the workshop's earliest says where that one is. When the
 * line asks for more than the row holds, "Thêm lô" adds a line for the rest
 * (B24: no automatic split).
 */
export function StockRowPicker({
  material, stock, batches, warehouses, locations, value, onChange, today, qty, onAddLine,
}: {
  material: Material
  stock: StockRow[]
  batches: Map<string, Batch>
  warehouses: Warehouse[]
  locations: Location[]
  value: StockPick | null
  onChange: (p: StockPick | null) => void
  today: DayKey
  qty: number
  onAddLine?: () => void
}) {
  const fullOptions = useFullOptionsProps()
  const candidates = useMemo(() => fefoCandidates(material.id, stock, batches), [material.id, stock, batches])
  const fallback = fefoDefault(candidates, today).pick
  const fallbackKey = fallback === null ? null : keyOf(fallback)

  useEffect(() => {
    if (value === null && fallback !== null) onChange(pickOf(fallback))
    // Once per material and default: a pick the user made is never overridden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material.id, fallbackKey, value === null])

  const warehouseName = (id: string) => warehouses.find((w) => w.id === id)?.name ?? id
  const placeOf = (c: StockPick) => {
    const location = c.locationId === null ? null : locations.find((l) => l.id === c.locationId)?.name ?? null
    return location === null ? warehouseName(c.warehouseId) : `${warehouseName(c.warehouseId)} / ${location}`
  }
  /** The row's place and batch; with `qty`, what it holds ("còn X"). */
  const labelOf = (p: StockPick, qty?: number) => {
    const batch = p.batchId === null ? undefined : batches.get(p.batchId)
    return [
      placeOf(p),
      p.batchId === null ? null : `Lô ${batch?.batchNo ?? ''}`,
      p.batchId === null ? null : `HSD ${formatDay(batch?.expiryDate ?? null)}`,
      qty === undefined ? null : `còn ${formatQty(qty)}`,
    ].filter((part) => part !== null).join(' · ')
  }

  const ordered = [...candidates].sort((a, b) =>
    Number(isExpired(a.expiryDate, today)) - Number(isExpired(b.expiryDate, today))
    || (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999')
    || (a.firstInOn ?? '9999').localeCompare(b.firstInOn ?? '9999')
    || compareVt(placeOf(a), placeOf(b)))

  const options = ordered.map((c) => {
    const label = labelOf(c, c.qty)
    return {
      value: keyOf(c),
      title: label,
      searchKey: label,
      label: isExpired(c.expiryDate, today)
        ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
            {label}
            <StatusPill tone="danger">Lô đã hết hạn</StatusPill>
          </span>
        )
        : label,
    }
  })

  const chosen = value === null ? undefined : candidates.find((c) => keyOf(c) === keyOf(value))
  const elsewhere = value === null ? null : fefoDefault(candidates, today, value.warehouseId).earlierElsewhere
  const expired = chosen !== undefined && isExpired(chosen.expiryDate, today)
  const short = chosen !== undefined && qty > chosen.qty && onAddLine !== undefined

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm, minWidth: 0 }}>
      <Select
        aria-label="Lấy từ"
        placeholder="Lấy từ"
        {...searchSelectProps}
        {...fullOptions}
        style={{ width: '100%' }}
        value={value === null ? null : keyOf(value)}
        // The chosen row as text: its expired tag stands beside the select.
        // A picked row that holds no stock any more (issued since) is named from the pick itself.
        labelRender={(picked) => options.find((o) => o.value === picked.value)?.title ?? (value === null ? null : labelOf(value))}
        onChange={(key: string) => {
          const c = candidates.find((x) => keyOf(x) === key)
          onChange(c === undefined ? null : pickOf(c))
        }}
        options={options}
      />
      {(expired || elsewhere !== null || short) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
          {expired && <StatusPill tone="danger">Lô đã hết hạn</StatusPill>}
          {elsewhere !== null && (
            <StatusPill tone="warn">{`Lô hết hạn sớm hơn đang ở ${warehouseName(elsewhere.warehouseId)}`}</StatusPill>
          )}
          {short && <Button onClick={onAddLine}>Thêm lô</Button>}
        </div>
      )}
    </div>
  )
}
