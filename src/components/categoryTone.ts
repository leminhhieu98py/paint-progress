import type { StatusTone } from './StatusPill'

/**
 * Which tone each value of a small fixed set gets (UI-04), keyed by the label
 * the screen already shows. `CategoryBadge` renders these; they live apart
 * from it so the maps can be imported without a component in the way.
 */
export const CATEGORY_TONE = {
  // Visitor is a role, not an absence: its own colour, never the grey of
  // Đã ẩn, Đã nghỉ or Không (M15). Thủ kho (VT-ROLE-1) and Nhà thầu
  // (GT-ROLE-7) likewise.
  role: { 'Nhân viên': 'slate', GS: 'accent', Visitor: 'info', 'Thủ kho': 'warn', 'Nhà thầu': 'gold' },
  accountStatus: { 'Đang dùng': 'ok', 'Đã khoá': 'warn', 'Đã ẩn': 'off' },
  // Nhân lực (NL-01): an employee's Trạng thái, in the same column as an account's.
  employeeStatus: { 'Đang làm': 'ok', 'Đã nghỉ': 'off' },
  workKind: { 'Theo ô': 'accent', 'Nhập tay': 'slate' },
  counts: { Có: 'ok', Không: 'off' },
  drawing: { 'Đã có': 'ok', 'Chưa có': 'warn' },
  // Gói thầu (contract §6.10): a package's status, a leaf item's mode, a
  // contractor's status, an undone update, an audit log line's operation.
  gtPackageStatus: { 'Đang thi công': 'accent', 'Hoàn thành': 'ok' },
  gtItemMode: { 'Theo zone': 'accent', 'Theo %': 'info' },
  gtContractorStatus: { 'Đang hợp tác': 'ok', 'Ngưng hợp tác': 'off' },
  gtUndone: { 'Đã hoàn tác': 'warn' },
  gtAuditOp: { Thêm: 'ok', Sửa: 'info', Xoá: 'danger' },
  // Gói thầu 4.1.0 (contract-p23 §6): a manpower role's kind, a configuration row in use or not.
  gtRoleKind: { 'Trực tiếp': 'accent', 'Gián tiếp': 'info' },
  gtActive: { 'Đang dùng': 'ok', 'Ngưng dùng': 'off' },
  // A manpower sheet's shift (T29).
  gtShift: { 'Ca ngày': 'info', 'Ca đêm': 'accent' },
  // A material's group (contract-p23 §6); Dung môi slate, not the grey of Khác: every value its own colour.
  gtMaterialGroup: { Sơn: 'accent', Thinner: 'info', 'Dung môi': 'slate', Khác: 'off' },
  // How a leaf's finish is forecast (T30).
  gtForecastBasis: { 'Giờ công': 'accent', 'Tốc độ': 'info', 'Chưa đủ dữ liệu': 'warn', 'Hoàn thành': 'ok' },
  // Vật tư (T32): a material's receipt status, a paint and a thinner check's verdict. Below the norm is gold, not
  // the amber of an issue before any area or a thinner without paint: every value its own colour.
  gtReceiptStatus: { 'Chưa nhận': 'off', 'Đang nhận': 'info', 'Đã nhận đủ': 'ok', 'Nhận vượt dự kiến': 'warn' },
  gtPaintStatus: {
    'Chưa có phiếu xuất': 'off', 'Xuất trước khi có KL': 'warn', 'Vượt định mức': 'danger', 'Dưới định mức': 'gold',
    'Trong định mức': 'ok',
  },
  gtThinnerStatus: {
    'Chưa có phiếu xuất': 'off', 'Chưa xuất sơn': 'warn', 'Vượt định mức thinner': 'danger',
    'Dưới định mức thinner': 'gold', 'Trong định mức': 'ok',
  },
} as const satisfies Record<string, Record<string, StatusTone>>

export type Category = keyof typeof CATEGORY_TONE

/** The labels a category knows, e.g. `'GS' | 'Visitor'` for `role`. */
export type CategoryValue<C extends Category> = C extends Category ? keyof (typeof CATEGORY_TONE)[C] & string : never
