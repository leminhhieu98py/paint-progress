import { Alert, App, Button, Input } from 'antd'
import { useMemo, useRef, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill } from '../../../components/StatusPill'
import { useTypeScale } from '../../../components/typeScale'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { vtToday } from '../../../domain/vattu/dates'
import { MISSING, formatDay, formatLate, formatQty } from '../../../domain/vattu/format'
import { ASSET_GROUPS, type DayKey } from '../../../domain/vattu/types'
import { addDelivery } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { MaterialImage } from '../components/MaterialImage'
import { VtPage } from '../components/VtPage'
import { buildLineRows, projectLabel, type LineRow } from '../requests/requestRows'
import { useRequestData } from '../requests/useRequestData'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { DeliveryFields } from './receiveFields'
import { deliveryError, noteOrNull, type DeliveryDraft } from './receiveForm'
import { findOpenLines, recentDeliveries } from './receiveLines'

const COUNT = new Intl.NumberFormat('vi-VN')
/** The most lines listed under the search; more are reached by typing more. */
const LIST_LIMIT = 20
/** A desktop gives the one-column form a reading width, not the whole content column. */
const DESKTOP_WIDTH = 720

const emptyDraft = (today: DayKey, warehouseId: string | null): DeliveryDraft => ({ day: today, qty: null, warehouseId, note: '' })

/**
 * Nhận hàng (VT-RCV, RCV-1), designed at 390 px first: find a request line
 * still to be delivered by phiếu, code or name -- its material's image
 * beside it, to compare with what arrived -- then the quantity (up to what
 * remains, whole for CCDC/MMTB), the day (up to today, today by default),
 * the Kho nhận (C4) and a note; the primary action stays in reach at the
 * bottom of a phone. A line takes several deliveries (Q24). The deliveries
 * recorded lately close the page.
 */
