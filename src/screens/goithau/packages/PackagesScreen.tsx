import { SearchOutlined } from '@ant-design/icons'
import { Alert, App, Button, Input, Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { formatDay } from '../../../domain/goithau/dates'
import { PACKAGE_STATUS_LABEL } from '../../../domain/goithau/format'
import { packageProgressById } from '../../../domain/goithau/progress'
import type { GtContractor, GtPackage } from '../../../domain/goithau/types'
import { listContractors } from '../../../lib/goithauApi/contractors'
import { deletePackage, listPackages, loadProgressInputs } from '../../../lib/goithauApi/packages'
import { MISSING, formatPercent } from '../../../lib/format'
import { listProjectNames } from '../../../lib/projectsApi'
import { matchesSearch } from '../../../lib/search'
import { useFieldPhone } from '../../gs/fieldSections'
import { GtPage } from '../components/GtPage'
import { GT_HREF } from '../gtSections'
import { useGtCan } from '../useGtCan'
import { PackageModal } from './PackageModal'

const COUNT = new Intl.NumberFormat('vi-VN')
const ALL = '__all__'

const STATUS_OPTIONS = [
  { value: ALL, label: 'Tất cả trạng thái' },
  ...(['active', 'done'] as const).map((s) => ({ value: s, label: PACKAGE_STATUS_LABEL[s] })),
]

/** «Tên (MÃ)», a project as every Gói thầu column and option names it (RLP-01). */
const projectText = (p: GtPackage) => `${p.projectName} (${p.projectCode})`

/** The distinct values of `key` among the rows, as Select options sorted by label. */
function optionsOf(rows: GtPackage[], key: (p: GtPackage) => string, label: (p: GtPackage) => string) {
  const seen = new Map<string, string>()
  for (const p of rows) if (!seen.has(key(p))) seen.set(key(p), label(p))
  return [...seen].map(([value, text]) => ({ value, label: text })).sort((a, b) => a.label.localeCompare(b.label, 'vi'))
}

/**
 * Gói thầu, the list (GT-PKG-1): every package the caller reads, filtered as
 * the filters change (FLT-02) by Dự án, Nhà thầu, Trạng thái and a search of
 * code and name; each row opens its package. The admin adds, edits and
 * deletes packages here (GT-PKG-2). A contractor with exactly one package
 * lands on it (GT-NAV-3). Options come from the rows: a contractor never
 * reads `projects`.
 */
export function PackagesScreen() {
  const { message } = App.useApp()
  const { role, can } = useGtCan()
  const admin = can('packageWrite')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const navigate = useNavigate()
  const [packages, setPackages] = useState<GtPackage[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [progress, setProgress] = useState<Map<string, number> | null>(null)
  const [contractors, setContractors] = useState<GtContractor[]>([])
  const [version, setVersion] = useState(0)
  const [searchText, setSearchText] = useState('')
  const search = useDebouncedValue(searchText)
  const [project, setProject] = useState<string>(ALL)
  const [contractor, setContractor] = useState<string>(ALL)
  const [status, setStatus] = useState<string>(ALL)
  // undefined: no dialog; null: a new package.
  const [editing, setEditing] = useState<GtPackage | null | undefined>(undefined)
  const [projects, setProjects] = useState<Array<{ id: string; name: string; code: string }>>([])
  const [deleting, setDeleting] = useState<GtPackage | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  useEffect(() => {
    let live = true
    listPackages().then(
      (rows) => {
        if (!live) return
        setPackages(rows)
        setLoadError(null)
        // Progress after the rows: the table shows "-" until it arrives, and if it never does.
        loadProgressInputs(rows.map((p) => p.id)).then(
          (inputs) => { if (live) setProgress(packageProgressById(inputs)) },
          () => { if (live) setProgress(null) },
        )
      },
      (e: unknown) => { if (live) setLoadError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [version])

  // The admin's dialog offers the contractors; nobody else reads them.
  useEffect(() => {
    if (!admin) return
    let live = true
    listContractors().then((rows) => { if (live) setContractors(rows) }, () => {})
    return () => {
      live = false
    }
  }, [admin, version])

  // The dialog's projects: active ones, and the package's own even when it is Ngưng.
  const editingProject = editing === undefined ? null : (editing?.projectId ?? undefined)
  useEffect(() => {
    if (editingProject === null) return
    let live = true
    listProjectNames({ activeOnly: true, includeId: editingProject }).then(
      (rows) => { if (live) setProjects(rows) },
      () => { if (live) setProjects([]) },
    )
    return () => {
      live = false
    }
  }, [editingProject])

  const all = useMemo(() => packages ?? [], [packages])
  const filters = useMemo(() => ({ search, project, contractor, status }), [search, project, contractor, status])
  const rows = useMemo(() => all.filter((p) => (
    (filters.project === ALL || p.projectId === filters.project)
    && (filters.contractor === ALL || p.contractorId === filters.contractor)
    && (filters.status === ALL || p.status === filters.status)
    && (filters.search.trim() === '' || matchesSearch(`${p.code} ${p.name}`, filters.search))
  )), [all, filters])
  const pagination = useTablePagination(rows.length, JSON.stringify(filters))
  const projectOptions = useMemo(() => optionsOf(all, (p) => p.projectId, projectText), [all])
  const contractorOptions = useMemo(() => optionsOf(all, (p) => p.contractorId, (p) => p.contractorName), [all])

  if (role === 'contractor' && packages !== null && packages.length === 1) {
    return <Navigate replace to={`${GT_HREF}/${packages[0].id}`} />
  }

  const reloadList = () => setVersion((v) => v + 1)

  const confirmDelete = async () => {
    if (deleting === null || deleteBusy) return
    const target = deleting
    setDeleteBusy(true)
    try {
      const { filesRemoved, filesTotal } = await deletePackage(target.id)
      if (filesRemoved < filesTotal) {
        message.warning(`Đã xoá gói thầu ${target.code} nhưng còn ${filesTotal - filesRemoved} tệp bản vẽ chưa xoá được`)
      } else {
        message.success(`Đã xoá gói thầu ${target.code}`)
      }
      reloadList()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setDeleteBusy(false)
      setDeleting(null)
    }
  }

  const columns: ColumnsType<GtPackage> = [
    { title: 'Mã gói', key: 'code', fixed: phone ? 'left' : undefined, render: (_v, p) => p.code },
    { title: 'Tên gói', key: 'name', render: (_v, p) => p.name },
    { title: 'Dự án', key: 'project', render: (_v, p) => projectText(p) },
    { title: 'Nhà thầu', key: 'contractor', render: (_v, p) => p.contractorName },
    { title: 'Bắt đầu', key: 'start', align: 'center', render: (_v, p) => formatDay(p.startDate) },
    { title: 'Kết thúc', key: 'end', align: 'center', render: (_v, p) => formatDay(p.endDate) },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, p) => (
        <CategoryBadge category="gtPackageStatus" value={PACKAGE_STATUS_LABEL[p.status] as CategoryValue<'gtPackageStatus'>} />
      ),
    },
    {
      title: 'Tiến độ',
      key: 'progress',
      align: 'center',
      // % only (PRG-01, CR-7); "-" while it loads, when it failed and for a package without items.
      render: (_v, p) => {
        const value = progress?.get(p.id)
        return value === undefined ? MISSING : formatPercent(value)
      },
    },
    ...(admin ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 110,
      render: (_v: unknown, p: GtPackage) => (
        // The row opens the package; its actions do not.
        <span style={{ display: 'inline-flex', gap: 8 }} onClick={(e) => e.stopPropagation()}>
          <IconAction verb="edit" label="Sửa gói thầu" onClick={() => setEditing(p)} />
          <IconAction verb="delete" label="Xoá gói thầu" danger onClick={() => setDeleting(p)} />
        </span>
      ),
    }] : []),
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const filterCount = (search.trim() === '' ? 0 : 1) + [project, contractor, status].filter((v) => v !== ALL).length
  const filterSummary = [
    projectOptions.find((o) => o.value === project)?.label ?? 'Tất cả dự án',
    STATUS_OPTIONS.find((o) => o.value === status)?.label ?? '',
  ].join(' · ')
  const addButton = <Button type="primary" onClick={() => setEditing(null)}>Thêm gói thầu</Button>

  // Nothing to list at all: no filters to offer, only what is missing (GT-NAV-3 for a contractor).
  const none = packages !== null && packages.length === 0
  const emptyTitle = role === 'contractor' ? 'Chưa được giao gói thầu nào' : 'Chưa có gói thầu nào'

  return (
    <GtPage
      title="Gói thầu"
      facts={packages === null ? undefined : [{ value: COUNT.format(rows.length), label: 'gói' }]}
      filterCount={filterCount}
      filterSummary={filterSummary}
      filters={none ? undefined : (
        <>
          <Select<string>
            aria-label="Dự án"
            {...searchSelectProps}
            {...fullOptions}
            value={project}
            onChange={setProject}
            options={[{ value: ALL, label: 'Tất cả dự án' }, ...projectOptions]}
            style={{ width: w(220) }}
          />
          <Select<string>
            aria-label="Nhà thầu"
            {...searchSelectProps}
            {...fullOptions}
            value={contractor}
            onChange={setContractor}
            options={[{ value: ALL, label: 'Tất cả nhà thầu' }, ...contractorOptions]}
            style={{ width: w(200) }}
          />
          <Select<string>
            aria-label="Trạng thái"
            {...searchSelectProps}
            {...fullOptions}
            value={status}
            onChange={setStatus}
            options={STATUS_OPTIONS}
            style={{ width: w(180) }}
          />
          <Input
            aria-label="Tìm mã, tên gói"
            placeholder="Tìm mã, tên gói"
            prefix={<SearchOutlined aria-hidden />}
            allowClear
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ width: w(220) }}
          />
        </>
      )}
      actions={admin ? addButton : undefined}
    >
      {loadError !== null && packages === null && (
        <EmptyState tone="error" title="Không tải được danh sách gói thầu" description={loadError} />
      )}
      {loadError !== null && packages !== null && (
        <Alert type="error" showIcon message="Không tải lại được danh sách gói thầu" description={loadError} />
      )}
      {none && (
        <SectionCard>
          <EmptyState title={emptyTitle} action={admin ? addButton : undefined} />
        </SectionCard>
      )}
      {!none && (loadError === null || packages !== null) && (
        <SectionCard bodyPadding={0}>
          <Table<GtPackage>
            rowKey={(p) => p.id}
            loading={packages === null}
            dataSource={rows}
            columns={columns}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
            onRow={(p) => ({ onClick: () => navigate(`${GT_HREF}/${p.id}`), style: { cursor: 'pointer' } })}
            // The spinner alone while the list is read: no verdict under it.
            locale={{ emptyText: packages === null ? ' ' : <EmptyState title="Không có gói thầu phù hợp bộ lọc" /> }}
          />
        </SectionCard>
      )}

      {editing !== undefined && (
        <PackageModal
          key={editing?.id ?? 'new'}
          open
          initial={editing}
          contractors={contractors}
          projects={projects}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined)
            reloadList()
          }}
        />
      )}
      <ConsequenceModal
        open={deleting !== null}
        tone="danger"
        title={`Xoá gói thầu ${deleting?.code ?? ''}?`}
        consequences={[
          'Xoá mọi hạng mục, bước, bản vẽ và zone của gói',
          'Xoá cả kế hoạch, nhân lực và vật tư của gói',
          'Không hoàn tác được',
        ]}
        okText="Xoá gói thầu"
        confirmLoading={deleteBusy}
        onOk={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </GtPage>
  )
}
