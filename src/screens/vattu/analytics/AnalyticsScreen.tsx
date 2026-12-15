import { Alert, Select, Spin, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { InfoTip } from '../../../components/InfoTip'
import type { KeyFact } from '../../../components/KeyFacts'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { monthKeys, vtToday } from '../../../domain/vattu/dates'
import { GROUP_LABEL, MISSING, PROJECT_STATUS_LABEL } from '../../../domain/vattu/format'
import { PHASE_LABEL } from '../../../domain/vattu/phase'
import { MATERIAL_GROUPS, type MaterialGroup, type ProjectPhase } from '../../../domain/vattu/types'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { MaterialSelect } from '../components/MaterialSelect'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import type { ProjectStatusFilter } from '../overview/overviewData'
import { useVtMasters } from '../vtMasters'
import {
  analyticsScope, budgetVsProjects, defaultAnalyticsFilters, managerOptions, monthlyExportColumns, monthlyPoints,
  projectSeries, topOver, topUsedInRange, unpricedCount, type AnalyticsFilters, type MonthPoint,
} from './analyticsData'
import { formatChartValue, monthLabel } from './chartFormat'
import { useAnalyticsData } from './useAnalyticsData'

// Recharts loads only when a chart draws (plan: Recharts by dynamic import), the module once for both charts.
let charts: Promise<typeof import('./charts')> | null = null
const loadCharts = () => (charts ??= import('./charts'))
const VtSeriesChart = lazy(() => loadCharts().then((m) => ({ default: m.VtSeriesChart })))
const VtTopChart = lazy(() => loadCharts().then((m) => ({ default: m.VtTopChart })))
const VtPickSeriesChart = lazy(() => import('./pickChart').then((m) => ({ default: m.VtPickSeriesChart })))
const spinner = <Spin style={{ display: 'block', margin: `${space.xxl}px auto` }} />

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL = '__all__'
const PHASES: ProjectPhase[] = ['upcoming', 'ongoing', 'done']
const STATUS_OPTIONS: Array<{ value: ProjectStatusFilter; label: string }> = [
  { value: 'all', label: 'Tất cả trạng thái' },
  { value: 'active', label: PROJECT_STATUS_LABEL.true },
  { value: 'inactive', label: PROJECT_STATUS_LABEL.false },
]
const BUDGET_SERIES = [
  { key: 'budget', name: 'Budget' },
  { key: 'requested', name: 'Đề xuất' },
  { key: 'issued', name: 'Cấp phát' },
]
const CUMULATIVE = 'Số liệu luỹ kế, không theo khoảng thời gian'
const sameKey = (k: string) => k

/** A chart's card: its title (and guidance), the unit beside it, the chart once its figures are read. */
function ChartCard({ title, info, facts, state, children }: {
  title: string
  info?: string
  facts: KeyFact[]
  /** `empty` with nothing to draw; `error` when the figures could not be read (the page says why). */
  state: 'loading' | 'error' | 'empty' | 'ready'
  children: ReactNode
}) {
  return (
    <SectionCard title={info === undefined ? title : <span>{title}<InfoTip text={info} /></span>} facts={facts}>
      {state === 'loading'
        ? spinner
        : state === 'ready' ? <Suspense fallback={spinner}>{children}</Suspense> : <EmptyState title="Chưa có số liệu" />}
    </SectionCard>
  )
}

/**
 * Phân tích (VT-ANA-1): monthly trends and tops over the filters --
 * khoảng thời gian (the last 12 months by default), dự án, giám sát trưởng
 * (B40), trạng thái dự án, giai đoạn (C1), nhóm, mã vật tư. The months come
 * from one read of the monthly figures (R-MONTHLY): Trend sử dụng toàn
 * xưởng (net, C9), Sử dụng theo dự án (top 5 + Khác), Trend nhập kho
 * (put-away; Nhập khác from the movements, only without a project filter:
 * it has no project), Trend cấp phát (gross), Trend hoàn trả, Nhu cầu vật tư
 * theo thời gian (by request month). Budget vs Đề xuất vs Cấp phát and Top
 * vật tư vượt dự kiến are all-time (the budget is not time-bound); Tồn kho
 * theo thời gian is the month-end stock rebuilt from the movements. Values in
 * VND without unpriced materials (B38), one material's quantities when one is
 * chosen (R-UNITS). The monthly table exports as shown. Read-only.
 */
export function AnalyticsScreen() {
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const masters = useVtMasters()
  const today = vtToday()
  const [filters, setFilters] = useState<AnalyticsFilters>(() => defaultAnalyticsFilters(today))
  const data = useAnalyticsData(filters.from, filters.to)
  const m = masters.data
  const setFilter = (patch: Partial<AnalyticsFilters>) => setFilters((f) => ({ ...f, ...patch }))

  const scope = useMemo(() => (m === null ? null : analyticsScope(filters, m.projects, m.materials)), [m, filters])
  const months = useMemo(() => monthKeys(filters.from, filters.to), [filters.from, filters.to])
  const managers = useMemo(() => (m === null ? [] : managerOptions(m.projects)), [m])

  const monthly = useMemo(() => (scope === null || data.monthly === null || data.movements === null || data.stock === null ? null : {
    points: monthlyPoints({
      monthly: data.monthly, movements: data.movements, stock: data.stock ?? [], months, scope, from: filters.from, to: filters.to,
    }),
    byProject: projectSeries({ monthly: data.monthly, months, scope, projects: m?.projects ?? [] }),
    top: topUsedInRange({ monthly: data.monthly, scope }),
  }), [scope, data.monthly, data.movements, data.stock, months, filters.from, filters.to, m])
  const allTime = useMemo(() => (scope === null || data.figures === null || m === null ? null : {
    budget: budgetVsProjects({ figures: data.figures, scope, projects: m.projects }),
    over: topOver({ figures: data.figures, scope }),
  }), [scope, data.figures, m])
  const unpriced = useMemo(() => (scope === null || data.monthly === null || data.figures === null
    ? 0
    : unpricedCount({ monthly: data.monthly, figures: data.figures, scope })), [scope, data.monthly, data.figures])

  const projectTitle = useMemo(() => {
    const byCode = new Map((m?.projects ?? []).map((p) => [p.code, `${p.name} (${p.code})`]))
    return (code: string) => byCode.get(code) ?? code
  }, [m])
  const unit = scope?.mode ?? 'value'
  const unitFact: KeyFact[] = [{ value: unit === 'qty' ? (scope?.unit ?? '') : 'VND' }]
  const error = data.error ?? (m === null ? masters.error?.message ?? null : null)
  const points = monthly?.points ?? []
  const pagination = useTablePagination(points.length, JSON.stringify(filters))

  /** A monthly chart's state: what it draws is all 0 → "Chưa có số liệu". */
  const monthlyState = (keys: Array<keyof MonthPoint>): 'loading' | 'error' | 'empty' | 'ready' => {
    if (error !== null) return 'error'
    if (monthly === null) return 'loading'
    return points.every((p) => keys.every((k) => (p[k] ?? 0) === 0)) ? 'empty' : 'ready'
  }
  const listState = (list: readonly unknown[] | undefined): 'loading' | 'error' | 'empty' | 'ready' => {
    if (error !== null) return 'error'
    if (list === undefined) return 'loading'
    return list.length === 0 ? 'empty' : 'ready'
  }
  const inboundSeries = [
    { key: 'putAway', name: 'Nhập kho' },
    ...(scope?.projectFiltered ? [] : [{ key: 'otherIn', name: 'Nhập khác' }]),
  ]

  const columns: ColumnsType<MonthPoint> = [
    { title: 'Tháng', key: 'month', align: 'center', fixed: phone ? 'left' : undefined, render: (_v, p) => monthLabel(p.month) },
    ...monthlyExportColumns().slice(1).map((c) => ({
      title: c.header,
      key: c.header,
      align: 'center' as const,
      render: (_v: unknown, p: MonthPoint) => {
        const v = c.value(p)
        return typeof v === 'number' ? formatChartValue(unit, v) : MISSING
      },
    })),
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const defaults = defaultAnalyticsFilters(today)
  const filterCount = (filters.from === defaults.from && filters.to === defaults.to ? 0 : 1)
    + (filters.projectId === null ? 0 : 1) + (filters.manager === null ? 0 : 1) + (filters.status === 'all' ? 0 : 1)
    + (filters.phase === null ? 0 : 1) + (filters.group === null ? 0 : 1) + (filters.materialId === null ? 0 : 1)
  const project = m?.projects.find((p) => p.id === filters.projectId)
  const filterSummary = [
    `${monthLabel(filters.from.slice(0, 7))} - ${monthLabel(filters.to.slice(0, 7))}`,
    project === undefined ? 'Tất cả dự án' : `${project.name} (${project.code})`,
  ].join(' · ')

  const grid = {
    display: 'grid',
    gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(420px, 1fr))',
    gap: space.lg,
    alignItems: 'start',
  } as const

  return (
    <VtPage
      title="Phân tích"
      facts={unpriced > 0
        ? [{ value: COUNT.format(unpriced), label: 'mã chưa có đơn giá', tone: 'warning', info: 'Giá trị không tính các mã này' }]
        : undefined}
      filterCount={filterCount}
      filterSummary={filterSummary}
      filters={m === null ? undefined : (
        <>
          <div style={{ width: w(240) }}>
            <VtProjectSelect
              projects={m.projects}
              value={filters.projectId}
              onChange={(projectId) => setFilter({ projectId })}
              mode="filter"
              allowClear
            />
          </div>
          <Select<string>
            aria-label="Giám sát trưởng"
            {...searchSelectProps}
            {...fullOptions}
            value={filters.manager ?? ALL}
            onChange={(v) => setFilter({ manager: v === ALL ? null : v })}
            options={[{ value: ALL, label: 'Tất cả giám sát trưởng' }, ...managers.map((x) => ({ value: x, label: x }))]}
            style={{ width: w(200) }}
          />
          <Select<ProjectStatusFilter>
            aria-label="Trạng thái dự án"
            {...searchSelectProps}
            value={filters.status}
            onChange={(status) => setFilter({ status })}
            options={STATUS_OPTIONS}
            style={{ width: w(180) }}
          />
          <Select<string>
            aria-label="Giai đoạn"
            {...searchSelectProps}
            value={filters.phase ?? ALL}
            onChange={(v) => setFilter({ phase: v === ALL ? null : (v as ProjectPhase) })}
            options={[{ value: ALL, label: 'Tất cả giai đoạn' }, ...PHASES.map((p) => ({ value: p, label: PHASE_LABEL[p] }))]}
            style={{ width: w(170) }}
          />
          <PhoneRangePicker
            phone={phone}
            aria-label="Khoảng thời gian"
            allowClear={false}
            format="DD/MM/YYYY"
            placeholder={['Từ ngày', 'Đến ngày']}
            style={{ width: w(260) }}
            value={[dayjs(filters.from), dayjs(filters.to)]}
            onChange={(dates) => {
              if (!dates?.[0] || !dates[1]) return
              setFilter({ from: dates[0].format('YYYY-MM-DD'), to: dates[1].format('YYYY-MM-DD') })
            }}
          />
          <Select<string>
            aria-label="Nhóm"
            {...searchSelectProps}
            {...fullOptions}
            value={filters.group ?? ALL}
            onChange={(v) => setFilter({ group: v === ALL ? null : (v as MaterialGroup), materialId: null })}
            options={[{ value: ALL, label: 'Tất cả nhóm' }, ...MATERIAL_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))]}
            style={{ width: w(160) }}
          />
          <div style={{ width: w(260) }}>
            <MaterialSelect
              materials={filters.group === null ? m.materials : m.materials.filter((x) => x.grp === filters.group)}
              value={filters.materialId}
              onChange={(materialId) => setFilter({ materialId })}
              mode="filter"
              allowClear
            />
          </div>
        </>
      )}
      actions={(
        <ExportButton
          section="PhanTich"
          disabled={points.length === 0}
          build={async () => {
            const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
            return buildVtTableXlsx({
              sheetName: 'Phân tích',
              title: `Phân tích - Số liệu theo tháng (${unit === 'qty' ? (scope?.unit ?? '') : 'VND'})`,
              columns: monthlyExportColumns(),
              rows: points,
            })
          }}
        />
      )}
    >
      {error !== null && <Alert type="error" showIcon message="Không tải được số liệu" description={error} />}
      <div style={grid}>
        <ChartCard title="Trend sử dụng toàn xưởng" facts={unitFact} state={monthlyState(['used'])}>
          <VtSeriesChart testId="chart-used" data={points} series={[{ key: 'used', name: 'Sử dụng (net)' }]} unit={unit} />
        </ChartCard>
        <ChartCard title="Sử dụng theo dự án" facts={unitFact} state={listState(monthly?.byProject.series)}>
          <VtPickSeriesChart
            testId="chart-projects"
            kind="line"
            data={monthly?.byProject.data ?? []}
            series={monthly?.byProject.series ?? []}
            unit={unit}
          />
        </ChartCard>
        <ChartCard title="Trend nhập kho" facts={unitFact} state={monthlyState(['putAway', 'otherIn'])}>
          <VtPickSeriesChart testId="chart-inbound" data={points} series={inboundSeries} unit={unit} />
        </ChartCard>
        <ChartCard title="Trend cấp phát" facts={unitFact} state={monthlyState(['issued'])}>
          <VtSeriesChart testId="chart-issued" data={points} series={[{ key: 'issued', name: 'Cấp phát' }]} unit={unit} />
        </ChartCard>
        <ChartCard title="Trend hoàn trả" facts={unitFact} state={monthlyState(['returned'])}>
          <VtSeriesChart testId="chart-returned" data={points} series={[{ key: 'returned', name: 'Hoàn trả' }]} unit={unit} />
        </ChartCard>
        <ChartCard title="Nhu cầu vật tư theo thời gian" facts={unitFact} state={monthlyState(['requested'])}>
          <VtSeriesChart testId="chart-requested" data={points} series={[{ key: 'requested', name: 'Nhu cầu' }]} unit={unit} />
        </ChartCard>
        <ChartCard
          title="Budget vs Đề xuất vs Cấp phát"
          info={CUMULATIVE}
          facts={[
            ...unitFact,
            ...(allTime !== null && allTime.budget.total > allTime.budget.data.length
              ? [{ value: `${COUNT.format(allTime.budget.data.length)}/${COUNT.format(allTime.budget.total)}`, label: 'dự án' }]
              : []),
          ]}
          state={listState(allTime?.budget.data)}
        >
          <VtPickSeriesChart
            testId="chart-budget"
            data={allTime?.budget.data ?? []}
            series={BUDGET_SERIES}
            unit={unit}
            categoryKey="code"
            categoryLabel={sameKey}
            tooltipLabel={projectTitle}
          />
        </ChartCard>
        <ChartCard
          title="Tồn kho theo thời gian"
          info="Tồn kho toàn xưởng, không theo dự án; không gồm CCDC/MMTB theo mã quản lý"
          facts={unitFact}
          state={monthlyState(['stock'])}
        >
          <VtSeriesChart
            testId="chart-stock"
            kind="line"
            data={points}
            series={[{ key: 'stock', name: 'Tồn kho cuối tháng' }]}
            unit={unit}
          />
        </ChartCard>
        <ChartCard title="Top vật tư sử dụng nhiều" facts={unitFact} state={listState(monthly?.top)}>
          <VtTopChart testId="top-used" data={monthly?.top ?? []} name="Sử dụng (net)" unit={unit} />
        </ChartCard>
        <ChartCard title="Top vật tư vượt dự kiến" info={CUMULATIVE} facts={unitFact} state={listState(allTime?.over)}>
          <VtTopChart testId="top-over" data={allTime?.over ?? []} name="Vượt dự kiến" unit={unit} />
        </ChartCard>
      </div>
      <SectionCard title="Số liệu theo tháng" facts={unitFact} bodyPadding={0}>
        <Table<MonthPoint>
          rowKey="month"
          loading={monthly === null && error === null}
          dataSource={points}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: loadingEmpty(monthly === null && error === null, <EmptyState title="Chưa có số liệu" />) }}
        />
      </SectionCard>
    </VtPage>
  )
}
