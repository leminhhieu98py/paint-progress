import { Alert, App, Button, DatePicker, Input, InputNumber, Select, Spin } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../../auth/AuthProvider'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { viIntegerInputProps, viNumberInputProps } from '../../../components/viNumberInput'
import { entryDateError, formatDay, workDateWindow } from '../../../domain/goithau/dates'
import { SHIFT_LABEL } from '../../../domain/goithau/format'
import {
  draftOf, isDraftEmpty, manpowerDraftError, mergeSheetRows, rowsOfDraft, sheetTotals, type ManpowerDraft,
} from '../../../domain/goithau/manpower'
import { formatGtQty } from '../../../domain/goithau/stock'
import { leafNodes, itemLabel } from '../../../domain/goithau/tree'
import type { DayKey, GtManpowerSheetData, GtRole, GtShift } from '../../../domain/goithau/types'
import { loadManpowerSheet, saveManpowerSheet } from '../../../lib/goithauApi/manpower'
import { formatHours } from '../../../lib/format'
import { palette, space } from '../../../theme'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { GT_HREF } from '../gtSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { readHiddenLeaves, writeHiddenLeaves } from './leafChoice'

/** A (day, shift) the list or the missing panel asks the form to open; a new `seq` is a new ask. */
export interface ManpowerRequest {
  day: DayKey
  shift: GtShift
  /** The leaf a missing day is about: shown for this ask even when «Hạng mục hiển thị» hides it (not remembered). */
  itemId?: string
  seq: number
}

interface Target {
  day: DayKey
  shift: GtShift
}

/** A (day, shift) to open, with the leaf a missing day asks to show. */
type Asked = Target & { itemId?: string }

const SHIFTS: GtShift[] = ['day', 'night']
const INACTIVE_SUFFIX = ' (ngưng dùng)'

/** What a save would send, in one comparable string: two drafts that save the same are the same. */
function draftKey(d: ManpowerDraft, roles: GtRole[]): string {
  const { rows, overtime } = rowsOfDraft(d, roles)
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return JSON.stringify({
    rows: rows.map((r) => `${r.itemId ?? ''}|${r.roleId}|${r.headcount}`).sort(order),
    overtime: overtime.map((o) => `${o.itemId}|${o.hours}`).sort(order),
    note: d.note.trim(),
  })
}

const totalLine = (people: number, hours: number): string => `Tổng: ${formatGtQty(people)} người · ${formatHours(hours)} giờ`

/**
 * «Nhập nhân lực» (GT-MP-2, GT-MP-4), designed at 390 px first: a day in
 * the caller's window and a shift; the headcount of each indirect role, and
 * per leaf (one card each, tree order) the headcount of each direct role and
 * its OT hours; a note. The sheet is read for that (day, shift) alone and
 * saved whole -- it replaces what was stored, and nothing at all deletes it.
 * Inactive roles show only where they still hold a figure. Leaving a sheet
 * with unsaved figures asks first, also when the list or the missing panel
 * opens another one (`request`).
 *
 * «Hạng mục hiển thị» (R8-MP-2) hides leaf cards for display only, remembered
 * per user and package: what a save sends, what counts as a change and the
 * totals all come from `mergeSheetRows`, so a hidden leaf keeps its stored
 * figures (an edit made before hiding it is not sent).
 */
