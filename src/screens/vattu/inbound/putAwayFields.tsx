import { Button, DatePicker, Form, Input } from 'antd'
import dayjs from 'dayjs'
import { useState } from 'react'
import { IconAction } from '../../../components/IconAction'
import { useTypeScale } from '../../../components/typeScale'
import { formatDay } from '../../../domain/vattu/format'
import type { Batch, DayKey, Location, Material, Warehouse } from '../../../domain/vattu/types'
import { palette, space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { VtQtyInput } from '../components/VtQtyInput'
import { WarehouseLocationSelect } from '../components/WarehouseLocationSelect'
import {
  existingBatch, generateCodes, isAssetMaterial, newPart, resizeCodes, type PartDraft, type StockInDraft,
} from './putAwayForm'

const toDay = (d: dayjs.Dayjs | null): DayKey | null => (d === null ? null : d.format('YYYY-MM-DD'))

/**
 * The fields of a put-away (STK-1) and of Nhập khác (STK-2), one column
 * (designed at 390 px first): the day (up to today), the warehouse and its
 * location, then what goes in -- a quantity; for a batch-tracked material
 * one or more batches (Batch No, NSX optional, HSD), a stored batch's dates
 * shown and locked (B16); for CCDC/MMTB a whole number of units and one Mã
 * quản lý each, which a prefix and a start number fill in.
 */
export function StockInFields({ value, onChange, material, warehouses, locations, batches, today, dayLabel, maxUnits }: {
  value: StockInDraft
  onChange: (next: StockInDraft) => void
  material: Material
  warehouses: Warehouse[]
  locations: Location[]
  batches: readonly Batch[]
  today: DayKey
  dayLabel: string
  /** CCDC/MMTB: the most units (and Mã quản lý inputs) this entry takes. */
  maxUnits: number
}) {
  const phone = useFieldPhone()
  return (
    <Form layout="vertical" component="div" style={{ minWidth: 0 }}>
      <Form.Item label={dayLabel}>
        <DatePicker
          inputReadOnly={phone}
          aria-label={dayLabel}
          format="DD/MM/YYYY"
          allowClear={false}
          style={{ width: '100%' }}
          value={dayjs(value.day)}
          // Today is the Vietnam day (`today`), not the browser's clock.
          disabledDate={(d) => d.format('YYYY-MM-DD') > today}
          onChange={(d) => onChange({ ...value, day: toDay(d) ?? value.day })}
        />
      </Form.Item>
      <Form.Item label="Kho / Vị trí">
        <WarehouseLocationSelect
          warehouses={warehouses}
          locations={locations}
          activeOnly
          required
          value={{ warehouseId: value.warehouseId, locationId: value.locationId }}
          onChange={(p) => onChange({ ...value, ...p })}
        />
      </Form.Item>
      {isAssetMaterial(material)
        ? <AssetCodes value={value} onChange={onChange} unit={material.unit} maxUnits={maxUnits} />
        : material.batchTracked
          ? <BatchParts value={value} onChange={onChange} material={material} batches={batches} />
          : (
            <Form.Item label={`Số lượng (${material.unit})`} style={{ marginBottom: 0 }}>
              <VtQtyInput
                ariaLabel="Số lượng"
                value={value.parts[0]?.qty ?? null}
                onChange={(qty) => onChange({ ...value, parts: [{ ...(value.parts[0] ?? newPart()), qty }] })}
              />
            </Form.Item>
          )}
    </Form>
  )
}

/** One or more batches of a batch-tracked material, each with its quantity. */
function BatchParts({ value, onChange, material, batches }: {
  value: StockInDraft
  onChange: (next: StockInDraft) => void
  material: Material
  batches: readonly Batch[]
}) {
  const phone = useFieldPhone()
  const type = useTypeScale()
  const setPart = (key: string, patch: Partial<PartDraft>) =>
    onChange({ ...value, parts: value.parts.map((p) => (p.key === key ? { ...p, ...patch } : p)) })
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
      {value.parts.map((p, i) => {
        const n = i + 1
        const stored = existingBatch(material.id, p.batchNo, batches)
        return (
          <div
            key={p.key}
            role="group"
            aria-label={`Lô ${n}`}
            style={{ border: `1px solid ${palette.borderSplit}`, borderRadius: 11, padding: space.md, minWidth: 0 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm }}>
              <span style={type.label}>{`Lô ${n}`}</span>
              {value.parts.length > 1 && (
                <IconAction
                  verb="delete"
                  label={`Bỏ lô ${n}`}
                  onClick={() => onChange({ ...value, parts: value.parts.filter((x) => x.key !== p.key) })}
                />
              )}
            </div>
            <Form.Item label="Batch No">
              <Input
                aria-label={`Batch No ${n}`}
                value={p.batchNo}
                maxLength={100}
                onChange={(e) => setPart(p.key, { batchNo: e.target.value })}
              />
            </Form.Item>
            <div style={{ display: 'flex', gap: space.md, flexWrap: 'wrap' }}>
              <Form.Item label="NSX" style={{ flex: '1 1 140px', minWidth: 0 }}>
                {stored === undefined ? (
                  <DatePicker
                    inputReadOnly={phone}
                    aria-label={`NSX ${n}`}
                    format="DD/MM/YYYY"
                    style={{ width: '100%' }}
                    value={p.mfgDate === null ? null : dayjs(p.mfgDate)}
                    onChange={(d) => setPart(p.key, { mfgDate: toDay(d) })}
                  />
                ) : <Input aria-label={`NSX ${n}`} disabled value={formatDay(stored.mfgDate)} />}
              </Form.Item>
              <Form.Item label="HSD" style={{ flex: '1 1 140px', minWidth: 0 }}>
                {stored === undefined ? (
                  <DatePicker
                    inputReadOnly={phone}
                    aria-label={`HSD ${n}`}
                    format="DD/MM/YYYY"
                    style={{ width: '100%' }}
                    value={p.expiryDate === null ? null : dayjs(p.expiryDate)}
                    onChange={(d) => setPart(p.key, { expiryDate: toDay(d) })}
                  />
                ) : <Input aria-label={`HSD ${n}`} disabled value={formatDay(stored.expiryDate)} />}
              </Form.Item>
            </div>
            <Form.Item label={`Số lượng (${material.unit})`} style={{ marginBottom: 0 }}>
              <VtQtyInput ariaLabel={`Số lượng lô ${n}`} value={p.qty} onChange={(qty) => setPart(p.key, { qty })} />
            </Form.Item>
          </div>
        )
      })}
      <div>
        <Button onClick={() => onChange({ ...value, parts: [...value.parts, newPart()] })}>Thêm lô</Button>
      </div>
    </div>
  )
}

