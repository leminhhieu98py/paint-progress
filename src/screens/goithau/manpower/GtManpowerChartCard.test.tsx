import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_MANPOWER, RP_ROLES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { roleColorOf } from '../../../domain/goithau/colors'
import type { DayKey, GtManpowerRoleDay, GtPackage } from '../../../domain/goithau/types'
import { expectOneHeight } from '../../../test/controls'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import GtManpowerChartCardDefault, { GtManpowerChartCard, type GtManpowerChartFilter } from './GtManpowerChartCard'

/**
 * jsdom gives ResponsiveContainer no size, so the Recharts parts are stood in
 * for and print what carries the spec: the rows, one stacked bar per role in
 * its colour, the tooltip's content. The numbers are manpowerChartSeries'.
 */
const captured = vi.hoisted(() => ({
  data: [] as Array<Record<string, unknown>>,
  tooltip: null as null | Record<string, unknown>,
  brush: null as null | Record<string, unknown>,
}))

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => <>{children}</>,
    BarChart: ({ children, data }: { children: ReactNode; data: Array<Record<string, unknown>> }) => {
      captured.data = data
      return <div data-testid="bar-chart">{children}</div>
    },
    CartesianGrid: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Brush: (props: Record<string, unknown>) => {
      captured.brush = props
      return null
    },
    Tooltip: (props: Record<string, unknown>) => {
      captured.tooltip = props
      return null
    },
    Bar: (props: Record<string, unknown>) => (
      <div
        data-testid="bar"
        data-key={String(props.dataKey)}
        data-name={String(props.name)}
        data-stack={String(props.stackId)}
        data-fill={String(props.fill)}
        data-opacity={String(props.fillOpacity)}
      />
    ),
  }
})

const api = vi.hoisted(() => ({ listRoles: vi.fn(), listManpowerRoleDays: vi.fn() }))
vi.mock('../../../lib/goithauApi/roles', () => ({ listRoles: (p: string) => api.listRoles(p) }))
vi.mock('../../../lib/goithauApi/manpower', () => ({ listManpowerRoleDays: (p: string) => api.listManpowerRoleDays(p) }))

const PKG_ID = DAILY_RP.pkg.id

/** gt_manpower_role_days over the fixture's sheets: people per (date, shift, role, item). */
function roleDays(): GtManpowerRoleDay[] {
  const sum = new Map<string, GtManpowerRoleDay>()
  for (const r of RP_MANPOWER) {
    const key = `${r.workDate}|${r.shift}|${r.roleId}|${r.itemId ?? ''}`
    const found = sum.get(key)
    if (found) found.people += r.headcount
    else sum.set(key, { packageId: PKG_ID, workDate: r.workDate, shift: r.shift, roleId: r.roleId, itemId: r.itemId, people: r.headcount })
  }
  return [...sum.values()]
}

function ui(
  { filters = ['item', 'shift', 'kind'], roleOptions = true, refreshKey, pkg = DAILY_RP.pkg }: {
    filters?: GtManpowerChartFilter[]; roleOptions?: boolean; refreshKey?: number; pkg?: GtPackage
  } = {},
): ReactElement {
  const data = { ...DAILY_RP, pkg }
  return (
    <MemoryRouter>
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
        <GtManpowerChartCard filters={filters} roleOptions={roleOptions} refreshKey={refreshKey} />
      </GtPackageContext.Provider>
    </MemoryRouter>
  )
}
const renderCard = (opts?: Parameters<typeof ui>[0]) => renderApp(ui(opts))

const card = () => screen.getByRole('heading', { name: 'Nhân lực theo ngày' }).closest('section') as HTMLElement
const bars = () => screen.queryAllByTestId('bar').map((b) => b.getAttribute('data-name'))
const rowOf = (day: DayKey) => captured.data.find((r) => r.day === day) as Record<string, unknown>
/** A day's people per role name, as the bars stack them. */
function peopleOf(day: DayKey): Record<string, unknown> {
  const row = rowOf(day)
  return Object.fromEntries(screen.queryAllByTestId('bar').map((b) => [b.getAttribute('data-name'), row[b.getAttribute('data-key') as string]]))
}
/** `a` comes before `b` in the document. */
const precedes = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
const legend = () => within(card()).getByRole('list', { name: 'Chú giải' })
const legendItem = (name: string) => within(legend()).getByRole('button', { name })

