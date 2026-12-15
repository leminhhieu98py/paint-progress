import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import {
  ACTIVE_LABEL, COMMON_TARGET_LABEL, ITEM_MODE_LABEL, MATERIAL_GROUP_LABEL, PACKAGE_STATUS_LABEL, ROLE_KIND_LABEL,
} from '../../../domain/goithau/format'
import { formatGtQty } from '../../../domain/goithau/stock'
import type {
  GtAuditRow, GtContractorAccount, GtItemMode, GtMaterialGroup, GtPackageData, GtPackageStatus, GtRoleKind,
} from '../../../domain/goithau/types'
import { listAuditLog } from '../../../lib/goithauApi/audit'
import { MISSING, formatAreaM2, formatDateTimeVN, formatHours, formatPercent } from '../../../lib/format'
import { useGtPackage } from '../package/usePackageData'

/** What each configuration table is called on screen. */
const GT_TABLE_LABEL: Record<string, string> = {
  gt_contractors: 'Nhà thầu',
  gt_contractor_accounts: 'Tài khoản nhà thầu',
  gt_packages: 'Gói thầu',
  gt_package_accounts: 'Tài khoản được giao',
  gt_items: 'Hạng mục',
  gt_steps: 'Bước',
  gt_drawings: 'Bản vẽ',
  gt_zones: 'Zone',
  // 4.1.0 (contract-p23 §5.8): configuration, and receipts and issues (hard-deleted, so audited, CR3-5).
  gt_roles: 'Vai trò',
  gt_plans: 'Kế hoạch',
  gt_plan_zones: 'Zone kế hoạch',
  gt_plan_zone_members: 'Zone trong zone kế hoạch',
  gt_materials: 'Vật tư',
  gt_paint_systems: 'Hệ sơn',
  gt_receipts: 'Phiếu nhận',
  gt_issues: 'Phiếu xuất',
}

const OP_LABEL: Record<GtAuditRow['op'], string> = { INSERT: 'Thêm', UPDATE: 'Sửa', DELETE: 'Xoá' }

/** gt_save_zones parks a kept zone on `'~' || id` between its two updates (AM-9): never a real value. */
const isTemp = (v: unknown): boolean => typeof v === 'string' && v.startsWith('~')

type Row = Record<string, unknown>
type Lookup = { data: GtPackageData; accounts: Map<string, string> }

const str = (v: unknown): string => (v === null || v === undefined || v === '' ? MISSING : String(v))
const num = (v: unknown, f: (n: number) => string): string => (v === null || v === undefined ? MISSING : f(Number(v)))
const yesNo = (v: unknown): string => (v === null || v === undefined ? MISSING : v ? 'Có' : 'Không')
const day = (v: unknown): string => formatDay((v as string | null) ?? null)
/** A two-decimal figure whose unit the label carries (%, µm, giờ). */
const dec2 = (v: unknown): string => num(v, formatAreaM2)
const qty = (v: unknown): string => num(v, formatGtQty)
/** A contractor is «đang hợp tác» (4.0.0 wording); a role or a material is «Đang dùng» / «Ngưng dùng». */
const isContractor = (table: string) => table === 'gt_contractors'

/**
 * The fields a reader is shown, in this order, with how each value reads;
 * `on` limits a field to the tables it reads right for. Ids become names
 * where the package still has them; keys not listed here (stamps, ids the
 * package cannot name -- materials --, image paths and sizes) are not shown.
 */
