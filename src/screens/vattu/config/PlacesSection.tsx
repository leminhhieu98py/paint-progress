import { Select } from 'antd'
import { useState } from 'react'
import { RulesDisclosure } from '../../../components/RulesDisclosure'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps } from '../../../components/searchSelect'
import type { Location, Warehouse } from '../../../domain/vattu/types'
import { reorder, saveLocation, saveWarehouse } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { ExportButton } from '../components/ExportButton'
import { compareVt } from '../components/vtCompare'
import { NamedListSection } from './NamedListSection'
import { PLACE_EXPORT_COLUMNS, placeExportRows } from './placesExport'

const RULES = [
  { id: 'order', text: 'Kéo hàng để đổi thứ tự trong các ô chọn.' },
  { id: 'stop', text: 'Kho hoặc vị trí còn tồn hay còn tài sản thì không ngừng dùng được.' },
  { id: 'none', text: 'Kho không bắt buộc có vị trí.' },
]

/** Kho & vị trí (VT-CFG, B27, CR-5): the warehouses, and the locations of the one picked. */
export function PlacesSection({ warehouses, locations, onChanged }: {
  warehouses: readonly Warehouse[]
  locations: readonly Location[]
  onChanged: () => Promise<unknown>
}) {
  const ordered = [...warehouses].sort((a, b) => a.sort - b.sort || compareVt(a.name, b.name))
  const [picked, setPicked] = useState<string | null>(null)
  // The first warehouse until one is picked; a picked one that is gone falls back too.
  const warehouseId = ordered.some((w) => w.id === picked) ? picked : (ordered[0]?.id ?? null)
  const own = locations.filter((l) => l.warehouseId === warehouseId)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
      <SectionCard title="Kho">
        <NamedListSection
          noun="kho"
          items={warehouses}
          save={saveWarehouse}
          reorder={(ids) => reorder('warehouse', ids)}
          onChanged={onChanged}
          extra={(
            <ExportButton
              section="KhoViTri"
              disabled={warehouses.length === 0}
              build={async () => {
                const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
                return buildVtTableXlsx({
                  sheetName: 'Kho & vị trí', title: 'Kho & vị trí', columns: PLACE_EXPORT_COLUMNS,
                  rows: placeExportRows(warehouses, locations),
                })
              }}
            />
          )}
        />
      </SectionCard>
      <SectionCard
        title="Vị trí"
        extra={ordered.length > 0 && (
          <Select<string>
            aria-label="Kho của vị trí"
            {...searchSelectProps}
            value={warehouseId ?? undefined}
            onChange={setPicked}
            options={ordered.map((w) => ({ value: w.id, label: w.active ? w.name : `${w.name} (Ngừng dùng)` }))}
            style={{ width: 220 }}
          />
        )}
      >
        {warehouseId !== null && (
          <NamedListSection
            key={warehouseId}
            noun="vị trí"
            items={own}
            save={(i) => saveLocation({ ...i, warehouseId })}
            reorder={(ids) => reorder('location', ids)}
            onChanged={onChanged}
          />
        )}
      </SectionCard>
      <RulesDisclosure rules={RULES} />
    </div>
  )
}
