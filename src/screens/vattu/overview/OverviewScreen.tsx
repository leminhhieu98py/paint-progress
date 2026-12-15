import { Alert, Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { InfoTip } from '../../../components/InfoTip'
import { SectionCard } from '../../../components/SectionCard'
import { StatCard } from '../../../components/StatCard'
import { searchSelectProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useTypeScale } from '../../../components/typeScale'
import { computeVtAlerts, projectsWithoutEndDate } from '../../../domain/vattu/alerts'
import { stockByMaterial } from '../../../domain/vattu/calc'
import { vtToday } from '../../../domain/vattu/dates'
import { formatMoney, formatPct, MISSING, PROJECT_STATUS_LABEL } from '../../../domain/vattu/format'
import { PHASE_LABEL } from '../../../domain/vattu/phase'
import type { ProjectPhase } from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { shortMoney } from '../analytics/chartFormat'
import { ExportButton } from '../components/ExportButton'
import { VtPage } from '../components/VtPage'
import { useVtMasters } from '../vtMasters'
import { AlertPanel } from './AlertPanel'
import {
  buildAlertInput, DEFAULT_OVERVIEW_FILTERS, groupAlerts, lineRequestNumbers, overviewStats, projectPasses, projectValueRows,
  projectValueTotals, traceUrl, type OverviewFilters, type ProjectStatusFilter, type ProjectValueRow,
} from './overviewData'
import { useOverviewData } from './useOverviewData'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL = '__all__'
const PHASES: ProjectPhase[] = ['upcoming', 'ongoing', 'done']
const STATUS_OPTIONS: Array<{ value: ProjectStatusFilter; label: string }> = [
  { value: 'active', label: PROJECT_STATUS_LABEL.true },
  { value: 'inactive', label: PROJECT_STATUS_LABEL.false },
  { value: 'all', label: 'Tất cả trạng thái' },
]

/** A value in VND; "-" for a budget figure when the budget value is 0 (B38). */
const money = (n: number | null) => (n === null ? MISSING : formatMoney(n))
const budgetMoney = (budget: number, n: number | null) => (budget === 0 ? MISSING : money(n))

const EXPORT_COLUMNS: VtExportColumn<ProjectValueRow>[] = [
  { header: 'Mã dự án', value: (r) => r.project.code },
  { header: 'Tên dự án', value: (r) => r.project.name, width: 32 },
  { header: 'Tổng budget', value: (r) => (r.budget === 0 ? null : r.budget), width: 16 },
  { header: 'Đã đề xuất', value: (r) => r.requested, width: 16 },
  { header: 'Đã giao', value: (r) => r.delivered, width: 16 },
  { header: 'Đã cấp phát', value: (r) => r.issued, width: 16 },
  { header: 'Còn lại', value: (r) => (r.budget === 0 ? null : r.left), width: 16 },
  { header: '% sử dụng', value: (r) => r.pctUsed, numFmt: '0.0%' },
]

/**
 * Tổng quan (VT-DSH-1): the stat cards -- Tổng số mã vật tư, Tổng tồn kho
 * (codes in stock, C8), Giá trị tồn kho (priced codes; the unpriced ones
 * counted in a pill, B38), Vật tư dưới ngưỡng, Vật tư đang chờ mua and Vật
 * tư giao trễ (distinct materials, their lines beneath, B39) -- then the
 * value of each project and the Cảnh báo panel grouped by severity and by
 * project (B42). The project filters (trạng thái, active by default; giai
 * đoạn, C1) choose the projects of the table, of the waiting and late
 * counts and of the project alerts; the catalogue, stock and workshop
 * alerts are the whole workshop's. Read-only for every role.
 */
export function OverviewScreen() {
  const phone = useFieldPhone()
  const type = useTypeScale()
  const masters = useVtMasters()
  const data = useOverviewData()
  const today = vtToday()
  const [filters, setFilters] = useState<OverviewFilters>(DEFAULT_OVERVIEW_FILTERS)
  const m = masters.data
  const r = data.rows

  const view = useMemo(() => {
    if (m === null || r === null) return null
    const input = buildAlertInput({
      today, settings: m.settings, projects: m.projects, materials: m.materials, figures: r.figures,
      requests: r.requests, lines: r.lines, progress: r.progress, stock: r.stock, batches: r.batches, assets: r.assets,
    })
    const alerts = computeVtAlerts(input)
    const projects = new Map(m.projects.map((p) => [p.id, p]))
    const keepProject = (id: string) => {
      const p = projects.get(id)
      return p !== undefined && projectPasses(p, filters)
    }
    return {
      stats: overviewStats({
        materials: m.materials, stock: stockByMaterial(r.stock, r.assets), requests: r.requests, lines: r.lines,
        progress: r.progress, alerts, keepProject,
      }),
      rows: projectValueRows({ projects: m.projects, materials: m.materials, figures: r.figures, keepProject }),
      groups: groupAlerts({ alerts, projects: m.projects, materials: m.materials, keepProject }),
      withoutEndDate: projectsWithoutEndDate(input).filter(keepProject).flatMap((id) => projects.get(id) ?? []),
      projects,
      materials: new Map(m.materials.map((x) => [x.id, x])),
      batches: new Map(r.batches.map((b) => [b.id, b])),
      lineRequests: lineRequestNumbers(r.lines, r.requests),
      warehouses: new Map(m.warehouses.map((w) => [w.id, w])),
    }
  }, [m, r, filters, today])

  const rows = useMemo(() => view?.rows ?? [], [view])
  const totals = useMemo(() => projectValueTotals(rows), [rows])
  const pagination = useTablePagination(rows.length, JSON.stringify(filters))
  const setFilter = (patch: Partial<OverviewFilters>) => setFilters((f) => ({ ...f, ...patch }))

  const columns: ColumnsType<ProjectValueRow> = [
    {
      title: 'Dự án',
      key: 'project',
      fixed: phone ? 'left' : undefined,
      render: (_v, x) => <Link to={traceUrl({ project: x.project.code })}>{`${x.project.name} (${x.project.code})`}</Link>,
    },
    { title: 'Tổng budget', key: 'budget', align: 'center', render: (_v, x) => budgetMoney(x.budget, x.budget) },
    { title: 'Đã đề xuất', key: 'requested', align: 'center', render: (_v, x) => money(x.requested) },
    { title: 'Đã giao', key: 'delivered', align: 'center', render: (_v, x) => money(x.delivered) },
    { title: 'Đã cấp phát', key: 'issued', align: 'center', render: (_v, x) => money(x.issued) },
    { title: 'Còn lại', key: 'left', align: 'center', render: (_v, x) => budgetMoney(x.budget, x.left) },
    { title: '% sử dụng', key: 'pctUsed', align: 'center', render: (_v, x) => formatPct(x.pctUsed) },
  ]

  const s = view?.stats
  const cards = s === undefined ? [] : [
    { key: 'codes', label: 'Tổng số mã vật tư', value: COUNT.format(s.activeCodes), sub: 'mã' },
    { key: 'stocked', label: 'Tổng tồn kho', value: COUNT.format(s.stockedCodes), sub: 'mã có tồn' },
    {
      key: 'value',
      label: 'Giá trị tồn kho',
      value: s.stockValue.priced === 0 ? MISSING : shortMoney(s.stockValue.value),
      sub: s.stockValue.priced === 0 ? 'VND' : `${formatMoney(s.stockValue.value)} VND`,
    },
    { key: 'below', label: 'Vật tư dưới ngưỡng', value: COUNT.format(s.belowThreshold), sub: 'mã' },
    {
      key: 'pending',
      label: (
        <span>
          Vật tư đang chờ mua
          <InfoTip text="Số mã có dòng đề xuất đang mở chưa giao đủ" />
        </span>
      ),
      value: COUNT.format(s.pending.materials),
      sub: `${COUNT.format(s.pending.lines)} dòng`,
    },
    {
      key: 'late',
      label: (
        <span>
          Vật tư giao trễ
          <InfoTip text="Số mã có dòng đề xuất quá hạn giao hàng" />
        </span>
      ),
      value: COUNT.format(s.late.materials),
      sub: `${COUNT.format(s.late.lines)} dòng`,
    },
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const filterCount = (filters.status === DEFAULT_OVERVIEW_FILTERS.status ? 0 : 1) + (filters.phase === null ? 0 : 1)
  const filterSummary = [
    STATUS_OPTIONS.find((o) => o.value === filters.status)?.label,
    filters.phase === null ? 'Tất cả giai đoạn' : PHASE_LABEL[filters.phase],
  ].join(' · ')
  const loadError = data.error ?? (m === null ? masters.error?.message ?? null : null)
  const unpriced = s?.stockValue.unpriced ?? 0

  return (
    <VtPage
      title="Tổng quan"
      facts={unpriced > 0
        ? [{ value: COUNT.format(unpriced), label: 'mã chưa có đơn giá', tone: 'warning', info: 'Giá trị tồn kho không tính các mã này' }]
        : undefined}
      filterCount={filterCount}
      filterSummary={filterSummary}
      filters={(
        <>
          <Select<ProjectStatusFilter>
            aria-label="Trạng thái dự án"
            {...searchSelectProps}
            value={filters.status}
            onChange={(status) => setFilter({ status })}
            options={STATUS_OPTIONS}
            style={{ width: w(190) }}
          />
          <Select<string>
            aria-label="Giai đoạn"
            {...searchSelectProps}
            value={filters.phase ?? ALL}
            onChange={(v) => setFilter({ phase: v === ALL ? null : (v as ProjectPhase) })}
            options={[{ value: ALL, label: 'Tất cả giai đoạn' }, ...PHASES.map((p) => ({ value: p, label: PHASE_LABEL[p] }))]}
            style={{ width: w(180) }}
          />
        </>
      )}
      actions={(
        <ExportButton
          section="TongQuan"
          disabled={rows.length === 0}
          build={async () => {
            const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
            return buildVtTableXlsx({ sheetName: 'Tổng quan', title: 'Tổng quan - Theo dự án (VND)', columns: EXPORT_COLUMNS, rows })
          }}
        />
      )}
    >
      {loadError !== null && <Alert type="error" showIcon message="Không tải được tổng quan" description={loadError} />}
      {cards.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: phone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(196px, 1fr))',
            gap: phone ? space.sm : 14,
          }}
        >
          {cards.map((c) => <StatCard key={c.key} label={c.label} value={c.value} sub={c.sub} compact={phone} />)}
        </div>
      )}
      <SectionCard title="Theo dự án" facts={[{ value: 'VND' }]} bodyPadding={0}>
        <Table<ProjectValueRow>
          rowKey={(x) => x.project.id}
          loading={view === null && loadError === null}
          dataSource={rows}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: loadingEmpty(view === null && loadError === null, <EmptyState title="Không có dự án nào" />) }}
          summary={() => (rows.length === 0 ? null : (
            <Table.Summary.Row style={type.bodyStrong}>
              <Table.Summary.Cell index={0}>Tổng</Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="center">{budgetMoney(totals.budget, totals.budget)}</Table.Summary.Cell>
              <Table.Summary.Cell index={2} align="center">{money(totals.requested)}</Table.Summary.Cell>
              <Table.Summary.Cell index={3} align="center">{money(totals.delivered)}</Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="center">{money(totals.issued)}</Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="center">{budgetMoney(totals.budget, totals.left)}</Table.Summary.Cell>
              <Table.Summary.Cell index={6} align="center">{formatPct(totals.pctUsed)}</Table.Summary.Cell>
            </Table.Summary.Row>
          ))}
        />
      </SectionCard>
      {view !== null && (
        <SectionCard
          title="Cảnh báo"
          facts={[{ value: COUNT.format(view.groups.reduce((n, g) => n + g.count, 0)), label: 'cảnh báo' }]}
        >
          <AlertPanel
            groups={view.groups}
            withoutEndDate={view.withoutEndDate}
            materials={view.materials}
            batches={view.batches}
            projects={view.projects}
            warehouses={view.warehouses}
            lineRequests={view.lineRequests}
          />
        </SectionCard>
      )}
    </VtPage>
  )
}
