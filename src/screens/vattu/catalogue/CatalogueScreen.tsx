import { SearchOutlined } from '@ant-design/icons'
import { Alert, App, Button, Input, Select, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { APP_BASE_PATH } from '../../../config'
import { vtToday } from '../../../domain/vattu/dates'
import { formatMoney, formatQty, GROUP_LABEL, MISSING } from '../../../domain/vattu/format'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import { MATERIAL_GROUPS, type Material, type MaterialGroup } from '../../../domain/vattu/types'
import { stockByMaterial } from '../../../domain/vattu/calc'
import { listAssets, listStock, saveMaterial } from '../../../lib/vattuApi'
import { ExportButton } from '../components/ExportButton'
import { MaterialImage } from '../components/MaterialImage'
import { VtImportFlow } from '../components/VtImportFlow'
import { VtLongText } from '../components/VtLongText'
import { VtPage } from '../components/VtPage'
import { VtTraceLink } from '../components/VtTraceLink'
import { catalogueSpec, type CatalogueImportResult } from '../imports/catalogueImport'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import {
  CATALOGUE_EXPORT_COLUMNS, DEFAULT_FILTERS, filterCatalogue, STATUS_LABEL, type CatalogueRowView,
  type StatusFilter,
} from './catalogueRows'
import { showImageFailures, useImageUploadProgress } from './catalogueImportReport'
import { MaterialDialog } from './MaterialDialog'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL_GROUPS = '__all__'

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'active', label: STATUS_LABEL.active },
  { value: 'inactive', label: STATUS_LABEL.inactive },
  { value: 'all', label: 'Tất cả trạng thái' },
]

/**
 * Danh mục (VT-CAT): every material with its image, figures and status,
 * filtered by code/name (tone-insensitive), Nhóm and Trạng thái (Đang sử
 * dụng by default). A row opens Truy xuất of its code. The admin adds and
 * edits materials (with their image), stops or resumes using one, and
 * imports the catalogue; everybody exports the filtered table.
 */
