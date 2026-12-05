import type { AssetEvent, AssetEventKind } from './types'

/**
 * An asset's history (AST-1, TRC-4): what each event is called and the
 * order the history reads in. One place, so the asset register's drawer
 * and Truy xuất never tell the same story in two orders.
 */

export const EVENT_LABEL: Record<AssetEventKind, string> = {
  register: 'Đăng ký',
  issue: 'Cấp phát',
  return: 'Hoàn trả',
  repair_done: 'Sửa xong',
  dispose: 'Thanh lý',
  transfer: 'Chuyển kho',
  edit: 'Sửa thông tin',
  issue_cancel: 'Huỷ cấp phát',
  return_cancel: 'Huỷ phiếu trả',
  deactivate: 'Huỷ đăng ký',
}

/**
 * The order of events written in one transaction -- they share their
 * created_at -- which is the order they happened in: an imported
 * registration before its issue and return, a return before its Thanh lý,
 * and a cancel before the event that replaces it (an admin's edit of an
 * issue cancels the old line, then issues anew).
 */
const KIND_RANK: Record<AssetEventKind, number> = {
  register: 0,
  edit: 1,
  transfer: 2,
  issue_cancel: 3,
  issue: 4,
  return_cancel: 5,
  return: 6,
  dispose: 7,
  repair_done: 8,
  deactivate: 9,
}

/**
 * An asset's events, the newest first: by when they were written (a
 * backdated return recorded after a cancel is still the newer), then by
 * kind within one transaction, then by their day.
 */
export function sortEvents<T extends AssetEvent>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => b.createdAt.localeCompare(a.createdAt)
    || KIND_RANK[b.kind] - KIND_RANK[a.kind]
    || b.eventOn.localeCompare(a.eventOn)
    || b.id.localeCompare(a.id))
}
