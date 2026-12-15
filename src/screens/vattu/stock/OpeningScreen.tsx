import { SearchOutlined } from '@ant-design/icons'
import { Alert, App, Button, Input, Select, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useMemo, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { searchSelectProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { vtToday } from '../../../domain/vattu/dates'
import { MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import type { Batch, DayKey, Material, Movement } from '../../../domain/vattu/types'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { cancelMovement, listBatches, listMovements } from '../../../lib/vattuApi'
import { matchesSearch } from '../../../lib/search'
import { ExportButton } from '../components/ExportButton'
import { VtImportFlow } from '../components/VtImportFlow'
import { VtLongText } from '../components/VtLongText'
import { VtPage } from '../components/VtPage'
import { compareVt } from '../components/vtCompare'
import { openingSpec } from '../imports/openingImport'
import { placeLabel } from '../inbound/putAwayRows'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { OpeningDialog } from './OpeningDialog'
import { useLoaded } from './useLoaded'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL = '__all__'

interface OpeningRow {
  movement: Movement
  material: Material | undefined
  place: string
  batch: Batch | undefined
}

/**
 * Tồn đầu (STK-3, admin): the opening quantity of each material × warehouse
 * × location × batch, dated Ngày tồn đầu (B29), shown beside the title.
 * The admin adds a row (never CCDC/MMTB, B9), changes a row's quantity,
 * cancels one (refused when it would leave stock negative, B18) or imports
 * the file; without Ngày tồn đầu nothing can be entered.
 */
export function OpeningScreen() {
  const { message } = App.useApp()
  const { can } = useVtCan()
  const writer = can('opening')
  const masters = useVtMasters()
  const m = masters.data
  const openingDate = m?.settings.openingDate ?? null
  const [search, setSearch] = useState('')
  const [warehouseId, setWarehouseId] = useState<string | null>(null)
  const query = useDebouncedValue(search)
  // undefined: no dialog; null: a new row.
  const [editing, setEditing] = useState<Movement | null | undefined>(undefined)
  const [cancelling, setCancelling] = useState<OpeningRow | null>(null)
  const [busy, setBusy] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)

  // The opening rows carry Ngày tồn đầu: read again when it changes.
  const read = useCallback(async () => {
    const [list, batches] = await Promise.all([
      openingDate === null ? Promise.resolve([]) : listMovements({ from: openingDate, to: openingDate }),
      listBatches(),
    ])
    return { movements: list.filter((v) => v.kind === 'opening' && !v.cancelled), batches }
  }, [openingDate])
  const { data, error: loadError, reload } = useLoaded(read)
  const movements = data?.movements ?? null
  const batches = useMemo(() => data?.batches ?? [], [data])

  const all = useMemo<OpeningRow[]>(() => (m === null || movements === null ? [] : movements.map((v) => ({
    movement: v,
    material: m.materials.find((x) => x.id === v.materialId),
    place: placeLabel(v.warehouseId, v.locationId, m),
    batch: v.batchId === null ? undefined : batches.find((b) => b.id === v.batchId),
  })).sort((a, b) => compareVt(a.material?.code ?? '', b.material?.code ?? '') || compareVt(a.place, b.place)
    || (a.batch?.expiryDate ?? '').localeCompare(b.batch?.expiryDate ?? ''))), [m, movements, batches])
  const rows = useMemo(() => all.filter((r) => (warehouseId === null || r.movement.warehouseId === warehouseId)
    && matchesSearch(`${r.material?.code ?? ''} ${r.material?.name ?? ''}`, query)), [all, warehouseId, query])
  const pagination = useTablePagination(rows.length, `${query}|${warehouseId}`)

  const importCtx = useMemo<VtImportContext | null>(() => (m === null ? null : {
    today: vtToday(), settings: m.settings, materials: m.materials, projects: m.projects, warehouses: m.warehouses,
    locations: m.locations, people: m.people, isAdmin: true, batches,
  }), [m, batches])

  const changed = async () => {
    await Promise.all([reload(), masters.reload()])
  }

  const cancel = async (r: OpeningRow) => {
    setBusy(true)
    setCancelError(null)
    try {
      await cancelMovement(r.movement.id)
      message.success(`Đã huỷ dòng tồn đầu ${r.material?.code ?? ''}`.trim())
      setCancelling(null)
      await changed()
    } catch (e) {
      setCancelError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const columns: ColumnsType<OpeningRow> = [
    { title: 'Mã', key: 'code', render: (_v, r) => r.material?.code ?? MISSING },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.material?.name} /> },
    { title: 'Kho / Vị trí', key: 'place', render: (_v, r) => r.place },
    { title: 'Lô', key: 'batch', render: (_v, r) => r.batch?.batchNo ?? MISSING },
    { title: 'NSX', key: 'mfg', align: 'center', render: (_v, r) => formatDay(r.batch?.mfgDate ?? null) },
    { title: 'HSD', key: 'expiry', align: 'center', render: (_v, r) => formatDay(r.batch?.expiryDate ?? null) },
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_v, r) => `${formatQty(r.movement.qty)} ${r.material?.unit ?? ''}`.trim() },
    ...(writer ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 110,
      render: (_v: unknown, r: OpeningRow) => (
        <Space size={4}>
          <IconAction verb="edit" label="Sửa số lượng" disabled={busy} onClick={() => setEditing(r.movement)} />
          <IconAction
            verb="delete"
            label="Huỷ dòng tồn đầu"
            disabled={busy}
            onClick={() => {
              setCancelError(null)
              setCancelling(r)
            }}
          />
        </Space>
      ),
    }] : []),
  ]

  return (
    <VtPage
      title="Tồn đầu"
      facts={[
        { prefix: 'Ngày tồn đầu', value: formatDay(openingDate) },
        { value: COUNT.format(all.length), label: 'dòng' },
      ]}
      filterCount={(query.trim() === '' ? 0 : 1) + (warehouseId === null ? 0 : 1)}
      filterSummary={m?.warehouses.find((w) => w.id === warehouseId)?.name ?? 'Tất cả kho'}
      filters={(
        <>
          <Input
            aria-label="Tìm mã hoặc tên"
            placeholder="Tìm mã hoặc tên"
            prefix={<SearchOutlined aria-hidden />}
            allowClear
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 240 }}
          />
          <Select<string>
            aria-label="Kho"
            {...searchSelectProps}
            value={warehouseId ?? ALL}
            onChange={(v) => setWarehouseId(v === ALL ? null : v)}
            options={[{ value: ALL, label: 'Tất cả kho' }, ...(m?.warehouses ?? []).map((w) => ({ value: w.id, label: w.name }))]}
            style={{ width: 170 }}
          />
        </>
      )}
      actions={(
        <>
          {writer && openingDate !== null && importCtx !== null && (
            <VtImportFlow spec={openingSpec} ctx={importCtx} primary={false} onDone={() => void changed()} />
          )}
          <ExportButton section="TonDau" disabled={rows.length === 0} build={() => exportRows(rows)} />
          {writer && openingDate !== null && <Button type="primary" onClick={() => setEditing(null)}>Thêm tồn đầu</Button>}
        </>
      )}
    >
      {writer && m !== null && openingDate === null && (
        <Alert type="warning" showIcon message="Chưa đặt Ngày tồn đầu ở Cấu hình" />
      )}
      {(loadError ?? masters.error?.message ?? null) !== null && (
        <Alert type="error" showIcon message="Không tải được tồn đầu" description={loadError ?? masters.error?.message} />
      )}
      <Table<OpeningRow>
        rowKey={(r) => r.movement.id}
        loading={movements === null && loadError === null}
        dataSource={rows}
        columns={columns}
        pagination={pagination}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: loadingEmpty(movements === null && loadError === null, <EmptyState title="Chưa có tồn đầu" />) }}
      />
      {editing !== undefined && m !== null && (
        <OpeningDialog
          key={editing?.id ?? 'new'}
          row={editing}
          materials={m.materials}
          warehouses={m.warehouses}
          locations={m.locations}
          batches={batches}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setEditing(undefined)
            await changed()
          }}
        />
      )}
      <ConsequenceModal
        open={cancelling !== null}
        tone="danger"
        title={`Huỷ dòng tồn đầu ${cancelling?.material?.code ?? ''}?`}
        consequences={cancelling === null ? [] : [
          `Tồn tại ${cancelling.place} giảm ${formatQty(cancelling.movement.qty)} ${cancelling.material?.unit ?? ''}`.trim(),
          'Không huỷ được khi lượng này đã cấp phát hoặc chuyển đi',
        ]}
        okText="Huỷ dòng"
        cancelText="Đóng"
        confirmLoading={busy}
        error={cancelError}
        onCancel={() => !busy && setCancelling(null)}
        onOk={() => cancelling && void cancel(cancelling)}
      />
    </VtPage>
  )
}

/** The rows the filters show (final review I-2), as TonDau_<date>.xlsx. */
async function exportRows(rows: OpeningRow[]): Promise<Blob> {
  const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
  const day = (d: DayKey | null) => vtDayCell(d)
  const columns: VtExportColumn<OpeningRow>[] = [
    { header: 'Mã VTTB', value: (r) => r.material?.code ?? null, width: 18 },
    { header: 'Tên TTTB', value: (r) => r.material?.name ?? null, width: 40 },
    { header: 'Kho / Vị trí', value: (r) => r.place, width: 24 },
    { header: 'Lô', value: (r) => r.batch?.batchNo ?? null, width: 16 },
    { header: 'NSX', value: (r) => day(r.batch?.mfgDate ?? null) },
    { header: 'HSD', value: (r) => day(r.batch?.expiryDate ?? null) },
    { header: 'Số lượng', value: (r) => r.movement.qty },
    { header: 'Đơn vị', value: (r) => r.material?.unit ?? null },
  ]
  return buildVtTableXlsx({ sheetName: 'Tồn đầu', title: 'Tồn đầu', columns, rows })
}
