import { Alert, Button, Input, InputNumber, Modal, Select, Space, Typography } from 'antd'
import { modalProps } from '../../components/modalChrome'
import { fieldError, fieldType, palette } from '../../theme'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { describeZone } from '../../domain/plan'
import { WASTE_REASONS, wasteReasonLabel } from '../../domain/effort'
import { isBackwards } from '../../domain/stageFlow'
import { EMPTY_EFFORT, type Cell, type Effort, type Stage } from '../../domain/types'
import { DEFAULT_QUANTITY_LABEL, DEFAULT_UNIT } from '../../domain/unit'
import { formatAreaM2 } from '../../lib/format'
import { listCellNotes, type CellNote } from '../../lib/progressApi'
import { NoteThread } from '../../components/NoteThread'
import { searchSelectProps } from '../../components/searchSelect'
import { viNumberInputProps } from '../../components/viNumberInput'

/**
 * antd's Select cannot carry `null` as an option value (it is indistinguishable
 * from "no selection"), so "not started" needs a sentinel. It never leaves this
 * module: onCommit receives null.
 */
export const NOT_STARTED_VALUE = '__not-started__'

const NOT_STARTED_LABEL = 'Chưa bắt đầu'

/**
 * The dialog's own words. Another module that records progress through this
 * dialog (Gói thầu: zones, steps) names things its own way; the defaults are
 * the deck's, and a caller replaces only the labels it passes.
 */
export interface CellStageCopy {
  title: (code: string, workName?: string) => string
  codeLabel: string
  currentLabel: string
  stageLabel: string
  pickStageError: string
  backwardsTitle: string
  backwardsDescription: string
  noteLabel: string
}

// Exported beside the dialog so a wrapping caller can build on these words;
// the cost is a full reload of this file on a dev hot update, nothing at runtime.
// eslint-disable-next-line react/only-export-components
export const DEFAULT_CELL_STAGE_COPY: CellStageCopy = {
  title: (code, workName) => `Ô ${code}${workName ? ` · ${workName}` : ''}`,
  codeLabel: 'Mã ô',
  currentLabel: 'Công đoạn hiện tại',
  stageLabel: 'Công đoạn',
  pickStageError: 'Chọn công đoạn cho ô này.',
  backwardsTitle: 'Đang chuyển ô về công đoạn trước',
  backwardsDescription: 'Lưu lần này hạ tiến độ đã ghi của ô về công đoạn đã chọn.',
  noteLabel: 'Ghi chú cho quản trị viên',
}

const EMPTY_NAMES = { leadName: '', painterName: '' }
/** Every field's label, one step for all of them (TYP-01 on the field scale, GS-10). */
const fieldLabel = { display: 'block', marginBottom: 4, ...fieldType.label } as const

/** The red star every compulsory field carries (Feedback Rv4). */
function Required() {
  return <span aria-label="bắt buộc" style={{ color: fieldError }}>*</span>
}

/** One field's complaint, under the field it belongs to. */
function FieldError({ text }: { text?: string }) {
  if (!text) return null
  return (
    <div role="alert" style={{ marginTop: 3, ...fieldType.caption, lineHeight: 1.35, color: fieldError }}>
      {text}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
      <Typography.Text type="secondary">{label}</Typography.Text>
      <Typography.Text strong>{children}</Typography.Text>
    </div>
  )
}

