import { useMemo } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { categoricalColor, palette } from '../../../theme'
import {
  ACTIVE_BAR, ACTIVE_DOT, AXIS, axisTick, legendText, TOOLTIP_SEPARATOR, useLegendHighlight,
} from '../../dashboard/chartKit'
import { chartTick, formatChartValue, monthLabel, type VtChartUnit } from './chartFormat'

export type { VtChartUnit } from './chartFormat'

/**
 * The Vật tư charts (spec §8 BUD-2, §14 ANA-1), shared by the Budget strip
 * and Phân tích. On Recharts with the app's chart kit, so they read like the
 * dashboard and Piping charts (CHT-03, MOB-03): vi numbers on axes and
 * tooltips, legend hover highlights a series, a phone's legend under the
 * plot one item per line. Series colours come from the categorical palette
 * in order (CHT-01). Data arrives computed; nothing here derives a figure.
 * Screens' tests replace this module, since jsdom gives ResponsiveContainer
 * no size; only lazily loaded screens import it.
 */

export interface VtSeries {
  key: string
  name: string
  /** Defaults to the series' place in the categorical palette. */
  color?: string
}

const tooltipValue = (unit: VtChartUnit) => (value: unknown) => (typeof value === 'number' ? formatChartValue(unit, value) : String(value ?? ''))

/**
 * Series over categories -- months by default (monthly buckets) -- as bars
 * side by side, or as lines.
 */
export function VtSeriesChart({
  data, series, unit, kind = 'bar', categoryKey = 'month', categoryLabel = monthLabel, height = 280,
  testId = 'vt-series-chart',
}: {
  data: readonly object[]
  series: readonly VtSeries[]
  unit: VtChartUnit
  kind?: 'bar' | 'line'
  categoryKey?: string
  categoryLabel?: (key: string) => string
  height?: number
  testId?: string
}) {
  const { legend, opacity, height: grown } = useLegendHighlight()
  return (
    <div data-testid={testId} style={{ width: '100%', height: grown(height, series.length) }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data as object[]} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={palette.borderSplit} vertical={false} />
          <XAxis dataKey={categoryKey} tickFormatter={(k: string) => categoryLabel(String(k))} tick={AXIS} />
          <YAxis tick={AXIS} width={unit === 'value' ? 72 : 56} tickFormatter={chartTick(unit, axisTick)} />
          <Tooltip
            separator={TOOLTIP_SEPARATOR}
            labelFormatter={(k) => categoryLabel(String(k))}
            formatter={tooltipValue(unit)}
          />
          <Legend formatter={legendText} itemSorter={null} {...legend} />
          {series.map((s, i) => {
            const color = s.color ?? categoricalColor(i)
            return kind === 'bar'
              ? (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.name}
                  fill={color}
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
                  stroke={color}
                  strokeOpacity={opacity(s.key)}
                  strokeWidth={2}
                  dot={{ r: 3, fillOpacity: opacity(s.key), strokeOpacity: opacity(s.key) }}
                  activeDot={ACTIVE_DOT}
                  isAnimationActive={false}
                />
              )
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** One bar of a top list: a short label on the axis (a code), the full title in the tooltip. */
export interface VtTopItem {
  key: string
  label: string
  title: string
  value: number
}

/** A top-N list as horizontal bars, largest first, in the order given. */
export function VtTopChart({ data, name, unit, color = palette.categorical[0], testId = 'vt-top-chart' }: {
  data: readonly VtTopItem[]
  name: string
  unit: VtChartUnit
  color?: string
  testId?: string
}) {
  const titles = useMemo(() => new Map(data.map((d) => [d.label, d.title])), [data])
  return (
    <div data-testid={testId} style={{ width: '100%', height: Math.max(160, data.length * 28 + 40) }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart layout="vertical" data={data as VtTopItem[]} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={palette.borderSplit} horizontal={false} />
          <XAxis type="number" tick={AXIS} tickFormatter={chartTick(unit, axisTick)} />
          <YAxis type="category" dataKey="label" tick={AXIS} width={96} />
          <Tooltip
            separator={TOOLTIP_SEPARATOR}
            labelFormatter={(label) => titles.get(String(label)) ?? String(label)}
            formatter={tooltipValue(unit)}
          />
          <Bar dataKey="value" name={name} fill={color} activeBar={ACTIVE_BAR} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
