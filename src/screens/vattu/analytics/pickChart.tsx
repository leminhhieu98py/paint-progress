import { Checkbox } from 'antd'
import { useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { EmptyState } from '../../../components/EmptyState'
import { categoricalColor, palette } from '../../../theme'
import { ACTIVE_BAR, ACTIVE_DOT, AXIS, axisTick, TOOLTIP_SEPARATOR, useLegendHighlight } from '../../dashboard/chartKit'
import { chartTick, formatChartValue, monthLabel, type VtChartUnit } from './chartFormat'
import type { VtSeries } from './charts'

/** Recharts' legend marker, 14 px on a 32-unit box: a block for a bar, a line through a ring for a line. */
const MARKER = 14
const RECT_ICON = 'M0,4h32v24h-32z'
const LINE_ICON = 'M0,16h10.67A5.33,5.33,0,1,1,21.33,16H32M21.33,16A5.33,5.33,0,1,1,10.67,16'
/** A hidden series' marker, faded beside its muted name. */
const HIDDEN_MARKER_OPACITY = 0.4

const tooltipValue = (unit: VtChartUnit) => (value: unknown) => (typeof value === 'number' ? formatChartValue(unit, value) : String(value ?? ''))

/**
 * A Vật tư chart whose series the viewer picks (RV9-4): `VtSeriesChart`'s
 * plot (vi numbers, palette order, legend hover highlights, CHT-03) with the
 * legend as a Checkbox group "Dữ liệu hiển thị" under the plot, as on the
 * Insulation chart -- an unticked series is not drawn, and with none ticked
 * the plot gives way to "Chọn ít nhất một dữ liệu". On a phone the legend
 * stands one item per line (MOB-03). The picks reset when the series
 * change (another filter, other projects). Screens load it lazily, with
 * Recharts.
 */
export function VtPickSeriesChart({
  data, series, unit, kind = 'bar', categoryKey = 'month', categoryLabel = monthLabel, tooltipLabel = categoryLabel,
  height = 280, testId = 'vt-pick-chart',
}: {
  data: readonly object[]
  series: readonly VtSeries[]
  unit: VtChartUnit
  kind?: 'bar' | 'line'
  categoryKey?: string
  categoryLabel?: (key: string) => string
  /** The tooltip's title of a category; the axis label by default (a code on the axis, "Name (CODE)" here). */
  tooltipLabel?: (key: string) => string
  height?: number
  testId?: string
}) {
  const { legend, opacity, phone } = useLegendHighlight()
  const seriesKey = series.map((s) => `${s.key}=${s.name}`).join('|')
  const [hidden, setHidden] = useState<{ of: string; keys: ReadonlySet<string> }>({ of: seriesKey, keys: new Set() })
  const hiddenKeys = hidden.of === seriesKey ? hidden.keys : new Set<string>()
  const colored = series.map((s, i) => ({ ...s, color: s.color ?? categoricalColor(i) }))
  const shown = colored.filter((s) => !hiddenKeys.has(s.key))

  const hover = (key: string | null) => {
    if (key === null) legend.onMouseLeave()
    else legend.onMouseEnter({ value: key, dataKey: key })
  }
  const toggle = (key: string) => {
    hover(null)
    const next = new Set(hiddenKeys)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setHidden({ of: seriesKey, keys: next })
  }

  const plot = shown.length === 0
    ? (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <EmptyState title="Chọn ít nhất một dữ liệu" />
      </div>
    )
    : (
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data as object[]} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={palette.borderSplit} vertical={false} />
          <XAxis dataKey={categoryKey} tickFormatter={(k: string) => categoryLabel(String(k))} tick={AXIS} />
          <YAxis tick={AXIS} width={unit === 'value' ? 72 : 56} tickFormatter={chartTick(unit, axisTick)} />
          <Tooltip
            separator={TOOLTIP_SEPARATOR}
            labelFormatter={(k) => tooltipLabel(String(k))}
            formatter={tooltipValue(unit)}
          />
          {shown.map((s) => (kind === 'bar'
            ? (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                fill={s.color}
                fillOpacity={opacity(s.key)}
                activeBar={ACTIVE_BAR}
                isAnimationActive={false}
              />
            )
            : (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.name}
                stroke={s.color}
                strokeOpacity={opacity(s.key)}
                strokeWidth={2}
                dot={{ r: 3, fillOpacity: opacity(s.key), strokeOpacity: opacity(s.key) }}
                activeDot={ACTIVE_DOT}
                isAnimationActive={false}
              />
            )))}
        </ComposedChart>
      </ResponsiveContainer>
    )

  return (
    <div data-testid={testId} style={{ width: '100%' }}>
      <div style={{ height }}>{plot}</div>
      <div
        role="group"
        aria-label="Dữ liệu hiển thị"
        style={{
          display: 'flex', flexDirection: phone ? 'column' : 'row', flexWrap: 'wrap',
          justifyContent: phone ? 'flex-start' : 'center', columnGap: 16, paddingTop: 4,
        }}
      >
        {colored.map((s) => {
          const on = !hiddenKeys.has(s.key)
          return (
            <Checkbox
              key={s.key}
              checked={on}
              onChange={() => toggle(s.key)}
              onMouseEnter={() => hover(on ? s.key : null)}
              onMouseLeave={() => hover(null)}
              style={{ marginInlineStart: 0, alignSelf: phone ? 'flex-start' : undefined }}
            >
              <svg
                aria-hidden
                width={MARKER}
                height={MARKER}
                viewBox="0 0 32 32"
                style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 4, opacity: on ? 1 : HIDDEN_MARKER_OPACITY }}
              >
                {kind === 'bar'
                  ? <path d={RECT_ICON} fill={s.color} />
                  : <path d={LINE_ICON} fill="none" stroke={s.color} strokeWidth={4} />}
              </svg>
              <span style={{ color: on ? palette.textSecondary : palette.textTertiary }}>{s.name}</span>
            </Checkbox>
          )
        })}
      </div>
    </div>
  )
}