export function CellStageModal({
  cell,
  stages,
  open,
  onClose,
  onCommit,
  authorNames = {},
  workName,
  quantityLabel = DEFAULT_QUANTITY_LABEL,
  unit = DEFAULT_UNIT,
  zones = [],
  readOnly = false,
  defaultEffortNames = EMPTY_NAMES,
  employees = [],
  loadNotes = listCellNotes,
  effort: effortMode = 'required',
  extraFields,
  copy: copyOverrides,
  currentText,
  compare,
  codeText,
}: {
  cell: Cell | null
  stages: Stage[]
  open: boolean
  onClose: () => void
  /**
   * Fire and forget. The caller owns the optimistic update and the rollback, and
   * must not reject: spec §11 row 1 wants the chart to move with no perceptible
   * delay, so this modal closes immediately rather than awaiting the write.
   */
  onCommit: (cellId: string, stageId: string | null, note: string, effort: Effort) => void
  /**
   * Full names by user id, for signing notes whose author the tablet cannot
   * read from `profiles`. The screen loads it once per project through
   * `coworker_names()`; empty when that failed, and the thread says so per note.
   */
  authorNames?: Record<string, string>
  /**
   * The work this stage is recorded for (0024). In the title, because a bay
   * now holds one stage per work and "Ô R1C1" alone no longer says which.
   */
  workName?: string
  /** The active work's quantity and unit (RV6-35), for the bay's figure. */
  quantityLabel?: string
  unit?: string
  /**
   * The zones this bay is planned in, one line each (Feedback Rv2, item 7).
   * The tablet has no hover, so the plan the laptop shows on mouse-over is
   * carried here instead -- and shown whether or not the overlay is on,
   * because the plan is a fact about the bay, not a view of it.
   */
  zones?: { name: string; stageName: string; range: string }[]
  /**
   * A viewer (0028) opens a bay to read it: the facts, the plan and the
   * notes, and one button to close. No stage control and no note box -- the
   * database refuses the write anyway, and a control that fails is worse than
   * none.
   */
  readOnly?: boolean
  /**
   * The crew names from the last update this session (Feedback Rv2, item 11).
   * The same nhóm trưởng ticks fifty bays a day; seeding the two name fields
   * from the previous commit means picking them once. Hours are never seeded:
   * they are about THIS bay.
   */
  defaultEffortNames?: { leadName: string; painterName: string }
  /**
   * The shared staff roster (Feedback Rv4), active names only. The two crew
   * fields pick from this and nothing else: typed names gave three spellings
   * of one team and no way to add up its hours.
   *
   * Empty is a real state -- a project whose admin has not filled the roster
   * yet -- and the dialog says so rather than offering an empty box.
   */
  employees?: string[]
  /**
   * Reads the bay's earlier notes. The deck's own `listCellNotes` by default;
   * another module hands its own reader. Read once per bay: a new function on
   * a later render is used from the next bay on, not re-fetched.
   */
  loadNotes?: (cellId: string) => Promise<CellNote[]>
  /**
   * 'off' for a module that records no man-hours: no Giờ công block (nor its
   * roster warning), none of its complaints, and `EMPTY_EFFORT` sent.
   */
  effort?: 'required' | 'off'
  /** The caller's own fields, right after the stage picker; not for a viewer. */
  extraFields?: ReactNode
  /** Labels to replace; the rest stay `DEFAULT_CELL_STAGE_COPY`. */
  copy?: Partial<CellStageCopy>
  /** Said in place of the current stage's name (several zones on different stages: "Khác nhau"). */
  currentText?: string
  /**
   * Replaces the two judgements made against the bay's own stage, for a
   * caller whose "current" is not one stage id (several zones at once).
   */
  compare?: {
    isBackwards: (chosen: string | null) => boolean
    isUnchanged: (chosen: string | null) => boolean
  }
  /**
   * The bay's code as the screen names it: «<layout> · <code>» on a deck with
   * several drawings (R8-SAN-7, `layoutCodeLabel`). The code itself by default.
   */
  codeText?: string
}) {
  // A label passed as undefined keeps its default rather than blanking it.
  const copy: CellStageCopy = {
    ...DEFAULT_CELL_STAGE_COPY,
    ...Object.fromEntries(Object.entries(copyOverrides ?? {}).filter(([, v]) => v !== undefined)),
  }
  const effortOff = effortMode === 'off'
  const [choice, setChoice] = useState<string>(NOT_STARTED_VALUE)
  const [note, setNote] = useState('')
  /**
   * The effort typed for THIS bay, keyed by the bay id and matched on render
   * (as the note thread is): a bay the foreman has not touched shows the seed
   * -- blank hours, the crew names from the last update -- and typing on R1C1
   * is never sent as R1C2's. No effect and no synchronous setState.
   */
  const [effortFor, setEffortFor] = useState<{ cellId: string | null; effort: Effort } | null>(null)
  /**
   * Whether the foreman has pressed Xác nhận yet.
   *
   * Everything Linh made compulsory in Rv4 is checked on every render, but the
   * complaints are held back until then: a dialog that opens covered in red
   * tells a foreman he has done something wrong before he has done anything at
   * all. The button stays enabled and answers when pressed -- a disabled button
   * with no explanation is the worst of both.
   */
  const [attempted, setAttempted] = useState(false)
  const effort: Effort = effortFor !== null && effortFor.cellId === (cell?.id ?? null)
    ? effortFor.effort
    : { ...EMPTY_EFFORT, leadName: defaultEffortNames.leadName, painterName: defaultEffortNames.painterName }
  const setEffort = (next: Effort) => setEffortFor({ cellId: cell?.id ?? null, effort: next })

  // Keyed on the cell's ID only, deliberately. A realtime update to the cell
  // being edited must not silently rewrite the foreman's pending selection --
  // and re-running on every stageId change would do exactly that, including
  // straight after this modal's own optimistic update.
  useEffect(() => {
    setChoice(cell?.stageId ?? NOT_STARTED_VALUE)
    // Reset with the bay, for the same reason and with the same key. This is
    // one component reused for every bay on the deck; left alone, the note
    // typed on R1C1 would be sent as R1C2's, attributing one bay's problem to
    // another.
    //
    // EMPTY, not the bay's existing note. A note belongs to the stage change
    // being recorded: seeding the field meant the foreman recording Coat 2
    // submitted a sentence written about Blast + Coat 1, and the history then
    // showed one problem reported twice against two coats by someone who only
    // meant to tick a box. What is already on the bay is shown above the field
    // instead -- readable, and not the thing being sent.
    setNote('')
    setAttempted(false)
  }, [cell?.id])

  /**
   * Every earlier note on this bay (Feedback Rv1, item 7). The foreman used to
   * see only `cell.note` -- the latest -- and the remark that explains why he
   * is standing here may be two coats old.
   *
   * Keyed by the bay id and matched on render rather than reset in the effect:
   * a thread fetched for R1C1 is never shown against R1C2 during the gap
   * before R1C2's own arrives, and there is no synchronous setState to fire a
   * render nobody asked for. Failure is kept apart from "no notes": on screen
   * they look the same, and one of them is a bay with nothing to say.
   */
  const [thread, setThread] = useState<{ cellId: string; notes: CellNote[] } | null>(null)
  const [threadFailedFor, setThreadFailedFor] = useState<string | null>(null)
  const cellId = cell?.id ?? null
  // Held aside, so a caller passing a new function each render does not
  // re-fetch the thread on every render -- only a new bay does.
  const loadNotesRef = useRef(loadNotes)
  useEffect(() => {
    loadNotesRef.current = loadNotes
  })
  useEffect(() => {
    if (cellId === null) return
    let cancelled = false
    loadNotesRef.current(cellId)
      .then((notes) => {
        if (!cancelled) setThread({ cellId, notes })
      })
      .catch(() => {
        if (!cancelled) setThreadFailedFor(cellId)
      })
    return () => {
      cancelled = true
    }
  }, [cellId])
  const notes = useMemo(() => {
    if (thread === null || thread.cellId !== cellId) return []
    // The author embed is null on a tablet (profiles is behind RLS); the
    // screen's name map fills it. The report copy and the hidden flag (0023)
    // are STRIPPED, not merely left without their buttons: the thread shows
    // them to whoever hands it a note that carries them, and on the tablet the
    // note is what was written, full stop. Caught by the full suite, not by
    // this file's own tests, when the thread learned to render them.
    return thread.notes.map((n) => ({
      ...n,
      byName: n.byName ?? (n.byId !== null ? authorNames[n.byId] ?? null : null),
      reportNote: null,
      reportHidden: false,
      reportEditedByName: null,
      reportEditedAt: null,
    }))
  }, [thread, cellId, authorNames])
  const notesFailed = threadFailedFor !== null && threadFailedFor === cellId

  const ordered = useMemo(() => [...stages].sort((a, b) => a.seq - b.seq), [stages])
  const chosenStageId = choice === NOT_STARTED_VALUE ? null : choice
  const currentStage = stages.find((s) => s.id === cell?.stageId) ?? null
  const backwards = cell !== null && (
    compare ? compare.isBackwards(chosenStageId) : isBackwards(stages, cell.stageId, chosenStageId)
  )
  const unchanged = cell !== null && (
    compare ? compare.isUnchanged(chosenStageId) : chosenStageId === cell.stageId
  )
  /**
   * Taking the coat off a bay rather than recording one (Feedback Rv5, Q10).
   *
   * Rv4 made the crew and the hours compulsory because hours that are only
   * sometimes recorded cannot be divided by an area to give a manager
   * anything to act on. That reason does not reach a removal: no coat was
   * applied, so there are no hours to record and no area to divide them by.
   * Asked anyway, a foreman types something -- and Linh, asked about the 4,0
   * Mhr sitting on `Chưa bắt đầu` in dev, answered "User cập nhật nhầm. Có
   * công đoạn mới có giờ công." A removal records who did it and when, which
   * the event carries already, plus a note if the foreman has one to leave.
   *
   * **The current coat is half the test, and RV5-30 left it out.** `Chưa bắt
   * đầu` is not a choice a foreman makes on a fresh bay; it is where that bay
   * already stands, and the picker opens on it. Gating on the chosen coat
   * alone therefore caught the everyday act of recording a bay for the first
   * time: the dialog opened with two fields and grew to six once the coat was
   * picked, which is what the owner saw on dev (RV5-34). A removal needs a
   * coat to remove, so both halves are required -- the bay HAS one and the
   * foreman has chosen none.
   */
  const removal = cell !== null && cell.stageId !== null && chosenStageId === null

  const wasteHours = effort.wasteHours ?? 0
  const errors: Record<string, string> = {}
  // Outside the `removal` gate below, deliberately: this is not an effort rule.
  // null -> null is not a stage change, and a removal on a bay that never
  // started would put a meaningless row in the history.
  if (unchanged) errors.stage = copy.pickStageError
  if (!removal && !effortOff) {
    if (effort.leadName.trim() === '') errors.lead = 'Chọn nhóm trưởng.'
    if (effort.painterName.trim() === '') errors.painter = 'Chọn thợ chính.'
    if (effort.workHours === null) errors.workHours = 'Nhập số giờ công.'
    if (effort.wasteHours === null) errors.wasteHours = 'Nhập số giờ hao phí; không hao phí thì nhập 0.'
    if (wasteHours > 0) {
      if (effort.wasteOrder.trim() === '') errors.wasteOrder = 'Nhập lệnh sản xuất ghi nhận hao phí.'
      if (effort.wasteReason.trim() === '') errors.wasteReason = 'Chọn lý do hao phí.'
    }
  }
  const errorOf = (key: string) => (attempted ? errors[key] : undefined)

  /**
   * What is sent: `EMPTY_EFFORT` for a removal -- the constant, not a
   * hand-built object, so the payload cannot drift from the `Effort` type --
   * which also discards hours typed against a real coat before the foreman
   * switched the picker to `Chưa bắt đầu`. Otherwise a reason is dropped when
   * no hours were lost, so a sentence typed for lost hours the foreman then
   * cleared does not travel alone.
   */
  const effortToSend: Effort = removal || effortOff
    ? EMPTY_EFFORT
    : (effort.wasteHours ?? 0) > 0
      ? effort
      : { ...effort, wasteReason: '', wasteOrder: '' }

  const submit = () => {
    if (!cell) return
    setAttempted(true)
    if (Object.keys(errors).length > 0) return
    onCommit(cell.id, chosenStageId, note, effortToSend)
    onClose()
  }

  return (
    <Modal
      open={open}
      title={cell ? copy.title(codeText ?? cell.code, workName) : ''}
      onCancel={onClose}
      onOk={submit}
      okText="Xác nhận"
      cancelText="Huỷ"
      {...modalProps}
      // A viewer gets one button, not a hidden confirm: nothing in the DOM
      // says "write" on a dialog that cannot.
      footer={readOnly ? <Button onClick={onClose}>Đóng</Button> : undefined}
    >
      {cell && (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {/*
            Grouped under one testid so a test can assert what the INFO rows say
            rather than what the whole modal contains: the Select renders its
            selected option's label, so "Coat 2" appears both here and there, and
            an unscoped query cannot tell which one it found -- it would pass on
            a modal that had lost this row entirely.
          */}
          <div
            data-testid="cell-stage-info"
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <Field label={copy.codeLabel}>{codeText ?? cell.code}</Field>
            <Field label={quantityLabel}>{`${formatAreaM2(cell.areaM2)} ${unit}`}</Field>
            <Field label={copy.currentLabel}>{currentText ?? currentStage?.name ?? NOT_STARTED_LABEL}</Field>
            {zones.length > 0 && (
              <Field label="Kế hoạch">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {zones.map((z) => (
                    <span key={`${z.name}-${z.stageName}`}>
                      {describeZone(z.name, z.stageName, z.range)}
                    </span>
                  ))}
                </div>
              </Field>
            )}
          </div>

          {/*
            The coat, chosen deliberately (Feedback Rv4). The one-tap "advance
            by one" button that used to sit above this is gone: Linh asked for
            the coat to be picked every time, and with four compulsory fields
            beside it there was no longer anything one-tap about it.
          */}
          {!readOnly && (
          <div>
            <label htmlFor="cell-stage" style={fieldLabel}>
              {copy.stageLabel} <Required />
            </label>
            <Select
              id="cell-stage"
              aria-label={copy.stageLabel}
              {...searchSelectProps}
              style={{ width: '100%' }}
              status={errorOf('stage') ? 'error' : undefined}
              value={choice}
              onChange={setChoice}
              options={[
                { value: NOT_STARTED_VALUE, label: NOT_STARTED_LABEL },
                ...ordered.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
            <FieldError text={errorOf('stage')} />
          </div>
          )}
          {!readOnly && extraFields}

          {/*
            Giờ công. Optional in Rv2 ("nếu có"); compulsory in Rv4, because
            hours that are sometimes recorded cannot be divided by an area to
            give anything a manager would act on. The two crew fields pick from
            the shared roster (0032) rather than taking typed text: "Tổ 1",
            "To 1" and "tổ1" were three crews on the dashboard and one crew on
            the deck.

            Absent on a removal, not merely un-required (see `removal` above):
            a field that is on screen gets filled in, and what it collects is
            hours against no coat.
          */}
          {!readOnly && !removal && !effortOff && (
            <div data-testid="cell-effort">
              <div style={{ marginBottom: 6 }}>
                <Typography.Text strong>Giờ công</Typography.Text>
              </div>
              {employees.length === 0 && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 10 }}
                  message="Chưa có nhân viên nào trong danh sách"
                  description="Nhờ quản trị viên thêm nhân viên ở mục Nhân lực; chưa có thì không ghi được tiến độ."
                />
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 12px' }}>
                <div>
                  <label htmlFor="cell-lead" style={fieldLabel}>Nhóm trưởng <Required /></label>
                  <Select
                    id="cell-lead"
                    aria-label="Nhóm trưởng"
                    {...searchSelectProps}
                    allowClear
                    style={{ width: '100%' }}
                    status={errorOf('lead') ? 'error' : undefined}
                    placeholder="Gõ để tìm tên"
                    value={effort.leadName === '' ? undefined : effort.leadName}
                    onChange={(v) => setEffort({ ...effort, leadName: v ?? '' })}
                    options={employees.map((name) => ({ value: name, label: name }))}
                  />
                  <FieldError text={errorOf('lead')} />
                </div>
                <div>
                  <label htmlFor="cell-painter" style={fieldLabel}>Thợ chính <Required /></label>
                  <Select
                    id="cell-painter"
                    aria-label="Thợ chính"
                    {...searchSelectProps}
                    allowClear
                    style={{ width: '100%' }}
                    status={errorOf('painter') ? 'error' : undefined}
                    placeholder="Gõ để tìm tên"
                    value={effort.painterName === '' ? undefined : effort.painterName}
                    onChange={(v) => setEffort({ ...effort, painterName: v ?? '' })}
                    options={employees.map((name) => ({ value: name, label: name }))}
                  />
                  <FieldError text={errorOf('painter')} />
                </div>
                <div>
                  <label htmlFor="cell-work-hours" style={fieldLabel}>
                    Số giờ công (Mhr) <Required />
                  </label>
                  <InputNumber
                    id="cell-work-hours"
                    min={0}
                    step={0.5}
                    // "2,5" Mhr, not 25: see viNumberInput for the rule.
                    {...viNumberInputProps}
                    style={{ width: '100%' }}
                    status={errorOf('workHours') ? 'error' : undefined}
                    value={effort.workHours}
                    onChange={(v) => setEffort({ ...effort, workHours: v === null || v === undefined ? null : Number(v) })}
                  />
                  <FieldError text={errorOf('workHours')} />
                </div>
                <div>
                  <label htmlFor="cell-waste-hours" style={fieldLabel}>
                    Giờ hao phí (Mhr) <Required />
                  </label>
                  <InputNumber
                    id="cell-waste-hours"
                    min={0}
                    step={0.5}
                    {...viNumberInputProps}
                    style={{ width: '100%' }}
                    status={errorOf('wasteHours') ? 'error' : undefined}
                    value={effort.wasteHours}
                    onChange={(v) => setEffort({ ...effort, wasteHours: v === null || v === undefined ? null : Number(v) })}
                  />
                  <FieldError text={errorOf('wasteHours')} />
                  {effort.wasteHours === null && errorOf('wasteHours') === undefined && (
                    <Typography.Text type="secondary" style={fieldType.caption}>
                      Không hao phí thì nhập 0
                    </Typography.Text>
                  )}
                </div>
              </div>
              {/* Only once hours were actually lost: an order number and a
                  reason on a bay that lost nothing are two more taps for a
                  blank. */}
              {wasteHours > 0 && (
                <>
                  <div style={{ marginTop: 8 }}>
                    <label htmlFor="cell-waste-order" style={fieldLabel}>
                      Lệnh sản xuất ghi nhận hao phí <Required />
                    </label>
                    <Input
                      id="cell-waste-order"
                      status={errorOf('wasteOrder') ? 'error' : undefined}
                      value={effort.wasteOrder}
                      onChange={(e) => setEffort({ ...effort, wasteOrder: e.target.value })}
                      placeholder="Số lệnh sản xuất"
                    />
                    <FieldError text={errorOf('wasteOrder')} />
                  </div>
                  <div style={{ marginTop: 8 }}>
                    <label htmlFor="cell-waste-reason" style={fieldLabel}>
                      Lý do hao phí <Required />
                    </label>
                    <Select
                      id="cell-waste-reason"
                      aria-label="Lý do hao phí"
                      {...searchSelectProps}
                      style={{ width: '100%' }}
                      status={errorOf('wasteReason') ? 'error' : undefined}
                      placeholder="Chọn lý do"
                      value={effort.wasteReason === '' ? undefined : effort.wasteReason}
                      onChange={(v) => setEffort({ ...effort, wasteReason: v ?? '' })}
                      options={WASTE_REASONS.map((r) => ({
                        value: wasteReasonLabel(r), label: wasteReasonLabel(r),
                      }))}
                    />
                    <FieldError text={errorOf('wasteReason')} />
                  </div>
                </>
              )}
            </div>
          )}

          <div>
            {/*
              Optional, and said so. The note explains a delay to somebody who
              is not on the deck -- "bề mặt còn ẩm", "giàn giáo chắn mất một
              góc" -- and a required field on the one write a foreman makes all
              day would be answered with a full stop.

              An id by hand rather than an antd Form field, matching the rest
              of this modal: without one the label is text beside a box, and
              neither a screen reader nor a test can tell which box it belongs
              to.
            */}
            {notes.length > 0 && (
              <div
                data-testid="cell-note-history"
                style={{
                  marginBottom: 12,
                  // Scrolls inside the modal: a five-coat history on a phone
                  // must not push the confirm button off the screen.
                  maxHeight: 240,
                  overflowY: 'auto',
                  padding: '0 13px',
                  borderRadius: 10,
                  background: palette.bgSubtle,
                  border: `1px solid ${palette.borderSplit}`,
                }}
              >
                <NoteThread notes={notes} current={cell.note} />
              </div>
            )}
            {notesFailed && (
              <Typography.Text
                type="secondary"
                style={{ display: 'block', marginBottom: 12, ...fieldType.caption }}
              >
                Không tải được ghi chú cũ
              </Typography.Text>
            )}
            {!readOnly && (
            <>
            <label
              htmlFor="cell-note"
              style={fieldLabel}
            >
              {copy.noteLabel}{' '}
              <Typography.Text type="secondary" style={{ fontWeight: fieldType.body.fontWeight }}>
                không bắt buộc
              </Typography.Text>
            </label>
            <Input.TextArea
              id="cell-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: bề mặt còn ẩm, hoãn sơn sang mai"
            />
            </>
            )}
          </div>

          {backwards && (
            <Alert
              type="error"
              showIcon
              message={copy.backwardsTitle}
              description={copy.backwardsDescription}
            />
          )}
        </Space>
      )}
    </Modal>
  )
}