export function CatalogueScreen() {
  const { message, modal } = App.useApp()
  const navigate = useNavigate()
  const { isAdmin } = useVtCan()
  const masters = useVtMasters()
  const [stock, setStock] = useState<Map<string, number> | null>(null)
  const [stockError, setStockError] = useState<string | null>(null)
  const [stockVersion, setStockVersion] = useState(0)
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<MaterialGroup | null>(DEFAULT_FILTERS.group)
  const [status, setStatus] = useState<StatusFilter>(DEFAULT_FILTERS.status)
  // undefined: no dialog; null: a new material.
  const [editing, setEditing] = useState<Material | null | undefined>(undefined)
  const [stopping, setStopping] = useState<Material | null>(null)
  const [busy, setBusy] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)
  const query = useDebouncedValue(search)
  useImageUploadProgress()

  useEffect(() => {
    let live = true
    // Tồn xưởng counts the in-stock assets of CCDC/MMTB too.
    Promise.all([listStock(), listAssets()]).then(
      ([rows, assets]) => { if (live) setStock(stockByMaterial(rows, assets)) },
      (e: unknown) => { if (live) setStockError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [stockVersion])

  const materials = useMemo(() => masters.data?.materials ?? [], [masters.data])
  const rows = useMemo(
    () => filterCatalogue(materials, stock, { search: query, group, status }),
    [materials, stock, query, group, status],
  )
  const pagination = useTablePagination(rows.length, `${query}|${group}|${status}`)

  const importCtx = useMemo<VtImportContext | null>(() => (masters.data === null ? null : {
    today: vtToday(),
    settings: masters.data.settings,
    materials: masters.data.materials,
    projects: masters.data.projects,
    warehouses: masters.data.warehouses,
    locations: masters.data.locations,
    people: masters.data.people,
    isAdmin,
  }), [masters.data, isAdmin])

  /** Đang sử dụng ↔ Ngừng sử dụng: the material as stored, only its status changed. */
  const setActive = async (m: Material, active: boolean) => {
    setBusy(true)
    setStopError(null)
    try {
      await saveMaterial({
        id: m.id, code: m.code, name: m.name, grp: m.grp, unit: m.unit, spec: m.spec, unitPrice: m.unitPrice,
        warnThreshold: m.warnThreshold, batchTracked: m.batchTracked, active,
      })
      message.success(active ? `Đã dùng lại vật tư ${m.code}` : `Đã ngừng sử dụng vật tư ${m.code}`)
      setStopping(null)
      await masters.reload()
    } catch (e) {
      if (active) message.error((e as Error).message)
      else setStopError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const imported = (r: CatalogueImportResult) => {
    void masters.reload()
    setStockVersion((v) => v + 1)
    showImageFailures(modal, r.imageFailures)
  }

  const columns: ColumnsType<CatalogueRowView> = [
    {
      title: 'Ảnh',
      key: 'image',
      align: 'center',
      width: 64,
      fixed: 'left',
      render: (_v, { material: m }) => <MaterialImage path={m.imagePath} version={m.updatedAt} size={40} alt="" />,
    },
    // The row opens the trace on a click; the code is its keyboard-reachable link (final review U9).
    { title: 'Mã', key: 'code', render: (_v, r) => <VtTraceLink to={{ code: r.material.code }}>{r.material.code}</VtTraceLink> },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.material.name} /> },
    {
      title: 'Nhóm',
      key: 'grp',
      align: 'center',
      render: (_v, r) => <StatusPill tone="slate">{GROUP_LABEL[r.material.grp]}</StatusPill>,
    },
    { title: 'ĐVT', key: 'unit', render: (_v, r) => r.material.unit },
    { title: 'Quy cách', key: 'spec', render: (_v, r) => r.material.spec ?? MISSING },
    { title: 'Đơn giá', key: 'price', align: 'center', render: (_v, r) => formatMoney(r.material.unitPrice) },
    { title: 'Tồn đầu', key: 'opening', align: 'center', render: (_v, r) => formatQty(r.material.openingQty) },
    { title: 'Tồn xưởng', key: 'stock', align: 'center', render: (_v, r) => formatQty(r.stock) },
    { title: 'Ngưỡng', key: 'threshold', align: 'center', render: (_v, r) => formatQty(r.material.warnThreshold) },
    {
      title: 'Batch',
      key: 'batch',
      align: 'center',
      render: (_v, r) => (r.material.batchTracked ? <StatusPill tone="info">Có</StatusPill> : <StatusPill tone="off">Không</StatusPill>),
    },
    {
      title: 'Trạng thái',
      key: 'active',
      align: 'center',
      render: (_v, r) => (r.material.active
        ? <StatusPill tone="ok">{STATUS_LABEL.active}</StatusPill>
        : <StatusPill tone="off">{STATUS_LABEL.inactive}</StatusPill>),
    },
    ...(isAdmin ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 110,
      render: (_v: unknown, { material: m }: CatalogueRowView) => (
        // The row opens Truy xuất; its actions do not.
        <Space size={4} onClick={(e) => e.stopPropagation()}>
          <IconAction verb="edit" label="Sửa vật tư" disabled={busy} onClick={() => setEditing(m)} />
          {m.active
            ? (
              <IconAction
                verb="hide"
                label="Ngừng sử dụng"
                disabled={busy}
                onClick={() => {
                  setStopError(null)
                  setStopping(m)
                }}
              />
            )
            : <IconAction verb="unhide" label="Dùng lại" disabled={busy} onClick={() => void setActive(m, true)} />}
        </Space>
      ),
    }] : []),
  ]

  const filterCount = (query.trim() === '' ? 0 : 1) + (group === null ? 0 : 1) + (status === DEFAULT_FILTERS.status ? 0 : 1)
  const filterSummary = [
    group === null ? 'Tất cả nhóm' : GROUP_LABEL[group],
    STATUS_OPTIONS.find((o) => o.value === status)?.label ?? '',
  ].join(' · ')

  return (
    <VtPage
      title="Danh mục"
      facts={[{ value: COUNT.format(rows.length), label: 'mã' }]}
      filterCount={filterCount}
      filterSummary={filterSummary}
      filters={(
        <>
          <Input
            aria-label="Tìm mã hoặc tên"
            placeholder="Tìm mã hoặc tên"
            prefix={<SearchOutlined aria-hidden />}
            allowClear
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 260 }}
          />
          <Select<string>
            aria-label="Nhóm"
            {...searchSelectProps}
            value={group ?? ALL_GROUPS}
            onChange={(v) => setGroup(v === ALL_GROUPS ? null : (v as MaterialGroup))}
            options={[{ value: ALL_GROUPS, label: 'Tất cả nhóm' }, ...MATERIAL_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))]}
            style={{ width: 170 }}
          />
          <Select<StatusFilter>
            aria-label="Trạng thái"
            {...searchSelectProps}
            value={status}
            onChange={setStatus}
            options={STATUS_OPTIONS}
            style={{ width: 190 }}
          />
        </>
      )}
      actions={(
        <>
          {isAdmin && importCtx !== null && (
            <VtImportFlow
              spec={catalogueSpec}
              ctx={importCtx}
              primary={false}
              onDone={imported}
            />
          )}
          {isAdmin && <Button type="primary" onClick={() => setEditing(null)}>Thêm vật tư</Button>}
          <ExportButton
            section="DanhMuc"
            disabled={rows.length === 0}
            build={async () => {
              const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
              return buildVtTableXlsx({ sheetName: 'Danh mục', title: 'Danh mục vật tư', columns: CATALOGUE_EXPORT_COLUMNS, rows })
            }}
          />
        </>
      )}
    >
      {masters.error !== null && masters.data === null
        ? <EmptyState tone="error" title="Không tải được danh mục" description={masters.error.message} />
        : (
          <>
            {stockError !== null && <Alert type="error" showIcon message="Không tải được tồn kho" description={stockError} />}
            <Table<CatalogueRowView>
              rowKey={(r) => r.material.id}
              loading={masters.loading && masters.data === null}
              dataSource={rows}
              columns={columns}
              pagination={pagination}
              scroll={{ x: 'max-content' }}
              locale={{ emptyText: loadingEmpty(masters.loading && masters.data === null, <EmptyState title="Không có vật tư nào" />) }}
              onRow={(r) => ({
                onClick: () => navigate(`${APP_BASE_PATH}/vat-tu/truy-xuat?code=${encodeURIComponent(r.material.code)}`),
                style: { cursor: 'pointer' },
              })}
            />
          </>
        )}
      {editing !== undefined && (
        <MaterialDialog
          key={editing?.id ?? 'new'}
          open
          material={editing}
          materials={materials}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined)
            void masters.reload()
          }}
        />
      )}
      <ConsequenceModal
        open={stopping !== null}
        tone="warn"
        title={`Ngừng sử dụng vật tư ${stopping?.code ?? ''}?`}
        consequences={[
          'Vật tư không còn trong ô chọn của Đề xuất mua, Nhận hàng và Nhập khác',
          'Vẫn cấp phát được khi còn tồn',
        ]}
        okText="Ngừng sử dụng"
        confirmLoading={busy}
        error={stopError}
        onCancel={() => !busy && setStopping(null)}
        onOk={() => stopping && void setActive(stopping, false)}
      />
    </VtPage>
  )
}
