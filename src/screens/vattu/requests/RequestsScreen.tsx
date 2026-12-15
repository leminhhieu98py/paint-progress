import { DownOutlined } from '@ant-design/icons'
import { Alert, App, Button, Checkbox, Dropdown, Input, Select, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useTypeScale } from '../../../components/typeScale'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { vtToday } from '../../../domain/vattu/dates'
import { LINE_STATUS_TONE, MISSING, PURCHASE_STATUS_LABEL, formatDay, formatQty } from '../../../domain/vattu/format'
import type { DayKey, PurchaseStatus, Request } from '../../../domain/vattu/types'
import { cancelRequestLine, updateRequestLines } from '../../../lib/vattuApi'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { VtLongText } from '../components/VtLongText'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import { VtTraceLink } from '../components/VtTraceLink'
import { compareVt } from '../components/vtCompare'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { DeliveriesDialog } from './DeliveriesDialog'
import { LineEditDialog, RequestEditDialog, YcxkDialog } from './LineDialogs'
import { RequestUpload } from './RequestUpload'
import {
  LINE_STATUSES, NO_FILTERS, buildLineRows, filterCount, filterLineRows, groupByRequest,
  projectLabel, type LineFilters, type LineRow, type RequestGroup,
} from './requestRows'
import { useRequestData } from './useRequestData'

const COUNT = new Intl.NumberFormat('vi-VN')
const PURCHASE_STATUSES: PurchaseStatus[] = ['requested', 'buying', 'shipping']

/** A table row: a line, or (grouped by phiếu) a phiếu holding its lines. */
type GroupRow = { key: string; group: RequestGroup; children: LineRow[] }
type TableRow = LineRow | GroupRow
const isGroup = (r: TableRow): r is GroupRow => 'group' in r

/** The lines a confirmation is about: closing them, or cancelling one. */
type Confirm = { kind: 'close'; rows: LineRow[] } | { kind: 'cancel'; row: LineRow }

/**
 * Đề xuất mua (VT-PDX): every request line in one table (PDX-4) -- its
 * phiếu, project, approver (C13), quantities, derived status (C6), lateness
 * (ALR-1), YCXK and where it was received and put away (C4) -- filtered as
 * the filters change, grouped by phiếu on demand, exported as shown.
 * Writers upload request documents (PDX-1..3) and work the lines: purchase
 * status and YCXK for a selection or a whole phiếu, close and reopen (B33),
 * edit, cancel a line nothing was delivered for. Every role reads a line's
 * deliveries; the admin edits or cancels one there (B17).
 */
