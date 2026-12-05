import { Form, Select } from 'antd'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill, type StatusTone } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { formatQty } from '../../../domain/vattu/format'
import { ISSUE_WARNING_LABEL, type IssueWarningKind } from '../../../domain/vattu/issueWarnings'
import type { Asset, Batch, DayKey, Location, Material, StockRow, Warehouse } from '../../../domain/vattu/types'
import { palette, space } from '../../../theme'
import { MaterialSelect } from '../components/MaterialSelect'
import { StockRowPicker } from '../components/StockRowPicker'
import { VtQtyInput } from '../components/VtQtyInput'
import { assetWarehouses, picksAssets, type FormCtx, type LineDraft } from './issueForm'

/** A warning's colour: the severity of the alert it is (ALR-11 yellow, ALR-2/3 red, ALR-5/6 orange, CR-13). */
const WARNING_TONE: Record<IssueWarningKind, StatusTone> = {
  below_threshold: 'gold',
  over_request: 'danger',
  over_budget: 'warn',
  over_received: 'danger',
  workshop_over: 'warn',
  outside_budget: 'slate',
}

/** The warnings of one line (C15), as pills; nothing when it has none. */
export function IssueWarningPills({ kinds }: { kinds: IssueWarningKind[] }) {
  if (kinds.length === 0) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: space.sm }}>
      {kinds.map((k) => <StatusPill key={k} tone={WARNING_TONE[k]}>{ISSUE_WARNING_LABEL[k]}</StatusPill>)}
    </div>
  )
}

/**
 * One line of a Cấp phát (ISS-1), a card of its own on a phone: the
 * material by code or name (its thumbnail in the picker), then either the
 * quantity and the stock row it takes from (B23, FEFO default, "Thêm lô"
 * past the row's stock, B24) or -- CCDC/MMTB, and assets found by Mã quản
 * lý (B8) -- the warehouse and the Mã quản lý, the quantity being their
 * count. Its warnings (C15) close it.
 */
