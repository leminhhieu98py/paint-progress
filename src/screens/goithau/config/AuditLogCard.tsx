import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { ITEM_MODE_LABEL, PACKAGE_STATUS_LABEL } from '../../../domain/goithau/format'
import type { GtAuditRow, GtContractorAccount, GtItemMode, GtPackageData, GtPackageStatus } from '../../../domain/goithau/types'
import { listAuditLog } from '../../../lib/goithauApi/audit'
import { MISSING, formatAreaM2, formatDateTimeVN, formatPercent } from '../../../lib/format'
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

/**
 * The fields a reader is shown, in this order, with how each value reads.
 * Ids become names where the package still has them; keys not listed here
 * (stamps, ids, image paths and sizes) are not shown.
 */
const FIELDS: Array<{ keys: string[]; label: string; value: (v: unknown, l: Lookup) => string }> = [
  { keys: ['name'], label: 'tên', value: str },
  { keys: ['code'], label: 'mã', value: str },
  { keys: ['status'], label: 'trạng thái', value: (v) => PACKAGE_STATUS_LABEL[v as GtPackageStatus] ?? str(v) },
  { keys: ['mode'], label: 'loại', value: (v) => ITEM_MODE_LABEL[v as GtItemMode] ?? MISSING },
  { keys: ['drawing_id'], label: 'bản vẽ', value: (v, l) => l.data.drawings.find((d) => d.id === v)?.name ?? MISSING },
  { keys: ['item_id'], label: 'hạng mục', value: (v, l) => l.data.items.find((i) => i.id === v)?.name ?? MISSING },
  { keys: ['parent_id'], label: 'hạng mục cha', value: (v, l) => l.data.items.find((i) => i.id === v)?.name ?? MISSING },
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
  { keys: ['start_date'], label: 'ngày bắt đầu', value: (v) => formatDay((v as string | null) ?? null) },
  { keys: ['end_date'], label: 'ngày kết thúc', value: (v) => formatDay((v as string | null) ?? null) },
  { keys: ['edit_window_days'], label: 'số ngày được sửa', value: str },
  { keys: ['note'], label: 'ghi chú', value: str },
  { keys: ['active'], label: 'đang hợp tác', value: yesNo },
  { keys: ['drawing_name'], label: 'tệp bản vẽ', value: str },
  { keys: ['drawing_page'], label: 'trang', value: str },
]

/** «tên: A → B» per shown field that differs; one '~' value hides its change. */
function changesOf(before: Row, after: Row, l: Lookup): string[] {
  const out: string[] = []
  for (const f of FIELDS) {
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
    const changes = r.op === 'UPDATE' ? changesOf(before, after, l) : []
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
 * again while it is open (or at the next opening after that).
 */
export function AuditLogCard({ accounts }: { accounts: GtContractorAccount[] }) {
  const { data } = useGtPackage()
  const [open, setOpen] = useState(false)
  const [log, setLog] = useState<{ rows: GtAuditRow[] | null; error: string | null }>({ rows: null, error: null })
  // The package read the log was last asked for: a new one (after a reload) asks again.
  const readFor = useRef<typeof data | null>(null)

  useEffect(() => {
    if (!open || readFor.current === data) return
    readFor.current = data
    // Kept when the card closes meanwhile; dropped once a newer read was asked for.
    listAuditLog(data.pkg.id).then(
      (rows) => { if (readFor.current === data) setLog({ rows, error: null }) },
      (e: unknown) => { if (readFor.current === data) setLog((l) => ({ rows: l.rows, error: (e as Error).message })) },
    )
  }, [open, data])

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
          locale={{ emptyText: <EmptyState title="Chưa có thay đổi cấu hình nào" /> }}
        />
      )}
    </SectionCard>
  )
}
