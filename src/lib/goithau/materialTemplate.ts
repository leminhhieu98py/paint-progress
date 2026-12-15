import { GT_MATERIAL_COLUMNS } from '../../domain/goithau/imports/materials'

/**
 * «Tải file mẫu» of a package's materials import (GT-MAT-1): one header row
 * of the parser's own labels -- Mã VT, Tên, ĐVT, Nhóm, Thinner dùng, Kế
 * hoạch -- so the template cannot drift from its importer, frozen and tinted
 * as the Vật tư templates (`lib/vattu/templates.ts`). Header only, no example
 * row (an example left in would be imported). ExcelJS is imported dynamically.
 */

const SHEET_NAME = 'VatTu'
/** ASCII, so every phone and mail client keeps it intact. */
const FILE_NAME = 'Mau_VatTu_GoiThau.xlsx'
/** The header tint and rule of the app's other exports. */
const HEADER_FILL = 'FFFAE2D5'
const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export async function buildGtMaterialTemplate(): Promise<{ blob: Blob; fileName: string }> {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  wb.creator = 'paint-progress'
  const sheet = wb.addWorksheet(SHEET_NAME)
  sheet.columns = Object.values(GT_MATERIAL_COLUMNS).map((c) => ({
    header: c.label,
    width: Math.max(12, Math.min(40, c.label.length + 4)),
  }))
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell) => {
    cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
    cell.font = { bold: true }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  })
  const buffer = await wb.xlsx.writeBuffer()
  return { blob: new Blob([buffer], { type: XLSX_TYPE }), fileName: FILE_NAME }
}
