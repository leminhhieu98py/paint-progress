import { stockByMaterial } from '../../../domain/vattu/calc'
import { isExpired } from '../../../domain/vattu/fefo'
import { formatDay } from '../../../domain/vattu/format'
import { issueWarnings, ISSUE_WARNING_LABEL, type DraftIssueLine, type IssueWarningKind } from '../../../domain/vattu/issueWarnings'
import {
  ASSET_GROUPS, type Asset, type Batch, type BudgetLine, type DayKey, type Issue, type IssueLine, type Material,
  type PersonRef, type ProjectFigures, type StockPick, type StockRow,
} from '../../../domain/vattu/types'
import type { IssueInput, IssueLineInput } from '../../../lib/vattuApi'
import { compareVt } from '../components/vtCompare'

/**
 * The Cấp phát form (ISS-1), as data: the draft the screen edits, what it
 * checks before asking the server, the payload it sends, and what each line
 * sees -- the stock rows (B24), the assets, the warnings (C15). Pure, so the
 * rules are tested without a screen.
 *
 * A line of the form is a card. A quantity card writes one payload line; a
 * CCDC/MMTB card (a material of an asset group, or assets found by Mã quản
 * lý, B8) writes one payload line per asset. The server numbers payload
 * lines ("Dòng 3: …"), so a card is labelled by the payload lines it
 * writes: "Dòng 2–4".
 */

/** `material`: a material, by stock row or (CCDC/MMTB) by its assets; `asset`: assets picked by Mã quản lý alone. */
export type LineKind = 'material' | 'asset'

export interface LineDraft {
  key: string
  kind: LineKind
  materialId: string | null
  qty: number | null
  /** The stock row a quantity line takes from (B23). */
  pick: StockPick | null
  /** The warehouse a CCDC/MMTB line takes its assets from. */
  assetWarehouseId: string | null
  assetIds: string[]
}

export interface IssueDraft {
  projectId: string | null
  issuedOn: DayKey | null
  requester: PersonRef | null
  issuer: PersonRef | null
  receiver: PersonRef | null
  usageLocationId: string | null
  /** Hạn trả of the issued assets (R-MMTBDUE). */
  returnDueOn: DayKey | null
  note: string
  lines: LineDraft[]
}

/** What the form reads its lines against. A historical issue (an imported one, edited) writes no stock. */
export interface FormCtx {
  materials: Map<string, Material>
  /** Every asset the lines may name, by id. */
  assets: Map<string, Asset>
  historical: boolean
}

let seq = 0
export function newLine(kind: LineKind = 'material'): LineDraft {
  seq += 1
  return { key: `line-${seq}`, kind, materialId: null, qty: null, pick: null, assetWarehouseId: null, assetIds: [] }
}

/** A new issue: today, the current user as Người cấp (B2), one empty line. */
export function emptyDraft(today: DayKey, issuer: PersonRef | null): IssueDraft {
  return {
    projectId: null, issuedOn: today, requester: null, issuer, receiver: null, usageLocationId: null,
    returnDueOn: null, note: '', lines: [newLine()],
  }
}

/** A CCDC/MMTB material, issued by Mã quản lý on a live issue (a historical one counts it). */
function assetMaterial(materialId: string | null, ctx: FormCtx): boolean {
  if (ctx.historical || materialId === null) return false
  const m = ctx.materials.get(materialId)
  return m !== undefined && ASSET_GROUPS.includes(m.grp)
}

/** Whether the card issues assets: by Mã quản lý, or a CCDC/MMTB material of a live issue. */
export function picksAssets(line: LineDraft, ctx: FormCtx): boolean {
  return line.kind === 'asset' || assetMaterial(line.materialId, ctx)
}

export interface Span { first: number; last: number }

/** The payload lines (1-based) each card writes; a card with no asset yet holds one number. */
export function lineSpans(lines: LineDraft[], ctx: FormCtx): Span[] {
  let next = 1
  return lines.map((l) => {
    const n = picksAssets(l, ctx) ? Math.max(l.assetIds.length, 1) : 1
    const span = { first: next, last: next + n - 1 }
    next += n
    return span
  })
}

export function spanLabel(s: Span): string {
  return s.first === s.last ? `Dòng ${s.first}` : `Dòng ${s.first}–${s.last}`
}

const hasAssets = (draft: IssueDraft, ctx: FormCtx) => draft.lines.some((l) => picksAssets(l, ctx))

