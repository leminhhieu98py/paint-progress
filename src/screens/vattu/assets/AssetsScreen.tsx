import { SearchOutlined } from '@ant-design/icons'
import { Alert, App, Button, Input, Select, Space, Table, Tabs, Upload } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { APP_BASE_PATH } from '../../../config'
import { vtToday } from '../../../domain/vattu/dates'
import { ASSET_STATUS_LABEL, CONDITION_LABEL, MISSING, formatDay } from '../../../domain/vattu/format'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import { ASSET_GROUPS, type Asset, type AssetStatus, type ReturnCondition } from '../../../domain/vattu/types'
import { cancelReturn, deactivateAsset, repairFilePath, setReturnFile, uploadVattuFile } from '../../../lib/vattuApi'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { MaterialSelect } from '../components/MaterialSelect'
import { VtImportFlow } from '../components/VtImportFlow'
import { VtLongText } from '../components/VtLongText'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import { VtTraceLink } from '../components/VtTraceLink'
import { useVtSignedUrls } from '../components/useVtSignedUrls'
import { assetsSpec } from '../imports/assetsImport'
import { importContext } from '../imports/importContext'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { DisposeDialog, RepairDoneDialog } from './AssetActions'
import { AssetDialog } from './AssetDialog'
import { AssetHistoryDrawer } from './AssetHistoryDrawer'
import {
  ASSET_STATUSES, ASSET_STATUS_TONE, CONDITION_TONE, NO_ASSET_FILTERS, NO_RETURN_FILTERS, RETURN_CONDITIONS,
  assetExportColumns, assetFilterCount, buildAssetRows, buildReturnRows, filterAssets, filterReturns, holderNames,
  overdueText, returnExportColumns, returnFilterCount, returnSplit, statusCounts, type AssetFilters, type AssetQuick,
  type AssetRowView, type ReturnFilters, type ReturnRowView, type ReturnState,
} from './assetRows'
import { REPAIR_FILE_ACCEPT, repairFileError, repairFileExt } from './returnForm'
import { useAssetData } from './useAssetData'

const COUNT = new Intl.NumberFormat('vi-VN')
/** "Tất cả …" of a filter Select; a select cannot hold null. */
const ALL = '__all__'

const QUICK_OPTIONS: Array<{ value: AssetQuick; label: string }> = [
  { value: 'all', label: 'Tất cả tài sản' },
  { value: 'overdue', label: 'Quá hạn trả' },
  { value: 'noMaterial', label: 'Chưa có mã VTTB' },
]

const STATE_OPTIONS: Array<{ value: ReturnState; label: string }> = [
  { value: 'active', label: 'Phiếu còn hiệu lực' },
  { value: 'cancelled', label: 'Phiếu đã huỷ' },
  { value: 'all', label: 'Tất cả phiếu' },
]

type View = 'assets' | 'returns'

/** A dialog of one asset, or none. */
type Dialog =
  | { kind: 'edit'; asset: Asset | null }
  | { kind: 'repair'; asset: Asset }
  | { kind: 'dispose'; asset: Asset }
  | { kind: 'deactivate'; asset: Asset }
  | { kind: 'cancelReturn'; row: ReturnRowView }

/**
 * Tài sản & Hoàn trả (VT-AST, VT-RET): the asset register -- every CCDC /
 * MMTB by Mã quản lý with its status, holder, project, place and Hạn trả
 * (overdue tagged), filtered as the filters change -- and the Phiếu trả, split
 * Tốt / Chờ sửa / Thanh lý (B12). A row opens the asset's history. Writers
 * add and edit assets, import the asset register (C11), record returns,
 * finish repairs and dispose of assets; the admin also undoes a mistaken
 * registration (CR-11) and cancels a return (B21). Everybody exports.
 */