const FIELDS: Array<{
  keys: string[]
  label: string
  value: (v: unknown, l: Lookup) => string
  on?: (table: string) => boolean
}> = [
  { keys: ['name'], label: 'tên', value: str },
  { keys: ['code'], label: 'mã', value: str },
  { keys: ['status'], label: 'trạng thái', value: (v) => PACKAGE_STATUS_LABEL[v as GtPackageStatus] ?? str(v) },
  { keys: ['mode'], label: 'loại', value: (v) => ITEM_MODE_LABEL[v as GtItemMode] ?? MISSING },
  { keys: ['drawing_id'], label: 'bản vẽ', value: (v, l) => l.data.drawings.find((d) => d.id === v)?.name ?? MISSING },
  {
    keys: ['item_id'],
    label: 'hạng mục',
    value: (v, l) => l.data.items.find((i) => i.id === v)?.name ?? MISSING,
    on: (t) => t !== 'gt_issues',
  },
  {
    keys: ['item_id'],
    label: 'hạng mục',
    // An issue without a leaf is the package's (GT-STK-2).
    value: (v, l) => (v === null || v === undefined ? COMMON_TARGET_LABEL : l.data.items.find((i) => i.id === v)?.name ?? MISSING),
    on: (t) => t === 'gt_issues',
  },
  { keys: ['parent_id'], label: 'hạng mục cha', value: (v, l) => l.data.items.find((i) => i.id === v)?.name ?? MISSING },
  { keys: ['step_id'], label: 'bước', value: (v, l) => l.data.steps.find((s) => s.id === v)?.name ?? MISSING },
  { keys: ['weight'], label: 'tỉ trọng', value: (v) => num(v, formatPercent) },
  { keys: ['seq'], label: 'thứ tự', value: str },
  { keys: ['color'], label: 'màu', value: str },
  { keys: ['area_m2'], label: 'diện tích', value: (v) => num(v, formatAreaM2) },
  { keys: ['area_manual'], label: 'm² nhập tay', value: yesNo },
  // A zone's shape is four numbers nobody reads; that it changed is what matters.
  { keys: ['x', 'y', 'w', 'h'], label: 'vị trí, kích thước', value: () => 'đã đổi' },
  {
    keys: ['project_id'],
    label: 'dự án',
    value: (v, l) => (v === l.data.pkg.projectId ? `${l.data.pkg.projectName} (${l.data.pkg.projectCode})` : MISSING),
  },
  { keys: ['contractor_id'], label: 'nhà thầu', value: (v, l) => (v === l.data.pkg.contractorId ? l.data.pkg.contractorName : MISSING) },
  { keys: ['start_date'], label: 'ngày bắt đầu', value: day },
  { keys: ['end_date'], label: 'ngày kết thúc', value: day },
  // 4.1.0 (contract-p23 §1): plans, receipts and issues, package settings, paint systems.
  { keys: ['planned_area_m2'], label: 'diện tích kế hoạch', value: (v) => (v === null || v === undefined ? 'Còn lại' : dec2(v)) },
  { keys: ['work_date'], label: 'ngày', value: day },
  { keys: ['qty'], label: 'số lượng', value: qty },
  { keys: ['slip_no'], label: 'số phiếu', value: str },
  { keys: ['hours_per_shift'], label: 'số giờ mỗi ca', value: (v) => num(v, formatHours) },
  { keys: ['warn_pct'], label: 'ngưỡng cảnh báo vật tư (%)', value: dec2 },
  { keys: ['ndft_um'], label: 'NDFT (µm)', value: dec2 },
  { keys: ['vs_pct'], label: 'VS (%)', value: dec2 },
  { keys: ['lf_pct'], label: 'LF (%)', value: dec2 },
  { keys: ['coef_pct'], label: 'hệ số (%)', value: dec2 },
  // A paint system without its own norm takes the package's.
  { keys: ['thinner_norm_pct'], label: 'định mức thinner (%)', value: (v) => (v === null || v === undefined ? 'Theo gói' : dec2(v)) },
  { keys: ['edit_window_days'], label: 'số ngày được sửa', value: str },
  { keys: ['note'], label: 'ghi chú', value: str },
  { keys: ['active'], label: 'đang hợp tác', value: yesNo, on: isContractor },
  {
    keys: ['active'],
    label: 'trạng thái',
    value: (v) => (v === null || v === undefined ? MISSING : ACTIVE_LABEL(Boolean(v))),
    on: (t) => !isContractor(t),
  },
  { keys: ['kind'], label: 'loại vai trò', value: (v) => ROLE_KIND_LABEL[v as GtRoleKind] ?? MISSING },
  { keys: ['unit'], label: 'đơn vị tính', value: str },
  { keys: ['grp'], label: 'nhóm', value: (v) => MATERIAL_GROUP_LABEL[v as GtMaterialGroup] ?? MISSING },
  { keys: ['plan_qty'], label: 'kế hoạch', value: qty },
  { keys: ['drawing_name'], label: 'tệp bản vẽ', value: str },
  { keys: ['drawing_page'], label: 'trang', value: str },
  // AM3-13: a material the package read cannot name still shows that it changed (a receipt's or an issue's material,
  // a paint system's paint or thinner, a paint's default thinner), never its id. Each key is listed twice so it reads
  // as one «…: đã đổi», like a zone's shape.
  { keys: ['material_id', 'material_id'], label: 'vật tư', value: () => 'đã đổi' },
  { keys: ['paint_id', 'paint_id'], label: 'sơn', value: () => 'đã đổi' },
  { keys: ['thinner_id', 'thinner_id'], label: 'thinner', value: () => 'đã đổi' },
]