export function IssueLineCard({
  label, line, ctx, materials, totals, stock, batches, warehouses, locations, assets, assetOptions, warnings, today,
  onChange, onRemove, onAddLot,
}: {
  /** "Dòng 1", "Dòng 2–4": the payload lines it writes, as the server numbers them. */
  label: string
  line: LineDraft
  ctx: FormCtx
  materials: Material[]
  /** Physical stock per material, for the picker's stopped materials (B26) and the caption. */
  totals: Map<string, number>
  /** The stock rows this line sees (`stockForLine`). */
  stock: StockRow[]
  batches: Map<string, Batch>
  warehouses: Warehouse[]
  locations: Location[]
  /** The assets that may be issued, for the warehouses of a CCDC/MMTB material. */
  assets: Asset[]
  /** The assets this line may take (`assetChoices`). */
  assetOptions: Asset[]
  warnings: IssueWarningKind[]
  today: DayKey
  onChange: (next: LineDraft) => void
  onRemove: () => void
  /** "Thêm lô": this line keeps what its row holds, a new line takes the rest. */
  onAddLot: (rowQty: number) => void
}) {
  const type = useTypeScale()
  const fullOptions = useFullOptionsProps()
  const material = line.materialId === null ? undefined : ctx.materials.get(line.materialId)
  const byAssets = picksAssets(line, ctx)
  const unit = material?.unit ?? ''
  /** A line by Mã quản lý has no material: its first asset says the unit. */
  const assetUnit = unit || (line.assetIds.length > 0 ? ctx.assets.get(line.assetIds[0])?.unit ?? '' : '')
  const warehouseName = (id: string | null) => warehouses.find((w) => w.id === id)?.name ?? null
  const locationName = (id: string | null) => locations.find((l) => l.id === id)?.name ?? null

  const chooseMaterial = (materialId: string | null) => {
    const m = materialId === null ? undefined : ctx.materials.get(materialId)
    const onlyWarehouse = m === undefined ? [] : assetWarehouses(assets, m.id)
    onChange({
      ...line, materialId, pick: null, assetIds: [],
      // One warehouse holding the material's assets is the only answer.
      assetWarehouseId: onlyWarehouse.length === 1 ? onlyWarehouse[0] : null,
    })
  }

  const pickedRow = line.pick === null ? undefined : stock.find((s) => s.materialId === line.materialId
    && s.warehouseId === line.pick?.warehouseId && s.locationId === line.pick.locationId && s.batchId === line.pick.batchId)

  const assetSelect = (
    <Form.Item label="Mã quản lý" style={{ marginBottom: 0 }}>
      <Select
        aria-label="Mã quản lý"
        placeholder="Mã quản lý"
        mode="multiple"
        {...searchSelectProps}
        {...fullOptions}
        style={{ width: '100%' }}
        value={line.assetIds}
        onChange={(ids: string[]) => onChange({ ...line, assetIds: ids })}
        options={assetOptions.map((a) => {
          const place = [warehouseName(a.warehouseId), locationName(a.locationId)].filter(Boolean).join(' / ')
          const title = line.kind === 'asset' ? `${a.mgmtCode} · ${a.name}` : a.mgmtCode
          const shown = line.kind === 'asset' ? [title, place] : [title, locationName(a.locationId)]
          return { value: a.id, title, searchKey: `${a.mgmtCode} ${a.name}`, label: shown.filter(Boolean).join(' · ') }
        })}
      />
    </Form.Item>
  )

  return (
    <div role="group" aria-label={label}>
      <SectionCard title={label} extra={<IconAction verb="delete" label="Xoá dòng" onClick={onRemove} />}>
        <Form layout="vertical" component="div" style={{ minWidth: 0 }}>
          {line.kind === 'material' && (
            <Form.Item
              label="Vật tư"
              extra={material === undefined || byAssets ? undefined : (
                <span style={{ ...type.caption, color: palette.textSecondary }}>
                  {`Tồn xưởng ${formatQty(totals.get(material.id) ?? 0)} ${unit}`}
                </span>
              )}
            >
              <MaterialSelect
                materials={materials}
                value={line.materialId}
                onChange={chooseMaterial}
                mode={ctx.historical ? 'filter' : 'issue'}
                stock={totals}
              />
            </Form.Item>
          )}

          {byAssets && line.kind === 'material' && material !== undefined && (
            <>
              <Form.Item label="Kho">
                <Select
                  aria-label="Kho"
                  placeholder="Kho"
                  {...searchSelectProps}
                  {...fullOptions}
                  style={{ width: '100%' }}
                  value={line.assetWarehouseId}
                  onChange={(id: string) => onChange({ ...line, assetWarehouseId: id, assetIds: [] })}
                  options={assetWarehouses(assets, material.id).map((id) => {
                    const name = warehouseName(id) ?? id
                    return { value: id, label: name, title: name }
                  })}
                />
              </Form.Item>
              {assetSelect}
            </>
          )}
          {byAssets && line.kind === 'asset' && assetSelect}
          {byAssets && (
            <div style={{ ...type.body, marginTop: space.md }}>
              {`Số lượng: ${formatQty(line.assetIds.length)} ${assetUnit}`.trim()}
            </div>
          )}

          {!byAssets && ctx.historical && line.assetIds.length > 0 && (
            <div style={{ ...type.body }}>
              {`Mã quản lý: ${line.assetIds.map((id) => ctx.assets.get(id)?.mgmtCode ?? id).join(', ')}`}
            </div>
          )}
          {!byAssets && !(ctx.historical && line.assetIds.length > 0) && (
            <Form.Item label={unit === '' ? 'Số lượng' : `Số lượng (${unit})`} style={{ marginBottom: ctx.historical ? 0 : undefined }}>
              <VtQtyInput ariaLabel="Số lượng" value={line.qty} onChange={(qty) => onChange({ ...line, qty })} />
            </Form.Item>
          )}
          {!byAssets && !ctx.historical && material !== undefined && (
            <Form.Item label="Lấy từ" style={{ marginBottom: 0 }}>
              <StockRowPicker
                material={material}
                stock={stock}
                batches={batches}
                warehouses={warehouses}
                locations={locations}
                value={line.pick}
                onChange={(pick) => onChange({ ...line, pick })}
                today={today}
                qty={line.qty ?? 0}
                // A row the lines above emptied has nothing to keep: no Thêm lô.
                onAddLine={pickedRow === undefined || pickedRow.qty <= 0 ? undefined : () => onAddLot(pickedRow.qty)}
              />
            </Form.Item>
          )}
        </Form>
        {warnings.length > 0 && (
          <div style={{ marginTop: space.md }}>
            <IssueWarningPills kinds={warnings} />
          </div>
        )}
      </SectionCard>
    </div>
  )
}
