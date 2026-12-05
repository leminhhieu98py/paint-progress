import { codeKey, unitKey } from '../text'
import type { Material } from '../types'
import {
  cellAt,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  indexBy,
  nfcText,
  noteFirst,
  parseGroup,
  parseNumberCell,
  parseYesNo,
  readQty,
  roundingNote,
  textCell,
  TOO_MANY_ROWS,
  VT_MAX_IMPORT_ROWS,
  type ImportIssue,
  type VtColumn,
  type VtImportContext,
  type VtParseResult,
} from './common'
import type { CatalogueRow, FieldChange, SheetImage, VtWorkbook } from './types'

/**
 * Danh mục import (CAT-3, C3, B25): Linh's DIM_Vattu sheet, upserted by code,
 * never deleting. "Tồn đầu" is read only to warn that opening stock is entered
 * in Tồn kho. Images embedded in "Hình ảnh vật tư" belong to the data row of
 * their top-left anchor; the first one wins.
 */

export const CATALOGUE_COLUMNS = {
  grp: { label: 'Phân loại', aliases: ['Nhóm'], required: true },
  code: { label: 'Mã VTTB', aliases: ['Mã vật tư', 'Mã'], required: true },
  name: { label: 'Tên TTTB', aliases: ['Tên VTTB', 'Tên vật tư', 'Tên'], required: true },
  unit: { label: 'Đơn vị', aliases: ['ĐVT', 'Đơn vị tính'], required: true },
  unitPrice: { label: 'Đơn giá', aliases: [] },
  opening: { label: 'Tồn đầu', aliases: [] },
  warnThreshold: { label: 'Ngưỡng cảnh báo', aliases: ['Ngưỡng'] },
  image: { label: 'Hình ảnh vật tư', aliases: ['Hình ảnh'] },
  spec: { label: 'Quy cách', aliases: [] },
  status: { label: 'Trạng thái', aliases: [] },
  batch: { label: 'Quản lý theo Batch', aliases: ['Batch'] },
} satisfies Record<string, VtColumn>

const C = CATALOGUE_COLUMNS
const STATUS: Record<string, boolean> = { 'đang sử dụng': true, 'ngừng sử dụng': false }

export function parseCatalogue(wb: VtWorkbook, ctx: VtImportContext): VtParseResult<CatalogueRow> {
  const found = findHeader(wb.sheets, C, 'DIM_Vattu')
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > VT_MAX_IMPORT_ROWS) return emptyResult(sheet.name, [TOO_MANY_ROWS], data.length)

  // Images of this sheet in the image column, by anchor row, in workbook order.
  const imagesByRow = new Map<number, SheetImage[]>()
  if (index.image >= 0) {
    for (const img of wb.images) {
      if (img.sheetName !== sheet.name || img.col !== index.image + 1) continue
      imagesByRow.set(img.row, [...(imagesByRow.get(img.row) ?? []), img])
    }
  }

  const stored = indexBy(ctx.materials, (m) => m.code)
  const errors: ImportIssue[] = []
  const warnings: ImportIssue[] = []
  const rows: CatalogueRow[] = []
  const seen = new Map<string, number>()
  const rounding = new Set<number>()
  let multiImage = 0
  for (const { row, cells } of data) {
    const at = (col: number) => cellAt(cells, col)
    const before = errors.length
    const grpText = textCell(at(index.grp))
    const grp = parseGroup(at(index.grp))
    if (grpText === null) errors.push({ row, message: `Thiếu ${C.grp.label}` })
    else if (grp === null) errors.push({ row, message: `${C.grp.label} không hợp lệ: "${grpText}"` })
    const code = nfcText(at(index.code))
    if (code === null) errors.push({ row, message: `Thiếu ${C.code.label}` })
    const name = nfcText(at(index.name))
    if (name === null) errors.push({ row, message: `Thiếu ${C.name.label}` })
    const unit = nfcText(at(index.unit))
    if (unit === null) errors.push({ row, message: `Thiếu ${C.unit.label}` })

    // R-NEGPRICE: Linh's sheet has negative prices (a dragged fill series); they read as no price.
    let unitPrice: number | null = null
    const price = parseNumberCell(at(index.unitPrice))
    if (price !== null && 'error' in price) errors.push({ row, message: `${C.unitPrice.label}: ${price.error}` })
    else if (price !== null && price.value < 0) warnings.push({ row, message: 'Đơn giá âm, bỏ qua' })
    else if (price !== null) {
      unitPrice = Math.round(price.value * 100) / 100
      if (unitPrice !== price.value) rounding.add(row)
    }
    const warnThreshold = readQty(at(index.warnThreshold), C.warnThreshold.label, row, errors, rounding, false)

    const opening = parseNumberCell(at(index.opening))
    if (opening !== null && !('value' in opening && opening.value === 0)) {
      warnings.push({ row, message: 'Tồn đầu nhập ở mục Tồn kho' })
    }

    const statusText = textCell(at(index.status))
    const active = statusText === null ? null : (STATUS[statusText.normalize('NFC').toLowerCase()] ?? undefined)
    if (active === undefined) errors.push({ row, message: `${C.status.label} không hợp lệ: "${statusText}"` })
    const batchText = textCell(at(index.batch))
    const batchTracked = parseYesNo(at(index.batch))
    if (batchText !== null && batchTracked === null) {
      errors.push({ row, message: `${C.batch.label} không hợp lệ: "${batchText}"` })
    }

    if (code !== null) {
      const first = noteFirst(seen, codeKey(code), row)
      if (first !== null) errors.push({ row, message: `Mã ${code} lặp ở dòng ${first}, ${row}` })
      const existing = stored.get(codeKey(code))
      if (existing && existing.inUse && grp !== null && unit !== null) {
        const changes = grp !== existing.grp || unitKey(unit) !== unitKey(existing.unit)
          || (batchTracked !== null && batchTracked !== existing.batchTracked)
        if (changes) {
          errors.push({ row, message: `Vật tư ${existing.code} đã có phát sinh nên không đổi được Nhóm, ĐVT hoặc Quản lý theo Batch` })
        }
      }
    }

    const images = imagesByRow.get(row) ?? []
    if (images.length > 1) multiImage += 1
    if (errors.length > before || code === null || name === null || unit === null || grp === null) continue
    rows.push({
      row,
      code,
      name,
      grp,
      unit,
      unitPrice,
      warnThreshold: warnThreshold ?? null,
      spec: nfcText(at(index.spec)),
      active: active ?? null,
      batchTracked,
      image: images[0] ?? null,
    })
  }
  const notes = [
    ...roundingNote(rounding),
    ...(multiImage > 0 ? [`${multiImage} dòng có nhiều ảnh`] : []),
  ]
  return finishResult(sheet.name, rows, data.length, errors, warnings, notes)
}

