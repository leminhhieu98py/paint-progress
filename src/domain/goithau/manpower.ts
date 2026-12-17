import { GT_MSG } from './messages'
import type { DayKey, GtDirectHours, GtManpowerRow, GtManpowerSheetData, GtOvertimeRow, GtPackageData, GtRole } from './types'

/**
 * Manpower of a package (GT-CALC-11, GT-CALC-15, GT-MP-2/3): the entry form's
 * draft of one (date, shift) sheet, its totals and checks, and the days with
 * progress but no manpower. A sheet is saved whole (gt_save_manpower
 * replaces it); only non-zero headcounts and OT hours are stored.
 */

/** The form state: headcounts by role (indirect), by leaf and role (direct), OT hours by leaf; null = blank. */
export interface ManpowerDraft {
  indirect: Record<string, number | null>
  direct: Record<string, Record<string, number | null>>
  overtime: Record<string, number | null>
  note: string
}

export function draftOf(data: GtManpowerSheetData): ManpowerDraft {
  const draft: ManpowerDraft = { indirect: {}, direct: {}, overtime: {}, note: data.sheet?.note ?? '' }
  for (const r of data.rows) {
    if (r.itemId === null) draft.indirect[r.roleId] = r.headcount
    else draft.direct[r.itemId] = { ...draft.direct[r.itemId], [r.roleId]: r.headcount }
  }
  for (const o of data.overtime) draft.overtime[o.itemId] = o.hours
  return draft
}

const positive = (v: number | null | undefined): v is number => typeof v === 'number' && v > 0

/** Role ids in role seq order; ids of no role (stale) last, as they came. */
function byRoleSeq(ids: string[], roles: GtRole[]): string[] {
  const seq = new Map(roles.map((r) => [r.id, r.seq]))
  return [...ids].sort((a, b) => (seq.get(a) ?? Infinity) - (seq.get(b) ?? Infinity))
}

/** The RPC payload: zeros and blanks dropped; indirect rows carry `itemId: null`. */
export function rowsOfDraft(d: ManpowerDraft, roles: GtRole[]): { rows: GtManpowerRow[]; overtime: GtOvertimeRow[] } {
  const rows: GtManpowerRow[] = []
  for (const roleId of byRoleSeq(Object.keys(d.indirect), roles)) {
    const headcount = d.indirect[roleId]
    if (positive(headcount)) rows.push({ roleId, itemId: null, headcount })
  }
  for (const [itemId, byRole] of Object.entries(d.direct)) {
    for (const roleId of byRoleSeq(Object.keys(byRole), roles)) {
      const headcount = byRole[roleId]
      if (positive(headcount)) rows.push({ roleId, itemId, headcount })
    }
  }
  const overtime: GtOvertimeRow[] = []
  for (const [itemId, hours] of Object.entries(d.overtime)) if (positive(hours)) overtime.push({ itemId, hours })
  return { rows, overtime }
}

const validHeadcount = (v: number): boolean => Number.isInteger(v) && v >= 0 && v <= 1000
const validOvertime = (v: number): boolean =>
  Number.isFinite(v) && v >= 0 && v <= 9999.99 && Number(v.toFixed(2)) === v

/**
 * gt_save_manpower's refusals for what the form can get wrong, in the
 * server's order (§2.5): the note, each row (role known, headcount a whole
 * number 0..1000, kind matching its section), then the OT hours (0..9999,99,
 * two decimals). Blank cells are no row.
 */
export function manpowerDraftError(d: ManpowerDraft, roles: GtRole[]): string | null {
  if (d.note.length > 1000) return GT_MSG.noteTooLong
  const roleOf = new Map(roles.map((r) => [r.id, r]))
  const checkRow = (roleId: string, headcount: number | null, direct: boolean): string | null => {
    if (headcount === null) return null
    const role = roleOf.get(roleId)
    if (!role) return GT_MSG.roleNotFound
    if (!validHeadcount(headcount)) return GT_MSG.headcountInvalid(role.name)
    if (headcount === 0) return null
    if (direct && role.kind === 'indirect') return GT_MSG.roleIndirectWithItem(role.name)
    if (!direct && role.kind === 'direct') return GT_MSG.roleDirectNoItem(role.name)
    return null
  }
  for (const roleId of byRoleSeq(Object.keys(d.indirect), roles)) {
    const error = checkRow(roleId, d.indirect[roleId], false)
    if (error) return error
  }
  for (const byRole of Object.values(d.direct)) {
    for (const roleId of byRoleSeq(Object.keys(byRole), roles)) {
      const error = checkRow(roleId, byRole[roleId], true)
      if (error) return error
    }
  }
  for (const hours of Object.values(d.overtime)) if (hours !== null && !validOvertime(hours)) return GT_MSG.overtimeInvalid
  return null
}