/** CCDC/MMTB: a whole number of units, one Mã quản lý each (B34, CR-11). */
function AssetCodes({ value, onChange, unit, maxUnits }: {
  value: StockInDraft
  onChange: (next: StockInDraft) => void
  unit: string
  maxUnits: number
}) {
  const [prefix, setPrefix] = useState('')
  const [start, setStart] = useState('1')
  // Never more inputs than the entry may take, whatever was typed.
  const n = Math.min(value.count ?? 0, maxUnits)
  const codes = resizeCodes(value.codes, n)
  return (
    <>
      <Form.Item label={`Số lượng (${unit})`}>
        <VtQtyInput
          ariaLabel="Số lượng"
          integer
          max={maxUnits}
          value={value.count}
          onChange={(count) => onChange({ ...value, count, codes: resizeCodes(value.codes, Math.min(count ?? 0, maxUnits)) })}
        />
      </Form.Item>
      {n > 0 && (
        <>
          <div style={{ display: 'flex', gap: space.md, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Form.Item label="Tiền tố" style={{ flex: '1 1 120px', minWidth: 0 }}>
              <Input aria-label="Tiền tố" value={prefix} maxLength={50} onChange={(e) => setPrefix(e.target.value)} />
            </Form.Item>
            <Form.Item label="Số bắt đầu" style={{ flex: '1 1 100px', minWidth: 0 }}>
              <Input aria-label="Số bắt đầu" inputMode="numeric" value={start} maxLength={9} onChange={(e) => setStart(e.target.value)} />
            </Form.Item>
            <Form.Item style={{ flex: 'none' }}>
              <Button
                disabled={generateCodes(prefix, start, n).length === 0}
                onClick={() => onChange({ ...value, codes: generateCodes(prefix, start, n) })}
              >
                Tạo mã
              </Button>
            </Form.Item>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
            {codes.map((c, i) => (
              <Input
                // A code's place in the list is its identity.
                key={i}
                aria-label={`Mã quản lý ${i + 1}`}
                placeholder={`Mã quản lý ${i + 1}`}
                value={c}
                maxLength={100}
                onChange={(e) => onChange({ ...value, codes: codes.map((x, j) => (j === i ? e.target.value : x)) })}
              />
            ))}
          </div>
        </>
      )}
    </>
  )
}
