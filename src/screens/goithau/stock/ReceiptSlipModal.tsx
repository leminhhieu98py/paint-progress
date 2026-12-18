import { App, DatePicker, Form, Input, InputNumber, Select } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { searchSelectProps } from '../../../components/searchSelect'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { entryDateError, gtToday, workDateWindow } from '../../../domain/goithau/dates'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { DayKey, GtMaterial, GtPackage } from '../../../domain/goithau/types'
import { saveReceiptSlip } from '../../../lib/goithauApi/stock'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtCan } from '../useGtCan'
import { EntryDialog } from './ReceiptForm'
import { SlipLines } from './SlipLines'
import { SLIP_DIALOG_WIDTH, faultOf, receiptSlipError, type SlipError, type SlipLineDraft } from './slipDraft'
import { materialOption } from './stockCells'

/**
 * «Phiếu nhận» (R8-VT-4): one slip of several lines, saved all or nothing by
 * gt_save_receipt_slip -- the day (inside the package's window for a
 * contractor or GS), the slip number and a note, then a line per material
 * received (an active material, not twice, its quantity in its unit). What
 * the server would refuse on its face is said before calling, «Dòng n: …»
 * naming the line, which is marked; the server's own refusals are said as
 * they come, under the lines, the dialog open.
 */
export function ReceiptSlipModal({ materials, pkg, onClose, onSaved }: {
  materials: GtMaterial[]
  pkg: GtPackage
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const { isAdmin } = useGtCan(pkg)
  const phone = useFieldPhone()
  const [today] = useState(gtToday)
  const [day, setDay] = useState<DayKey | null>(today)
  const [slipNo, setSlipNo] = useState('')
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<SlipLineDraft[]>([{ key: 1, materialId: null, qty: null, stepId: null }])
  const [saving, setSaving] = useState(false)
  const [fault, setFault] = useState<SlipError | null>(null)
  const busy = useRef(false)
  // The line «Thêm dòng» added: its material select takes the focus as it mounts.
  const [focusKey, setFocusKey] = useState<number | null>(null)

  const allowed = workDateWindow({
    isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest: null,
  })
  const offered = materials.filter((m) => m.active).map(materialOption)
  const unitOf = (id: string | null) => materials.find((m) => m.id === id)?.unit
  const setLine = (index: number, patch: Partial<SlipLineDraft>) => {
    setLines((ls) => ls.map((l, i) => (i === index ? { ...l, ...patch } : l)))
    // A marked line that changes is no longer the one refused.
    if (fault?.line === index + 1) setFault(null)
  }
  const status = (index: number) => (fault?.line === index + 1 ? 'error' as const : undefined)

  const save = async () => {
    if (busy.current) return
    const slip = slipNo.trim()
    const header = entryDateError({
      isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, day,
    }) ?? (slip.length > 50 ? GT_MSG.slipTooLong : null) ?? (note.trim().length > 1000 ? GT_MSG.noteTooLong : null)
    const draft = header === null ? receiptSlipError(lines, materials) : { line: null, message: header }
    setFault(draft)
    if (draft !== null || day === null) return
    busy.current = true
    setSaving(true)
    try {
      await saveReceiptSlip({
        packageId: pkg.id,
        workDate: day,
        slipNo: slip === '' ? null : slip,
        note: note.trim(),
        lines: lines.map((l) => ({ materialId: l.materialId as string, qty: l.qty as number })),
      })
      message.success('Đã lưu phiếu nhận')
      onSaved()
    } catch (e) {
      setFault(faultOf((e as Error).message))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <EntryDialog title="Phiếu nhận" saving={saving} width={SLIP_DIALOG_WIDTH} onCancel={onClose} onSave={() => void save()}>
      <Form layout="vertical" component="div">
        <Form.Item label="Ngày" required>
          <DatePicker
            aria-label="Ngày"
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
        <Form.Item label="Số phiếu">
          <Input aria-label="Số phiếu" maxLength={50} value={slipNo} onChange={(e) => setSlipNo(e.target.value)} />
        </Form.Item>
        <Form.Item label="Ghi chú">
          <Input.TextArea
            aria-label="Ghi chú"
            maxLength={1000}
            autoSize={{ minRows: 2, maxRows: 5 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Form.Item>
        <SlipLines
          keys={lines.map((l) => l.key)}
          error={fault?.message ?? null}
          onAdd={() => {
            const key = Math.max(...lines.map((l) => l.key)) + 1
            setLines((ls) => [...ls, { key, materialId: null, qty: null, stepId: null }])
            setFocusKey(key)
          }}
          onRemove={(index) => {
            setLines((ls) => ls.filter((_l, i) => i !== index))
            setFault(null)
          }}
          fields={[
            {
              key: 'material',
              title: 'Vật tư',
              render: (index) => (
                <Select<string>
                  aria-label={`Vật tư dòng ${index + 1}`}
                  {...searchSelectProps}
                  autoFocus={lines[index].key === focusKey}
                  placeholder="Chọn vật tư"
                  status={status(index)}
                  value={lines[index].materialId ?? undefined}
                  onChange={(v) => setLine(index, { materialId: v })}
                  options={offered}
                  style={{ width: '100%' }}
                />
              ),
            },
            {
              key: 'qty',
              title: 'Số lượng',
              width: 200,
              render: (index) => (
                <InputNumber<number>
                  aria-label={`Số lượng dòng ${index + 1}`}
                  {...viNumberInputProps}
                  inputMode="decimal"
                  status={status(index)}
                  suffix={unitOf(lines[index].materialId)}
                  value={lines[index].qty}
                  onChange={(v) => setLine(index, { qty: v ?? null })}
                  style={{ width: '100%' }}
                />
              ),
            },
          ]}
        />
      </Form>
    </EntryDialog>
  )
}
