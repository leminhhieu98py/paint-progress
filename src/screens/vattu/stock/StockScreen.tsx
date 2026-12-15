import { SearchOutlined } from '@ant-design/icons'
import { Alert, Button, DatePicker, Input, Select, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { searchSelectProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { APP_BASE_PATH } from '../../../config'
import { vtToday } from '../../../domain/vattu/dates'
import { GROUP_LABEL, MISSING, formatMoney, formatQty } from '../../../domain/vattu/format'
import { MATERIAL_GROUPS, type DayKey, type MaterialGroup } from '../../../domain/vattu/types'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { AlertTag } from '../components/AlertTag'
import { ExportButton } from '../components/ExportButton'
import { MaterialImage } from '../components/MaterialImage'
import { VtLongText } from '../components/VtLongText'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import { VtTraceLink } from '../components/VtTraceLink'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { CountView } from './CountView'
import { StockDetail } from './StockDetail'
import { StockLookup } from './StockLookup'
import { useStockData } from './stockData'
import {
  DEFAULT_STOCK_FILTERS, NO_CODE_LABEL, PROJECT_STOCK_EXPORT_COLUMNS, STOCK_EXPORT_COLUMNS, buildCountRows,
  buildProjectStockRows, buildStockRows, countExportColumns, filterCountRows, filterProjectStockRows, filterStockRows,
  stockDetailExportColumns, stockDetailLines, stockFacts, stockFilterCount, type ProjectStockRow, type StockAlertFilter,
  type StockMaterialRow, type StockView,
} from './stockRows'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL = '__all__'

type View = StockView

const VIEW_LABEL: Record<View, string> = {
  material: 'Theo vật tư',
  project: 'Theo dự án',
  lookup: 'Kiểm tra tồn',
  count: 'Kiểm kê',
}

const ALERT_OPTIONS: Array<{ value: StockAlertFilter; label: string }> = [
  { value: 'all', label: 'Tất cả vật tư' },
  { value: 'below', label: 'Chỉ dưới ngưỡng' },
  { value: 'expiring', label: 'Chỉ batch sắp hết hạn' },
]

/**
 * Tồn kho (STK-6). "Theo vật tư": every material with its workshop stock
 * and what is coming, short, issued and disposed, flagged below threshold
 * or with an expiring batch, valued; a row opens into warehouse → location
 * → batch and asset states. "Theo dự án": R − I + T per project (Q14/Q15).
 * "Kiểm tra tồn", the phone's default: search → a card per material with
 * its image and its quantity per place. "Kiểm kê" (admin, STK-4). Filters
 * Kho, Nhóm, mã/tên and the alerts; the views of a table export what they
 * show. Writers move stock from here (Chuyển kho); the admin keeps Tồn đầu.
 */
export function StockScreen() {
  const navigate = useNavigate()
  const phone = useFieldPhone()
  const { can } = useVtCan()
  const masters = useVtMasters()
  const { data, error, reload } = useStockData()
  const today = vtToday()
  const m = masters.data
  const views: View[] = ['material', 'project', 'lookup', ...(can('adjust') ? ['count' as const] : [])]
  // Until the user picks one, the view follows the width: the first render does not know it yet.
  const [chosenView, setView] = useState<View | null>(null)
  const view: View = chosenView ?? (phone ? 'lookup' : 'material')
  const [warehouseId, setWarehouseId] = useState<string | null>(null)
  const [group, setGroup] = useState<MaterialGroup | null>(null)
  const [alert, setAlert] = useState<StockAlertFilter>('all')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [countDay, setCountDay] = useState<DayKey>(today)
  const query = useDebouncedValue(search)

  const all = useMemo(() => (m === null || data === null ? [] : buildStockRows({
    ...data, today, batchWarnDays: m.settings.batchWarnDays, materials: m.materials, projects: m.projects,
    warehouses: m.warehouses, locations: m.locations,
  })), [m, data, today])
  const rows = useMemo(
    // The alert filter is Theo vật tư's own: the other views never hide by it.
    () => filterStockRows(all, { ...DEFAULT_STOCK_FILTERS, warehouseId, group, alert: view === 'material' ? alert : 'all', search: query }),
    [all, warehouseId, group, alert, query, view],
  )
  const projectRows = useMemo(() => (m === null || data === null ? [] : filterProjectStockRows(
    buildProjectStockRows(data.figures, m.materials, m.projects), { projectId, group, search: query },
  )), [m, data, projectId, group, query])
  const countRows = useMemo(() => (m === null || data === null ? [] : filterCountRows(
    buildCountRows({ ...data, materials: m.materials, warehouses: m.warehouses, locations: m.locations }),
    { warehouseId, group, search: query },
  )), [m, data, warehouseId, group, query])
  const facts = stockFacts(all)
  const resetKey = `${view}|${warehouseId}|${group}|${alert}|${projectId}|${query}`
  const pagination = useTablePagination(view === 'project' ? projectRows.length : rows.length, resetKey)
  const go = (path: string) => navigate(`${APP_BASE_PATH}/vat-tu/${path}`)
  const loading = m === null || data === null
  const loadError = error ?? masters.error?.message ?? null

  const materialColumns: ColumnsType<StockMaterialRow> = [
    {
      title: 'Ảnh',
      key: 'image',
      align: 'center',
      width: 64,
      fixed: 'left',
      render: (_v, r) => <MaterialImage path={r.material?.imagePath ?? null} version={r.material?.updatedAt} size={40} alt="" />,
    },
    {
      title: 'Mã', key: 'code',
      render: (_v, r) => (r.material === null ? MISSING : <VtTraceLink to={{ code: r.material.code }}>{r.material.code}</VtTraceLink>),
    },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.material?.name ?? NO_CODE_LABEL} /> },
    { title: 'ĐVT', key: 'unit', render: (_v, r) => r.material?.unit ?? MISSING },
    { title: 'Tồn xưởng', key: 'stock', align: 'center', render: (_v, r) => formatQty(r.stock) },
    { title: 'Chờ sửa', key: 'repair', align: 'center', render: (_v, r) => (r.repair === 0 ? MISSING : formatQty(r.repair)) },
    { title: 'Đang chờ giao', key: 'pending', align: 'center', render: (_v, r) => formatQty(r.pending) },
    { title: 'Đã đặt mua', key: 'ordered', align: 'center', render: (_v, r) => formatQty(r.ordered) },
    { title: 'Còn thiếu', key: 'shortage', align: 'center', render: (_v, r) => formatQty(r.shortage) },
    { title: 'Đã cấp phát', key: 'issued', align: 'center', render: (_v, r) => formatQty(r.issued) },
    { title: 'Đã thanh lý', key: 'disposed', align: 'center', render: (_v, r) => formatQty(r.disposed) },
    {
      title: 'Cảnh báo',
      key: 'alerts',
      align: 'center',
      render: (_v, r) => (r.below || r.batchFlag !== null ? (
        <Space size={4} wrap>
          {r.below && <AlertTag kind="below_threshold" />}
          {r.batchFlag === 'expired' && <AlertTag kind="batch_expired" />}
          {r.batchFlag === 'expiring' && <AlertTag kind="batch_expiring" />}
        </Space>
      ) : MISSING),
    },
    { title: 'Giá trị', key: 'value', align: 'center', render: (_v, r) => formatMoney(r.value) },
  ]

  const projectColumns: ColumnsType<ProjectStockRow> = [
    {
      title: 'Dự án', key: 'project', fixed: 'left',
      render: (_v, r) => <VtTraceLink to={{ project: r.projectCode }}>{r.project}</VtTraceLink>,
    },
    { title: 'Mã', key: 'code', render: (_v, r) => <VtTraceLink to={{ code: r.material.code }}>{r.material.code}</VtTraceLink> },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.material.name} /> },
    { title: 'ĐVT', key: 'unit', render: (_v, r) => r.material.unit },
    { title: 'Đã đề xuất', key: 'requested', align: 'center', render: (_v, r) => formatQty(r.requested) },
    { title: 'Đã cấp phát', key: 'issued', align: 'center', render: (_v, r) => formatQty(r.issued) },
    { title: 'Hoàn trả', key: 'returned', align: 'center', render: (_v, r) => formatQty(r.returned) },
    { title: 'Tồn kho (dự án)', key: 'projectStock', align: 'center', render: (_v, r) => formatQty(r.projectStock) },
  ]

  const warehouseFilter = (
    <Select<string>
      aria-label="Kho"
      {...searchSelectProps}
      value={warehouseId ?? ALL}
      onChange={(v) => setWarehouseId(v === ALL ? null : v)}
      options={[{ value: ALL, label: 'Tất cả kho' }, ...(m?.warehouses ?? []).map((w) => ({ value: w.id, label: w.name }))]}
      style={{ width: phone ? '100%' : 170 }}
    />
  )
  const groupFilter = (
    <Select<string>
      aria-label="Nhóm"
      {...searchSelectProps}
      value={group ?? ALL}
      onChange={(v) => setGroup(v === ALL ? null : (v as MaterialGroup))}
      options={[{ value: ALL, label: 'Tất cả nhóm' }, ...MATERIAL_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))]}
      style={{ width: phone ? '100%' : 160 }}
    />
  )
  const searchFilter = (
    <Input
      aria-label="Tìm mã hoặc tên"
      placeholder="Tìm mã hoặc tên"
      prefix={<SearchOutlined aria-hidden />}
      allowClear
      value={search}
      onChange={(e) => setSearch(e.target.value)}
      style={{ width: phone ? '100%' : 220 }}
    />
  )
  const filters = (
    <>
      <Select<View>
        aria-label="Chế độ xem"
        {...searchSelectProps}
        value={view}
        onChange={setView}
        options={views.map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
        style={{ width: phone ? '100%' : 150 }}
      />
      {view === 'project' && (
        <div style={{ width: phone ? '100%' : 260 }}>
          <VtProjectSelect projects={m?.projects ?? []} value={projectId} onChange={setProjectId} mode="filter" allowClear />
        </div>
      )}
      {view !== 'project' && warehouseFilter}
      {groupFilter}
      {view !== 'lookup' && searchFilter}
      {view === 'material' && (
        <Select<StockAlertFilter>
          aria-label="Cảnh báo"
          {...searchSelectProps}
          value={alert}
          onChange={setAlert}
          options={ALERT_OPTIONS}
          style={{ width: phone ? '100%' : 200 }}
        />
      )}
      {view === 'count' && (
        <DatePicker
          inputReadOnly={phone}
          aria-label="Ngày kiểm kê"
          format="DD/MM/YYYY"
          allowClear={false}
          value={dayjs(countDay)}
          disabledDate={(d) => d.format('YYYY-MM-DD') > today}
          onChange={(d) => d !== null && setCountDay(d.format('YYYY-MM-DD'))}
          style={{ width: phone ? '100%' : 150 }}
        />
      )}
    </>
  )
  const filterCount = stockFilterCount(view, { warehouseId, group, alert, projectId, search: query })
  const filterSummary = [
    VIEW_LABEL[view],
    view === 'project' ? null : (m?.warehouses.find((w) => w.id === warehouseId)?.name ?? 'Tất cả kho'),
    group === null ? null : GROUP_LABEL[group],
  ].filter((s) => s !== null).join(' · ')

  const exportButton = view === 'material' || view === 'project' ? (
    <ExportButton
      section="TonKho"
      disabled={view === 'material' ? rows.length === 0 : projectRows.length === 0}
      build={async () => {
        const { buildVtTableXlsx, buildVtWorkbookXlsx, vtDayCell } = await import('../../../lib/vattu/export')
        // Theo vật tư adds the rows opened up: kho → vị trí → lô and the assets (final review M-4).
        return view === 'material'
          ? buildVtWorkbookXlsx([
            { sheetName: 'Tồn kho', title: 'Tồn kho theo vật tư', columns: STOCK_EXPORT_COLUMNS, rows },
            {
              sheetName: 'Chi tiết', title: 'Tồn kho theo kho, vị trí, lô',
              columns: stockDetailExportColumns(vtDayCell), rows: stockDetailLines(rows),
            },
          ])
          : buildVtTableXlsx({ sheetName: 'Tồn kho (dự án)', title: 'Tồn kho theo dự án', columns: PROJECT_STOCK_EXPORT_COLUMNS, rows: projectRows })
      }}
    />
  ) : view === 'count' ? (
    <ExportButton
      section="KiemKe"
      disabled={countRows.length === 0}
      build={async () => {
        const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
        return buildVtTableXlsx({ sheetName: 'Kiểm kê', title: 'Kiểm kê', columns: countExportColumns(vtDayCell), rows: countRows })
      }}
    />
  ) : null
  const transfer = can('transfer') ? <Button onClick={() => go('ton-kho/chuyen')}>Chuyển kho</Button> : null
  const opening = can('opening') ? <Button onClick={() => go('ton-kho/ton-dau')}>Tồn đầu</Button> : null

  return (
    <VtPage
      title="Tồn kho"
      facts={[
        { value: COUNT.format(facts.codes), label: 'mã có tồn' },
        { prefix: 'giá trị', value: `${formatMoney(facts.value)} đ` },
        facts.unpriced > 0 ? { value: COUNT.format(facts.unpriced), label: 'mã chưa có đơn giá', tone: 'warning' as const } : null,
      ].filter((f) => f !== null)}
      filters={filters}
      filterCount={filterCount}
      filterSummary={filterSummary}
      actions={phone ? (exportButton ?? undefined) : <>{opening}{transfer}{exportButton}</>}
    >
      {phone && (transfer !== null || opening !== null) && (
        <div style={{ display: 'flex', gap: space.md }}>{transfer}{opening}</div>
      )}
      {loadError !== null && <Alert type="error" showIcon message="Không tải được tồn kho" description={loadError} />}
      {view === 'material' && (
        <Table<StockMaterialRow>
          rowKey="key"
          loading={loading && loadError === null}
          dataSource={rows}
          columns={materialColumns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          expandable={{
            expandedRowRender: (r) => <StockDetail row={r} />,
            rowExpandable: (r) => r.warehouses.length > 0,
          }}
          locale={{ emptyText: loadingEmpty(loading && loadError === null, <EmptyState title="Không có vật tư nào" />) }}
        />
      )}
      {view === 'project' && (
        <Table<ProjectStockRow>
          rowKey="key"
          loading={loading && loadError === null}
          dataSource={projectRows}
          columns={projectColumns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: loadingEmpty(loading && loadError === null, <EmptyState title="Không có số liệu dự án" />) }}
        />
      )}
      {view === 'lookup' && <StockLookup rows={query.trim() === '' ? [] : rows} search={search} onSearch={setSearch} />}
      {view === 'count' && can('adjust') && <CountView rows={countRows} resetKey={resetKey} day={countDay} onSaved={reload} />}
    </VtPage>
  )
}