/**
 * The first thing the server would refuse that the form can see, in its
 * words (ISS-2 keeps the stock checks: they are the server's). A historical
 * issue needs neither the people nor the places (B10).
 */
export function draftError(draft: IssueDraft, ctx: FormCtx, today: DayKey): string | null {
  if (draft.projectId === null) return 'Cần chọn dự án'
  if (draft.issuedOn === null) return 'Thiếu ngày'
  if (draft.issuedOn > today) return `Không nhập được ngày trong tương lai (${formatDay(draft.issuedOn)})`
  if (!ctx.historical) {
    if (draft.issuer === null) return 'Cần chọn người cấp'
    if (draft.receiver === null) return 'Cần chọn người nhận'
  }
  if (draft.lines.length === 0) return 'Phiếu cần ít nhất một dòng'
  const spans = lineSpans(draft.lines, ctx)
  for (const [i, l] of draft.lines.entries()) {
    const prefix = `${spanLabel(spans[i])}: `
    if (picksAssets(l, ctx)) {
      if (l.assetIds.length === 0) return `${prefix}Cần chọn mã quản lý`
      continue
    }
    if (l.materialId === null) return `${prefix}Thiếu vật tư`
    if (l.qty === null) return `${prefix}Thiếu số lượng`
    if (l.qty <= 0) return `${prefix}Số lượng phải lớn hơn 0`
    if (!ctx.historical && l.pick === null) return `${prefix}Cần chọn kho xuất`
  }
  if (hasAssets(draft, ctx) && draft.returnDueOn !== null && draft.returnDueOn < draft.issuedOn) {
    return 'Hạn trả trước ngày cấp phát'
  }
  return null
}

/** The payload lines of one card. */
function payloadLines(l: LineDraft, ctx: FormCtx, expiredConfirmed: boolean): IssueLineInput[] {
  if (picksAssets(l, ctx)) {
    return l.assetIds.map((id) => {
      const a = ctx.assets.get(id)
      return {
        materialId: a?.materialId ?? null, qty: 1, warehouseId: a?.warehouseId ?? null, locationId: a?.locationId ?? null,
        batchId: null, assetId: id, expiredConfirmed: false, returnDueOn: null,
      }
    })
  }
  if (ctx.historical && l.assetIds.length > 0) {
    // A historical asset line (B11) stays the asset it was.
    return l.assetIds.map((id) => ({
      materialId: ctx.assets.get(id)?.materialId ?? l.materialId, qty: 1, warehouseId: null, locationId: null,
      batchId: null, assetId: id, expiredConfirmed: false, returnDueOn: null,
    }))
  }
  return [{
    materialId: l.materialId,
    qty: l.qty ?? 0,
    warehouseId: l.pick?.warehouseId ?? null,
    locationId: l.pick?.locationId ?? null,
    batchId: l.pick?.batchId ?? null,
    assetId: null,
    expiredConfirmed,
    returnDueOn: null,
  }]
}

/** The IssuePayload; `confirmed` = the keys of the lines whose expired batch the writer confirmed (BAT-3). */
export function toIssueInput(draft: IssueDraft, ctx: FormCtx, confirmed: ReadonlySet<string>): IssueInput {
  const note = draft.note.trim()
  return {
    projectId: draft.projectId ?? '',
    issuedOn: draft.issuedOn ?? '',
    requester: draft.requester,
    issuer: draft.issuer,
    receiver: draft.receiver,
    usageLocationId: draft.usageLocationId,
    note: note === '' ? null : note,
    returnDueOn: hasAssets(draft, ctx) ? draft.returnDueOn : null,
    lines: draft.lines.flatMap((l) => payloadLines(l, ctx, confirmed.has(l.key))),
  }
}

const rowKey = (s: { materialId: string; warehouseId: string; locationId: string | null; batchId: string | null }) =>
  `${s.materialId}|${s.warehouseId}|${s.locationId ?? ''}|${s.batchId ?? ''}`

/** The stock rows line `index` picks from: what the quantity lines above it took is gone (B24). */
export function stockForLine(stock: StockRow[], lines: LineDraft[], index: number, ctx: FormCtx): StockRow[] {
  const taken = new Map<string, number>()
  for (const l of lines.slice(0, index)) {
    if (picksAssets(l, ctx) || l.materialId === null || l.pick === null || !l.qty) continue
    const k = rowKey({ materialId: l.materialId, ...l.pick })
    taken.set(k, (taken.get(k) ?? 0) + l.qty)
  }
  if (taken.size === 0) return stock
  return stock.map((s) => {
    const t = taken.get(rowKey(s))
    return t === undefined ? s : { ...s, qty: Math.max(Math.round((s.qty - t) * 100) / 100, 0) }
  })
}

