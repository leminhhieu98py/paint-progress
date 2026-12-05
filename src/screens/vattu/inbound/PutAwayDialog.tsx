import { Alert, App, Button, Modal } from 'antd'
import { useRef, useState } from 'react'
import { modalProps, modalStyles } from '../../../components/modalChrome'
import { useTypeScale } from '../../../components/typeScale'
import { MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import type { Asset, Batch, DayKey, Location, Material, PendingPutAway, Warehouse } from '../../../domain/vattu/types'
import { putAway } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { MaterialImage } from '../components/MaterialImage'
import { StockInFields } from './putAwayFields'
import { emptyStockIn, stockInError, stockInPayload, stockInQty, type StockInDraft } from './putAwayForm'

/** The viewport less the dialog's header, footer and margins. */
const BODY_MAX_HEIGHT = 'calc(100dvh - 200px)'

/**
 * Nhập kho of one delivery (STK-1): what arrived -- its image beside it
 * (C2), the phiếu, the project, what still waits -- then the day, the
 * place (the delivery's Kho nhận first, C4) and the quantity, batches or
 * Mã quản lý. Several put-aways may empty one delivery.
 */
export function PutAwayDialog({
  pending, material, requestNumber, project, warehouses, locations, batches, assets, today, onClose, onDone,
}: {
  pending: PendingPutAway
  material: Material
  requestNumber: string | null
  project: string | null
  warehouses: Warehouse[]
  locations: Location[]
  batches: readonly Batch[]
  assets: readonly Asset[]
  today: DayKey
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const { message } = App.useApp()
  const type = useTypeScale()
  const phone = useFieldPhone()
  // The Kho nhận, when it is still in use.
  const received = warehouses.find((w) => w.id === pending.warehouseId && w.active)?.id ?? null
  const [draft, setDraft] = useState<StockInDraft>(() => emptyStockIn(today, received))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Set synchronously: a double tap puts away once. */
  const running = useRef(false)

  const submit = async () => {
    if (running.current) return
    const invalid = stockInError(draft, material, { max: pending.remaining, batches, assets })
    if (invalid !== null) {
      setError(invalid)
      return
    }
    running.current = true
    setSaving(true)
    setError(null)
    try {
      await putAway({
        deliveryId: pending.deliveryId,
        warehouseId: draft.warehouseId as string,
        locationId: draft.locationId,
        occurredOn: draft.day,
        ...stockInPayload(draft, material, batches),
      })
      message.success(`Đã nhập kho ${formatQty(stockInQty(draft, material))} ${material.unit} ${material.code}`)
      await onDone()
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
      title={`Nhập kho ${material.code}`}
      onCancel={() => !saving && onClose()}
      width={phone ? '100%' : 560}
      {...modalProps}
      // A long form (several batches, many Mã quản lý) scrolls inside the sheet: the footer's action stays in reach.
      styles={{ ...modalStyles, body: { ...modalStyles.body, maxHeight: BODY_MAX_HEIGHT, overflowY: 'auto' } }}
      footer={(
        <>
          <Button disabled={saving} onClick={onClose}>Huỷ</Button>
          <Button type="primary" loading={saving} onClick={() => void submit()}>Nhập kho</Button>
        </>
      )}
    >
      <div style={{ display: 'flex', gap: space.lg, alignItems: 'flex-start', marginBottom: space.lg, minWidth: 0 }}>
        <MaterialImage path={material.imagePath} version={material.updatedAt} size={96} alt={material.name} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0 }}>
          <span style={type.bodyStrong}>{`${material.code} · ${material.name}`}</span>
          <span style={{ ...type.caption, color: palette.textSecondary }}>
            {`${requestNumber ?? MISSING} · ${project ?? MISSING}`}
          </span>
          <span style={type.body}>{`Giao ${formatDay(pending.deliveredOn)} · ${formatQty(pending.qty)} ${material.unit}`}</span>
          <span style={type.bodyStrong}>{`Chờ nhập kho ${formatQty(pending.remaining)} ${material.unit}`}</span>
        </div>
      </div>
      <StockInFields
        value={draft}
        onChange={(d) => {
          setError(null)
          setDraft(d)
        }}
        material={material}
        warehouses={warehouses}
        locations={locations}
        batches={batches}
        today={today}
        dayLabel="Ngày nhập kho"
        maxUnits={Math.floor(pending.remaining)}
      />
      {error !== null && <Alert type="error" showIcon message={error} style={{ marginTop: space.lg }} />}
    </Modal>
  )
}
