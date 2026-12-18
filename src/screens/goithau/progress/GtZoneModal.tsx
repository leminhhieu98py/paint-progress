import { Alert, App, DatePicker, Typography } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { IconAction } from '../../../components/IconAction'
import { canUndo, formatDay, gtToday, latestZoneUpdate, workDateError, workDateWindow } from '../../../domain/goithau/dates'
import { NOT_STARTED_LABEL } from '../../../domain/goithau/historyRows'
import { stepsToStages, zoneToCell } from '../../../domain/goithau/mapping'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { DayKey, GtItem, GtPackage, GtStep, GtZone, GtZoneEvent, GtZoneState } from '../../../domain/goithau/types'
import { textLength } from '../../../domain/goithau/validation'
import type { Cell } from '../../../domain/types'
import { listZoneNotes, setZoneSteps, undoZoneEvent } from '../../../lib/goithauApi/progress'
import type { CellNote } from '../../../lib/progressApi'
import { fieldError, fieldType, space } from '../../../theme'
import { CellStageModal, type CellStageCopy } from '../../gs/CellStageModal'
import { useGtCan } from '../useGtCan'
import { WasteFields } from './WasteFields'
import { EMPTY_WASTE, wasteError, wastePayload, type WasteDraft } from './wasteDraft'

/** The one cell that stands for several zones; its notes are nobody's. */
const MULTI_ID = '__multi__'
const noNotes = async (): Promise<CellNote[]> => []
/**
 * The zone's notes with a writer who has no stored name signed «-» (R8-NAME):
 * an admin's name is never kept in Gói thầu, so a null author is not unknown.
 */
const zoneNotes = async (zoneId: string): Promise<CellNote[]> =>
  (await listZoneNotes(zoneId)).map((n) => ({ ...n, byName: n.byName ?? '-' }))
/** The field labels of CellStageModal, so the date reads as one of its fields. */
const fieldLabel = { display: 'block', marginBottom: 4, ...fieldType.label } as const

/** The earlier of two lower bounds; null is "no bound" and wins. */
const looser = (a: DayKey | null, b: DayKey | null): DayKey | null => (a === null || b === null ? null : a < b ? a : b)

/**
 * Updates one zone, or several of ONE item at once (GT-UPD-2/3), through the
 * deck's own cell dialog (R-MODAL): no Giờ công, the zone's notes, the work
 * date (GT-UPD-6) and, on one zone, its latest update with «Hoàn tác»
 * (GT-UPD-7). Several zones are one cell whose current step is «Khác nhau»
 * when they differ; going back on any of them is the decrease warning.
 *
 * Every save carries its «Giờ hao phí» (R8-WASTE-1), the total once for
 * several zones: the server splits it by area (CR5-9).
 *
 * Xác nhận sends one call for every zone (all or nothing) and the dialog
 * stays until it answers: closed on success, the refusal said inside it on
 * failure with the step, date and note kept. A work date the server would
 * refuse is said under the date without a call.
 */
