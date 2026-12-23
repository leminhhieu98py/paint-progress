import { App, DatePicker, Spin } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { useTypeScale } from '../../../components/typeScale'
import { gtToday, latestZoneUpdate, workDateError, workDateWindow } from '../../../domain/goithau/dates'
import { GT_MSG } from '../../../domain/goithau/messages'
import { zonesBelowStep } from '../../../domain/goithau/planZones'
import type {
  DayKey, GtItem, GtPackage, GtPlanZone, GtStep, GtZone, GtZoneEvent, GtZoneState,
} from '../../../domain/goithau/types'
import { setZoneSteps } from '../../../lib/goithauApi/progress'
import { formatAreaM2 } from '../../../lib/format'
import { palette, space } from '../../../theme'
import { WasteFields } from '../progress/WasteFields'
import { EMPTY_WASTE, wasteError, wastePayload, type WasteDraft } from '../progress/wasteDraft'

/** gt_set_zone_steps takes at most 500 zones a call (§2.5). */
const MAX_ZONES = 500
const REFRESH_FAILED = 'Không tải lại được tiến độ mới nhất, chưa cập nhật zone nào'

/**
 * «Cập nhật cả zone kế hoạch lên bước này» (GT-PLAN-5, R3-PZ), admin only: one
 * gt_set_zone_steps call for the plan zone's live members still BELOW its
 * step, so no zone is ever lowered; the ones at or past it are skipped and
 * counted. The work date is the admin's (any day from the package start, not
 * before the zones' latest update). Every raise carries its «Giờ hao phí»
 * (R8-WASTE-1, required, 0 = none; above 0 a reason), sent once for the
 * batch -- the server splits it over the zones (CR5-9). Nothing below the
 * step: an info, no dialog. The server's refusal is said inside the dialog,
 * which stays open.
 *
 * The zones are counted from a FRESH read of the package, never from the
 * page's: gt_set_zone_steps records a decrease as readily as a rise, so a
 * zone someone raised past the step since the page loaded would be sent
 * back down. The dialog asks `refresh` (the package's reload) once as it
 * opens -- parents mount it per opening -- and offers nothing until rows
 * read after that land. The reload says its own failure and keeps the old
 * rows, so a read that left the rows as they were is a failure here too, and
 * nothing is sent.
 */
export function SetActualModal({
  open, planZone, item, steps, zones, states, zoneEvents, pkg, refresh, onClose, onDone,
}: {
  open: boolean
  planZone: GtPlanZone
  item: GtItem
  /** The package's steps; the plan zone's is picked out. */
  steps: GtStep[]
  zones: GtZone[]
  states: GtZoneState[]
  zoneEvents: GtZoneEvent[]
  pkg: GtPackage
  /** The package's reload; the props carry its rows once it lands. */
  refresh: () => Promise<void>
  onClose: () => void
  /** After the write landed: the page reads the package again. */
  onDone: () => void
}) {
  const { message } = App.useApp()
  const type = useTypeScale()
  const [today] = useState(gtToday)
  const [day, setDay] = useState<DayKey>(today)
  const [dateError, setDateError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [waste, setWaste] = useState<WasteDraft>(EMPTY_WASTE)
  // The waste's complaint is said once a Cập nhật was tried, then follows the fields.
  const [wasteTried, setWasteTried] = useState(false)

  // The rows on screen as the dialog opened, and whether the read asked for then has answered.
  const [openedWith] = useState(states)
  const [read, setRead] = useState<'pending' | 'done' | 'failed'>('pending')
  const refreshRef = useRef(refresh)
  useEffect(() => {
    refreshRef.current = refresh
  })
  useEffect(() => {
    if (!open) return
    let live = true
    refreshRef.current().then(
      () => live && setRead('done'),
      () => live && setRead('failed'),
    )
    return () => {
      live = false
    }
  }, [open])
  // Fresh: rows read after the opening are on screen. Answered with the old rows: the read failed.
  const phase = read === 'pending' ? 'loading' : read === 'done' && states !== openedWith ? 'ready' : 'failed'

  const itemSteps = useMemo(() => steps.filter((s) => s.itemId === item.id), [steps, item.id])
  const stepName = itemSteps.find((s) => s.id === planZone.stepId)?.name ?? ''
  const below = useMemo(() => zonesBelowStep(planZone, zones, states, itemSteps), [planZone, zones, states, itemSteps])
  const none = phase === 'ready' && below.zoneIds.length === 0
  const tooMany = below.zoneIds.length > MAX_ZONES

  // Nothing to raise: said once, and the dialog never shows.
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  const said = useRef(false)
  useEffect(() => {
    if (!open || !none || said.current) return
    said.current = true
    message.info(GT_MSG.planZoneAllReached)
    closeRef.current()
  }, [open, none, message])

  const belowZones = useMemo(() => {
    const ids = new Set(below.zoneIds)
    return zones.filter((z) => ids.has(z.id))
  }, [below, zones])
  const { latest, latestLabel } = latestZoneUpdate(belowZones, states, zoneEvents, planZone.stepId)
  const dateWindow = { isAdmin: true, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest }
  const { min, max } = workDateWindow(dateWindow)

  const submit = async () => {
    if (phase !== 'ready' || busyRef.current || tooMany || none) return
    const error = workDateError({ ...dateWindow, latestLabel, day })
    setWasteTried(true)
    if (error !== null) {
      setDateError(error)
      return
    }
    if (wasteError(waste) !== null) return
    busyRef.current = true
    setBusy(true)
    setSaveError(null)
    try {
      const { changed } = await setZoneSteps({
        zoneIds: below.zoneIds, stepId: planZone.stepId, workDate: day, note: '', ...wastePayload(waste),
      })
      message.success(`Đã cập nhật ${changed} zone`)
      onDone()
      onClose()
    } catch (e) {
      setSaveError((e as Error).message)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const consequences = [`${below.zoneIds.length} zone · ${formatAreaM2(below.areaM2)} m² lên ${stepName}`]
  if (below.skipped > 0) consequences.push(`Bỏ qua ${below.skipped} zone đã đạt hoặc vượt ${stepName}`)

  return (
    <ConsequenceModal
      open={open && !none}
      tone="accent"
      title="Cập nhật cả zone kế hoạch lên bước này?"
      description={(
        <span style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
          <span>{`«${planZone.name}» · ${stepName}`}</span>
          {phase === 'loading' && <Spin data-testid="set-actual-loading" />}
          <DatePicker
            aria-label="Ngày thi công"
            placeholder="Ngày thi công"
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
            <span role="alert" style={{ ...type.caption, color: palette.error }}>{dateError}</span>
          )}
          <WasteFields
            idPrefix="gt-set-actual"
            draft={waste}
            error={wasteTried ? wasteError(waste) : null}
            onChange={(next) => {
              setWaste(next)
              setSaveError(null)
            }}
          />
        </span>
      )}
      consequences={phase === 'ready' && !none ? consequences : undefined}
      okText="Cập nhật"
      // Inert until the fresh rows are in (submit checks the phase); the spinner says why.
      confirmLoading={busy}
      // More than one call's worth is refused before any call, said where the server's refusal would be.
      error={phase === 'failed' ? REFRESH_FAILED : tooMany ? GT_MSG.zonesTooMany : saveError}
      onOk={() => void submit()}
      onCancel={() => !busyRef.current && onClose()}
    />
  )
}
