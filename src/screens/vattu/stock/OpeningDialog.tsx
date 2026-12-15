import { Alert, App, Button, DatePicker, Form, Input, Modal } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { formatDay } from '../../../domain/vattu/format'
import { ASSET_GROUPS, type Batch, type DayKey, type Location, type Material, type Movement, type Warehouse } from '../../../domain/vattu/types'
import { saveOpening } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { MaterialSelect } from '../components/MaterialSelect'
import { VtQtyInput } from '../components/VtQtyInput'
import { WarehouseLocationSelect } from '../components/WarehouseLocationSelect'
import { existingBatch } from '../inbound/putAwayForm'
import { placeLabel } from '../inbound/putAwayRows'

interface Draft {
  materialId: string | null
  warehouseId: string | null
  locationId: string | null
  batchNo: string
  mfgDate: DayKey | null
  expiryDate: DayKey | null
  qty: number | null
}

const toDay = (d: dayjs.Dayjs | null): DayKey | null => (d === null ? null : d.format('YYYY-MM-DD'))

/**
 * A Tồn đầu row (STK-3, admin): a new one -- material (never CCDC/MMTB,
 * B9), place, batch for a batch-tracked material (a stored batch's dates
 * shown and locked, B16), quantity -- or, for one that exists, its
 * quantity only.
 */
export function OpeningDialog({ row, materials, warehouses, locations, batches, onClose, onSaved }: {
  /** Null: a new row. */
  row: Movement | null
  materials: Material[]
  warehouses: Warehouse[]
  locations: Location[]
  batches: readonly Batch[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const phone = useFieldPhone()
  const { message } = App.useApp()
  const stored = row === null || row.batchId === null ? undefined : batches.find((b) => b.id === row.batchId)
  const [d, setD] = useState<Draft>(() => ({
    materialId: row?.materialId ?? null,
    warehouseId: row?.warehouseId ?? null,
    locationId: row?.locationId ?? null,
    batchNo: stored?.batchNo ?? '',
    mfgDate: stored?.mfgDate ?? null,
    expiryDate: stored?.expiryDate ?? null,
    qty: row?.qty ?? null,
  }))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const running = useRef(false)
  const material = materials.find((m) => m.id === d.materialId) ?? null
  const choices = materials.filter((m) => !ASSET_GROUPS.includes(m.grp))
  const known = material === null ? undefined : existingBatch(material.id, d.batchNo, batches)
  const set = (patch: Partial<Draft>) => {
    setError(null)
    setD((x) => ({ ...x, ...patch }))
  }

  const problem = (): string | null => {
    if (material === null) return 'Thiếu vật tư'
    if (d.warehouseId === null) return 'Cần chọn kho'
    if (material.batchTracked && known === undefined) {
      if (d.batchNo.trim() === '' || d.expiryDate === null) return 'Vật tư quản lý theo batch: cần Batch No và HSD'
      if (d.mfgDate !== null && d.mfgDate > d.expiryDate) return 'NSX phải trước HSD'
    }
    if (d.qty === null || !(d.qty > 0)) return 'Thiếu số lượng'
    return null
  }

  const submit = async () => {
    if (running.current) return
    const invalid = problem()
    if (invalid !== null || material === null) {
      setError(invalid)
      return
    }
    running.current = true
    setSaving(true)
    setError(null)
    try {
      const batch = !material.batchTracked ? null : known === undefined
        ? { batchNo: d.batchNo.trim(), mfgDate: d.mfgDate, expiryDate: d.expiryDate as DayKey }
        : { batchNo: known.batchNo, mfgDate: known.mfgDate, expiryDate: known.expiryDate }
      await saveOpening(row?.id ?? null, {
        materialId: material.id, warehouseId: d.warehouseId as string, locationId: d.locationId, batch, qty: d.qty as number,
      })
      message.success(`${row === null ? 'Đã thêm' : 'Đã sửa'} tồn đầu ${material.code}`)
      await onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      title={row === null ? 'Thêm tồn đầu' : `Sửa tồn đầu ${material?.code ?? ''}`.trim()}
      onCancel={() => !saving && onClose()}
      width={520}
      {...modalProps}
      footer={(
        <>
          <Button disabled={saving} onClick={onClose}>Huỷ</Button>
          <Button type="primary" loading={saving} onClick={() => void submit()}>Lưu</Button>
        </>
      )}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.lg }} />}
        {row === null ? (
          <>
            <Form.Item label="Vật tư">
              <MaterialSelect
                materials={choices}
                value={d.materialId}
                onChange={(materialId) => set({ materialId, batchNo: '', mfgDate: null, expiryDate: null })}
                mode="input"
              />
            </Form.Item>
            <Form.Item label="Kho / Vị trí">
              <WarehouseLocationSelect
                warehouses={warehouses}
                locations={locations}
                activeOnly
                required
                value={{ warehouseId: d.warehouseId, locationId: d.locationId }}
                onChange={(p) => set(p)}
              />
            </Form.Item>
            {material?.batchTracked && (
              <>
                <Form.Item label="Batch No">
                  <Input aria-label="Batch No" value={d.batchNo} maxLength={100} onChange={(e) => set({ batchNo: e.target.value })} />
                </Form.Item>
                <div style={{ display: 'flex', gap: space.md, flexWrap: 'wrap' }}>
                  <Form.Item label="NSX" style={{ flex: '1 1 140px', minWidth: 0 }}>
                    {known === undefined ? (
                      <DatePicker
                        inputReadOnly={phone}
                        aria-label="NSX"
                        format="DD/MM/YYYY"
                        style={{ width: '100%' }}
                        value={d.mfgDate === null ? null : dayjs(d.mfgDate)}
                        onChange={(x) => set({ mfgDate: toDay(x) })}
                      />
                    ) : <Input aria-label="NSX" disabled value={formatDay(known.mfgDate)} />}
                  </Form.Item>
                  <Form.Item label="HSD" style={{ flex: '1 1 140px', minWidth: 0 }}>
                    {known === undefined ? (
                      <DatePicker
                        inputReadOnly={phone}
                        aria-label="HSD"
                        format="DD/MM/YYYY"
                        style={{ width: '100%' }}
                        value={d.expiryDate === null ? null : dayjs(d.expiryDate)}
                        onChange={(x) => set({ expiryDate: toDay(x) })}
                      />
                    ) : <Input aria-label="HSD" disabled value={formatDay(known.expiryDate)} />}
                  </Form.Item>
                </div>
              </>
            )}
          </>
        ) : (
          <Form.Item label="Vật tư / Kho / Lô">
            <Input
              aria-label="Dòng tồn đầu"
              disabled
              value={[
                `${material?.code ?? ''} · ${material?.name ?? ''}`,
                placeLabel(row.warehouseId, row.locationId, { warehouses, locations }),
                ...(stored === undefined ? [] : [`Lô ${stored.batchNo}`]),
              ].join(' · ')}
            />
          </Form.Item>
        )}
        <Form.Item label={`Số lượng${material === null ? '' : ` (${material.unit})`}`} style={{ marginBottom: 0 }}>
          <VtQtyInput ariaLabel="Số lượng" value={d.qty} onChange={(qty) => set({ qty })} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
