import { Alert, App, Button, DatePicker, Form, Input, Modal } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { InfoTip } from '../../../components/InfoTip'
import { modalProps } from '../../../components/modalChrome'
import type { Asset, DayKey, Location, Warehouse } from '../../../domain/vattu/types'
import { disposeAsset, repairDone } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { WarehouseLocationSelect, type WarehouseLocation } from '../components/WarehouseLocationSelect'

/** A day up to today (the Vietnam day, `today`), today by default. */
function DayField({ label, value, onChange, today }: { label: string; value: DayKey; onChange: (d: DayKey) => void; today: DayKey }) {
  const phone = useFieldPhone()
  return (
    <DatePicker
      inputReadOnly={phone}
      aria-label={label}
      format="DD/MM/YYYY"
      allowClear={false}
      style={{ width: '100%' }}
      value={dayjs(value)}
      disabledDate={(d) => d.format('YYYY-MM-DD') > today}
      onChange={(d) => d !== null && onChange(d.format('YYYY-MM-DD'))}
    />
  )
}

/**
 * Sửa xong (RET-2): an asset waiting for repair goes back in stock at the
 * Kho / vị trí chosen (where it waited, by default) on a day up to today.
 */
export function RepairDoneDialog({ asset, warehouses, locations, today, onClose, onDone }: {
  asset: Asset
  warehouses: Warehouse[]
  locations: Location[]
  today: DayKey
  onClose: () => void
  onDone: () => void
}) {
  const { message } = App.useApp()
  const [place, setPlace] = useState<WarehouseLocation>({ warehouseId: asset.warehouseId, locationId: asset.locationId })
  const [day, setDay] = useState<DayKey>(today)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const save = async () => {
    if (busy.current) return
    if (place.warehouseId === null) {
      setError('Cần chọn kho')
      return
    }
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await repairDone({ assetId: asset.id, warehouseId: place.warehouseId, locationId: place.locationId, on: day })
      message.success(`Tài sản ${asset.mgmtCode} đã sửa xong`)
      onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      title={`Sửa xong ${asset.mgmtCode}`}
      width={520}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Sửa xong</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Ngày sửa xong">
          <DayField label="Ngày sửa xong" value={day} onChange={setDay} today={today} />
        </Form.Item>
        <Form.Item label="Kho / vị trí nhập lại" style={{ marginBottom: 0 }}>
          <WarehouseLocationSelect warehouses={warehouses} locations={locations} value={place} onChange={setPlace} activeOnly required />
        </Form.Item>
      </Form>
    </Modal>
  )
}

/**
 * Thanh lý (RET-2; a lost asset too, B28) of an asset in stock (admin only,
 * R-DISPOSE) or waiting for repair, on a day up to today (today by default), with an optional
 * note. A dialog with fields, so not the ConsequenceModal (whose
 * description is a paragraph); the consequence is said above the fields
 * and the confirm is the danger button.
 */
export function DisposeDialog({ asset, today, onClose, onDone }: {
  asset: Asset
  today: DayKey
  onClose: () => void
  onDone: () => void
}) {
  const { message } = App.useApp()
  const [day, setDay] = useState<DayKey>(today)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const save = async () => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await disposeAsset({ assetId: asset.id, on: day, note: note.trim() === '' ? null : note.trim() })
      message.success(`Đã thanh lý tài sản ${asset.mgmtCode}`)
      onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      title={`Thanh lý tài sản ${asset.mgmtCode}?`}
      width={520}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" danger loading={saving} onClick={() => void save()}>Thanh lý</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        <Alert
          type="warning"
          showIcon
          message={`${asset.mgmtCode} · ${asset.name}`}
          description="Tài sản chuyển sang Đã thanh lý, không cấp phát lại được"
          style={{ marginBottom: space.md }}
        />
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Ngày thanh lý">
          <DayField label="Ngày thanh lý" value={day} onChange={setDay} today={today} />
        </Form.Item>
        <Form.Item
          label={(
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.xs }}>
              Ghi chú
              <InfoTip text="Tài sản bị mất: ghi Mất." />
            </span>
          )}
          style={{ marginBottom: 0 }}
        >
          <Input aria-label="Ghi chú" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
