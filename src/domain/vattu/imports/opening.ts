import { codeKey } from '../text'
import { ASSET_GROUPS, type Batch, type DayKey, type Material } from '../types'
import {
  cellAt,
  checkMaterial,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  formatDayText,
  indexBy,
  nfcText,
  noteFirst,
  readDay,
  readQty,
  roundingNote,
  TOO_MANY_ROWS,
  VT_MAX_IMPORT_ROWS,
  type ImportIssue,
  type VtColumn,
  type VtImportContext,
  type VtParseResult,
} from './common'
import type { BatchInput, OpeningImportRow, VtWorkbook } from './types'

/**
 * Tồn đầu import (STK-3, B9, B16, B29): one opening quantity per material ×
 * warehouse × location × batch, dated the configured Ngày tồn đầu by the
 * server. CCDC/MMTB are registered as assets instead.
 */

export const OPENING_COLUMNS = {
  code: { label: 'Mã VTTB', aliases: ['Mã vật tư', 'Mã'], required: true },
  warehouse: { label: 'Kho', aliases: [], required: true },
  location: { label: 'Vị trí', aliases: [] },
  batchNo: { label: 'Batch No', aliases: ['Batch', 'Số lô'] },
  mfgDate: { label: 'NSX', aliases: ['Ngày sản xuất'] },
  expiryDate: { label: 'HSD', aliases: ['Hạn sử dụng'] },
  qty: { label: 'Số lượng', aliases: [], required: true },
} satisfies Record<string, VtColumn>

const C = OPENING_COLUMNS

/**
 * The batch of a stock row (contract §3 "Batch jsonb"): required with HSD for
 * a batch-tracked material, refused for any other; an existing batch keeps
 * its dates (a blank NSX accepts the stored one); within the file one batch
 * has one pair of dates (a blank NSX on one row and a date on another differ). `undefined` = the row is in error.
 */
export function readBatch(
  m: Material,
  batchNo: string | null,
  mfgDate: DayKey | null,
  expiryDate: DayKey | null,
  row: number,
  stored: Map<string, Batch>,
  inFile: Map<string, { row: number; mfgDate: DayKey | null; expiryDate: DayKey }>,
  errors: ImportIssue[],
): BatchInput | null | undefined {
  if (!m.batchTracked) {
    if (batchNo === null && mfgDate === null && expiryDate === null) return null
    errors.push({ row, message: 'Vật tư không quản lý theo batch' })
    return undefined
  }
  if (batchNo === null || expiryDate === null) {
    errors.push({ row, message: 'Vật tư quản lý theo batch: cần Batch No và HSD' })
    return undefined
  }
  if (mfgDate !== null && mfgDate > expiryDate) {
    errors.push({ row, message: 'NSX phải trước HSD' })
    return undefined
  }
  const key = codeKey(`${m.id}|${batchNo}`)
  const old = stored.get(key)
  if (old && (old.expiryDate !== expiryDate || (mfgDate !== null && mfgDate !== old.mfgDate))) {
    errors.push({ row, message: `Batch ${batchNo} đã có NSX/HSD khác (NSX ${formatDayText(old.mfgDate)}, HSD ${formatDayText(old.expiryDate)})` })
    return undefined
  }
  const first = inFile.get(key)
  if (first && (first.expiryDate !== expiryDate || mfgDate !== first.mfgDate)) {
    errors.push({ row, message: `Batch ${batchNo} có NSX/HSD khác ở dòng ${first.row}` })
    return undefined
  }
  if (!first) inFile.set(key, { row, mfgDate, expiryDate })
  return { batchNo, mfgDate, expiryDate }
}

export function parseOpening(wb: VtWorkbook, ctx: VtImportContext): VtParseResult<OpeningImportRow> {
  if (ctx.settings.openingDate === null) return emptyResult(null, [{ row: null, message: 'Chưa đặt Ngày tồn đầu ở Cấu hình' }])
  const found = findHeader(wb.sheets, C)
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > VT_MAX_IMPORT_ROWS) return emptyResult(sheet.name, [TOO_MANY_ROWS], data.length)

  const materials = indexBy(ctx.materials, (m) => m.code)
  const warehouses = indexBy(ctx.warehouses, (w) => w.name)
  const locations = indexBy(ctx.locations, (l) => `${l.warehouseId}|${l.name}`)
  const batches = indexBy(ctx.batches ?? [], (b) => `${b.materialId}|${b.batchNo}`)
  const fileBatches = new Map<string, { row: number; mfgDate: DayKey | null; expiryDate: DayKey }>()
  const errors: ImportIssue[] = []
  const rows: OpeningImportRow[] = []
  const seen = new Map<string, number>()
  const rounding = new Set<number>()
  for (const { row, cells } of data) {
    const at = (col: number) => cellAt(cells, col)
    const before = errors.length
    const code = nfcText(at(index.code))
    if (code === null) errors.push({ row, message: `Thiếu ${C.code.label}` })
    let m = code === null ? null : checkMaterial(code, null, materials, row, errors)
    if (m && ASSET_GROUPS.includes(m.grp)) {
      errors.push({ row, message: 'Dùng Import tài sản cho CCDC/MMTB' })
      m = null
    }
    const whName = nfcText(at(index.warehouse))
    const wh = whName === null ? undefined : warehouses.get(codeKey(whName))
    if (whName === null) errors.push({ row, message: `Thiếu ${C.warehouse.label}` })
    else if (!wh) errors.push({ row, message: `Kho ${whName} chưa có` })
    else if (!wh.active) errors.push({ row, message: 'Kho đã ngưng sử dụng' })
    const locName = nfcText(at(index.location))
    const loc = locName === null || !wh ? undefined : locations.get(codeKey(`${wh.id}|${locName}`))
    if (locName !== null && wh && !loc) errors.push({ row, message: `Vị trí ${locName} chưa có ở ${wh.name}` })
    else if (loc && !loc.active) errors.push({ row, message: 'Vị trí đã ngưng sử dụng' })
    const mfgDate = readDay(at(index.mfgDate), C.mfgDate.label, row, errors)
    const expiryDate = readDay(at(index.expiryDate), C.expiryDate.label, row, errors)
    const batchNo = nfcText(at(index.batchNo))
    const batch = m && mfgDate !== undefined && expiryDate !== undefined
      ? readBatch(m, batchNo, mfgDate, expiryDate, row, batches, fileBatches, errors)
      : undefined
    const qty = readQty(at(index.qty), C.qty.label, row, errors, rounding, true)
    if (qty === null) errors.push({ row, message: `Thiếu ${C.qty.label}` })
    if (m && wh && (locName === null || loc) && batch !== undefined) {
      const key = `${m.id}|${wh.id}|${loc?.id ?? ''}|${batch ? codeKey(batch.batchNo) : ''}`
      const first = noteFirst(seen, key, row)
      if (first !== null) errors.push({ row, message: `Trùng vật tư, kho, vị trí và batch với dòng ${first}` })
    }
    if (errors.length > before || !m || !wh || batch === undefined || typeof qty !== 'number') continue
    rows.push({ row, materialId: m.id, warehouseId: wh.id, locationId: loc?.id ?? null, batch, qty })
  }
  return finishResult(sheet.name, rows, data.length, errors, [], roundingNote(rounding))
}
