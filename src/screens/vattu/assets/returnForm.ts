import type { Asset, DayKey, PersonRef, ReturnCondition } from '../../../domain/vattu/types'
import type { ReturnInput } from '../../../lib/vattuApi'
import type { WarehouseLocation } from '../components/WarehouseLocationSelect'

/**
 * A Hoàn trả being filled in (RET-1): the day, the project (null: each
 * asset's own), who returns and who receives, the condition, the place it
 * goes back to (not for Thanh lý), and for Hư hỏng the damage, the repair
 * slip number and its file.
 */
export interface ReturnDraft {
  day: DayKey | null
  projectId: string | null
  returner: PersonRef | null
  receiver: PersonRef | null
  condition: ReturnCondition | null
  place: WarehouseLocation
  damageNote: string
  repairSlipNo: string
  file: File | null
}

export const EMPTY_RETURN: ReturnDraft = {
  day: null,
  projectId: null,
  returner: null,
  receiver: null,
  condition: null,
  place: { warehouseId: null, locationId: null },
  damageNote: '',
  repairSlipNo: '',
  file: null,
}

/** The server's own words where it has them (vt_create_return); null when the draft may be sent. */
export function returnError(d: ReturnDraft, o: { today: DayKey; count: number }): string | null {
  if (o.count === 0) return 'Cần chọn tài sản'
  if (d.day === null) return 'Cần chọn ngày trả'
  if (d.day > o.today) return 'Ngày trả không được sau hôm nay'
  if (d.condition === null) return 'Cần chọn tình trạng'
  if (d.condition === 'damaged' && (d.damageNote.trim() === '' || d.repairSlipNo.trim() === '')) {
    return 'Hư hỏng: cần ghi chú hư hỏng và số phiếu sửa chữa'
  }
  if (d.condition !== 'disposed' && d.place.warehouseId === null) return 'Cần chọn kho nhận'
  return null
}

/** The bucket's types for a repair slip (B43), by the extension it is stored under. */
const REPAIR_TYPES: Record<string, 'pdf' | 'jpg' | 'png' | 'webp'> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** The bucket's size limit (B43). */
export const REPAIR_FILE_MAX = 10 * 1024 * 1024

export const REPAIR_FILE_ACCEPT = Object.keys(REPAIR_TYPES).join(',')

export function repairFileError(f: { type: string; size: number }): string | null {
  if (!(f.type in REPAIR_TYPES)) return 'File phải là PDF hoặc ảnh JPG, PNG, WEBP'
  if (f.size > REPAIR_FILE_MAX) return 'File vượt quá 10 MB'
  return null
}

export function repairFileExt(type: string): 'pdf' | 'jpg' | 'png' | 'webp' {
  return REPAIR_TYPES[type] ?? 'pdf'
}

const textOrNull = (s: string) => (s.trim() === '' ? null : s.trim())

/** The draft as `createReturn` takes it; call only after `returnError` said null. */
export function returnInput(d: ReturnDraft, assetIds: string[]): ReturnInput {
  const damaged = d.condition === 'damaged'
  const disposed = d.condition === 'disposed'
  return {
    assetIds,
    returnedOn: d.day as DayKey,
    projectId: d.projectId,
    returner: d.returner,
    receiver: d.receiver,
    condition: d.condition as ReturnCondition,
    warehouseId: disposed ? null : d.place.warehouseId,
    locationId: disposed ? null : d.place.locationId,
    damageNote: damaged ? textOrNull(d.damageNote) : null,
    repairSlipNo: damaged ? textOrNull(d.repairSlipNo) : null,
  }
}

/** The holder every picked asset shares, the Người trả it defaults to; null when they differ. */
export function commonHolder(assets: readonly Asset[]): PersonRef | null {
  const first = assets[0]?.holder ?? null
  if (first === null) return null
  const same = assets.every((a) => a.holder !== null && a.holder.employeeId === first.employeeId
    && a.holder.profileId === first.profileId && a.holder.name === first.name)
  return same ? first : null
}

/** The project every picked asset is on, the Dự án shown by default; null when they differ. */
export function commonProject(assets: readonly Asset[]): string | null {
  const first = assets[0]?.projectId ?? null
  return first !== null && assets.every((a) => a.projectId === first) ? first : null
}
