import { Alert, App, Button, DatePicker, Drawer, Form, Input, InputNumber, Modal, Select } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState, type ReactNode } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { entryDateError, gtToday, workDateWindow } from '../../../domain/goithau/dates'
import { GT_MSG } from '../../../domain/goithau/messages'
import { receiptDraftError } from '../../../domain/goithau/stock'
import type { DayKey, GtMaterial, GtPackage, GtReceipt, GtStockRow } from '../../../domain/goithau/types'
import { saveReceipt } from '../../../lib/goithauApi/stock'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtCan } from '../useGtCan'
import { materialOption } from './stockCells'

/** Below this a stock is a float's rounding of 0, not a shortage. */
const ZERO = 1e-9

/**
 * The shell of a receipt or issue form: phone-first, a full-height bottom
 * drawer on a phone (the footer under the thumb), a dialog on a wider
 * screen. Huỷ is held while a save is on its way.
 */
export function EntryDialog({ title, saving, width, onCancel, onSave, children }: {
  title: string
  saving: boolean
  /** The dialog's width from 768 px (antd's default without); a phone always takes the full drawer. */
  width?: number
  onCancel: () => void
  onSave: () => void
  children: ReactNode
}) {
  const phone = useFieldPhone()
  const cancel = () => {
    if (!saving) onCancel()
  }
  const buttons = [
    <Button key="cancel" disabled={saving} onClick={cancel} style={phone ? { flex: '1 1 0' } : undefined}>Huỷ</Button>,
    <Button key="ok" type="primary" loading={saving} onClick={onSave} style={phone ? { flex: '1 1 0' } : undefined}>
      Lưu
    </Button>,
  ]
  if (phone) {
    return (
      <Drawer
        open
        title={title}
        placement="bottom"
        height="100%"
        onClose={cancel}
        destroyOnHidden
        footer={<div style={{ display: 'flex', gap: space.sm }}>{buttons}</div>}
        styles={{
          body: { paddingLeft: space.lg, paddingRight: space.lg },
          footer: { padding: `${space.md}px ${space.lg}px calc(${space.md}px + env(safe-area-inset-bottom, 0px))` },
        }}
      >
        {children}
      </Drawer>
    )
  }
  return (
    <Modal open title={title} onCancel={cancel} {...modalProps} width={width} footer={buttons}>
      {children}
    </Modal>
  )
}

/**
 * «Sửa dòng phiếu nhận» (GT-STK-1, R8-VT-4): one stored receipt line -- the
 * day (inside the package's window for a contractor or GS), an active
 * material or the line's own, the quantity in the material's unit, the slip
 * number (read-only on a line saved with a slip: its lines share it) and a
 * note. New receipts are slips (`ReceiptSlipModal`). What the server would
 * refuse on its face, including an edit that takes the former material's
 * stock below 0 (GT-STK-5), is said before calling; the server's own
 * refusals are said as they come, the form open.
 */
export function ReceiptForm({ open, initial, materials, stock, pkg, onClose, onSaved }: {
  open: boolean
  /** The receipt line edited. */
  initial: GtReceipt
  materials: GtMaterial[]
  stock: GtStockRow[]
  pkg: GtPackage
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const { isAdmin } = useGtCan(pkg)
  const phone = useFieldPhone()
  const [today] = useState(gtToday)
  const [day, setDay] = useState<DayKey | null>(initial.workDate)
  const [materialId, setMaterialId] = useState<string | null>(initial.materialId)
  const [qty, setQty] = useState<number | null>(initial.qty)
  const [slipNo, setSlipNo] = useState(initial.slipNo ?? '')
  const [note, setNote] = useState(initial.note)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  // A line saved with a slip shares its number with the slip's other lines (CR5-14).
  const slipLocked = (initial.slipId ?? null) !== null

  if (!open) return null
  const allowed = workDateWindow({
    isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest: null,
  })
  const material = materials.find((m) => m.id === materialId) ?? null
  const offered = materials.filter((m) => m.active || m.id === initial.materialId)

  /** An edit that leaves the former material with less than it has issued (R3-STOCK: totals). */
  const negative = (): boolean => {
    const row = stock.find((s) => s.materialId === initial.materialId)
    const kept = materialId === initial.materialId ? qty ?? 0 : 0
    return (row?.received ?? 0) - initial.qty + kept - (row?.issued ?? 0) < -ZERO
  }

  const save = async () => {
    if (busy.current) return
    const slip = slipNo.trim()
    const draft = entryDateError({
      isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, day,
    }) ?? receiptDraftError({ material, qty, slipNo: slip === '' ? null : slip, note: note.trim() })
      ?? (negative() ? GT_MSG.receiptNegative : null)
    setError(draft)
    if (draft !== null || material === null || qty === null || day === null) return
    busy.current = true
    setSaving(true)
    try {
      await saveReceipt({
        id: initial.id,
        packageId: pkg.id,
        workDate: day,
        materialId: material.id,
        qty,
        slipNo: slip === '' ? null : slip,
        note: note.trim(),
      })
      message.success('Đã lưu phiếu nhận')
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <EntryDialog
      title="Sửa dòng phiếu nhận"
      saving={saving}
      onCancel={onClose}
      onSave={() => void save()}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Ngày nhận" required>
          <DatePicker
            aria-label="Ngày nhận"
            format="DD/MM/YYYY"
            allowClear={false}
            inputReadOnly={phone}
            value={day === null ? null : dayjs(day)}
            disabledDate={(x) => {
              const k = x.format('YYYY-MM-DD')
              return k < allowed.min || k > allowed.max
            }}
            onChange={(x) => setDay(x ? x.format('YYYY-MM-DD') : null)}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Vật tư" required>
          <Select<string>
            aria-label="Vật tư"
            {...searchSelectProps}
            placeholder="Chọn vật tư"
            value={materialId ?? undefined}
            onChange={setMaterialId}
            options={offered.map(materialOption)}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Số lượng" required>
          <InputNumber<number>
            aria-label="Số lượng"
            {...viNumberInputProps}
            inputMode="decimal"
            suffix={material?.unit}
            value={qty}
            onChange={(v) => setQty(v ?? null)}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Số phiếu">
          <Input
            aria-label="Số phiếu"
            maxLength={50}
            readOnly={slipLocked}
            value={slipNo}
            onChange={(e) => setSlipNo(e.target.value)}
          />
        </Form.Item>
        <Form.Item label="Ghi chú" style={{ marginBottom: 0 }}>
          <Input.TextArea
            aria-label="Ghi chú"
            maxLength={1000}
            autoSize={{ minRows: 2, maxRows: 5 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Form.Item>
      </Form>
    </EntryDialog>
  )
}
