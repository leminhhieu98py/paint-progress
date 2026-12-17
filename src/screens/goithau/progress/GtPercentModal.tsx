import { Alert, App, Button, DatePicker, Input, InputNumber, Modal, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo, useState, type ReactNode } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { IconAction } from '../../../components/IconAction'
import { modalProps } from '../../../components/modalChrome'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { canUndo, formatDay, gtToday, workDateError, workDateWindow } from '../../../domain/goithau/dates'
import { formatPctValue } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { DayKey, GtItem, GtPackage, GtPctEvent, GtStep } from '../../../domain/goithau/types'
import { pctsError, textLength } from '../../../domain/goithau/validation'
import { setItemPcts, undoPctEvent } from '../../../lib/goithauApi/progress'
import { formatAreaM2 } from '../../../lib/format'
import { fieldError, fieldType, space } from '../../../theme'
import { useGtCan } from '../useGtCan'
import { WasteFields } from './WasteFields'
import { EMPTY_WASTE, wasteError, wastePayload, type WasteDraft } from './wasteDraft'

/** The field labels of the zone dialog (CellStageModal), so both dialogs read alike. */
const fieldLabel = { display: 'block', marginBottom: 4, ...fieldType.label } as const

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
      <Typography.Text type="secondary">{label}</Typography.Text>
      <Typography.Text strong>{children}</Typography.Text>
    </div>
  )
}

function FieldError({ text }: { text: string | null }) {
  if (text === null) return null
  return (
    <div role="alert" style={{ marginTop: 3, ...fieldType.caption, lineHeight: 1.35, color: fieldError }}>
      {text}
    </div>
  )
}

/**
 * A percent item's progress (GT-UPD-5, R-PCT): each step's cumulative % of
 * the item's area, every step sent in one batch. A later step ahead of the
 * one before it is refused here as the server would; a step going down is
 * allowed with the decrease warning. The server's refusal stays in the
 * dialog, which stays open. «Hoàn tác» takes back the item's latest batch
 * (GT-UPD-7, CR-17). Every save carries its «Giờ hao phí» (R8-WASTE-1),
 * on the batch's first event server-side (CR5-8). A read-only role sees the
 * steps' % and Đóng.
 */