export function RequestsScreen() {
  const { message } = App.useApp()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const { can, isAdmin } = useVtCan()
  const writer = can('request')
  const masters = useVtMasters()
  const { data, loading, error, reload } = useRequestData()
  const today = vtToday()

  const [filters, setFilters] = useState<LineFilters>(NO_FILTERS)
  // A Truy xuất link opens the list searched for its phiếu or YCXK number (`?q=`).
  const [searchParams] = useSearchParams()
  const [searchText, setSearchText] = useState(() => searchParams.get('q') ?? '')
  const search = useDebouncedValue(searchText)
  const [grouped, setGrouped] = useState(false)
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [editing, setEditing] = useState<LineRow | null>(null)
  const [editingRequest, setEditingRequest] = useState<Request | null>(null)
  const [ycxkFor, setYcxkFor] = useState<string[] | null>(null)
  const [deliveriesFor, setDeliveriesFor] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  /** Set synchronously: a fast double click writes once. */
  const running = useRef(false)

  const m = masters.data
  const rows = useMemo(
    () => (m === null || data === null ? [] : buildLineRows(data, m, today)),
    [m, data, today],
  )
  const applied = useMemo(() => ({ ...filters, search }), [filters, search])
  const shown = useMemo(() => filterLineRows(rows, applied), [rows, applied])
  const tableRows: TableRow[] = useMemo(
    () => (grouped ? groupByRequest(shown).map((g) => ({ key: g.key, group: g, children: g.rows })) : shown),
    [grouped, shown],
  )
  const pagination = useTablePagination(tableRows.length, JSON.stringify([applied, grouped]))
  const shownById = useMemo(() => new Map(shown.map((r) => [r.key, r])), [shown])
  // Only the lines still shown, and never a cancelled one, are acted on.
  const selected = selectedKeys.flatMap((k) => {
    const r = shownById.get(k)
    return r && !r.line.cancelled ? [r] : []
  })
  const selectedIds = selected.map((r) => r.key)
  const lateCount = shown.filter((r) => r.lateDays !== null).length

  const setFilter = (patch: Partial<LineFilters>) => setFilters((f) => ({ ...f, ...patch }))

  /** A write from the table: one at a time, its count said, the lists read again; a refusal as the server says it. */
  const run = async (write: () => Promise<string>, onError?: (message: string) => void): Promise<boolean> => {
    if (running.current) return false
    running.current = true
    setWorking(true)
    try {
      message.success(await write())
      await reload()
      return true
    } catch (e) {
      if (onError) onError((e as Error).message)
      else message.error((e as Error).message)
      return false
    } finally {
      running.current = false
      setWorking(false)
    }
  }

  const setStatus = (status: PurchaseStatus) => void run(async () => {
    const n = await updateRequestLines(selectedIds, { purchaseStatus: status })
    return `Đã cập nhật ${COUNT.format(n)} dòng`
  })

  const reopen = (ids: string[]) => void run(async () => {
    const n = await updateRequestLines(ids, { closed: false })
    return `Đã mở lại ${COUNT.format(n)} dòng`
  })

  const askConfirm = (c: Confirm) => {
    setConfirmError(null)
    setConfirm(c)
  }

  const confirmed = async () => {
    if (confirm === null) return
    const c = confirm
    const ok = await run(async () => {
      if (c.kind === 'close') {
        const n = await updateRequestLines(c.rows.map((r) => r.key), { closed: true })
        return `Đã đóng ${COUNT.format(n)} dòng`
      }
      await cancelRequestLine(c.row.key)
      return `Đã huỷ dòng ${c.row.material?.code ?? ''}`
    }, setConfirmError)
    if (ok) {
      setConfirm(null)
      if (c.kind === 'close') setSelectedKeys([])
    }
  }

  const requestOptions = useMemo(() => {
    const list = (data?.requests ?? []).filter((r) => filters.projectId === null || r.projectId === filters.projectId)
    return [...list]
      .sort((a, b) => b.requestDate.localeCompare(a.requestDate) || compareVt(a.number, b.number))
      .map((r) => ({ value: r.id, label: r.number, title: r.number }))
  }, [data, filters.projectId])

  const w = (px: number) => (phone ? '100%' : px)
  const filterBar = m !== null && (
    <>
      <div style={{ width: w(240) }}>
        <VtProjectSelect
          projects={m.projects}
          value={filters.projectId}
          onChange={(projectId) => setFilter({ projectId, requestId: null })}
          mode="filter"
          allowClear
        />
      </div>
      <Select
        aria-label="Phiếu"
        placeholder="Phiếu"
        {...searchSelectProps}
        {...fullOptions}
        allowClear
        style={{ width: w(220) }}
        value={filters.requestId}
        onChange={(id: string | undefined) => setFilter({ requestId: id ?? null })}
        options={requestOptions}
      />
      <Select
        aria-label="Trạng thái"
        placeholder="Trạng thái"
        {...searchSelectProps}
        {...fullOptions}
        allowClear
        style={{ width: w(190) }}
        value={filters.status}
        onChange={(status: LineFilters['status'] | undefined) => setFilter({ status: status ?? null })}
        options={LINE_STATUSES.map((s) => ({ value: s, label: s, title: s }))}
      />
      <Input
        aria-label="Tìm mã, tên vật tư, số phiếu, YCXK"
        placeholder="Mã, tên, số phiếu, YCXK"
        allowClear
        style={{ width: w(200) }}
        value={searchText}
        onChange={(e) => setSearchText(e.target.value)}
      />
      <PhoneRangePicker
        phone={phone}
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
      <Checkbox checked={filters.lateOnly} onChange={(e) => setFilter({ lateOnly: e.target.checked })}>
        Chỉ dòng trễ
      </Checkbox>
      <Select
        aria-label="Hiển thị"
        {...searchSelectProps}
        {...fullOptions}
        style={{ width: w(170) }}
        value={grouped ? 'group' : 'line'}
        onChange={(v: string) => setGrouped(v === 'group')}
        options={[{ value: 'line', label: 'Từng dòng' }, { value: 'group', label: 'Nhóm theo phiếu' }]}
      />
    </>
  )

  const lineCell = (render: (r: LineRow) => ReactNode, group?: (g: RequestGroup) => ReactNode) =>
    (_: unknown, r: TableRow) => (isGroup(r) ? group?.(r.group) ?? null : render(r))
  const text = (v: string | null) => v ?? MISSING
  // A phiếu number searches this list for it (final review I-4): no navigation, so no loop with Truy xuất.
  const numberCell = (number: string) => (
    <Button
      type="link"
      style={{ padding: 0, height: 'auto', whiteSpace: 'normal', textAlign: 'left' }}
      onClick={(e) => {
        e.stopPropagation()
        setSearchText(number)
      }}
    >
      {number}
    </Button>
  )

  const columns: ColumnsType<TableRow> = [
    {
      title: 'Số phiếu',
      key: 'number',
      fixed: phone ? 'left' : undefined,
      render: lineCell((r) => numberCell(r.request.number), (g) => numberCell(g.request.number)),
    },
    {
      title: 'Dự án',
      key: 'project',
      render: lineCell(
        (r) => (r.project === null ? text(null) : <VtTraceLink to={{ project: r.project.code }}>{projectLabel(r.project)}</VtTraceLink>),
        (g) => (g.project === null ? text(null) : <VtTraceLink to={{ project: g.project.code }}>{projectLabel(g.project)}</VtTraceLink>),
      ),
    },
    {
      title: 'Ngày đề xuất',
      key: 'date',
      align: 'center',
      render: lineCell((r) => formatDay(r.request.requestDate), (g) => formatDay(g.request.requestDate)),
    },
    {
      title: 'Người duyệt',
      key: 'approver',
      render: lineCell((r) => text(r.request.approverName), (g) => text(g.request.approverName)),
    },
    {
      title: 'Mã', key: 'code',
      render: lineCell((r) => (r.material === null ? text(null) : <VtTraceLink to={{ code: r.material.code }}>{r.material.code}</VtTraceLink>)),
    },
    {
      title: 'Tên',
      key: 'name',
      render: lineCell((r) => <VtLongText text={r.material?.name} />, (g) => `${COUNT.format(g.rows.length)} dòng`),
    },
    { title: 'ĐVT', key: 'unit', render: lineCell((r) => text(r.material?.unit ?? null)) },
    { title: 'SL đề xuất', key: 'qty', align: 'center', render: lineCell((r) => formatQty(r.line.qty)) },
    { title: 'Ngày cần hàng', key: 'needBy', align: 'center', render: lineCell((r) => formatDay(r.line.needBy)) },
    { title: 'Đã giao', key: 'delivered', align: 'center', render: lineCell((r) => formatQty(r.delivered)) },
    { title: 'Còn lại', key: 'remaining', align: 'center', render: lineCell((r) => formatQty(r.remaining)) },
    {
      title: 'Ngày giao gần nhất',
      key: 'last',
      align: 'center',
      render: lineCell((r) => formatDay(r.lastDeliveredOn)),
    },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: lineCell((r) => <StatusPill tone={LINE_STATUS_TONE[r.status]}>{r.status}</StatusPill>),
    },
    {
      title: 'Trễ',
      key: 'late',
      align: 'center',
      render: lineCell(
        (r) => (r.lateDays === null ? MISSING : <StatusPill tone="danger">{`${r.lateDays} ngày`}</StatusPill>),
        (g) => (g.lateCount === 0 ? null : `${COUNT.format(g.lateCount)} dòng trễ`),
      ),
    },
    { title: 'YCXK', key: 'ycxk', render: lineCell((r) => text(r.line.ycxkNo)) },
    { title: 'Kho nhận', key: 'receive', render: lineCell((r) => text(r.receiveWarehouses)) },
    { title: 'Vị trí lưu kho', key: 'places', render: lineCell((r) => text(r.places)) },
    { title: 'Ghi chú', key: 'note', render: lineCell((r) => text(r.line.note), (g) => text(g.request.note)) },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      render: lineCell(
        (r) => (
          <Space size={space.xs}>
            <IconAction verb="open" label="Lần giao hàng" onClick={() => setDeliveriesFor(r.key)} />
            {writer && !r.line.cancelled && (
              <IconAction verb="edit" label="Sửa dòng" onClick={() => setEditing(r)} />
            )}
            {writer && !r.line.cancelled && !r.line.closed && (
              <IconAction verb="close" label="Đóng dòng" onClick={() => askConfirm({ kind: 'close', rows: [r] })} />
            )}
            {writer && !r.line.cancelled && r.line.closed && (
              <IconAction verb="unhide" label="Mở lại dòng" disabled={working} onClick={() => reopen([r.key])} />
            )}
            {writer && !r.line.cancelled && r.deliveries.length === 0 && r.delivered === 0 && (
              <IconAction verb="delete" label="Huỷ dòng" danger onClick={() => askConfirm({ kind: 'cancel', row: r })} />
            )}
          </Space>
        ),
        (g) => (writer ? <IconAction verb="edit" label="Sửa phiếu" onClick={() => setEditingRequest(g.request)} /> : null),
      ),
    },
  ]

  const exportRows = () => exportTable(shown)
  const deliveriesRow = deliveriesFor === null ? null : rows.find((r) => r.key === deliveriesFor) ?? null
  const loadError = error ?? masters.error?.message ?? null

  return (
    <VtPage
      title="Đề xuất mua"
      facts={[
        { value: COUNT.format(shown.length), label: 'dòng' },
        ...(lateCount > 0 ? [{ value: COUNT.format(lateCount), label: 'dòng trễ', tone: 'warning' as const }] : []),
      ]}
      actions={(
        <>
          {writer && !phone && m !== null && data !== null && (
            <RequestUpload data={data} masters={m} isAdmin={isAdmin} onSaved={reload} />
          )}
          <ExportButton section="DeXuat" build={exportRows} disabled={shown.length === 0} />
        </>
      )}
      filters={filterBar || undefined}
      filterSummary={filters.projectId === null ? 'Tất cả dự án' : projectLabel(m?.projects.find((p) => p.id === filters.projectId) ?? null) ?? 'Bộ lọc'}
      filterCount={filterCount(applied) + (grouped ? 1 : 0)}
    >
      {/* A phone's action row holds the filters: the upload gets a row of its own, full width. */}
      {writer && phone && m !== null && data !== null && (
        <RequestUpload data={data} masters={m} isAdmin={isAdmin} block onSaved={reload} />
      )}
      {loadError !== null && <Alert type="error" showIcon message={loadError} />}
      {writer && selected.length > 0 && (
        <div
          role="toolbar"
          aria-label="Thao tác với dòng đã chọn"
          style={{ display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap' }}
        >
          <span style={type.bodyStrong}>{`Đã chọn ${COUNT.format(selected.length)} dòng`}</span>
          <Dropdown
            trigger={['click']}
            disabled={working}
            menu={{
              items: PURCHASE_STATUSES.map((s) => ({ key: s, label: PURCHASE_STATUS_LABEL[s] })),
              onClick: ({ key }) => setStatus(key as PurchaseStatus),
            }}
          >
            <Button aria-label="Đặt trạng thái">
              Đặt trạng thái <DownOutlined aria-hidden />
            </Button>
          </Dropdown>
          <Button disabled={working} onClick={() => setYcxkFor(selectedIds)}>Nhập số YCXK</Button>
          <Button
            disabled={working || selected.every((r) => r.line.closed)}
            onClick={() => askConfirm({ kind: 'close', rows: selected.filter((r) => !r.line.closed) })}
          >
            Đóng dòng
          </Button>
          <Button
            disabled={working || !selected.some((r) => r.line.closed)}
            onClick={() => reopen(selected.filter((r) => r.line.closed).map((r) => r.key))}
          >
            Mở lại dòng
          </Button>
          <IconAction verb="deselect" label="Bỏ chọn" onClick={() => setSelectedKeys([])} />
        </div>
      )}
      <SectionCard bodyPadding={0}>
        <Table<TableRow>
          rowKey="key"
          loading={loading || masters.loading}
          dataSource={tableRows}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          // Remounted when grouping changes, so the phiếu open with their lines.
          key={grouped ? 'group' : 'line'}
          expandable={grouped ? { defaultExpandAllRows: true } : undefined}
          rowSelection={writer ? {
            selectedRowKeys: selectedKeys,
            // A phiếu's box ticks its lines: the whole phiếu is set at once.
            checkStrictly: false,
            onChange: (keys) => setSelectedKeys(keys.map(String)),
            getCheckboxProps: (r) => ({ disabled: !isGroup(r) && r.line.cancelled }),
          } : undefined}
          locale={{ emptyText: loadingEmpty(loading || masters.loading, <EmptyState title={rows.length === 0 ? 'Chưa có phiếu đề xuất' : 'Không có dòng phù hợp'} />) }}
        />
      </SectionCard>

      {editing !== null && (
        <LineEditDialog key={editing.key} row={editing} onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {editingRequest !== null && (
        <RequestEditDialog
          key={editingRequest.id}
          request={editingRequest}
          onClose={() => setEditingRequest(null)}
          onSaved={reload}
        />
      )}
      {ycxkFor !== null && <YcxkDialog ids={ycxkFor} onClose={() => setYcxkFor(null)} onSaved={reload} />}
      {deliveriesRow !== null && m !== null && (
        <DeliveriesDialog
          row={deliveriesRow}
          isAdmin={isAdmin}
          warehouses={m.warehouses}
          today={today}
          onClose={() => setDeliveriesFor(null)}
          onChanged={reload}
        />
      )}
      <ConsequenceModal
        open={confirm !== null}
        tone={confirm?.kind === 'cancel' ? 'danger' : 'warn'}
        icon={confirm?.kind === 'close' ? 'lock' : undefined}
        title={confirm === null ? '' : confirm.kind === 'close'
          ? `Đóng ${COUNT.format(confirm.rows.length)} dòng?`
          : `Huỷ dòng ${confirm.row.material?.code ?? ''}?`}
        items={(confirm === null ? [] : confirm.kind === 'close' ? confirm.rows : [confirm.row]).map((r) => ({
          label: `${r.material?.code ?? ''} · ${r.material?.name ?? ''}`,
          meta: `${r.request.number} · còn ${formatQty(r.remaining)} ${r.material?.unit ?? ''}`,
        }))}
        consequences={confirm?.kind === 'cancel'
          ? ['Dòng chuyển sang Huỷ, không nhận hàng được nữa', 'Nhập lại phiếu có mã này sẽ mở lại dòng']
          : ['Dòng chưa giao đủ chuyển sang Giao thiếu (đóng)', 'Không nhận hàng cho dòng đã đóng', 'Mở lại dòng được khi cần']}
        okText={confirm?.kind === 'cancel' ? 'Huỷ dòng' : 'Đóng dòng'}
        confirmLoading={working}
        error={confirmError}
        onOk={() => void confirmed()}
        onCancel={() => !working && setConfirm(null)}
      />
    </VtPage>
  )
}

/** The rows the table shows, as Excel (VT-XLS): the table's columns without the actions. */
async function exportTable(rows: LineRow[]): Promise<Blob> {
  const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
  const day = (d: DayKey | null) => vtDayCell(d)
  const columns: VtExportColumn<LineRow>[] = [
    { header: 'Số phiếu', value: (r) => r.request.number, width: 30 },
    { header: 'Dự án', value: (r) => projectLabel(r.project), width: 30 },
    { header: 'Ngày đề xuất', value: (r) => day(r.request.requestDate) },
    { header: 'Người duyệt', value: (r) => r.request.approverName, width: 20 },
    { header: 'Mã', value: (r) => r.material?.code ?? null, width: 18 },
    { header: 'Tên', value: (r) => r.material?.name ?? null, width: 36 },
    { header: 'ĐVT', value: (r) => r.material?.unit ?? null },
    { header: 'SL đề xuất', value: (r) => r.line.qty },
    { header: 'Ngày cần hàng', value: (r) => day(r.line.needBy) },
    { header: 'Đã giao', value: (r) => r.delivered },
    { header: 'Còn lại', value: (r) => r.remaining },
    { header: 'Ngày giao gần nhất', value: (r) => day(r.lastDeliveredOn) },
    { header: 'Trạng thái', value: (r) => r.status, width: 20 },
    { header: 'Trễ (ngày)', value: (r) => r.lateDays },
    { header: 'YCXK', value: (r) => r.line.ycxkNo },
    { header: 'Kho nhận', value: (r) => r.receiveWarehouses, width: 24 },
    { header: 'Vị trí lưu kho', value: (r) => r.places, width: 24 },
    { header: 'Ghi chú', value: (r) => r.line.note, width: 30 },
  ]
  return buildVtTableXlsx({ sheetName: 'Đề xuất mua', title: 'Đề xuất mua', columns, rows })
}