export function GtZoneModal({
  open, zones, item, label, steps, states, latest, pkg, readOnly, planLines = [], onClose, onSaved,
}: {
  open: boolean
  zones: GtZone[]
  item: GtItem
  /** The item as the tree numbers it, "1.1.1 Structure". */
  label: string
  /** The package's steps; the item's are picked out. */
  steps: GtStep[]
  states: Map<string, GtZoneState>
  /** The latest live update of each zone. */
  latest: Map<string, GtZoneEvent>
  pkg: GtPackage
  readOnly: boolean
  /** The plan zones the zone is in (R3-PZ), shown like the GS dialog's; several zones show none. */
  planLines?: { name: string; stageName: string; range: string }[]
  onClose: () => void
  /** After a write that landed: the page reads the package again. */
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const { isAdmin, can } = useGtCan(pkg)
  const [today] = useState(gtToday)
  const [day, setDay] = useState<DayKey>(today)
  const [dateError, setDateError] = useState<string | null>(null)
  const [undoOpen, setUndoOpen] = useState(false)
  const [undoBusy, setUndoBusy] = useState(false)
  const [undoError, setUndoError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [waste, setWaste] = useState<WasteDraft>(EMPTY_WASTE)
  // The waste's complaint is said once a Xác nhận was tried, then follows the fields.
  const [wasteTried, setWasteTried] = useState(false)
  // CellStageModal closes itself right after onCommit; this dialog closes when the write lands.
  const keepOpen = useRef(false)
  const busy = useRef(false)

  const stages = useMemo(() => stepsToStages(steps.filter((s) => s.itemId === item.id)), [steps, item.id])
  const multi = zones.length > 1
  const stepIds = zones.map((z) => states.get(z.id)?.stepId ?? null)
  const same = stepIds.every((s) => s === stepIds[0])
  const seqOf = (id: string | null): number => (id === null ? 0 : stages.find((s) => s.id === id)?.seq ?? 0)
  // Several zones on different steps open at the furthest one: only a lower pick is a decrease.
  const furthest = stepIds.reduce((a, b) => (seqOf(b) > seqOf(a) ? b : a), stepIds[0] ?? null)
  const compare = {
    isBackwards: (chosen: string | null) => stepIds.some((s) => seqOf(s) > seqOf(chosen)),
    isUnchanged: (chosen: string | null) => stepIds.every((s) => s === chosen),
  }

  const cell: Cell | null = zones.length === 0
    ? null
    : multi
      ? {
        id: MULTI_ID, code: `${zones.length} zone`, x: 0, y: 0, w: 0, h: 0,
        areaM2: zones.reduce((sum, z) => sum + z.areaM2, 0), stageId: furthest, note: '',
      }
      : zoneToCell(zones[0], states.get(zones[0].id))

  const stateRows = [...states.values()]
  const zoneEvents = zones.flatMap((z) => {
    const e = latest.get(z.id)
    return e ? [e] : []
  })
  const latestFor = (stepId: string | null) => latestZoneUpdate(zones, stateRows, zoneEvents, stepId)
  /**
   * The picker's own floor: a day before it is refused whatever step is
   * chosen. A zone already at the chosen step takes no part in the check
   * (AM-12), so the exact floor is known only on Xác nhận.
   */
  const floor = [null, ...stages.map((s) => s.id)]
    .filter((c) => !compare.isUnchanged(c))
    .map((c) => latestFor(c).latest)
    .reduce<DayKey | null | undefined>((a, b) => (a === undefined ? b : looser(a, b)), undefined) ?? null
  const dateWindow = { isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays }
  const { min, max } = workDateWindow({ ...dateWindow, latest: floor })

  const last = multi || zones.length === 0 ? undefined : latest.get(zones[0].id)
  const undoable = last !== undefined && can('undo') && canUndo({
    isAdmin, today, editWindowDays: pkg.editWindowDays, workDate: last.workDate, isLatest: true,
    undone: last.undoneAt !== null, pkgStatus: pkg.status,
  })

  const save = async (stepId: string | null, note: string) => {
    busy.current = true
    setSaving(true)
    setSaveError(null)
    try {
      const { changed } = await setZoneSteps({
        zoneIds: zones.map((z) => z.id), stepId, workDate: day, note, ...wastePayload(waste),
      })
      message.success(`Đã cập nhật ${changed} zone`)
      onSaved()
      onClose()
    } catch (e) {
      setSaveError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const commit = (_cellId: string, stepId: string | null, note: string) => {
    keepOpen.current = true
    if (busy.current) return
    const { latest: zoneLatest, latestLabel } = latestFor(stepId)
    const error = workDateError({ ...dateWindow, latest: zoneLatest, latestLabel, day })
    setWasteTried(true)
    if (error !== null) {
      setDateError(error)
      return
    }
    if (wasteError(waste) !== null) return
    if (textLength(note) > 1000) {
      setSaveError(GT_MSG.noteTooLong)
      return
    }
    void save(stepId, note)
  }

  const close = () => {
    // The close CellStageModal sends right after Xác nhận is this dialog's to decide.
    if (keepOpen.current) {
      keepOpen.current = false
      return
    }
    // Not while a write is out: its answer belongs in this dialog.
    if (busy.current) return
    onClose()
  }

  const undo = async () => {
    if (last === undefined || undoBusy) return
    setUndoBusy(true)
    setUndoError(null)
    try {
      await undoZoneEvent(last.id)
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

  const copy: Partial<CellStageCopy> = {
    title: (c, w) => (multi ? `${c} · ${w}` : `Zone ${c} · ${w}`),
    codeLabel: 'Mã zone',
    currentLabel: 'Bước hiện tại',
    stageLabel: 'Bước',
    pickStageError: 'Chọn bước khác bước hiện tại.',
    backwardsTitle: 'Tiến độ giảm so với hiện tại',
    backwardsDescription: 'Lưu lần này hạ bước đã ghi của zone về bước đã chọn.',
    noteLabel: 'Ghi chú',
  }

  const extraFields = (
    <>
      <div>
        <label htmlFor="gt-work-date" style={fieldLabel}>Ngày thi công</label>
        <DatePicker
          id="gt-work-date"
          aria-label="Ngày thi công"
          format="DD/MM/YYYY"
          allowClear={false}
          inputReadOnly
          style={{ width: '100%' }}
          status={dateError !== null ? 'error' : undefined}
          value={dayjs(day)}
          disabledDate={(d) => {
            const key = d.format('YYYY-MM-DD')
            return key < min || key > max
          }}
          onChange={(d) => {
            if (d) setDay(d.format('YYYY-MM-DD'))
            setDateError(null)
          }}
        />
        {dateError !== null && (
          <div role="alert" style={{ marginTop: 3, ...fieldType.caption, lineHeight: 1.35, color: fieldError }}>
            {dateError}
          </div>
        )}
      </div>
      <WasteFields
        idPrefix="gt-zone"
        draft={waste}
        error={wasteTried ? wasteError(waste) : null}
        onChange={(next) => {
          setWaste(next)
          setSaveError(null)
        }}
      />
      {undoable && last !== undefined && (
        <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
          <Typography.Text type="secondary" style={{ flex: '1 1 auto', minWidth: 0 }}>
            {`Cập nhật gần nhất: ${last.toStepName ?? NOT_STARTED_LABEL} · ${formatDay(last.workDate)} · ${last.createdByName ?? '-'}`}
          </Typography.Text>
          <IconAction verb="undoEvent" label="Hoàn tác lần cập nhật này" onClick={() => setUndoOpen(true)} />
        </div>
      )}
      {saving && <Typography.Text type="secondary">Đang lưu…</Typography.Text>}
      {saveError !== null && <Alert type="error" showIcon role="alert" message={saveError} />}
    </>
  )

  return (
    <>
      <CellStageModal
        cell={cell}
        stages={stages}
        open={open}
        onClose={close}
        onCommit={commit}
        workName={label}
        quantityLabel="Diện tích"
        readOnly={readOnly}
        effort="off"
        loadNotes={multi ? noNotes : zoneNotes}
        extraFields={extraFields}
        copy={copy}
        currentText={multi && !same ? 'Khác nhau' : undefined}
        compare={compare}
        zones={multi ? [] : planLines}
      />
      {last !== undefined && (
        <ConsequenceModal
          open={undoOpen}
          tone="warn"
          title="Hoàn tác cập nhật?"
          consequences={[`Zone ${zones[0].code} trở về ${last.fromStepName ?? NOT_STARTED_LABEL}`]}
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