const issuable = (a: Asset) => a.active && a.status === 'in_stock'

/**
 * The assets card `index` may take, by Mã quản lý: in stock, of its material
 * and warehouse (any, for a card by Mã quản lý), none another card took.
 * A historical issue offers only its own assets (`assets` is those).
 */
export function assetChoices(assets: Asset[], lines: LineDraft[], index: number, ctx: FormCtx): Asset[] {
  const line = lines[index]
  const others = new Set(lines.flatMap((l, i) => (i === index ? [] : l.assetIds)))
  return assets
    .filter((a) => (ctx.historical || issuable(a)) && !others.has(a.id))
    .filter((a) => line.kind === 'asset' || (a.materialId === line.materialId
      && (line.assetWarehouseId === null || a.warehouseId === line.assetWarehouseId)))
    .sort((a, b) => compareVt(a.mgmtCode, b.mgmtCode))
}

/** The warehouses holding a material's assets in stock, in id order. */
export function assetWarehouses(assets: Asset[], materialId: string): string[] {
  const ids = new Set(assets.filter((a) => issuable(a) && a.materialId === materialId && a.warehouseId !== null)
    .map((a) => a.warehouseId as string))
  return [...ids].sort()
}

/** The cards that take an expired batch: saving them needs the BAT-3 confirmation. */
export function expiredCards(lines: LineDraft[], batches: Map<string, Batch>, today: DayKey, ctx: FormCtx): number[] {
  if (ctx.historical) return []
  return lines.flatMap((l, i) => {
    const b = l.pick?.batchId ? batches.get(l.pick.batchId) : undefined
    return !picksAssets(l, ctx) && b !== undefined && isExpired(b.expiryDate, today) ? [i] : []
  })
}

/** The order the warnings are listed in. */
const WARNING_ORDER = Object.keys(ISSUE_WARNING_LABEL) as IssueWarningKind[]

/**
 * The warnings of each card (C15, ISS-3) as if the draft were issued: the
 * payload lines it writes, each seeing the lines above. `figures` and
 * `stock` exclude the draft (and, on an edit, the issue being edited --
 * `releaseIssue`); after the save the same context is reused, never re-read.
 */
export function cardWarnings(
  projectId: string,
  lines: LineDraft[],
  ctx: FormCtx,
  data: { figures: ProjectFigures[]; budgetLines: BudgetLine[]; stock: Map<string, number> },
): IssueWarningKind[][] {
  const flat: DraftIssueLine[] = []
  const owner: number[] = []
  lines.forEach((l, i) => {
    if (picksAssets(l, ctx)) {
      for (const id of l.assetIds) {
        flat.push({ materialId: ctx.assets.get(id)?.materialId ?? null, qty: 1 })
        owner.push(i)
      }
    } else {
      flat.push({ materialId: l.materialId, qty: l.qty ?? 0 })
      owner.push(i)
    }
  })
  const each = issueWarnings(projectId, flat, { ...data, materials: [...ctx.materials.values()] })
  const per = lines.map(() => new Set<IssueWarningKind>())
  each.forEach((kinds, j) => kinds.forEach((k) => per[owner[j]].add(k)))
  return per.map((set) => WARNING_ORDER.filter((k) => set.has(k)))
}

/** The lines an issue holds now. */
const liveLines = (lines: IssueLine[]) => lines.filter((l) => !l.cancelled).sort((a, b) => a.seq - b.seq)

export interface ReleasedBase {
  stock: StockRow[]
  assets: Asset[]
  figures: ProjectFigures[]
  /** Physical stock per material (`stockByMaterial`) of the released lists. */
  totals: Map<string, number>
}

/**
 * The lists an edit of `issue` is made against (B19, B20): as if the issue
 * had not been made -- its quantity lines back on their rows, its assets in
 * stock where they were issued from, its quantities off the project's
 * figures -- the way the server releases them before writing the new lines.
 * A historical issue moved no stock, so nothing changes.
 */