export function ManpowerEntryCard({ roles, today, request, onSaved, onBusy, onClose }: {
  roles: GtRole[]
  today: DayKey
  request: ManpowerRequest | null
  onSaved: () => void
  /** A save is in flight (true) or done (false): the tab locks its ways into another sheet meanwhile. */
  onBusy?: (busy: boolean) => void
  /** The host hides the card again: «Đóng» in the header, after the confirmation when figures are unsaved. */
  onClose?: () => void
}) {
  const { message } = App.useApp()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const { data, nodes } = useGtPackage()
  const { pkg } = data
  const { isAdmin, can } = useGtCan(pkg)
  const fullOptions = useFullOptionsProps()
  const leaves = useMemo(() => leafNodes(nodes), [nodes])
  const userId = useAuth().profile?.id ?? ''
  const choiceKey = `${userId}|${pkg.id}`
  // The leaves hidden by «Hạng mục hiển thị», with the (user, package) they are of.
  const [hiddenLeaves, setHiddenLeaves] = useState(() => ({ key: choiceKey, ids: readHiddenLeaves(userId, pkg.id) }))
  if (hiddenLeaves.key !== choiceKey) setHiddenLeaves({ key: choiceKey, ids: readHiddenLeaves(userId, pkg.id) })
  // The leaf the latest ask is about (a missing day): shown whatever the choice, until the next ask or choice.
  // The leaves missing days asked for on the current (day, shift): shown whatever the choice, never
  // remembered. Cleared only when the day or shift changes, or when the user changes the choice.
  const [askedLeaves, setAskedLeaves] = useState<ReadonlySet<string>>(() => new Set())
  const visibleLeaves = useMemo(() => {
    const hidden = new Set(hiddenLeaves.ids)
    return leaves.filter((n) => !hidden.has(n.item.id) || askedLeaves.has(n.item.id))
  }, [leaves, hiddenLeaves.ids, askedLeaves])
  const visibleIds = useMemo(() => new Set(visibleLeaves.map((n) => n.item.id)), [visibleLeaves])
  const chooseLeaves = (ids: string[]) => {
    const shown = new Set(ids)
    const hidden = leaves.map((n) => n.item.id).filter((id) => !shown.has(id))
    setAskedLeaves(new Set())
    setHiddenLeaves({ key: choiceKey, ids: hidden })
    if (userId !== '') writeHiddenLeaves(userId, pkg.id, hidden)
  }
  const [target, setTarget] = useState<Target>({ day: today, shift: 'day' })
  const key = `${pkg.id}|${target.day}|${target.shift}`
  // The stored sheet and the draft with the (package, day, shift) they are of; another one's never shows.
  const [stored, setStored] = useState<{ key: string; data: GtManpowerSheetData | null; error: string | null } | null>(null)
  const [edited, setEdited] = useState<{ key: string; draft: ManpowerDraft } | null>(null)
  // What waits on «Bỏ thay đổi chưa lưu?»: another (day, shift), or closing the card.
  const [pending, setPending] = useState<Asked | 'close' | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  /** Set synchronously: a fast double tap saves once. */
  const running = useRef(false)
  const seqRef = useRef(0)
  const cardRef = useRef<HTMLDivElement>(null)
  const onBusyRef = useRef(onBusy)
  useEffect(() => {
    onBusyRef.current = onBusy
  })
  // Gone mid-save: the tab must not stay locked waiting for it.
  useEffect(() => () => {
    if (running.current) onBusyRef.current?.(false)
  }, [])
  // Bumped after a save: the effect reads the saved sheet again.
  const [reloadTick, setReloadTick] = useState(0)
  // The (package, day, shift) whose save waits for that read; it ends the save when the current read lands.
  const savedRef = useRef<string | null>(null)

  const setBusy = (busy: boolean) => {
    running.current = busy
    setSaving(busy)
    onBusy?.(busy)
  }

  useEffect(() => {
    let live = true
    const seq = ++seqRef.current
    /** The latest read landed: a save waiting on it is done, and its draft gives way when this is its sheet. */
    const landed = () => {
      if (savedRef.current === null) return
      if (savedRef.current === key) setEdited(null)
      savedRef.current = null
      running.current = false
      setSaving(false)
      onBusyRef.current?.(false)
    }
    loadManpowerSheet(pkg.id, target.day, target.shift).then(
      (sheet) => {
        if (!live || seq !== seqRef.current) return
        setStored({ key, data: sheet, error: null })
        landed()
      },
      (e: unknown) => {
        if (!live || seq !== seqRef.current) return
        setStored({ key, data: null, error: (e as Error).message })
        landed()
      },
    )
    return () => {
      live = false
    }
  }, [pkg.id, target.day, target.shift, key, reloadTick])

  const sheet = stored?.key === key ? stored : null
  const base = useMemo(() => (sheet?.data ? draftOf(sheet.data) : null), [sheet])
  const draft = edited?.key === key ? edited.draft : null
  const shown = draft ?? base
  // What a save would send: hidden leaves keep their stored figures (R8-MP-2, CR5-24).
  const effective = useMemo(
    () => (draft !== null && base !== null ? mergeSheetRows(draft, base, visibleIds) : shown),
    [draft, base, visibleIds, shown],
  )
  const dirty = draft !== null && base !== null && effective !== null && draftKey(effective, roles) !== draftKey(base, roles)

  /** Shows an asked leaf on top of the ones already asked for this (day, shift). */
  const ask = (itemId: string | undefined) => {
    if (itemId !== undefined) setAskedLeaves((s) => (s.has(itemId) ? s : new Set([...s, itemId])))
  }
  const go = (next: Asked) => {
    setPending(null)
    setSaveError(null)
    setEdited(null)
    setTarget({ day: next.day, shift: next.shift })
    setAskedLeaves(next.itemId === undefined ? new Set() : new Set([next.itemId]))
  }
  /** Another (day, shift): at once when nothing is unsaved, else after the confirmation; the same one keeps its draft. */
  const choose = (next: Asked) => {
    if (next.day === target.day && next.shift === target.shift) ask(next.itemId)
    else if (dirty) setPending(next)
    else go(next)
  }

  // A request from the list or the missing panel, taken once per `seq` (state from a prop, during render).
  const [seenRequest, setSeenRequest] = useState(0)
  if (request !== null && request.seq !== seenRequest) {
    setSeenRequest(request.seq)
    choose({ day: request.day, shift: request.shift, itemId: request.itemId })
  }
  useEffect(() => {
    if (request !== null) cardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [request])

  const allowed = workDateWindow({
    isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest: null,
  })
  const dateError = entryDateError({
    isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, day: target.day,
  })
  const draftError = effective === null ? null : manpowerDraftError(effective, roles)
  // On a phone a refused save is said in the save bar, by the button that was pressed.
  const formError = dateError ?? draftError ?? (phone ? null : saveError)
  const totals = effective === null ? null : sheetTotals(effective, roles, pkg.hoursPerShift)
  const label = `${formatDay(target.day)} · ${SHIFT_LABEL[target.shift]}`

  const edit = (change: (d: ManpowerDraft) => ManpowerDraft) => {
    setSaveError(null)
    setEdited((e) => {
      const from = e?.key === key ? e.draft : base
      return from === null ? null : { key, draft: change(from) }
    })
  }

  const save = async () => {
    if (effective === null || !dirty || running.current || dateError !== null || draftError !== null) return
    setBusy(true)
    setSaveError(null)
    // The read on screen when the save starts: another one started meanwhile means another (day, shift).
    const seq = seqRef.current
    const deleting = isDraftEmpty(effective) && sheet?.data?.sheet != null
    try {
      const { rows, overtime } = rowsOfDraft(effective, roles)
      await saveManpowerSheet({
        packageId: pkg.id, workDate: target.day, shift: target.shift, rows, overtime, note: effective.note,
      })
      message.success(`${deleting ? 'Đã xoá' : 'Đã lưu'} nhân lực ngày ${label}`)
      onSaved()
    } catch (e) {
      setSaveError((e as Error).message)
      setBusy(false)
      return
    }
    if (seq !== seqRef.current) {
      // The form has moved on: its own read is on its way, the saved sheet is not read again.
      setBusy(false)
      return
    }
    // The saved sheet, read again by the effect, is the form from now on; the save ends when it lands.
    savedRef.current = key
    setReloadTick((t) => t + 1)
  }

  /** The roles of a section: the active ones, and an inactive one only while it holds a figure here. */
  const rolesOf = (kind: GtRole['kind'], holds: (roleId: string) => boolean) =>
    roles.filter((r) => r.kind === kind && (r.active || holds(r.id)))
  const roleName = (r: GtRole) => (r.active ? r.name : `${r.name}${INACTIVE_SUFFIX}`)
  const has = (v: number | null | undefined) => typeof v === 'number' && v > 0

  const caption: CSSProperties = { ...type.caption, color: palette.textSecondary }
  const box: CSSProperties = {
    display: 'flex', flexDirection: 'column', gap: space.md, padding: space.lg, minWidth: 0,
    border: `1px solid ${palette.borderCard}`, borderRadius: 12, background: palette.bgSubtle,
  }
  const boxTitle: CSSProperties = { margin: 0, ...type.bodyStrong }

  const line = (name: string, ariaLabel: string, field: ReactNode, note: string) => (
    <div key={ariaLabel} style={{ display: 'flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
      <span style={{ ...type.body, flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>{name}</span>
      {field}
      <span style={{ ...caption, flex: '0 0 auto', minWidth: 72, textAlign: 'right' }}>{note}</span>
    </div>
  )
  const headcountField = (ariaLabel: string, value: number | null | undefined, onChange: (v: number | null) => void) => (
    <InputNumber<number>
      aria-label={ariaLabel}
      {...viIntegerInputProps}
      min={0}
      max={1000}
      placeholder="0"
      inputMode="numeric"
      disabled={saving}
      value={value ?? null}
      onChange={(v) => onChange(v ?? null)}
      style={{ width: 96, flex: '0 0 auto' }}
    />
  )

  let body: ReactNode
  if (roles.length === 0) {
    body = (
      <EmptyState
        title="Chưa có vai trò nhân lực"
        action={can('config') ? <Link to={`${GT_HREF}/${pkg.id}/cau-hinh`}>Mở Cấu hình</Link> : undefined}
      />
    )
  } else if (sheet?.error != null) {
    body = <EmptyState tone="error" title="Không tải được dữ liệu" description={sheet.error} />
  } else if (shown === null || totals === null) {
    body = <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
  } else {
    const d = shown
    const indirect = rolesOf('indirect', (id) => has(d.indirect[id]) || has(base?.indirect[id]))
    body = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg, minWidth: 0 }}>
        <div style={box}>
          <h3 style={boxTitle}>Gián tiếp</h3>
          {indirect.map((r) => line(
            roleName(r),
            roleName(r),
            headcountField(roleName(r), d.indirect[r.id], (v) => edit((x) => ({ ...x, indirect: { ...x.indirect, [r.id]: v } }))),
            `${formatHours((has(d.indirect[r.id]) ? d.indirect[r.id] as number : 0) * pkg.hoursPerShift)} giờ`,
          ))}
        </div>
        <div
          style={{
            display: 'grid', gap: space.lg, minWidth: 0,
            gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fill, minmax(320px, 1fr))',
          }}
        >
          {visibleLeaves.map((n) => {
            const leafId = n.item.id
            const byRole = d.direct[leafId] ?? {}
            const direct = rolesOf('direct', (id) => has(byRole[id]) || has(base?.direct[leafId]?.[id]))
            const sum = totals.byLeaf.get(leafId) ?? { people: 0, hours: 0, otHours: 0 }
            const leafLabel = itemLabel(n)
            return (
              <div key={leafId} data-testid="mp-leaf" style={box}>
                <h3 style={boxTitle}>{leafLabel}</h3>
                {direct.map((r) => line(
                  roleName(r),
                  `${roleName(r)} · ${leafLabel}`,
                  headcountField(`${roleName(r)} · ${leafLabel}`, byRole[r.id], (v) => edit((x) => ({
                    ...x, direct: { ...x.direct, [leafId]: { ...x.direct[leafId], [r.id]: v } },
                  }))),
                  `${formatHours((has(byRole[r.id]) ? byRole[r.id] as number : 0) * pkg.hoursPerShift)} giờ`,
                ))}
                {line(
                  'Tăng ca (giờ)',
                  `Tăng ca (giờ) · ${leafLabel}`,
                  <InputNumber<number>
                    aria-label={`Tăng ca (giờ) · ${leafLabel}`}
                    {...viNumberInputProps}
                    min={0}
                    max={9999.99}
                    precision={2}
                    placeholder="0"
                    inputMode="decimal"
                    disabled={saving}
                    value={d.overtime[leafId] ?? null}
                    onChange={(v) => edit((x) => ({ ...x, overtime: { ...x.overtime, [leafId]: v ?? null } }))}
                    style={{ width: 96, flex: '0 0 auto' }}
                  />,
                  '',
                )}
                <span style={caption}>{totalLine(sum.people, sum.hours + sum.otHours)}</span>
              </div>
            )
          })}
        </div>
        <Input.TextArea
          aria-label="Ghi chú"
          placeholder="Ghi chú"
          value={d.note}
          maxLength={1000}
          disabled={saving}
          autoSize={{ minRows: 2, maxRows: 6 }}
          onChange={(e) => {
            const note = e.target.value
            edit((x) => ({ ...x, note }))
          }}
        />
        {formError !== null && <Alert type="error" showIcon message={formError} />}
      </div>
    )
  }

  const discard = () => {
    setSaveError(null)
    setEdited(null)
  }
  const ready = roles.length > 0 && shown !== null && totals !== null
  const saveBar = ready && (
    <div
      data-testid="mp-save-bar"
      style={{
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, minWidth: 0,
        ...(phone
          ? {
            // Outside the card, whose overflow clips: it rides above the bottom tab bar while the form scrolls.
            position: 'sticky', bottom: FIELD_TAB_BAR_SPACE, zIndex: 2,
            margin: `0 -${space.lg}px`, padding: `${space.md}px ${space.lg}px`,
            background: palette.bgContainer, borderTop: `1px solid ${palette.borderSplit}`,
          }
          : { padding: `${space.md}px ${space.xl}px` }),
      }}
    >
      {phone && saveError !== null && (
        <span role="alert" style={{ ...type.caption, color: palette.error, flex: '1 1 100%', minWidth: 0 }}>{saveError}</span>
      )}
      {/* A phone: the totals on one row, the two buttons side by side on the next, so nothing moves on a change. */}
      <span data-testid="mp-total" style={{ ...type.bodyStrong, flex: phone ? '1 1 100%' : '1 1 auto', minWidth: 0 }}>
        {totalLine(totals.indirectPeople + totals.directPeople, totals.totalHours)}
      </span>
      <div
        data-testid="mp-save-actions"
        style={{ display: 'flex', flexWrap: 'nowrap', gap: space.sm, flex: phone ? '1 1 100%' : '0 0 auto' }}
      >
        {(phone || dirty) && (
          <Button disabled={saving || !dirty} onClick={discard} style={phone ? { flex: '1 1 0px' } : undefined}>
            Huỷ thay đổi
          </Button>
        )}
        <Button
          type="primary"
          loading={saving}
          disabled={!dirty}
          onClick={() => void save()}
          style={phone ? { flex: '1 1 0px' } : undefined}
        >
          Lưu
        </Button>
      </div>
    </div>
  )

  return (
    // The card and its phone save bar: the bar sticks only while the form is on screen.
    <div ref={cardRef} style={{ display: 'flex', flexDirection: 'column', minWidth: 0, scrollMarginTop: space.lg }}>
      <SectionCard
        title="Nhập nhân lực"
        extra={onClose && (
          <IconAction
            verb="close"
            label="Đóng"
            disabled={saving}
            onClick={() => {
              if (dirty) setPending('close')
              else onClose()
            }}
          />
        )}
        footer={phone || !saveBar ? undefined : saveBar}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg, minWidth: 0 }}>
          {/* A phone: the day and the shift on one row, the leaf chooser across the card under them. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: space.sm, minWidth: 0 }}>
            <DatePicker
              aria-label="Ngày"
              format="DD/MM/YYYY"
              allowClear={false}
              disabled={saving}
              inputReadOnly={phone}
              value={dayjs(target.day)}
              disabledDate={(x) => {
                const k = x.format('YYYY-MM-DD')
                return k < allowed.min || k > allowed.max
              }}
              onChange={(x) => {
                if (x) choose({ day: x.format('YYYY-MM-DD'), shift: target.shift })
              }}
              style={{ flex: '1 1 auto', minWidth: 0, maxWidth: phone ? undefined : 200 }}
            />
            <Select<GtShift>
              aria-label="Ca"
              {...searchSelectProps}
              value={target.shift}
              disabled={saving}
              onChange={(shift) => choose({ day: target.day, shift })}
              options={SHIFTS.map((s) => ({ value: s, label: SHIFT_LABEL[s] }))}
              style={{ flex: phone ? '1 1 auto' : '0 0 160px', minWidth: 0 }}
            />
            {leaves.length > 0 && (
              <Select<string[]>
                mode="multiple"
                aria-label="Hạng mục hiển thị"
                placeholder={`${formatGtQty(0)} hạng mục`}
                {...searchSelectProps}
                {...fullOptions}
                // One summary (RV8-7): never a bare "+ N ..." tag.
                maxTagCount={0}
                maxTagPlaceholder={(picked) => (picked.length === leaves.length
                  ? 'Tất cả hạng mục'
                  : `${formatGtQty(picked.length)} hạng mục`)}
                value={visibleLeaves.map((n) => n.item.id)}
                disabled={saving}
                onChange={chooseLeaves}
                options={leaves.map((n) => ({ value: n.item.id, label: itemLabel(n) }))}
                style={phone ? { width: '100%' } : { flex: '0 0 220px', minWidth: 0 }}
              />
            )}
          </div>
          {body}
        </div>
      </SectionCard>
      {phone && saveBar}

      <ConsequenceModal
        open={pending !== null}
        tone="warn"
        title="Bỏ thay đổi chưa lưu?"
        consequences={[`Số liệu vừa nhập của ngày ${label} chưa được lưu`]}
        okText="Bỏ thay đổi"
        onOk={() => {
          if (pending === 'close') {
            setPending(null)
            onClose?.()
          } else if (pending !== null) {
            go(pending)
          }
        }}
        onCancel={() => setPending(null)}
      />
    </div>
  )
}