export function GtPercentModal({
  open, item, label, steps, pcts, latestBatch, pkg, readOnly, onClose, onSaved,
}: {
  open: boolean
  item: GtItem
  /** The item as the tree numbers it, "1.2 Floor CD". */
  label: string
  /** The package's steps; the item's are picked out. */
  steps: GtStep[]
  /** The current % per step id; a step without one is at 0. */
  pcts: Record<string, number>
  /** The item's latest live batch, null before its first. */
  latestBatch: GtPctEvent[] | null
  pkg: GtPackage
  readOnly: boolean
  onClose: () => void
  /** After a write that landed: the page reads the package again. */
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const { isAdmin, can } = useGtCan(pkg)
  const [today] = useState(gtToday)
  const ordered = useMemo(
    () => steps.filter((s) => s.itemId === item.id).sort((a, b) => a.seq - b.seq),
    [steps, item.id],
  )
  const current = (stepId: string): number => pcts[stepId] ?? 0
  const [values, setValues] = useState<Record<string, number | null>>(
    () => Object.fromEntries(ordered.map((s) => [s.id, current(s.id)])),
  )
  const [day, setDay] = useState<DayKey>(today)
  const [note, setNote] = useState('')
  const [waste, setWaste] = useState<WasteDraft>(EMPTY_WASTE)
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [undoOpen, setUndoOpen] = useState(false)
  const [undoBusy, setUndoBusy] = useState(false)
  const [undoError, setUndoError] = useState<string | null>(null)

  const lastDay = latestBatch?.[0]?.workDate ?? null
  const dateWindow = { isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest: lastDay }
  const { min, max } = workDateWindow(dateWindow)
  const pctError = pctsError(ordered, values)
  const noChange = ordered.every((s) => values[s.id] === current(s.id))
  const dateError = workDateError({ ...dateWindow, day, latestLabel: `Hạng mục ${item.name}` })
  const wasteProblem = wasteError(waste)
  const decrease = ordered.some((s) => {
    const v = values[s.id]
    return v !== null && v !== undefined && v < current(s.id)
  })

  const undoable = latestBatch !== null && latestBatch.length > 0 && can('undo') && canUndo({
    isAdmin, today, editWindowDays: pkg.editWindowDays, workDate: latestBatch[0].workDate, isLatest: true,
    undone: latestBatch[0].undoneAt !== null, pkgStatus: pkg.status,
  })

  const save = async () => {
    if (busy) return
    setAttempted(true)
    setServerError(null)
    if (pctError !== null || dateError !== null || wasteProblem !== null) return
    if (textLength(note) > 1000) {
      setServerError(GT_MSG.noteTooLong)
      return
    }
    if (noChange) {
      setServerError(GT_MSG.noChanges)
      return
    }
    setBusy(true)
    try {
      await setItemPcts({
        itemId: item.id,
        pcts: ordered.map((s) => ({ stepId: s.id, pct: values[s.id] as number })),
        workDate: day,
        note,
        ...wastePayload(waste),
      })
      message.success('Đã cập nhật % hạng mục')
      onSaved()
      onClose()
    } catch (e) {
      setServerError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    if (latestBatch === null || latestBatch.length === 0 || undoBusy) return
    setUndoBusy(true)
    setUndoError(null)
    try {
      await undoPctEvent(Math.min(...latestBatch.map((e) => e.id)))
      message.success('Đã hoàn tác')
      setUndoOpen(false)
      onSaved()
      onClose()
    } catch (e) {
      setUndoError((e as Error).message)
    } finally {
      setUndoBusy(false)
    }
  }

  const columns: ColumnsType<GtStep> = [
    {
      title: 'Bước',
      key: 'step',
      render: (_v, s) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
          <span aria-hidden style={{ width: 12, height: 12, borderRadius: '50%', flex: 'none', background: s.color }} />
          {s.name}
        </span>
      ),
    },
    { title: 'Hiện tại (%)', key: 'current', align: 'center', render: (_v, s) => formatPctValue(current(s.id)) },
    ...(readOnly ? [] : [{
      title: 'Mới (%)',
      key: 'next',
      align: 'center' as const,
      width: 110,
      render: (_v: unknown, s: GtStep) => (
        <InputNumber
          aria-label={`Mới (%) ${s.name}`}
          min={0}
          max={100}
          step={1}
          {...viNumberInputProps}
          style={{ width: '100%' }}
          value={values[s.id]}
          onChange={(v) => {
            setValues((prev) => ({ ...prev, [s.id]: v === null || v === undefined ? null : Number(v) }))
            setServerError(null)
          }}
        />
      ),
    }]),
  ]

  return (
    <>
      <Modal
        open={open}
        title={readOnly ? label : `Nhập % · ${label}`}
        onCancel={onClose}
        {...modalProps}
        footer={readOnly
          ? <Button onClick={onClose}>Đóng</Button>
          : (
            <>
              <Button onClick={onClose}>Huỷ</Button>
              <Button type="primary" loading={busy} onClick={() => void save()}>Lưu</Button>
            </>
          )}
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Field label="Diện tích (m²)">{item.areaM2 === null ? '-' : formatAreaM2(item.areaM2)}</Field>
            <Field label="Cập nhật gần nhất">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
                {formatDay(lastDay)}
                {!readOnly && undoable && (
                  <IconAction verb="undoEvent" label="Hoàn tác lần nhập này" onClick={() => setUndoOpen(true)} />
                )}
              </span>
            </Field>
          </div>

          <Table<GtStep>
            rowKey={(s) => s.id}
            dataSource={ordered}
            columns={columns}
            pagination={false}
            scroll={{ x: 'max-content' }}
          />
          {!readOnly && attempted && <FieldError text={pctError} />}

          {!readOnly && (
            <>
              <div>
                <label htmlFor="gt-pct-date" style={fieldLabel}>Ngày thi công</label>
                <DatePicker
                  id="gt-pct-date"
                  aria-label="Ngày thi công"
                  format="DD/MM/YYYY"
                  allowClear={false}
                  inputReadOnly
                  style={{ width: '100%' }}
                  status={attempted && dateError !== null ? 'error' : undefined}
                  value={dayjs(day)}
                  disabledDate={(d) => {
                    const key = d.format('YYYY-MM-DD')
                    return key < min || key > max
                  }}
                  onChange={(d) => {
                    if (d) setDay(d.format('YYYY-MM-DD'))
                    setServerError(null)
                  }}
                />
                {attempted && <FieldError text={dateError} />}
              </div>
              <WasteFields
                idPrefix="gt-pct"
                draft={waste}
                error={attempted ? wasteProblem : null}
                onChange={(next) => {
                  setWaste(next)
                  setServerError(null)
                }}
              />
              <div>
                <label htmlFor="gt-pct-note" style={fieldLabel}>
                  Ghi chú{' '}
                  <Typography.Text type="secondary" style={{ fontWeight: fieldType.body.fontWeight }}>
                    không bắt buộc
                  </Typography.Text>
                </label>
                <Input.TextArea id="gt-pct-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            </>
          )}

          {!readOnly && decrease && <Alert type="error" showIcon message="Tiến độ giảm so với hiện tại" />}
          {serverError !== null && <Alert type="error" showIcon message={serverError} />}
        </Space>
      </Modal>
      {latestBatch !== null && latestBatch.length > 0 && (
        <ConsequenceModal
          open={undoOpen}
          tone="warn"
          title="Hoàn tác cập nhật?"
          consequences={[`Hoàn tác cả ${latestBatch.length} bước của lần nhập ngày ${formatDay(latestBatch[0].workDate)}`]}
          okText="Hoàn tác"
          confirmLoading={undoBusy}
          error={undoError}
          onOk={() => void undo()}
          onCancel={() => {
            setUndoOpen(false)
            setUndoError(null)
          }}
        />
      )}
    </>
  )
}
