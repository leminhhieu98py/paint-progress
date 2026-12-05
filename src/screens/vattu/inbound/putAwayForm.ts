import { formatQty } from '../../../domain/vattu/format'
import { codeKey } from '../../../domain/vattu/text'
import { ASSET_GROUPS, type Asset, type Batch, type DayKey, type Material } from '../../../domain/vattu/types'
import type { StockPartInput } from '../../../lib/vattuApi'

/** One quantity part of a put-away or Nhập khác: a batch-tracked material splits into several batches (STK-1). */
export interface PartDraft {
  key: string
  qty: number | null
  batchNo: string
  mfgDate: DayKey | null
  expiryDate: DayKey | null
}

/**
 * What goes into stock, being typed: the day, the place, and either
 * quantity parts or (CCDC/MMTB) a count of units with one Mã quản lý each.
 */
export interface StockInDraft {
  day: DayKey
  warehouseId: string | null
  locationId: string | null
  parts: PartDraft[]
  count: number | null
  codes: string[]
}

let partSeq = 0

export function newPart(): PartDraft {
  partSeq += 1
  return { key: `part-${partSeq}`, qty: null, batchNo: '', mfgDate: null, expiryDate: null }
}

export function emptyStockIn(day: DayKey, warehouseId: string | null): StockInDraft {
  return { day, warehouseId, locationId: null, parts: [newPart()], count: null, codes: [] }
}

/** The most Mã quản lý one Nhập khác registers (a put-away is bounded by its delivery). */
export const OTHER_IN_MAX_CODES = 500

export const isAssetMaterial = (m: Material) => ASSET_GROUPS.includes(m.grp)

/**
 * N Mã quản lý from a prefix and a start number (STK-1): the numbers keep
 * the start's width ("008" → 008, 009, 010). Nothing when the start is not
 * a number.
 */
export function generateCodes(prefix: string, start: string, n: number): string[] {
  const s = start.trim()
  if (!/^\d+$/.test(s) || n < 1) return []
  const first = Number(s)
  return Array.from({ length: n }, (_v, i) => `${prefix}${String(first + i).padStart(s.length, '0')}`)
}

/** The code list at `n` entries: the typed ones kept, new ones blank. */
export function resizeCodes(codes: string[], n: number): string[] {
  return Array.from({ length: Math.max(n, 0) }, (_v, i) => codes[i] ?? '')
}

/** A stored batch of the material by number, case-insensitively (B16: its dates are the batch's). */
export function existingBatch(materialId: string, batchNo: string, batches: readonly Batch[]): Batch | undefined {
  const key = codeKey(batchNo)
  if (key === '') return undefined
  return batches.find((b) => b.materialId === materialId && codeKey(b.batchNo) === key)
}

/**
 * The first thing wrong with a draft, in the server's own words where it
 * has them; null when it may be sent. `max` = what the delivery still waits
 * for (null for Nhập khác). The server checks everything again.
 */
export function stockInError(
  d: StockInDraft,
  m: Material,
  o: { max: number | null; batches: readonly Batch[]; assets: ReadonlyArray<Pick<Asset, 'mgmtCode'>> },
): string | null {
  if (d.warehouseId === null) return 'Cần chọn kho'
  const over = `Số lượng vượt số chờ nhập kho (${formatQty(o.max)})`
  if (isAssetMaterial(m)) {
    if (d.count === null || d.count < 1) return 'Thiếu số lượng'
    if (o.max !== null && d.count > o.max) return over
    if (o.max === null && d.count > OTHER_IN_MAX_CODES) return `Tối đa ${OTHER_IN_MAX_CODES} mã mỗi lần`
    const stored = new Set(o.assets.map((a) => codeKey(a.mgmtCode)))
    const seen = new Set<string>()
    for (const code of resizeCodes(d.codes, d.count)) {
      const key = codeKey(code)
      if (key === '') return 'Thiếu mã quản lý'
      if (seen.has(key) || stored.has(key)) return `Mã quản lý đã tồn tại: ${code.trim()}`
      seen.add(key)
    }
    return null
  }
  let total = 0
  for (const p of d.parts) {
    if (p.qty === null || !(p.qty > 0)) return 'Thiếu số lượng'
    if (m.batchTracked) {
      const stored = existingBatch(m.id, p.batchNo, o.batches)
      if (stored === undefined) {
        if (p.batchNo.trim() === '' || p.expiryDate === null) return 'Vật tư quản lý theo batch: cần Batch No và HSD'
        if (p.mfgDate !== null && p.mfgDate > p.expiryDate) return 'NSX phải trước HSD'
      }
    }
    total = Math.round((total + p.qty) * 100) / 100
  }
  if (o.max !== null && total > o.max) return over
  return null
}

/** The parts and assets as the API takes them; a stored batch goes with its stored dates (B16). */
export function stockInPayload(
  d: StockInDraft,
  m: Material,
  batches: readonly Batch[],
): { parts: StockPartInput[]; assets: Array<{ mgmtCode: string }> } {
  if (isAssetMaterial(m)) {
    return { parts: [], assets: resizeCodes(d.codes, d.count ?? 0).map((c) => ({ mgmtCode: c.trim() })) }
  }
  return {
    parts: d.parts.map((p) => {
      if (!m.batchTracked) return { qty: p.qty as number, batch: null }
      const stored = existingBatch(m.id, p.batchNo, batches)
      return {
        qty: p.qty as number,
        batch: stored === undefined
          ? { batchNo: p.batchNo.trim(), mfgDate: p.mfgDate, expiryDate: p.expiryDate as DayKey }
          : { batchNo: stored.batchNo, mfgDate: stored.mfgDate, expiryDate: stored.expiryDate },
      }
    }),
    assets: [],
  }
}

/** The quantity a draft puts in: the parts' sum, or the units counted. */
export function stockInQty(d: StockInDraft, m: Material): number {
  if (isAssetMaterial(m)) return d.count ?? 0
  return Math.round(d.parts.reduce((s, p) => s + (p.qty ?? 0), 0) * 100) / 100
}