export function releaseIssue(
  issue: Issue,
  lines: IssueLine[],
  base: { stock: StockRow[]; assets: Asset[]; figures: ProjectFigures[] },
): ReleasedBase {
  if (issue.historical) return { ...base, totals: stockByMaterial(base.stock, base.assets) }
  const live = liveLines(lines)
  const stock = base.stock.map((s) => ({ ...s }))
  const byKey = new Map(stock.map((s) => [rowKey(s), s]))
  const released = new Map<string, IssueLine>()
  for (const l of live) {
    if (l.assetId !== null) {
      released.set(l.assetId, l)
      continue
    }
    if (l.materialId === null || l.warehouseId === null) continue
    const k = rowKey({ materialId: l.materialId, warehouseId: l.warehouseId, locationId: l.locationId, batchId: l.batchId })
    const row = byKey.get(k)
    if (row) {
      row.qty = Math.round((row.qty + l.qty) * 100) / 100
    } else {
      const added: StockRow = { materialId: l.materialId, warehouseId: l.warehouseId, locationId: l.locationId, batchId: l.batchId, qty: l.qty, firstInOn: null }
      stock.push(added)
      byKey.set(k, added)
    }
  }
  const assets = base.assets.map((a) => {
    const l = released.get(a.id)
    // Only an asset still issued comes back; a returned one is where its return put it (B20).
    return l === undefined || a.status !== 'issued' ? a : { ...a, status: 'in_stock' as const, warehouseId: l.warehouseId, locationId: l.locationId }
  })
  const issued = new Map<string, number>()
  for (const l of live) {
    if (l.materialId !== null) issued.set(l.materialId, (issued.get(l.materialId) ?? 0) + l.qty)
  }
  const figures = base.figures.map((f) => {
    const q = f.projectId === issue.projectId ? issued.get(f.materialId) : undefined
    return q === undefined ? f : { ...f, issued: Math.round((f.issued - q) * 100) / 100 }
  })
  return { stock, assets, figures, totals: stockByMaterial(stock, assets) }
}

/**
 * Whether a live issue holds an asset that is no longer issued -- returned
 * since (B20): the server refuses its edit and its cancel then.
 */
export function assetsReturned(issue: Issue, lines: IssueLine[], assets: Map<string, Asset>): boolean {
  if (issue.historical) return false
  return liveLines(lines).some((l) => l.assetId !== null && assets.get(l.assetId)?.status !== 'issued')
}

/**
 * The draft of an edit (ISS-4): the header as stored -- a person no longer
 * active included (R-EDITPERSON) -- and the live lines in order, the assets
 * of one material and warehouse that follow each other in one card.
 */
export function draftFromIssue(issue: Issue, lines: IssueLine[], assets: Map<string, Asset>, ctx: FormCtx): IssueDraft {
  const cards: LineDraft[] = []
  for (const l of liveLines(lines)) {
    const last = cards.at(-1)
    if (l.assetId !== null) {
      if (l.materialId !== null && !assetMaterial(l.materialId, ctx)) {
        // A historical asset line of a quantity material (B11).
        cards.push({ ...newLine(), materialId: l.materialId, qty: l.qty, assetIds: [l.assetId] })
        continue
      }
      const kind: LineKind = l.materialId === null ? 'asset' : 'material'
      if (last && last.kind === kind && last.assetIds.length > 0 && last.materialId === l.materialId
        && last.assetWarehouseId === (kind === 'asset' ? null : l.warehouseId)) {
        last.assetIds.push(l.assetId)
        continue
      }
      cards.push({
        ...newLine(kind), materialId: l.materialId, assetWarehouseId: kind === 'asset' ? null : l.warehouseId,
        assetIds: [l.assetId],
      })
      continue
    }
    cards.push({
      ...newLine(),
      materialId: l.materialId,
      qty: l.qty,
      pick: l.warehouseId === null ? null : { warehouseId: l.warehouseId, locationId: l.locationId, batchId: l.batchId },
    })
  }
  const due = liveLines(lines).flatMap((l) => {
    const d = l.assetId === null ? null : assets.get(l.assetId)?.returnDueOn ?? null
    return d === null ? [] : [d]
  })
  return {
    projectId: issue.projectId,
    issuedOn: issue.issuedOn,
    requester: issue.requester,
    issuer: issue.issuer,
    receiver: issue.receiver,
    usageLocationId: issue.usageLocationId,
    returnDueOn: due[0] ?? null,
    note: issue.note ?? '',
    lines: cards,
  }
}