/** The tooltip Recharts would draw over `day`. */
function tooltipText(day: DayKey): string {
  const content = captured.tooltip?.content as (p: { active: boolean; label: DayKey; payload: unknown[] }) => ReactElement | null
  const el = content({ active: true, label: day, payload: [{}] })
  if (el === null) return ''
  const { container, unmount } = render(el)
  const text = [...container.querySelectorAll('[data-line]')].map((l) => l.textContent).join(' | ')
  unmount()
  return text
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-12T03:00:00Z'))
  captured.data = []
  captured.tooltip = null
  captured.brush = null
  api.listRoles.mockReset().mockResolvedValue(RP_ROLES)
  api.listManpowerRoleDays.mockReset().mockResolvedValue(roleDays())
})
afterEach(() => {
  vi.useRealTimers()
  restore()
})

describe('GtManpowerChartCard (R8-MP-3, R8-MP-4)', () => {
  it('is the module\'s default export too, for lazy()', () => {
    expect(GtManpowerChartCardDefault).toBe(GtManpowerChartCard)
  })

  it('reads the package\'s roles and people per role and day, and stacks one bar per role in its colour, seq order', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter', 'Helper']))
    expect(api.listRoles).toHaveBeenCalledWith(PKG_ID)
    expect(api.listManpowerRoleDays).toHaveBeenCalledWith(PKG_ID)
    const fills = screen.getAllByTestId('bar').map((b) => b.getAttribute('data-fill'))
    expect(fills).toEqual(RP_ROLES.map((r) => roleColorOf(r)))
    expect(new Set(screen.getAllByTestId('bar').map((b) => b.getAttribute('data-stack'))).size).toBe(1)
    // The package start to its end, a bar per day; day + night shifts summed.
    expect(captured.data).toHaveLength(62)
    expect(captured.data[0].day).toBe('2026-12-01')
    expect(captured.data.at(-1)?.day).toBe('2027-01-31')
    expect(peopleOf('2026-12-09')).toEqual({ Foreman: 1, 'Line QC': 1, Supervisor: 1, Blaster: 0, Painter: 15, Helper: 5 })
    expect(peopleOf('2026-12-11')).toMatchObject({ Painter: 17, Helper: 5 })
    // No row yet up to today: 0; after today: nothing drawn.
    expect(peopleOf('2026-12-12')).toMatchObject({ Painter: 0 })
    expect(peopleOf('2026-12-13')).toMatchObject({ Painter: null, Foreman: null })
    expectNoSpecIds()
  })

  it('draws the tooltip: the date, each role\'s people, the total', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(tooltipText('2026-12-09')).toBe(
      '09/12/2026 | Foreman: 1 người | Line QC: 1 người | Supervisor: 1 người | Painter: 15 người | Helper: 5 người | Tổng: 23 người',
    )
    expect(tooltipText('2026-12-12')).toBe('12/12/2026 | Tổng: 0 người')
    expect(tooltipText('2026-12-13')).toBe('13/12/2026 | Tổng: -')
  })

  it('filters by hạng mục: one leaf keeps its direct roles and its own rows', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(await optionTitles('Hạng mục', card())).toEqual(['Cả gói', '1.1.1 Structure', '1.1.2 Truss Row', '1.2 Floor CD'])
    await chooseOption('Hạng mục', '1.1.2 Truss Row', card())
    await waitFor(() => expect(bars()).toEqual(['Blaster', 'Painter', 'Helper']))
    expect(peopleOf('2026-12-11')).toEqual({ Blaster: 0, Painter: 2, Helper: 0 })
    expect(peopleOf('2026-12-09')).toEqual({ Blaster: 0, Painter: 0, Helper: 0 })
  })

  it('falls back to «Cả gói» when the chosen leaf is no longer in the package', async () => {
    const view = renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    await chooseOption('Hạng mục', '1.1.2 Truss Row', card())
    await waitFor(() => expect(bars()).toEqual(['Blaster', 'Painter', 'Helper']))
    const items = DAILY_RP.items.filter((i) => i.id !== 'it-truss')
    const pkgData = { ...DAILY_RP, items }
    await act(async () => view.rerender(
      <AntApp>
        <MemoryRouter>
          <GtPackageContext.Provider value={{ data: pkgData, urls: {}, ...derivePackage(pkgData), reload: vi.fn() }}>
            <GtManpowerChartCard filters={['item', 'shift', 'kind']} roleOptions />
          </GtPackageContext.Provider>
        </MemoryRouter>
      </AntApp>,
    ))
    expect(api.listManpowerRoleDays).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(within(card()).getByRole('combobox', { name: 'Hạng mục' }).closest('.ant-select')).toHaveTextContent('Cả gói')
  })

  it('filters by ca', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(await optionTitles('Ca', card())).toEqual(['Tất cả ca', 'Ca ngày', 'Ca đêm'])
    await chooseOption('Ca', 'Ca đêm', card())
    await waitFor(() => expect(peopleOf('2026-12-09')).toMatchObject({ Painter: 5, Helper: 0, Foreman: 0 }))
    await chooseOption('Ca', 'Ca ngày', card())
    await waitFor(() => expect(peopleOf('2026-12-09')).toMatchObject({ Painter: 10, Helper: 5, Foreman: 1 }))
  })

  it('filters by loại nhân lực: kinds then roles, many at once, the select summarising what is picked', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    const kind = within(card()).getByRole('combobox', { name: 'Loại nhân lực' }).closest('.ant-select') as HTMLElement
    expect(kind).toHaveTextContent('Tất cả loại')
    expect(await optionTitles('Loại nhân lực', card())).toEqual([
      'Trực tiếp', 'Gián tiếp', 'Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter', 'Helper',
    ])
    await chooseOption('Loại nhân lực', 'Gián tiếp', card())
    await waitFor(() => expect(bars()).toEqual(['Foreman', 'Line QC', 'Supervisor']))
    expect(kind).toHaveTextContent('1 mục')
    await chooseOption('Loại nhân lực', 'Painter', card())
    await waitFor(() => expect(bars()).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Painter']))
    expect(kind).toHaveTextContent('2 mục')
    expect(kind).not.toHaveTextContent('+')
  })

  it('offers only the kinds and no ca when Tổng quan asks for it', async () => {
    renderCard({ filters: ['item', 'kind'], roleOptions: false })
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(within(card()).queryByRole('combobox', { name: 'Ca' })).toBeNull()
    expect(within(card()).getByRole('combobox', { name: 'Hạng mục' })).toBeInTheDocument()
    expect(await optionTitles('Loại nhân lực', card())).toEqual(['Trực tiếp', 'Gián tiếp'])
  })

  it('toggles a role from the legend: hidden, it is drawn nowhere, left out of the total and dimmed in the legend', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    const names = within(legend()).getAllByRole('button').map((b) => b.textContent)
    expect(names).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter', 'Helper'])
    expect(legendItem('Painter')).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(legendItem('Painter'))
    expect(legendItem('Painter')).toHaveAttribute('aria-pressed', 'false')
    expect(legendItem('Painter').style.opacity).toBe('0.4')
    expect(legendItem('Helper').style.opacity).toBe('1')
    expect(bars()).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Helper'])
    expect(tooltipText('2026-12-09')).toBe(
      '09/12/2026 | Foreman: 1 người | Line QC: 1 người | Supervisor: 1 người | Helper: 5 người | Tổng: 8 người',
    )
    await userEvent.click(legendItem('Painter'))
    expect(legendItem('Painter')).toHaveAttribute('aria-pressed', 'true')
    expect(bars()).toContain('Painter')
  })

  it('highlights a hovered role, and dims nothing once the hovered role is hidden', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    const opacities = () => Object.fromEntries(screen.getAllByTestId('bar').map((b) => [b.getAttribute('data-name'), b.getAttribute('data-opacity')]))
    await userEvent.hover(legendItem('Painter'))
    expect(opacities()).toMatchObject({ Painter: '1', Helper: '0.3', Foreman: '0.3' })
    await userEvent.click(legendItem('Painter'))
    expect(new Set(Object.values(opacities()))).toEqual(new Set(['1']))
  })

  it('says «Chọn ít nhất một dữ liệu» above a usable legend when every role is switched off', async () => {
    renderCard({ filters: ['item', 'kind'], roleOptions: false })
    await waitFor(() => expect(bars()).toHaveLength(6))
    await chooseOption('Loại nhân lực', 'Gián tiếp', card())
    await waitFor(() => expect(bars()).toEqual(['Foreman', 'Line QC', 'Supervisor']))
    for (const name of ['Foreman', 'Line QC', 'Supervisor']) await userEvent.click(legendItem(name))
    const empty = within(card()).getByText('Chọn ít nhất một dữ liệu')
    expect(screen.queryByTestId('bar-chart')).toBeNull()
    expect(precedes(empty, legend())).toBe(true)
    await userEvent.click(legendItem('Line QC'))
    await waitFor(() => expect(bars()).toEqual(['Line QC']))
    expect(within(card()).queryByText('Chọn ít nhất một dữ liệu')).toBeNull()
  })

  it('combines hạng mục, a specific role and ca', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    await chooseOption('Hạng mục', '1.1.1 Structure', card())
    await chooseOption('Loại nhân lực', 'Painter', card())
    await chooseOption('Ca', 'Ca đêm', card())
    await waitFor(() => expect(bars()).toEqual(['Painter']))
    expect(peopleOf('2026-12-09')).toEqual({ Painter: 5 })
    expect(peopleOf('2026-12-11')).toEqual({ Painter: 5 })
    expect(peopleOf('2026-12-10')).toEqual({ Painter: 0 })
    expect(tooltipText('2026-12-11')).toBe('11/12/2026 | Painter: 5 người | Tổng: 5 người')
  })

  it('keeps an inactive role that has figures, drops one that has none', async () => {
    api.listRoles.mockResolvedValue([
      ...RP_ROLES.map((r) => (r.id === 'ro-bl' ? { ...r, active: false } : r)),
      { ...RP_ROLES[5], id: 'ro-old', name: 'Thợ cũ', seq: 7, active: false, color: '#123456' },
    ])
    renderCard()
    await waitFor(() => expect(bars()).toEqual(['Foreman', 'Line QC', 'Supervisor', 'Blaster', 'Painter', 'Helper']))
    expect(peopleOf('2026-12-08')).toMatchObject({ Blaster: 10 })
    const options = await optionTitles('Loại nhân lực', card())
    expect(options).toContain('Blaster')
    expect(options).not.toContain('Thợ cũ')
  })

  it('names each legend swatch by its role colour', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    const dot = legendItem('Blaster').querySelector('[data-swatch]') as HTMLElement
    expect(dot.getAttribute('data-swatch')).toBe(roleColorOf(RP_ROLES[3]))
  })

  it('says «Chưa có số nhân lực» when nothing was entered, or nothing matches the filters', async () => {
    api.listManpowerRoleDays.mockResolvedValue([])
    const { unmount } = renderCard()
    expect(await within(card()).findByText('Chưa có số nhân lực')).toBeInTheDocument()
    expect(screen.queryByTestId('bar-chart')).toBeNull()
    unmount()

    api.listManpowerRoleDays.mockResolvedValue(roleDays())
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    await chooseOption('Hạng mục', '1.2 Floor CD', card())
    expect(await within(card()).findByText('Chưa có số nhân lực')).toBeInTheDocument()
    expect(screen.queryByTestId('bar-chart')).toBeNull()
  })

  it('says why it could not read', async () => {
    api.listManpowerRoleDays.mockRejectedValue(new Error('Mất kết nối'))
    renderCard()
    expect(await within(card()).findByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(within(card()).getByText('Mất kết nối')).toBeInTheDocument()
  })

  it('reads again when the caller says the figures changed', async () => {
    const view = renderCard({ refreshKey: 0 })
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(api.listManpowerRoleDays).toHaveBeenCalledTimes(1)
    // renderApp's AntApp wrapper is part of the tree: a rerender without it would mount the card afresh.
    await act(async () => view.rerender(<AntApp>{ui({ refreshKey: 0 })}</AntApp>))
    expect(api.listManpowerRoleDays).toHaveBeenCalledTimes(1)
    await act(async () => view.rerender(<AntApp>{ui({ refreshKey: 1 })}</AntApp>))
    await waitFor(() => expect(api.listManpowerRoleDays).toHaveBeenCalledTimes(2))
    expect(api.listRoles).toHaveBeenCalledTimes(2)
  })

  it('opens a long package on its last 90 days up to today, the rest a drag away', async () => {
    renderCard({ pkg: { ...DAILY_RP.pkg, startDate: '2026-06-01' } })
    await waitFor(() => expect(bars()).toHaveLength(6))
    const today = captured.data.findIndex((r) => r.day === '2026-12-12')
    expect(captured.brush).toMatchObject({ startIndex: today - 89, endIndex: today })
  })

  it('keeps a dragged brush window across filter and legend changes, and resets it when the days change', async () => {
    const long = { ...DAILY_RP.pkg, startDate: '2026-06-01' }
    const view = renderCard({ pkg: long })
    await waitFor(() => expect(bars()).toHaveLength(6))
    const onChange = captured.brush?.onChange as (r: { startIndex: number; endIndex: number }) => void
    act(() => onChange({ startIndex: 10, endIndex: 50 }))
    expect(captured.brush).toMatchObject({ startIndex: 10, endIndex: 50 })
    await chooseOption('Ca', 'Ca đêm', card())
    await waitFor(() => expect(peopleOf('2026-12-09')).toMatchObject({ Painter: 5 }))
    expect(captured.brush).toMatchObject({ startIndex: 10, endIndex: 50 })
    await userEvent.click(legendItem('Painter'))
    expect(captured.brush).toMatchObject({ startIndex: 10, endIndex: 50 })
    await act(async () => view.rerender(<AntApp>{ui({ pkg: { ...long, startDate: '2026-05-01' } })}</AntApp>))
    const today = captured.data.findIndex((r) => r.day === '2026-12-12')
    await waitFor(() => expect(captured.brush).toMatchObject({ startIndex: today - 89, endIndex: today }))
  })

  it('draws no brush on a package of 90 days or fewer', async () => {
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(captured.brush).toBeNull()
  })

  it.each([1512, 1024, 768])('at %i px the filters sit in the card header, one control height', async (width) => {
    restore()
    restore = setViewport(width)
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    const bar = within(card()).getByRole('search', { name: 'Bộ lọc biểu đồ' })
    expect(within(bar).getByRole('combobox', { name: 'Hạng mục' })).toBeInTheDocument()
    expect(within(bar).getByRole('combobox', { name: 'Ca' })).toBeInTheDocument()
    expect(within(bar).getByRole('combobox', { name: 'Loại nhân lực' })).toBeInTheDocument()
    expect(legend().style.flexDirection).toBe('row')
    expectOneHeight(bar)
  })

  it('at 390 px the filters open in a sheet that says what is applied, the legend one role per line', async () => {
    restore()
    restore = setViewport(390)
    renderCard()
    await waitFor(() => expect(bars()).toHaveLength(6))
    expect(within(card()).queryByRole('combobox', { name: 'Hạng mục' })).toBeNull()
    const sheet = within(card()).getByRole('search', { name: 'Bộ lọc biểu đồ' })
    expect(sheet).toHaveTextContent('Cả gói · Tất cả ca · Tất cả loại')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Bộ lọc biểu đồ' }))
    const drawer = await screen.findByRole('dialog')
    await chooseOption('Ca', 'Ca đêm', drawer)
    await waitFor(() => expect(peopleOf('2026-12-09')).toMatchObject({ Painter: 5 }))
    expect(sheet).toHaveTextContent('Cả gói · Ca đêm · Tất cả loại')
    expect(legend().style.flexDirection).toBe('column')
  })
})