export function ReceiveScreen() {
  const { message } = App.useApp()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const { can } = useVtCan()
  const writer = can('receive')
  const masters = useVtMasters()
  const { data, loading, error, reload } = useRequestData()
  const today = vtToday()
  const m = masters.data

  const rows = useMemo(
    () => (m === null || data === null ? [] : buildLineRows(data, m, today)),
    [m, data, today],
  )
  const [query, setQuery] = useState('')
  const search = useDebouncedValue(query)
  const open = useMemo(() => findOpenLines(rows, ''), [rows])
  const found = useMemo(() => findOpenLines(rows, search), [rows, search])
  const recent = useMemo(() => recentDeliveries(rows, data?.deliveries ?? []), [rows, data])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = open.find((r) => r.key === selectedId) ?? null
  const activeWarehouses = (m?.warehouses ?? []).filter((w) => w.active)
  // One active warehouse is the only answer: chosen for the user.
  const defaultWarehouse = activeWarehouses.length === 1 ? activeWarehouses[0].id : null
  const [draft, setDraft] = useState<DeliveryDraft>(() => emptyDraft(today, null))
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Set synchronously: a fast double tap records one delivery. */
  const running = useRef(false)
  const shownDraft = draft.warehouseId === null && defaultWarehouse !== null ? { ...draft, warehouseId: defaultWarehouse } : draft
  const integer = selected?.material ? ASSET_GROUPS.includes(selected.material.grp) : false

  const choose = (row: LineRow | null) => {
    setFormError(null)
    setSelectedId(row?.key ?? null)
    setDraft((d) => ({ ...d, qty: null, note: '' }))
  }

  const submit = async () => {
    if (selected === null || running.current) return
    const invalid = deliveryError(shownDraft, { today, max: selected.remaining, integer, historical: false })
    if (invalid !== null) {
      setFormError(invalid)
      return
    }
    running.current = true
    setSaving(true)
    setFormError(null)
    try {
      await addDelivery({
        lineId: selected.key,
        deliveredOn: shownDraft.day as DayKey,
        qty: shownDraft.qty as number,
        warehouseId: shownDraft.warehouseId,
        note: noteOrNull(shownDraft.note),
      })
      message.success(`Đã nhận ${formatQty(shownDraft.qty)} ${selected.material?.unit ?? ''} ${selected.material?.code ?? ''}`)
      // The day and the warehouse stay for the next line of the same delivery.
      setSelectedId(null)
      setDraft({ ...shownDraft, qty: null, note: '' })
      await reload()
    } catch (e) {
      setFormError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  const loadError = error ?? masters.error?.message ?? null
  const column = { display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 } as const

  return (
    <VtPage title="Nhận hàng" facts={[{ value: COUNT.format(open.length), label: 'dòng chờ giao' }]}>
      <div style={{ ...column, maxWidth: phone ? undefined : DESKTOP_WIDTH }}>
        {loadError !== null && <Alert type="error" showIcon message={loadError} />}
        {writer && (
          <SectionCard title="Dòng đề xuất">
            {selected === null ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
                <Input
                  aria-label="Tìm phiếu, mã, tên vật tư"
                  placeholder="Phiếu, mã, tên vật tư"
                  allowClear
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {found.length === 0 ? (
                  <EmptyState title={loading || masters.loading ? 'Đang tải' : 'Không có dòng chờ giao phù hợp'} />
                ) : (
                  <div role="list" aria-label="Dòng chờ giao" style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
                    {found.slice(0, LIST_LIMIT).map((r) => (
                      <div role="listitem" key={r.key}>
                        <LineCard row={r} onPick={() => choose(r)} />
                      </div>
                    ))}
                    {found.length > LIST_LIMIT && (
                      <span style={{ ...type.caption, color: palette.textSecondary }}>
                        {`và ${COUNT.format(found.length - LIST_LIMIT)} dòng khác, gõ thêm để lọc`}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <SelectedLine row={selected} onClear={() => choose(null)} />
            )}
          </SectionCard>
        )}

        {writer && selected !== null && m !== null && (
          <>
            <SectionCard title="Giao hàng">
              <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
                <DeliveryFields
                  value={shownDraft}
                  onChange={(d) => {
                    setFormError(null)
                    setDraft(d)
                  }}
                  warehouses={m.warehouses}
                  integer={integer}
                  unit={selected.material?.unit ?? ''}
                  today={today}
                />
                {formError !== null && <Alert type="error" showIcon message={formError} />}
              </div>
            </SectionCard>
            {/* Outside the card, whose overflow clips: on a phone the bar sticks above the bottom bar, edge to edge (VtPage's gutter). */}
            <div
              style={phone ? {
                position: 'sticky',
                bottom: FIELD_TAB_BAR_SPACE,
                zIndex: 2,
                margin: `0 -${space.lg}px`,
                padding: `${space.md}px ${space.lg}px`,
                background: palette.bgContainer,
                borderTop: `1px solid ${palette.borderSplit}`,
              } : undefined}
            >
              <Button type="primary" block loading={saving} onClick={() => void submit()}>Ghi nhận giao hàng</Button>
            </div>
          </>
        )}

        <SectionCard title="Giao hàng gần đây">
          {recent.length === 0 ? <EmptyState title="Chưa có lần giao nào" /> : (
            <ul
              aria-label="Giao hàng gần đây"
              style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.md }}
            >
              {recent.map(({ delivery: d, row: r }) => (
                <li key={d.id} style={{ display: 'flex', gap: space.md, alignItems: 'center', minWidth: 0 }}>
                  <MaterialImage path={r.material?.imagePath ?? null} version={r.material?.updatedAt} size={40} alt="" />
                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={type.bodyStrong}>{`${formatDay(d.deliveredOn)} · ${formatQty(d.qty)} ${r.material?.unit ?? ''}`}</span>
                    <span style={type.body}>{`${r.material?.code ?? MISSING} · ${r.material?.name ?? MISSING}`}</span>
                    <span style={{ ...type.caption, color: palette.textSecondary }}>
                      {[
                        r.request.number,
                        m?.warehouses.find((w) => w.id === d.warehouseId)?.name ?? MISSING,
                        d.createdByName ?? MISSING,
                      ].join(' · ')}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </VtPage>
  )
}

/** One open line to pick: thumbnail, code and name, phiếu and project, what remains, how late. */
function LineCard({ row, onPick }: { row: LineRow; onPick: () => void }) {
  const type = useTypeScale()
  const code = row.material?.code ?? MISSING
  const name = row.material?.name ?? MISSING
  return (
    <button
      type="button"
      onClick={onPick}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: space.md,
        padding: space.md,
        textAlign: 'left',
        background: palette.bgContainer,
        border: `1px solid ${palette.borderSplit}`,
        borderRadius: 11,
        cursor: 'pointer',
        font: 'inherit',
        color: 'inherit',
        minWidth: 0,
      }}
    >
      <MaterialImage path={row.material?.imagePath ?? null} version={row.material?.updatedAt} size={48} alt="" />
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: '1 1 auto' }}>
        <span style={type.bodyStrong}>{`${code} · ${name}`}</span>
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`${row.request.number} · ${projectLabel(row.project) ?? MISSING}`}
        </span>
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`Còn lại ${formatQty(row.remaining)} ${row.material?.unit ?? ''} · cần ${formatDay(row.line.needBy)}`}
        </span>
      </span>
      {/* Its own width: beside a two-line name the pill wrapped to "trễ / 204 / ngày". */}
      {row.lateDays !== null && <span style={{ flex: 'none' }}><StatusPill tone="danger">{formatLate(row.lateDays)}</StatusPill></span>}
    </button>
  )
}

/** The picked line, its image large enough to compare with what arrived. */
function SelectedLine({ row, onClear }: { row: LineRow; onClear: () => void }) {
  const type = useTypeScale()
  const unit = row.material?.unit ?? ''
  return (
    <div style={{ display: 'flex', gap: space.lg, alignItems: 'flex-start', minWidth: 0 }}>
      <MaterialImage
        path={row.material?.imagePath ?? null}
        version={row.material?.updatedAt}
        size={112}
        alt={row.material?.name ?? 'Ảnh vật tư'}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0, flex: '1 1 auto' }}>
        <span style={type.bodyStrong}>{`${row.material?.code ?? MISSING} · ${row.material?.name ?? MISSING}`}</span>
        {row.material?.spec && <span style={{ ...type.caption, color: palette.textSecondary }}>{row.material.spec}</span>}
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`${row.request.number} · ${projectLabel(row.project) ?? MISSING}`}
        </span>
        <span style={type.body}>{`Đã giao ${formatQty(row.delivered)} / ${formatQty(row.line.qty)} ${unit}`}</span>
        <span style={type.bodyStrong}>{`Còn lại ${formatQty(row.remaining)} ${unit}`}</span>
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`Cần hàng ${formatDay(row.line.needBy)}`}
        </span>
        {row.lateDays !== null && (
          <span><StatusPill tone="danger">{formatLate(row.lateDays)}</StatusPill></span>
        )}
      </div>
      <IconAction verb="deselect" label="Chọn dòng khác" onClick={onClear} />
    </div>
  )
}
