import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setViewport } from '../../../test/viewport'
import { categoricalColor } from '../../../theme'
import { VtPickSeriesChart } from './pickChart'

/** jsdom gives ResponsiveContainer no size: the chart parts stand in and print their props. */
const captured = vi.hoisted(() => ({ tooltip: null as null | Record<string, unknown>, xAxis: null as null | Record<string, unknown> }))
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    ComposedChart: (props: { children: React.ReactNode; data: unknown[] }) => (
      <div data-testid="composed-chart" data-points={props.data.length}>{props.children}</div>
    ),
    CartesianGrid: () => null,
    XAxis: (props: Record<string, unknown>) => {
      captured.xAxis = props
      return null
    },
    YAxis: () => null,
    Tooltip: (props: Record<string, unknown>) => {
      captured.tooltip = props
      return null
    },
    Legend: () => <div data-testid="legend" />,
    Bar: (props: Record<string, unknown>) => (
      <div data-testid={`bar-${String(props.dataKey)}`} data-fill={String(props.fill)} data-opacity={String(props.fillOpacity)} />
    ),
    Line: (props: Record<string, unknown>) => <div data-testid={`line-${String(props.dataKey)}`} data-stroke={String(props.stroke)} />,
  }
})

const DATA = [{ month: '2026-11', a: 1500000, b: 2 }, { month: '2026-12', a: 0, b: 3 }]
const SERIES = [{ key: 'a', name: 'Nhập kho' }, { key: 'b', name: 'Nhập khác' }]

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
})
afterEach(() => restore())

describe('VtPickSeriesChart (RV9-4)', () => {
  it('draws every series in palette order with a Checkbox legend "Dữ liệu hiển thị" under the plot, no Recharts legend', () => {
    render(<VtPickSeriesChart data={DATA} series={SERIES} unit="value" />)
    expect(screen.getByTestId('bar-a')).toHaveAttribute('data-fill', categoricalColor(0))
    expect(screen.getByTestId('bar-b')).toHaveAttribute('data-fill', categoricalColor(1))
    expect(screen.queryByTestId('legend')).toBeNull()
    const group = screen.getByRole('group', { name: 'Dữ liệu hiển thị' })
    expect(within(group).getByRole('checkbox', { name: 'Nhập kho' })).toBeChecked()
    expect(within(group).getByRole('checkbox', { name: 'Nhập khác' })).toBeChecked()
    const fmt = captured.tooltip?.formatter as (v: unknown) => string
    expect(fmt(1500000)).toBe('1.500.000')
    const label = captured.xAxis?.tickFormatter as (k: string) => string
    expect(label('2026-11')).toBe('11/2026')
  })

  it('a category reads its code on the axis and its own tooltip title', () => {
    render(
      <VtPickSeriesChart
        data={[{ code: 'P1', a: 1, b: 2 }]}
        series={SERIES}
        unit="value"
        categoryKey="code"
        categoryLabel={(k) => k}
        tooltipLabel={(k) => (k === 'P1' ? 'Dự án 1 (P1)' : k)}
      />,
    )
    const tick = captured.xAxis?.tickFormatter as (k: string) => string
    const title = captured.tooltip?.labelFormatter as (k: string) => string
    expect(tick('P1')).toBe('P1')
    expect(title('P1')).toBe('Dự án 1 (P1)')
  })

  it('unticked series are not drawn; with none ticked, "Chọn ít nhất một dữ liệu"', async () => {
    const user = userEvent.setup()
    render(<VtPickSeriesChart data={DATA} series={SERIES} unit="qty" kind="line" />)
    await user.click(screen.getByRole('checkbox', { name: 'Nhập kho' }))
    expect(screen.queryByTestId('line-a')).toBeNull()
    expect(screen.getByTestId('line-b')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: 'Nhập khác' }))
    expect(screen.queryByTestId('composed-chart')).toBeNull()
    expect(screen.getByText('Chọn ít nhất một dữ liệu')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: 'Nhập kho' }))
    expect(screen.getByTestId('line-a')).toBeInTheDocument()
  })

  it('hovering a legend item highlights its series', async () => {
    const user = userEvent.setup()
    render(<VtPickSeriesChart data={DATA} series={SERIES} unit="value" />)
    await user.hover(screen.getByRole('checkbox', { name: 'Nhập khác' }))
    expect(screen.getByTestId('bar-a')).toHaveAttribute('data-opacity', '0.3')
    expect(screen.getByTestId('bar-b')).toHaveAttribute('data-opacity', '1')
  })

  it('on a phone the legend stands one item per line', () => {
    restore()
    restore = setViewport(390)
    render(<VtPickSeriesChart data={DATA} series={SERIES} unit="value" />)
    expect(screen.getByRole('group', { name: 'Dữ liệu hiển thị' })).toHaveStyle({ flexDirection: 'column' })
  })
})
