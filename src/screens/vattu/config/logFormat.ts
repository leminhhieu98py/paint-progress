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

/** Every column of the audited tables, said the admin's way (CPY-04: no column names on screen). */
const FIELD_LABEL: Record<string, string> = {
  // Catalogue, projects, budget
  code: 'Mã', name: 'Tên', grp: 'Nhóm', unit: 'Đơn vị', spec: 'Quy cách', unit_price: 'Đơn giá', warn_threshold: 'Ngưỡng',
  batch_tracked: 'Quản lý theo Batch', active: 'Đang dùng', image_path: 'Ảnh', manager: 'Giám sát trưởng',
  start_date: 'Ngày bắt đầu', end_date: 'Ngày kết thúc', removed_at: 'Đã xoá lúc', qty: 'Số lượng', note: 'Ghi chú',
  sort: 'Thứ tự', email: 'Email',
  // Settings
  opening_date: 'Ngày tồn đầu', digest_enabled: 'Gửi email cảnh báo', history_note: 'Ghi chú lịch sử',
  default_lead_days: 'Thời hạn cung cấp mặc định', batch_warn_days: 'Báo batch sắp hết hạn',
  shortage_warn_days: 'Báo thiếu vật tư', ycxk_warn_days: 'Báo chưa có YCXK',
  // Requests, receiving
  number: 'Số phiếu', number_key: 'Số phiếu (so khớp)', request_date: 'Ngày lập phiếu', approver_name: 'Người duyệt',
  source_file: 'File nguồn', seq: 'STT', qty_on_hand: 'Số lượng hiện có', need_by: 'Thời hạn cung cấp',
  purchase_status: 'Trạng thái mua', closed: 'Đã đóng', closed_at: 'Đóng lúc', ycxk_no: 'Phiếu YCXK',
  delivered_on: 'Ngày giao', historical: 'Dữ liệu lịch sử', cancelled: 'Đã huỷ', cancelled_at: 'Huỷ lúc',
  cancel_reason: 'Lý do huỷ', replaced_by: 'Thay bằng',
  // Stock, batches, movements
  batch_no: 'Batch No', mfg_date: 'NSX', expiry_date: 'HSD', kind: 'Loại', occurred_on: 'Ngày', pair_id: 'Phát sinh đi kèm',
  reason: 'Lý do',
  // Issues, assets, returns
  issued_on: 'Ngày cấp phát', requester_name: 'Người đề nghị', issuer_name: 'Người cấp', receiver_name: 'Người nhận',
  usage_location_name: 'Vị trí sử dụng', stock_before: 'Tồn trước', stock_after: 'Tồn sau',
  expired_confirmed: 'Xác nhận lô hết hạn', outside_budget: 'Ngoài budget', edited_at: 'Sửa lúc', edited_by_name: 'Người sửa',
  mgmt_code: 'Mã quản lý', full_name: 'Tên đầy đủ', model: 'Model', maker: 'Hãng sản xuất', team: 'Tổ sử dụng',
  dept: 'Bộ phận sử dụng', remark: 'Remark', status: 'Trạng thái', holder_name: 'Người giữ', return_due_on: 'Hạn trả',
  returned_on: 'Ngày trả', returner_name: 'Người trả', condition: 'Tình trạng', damage_note: 'Mô tả hư hỏng',
  repair_slip_no: 'Số phiếu sửa', repair_file_path: 'File sửa chữa',
  // Links: shown as the linked row's code or name when it is known
  material_id: 'Vật tư', project_id: 'Dự án', warehouse_id: 'Kho', location_id: 'Vị trí', usage_location_id: 'Vị trí sử dụng',
  batch_id: 'Batch', request_id: 'Phiếu đề xuất', line_id: 'Dòng đề xuất', delivery_id: 'Lần nhận hàng',
  issue_id: 'Phiếu cấp phát', issue_line_id: 'Dòng cấp phát', asset_id: 'Tài sản',
  requester_employee_id: 'Người đề nghị', requester_profile_id: 'Người đề nghị', issuer_employee_id: 'Người cấp',
  issuer_profile_id: 'Người cấp', receiver_employee_id: 'Người nhận', receiver_profile_id: 'Người nhận',
  holder_employee_id: 'Người giữ', holder_profile_id: 'Người giữ', returner_employee_id: 'Người trả',
  returner_profile_id: 'Người trả',
}

/** Bookkeeping columns that change with every write and say nothing. */
const STAMPS = new Set(['created_at', 'created_by', 'created_by_name', 'updated_at', 'updated_by', 'updated_by_name'])

function valueText(v: unknown, names: ReadonlyMap<string, string>): string {
  if (v === null || v === undefined || v === '') return MISSING
  if (typeof v === 'string' && names.has(v)) return names.get(v) as string
  if (typeof v === 'boolean') return v ? 'Có' : 'Không'
  if (typeof v === 'number') return QTY.format(v)
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : v
  return JSON.stringify(v)
}

/**
 * What a write changed: "Tên: A → B; Đơn giá: - → 12.000"; a new row by its
 * code or name. `names` says a linked row (material, project, kho, vị trí,
 * person) by its code or name instead of its id.
 */
export function auditChangeText(e: AuditEntry, names: ReadonlyMap<string, string> = new Map()): string {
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
  return keys.map((k) => `${FIELD_LABEL[k] ?? k}: ${valueText(before[k], names)} → ${valueText(after[k], names)}`).join('; ')
}
