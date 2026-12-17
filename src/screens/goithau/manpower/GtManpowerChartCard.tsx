import { Select, Spin } from 'antd'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Bar, BarChart, Brush, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { EmptyState } from '../../../components/EmptyState'
import { FilterSheet } from '../../../components/FilterSheet'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { roleColorOf } from '../../../domain/goithau/colors'
import { formatDay, gtToday } from '../../../domain/goithau/dates'
import { ROLE_KIND_LABEL, SHIFT_LABEL } from '../../../domain/goithau/format'
import { manpowerChartRange, manpowerChartSeries, type GtManpowerChartDay } from '../../../domain/goithau/manpowerChart'
import { formatGtQty } from '../../../domain/goithau/stock'
import { itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { GtManpowerRoleDay, GtRole, GtRoleKind, GtShift } from '../../../domain/goithau/types'
import { listManpowerRoleDays } from '../../../lib/goithauApi/manpower'
import { listRoles } from '../../../lib/goithauApi/roles'
import { MISSING } from '../../../lib/format'
import { palette, shadowPop, space } from '../../../theme'
import { ACTIVE_BAR, AXIS, axisTick } from '../../dashboard/chartKit'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'

/** The filters a host offers in the card header: Nhân lực all three, Tổng quan hạng mục and loại. */
export type GtManpowerChartFilter = 'item' | 'shift' | 'kind'

const ALL = 'all'
const KINDS: GtRoleKind[] = ['direct', 'indirect']
const kindValue = (k: GtRoleKind) => `kind:${k}`
const roleValue = (id: string) => `role:${id}`
/** A role's bar key in the chart rows (the row also holds `day`). */
const barKey = (roleId: string) => `r_${roleId}`
/** The other roles while one legend item is hovered (CHT-03). */
const DIMMED = 0.3
/** A role the legend has switched off. */
const HIDDEN_LEGEND = 0.4
/** A long package opens on its last this many days up to today; the Brush reaches the rest. */
const DAY_WINDOW = 90

const dayMonth = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

interface ChartSlice {
  roles: GtRole[]
  rows: GtManpowerRoleDay[]
}

async function loadChartSlice(packageId: string): Promise<ChartSlice> {
  const [roles, rows] = await Promise.all([listRoles(packageId), listManpowerRoleDays(packageId)])
  return { roles, rows }
}

const swatch = (color: string): CSSProperties => ({
  display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: color, flex: '0 0 auto',
})

/** What Recharts draws over a hovered day: the date, the people of each role that worked, the total. */
function DayTooltip({ day, roles }: { day: GtManpowerChartDay; roles: GtRole[] }) {
  const type = useTypeScale()
  const worked = roles.filter((r) => (day.byRole[r.id] ?? 0) > 0)
  const line: CSSProperties = { display: 'flex', alignItems: 'center', gap: space.sm, ...type.body }
  return (
    <div
      style={{
        display: 'flex', flexDirection: 'column', gap: space.xs, padding: `${space.sm}px ${space.md}px`,
        background: palette.bgContainer, border: `1px solid ${palette.borderCard}`, borderRadius: 8, boxShadow: shadowPop,
      }}
    >
      <span data-line style={type.bodyStrong}>{formatDay(day.day)}</span>
      {worked.map((r) => (
        <span key={r.id} data-line style={line}>
          <span aria-hidden style={swatch(roleColorOf(r))} />
          {`${r.name}: ${formatGtQty(day.byRole[r.id] as number)} người`}
        </span>
      ))}
      <span data-line style={type.bodyStrong}>
        {day.total === null ? `Tổng: ${MISSING}` : `Tổng: ${formatGtQty(day.total)} người`}
      </span>
    </div>
  )
}

/**
 * «Nhân lực theo ngày» (R8-MP-3, R8-MP-4, contract-rel5 §5.2): people per
 * day, one stacked bar per role in the role's colour, the package start to
 * its end (or the last entered day); days after today empty. The header
 * filters apply on change: hạng mục («Cả gói» or one leaf, which keeps that
 * leaf's direct roles), ca, and loại nhân lực (kinds, then roles when
 * `roleOptions`; none picked = every role). A legend item toggles its role:
 * hidden, it is drawn nowhere and left out of the total. Reads its own slice
 * (roles + `gt_manpower_role_days`) and reads it again when `refreshKey`
 * changes. Recharts lives in this module only: hosts load it with `lazy()`.
 */
export function GtManpowerChartCard({ filters, roleOptions, refreshKey = 0 }: {
  filters: GtManpowerChartFilter[]
  /** «Loại nhân lực» also lists each role; without it, «Trực tiếp» and «Gián tiếp» only. */
  roleOptions: boolean
  /** Changed by the host after it saved manpower: the figures are read again. */
  refreshKey?: number
}) {
  const { data, nodes } = useGtPackage()
  const { pkg } = data
  const phone = useFieldPhone()
  const type = useTypeScale()
  const fullOptions = useFullOptionsProps()
  const [today] = useState(gtToday)
  const { data: slice, error, reload } = useGtSlice(loadChartSlice)
  const [pickedItem, setItemId] = useState<string | null>(null)
  const [shift, setShift] = useState<GtShift | typeof ALL>(ALL)
  const [picked, setPicked] = useState<string[]>([])
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const [hovered, setHovered] = useState<string | null>(null)
  // The Brush window the user dragged, with the day range (`from|to`) it was dragged on.
  const [dragged, setDragged] = useState<{ range: string; startIndex: number; endIndex: number } | null>(null)

  const seenKey = useRef(refreshKey)
  useEffect(() => {
    if (refreshKey === seenKey.current) return
    seenKey.current = refreshKey
    void reload()
  }, [refreshKey, reload])

  const leaves = useMemo(() => leafNodes(nodes), [nodes])
  // A leaf no longer in the package (another package, a deleted item) reads as «Cả gói».
  const leaf = leaves.find((n) => n.item.id === pickedItem)
  const itemId = leaf === undefined ? null : pickedItem
  const kinds = useMemo(() => KINDS.filter((k) => picked.includes(kindValue(k))), [picked])
  const roleIds = useMemo(
    () => picked.filter((v) => v.startsWith('role:')).map((v) => v.slice('role:'.length)),
    [picked],
  )

  const view = useMemo(() => {
    if (slice === null) return null
    const { from, to } = manpowerChartRange(pkg, slice.rows, today)
    const input = { rows: slice.rows, roles: slice.roles, from, to, today, itemId, shift, kinds, roleIds }
    const series = manpowerChartSeries({ ...input, hidden })
    // Whether the filters leave anything at all, whatever the legend hides: the legend stays to bring it back.
    const any = manpowerChartSeries({ ...input, hidden: new Set() }).days.some((d) => (d.total ?? 0) > 0)
    const rows = series.days.map((d) => {
      const row: Record<string, string | number | null> = { day: d.day }
      for (const r of series.roles) row[barKey(r.id)] = d.byRole[r.id] ?? null
      return row
    })
    return { series, any, rows, range: `${from}|${to}`, byDay: new Map(series.days.map((d) => [d.day, d])) }
  }, [slice, pkg, today, itemId, shift, kinds, roleIds, hidden])

  const roleChoices = useMemo(() => {
    if (slice === null || !roleOptions) return []
    const withRows = new Set(slice.rows.map((r) => r.roleId))
    return [...slice.roles].sort((a, b) => a.seq - b.seq).filter((r) => r.active || withRows.has(r.id))
  }, [slice, roleOptions])

  const toggle = (roleId: string) => setHidden((h) => {
    const next = new Set(h)
    if (next.has(roleId)) next.delete(roleId)
    else next.add(roleId)
    return next
  })

  const w = (px: number) => (phone ? '100%' : px)
  const itemName = leaf === undefined ? 'Cả gói' : itemLabel(leaf)
  const shiftName = shift === ALL ? 'Tất cả ca' : SHIFT_LABEL[shift]
  const kindName = picked.length === 0 ? 'Tất cả loại' : `${formatGtQty(picked.length)} mục`
  const controls = (
    <>
      {filters.includes('item') && (
        <Select<string>
          aria-label="Hạng mục"
          {...searchSelectProps}
          {...fullOptions}
          value={itemId ?? ALL}
          onChange={(v) => setItemId(v === ALL ? null : v)}
          options={[
            { value: ALL, label: 'Cả gói' },
            ...leaves.map((n) => ({ value: n.item.id, label: itemLabel(n) })),
          ]}
          style={{ width: w(200) }}
        />
      )}
      {filters.includes('shift') && (
        <Select<GtShift | typeof ALL>
          aria-label="Ca"
          {...searchSelectProps}
          {...fullOptions}
          value={shift}
          onChange={setShift}
          options={[
            { value: ALL, label: 'Tất cả ca' },
            { value: 'day', label: SHIFT_LABEL.day },
            { value: 'night', label: SHIFT_LABEL.night },
          ]}
          style={{ width: w(140) }}
        />
      )}
      {filters.includes('kind') && (
        <Select<string[]>
          mode="multiple"
          aria-label="Loại nhân lực"
          placeholder="Tất cả loại"
          {...searchSelectProps}
          {...fullOptions}
          // One summary (RV8-7): never a bare "+ N ..." tag.
          maxTagCount={0}
          maxTagPlaceholder={(omitted) => `${formatGtQty(omitted.length)} mục`}
          value={picked}
          onChange={setPicked}
          options={[
            ...KINDS.map((k) => ({ value: kindValue(k), label: ROLE_KIND_LABEL[k] })),
            ...roleChoices.map((r) => ({ value: roleValue(r.id), label: r.name })),
          ]}
          style={{ width: w(170) }}
        />
      )}
    </>
  )
  const offDefault = (itemId === null ? 0 : 1) + (shift === ALL ? 0 : 1) + (picked.length === 0 ? 0 : 1)
  const summary = [
    filters.includes('item') && itemName,
    filters.includes('shift') && shiftName,
    filters.includes('kind') && kindName,
  ].filter((s): s is string => typeof s === 'string').join(' · ')
  const extra = filters.length === 0
    ? undefined
    : phone
      ? <FilterSheet label="Bộ lọc biểu đồ" count={offDefault} summary={summary}>{controls}</FilterSheet>
      : (
        <div role="search" aria-label="Bộ lọc biểu đồ" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.md }}>
          {controls}
        </div>
      )

  let body
  if (error !== null) {
    body = <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
  } else if (view === null) {
    body = <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
  } else if (!view.any) {
    body = <EmptyState title="Chưa có số nhân lực" />
  } else {
    const { series, rows, byDay } = view
    const drawn = series.roles.filter((r) => !hidden.has(r.id))
    // A hovered role that the legend has just switched off highlights nothing.
    const hot = hovered !== null && !hidden.has(hovered) ? hovered : null
    const opacity = (roleId: string) => (hot === null || hot === roleId ? 1 : DIMMED)
    // A long package opens on its last days up to today: a year of days at once is bars a pixel wide.
    // A window the user dragged stays through filter and legend changes, until the days themselves change.
    const last = Math.max(0, rows.findLastIndex((r) => String(r.day) <= today))
    const brush = rows.length <= DAY_WINDOW
      ? null
      : dragged?.range === view.range
        ? { startIndex: dragged.startIndex, endIndex: dragged.endIndex }
        : { startIndex: Math.max(0, last - (DAY_WINDOW - 1)), endIndex: last }
    const plot = drawn.length === 0
      ? <EmptyState title="Chọn ít nhất một dữ liệu" />
      : (
        <div data-testid="gt-manpower-chart" style={{ width: '100%', height: phone ? 280 : 320 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={palette.borderSplit} vertical={false} />
              <XAxis dataKey="day" tickFormatter={(d: string) => dayMonth(String(d))} tick={AXIS} />
              <YAxis tick={AXIS} width={phone ? 40 : 56} allowDecimals={false} tickFormatter={axisTick} />
              <Tooltip
                cursor={{ fill: palette.borderSplit }}
                content={(p) => {
                  const day = p.active ? byDay.get(String(p.label)) : undefined
                  return day === undefined ? null : <DayTooltip day={day} roles={drawn} />
                }}
              />
              {drawn.map((r) => (
                <Bar
                  key={r.id}
                  dataKey={barKey(r.id)}
                  name={r.name}
                  stackId="people"
                  fill={roleColorOf(r)}
                  fillOpacity={opacity(r.id)}
                  activeBar={ACTIVE_BAR}
                  isAnimationActive={false}
                />
              ))}
              {brush !== null && (
                <Brush
                  dataKey="day"
                  height={22}
                  travellerWidth={8}
                  startIndex={brush.startIndex}
                  endIndex={brush.endIndex}
                  onChange={(r) => {
                    if (typeof r.startIndex === 'number' && typeof r.endIndex === 'number') {
                      setDragged({ range: view.range, startIndex: r.startIndex, endIndex: r.endIndex })
                    }
                  }}
                  tickFormatter={(d: string) => dayMonth(String(d))}
                  stroke={palette.border}
                  fill={palette.bgSubtle}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )
    body = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 }}>
        {plot}
        <ul
          aria-label="Chú giải"
          style={{
            listStyle: 'none', margin: 0, padding: 0, display: 'flex', minWidth: 0,
            // A phone's legend: one role per line under the plot (MOB-03).
            flexDirection: phone ? 'column' : 'row', flexWrap: 'wrap',
            justifyContent: phone ? 'flex-start' : 'center', gap: phone ? space.xs : space.md,
          }}
        >
          {series.roles.map((r) => {
            const off = hidden.has(r.id)
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-pressed={!off}
                  onClick={() => toggle(r.id)}
                  onMouseEnter={() => setHovered(off ? null : r.id)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(off ? null : r.id)}
                  onBlur={() => setHovered(null)}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: space.sm, padding: `${space.xs}px 0`,
                    border: 'none', background: 'none', cursor: 'pointer', color: palette.textSecondary,
                    ...type.body, opacity: off ? HIDDEN_LEGEND : 1,
                    textDecoration: off ? 'line-through' : undefined,
                  }}
                >
                  <span aria-hidden data-swatch={roleColorOf(r)} style={swatch(roleColorOf(r))} />
                  {r.name}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return (
    <SectionCard title="Nhân lực theo ngày" extra={extra} extraFill={phone}>
      {body}
    </SectionCard>
  )
}

export default GtManpowerChartCard