export function AssetsScreen() {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const { can, isAdmin } = useVtCan()
  const masters = useVtMasters()
  const { data, loading, error, reload } = useAssetData(true)
  const today = vtToday()
  const m = masters.data
  const [view, setView] = useState<View>('assets')
  const [assetFilters, setAssetFilters] = useState<AssetFilters>(NO_ASSET_FILTERS)
  const [returnFilters, setReturnFilters] = useState<ReturnFilters>(NO_RETURN_FILTERS)
  const [search, setSearch] = useState('')
  const query = useDebouncedValue(search)
  const [historyOf, setHistoryOf] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [importBase, setImportBase] = useState<VtImportContext | null>(null)
  const canImport = can('assetImport')

  const assetMaterials = useMemo(() => (m?.materials ?? []).filter((x) => ASSET_GROUPS.includes(x.grp)), [m])
  const allRows = useMemo(() => (m === null || data === null ? [] : buildAssetRows(data.assets, m, today)), [m, data, today])
  const af = useMemo(() => ({ ...assetFilters, search: query }), [assetFilters, query])
  const rows = useMemo(() => filterAssets(allRows, af), [allRows, af])
  const allReturns = useMemo(() => (m === null || data === null ? [] : buildReturnRows(data.returns, data.assets, m)), [m, data])
  const rf = useMemo(() => ({ ...returnFilters, search: query }), [returnFilters, query])
  const returnRows = useMemo(() => filterReturns(allReturns, rf), [allReturns, rf])
  const assetPagination = useTablePagination(rows.length, JSON.stringify(af))
  const returnPagination = useTablePagination(returnRows.length, JSON.stringify(rf))
  const fileUrls = useVtSignedUrls(view === 'returns' ? returnRows.map((r) => r.ret.repairFilePath) : [])

  // The import (a desk job, not on phones) parses against the context `importContext` reads for it, once,
  // with the assets this screen holds swapped in, which stay current after each write without another read.
  useEffect(() => {
    if (!canImport || phone || m === null) return
    let live = true
    importContext(m, isAdmin, ['assets']).then(
      (ctx) => { if (live) setImportBase(ctx) },
      () => { if (live) setImportBase(null) },
    )
    return () => {
      live = false
    }
  }, [canImport, phone, m, isAdmin])
  const importCtx = useMemo<VtImportContext | null>(
    () => (importBase === null || data === null ? null : { ...importBase, today, assets: data.assets }),
    [importBase, data, today],
  )

  const done = () => {
    setDialog(null)
    setDialogError(null)
    void reload()
  }

  /** A confirmed write of the dialog: its refusal is said in the dialog, which stays open. */
  const confirm = async (write: () => Promise<void>, success: string) => {
    if (busy) return
    setBusy(true)
    setDialogError(null)
    try {
      await write()
      message.success(success)
      done()
    } catch (e) {
      setDialogError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** Đính kèm phiếu sửa chữa (B43) of a Hư hỏng return recorded without its file. */
  const attach = async (r: ReturnRowView, file: File) => {
    const code = r.asset?.mgmtCode ?? ''
    const invalid = repairFileError(file)
    if (invalid !== null) {
      message.error(invalid)
      return
    }
    setBusy(true)
    try {
      const path = repairFilePath(r.ret.id, repairFileExt(file.type))
      await uploadVattuFile(path, file, file.type)
      await setReturnFile(r.ret.id, path)
      message.success(`Đã đính kèm phiếu sửa chữa ${code}`)
      void reload()
    } catch (e) {
      message.error(`Chưa lưu được file của ${code}: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const setA = (patch: Partial<AssetFilters>) => setAssetFilters((f) => ({ ...f, ...patch }))
  const setR = (patch: Partial<ReturnFilters>) => setReturnFilters((f) => ({ ...f, ...patch }))
  const width = (px: number) => (phone ? '100%' : px)
  const historyRow = historyOf === null ? undefined : allRows.find((r) => r.asset.id === historyOf)

  const assetColumns: ColumnsType<AssetRowView> = [
    {
      title: 'Mã quản lý', key: 'code', fixed: 'left',
      render: (_v, r) => <VtTraceLink to={{ asset: r.asset.mgmtCode }}>{r.asset.mgmtCode}</VtTraceLink>,
    },
    {
      title: 'Mã VTTB', key: 'material',
      render: (_v, r) => (r.material === null ? MISSING : <VtTraceLink to={{ code: r.material.code }}>{r.material.code}</VtTraceLink>),
    },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.asset.name} /> },
    { title: 'Model', key: 'model', render: (_v, r) => r.asset.model ?? MISSING },
    { title: 'Hãng', key: 'maker', render: (_v, r) => r.asset.maker ?? MISSING },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, r) => <StatusPill tone={ASSET_STATUS_TONE[r.asset.status]}>{ASSET_STATUS_LABEL[r.asset.status]}</StatusPill>,
    },
    { title: 'Người giữ', key: 'holder', render: (_v, r) => r.asset.holder?.name ?? MISSING },
    {
      title: 'Dự án', key: 'project',
      render: (_v, r) => (r.project === null ? MISSING : <VtTraceLink to={{ project: r.project.code }}>{r.projectLabel}</VtTraceLink>),
    },
    { title: 'Kho / Vị trí', key: 'place', render: (_v, r) => r.place ?? MISSING },
    {
      title: 'Hạn trả',
      key: 'due',
      align: 'center',
      render: (_v, r) => (
        <Space size={4} direction="vertical" align="center">
          {formatDay(r.asset.returnDueOn)}
          {r.overdueDays !== null && <StatusPill tone="danger">{overdueText(r.overdueDays)}</StatusPill>}
        </Space>
      ),
    },
    { title: 'Tổ sử dụng', key: 'team', render: (_v, r) => r.asset.team ?? MISSING },
    { title: 'Bộ phận', key: 'dept', render: (_v, r) => r.asset.dept ?? MISSING },
    { title: 'Ghi chú', key: 'remark', render: (_v, r) => r.asset.remark ?? MISSING },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      render: (_v, { asset: a }) => (
        // The row opens the history; its actions do not.
        <Space size={4} onClick={(e) => e.stopPropagation()}>
          <IconAction verb="open" label="Lịch sử" onClick={() => setHistoryOf(a.id)} />
          {can('asset') && (
            <IconAction verb="edit" label="Sửa tài sản" onClick={() => setDialog({ kind: 'edit', asset: a })} />
          )}
          {can('return') && a.status === 'repair' && (
            <IconAction verb="unhide" label="Sửa xong" onClick={() => setDialog({ kind: 'repair', asset: a })} />
          )}
          {/* R-DISPOSE: an asset in stock is disposed of by the admin only (0052). */}
          {can('return') && (a.status === 'repair' || (a.status === 'in_stock' && isAdmin)) && (
            <IconAction verb="delete" label="Thanh lý" onClick={() => setDialog({ kind: 'dispose', asset: a })} />
          )}
          {isAdmin && a.status === 'in_stock' && (
            <IconAction
              verb="hide"
              label="Huỷ đăng ký"
              onClick={() => {
                setDialogError(null)
                setDialog({ kind: 'deactivate', asset: a })
              }}
            />
          )}
        </Space>
      ),
    },
  ]

  const returnColumns: ColumnsType<ReturnRowView> = [
    {
      title: 'Mã quản lý', key: 'code', fixed: 'left',
      render: (_v, r) => (r.asset === null ? MISSING : <VtTraceLink to={{ asset: r.asset.mgmtCode }}>{r.asset.mgmtCode}</VtTraceLink>),
    },
    { title: 'Ngày trả', key: 'day', align: 'center', render: (_v, r) => formatDay(r.ret.returnedOn) },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.asset?.name} /> },
    {
      title: 'Dự án', key: 'project',
      render: (_v, r) => (r.project === null ? MISSING : <VtTraceLink to={{ project: r.project.code }}>{r.projectLabel}</VtTraceLink>),
    },
    { title: 'Người trả', key: 'returner', render: (_v, r) => r.ret.returner?.name ?? MISSING },
    { title: 'Người tiếp nhận', key: 'receiver', render: (_v, r) => r.ret.receiver?.name ?? MISSING },
    {
      title: 'Tình trạng',
      key: 'condition',
      align: 'center',
      render: (_v, r) => (
        <Space size={4}>
          <StatusPill tone={CONDITION_TONE[r.ret.condition]}>{CONDITION_LABEL[r.ret.condition]}</StatusPill>
          {r.ret.cancelled && <StatusPill tone="off">Đã huỷ</StatusPill>}
        </Space>
      ),
    },
    { title: 'Kho / Vị trí', key: 'place', render: (_v, r) => r.place ?? MISSING },
    { title: 'Ghi chú hư hỏng', key: 'damage', render: (_v, r) => r.ret.damageNote ?? MISSING },
    { title: 'Số phiếu sửa chữa', key: 'slip', render: (_v, r) => r.ret.repairSlipNo ?? MISSING },
    {
      title: 'File',
      key: 'file',
      align: 'center',
      render: (_v, r) => {
        const url = r.ret.repairFilePath === null ? undefined : fileUrls.get(r.ret.repairFilePath)
        if (url !== undefined) return <a href={url} target="_blank" rel="noreferrer">Xem file</a>
        return r.ret.repairFilePath === null ? MISSING : 'Có file'
      },
    },
    ...(can('return') ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      render: (_v: unknown, r: ReturnRowView) => {
        const attachable = r.ret.condition === 'damaged' && r.ret.repairFilePath === null
        if (r.ret.cancelled || (!attachable && !isAdmin)) return MISSING
        return (
          <Space size={4}>
            {attachable && (
              <Upload
                accept={REPAIR_FILE_ACCEPT}
                showUploadList={false}
                maxCount={1}
                disabled={busy}
                beforeUpload={(file) => {
                  void attach(r, file)
                  return false
                }}
              >
                <IconAction verb="zoomIn" label="Đính kèm phiếu sửa chữa" disabled={busy} />
              </Upload>
            )}
            {isAdmin && (
              <IconAction
                verb="delete"
                label="Huỷ phiếu trả"
                onClick={() => {
                  setDialogError(null)
                  setDialog({ kind: 'cancelReturn', row: r })
                }}
              />
            )}
          </Space>
        )
      },
    }] : []),
  ]

  const counts = statusCounts(rows)
  const split = returnSplit(returnRows)
  const projectFilter = (
    <div style={{ width: width(240) }}>
      <VtProjectSelect
        projects={m?.projects ?? []}
        value={view === 'assets' ? assetFilters.projectId : returnFilters.projectId}
        onChange={(projectId) => (view === 'assets' ? setA({ projectId }) : setR({ projectId }))}
        mode="filter"
        allowClear
      />
    </div>
  )
  const searchBox = (
    <Input
      aria-label="Tìm mã quản lý, tên"
      placeholder="Tìm mã quản lý, tên"
      prefix={<SearchOutlined aria-hidden />}
      allowClear
      value={search}
      onChange={(e) => setSearch(e.target.value)}
      style={{ width: width(240) }}
    />
  )
  const select = (p: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void; w: number }) => (
    <Select<string>
      aria-label={p.label}
      {...searchSelectProps}
      {...fullOptions}
      value={p.value}
      onChange={p.onChange}
      options={p.options.map((o) => ({ ...o, title: o.label }))}
      style={{ width: width(p.w) }}
    />
  )

  const filters = view === 'assets'
    ? (
      <>
        {projectFilter}
        {searchBox}
        {select({
          label: 'Trạng thái',
          value: assetFilters.status ?? ALL,
          options: [{ value: ALL, label: 'Tất cả trạng thái' }, ...ASSET_STATUSES.map((s) => ({ value: s, label: ASSET_STATUS_LABEL[s] }))],
          onChange: (v) => setA({ status: v === ALL ? null : (v as AssetStatus) }),
          w: 170,
        })}
        <div style={{ width: width(240) }}>
          <MaterialSelect
            materials={assetMaterials}
            value={assetFilters.materialId}
            onChange={(materialId) => setA({ materialId })}
            mode="filter"
            ariaLabel="Mã VTTB"
            allowClear
          />
        </div>
        {select({
          label: 'Người giữ',
          value: assetFilters.holder ?? ALL,
          options: [{ value: ALL, label: 'Tất cả người giữ' }, ...holderNames(allRows).map((n) => ({ value: n, label: n }))],
          onChange: (v) => setA({ holder: v === ALL ? null : v }),
          w: 200,
        })}
        {select({
          label: 'Kho',
          value: assetFilters.warehouseId ?? ALL,
          options: [{ value: ALL, label: 'Tất cả kho' }, ...(m?.warehouses ?? []).map((w) => ({ value: w.id, label: w.name }))],
          onChange: (v) => setA({ warehouseId: v === ALL ? null : v }),
          w: 170,
        })}
        {select({
          label: 'Lọc nhanh',
          value: assetFilters.quick,
          options: QUICK_OPTIONS,
          onChange: (v) => setA({ quick: v as AssetQuick }),
          w: 180,
        })}
      </>
    )
    : (
      <>
        {projectFilter}
        {searchBox}
        {select({
          label: 'Tình trạng',
          value: returnFilters.condition ?? ALL,
          options: [{ value: ALL, label: 'Tất cả tình trạng' }, ...RETURN_CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABEL[c] }))],
          onChange: (v) => setR({ condition: v === ALL ? null : (v as ReturnCondition) }),
          w: 220,
        })}
        {select({
          label: 'Phiếu',
          value: returnFilters.state,
          options: STATE_OPTIONS,
          onChange: (v) => setR({ state: v as ReturnState }),
          w: 190,
        })}
      </>
    )

  const loadError = error ?? (masters.data === null ? masters.error?.message : null) ?? null

  return (
    <VtPage
      title="Tài sản & Hoàn trả"
      facts={view === 'assets'
        ? [
          { value: COUNT.format(counts.in_stock), label: 'trong kho' },
          { value: COUNT.format(counts.issued), label: 'đang cấp' },
          { value: COUNT.format(counts.repair), label: 'chờ sửa' },
          { value: COUNT.format(counts.disposed), label: 'đã thanh lý' },
        ]
        : [
          { value: COUNT.format(split.good), label: 'trả tốt' },
          { value: COUNT.format(split.repair), label: 'chờ sửa' },
          { value: COUNT.format(split.disposed), label: 'thanh lý' },
        ]}
      filters={filters}
      filterCount={view === 'assets' ? assetFilterCount(af) : returnFilterCount(rf)}
      filterSummary={view === 'assets'
        ? (assetFilters.status === null ? 'Tất cả trạng thái' : ASSET_STATUS_LABEL[assetFilters.status])
        : (STATE_OPTIONS.find((o) => o.value === returnFilters.state)?.label ?? '')}
      actions={(
        <>
          {/* Registering and importing are desk work: a phone keeps the return and the export. */}
          {!phone && canImport && importCtx !== null && (
            <VtImportFlow
              spec={assetsSpec}
              ctx={importCtx}
              primary={false}
              onDone={() => {
                void masters.reload()
                void reload()
              }}
            />
          )}
          {!phone && can('asset') && <Button onClick={() => setDialog({ kind: 'edit', asset: null })}>Thêm tài sản</Button>}
          {can('return') && (
            <Button type="primary" onClick={() => navigate(`${APP_BASE_PATH}/vat-tu/hoan-tra/tra`)}>Hoàn trả</Button>
          )}
          <ExportButton
            section={view === 'assets' ? 'TaiSan' : 'HoanTra'}
            disabled={view === 'assets' ? rows.length === 0 : returnRows.length === 0}
            build={async () => {
              const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
              return view === 'assets'
                ? buildVtTableXlsx({ sheetName: 'Tài sản', title: 'Tài sản', columns: assetExportColumns(vtDayCell), rows })
                : buildVtTableXlsx({ sheetName: 'Hoàn trả', title: 'Phiếu trả', columns: returnExportColumns(vtDayCell), rows: returnRows })
            }}
          />
        </>
      )}
    >
      {loadError !== null && <Alert type="error" showIcon message="Không tải được tài sản" description={loadError} />}
      <Tabs
        activeKey={view}
        onChange={(k) => setView(k as View)}
        items={[
          {
            key: 'assets',
            label: 'Tài sản',
            children: (
              <Table<AssetRowView>
                rowKey={(r) => r.asset.id}
                loading={loading && data === null}
                dataSource={rows}
                columns={assetColumns}
                pagination={assetPagination}
                scroll={{ x: 'max-content' }}
                locale={{ emptyText: loadingEmpty(loading && data === null, <EmptyState title="Không có tài sản nào" />) }}
                onRow={(r) => ({ onClick: () => setHistoryOf(r.asset.id), style: { cursor: 'pointer' } })}
              />
            ),
          },
          {
            key: 'returns',
            label: 'Phiếu trả',
            children: (
              <Table<ReturnRowView>
                rowKey={(r) => r.ret.id}
                loading={loading && data === null}
                dataSource={returnRows}
                columns={returnColumns}
                pagination={returnPagination}
                scroll={{ x: 'max-content' }}
                locale={{ emptyText: loadingEmpty(loading && data === null, <EmptyState title="Không có phiếu trả nào" />) }}
              />
            ),
          },
        ]}
      />
      {historyRow !== undefined && m !== null && data !== null && (
        <AssetHistoryDrawer row={historyRow} events={data.events} returns={data.returns} masters={m} onClose={() => setHistoryOf(null)} />
      )}
      {dialog?.kind === 'edit' && m !== null && (
        <AssetDialog
          asset={dialog.asset}
          assets={data?.assets ?? []}
          materials={assetMaterials}
          warehouses={m.warehouses}
          locations={m.locations}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      )}
      {dialog?.kind === 'repair' && m !== null && (
        <RepairDoneDialog
          asset={dialog.asset}
          warehouses={m.warehouses}
          locations={m.locations}
          today={today}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.kind === 'dispose' && (
        <DisposeDialog asset={dialog.asset} today={today} onClose={() => setDialog(null)} onDone={done} />
      )}
      <ConsequenceModal
        open={dialog?.kind === 'deactivate'}
        tone="danger"
        title={`Huỷ đăng ký tài sản ${dialog?.kind === 'deactivate' ? dialog.asset.mgmtCode : ''}?`}
        consequences={['Tài sản không còn trong danh sách tài sản', 'Chỉ huỷ được tài sản đăng ký nhầm, chưa có phát sinh']}
        okText="Huỷ đăng ký"
        confirmLoading={busy}
        error={dialogError}
        onCancel={() => !busy && setDialog(null)}
        onOk={() => {
          if (dialog?.kind !== 'deactivate') return
          const a = dialog.asset
          void confirm(() => deactivateAsset(a.id), `Đã huỷ đăng ký tài sản ${a.mgmtCode}`)
        }}
      />
      <ConsequenceModal
        open={dialog?.kind === 'cancelReturn'}
        tone="warn"
        title={dialog?.kind === 'cancelReturn'
          ? `Huỷ phiếu trả ${dialog.row.asset?.mgmtCode ?? ''} ngày ${formatDay(dialog.row.ret.returnedOn)}?`
          : ''}
        consequences={['Tài sản trở lại Đang cấp cho người nhận của phiếu cấp phát']}
        okText="Huỷ phiếu trả"
        confirmLoading={busy}
        error={dialogError}
        onCancel={() => !busy && setDialog(null)}
        onOk={() => {
          if (dialog?.kind !== 'cancelReturn') return
          const r = dialog.row
          void confirm(() => cancelReturn(r.ret.id), `Đã huỷ phiếu trả ${r.asset?.mgmtCode ?? ''}`)
        }}
      />
    </VtPage>
  )
}
