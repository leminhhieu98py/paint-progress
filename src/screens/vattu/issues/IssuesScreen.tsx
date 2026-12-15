import { Alert, App, Button, Input, Select, Space, Table, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { APP_BASE_PATH } from '../../../config'
import { formatDay, formatQty, GROUP_LABEL, MISSING } from '../../../domain/vattu/format'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import type { IssueHistoryIssue } from '../../../domain/vattu/imports/types'
import { MATERIAL_GROUPS, type Issue, type MaterialGroup } from '../../../domain/vattu/types'
import { formatDateTimeVN } from '../../../lib/format'
import { cancelIssue, type VtImportResult } from '../../../lib/vattuApi'
import type { VtExportColumn } from '../../../lib/vattu/export'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { VtImportFlow } from '../components/VtImportFlow'
import { VtLongText } from '../components/VtLongText'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import { VtTraceLink } from '../components/VtTraceLink'
import { importContext } from '../imports/importContext'
import { issueHistorySpec } from '../imports/issueHistoryImport'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import {
  buildIssueRows, filterCount, filterIssueRows, NO_FILTERS, personNames, type IssueFilters, type IssueRow, type PersonRole,
} from './issueRows'
import { useIssueList } from './useIssueData'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL_GROUPS = '__all__'
const PEOPLE: Array<{ role: PersonRole; label: string }> = [
  { role: 'requester', label: 'Người đề nghị' },
  { role: 'issuer', label: 'Người cấp' },
  { role: 'receiver', label: 'Người nhận' },
]

/**
 * Cấp phát (VT-ISS, ISS-5): every issued line in one table -- one row per
 * line, its project, material or asset (Mã quản lý), where it was taken
 * from, its batch, the workshop stock before and after, the people, the
 * usage place, and whether it is outside the budget or its issue was
 * edited ("Đã sửa") or cancelled ("Đã huỷ") -- filtered as the filters
 * change, exported as shown. Writers open the form; the admin edits or
 * cancels an issue with a reason (ISS-4) and imports Linh's issue history.
 */
export function IssuesScreen() {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const { can, isAdmin } = useVtCan()
  const masters = useVtMasters()
  const { data, loading, error, reload } = useIssueList()
  const m = masters.data

  const [filters, setFilters] = useState<IssueFilters>(NO_FILTERS)
  const [searchText, setSearchText] = useState('')
  const search = useDebouncedValue(searchText)
  const [cancelling, setCancelling] = useState<Issue | null>(null)
  const [reason, setReason] = useState('')
  const [cancelError, setCancelError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  /** Set synchronously: a fast double click cancels once. */
  const running = useRef(false)
  const [importCtx, setImportCtx] = useState<VtImportContext | null>(null)

  useEffect(() => {
    // The history import parses against Nhân lực too: read for the admin only.
    if (!isAdmin || m === null) return
    let live = true
    importContext(m, true, ['issue_history']).then(
      (ctx) => { if (live) setImportCtx(ctx) },
      () => { if (live) setImportCtx(null) },
    )
    return () => {
      live = false
    }
  }, [isAdmin, m])

  const rows = useMemo(() => (m === null || data === null ? [] : buildIssueRows(data, m)), [m, data])
  const applied = useMemo(() => ({ ...filters, search }), [filters, search])
  const shown = useMemo(() => filterIssueRows(rows, applied), [rows, applied])
  const pagination = useTablePagination(shown.length, JSON.stringify(applied))
  const issueCount = new Set(shown.map((r) => r.issue.id)).size
  const setFilter = (patch: Partial<IssueFilters>) => setFilters((f) => ({ ...f, ...patch }))

  const askCancel = (issue: Issue) => {
    setReason('')
    setCancelError(null)
    setCancelling(issue)
  }

  const confirmCancel = async () => {
    if (cancelling === null || running.current) return
    if (reason.trim() === '') {
      setCancelError('Cần nhập lý do huỷ')
      return
    }
    running.current = true
    setWorking(true)
    setCancelError(null)
    try {
      await cancelIssue(cancelling.id, reason.trim())
      message.success(`Đã huỷ phiếu cấp phát ngày ${formatDay(cancelling.issuedOn)}`)
      setCancelling(null)
      await reload()
    } catch (e) {
      setCancelError((e as Error).message)
    } finally {
      running.current = false
      setWorking(false)
    }
  }

  const w = (px: number) => (phone ? '100%' : px)
  const filterBar = m !== null && (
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
      <Input
        aria-label="Tìm mã, tên, mã quản lý"
        placeholder="Mã, tên, mã quản lý"
        allowClear
        style={{ width: w(220) }}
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
      {PEOPLE.map(({ role, label }) => (
        <Select
          key={role}
          aria-label={label}
          placeholder={label}
          {...searchSelectProps}
          {...fullOptions}
          allowClear
          style={{ width: w(180) }}
          value={filters[role]}
          onChange={(name: string | undefined) => setFilter({ [role]: name ?? null })}
          options={personNames(data?.issues ?? [], role).map((n) => ({ value: n, label: n, title: n }))}
        />
      ))}
      <Select
        aria-label="Vị trí sử dụng"
        placeholder="Vị trí sử dụng"
        {...searchSelectProps}
        {...fullOptions}
        allowClear
        style={{ width: w(180) }}
        value={filters.usageLocationId}
        onChange={(id: string | undefined) => setFilter({ usageLocationId: id ?? null })}
        options={m.usageLocations.map((u) => ({ value: u.id, label: u.name, title: u.name }))}
      />
      <Select<string>
        aria-label="Nhóm"
        {...searchSelectProps}
        {...fullOptions}
        style={{ width: w(160) }}
        value={filters.group ?? ALL_GROUPS}
        onChange={(v) => setFilter({ group: v === ALL_GROUPS ? null : (v as MaterialGroup) })}
        options={[{ value: ALL_GROUPS, label: 'Tất cả nhóm' }, ...MATERIAL_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))]}
      />
    </>
  )

  const text = (v: string | null) => v ?? MISSING
  const columns: ColumnsType<IssueRow> = [
    {
      title: 'Ngày cấp phát',
      key: 'day',
      align: 'center',
      fixed: phone ? 'left' : undefined,
      render: (_v, r) => formatDay(r.issue.issuedOn),
    },
    {
      title: 'Dự án', key: 'project',
      render: (_v, r) => (r.project === null ? text(r.projectLabel) : <VtTraceLink to={{ project: r.project.code }}>{r.projectLabel}</VtTraceLink>),
    },
    { title: 'Mã', key: 'code', render: (_v, r) => (r.code === null ? text(null) : <VtTraceLink to={{ code: r.code }}>{r.code}</VtTraceLink>) },
    { title: 'Tên', key: 'name', render: (_v, r) => <VtLongText text={r.name} /> },
    { title: 'ĐVT', key: 'unit', render: (_v, r) => text(r.unit) },
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_v, r) => formatQty(r.line.qty) },
    { title: 'Lấy từ', key: 'place', render: (_v, r) => text(r.place) },
    {
      title: 'Lô / Mã quản lý', key: 'lot',
      render: (_v, r) => {
        if (r.asset !== null && r.batch === null) return <VtTraceLink to={{ asset: r.asset.mgmtCode }}>{r.lot}</VtTraceLink>
        if (r.batch !== null && r.material !== null) {
          return <VtTraceLink to={{ code: r.material.code, batch: r.batch.batchNo }}>{r.lot}</VtTraceLink>
        }
        return text(r.lot)
      },
    },
    { title: 'Tồn trước', key: 'before', align: 'center', render: (_v, r) => formatQty(r.line.stockBefore) },
    { title: 'Tồn sau', key: 'after', align: 'center', render: (_v, r) => formatQty(r.line.stockAfter) },
    ...PEOPLE.map(({ role, label }) => ({
      title: label,
      key: role,
      render: (_v: unknown, r: IssueRow) => text(r.issue[role]?.name ?? null),
    })),
    { title: 'Vị trí sử dụng', key: 'usage', render: (_v, r) => text(r.issue.usageLocationName) },
    { title: 'Ghi chú', key: 'note', render: (_v, r) => text(r.issue.note) },
    // Who recorded the issue and when (final review M-1).
    { title: 'Người ghi', key: 'createdBy', render: (_v, r) => text(r.issue.createdByName) },
    { title: 'Ghi lúc', key: 'createdAt', align: 'center', render: (_v, r) => formatDateTimeVN(r.issue.createdAt) || MISSING },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, r) => {
        const pills = [
          r.status === 'Đã huỷ' && (
            <Tooltip key="c" title={r.issue.cancelReason === null ? undefined : `Lý do huỷ: ${r.issue.cancelReason}`}>
              <span><StatusPill tone="off">Đã huỷ</StatusPill></span>
            </Tooltip>
          ),
          r.status === 'Đã sửa' && <StatusPill key="e" tone="info">Đã sửa</StatusPill>,
          r.line.outsideBudget && <StatusPill key="o" tone="slate">Ngoài budget</StatusPill>,
          r.line.expiredConfirmed && <StatusPill key="x" tone="danger">Lô hết hạn</StatusPill>,
        ].filter(Boolean)
        return pills.length === 0 ? MISSING : <Space size={space.xs} wrap>{pills}</Space>
      },
    },
    ...(can('issueEdit') ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      render: (_v: unknown, r: IssueRow) => (r.issue.cancelled ? null : (
        <Space size={space.xs}>
          <IconAction
            verb="edit"
            label="Sửa phiếu"
            onClick={() => navigate(`${APP_BASE_PATH}/vat-tu/cap-phat/${r.issue.id}/sua`)}
          />
          <IconAction verb="delete" label="Huỷ phiếu" danger disabled={working} onClick={() => askCancel(r.issue)} />
        </Space>
      )),
    }] : []),
  ]

  const cancelRows = cancelling === null ? [] : rows.filter((r) => r.issue.id === cancelling.id)
  const loadError = error ?? masters.error?.message ?? null
  const projectName = filters.projectId === null ? null : m?.projects.find((p) => p.id === filters.projectId) ?? null

  return (
    <VtPage
      title="Cấp phát"
      facts={[
        { value: COUNT.format(shown.length), label: 'dòng' },
        { value: COUNT.format(issueCount), label: 'phiếu' },
      ]}
      actions={(
        <>
          {isAdmin && !phone && importCtx !== null && (
            <VtImportFlow<IssueHistoryIssue, VtImportResult>
              spec={issueHistorySpec}
              ctx={importCtx}
              primary={false}
              onDone={() => void reload()}
            />
          )}
          {can('issue') && (
            <Button type="primary" onClick={() => navigate(`${APP_BASE_PATH}/vat-tu/cap-phat/moi`)}>
              Tạo phiếu cấp phát
            </Button>
          )}
          <ExportButton section="CapPhat" build={() => exportTable(shown)} disabled={shown.length === 0} />
        </>
      )}
      filters={filterBar || undefined}
      filterSummary={projectName === null ? 'Tất cả dự án' : `${projectName.name} (${projectName.code})`}
      filterCount={filterCount(applied)}
    >
      {loadError !== null && <Alert type="error" showIcon message={loadError} />}
      <SectionCard bodyPadding={0}>
        <Table<IssueRow>
          rowKey="key"
          loading={loading || masters.loading}
          dataSource={shown}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          locale={{
            emptyText: loadingEmpty(loading || masters.loading, <EmptyState title={rows.length === 0 ? 'Chưa có phiếu cấp phát' : 'Không có dòng phù hợp'} />),
          }}
        />
      </SectionCard>
      <ConsequenceModal
        open={cancelling !== null}
        tone="danger"
        title={cancelling === null ? '' : `Huỷ phiếu cấp phát ngày ${formatDay(cancelling.issuedOn)}?`}
        description={(
          <Input
            aria-label="Lý do huỷ"
            placeholder="Lý do huỷ"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
        items={cancelRows.map((r) => ({
          label: [r.code, r.name].filter(Boolean).join(' · ') || MISSING,
          meta: [`${formatQty(r.line.qty)} ${r.unit ?? ''}`.trim(), r.asset?.mgmtCode ?? null].filter(Boolean).join(' · '),
        }))}
        consequences={[
          cancelling?.historical ? 'Phiếu lịch sử không làm đổi tồn kho' : 'Số lượng đã cấp được cộng lại vào tồn kho',
          ...(!cancelling?.historical && cancelRows.some((r) => r.line.assetId !== null) ? ['Tài sản đã cấp trở về kho đã xuất'] : []),
          'Phiếu vẫn ở danh sách với nhãn Đã huỷ',
        ]}
        okText="Huỷ phiếu"
        confirmLoading={working}
        error={cancelError}
        onOk={() => void confirmCancel()}
        onCancel={() => !working && setCancelling(null)}
      />
    </VtPage>
  )
}

/** The rows the table shows, as Excel (VT-XLS): the table's columns without the actions. */
async function exportTable(rows: IssueRow[]): Promise<Blob> {
  const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
  const status = (r: IssueRow) => [
    r.status, r.line.outsideBudget ? 'Ngoài budget' : null, r.line.expiredConfirmed ? 'Lô hết hạn' : null,
  ].filter(Boolean).join(', ') || null
  const columns: VtExportColumn<IssueRow>[] = [
    { header: 'Ngày cấp phát', value: (r) => vtDayCell(r.issue.issuedOn) },
    { header: 'Dự án', value: (r) => r.projectLabel, width: 30 },
    { header: 'Mã', value: (r) => r.code, width: 18 },
    { header: 'Tên', value: (r) => r.name, width: 36 },
    { header: 'ĐVT', value: (r) => r.unit },
    { header: 'Số lượng', value: (r) => r.line.qty },
    { header: 'Lấy từ', value: (r) => r.place, width: 24 },
    { header: 'Lô / Mã quản lý', value: (r) => r.lot, width: 26 },
    { header: 'Tồn trước', value: (r) => r.line.stockBefore },
    { header: 'Tồn sau', value: (r) => r.line.stockAfter },
    { header: 'Người đề nghị', value: (r) => r.issue.requester?.name ?? null, width: 22 },
    { header: 'Người cấp', value: (r) => r.issue.issuer?.name ?? null, width: 22 },
    { header: 'Người nhận', value: (r) => r.issue.receiver?.name ?? null, width: 22 },
    { header: 'Vị trí sử dụng', value: (r) => r.issue.usageLocationName, width: 20 },
    { header: 'Ghi chú', value: (r) => r.issue.note, width: 30 },
    { header: 'Người ghi', value: (r) => r.issue.createdByName, width: 22 },
    { header: 'Ghi lúc', value: (r) => formatDateTimeVN(r.issue.createdAt) || null, width: 18 },
    { header: 'Trạng thái', value: status, width: 24 },
    { header: 'Lý do huỷ', value: (r) => r.issue.cancelReason, width: 30 },
  ]
  return buildVtTableXlsx({ sheetName: 'Cấp phát', title: 'Cấp phát', columns, rows })
}