/** «tên: A → B» per shown field that differs; one '~' value hides its change. */
function changesOf(table: string, before: Row, after: Row, l: Lookup): string[] {
  const out: string[] = []
  for (const f of FIELDS) {
    if (f.on !== undefined && !f.on(table)) continue
    const differs = f.keys.some((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    if (!differs || f.keys.some((k) => isTemp(before[k]) || isTemp(after[k]))) continue
    if (f.keys.length > 1) out.push(`${f.label}: ${f.value(null, l)}`)
    else out.push(`${f.label}: ${f.value(before[f.keys[0]], l)} → ${f.value(after[f.keys[0]], l)}`)
  }
  return out
}

/** What the row is: «Hạng mục Structure», «Zone X1», «Tài khoản được giao Nguyễn An (an.tpp)». */
function subjectOf(r: GtAuditRow, before: Row, after: Row, l: Lookup): string {
  const label = GT_TABLE_LABEL[r.tableName] ?? r.tableName
  const pick = (k: string) => [after[k], before[k]].find((v) => typeof v === 'string' && v !== '' && !isTemp(v)) as string | undefined
  let name: string | undefined
  if (r.tableName === 'gt_packages' || r.tableName === 'gt_zones') name = pick('code')
  else if (r.tableName === 'gt_package_accounts' || r.tableName === 'gt_contractor_accounts') {
    name = l.accounts.get(pick('user_id') ?? '')
  } else name = pick('name')
  return name === undefined ? label : `${label} ${name}`
}

interface Line {
  row: GtAuditRow
  subject: string
  changes: string[]
}

/**
 * The log as it is read: one line per row, newest first. A zone renamed by
 * gt_save_zones is logged as two updates through a temporary '~' code; they
 * read as one change from the old code to the new (AM-9), and an update left
 * with nothing to show (the first half, a stamp) is not listed.
 */
function linesOf(rows: GtAuditRow[], l: Lookup): Line[] {
  const parked = new Map<string, unknown>()
  const out: Line[] = []
  for (const r of [...rows].reverse()) {
    const after: Row = r.newRow ?? {}
    let before: Row = r.oldRow ?? {}
    if (r.op === 'UPDATE' && r.tableName === 'gt_zones') {
      if (isTemp(after.code) && !isTemp(before.code)) parked.set(r.rowId, before.code)
      if (isTemp(before.code) && parked.has(r.rowId)) {
        before = { ...before, code: parked.get(r.rowId) }
        parked.delete(r.rowId)
      }
    }
    const changes = r.op === 'UPDATE' ? changesOf(r.tableName, before, after, l) : []
    if (r.op === 'UPDATE' && changes.length === 0) continue
    out.push({ row: r, subject: subjectOf(r, before, after, l), changes })
  }
  return out.reverse()
}

/**
 * Mounted only while the card's body shows (SectionCard renders a closed
 * card's body not at all), so it tells the card when it is open.
 */
function WhenShown({ onShown }: { onShown: (shown: boolean) => void }) {
  useEffect(() => {
    onShown(true)
    return () => onShown(false)
  }, [onShown])
  return null
}

/**
 * «Nhật ký cấu hình» (GT-AUD, CR-13), the admin's: every configuration change
 * of the package -- who, when, what, and the fields that changed. Closed by
 * default and read on its first opening, then again when the package is read
 * again or `version` moves (a write of a card whose rows are not in the
 * package read: roles) while it is open, or at the next opening after that.
 */
export function AuditLogCard({ accounts, version = 0 }: { accounts: GtContractorAccount[]; version?: number }) {
  const { data } = useGtPackage()
  const [open, setOpen] = useState(false)
  const [log, setLog] = useState<{ rows: GtAuditRow[] | null; error: string | null }>({ rows: null, error: null })
  // The package read and version the log was last asked for: a new one (after a write) asks again.
  const readFor = useRef<{ data: typeof data; version: number } | null>(null)

  useEffect(() => {
    if (!open || (readFor.current?.data === data && readFor.current.version === version)) return
    const asked = { data, version }
    readFor.current = asked
    // Kept when the card closes meanwhile; dropped once a newer read was asked for.
    listAuditLog(data.pkg.id).then(
      (rows) => { if (readFor.current === asked) setLog({ rows, error: null }) },
      (e: unknown) => { if (readFor.current === asked) setLog((l) => ({ rows: l.rows, error: (e as Error).message })) },
    )
  }, [open, data, version])

  const lines = useMemo(() => linesOf(log.rows ?? [], {
    data,
    accounts: new Map(accounts.map((a) => [a.userId, `${a.fullName} (${a.username})`])),
  }), [log.rows, data, accounts])
  const pagination = useTablePagination(lines.length, data.pkg.id)

  const columns: ColumnsType<Line> = [
    { title: 'Thời điểm', key: 'at', align: 'center', render: (_v, l) => formatDateTimeVN(l.row.at) },
    { title: 'Người thực hiện', key: 'actor', render: (_v, l) => l.row.actorName ?? MISSING },
    { title: 'Đối tượng', key: 'subject', render: (_v, l) => l.subject },
    {
      title: 'Thao tác',
      key: 'op',
      align: 'center',
      render: (_v, l) => <CategoryBadge category="gtAuditOp" value={OP_LABEL[l.row.op] as CategoryValue<'gtAuditOp'>} />,
    },
    {
      title: 'Chi tiết',
      key: 'changes',
      render: (_v, l) => (l.changes.length === 0 ? MISSING : l.changes.map((c) => <div key={c}>{c}</div>)),
    },
  ]

  return (
    <SectionCard title="Nhật ký cấu hình" collapsible defaultOpen={false} bodyPadding={0}>
      <WhenShown onShown={setOpen} />
      {log.error !== null && log.rows === null ? (
        <EmptyState tone="error" title="Không tải được nhật ký cấu hình" description={log.error} />
      ) : (
        <Table<Line>
          rowKey={(l) => l.row.id}
          loading={log.rows === null}
          dataSource={lines}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          // The spinner alone while the log is read: no verdict under it.
          locale={{ emptyText: log.rows === null ? ' ' : <EmptyState title="Chưa có thay đổi cấu hình nào" /> }}
        />
      )}
    </SectionCard>
  )
}
