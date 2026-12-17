import { wasteDraftError } from '../../../domain/goithau/validation'

/** The «Giờ hao phí» / «Lý do hao phí» fields of a progress dialog (R8-WASTE-1), as typed. */
export interface WasteDraft {
  /** Empty = not typed yet: refused, 0 is the way to say nothing was lost. */
  hours: number | null
  reason: string
}

export const EMPTY_WASTE: WasteDraft = { hours: null, reason: '' }

/** What a save sends (R8-WASTE-1): no reason travels without hours. */
export function wastePayload(draft: WasteDraft): { wasteHours: number; wasteReason: string | null } {
  const hours = draft.hours ?? 0
  return { wasteHours: hours, wasteReason: hours > 0 ? draft.reason : null }
}

/** The draft's complaint (`wasteDraftError`), a reason picked for hours set back to 0 ignored. */
export function wasteError(draft: WasteDraft): string | null {
  return wasteDraftError(draft.hours, (draft.hours ?? 0) > 0 ? draft.reason : '')
}
