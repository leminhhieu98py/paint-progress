import { formatQty } from '../../../domain/vattu/format'
import type { DayKey } from '../../../domain/vattu/types'

/**
 * A delivery being typed (Nhận hàng, and the admin's edit of one, B17):
 * the day, the quantity, the Kho nhận (C4) and a note.
 */
export interface DeliveryDraft {
  day: DayKey | null
  qty: number | null
  warehouseId: string | null
  note: string
}

/**
 * The first thing wrong with a draft, said as the server says it where it
 * has a message of its own (RCV-1: 0 < qty ≤ remaining, day ≤ today; B34
 * whole numbers for CCDC/MMTB; C4 Kho nhận unless historical); null when
 * it may be sent. The server checks everything again.
 */
export function deliveryError(
  d: DeliveryDraft,
  o: { today: DayKey; max: number; integer: boolean; historical: boolean },
): string | null {
  if (d.day === null) return 'Cần chọn ngày giao'
  if (d.day > o.today) return 'Ngày giao không được sau hôm nay'
  if (d.qty === null || !(d.qty > 0)) return 'Số lượng phải lớn hơn 0'
  if (o.integer && !Number.isInteger(d.qty)) return 'Vật tư CCDC/MMTB phải nhận số nguyên'
  if (d.qty > o.max) return `Số lượng vượt số còn lại (${formatQty(o.max)})`
  if (d.warehouseId === null && !o.historical) return 'Cần chọn kho nhận'
  return null
}

/** The note as the API takes it: trimmed, empty as null. */
export function noteOrNull(note: string): string | null {
  const t = note.trim()
  return t === '' ? null : t
}
