import { SearchOutlined } from '@ant-design/icons'
import { Alert, App, Checkbox, Input, Select, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { vtToday } from '../../../domain/vattu/dates'
import { formatDay, formatPct, formatQty, GROUP_LABEL, MISSING } from '../../../domain/vattu/format'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import { PHASE_LABEL } from '../../../domain/vattu/phase'
import { MATERIAL_GROUPS, type MaterialGroup, type ProjectPhase } from '../../../domain/vattu/types'
import { updateBudgetLine } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { AlertTag } from '../components/AlertTag'
import { ExportButton } from '../components/ExportButton'
import { VtImportFlow } from '../components/VtImportFlow'
import { VtLongText } from '../components/VtLongText'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import { VtTraceLink } from '../components/VtTraceLink'
import { VtQtyInput } from '../components/VtQtyInput'
import { budgetSpec } from '../imports/budgetImport'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { BudgetDashboard } from './BudgetDashboard'
import { BudgetHistoryDialog } from './BudgetHistoryDialog'
import {
  budgetAlerts, budgetExportColumns, budgetTotals, buildBudgetRows, DEFAULT_BUDGET_FILTERS, VIEW_LABEL,
  type BudgetFilters, type BudgetRow, type BudgetView,
} from './budgetRows'
import { useBudgetData } from './useBudgetData'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL = '__all__'
const PHASES: ProjectPhase[] = ['upcoming', 'ongoing', 'done']
const VIEWS: BudgetView[] = ['workshop', 'project']

/** A line being edited in its row (BUD-4). */
interface Draft {
  key: string
  qty: number | null
  note: string
}

/**
 * Budget (VT-BUD): every material's budget against what was requested,
 * delivered and issued (§4), "Toàn xưởng" summed over the projects or "Theo
 * dự án"; the time filter bounds requests, deliveries and issues by their
 * days (the budget is not time-bound); filters dự án, giai đoạn (C1), nhóm,
 * mã/tên, chỉ dòng có cảnh báo. The dashboard strip above sums the rows
 * shown (BUD-2). The admin imports budgets (Plan / Update Plan) and edits a
 * project's line in its row; everybody reads a line's history and exports
 * the rows shown.
 */
export function BudgetScreen() {
  const { message } = App.useApp()
  const { can } = useVtCan()
  const admin = can('budget')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const masters = useVtMasters()
  const today = vtToday()
  const [filters, setFilters] = useState<BudgetFilters>(DEFAULT_BUDGET_FILTERS)
  const [searchText, setSearchText] = useState('')
  const search = useDebouncedValue(searchText)
  const data = useBudgetData(filters.from, filters.to)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [historyOf, setHistoryOf] = useState<BudgetRow | null>(null)
  // Set synchronously: a fast double click saves once.
  const busy = useRef(false)

  const m = masters.data
  const applied = useMemo(() => ({ ...filters, search }), [filters, search])
  const alerts = useMemo(() => (m === null || data.all === null ? [] : budgetAlerts({
    today, settings: m.settings, projects: m.projects, materials: m.materials, figures: data.all, stock: data.stock,
  })), [m, data.all, data.stock, today])
  const rows = useMemo(() => (m === null || data.range === null ? [] : buildBudgetRows({
    filters: applied,
    figures: data.range,
    lines: data.lines ?? [],
    materials: m.materials,
    projects: m.projects,
    stock: data.stock,
    alerts,
  })), [m, data.range, data.lines, data.stock, alerts, applied])
  const pagination = useTablePagination(rows.length, JSON.stringify(applied))
  const unpriced = useMemo(() => budgetTotals(rows).unpriced, [rows])

  const setFilter = (patch: Partial<BudgetFilters>) => {
    setDraft(null)
    setFilters((f) => ({ ...f, ...patch }))
  }

  const reload = data.reload

  const importCtx = useMemo<VtImportContext | null>(() => (m === null || data.lines === null ? null : {
    today,
    settings: m.settings,
    materials: m.materials,
    projects: m.projects,
    warehouses: m.warehouses,
    locations: m.locations,
    people: m.people,
    isAdmin: true,
    budgetLines: data.lines,
  }), [m, data.lines, today])

  const save = async (row: BudgetRow) => {
    if (draft === null || draft.qty === null || row.project === null || busy.current) return
    busy.current = true
    setSaving(true)
    try {
      await updateBudgetLine({
        projectId: row.project.id,
        materialId: row.material.id,
        qty: draft.qty,
        note: draft.note.trim() === '' ? null : draft.note.trim(),
      })
      message.success(`Đã lưu dự trù ${row.material.code} của dự án ${row.project.code}`)
      setDraft(null)
      reload()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const editingRow = (r: BudgetRow) => draft !== null && draft.key === r.key
  const qty = (n: number | null) => formatQty(n)
  const projectView = filters.view === 'project'

  const columns: ColumnsType<BudgetRow> = [
    ...(projectView ? [{
      title: 'Mã dự án',
      key: 'project',
      fixed: phone ? ('left' as const) : undefined,
      render: (_v: unknown, r: BudgetRow) => (r.project === null ? MISSING : (
        <span title={r.project.name}><VtTraceLink to={{ project: r.project.code }}>{r.project.code}</VtTraceLink></span>
      )),
    }] : []),
    {
      title: 'Mã vật tư',
      key: 'code',
      fixed: phone && !projectView ? 'left' : undefined,
      render: (_v, r) => <VtTraceLink to={{ code: r.material.code }}>{r.material.code}</VtTraceLink>,
    },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.material.name} /> },
    { title: 'ĐVT', key: 'unit', render: (_v, r) => r.material.unit },
    {
      title: 'Dự trù',
      key: 'budget',
      align: 'center',
      render: (_v, r) => (editingRow(r) && draft !== null
        ? (
          <div style={{ width: 120, display: 'inline-block' }}>
            <VtQtyInput ariaLabel="Số lượng dự trù" value={draft.qty} onChange={(v) => setDraft({ ...draft, qty: v })} />
          </div>
        )
        : qty(r.calc.budget)),
    },
    { title: 'Đã đề xuất', key: 'requested', align: 'center', render: (_v, r) => qty(r.calc.requested) },
    { title: '% đề xuất', key: 'pctRequested', align: 'center', render: (_v, r) => formatPct(r.calc.pctRequested) },
    { title: 'Đã giao', key: 'delivered', align: 'center', render: (_v, r) => qty(r.calc.delivered) },
    { title: 'Chưa giao', key: 'undelivered', align: 'center', render: (_v, r) => qty(r.calc.undelivered) },
    { title: 'Đã cấp phát', key: 'issued', align: 'center', render: (_v, r) => qty(r.calc.issued) },
    { title: '% sử dụng', key: 'pctUsed', align: 'center', render: (_v, r) => formatPct(r.calc.pctUsed) },
    { title: 'Budget còn lại', key: 'budgetLeft', align: 'center', render: (_v, r) => qty(r.calc.budgetLeft) },
    { title: 'Tồn kho (dự án)', key: 'projectStock', align: 'center', render: (_v, r) => qty(r.calc.projectStock) },
    { title: 'Nhu cầu mua thêm', key: 'needToBuy', align: 'center', render: (_v, r) => qty(r.calc.needToBuy) },
    ...(projectView
      ? [{
        title: 'Ghi chú',
        key: 'note',
        render: (_v: unknown, r: BudgetRow) => (editingRow(r) && draft !== null
          ? (
            <Input
              aria-label="Ghi chú"
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              style={{ width: 200 }}
            />
          )
          : r.line?.note ?? MISSING),
      }]
      : [{ title: 'Tồn kho xưởng', key: 'stock', align: 'center' as const, render: (_v: unknown, r: BudgetRow) => qty(r.workshopStock) }]),
    {
      title: 'Cảnh báo',
      key: 'alerts',
      align: 'center',
      render: (_v, r) => {
        const kinds = [...new Set(r.alerts.map((a) => a.kind))]
        return kinds.length === 0
          ? MISSING
          : <Space size={space.xs} wrap>{kinds.map((k) => <AlertTag key={k} kind={k} />)}</Space>
      },
    },
    ...(projectView ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      render: (_v: unknown, r: BudgetRow) => (editingRow(r)
        ? (
          <Space size={space.xs}>
            <IconAction
              verb="save"
              label="Lưu dự trù"
              type="primary"
              loading={saving}
              disabled={draft?.qty === null}
              onClick={() => void save(r)}
            />
            <IconAction verb="close" label="Huỷ sửa" disabled={saving} onClick={() => setDraft(null)} />
          </Space>
        )
        : (
          <Space size={space.xs}>
            <IconAction verb="open" label="Lịch sử dự trù" onClick={() => setHistoryOf(r)} />
            {admin && (
              <IconAction
                verb="edit"
                label="Sửa dự trù"
                disabled={draft !== null}
                onClick={() => setDraft({ key: r.key, qty: r.line?.qty ?? null, note: r.line?.note ?? '' })}
              />
            )}
          </Space>
        )),
    }] : []),
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const projectName = m?.projects.find((p) => p.id === filters.projectId)
  const filterCount = (filters.projectId === null ? 0 : 1) + (filters.phase === null ? 0 : 1)
    + (filters.group === null ? 0 : 1) + (search.trim() === '' ? 0 : 1)
    + (filters.from === null && filters.to === null ? 0 : 1) + (filters.alertsOnly ? 1 : 0)
    + (filters.view === DEFAULT_BUDGET_FILTERS.view ? 0 : 1)
  const filterSummary = [
    VIEW_LABEL[filters.view],
    projectName === undefined ? 'Tất cả dự án' : `${projectName.name} (${projectName.code})`,
  ].join(' · ')
  const loadError = data.error ?? (masters.data === null ? masters.error?.message ?? null : null)

  return (
    <VtPage
      title="Budget"
      facts={[
        { value: COUNT.format(rows.length), label: 'dòng' },
        ...(unpriced > 0
          ? [{ value: COUNT.format(unpriced), label: 'mã chưa có đơn giá', tone: 'warning' as const, info: 'Giá trị không tính các mã này' }]
          : []),
      ]}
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
          <Select<BudgetView>
            aria-label="Xem"
            {...searchSelectProps}
            value={filters.view}
            onChange={(view) => setFilter({ view })}
            options={VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
            style={{ width: w(150) }}
          />
          <Select<string>
            aria-label="Giai đoạn"
            {...searchSelectProps}
            value={filters.phase ?? ALL}
            onChange={(v) => setFilter({ phase: v === ALL ? null : (v as ProjectPhase) })}
            options={[{ value: ALL, label: 'Tất cả giai đoạn' }, ...PHASES.map((p) => ({ value: p, label: PHASE_LABEL[p] }))]}
            style={{ width: w(180) }}
          />
          <Select<string>
            aria-label="Nhóm"
            {...searchSelectProps}
            {...fullOptions}
            value={filters.group ?? ALL}
            onChange={(v) => setFilter({ group: v === ALL ? null : (v as MaterialGroup) })}
            options={[{ value: ALL, label: 'Tất cả nhóm' }, ...MATERIAL_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))]}
            style={{ width: w(160) }}
          />
          <Input
            aria-label="Tìm mã hoặc tên vật tư"
            placeholder="Tìm mã hoặc tên vật tư"
            prefix={<SearchOutlined aria-hidden />}
            allowClear
            value={searchText}
            onChange={(e) => {
              setDraft(null)
              setSearchText(e.target.value)
            }}
            style={{ width: w(220) }}
          />
          <PhoneRangePicker
            phone={phone}
            aria-label="Khoảng thời gian"
            allowEmpty={[true, true]}
            format="DD/MM/YYYY"
            placeholder={['Từ ngày', 'Đến ngày']}
            style={{ width: w(260) }}
            value={[filters.from === null ? null : dayjs(filters.from), filters.to === null ? null : dayjs(filters.to)]}
            onChange={(dates) => setFilter({
              from: dates?.[0] ? dates[0].format('YYYY-MM-DD') : null,
              to: dates?.[1] ? dates[1].format('YYYY-MM-DD') : null,
            })}
          />
          <Checkbox checked={filters.alertsOnly} onChange={(e) => setFilter({ alertsOnly: e.target.checked })}>
            Chỉ dòng có cảnh báo
          </Checkbox>
        </>
      )}
      actions={(
        <>
          {admin && importCtx !== null && (
            <VtImportFlow spec={budgetSpec} ctx={importCtx} primary onDone={reload} />
          )}
          <ExportButton
            section="Budget"
            disabled={rows.length === 0}
            build={async () => {
              const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
              return buildVtTableXlsx({
                sheetName: 'Budget',
                title: `Budget - ${VIEW_LABEL[filters.view]}${rangeLabel(filters.from, filters.to)}`,
                columns: budgetExportColumns(filters.view),
                rows,
              })
            }}
          />
        </>
      )}
    >
      {loadError !== null && <Alert type="error" showIcon message="Không tải được budget" description={loadError} />}
      {data.stockError !== null && <Alert type="error" showIcon message="Không tải được tồn kho" description={data.stockError} />}
      {m !== null && data.range !== null && (
        <BudgetDashboard rows={rows} from={filters.from} to={filters.to} today={today} />
      )}
      <SectionCard bodyPadding={0}>
        <Table<BudgetRow>
          rowKey="key"
          loading={(masters.loading && masters.data === null) || data.loading}
          dataSource={rows}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: loadingEmpty((masters.loading && masters.data === null) || data.loading, <EmptyState title="Không có dòng budget nào" />) }}
        />
      </SectionCard>
      {historyOf !== null && historyOf.project !== null && (
        <BudgetHistoryDialog
          projectId={historyOf.project.id}
          materialId={historyOf.material.id}
          title={`Lịch sử dự trù ${historyOf.material.code} · ${historyOf.project.code}`}
          onClose={() => setHistoryOf(null)}
        />
      )}
    </VtPage>
  )
}

/** The time range an export's figures are of (final review M-4); nothing when there is none. */
function rangeLabel(from: string | null, to: string | null): string {
  if (from !== null && to !== null) return ` (${formatDay(from)} - ${formatDay(to)})`
  if (from !== null) return ` (từ ${formatDay(from)})`
  if (to !== null) return ` (đến ${formatDay(to)})`
  return ''
}
