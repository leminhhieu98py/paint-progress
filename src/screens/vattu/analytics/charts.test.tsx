import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setViewport } from '../../../test/viewport'
import { palette } from '../../../theme'
import { formatChartValue, monthLabel, shortMoney } from './chartFormat'
import { VtSeriesChart, VtTopChart } from './charts'

/**
 * jsdom gives ResponsiveContainer no size, so the chart parts are stood in
 * for and print the props that carry the rules: series names and colours,
 * vi number format on the axis and tooltip (CHT-03), the legend under the
 * plot one item per line on a phone (MOB-03).
 */
const captured = vi.hoisted(() => ({
  tooltip: null as null | Record<string, unknown>,
  xAxis: null as null | Record<string, unknown>,
  yAxis: null as null | Record<string, unknown>,
  legend: null as null | Record<string, unknown>,
  chart: null as null | Record<string, unknown>,
}))

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    ComposedChart: (props: { children: React.ReactNode; data: unknown[]; layout?: string }) => {
      captured.chart = props
      return <div data-testid="composed-chart" data-points={props.data.length} data-layout={props.layout ?? ''}>{props.children}</div>
    },
    CartesianGrid: () => null,
    XAxis: (props: Record<string, unknown>) => {
      captured.xAxis = props
      return null
    },
    YAxis: (props: Record<string, unknown>) => {
      captured.yAxis = props
      return null
    },
    Tooltip: (props: Record<string, unknown>) => {
      captured.tooltip = props
      return null
    },
    Legend: (props: Record<string, unknown>) => {
      captured.legend = props
      return <div data-testid="legend" data-layout={String(props.layout ?? '')} />
    },
    Bar: (props: Record<string, unknown>) => (
      <div data-testid={`bar-${String(props.dataKey)}`} data-name={String(props.name)} data-fill={String(props.fill)} />
    ),
    Line: (props: Record<string, unknown>) => (
      <div data-testid={`line-${String(props.dataKey)}`} data-name={String(props.name)} data-stroke={String(props.stroke)} />
    ),
  }
})

const fn = (props: Record<string, unknown> | null, key: string) => props?.[key] as (...a: unknown[]) => unknown

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  for (const k of Object.keys(captured) as Array<keyof typeof captured>) captured[k] = null
})
afterEach(() => restore())

describe('formatters', () => {
  it('reads months as MM/YYYY and values in vi formats', () => {
    expect(monthLabel('2026-03')).toBe('03/2026')
    expect(formatChartValue('value', 1234567.4)).toBe('1.234.567')
    expect(formatChartValue('qty', 1540.25)).toBe('1.540,25')
  })

  it('shortens large values, never below a million', () => {
    expect(shortMoney(999_999)).toBe('999.999')
    expect(shortMoney(456_740_000)).toBe('456,7 triệu')
    expect(shortMoney(1_234_000_000)).toBe('1,23 tỷ')
    expect(shortMoney(12_300_000_000)).toBe('12,3 tỷ')
    expect(shortMoney(-2_500_000_000)).toBe('-2,5 tỷ')
  })
})

describe('VtSeriesChart', () => {
  const DATA = [{ month: '2026-11', used: 1200, requested: 300 }, { month: '2026-12', used: 0, requested: 50 }]

  it('draws a bar per series per month in the categorical palette, months as MM/YYYY, values in vi format', () => {
    render(
      <VtSeriesChart
        data={DATA}
        series={[{ key: 'used', name: 'Sử dụng (net)' }, { key: 'requested', name: 'Đã đề xuất' }]}
        unit="value"
      />,
    )
    expect(screen.getByTestId('composed-chart')).toHaveAttribute('data-points', '2')
    expect(screen.getByTestId('bar-used')).toHaveAttribute('data-name', 'Sử dụng (net)')
    expect(screen.getByTestId('bar-used')).toHaveAttribute('data-fill', palette.categorical[0])
    expect(screen.getByTestId('bar-requested')).toHaveAttribute('data-fill', palette.categorical[1])
    expect(fn(captured.xAxis, 'tickFormatter')('2026-11')).toBe('11/2026')
    expect(fn(captured.yAxis, 'tickFormatter')(1800)).toBe('1.800')
    // Value ticks shortened, so a long axis keeps its width.
    expect(fn(captured.yAxis, 'tickFormatter')(12_300_000_000)).toBe('12,3 tỷ')
    expect(fn(captured.tooltip, 'formatter')(1234.6)).toBe('1.235')
    expect(fn(captured.tooltip, 'labelFormatter')('2026-12')).toBe('12/2026')
    expect(screen.getByTestId('legend')).toHaveAttribute('data-layout', '')
  })

  it('draws lines on request and quantities with two decimals', () => {
    render(<VtSeriesChart data={DATA} series={[{ key: 'used', name: 'Sử dụng' }]} unit="qty" kind="line" />)
    expect(screen.getByTestId('line-used')).toHaveAttribute('data-stroke', palette.categorical[0])
    expect(fn(captured.tooltip, 'formatter')(12.5)).toBe('12,5')
    expect(fn(captured.yAxis, 'tickFormatter')(2_000_000)).toBe('2.000.000')
  })

  it('puts the legend under the plot, one item per line, on a phone', () => {
    restore()
    restore = setViewport(390)
    render(<VtSeriesChart data={DATA} series={[{ key: 'used', name: 'Sử dụng' }]} unit="value" />)
    expect(screen.getByTestId('legend')).toHaveAttribute('data-layout', 'vertical')
  })
})

describe('VtTopChart', () => {
  it('draws horizontal bars largest first, codes on the axis, the full name in the tooltip', () => {
    render(
      <VtTopChart
        name="Sử dụng (net)"
        unit="value"
        data={[
          { key: 'a', label: 'VT002', title: 'VT002 · Sơn lót', value: 2000 },
          { key: 'b', label: 'VT001', title: 'VT001 · Chổi', value: 500 },
        ]}
      />,
    )
    expect(screen.getByTestId('composed-chart')).toHaveAttribute('data-layout', 'vertical')
    expect(screen.getByTestId('bar-value')).toHaveAttribute('data-name', 'Sử dụng (net)')
    expect(captured.yAxis?.dataKey).toBe('label')
    expect(fn(captured.xAxis, 'tickFormatter')(2000)).toBe('2.000')
    expect(fn(captured.xAxis, 'tickFormatter')(3_000_000_000)).toBe('3 tỷ')
    expect(fn(captured.tooltip, 'labelFormatter')('VT001')).toBe('VT001 · Chổi')
    expect(fn(captured.tooltip, 'formatter')(500)).toBe('500')
  })
})