export interface CatalogueDiff {
  added: CatalogueRow[]
  changed: Array<{ row: CatalogueRow; material: Material; fields: FieldChange[] }>
  unchanged: CatalogueRow[]
}

const same = (a: string | null, b: string | null) => (a ?? '').normalize('NFC') === (b ?? '').normalize('NFC')

/**
 * The preview of a parsed catalogue against the stored one, by code. A blank
 * optional cell (price, threshold, spec, status, batch) keeps the stored
 * value, so it is never a change (contract §3.1 `vt_import_materials`).
 */
export function diffCatalogue(rows: CatalogueRow[], materials: Material[]): CatalogueDiff {
  const stored = indexBy(materials, (m) => m.code)
  const out: CatalogueDiff = { added: [], changed: [], unchanged: [] }
  for (const row of rows) {
    const m = stored.get(codeKey(row.code))
    if (!m) {
      out.added.push(row)
      continue
    }
    const fields: FieldChange[] = []
    if (!same(row.name, m.name)) fields.push({ field: C.name.label, from: m.name, to: row.name })
    if (row.grp !== m.grp) fields.push({ field: C.grp.label, from: m.grp, to: row.grp })
    if (!same(row.unit, m.unit)) fields.push({ field: C.unit.label, from: m.unit, to: row.unit })
    if (row.unitPrice !== null && row.unitPrice !== m.unitPrice) fields.push({ field: C.unitPrice.label, from: m.unitPrice, to: row.unitPrice })
    if (row.warnThreshold !== null && row.warnThreshold !== m.warnThreshold) {
      fields.push({ field: C.warnThreshold.label, from: m.warnThreshold, to: row.warnThreshold })
    }
    if (row.spec !== null && !same(row.spec, m.spec)) fields.push({ field: C.spec.label, from: m.spec, to: row.spec })
    if (row.active !== null && row.active !== m.active) fields.push({ field: C.status.label, from: m.active, to: row.active })
    if (row.batchTracked !== null && row.batchTracked !== m.batchTracked) {
      fields.push({ field: C.batch.label, from: m.batchTracked, to: row.batchTracked })
    }
    if (fields.length > 0) out.changed.push({ row, material: m, fields })
    else out.unchanged.push(row)
  }
  return out
}
