import type { AuditEntry, ImportLogEntry } from '../../../domain/vattu/types'
import { MISSING } from '../../../domain/vattu/format'

const COUNT = new Intl.NumberFormat('vi-VN')
const QTY = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

/** A timestamp as Vietnam reads it (UTC+7, no daylight saving): "HH:mm DD/MM/YYYY". */
export function formatStamp(iso: string | null): string {
  if (!iso) return MISSING
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return MISSING
  const d = new Date(t + 7 * 3600_000)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} ${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`
}

/** The counts an import's log summary may carry, in this order, with their words. */
const RESULT_WORDS: Array<[string, string]> = [
  ['added', 'thêm'], ['changed', 'sửa'], ['updated', 'sửa'], ['unchanged', 'không đổi'], ['removed', 'xoá'],
  ['requests', 'phiếu'], ['issues', 'phiếu'], ['lines', 'dòng'], ['deliveries', 'lần giao'], ['in_stock', 'trong kho'],
  ['issued', 'đang cấp'], ['skipped', 'bỏ qua'],
]

/** What an import did, from its log summary: "2 thêm · 1 sửa"; a budget import says its mode first. */
export function importResultText(e: ImportLogEntry): string {
  const s = e.summary
  const parts: string[] = []
  if (e.kind === 'budget' && (s.mode === 'replace' || s.mode === 'update')) parts.push(s.mode === 'update' ? 'Update Plan' : 'Plan')
  for (const [key, word] of RESULT_WORDS) {
    const v = s[key]
    if (typeof v === 'number') parts.push(`${COUNT.format(v)} ${word}`)
  }
  return parts.length === 0 ? MISSING : parts.join(' · ')
}

/** The audited tables (CR-15), as the admin knows them. */
export const AUDIT_TABLES: Array<{ value: string; label: string }> = [
  { value: 'vt_materials', label: 'Danh mục' },
  { value: 'projects', label: 'Dự án' },
  { value: 'vt_budget_lines', label: 'Budget' },
  { value: 'vt_requests', label: 'Phiếu đề xuất' },
  { value: 'vt_request_lines', label: 'Dòng đề xuất' },
  { value: 'vt_deliveries', label: 'Nhận hàng' },
  { value: 'vt_movements', label: 'Nhập xuất kho' },
  { value: 'vt_batches', label: 'Batch' },
  { value: 'vt_issues', label: 'Phiếu cấp phát' },
  { value: 'vt_issue_lines', label: 'Dòng cấp phát' },
  { value: 'vt_assets', label: 'Tài sản' },
  { value: 'vt_returns', label: 'Hoàn trả' },
  { value: 'vt_warehouses', label: 'Kho' },
  { value: 'vt_locations', label: 'Vị trí' },
  { value: 'vt_usage_locations', label: 'Vị trí sử dụng' },
  { value: 'vt_settings', label: 'Thông số' },
  { value: 'vt_alert_recipients', label: 'Email cảnh báo' },
]

export const TABLE_LABEL = new Map(AUDIT_TABLES.map((t) => [t.value, t.label]))

/** Column names said the admin's way; any other keeps its own name. */
const FIELD_LABEL: Record<string, string> = {
  code: 'Mã', name: 'Tên', grp: 'Nhóm', unit: 'Đơn vị', spec: 'Quy cách', unit_price: 'Đơn giá', warn_threshold: 'Ngưỡng',
  batch_tracked: 'Quản lý theo Batch', active: 'Đang dùng', image_path: 'Ảnh', qty: 'Số lượng', note: 'Ghi chú',
  manager: 'Giám sát trưởng', start_date: 'Ngày bắt đầu', end_date: 'Ngày kết thúc', number: 'Số phiếu',
  need_by: 'Thời hạn cung cấp', purchase_status: 'Trạng thái mua', closed: 'Đã đóng', cancelled: 'Đã huỷ',
  ycxk_no: 'Phiếu YCXK', delivered_on: 'Ngày giao', occurred_on: 'Ngày', issued_on: 'Ngày cấp phát', status: 'Trạng thái',
  mgmt_code: 'Mã quản lý', expiry_date: 'HSD', mfg_date: 'NSX', batch_no: 'Batch No', email: 'Email', sort: 'Thứ tự',
  removed_at: 'Đã xoá lúc', opening_date: 'Ngày tồn đầu', digest_enabled: 'Gửi email cảnh báo',
  default_lead_days: 'Thời hạn cung cấp mặc định', batch_warn_days: 'Báo batch sắp hết hạn',
  shortage_warn_days: 'Báo thiếu vật tư', ycxk_warn_days: 'Báo chưa có YCXK',
}

/** Bookkeeping columns that change with every write and say nothing. */
const STAMPS = new Set(['created_at', 'created_by', 'created_by_name', 'updated_at', 'updated_by', 'updated_by_name'])

function valueText(v: unknown): string {
  if (v === null || v === undefined || v === '') return MISSING
  if (typeof v === 'boolean') return v ? 'Có' : 'Không'
  if (typeof v === 'number') return QTY.format(v)
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : v
  return JSON.stringify(v)
}

/** What a write changed: "Tên: A → B; Đơn giá: - → 12.000"; a new row by its code or name. */
export function auditChangeText(e: AuditEntry): string {
  if (e.op === 'INSERT') {
    const n = e.newRow ?? {}
    const id = n.code ?? n.number ?? n.mgmt_code ?? n.name ?? n.email ?? n.batch_no
    return id === undefined || id === null ? 'Thêm mới' : `Thêm ${String(id)}`
  }
  const before = e.oldRow ?? {}
  const after = e.newRow ?? {}
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !STAMPS.has(k) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
  if (keys.length === 0) return MISSING
  return keys.map((k) => `${FIELD_LABEL[k] ?? k}: ${valueText(before[k])} → ${valueText(after[k])}`).join('; ')
}