export interface SheetTotals {
  indirectPeople: number
  indirectHours: number
  directPeople: number
  directHours: number
  otHours: number
  totalHours: number
  byLeaf: Map<string, { people: number; hours: number; otHours: number }>
}

/** The totals line of the form: hours = people × hours per shift; total = indirect + direct + OT. */
export function sheetTotals(d: ManpowerDraft, _roles: GtRole[], hoursPerShift: number): SheetTotals {
  const n = (v: number | null | undefined): number => (positive(v) ? v : 0)
  const indirectPeople = Object.values(d.indirect).reduce<number>((s, v) => s + n(v), 0)
  const byLeaf = new Map<string, { people: number; hours: number; otHours: number }>()
  const leaf = (id: string) => {
    const found = byLeaf.get(id) ?? { people: 0, hours: 0, otHours: 0 }
    byLeaf.set(id, found)
    return found
  }
  let directPeople = 0
  for (const [itemId, byRole] of Object.entries(d.direct)) {
    const people = Object.values(byRole).reduce<number>((s, v) => s + n(v), 0)
    if (people === 0) continue
    directPeople += people
    const l = leaf(itemId)
    l.people += people
    l.hours += people * hoursPerShift
  }
  let otHours = 0
  for (const [itemId, hours] of Object.entries(d.overtime)) {
    if (n(hours) === 0) continue
    otHours += n(hours)
    leaf(itemId).otHours += n(hours)
  }
  const indirectHours = indirectPeople * hoursPerShift
  const directHours = directPeople * hoursPerShift
  return {
    indirectPeople, indirectHours, directPeople, directHours, otHours,
    totalHours: indirectHours + directHours + otHours, byLeaf,
  }
}

/**
 * R8-MP-2, CR5-24: what a save sends when some leaves are hidden in the
 * entry card. A visible leaf takes the draft (blank or absent = cleared); a
 * hidden leaf keeps its stored headcounts and OT, never dropped; indirect
 * rows and the note always come from the draft. The RPC still replaces the
 * whole sheet, so this is its complete content.
 */
export function mergeSheetRows(draft: ManpowerDraft, stored: ManpowerDraft, visibleLeafIds: ReadonlySet<string>): ManpowerDraft {
  const merge = <T>(fromDraft: Record<string, T>, fromStored: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {}
    for (const [id, v] of Object.entries(fromDraft)) if (visibleLeafIds.has(id)) out[id] = v
    for (const [id, v] of Object.entries(fromStored)) if (!visibleLeafIds.has(id)) out[id] = v
    return out
  }
  return {
    indirect: draft.indirect,
    direct: merge(draft.direct, stored.direct),
    overtime: merge(draft.overtime, stored.overtime),
    note: draft.note,
  }
}

/** Nothing to keep: saving it deletes the sheet (CR3-19). */
export function isDraftEmpty(d: ManpowerDraft): boolean {
  const { rows, overtime } = rowsOfDraft(d, [])
  return rows.length === 0 && overtime.length === 0 && d.note.trim() === ''
}

/**
 * GT-CALC-15 «Chưa nhập nhân lực»: (day, leaf) with a live progress event of
 * that work date (≤ today) and no direct hours or OT on any shift. Newest day
 * first, then the leaves in `leafOrder` (others after, by id).
 */
export function missingManpower(
  data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>,
  hours: GtDirectHours[],
  leafOrder: string[],
  today: DayKey,
): { day: DayKey; itemId: string }[] {
  const entered = new Set(hours.filter((h) => h.hours > 0 || h.otHours > 0).map((h) => `${h.itemId}|${h.workDate}`))
  const found = new Map<string, { day: DayKey; itemId: string }>()
  for (const e of [...data.zoneEvents, ...data.pctEvents]) {
    if (e.undoneAt !== null || e.workDate > today) continue
    const key = `${e.itemId}|${e.workDate}`
    if (!entered.has(key)) found.set(key, { day: e.workDate, itemId: e.itemId })
  }
  const rank = new Map(leafOrder.map((id, i) => [id, i]))
  const rankOf = (id: string) => rank.get(id) ?? Infinity
  return [...found.values()].sort((a, b) =>
    (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)
    || rankOf(a.itemId) - rankOf(b.itemId)
    || (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0))
}

/** «Chưa nhập nhân lực: N ngày» (GT-FC-2): distinct days of the list. */
export function missingDayCount(list: { day: DayKey }[]): number {
  return new Set(list.map((m) => m.day)).size
}
