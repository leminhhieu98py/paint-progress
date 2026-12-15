import { SearchOutlined } from '@ant-design/icons'
import { Alert, Button, Input, Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { NameWithCode } from '../../../components/NameWithCode'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { vtToday } from '../../../domain/vattu/dates'
import { formatDay, formatMoney, formatPct, MISSING, PROJECT_STATUS_LABEL } from '../../../domain/vattu/format'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import { PHASE_LABEL } from '../../../domain/vattu/phase'
import type { ProjectFigures, ProjectPhase, VtProject } from '../../../domain/vattu/types'
import { listLineProgress, listProjectFigures, listRequestLines, listRequests } from '../../../lib/vattuApi'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { VtImportFlow } from '../components/VtImportFlow'
import { VtPage } from '../components/VtPage'
import { VtTraceLink } from '../components/VtTraceLink'
import { projectsSpec } from '../imports/projectsImport'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { ProjectDialog } from './ProjectDialog'
import {
  buildProjectRows, DEFAULT_PROJECT_FILTERS, lateLinesByProject, managerOptions, PHASE_TONE, phaseText, projectExportColumns,
  type ProjectRowView, type ProjectStatusFilter,
} from './projectRows'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL = '__all__'

const STATUS_OPTIONS: Array<{ value: ProjectStatusFilter; label: string }> = [
  { value: 'active', label: PROJECT_STATUS_LABEL.true },
  { value: 'inactive', label: PROJECT_STATUS_LABEL.false },
  { value: 'all', label: 'Tất cả trạng thái' },
]

const PHASES: ProjectPhase[] = ['upcoming', 'ongoing', 'done']

/** The figures and late lines of every project, read together. */
interface ProjectData {
  figures: ProjectFigures[]
  late: Map<string, number>
}

async function readProjectData(): Promise<ProjectData> {
  const [figures, requests, lines, progress] = await Promise.all([
    listProjectFigures(), listRequests(), listRequestLines(), listLineProgress(),
  ])
  return { figures, late: lateLinesByProject(requests, lines, new Map(progress.map((p) => [p.lineId, p])), vtToday()) }
}

/**
 * Dự án (VT-PRJ): every project with Giám sát trưởng, dates, phase (C1),
 * status and its figures as values -- budget, requested, delivered, issued,
 * % used -- and its late lines; filtered by code/name, Trạng thái (Đang hoạt
 * động by default), Giai đoạn and Giám sát trưởng (B40). The admin adds a
 * project, edits its Giám sát trưởng, dates and status, and imports the
 * project list; everybody exports the filtered table.
 */
export function VtProjectsScreen() {
  const { can } = useVtCan()
  const admin = can('projects')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const masters = useVtMasters()
  const [data, setData] = useState<ProjectData | null>(null)
  const [dataError, setDataError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [searchText, setSearchText] = useState('')
  const search = useDebouncedValue(searchText)
  const [status, setStatus] = useState<ProjectStatusFilter>(DEFAULT_PROJECT_FILTERS.status)
  const [phase, setPhase] = useState<ProjectPhase | null>(null)
  const [manager, setManager] = useState<string | null>(null)
  // undefined: no dialog; null: a new project.
  const [editing, setEditing] = useState<VtProject | null | undefined>(undefined)

  useEffect(() => {
    let live = true
    readProjectData().then(
      (d) => {
        if (!live) return
        setData(d)
        setDataError(null)
      },
      (e: unknown) => { if (live) setDataError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [version])

  const projects = useMemo(() => masters.data?.projects ?? [], [masters.data])
  const filters = useMemo(() => ({ search, status, phase, manager }), [search, status, phase, manager])
  const rows = useMemo(() => buildProjectRows({
    projects,
    figures: data?.figures ?? [],
    materials: masters.data?.materials ?? [],
    late: data?.late ?? new Map(),
    filters,
  }), [projects, data, masters.data, filters])
  const pagination = useTablePagination(rows.length, JSON.stringify(filters))
  const unpriced = new Set(rows.flatMap((r) => r.unpriced)).size
  const managers = useMemo(() => managerOptions(projects), [projects])

  const importCtx = useMemo<VtImportContext | null>(() => (masters.data === null ? null : {
    today: vtToday(),
    settings: masters.data.settings,
    materials: masters.data.materials,
    projects: masters.data.projects,
    warehouses: masters.data.warehouses,
    locations: masters.data.locations,
    people: masters.data.people,
    isAdmin: true,
  }), [masters.data])

  /** After a write the masters hold the projects; the figures are read again with them. */
  const changed = () => {
    void masters.reload()
    setVersion((v) => v + 1)
  }

  // Figures still loading read as "-", never as a 0 nobody counted.
  const value = (n: number) => (data === null ? MISSING : formatMoney(n))
  const columns: ColumnsType<ProjectRowView> = [
    {
      title: 'Dự án',
      key: 'project',
      fixed: phone ? 'left' : undefined,
      render: (_v, r) => (
        <VtTraceLink to={{ project: r.project.code }}><NameWithCode name={r.project.name} code={r.project.code} /></VtTraceLink>
      ),
    },
    { title: 'Giám sát trưởng', key: 'manager', render: (_v, r) => r.project.manager ?? MISSING },
    { title: 'Ngày bắt đầu', key: 'start', align: 'center', render: (_v, r) => formatDay(r.project.startDate) },
    { title: 'Ngày kết thúc', key: 'end', align: 'center', render: (_v, r) => formatDay(r.project.endDate) },
    {
      title: 'Giai đoạn',
      key: 'phase',
      align: 'center',
      render: (_v, r) => (r.project.phase === null
        ? MISSING
        : <StatusPill tone={PHASE_TONE[r.project.phase]}>{phaseText(r.project)}</StatusPill>),
    },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, r) => (r.project.active
        ? <StatusPill tone="ok">{PROJECT_STATUS_LABEL.true}</StatusPill>
        : <StatusPill tone="off">{PROJECT_STATUS_LABEL.false}</StatusPill>),
    },
    // A budget worth 0 is no budget (B38).
    { title: 'Budget (VND)', key: 'budget', align: 'center', render: (_v, r) => (r.budget === 0 ? MISSING : value(r.budget)) },
    { title: 'Đã đề xuất (VND)', key: 'requested', align: 'center', render: (_v, r) => value(r.requested) },
    { title: 'Đã giao (VND)', key: 'delivered', align: 'center', render: (_v, r) => value(r.delivered) },
    { title: 'Đã cấp phát (VND)', key: 'issued', align: 'center', render: (_v, r) => value(r.issued) },
    { title: '% sử dụng', key: 'pct', align: 'center', render: (_v, r) => formatPct(r.pctUsed) },
    {
      title: 'Dòng trễ',
      key: 'late',
      align: 'center',
      render: (_v, r) => (data === null
        ? MISSING
        : r.lateLines > 0 ? <StatusPill tone="danger">{COUNT.format(r.lateLines)}</StatusPill> : '0'),
    },
    ...(admin ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 90,
      render: (_v: unknown, r: ProjectRowView) => (
        <IconAction verb="edit" label="Sửa dự án" onClick={() => setEditing(r.project)} />
      ),
    }] : []),
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const filterCount = (search.trim() === '' ? 0 : 1) + (status === DEFAULT_PROJECT_FILTERS.status ? 0 : 1)
    + (phase === null ? 0 : 1) + (manager === null ? 0 : 1)
  const filterSummary = [
    STATUS_OPTIONS.find((o) => o.value === status)?.label ?? '',
    phase === null ? 'Tất cả giai đoạn' : PHASE_LABEL[phase],
  ].join(' · ')

  return (
    <VtPage
      title="Dự án"
      facts={[
        { value: COUNT.format(rows.length), label: 'dự án' },
        ...(unpriced > 0
          ? [{ value: COUNT.format(unpriced), label: 'mã chưa có đơn giá', tone: 'warning' as const, info: 'Giá trị không tính các mã này' }]
          : []),
      ]}
      filterCount={filterCount}
      filterSummary={filterSummary}
      filters={(
        <>
          <Input
            aria-label="Tìm mã hoặc tên dự án"
            placeholder="Tìm mã hoặc tên dự án"
            prefix={<SearchOutlined aria-hidden />}
            allowClear
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ width: w(240) }}
          />
          <Select<ProjectStatusFilter>
            aria-label="Trạng thái"
            {...searchSelectProps}
            value={status}
            onChange={setStatus}
            options={STATUS_OPTIONS}
            style={{ width: w(190) }}
          />
          <Select<string>
            aria-label="Giai đoạn"
            {...searchSelectProps}
            value={phase ?? ALL}
            onChange={(v) => setPhase(v === ALL ? null : (v as ProjectPhase))}
            options={[{ value: ALL, label: 'Tất cả giai đoạn' }, ...PHASES.map((p) => ({ value: p, label: PHASE_LABEL[p] }))]}
            style={{ width: w(180) }}
          />
          <Select<string>
            aria-label="Giám sát trưởng"
            {...searchSelectProps}
            {...fullOptions}
            value={manager ?? ALL}
            onChange={(v) => setManager(v === ALL ? null : v)}
            options={[{ value: ALL, label: 'Tất cả giám sát trưởng' }, ...managers.map((m) => ({ value: m, label: m, title: m }))]}
            style={{ width: w(220) }}
          />
        </>
      )}
      actions={(
        <>
          {admin && importCtx !== null && (
            <VtImportFlow spec={projectsSpec} ctx={importCtx} primary={false} onDone={changed} />
          )}
          {admin && <Button type="primary" onClick={() => setEditing(null)}>Thêm dự án</Button>}
          <ExportButton
            section="DuAn"
            disabled={rows.length === 0}
            build={async () => {
              const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
              return buildVtTableXlsx({ sheetName: 'Dự án', title: 'Dự án', columns: projectExportColumns(vtDayCell), rows })
            }}
          />
        </>
      )}
    >
      {masters.error !== null && masters.data === null
        ? <EmptyState tone="error" title="Không tải được dự án" description={masters.error.message} />
        : (
          <>
            {dataError !== null && <Alert type="error" showIcon message="Không tải được số liệu dự án" description={dataError} />}
            <SectionCard bodyPadding={0}>
              <Table<ProjectRowView>
                rowKey={(r) => r.project.id}
                loading={masters.loading && masters.data === null}
                dataSource={rows}
                columns={columns}
                pagination={pagination}
                scroll={{ x: 'max-content' }}
                locale={{ emptyText: loadingEmpty(masters.loading && masters.data === null, <EmptyState title="Không có dự án nào" />) }}
              />
            </SectionCard>
          </>
        )}
      {editing !== undefined && (
        <ProjectDialog
          key={editing?.id ?? 'new'}
          project={editing}
          projects={projects}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined)
            changed()
          }}
        />
      )}
    </VtPage>
  )
}
