import type { DayKey } from '../../domain/vattu/types'

/**
 * The Excel export every Vật tư table has (spec §17): the rows the screen
 * shows after its filters, under a title and a tinted, frozen header band,
 * numbers and dates in vi formats. The screen saves the Blob with
 * `downloadWorkbook` (lib/projectReport) under `vtExportFileName`.
 *
 * ExcelJS is imported dynamically (reportXlsx.ts): nothing downloads it until
 * somebody presses an export button.
 */

export type VtExportSection =
  | 'TongQuan' | 'TruyXuat' | 'TonKho' | 'CapPhat' | 'TaiSan' | 'HoanTra' | 'NhapKho'
  | 'DeXuat' | 'Budget' | 'DuAn' | 'DanhMuc' | 'PhanTich' | 'NhatKy' | 'LichSuImport'
  | 'TonDau' | 'KiemKe' | 'KhoViTri' | 'ViTriSuDung' | 'LoiImport'

export interface VtExportColumn<T> {
  header: string
  value: (row: T) => string | number | Date | null
  width?: number
  /** Defaults: per cell, VT_INT_FMT for a whole number, VT_DEC_FMT otherwise; VT_DATE_FMT for dates. */
  numFmt?: string
}

/** A whole number (quantity or money): thousands grouped. */
export const VT_INT_FMT = '#,##0'
/** A number with a fraction: thousands grouped, 2 decimals (`#,##0.##` would leave "5." on whole numbers). */
export const VT_DEC_FMT = '#,##0.00'
export const VT_DATE_FMT = 'dd/mm/yyyy'

/** The header tint and rule of the app's other exports (employeesXlsx, reportXlsx). */
const HEADER_FILL = 'FFFAE2D5'
const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/**
 * A day as an Excel date cell: midnight UTC, which ExcelJS writes as that
 * calendar day whatever the reader's time zone (the read side, msToDay in
 * domain/piping/imports, takes it back the same way). Null stays null.
 */
export function vtDayCell(day: DayKey | null): Date | null {
  if (day === null) return null
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/** Excel refuses sheet names over 31 characters or with []:*?/\ in them. */
function sheetName(name: string): string {
  return name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet1'
}

/** One table of a workbook: its sheet name, the title in row 1, the columns and the rows. */
export interface VtSheet<T> { sheetName: string; title: string; columns: VtExportColumn<T>[]; rows: T[] }

type ExcelWorkbook = InstanceType<typeof import('exceljs').Workbook>

/** Row 1 the title, row 2 the header band (frozen), one row per item from row 3; a null value is a blank cell. */
function addTableSheet<T>(wb: ExcelWorkbook, name: string, i: VtSheet<T>): void {
  const sheet = wb.addWorksheet(name)
  i.columns.forEach((c, n) => {
    sheet.getColumn(n + 1).width = c.width ?? Math.max(12, Math.min(40, c.header.length + 4))
  })
  const title = sheet.getCell(1, 1)
  title.value = i.title
  title.font = { bold: true, size: 13 }

  const header = sheet.getRow(2)
  i.columns.forEach((c, n) => {
    const cell = header.getCell(n + 1)
    cell.value = c.header
    cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
    cell.font = { bold: true }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  })

  i.rows.forEach((item, r) => {
    const row = sheet.getRow(r + 3)
    i.columns.forEach((c, n) => {
      const cell = row.getCell(n + 1)
      const value = c.value(item)
      cell.value = value
      cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN }
      if (c.numFmt !== undefined && value !== null) cell.numFmt = c.numFmt
      else if (typeof value === 'number') cell.numFmt = Number.isInteger(value) ? VT_INT_FMT : VT_DEC_FMT
      else if (value instanceof Date) cell.numFmt = VT_DATE_FMT
    })
  })
  sheet.views = [{ state: 'frozen', ySplit: 2 }]
}

async function writeXlsx(wb: ExcelWorkbook): Promise<Blob> {
  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], { type: XLSX_TYPE })
}

/** One table as a workbook of one sheet. */
export async function buildVtTableXlsx<T>(i: VtSheet<T>): Promise<Blob> {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  wb.creator = 'paint-progress'
  addTableSheet(wb, sheetName(i.sheetName), i)
  return writeXlsx(wb)
}

/**
 * Several tables in one workbook, a sheet each in the order given, each
 * laid out and formatted as `buildVtTableXlsx` lays out its one. A sheet
 * name already taken gets " (2)", " (3)" -- Excel refuses two alike.
 */
export async function buildVtWorkbookXlsx<T extends unknown[]>(sheets: { [K in keyof T]: VtSheet<T[K]> }): Promise<Blob> {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  wb.creator = 'paint-progress'
  const taken = new Set<string>()
  for (const sheet of sheets as unknown as ReadonlyArray<VtSheet<unknown>>) {
    const base = sheetName(sheet.sheetName)
    let name = base
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 31 - ` (${n})`.length)} (${n})`
    taken.add(name.toLowerCase())
    addTableSheet(wb, name, sheet)
  }
  return writeXlsx(wb)
}

/**
 * The errors of a refused import, for whoever cleans the file: the Excel row
 * as a plain number (no thousands mark, as Excel numbers its rows), a
 * file-level error with a blank row.
 */
export function importErrorsSheet(
  fileName: string,
  errors: ReadonlyArray<{ row: number | null; message: string }>,
): VtSheet<{ row: number | null; message: string }> {
  return {
    sheetName: 'Lỗi import',
    title: `Lỗi import ${fileName}`,
    columns: [
      { header: 'Dòng', value: (e) => e.row, width: 10, numFmt: '0' },
      { header: 'Lỗi', value: (e) => e.message, width: 80 },
    ],
    rows: [...errors],
  }
}

/** `<Section>_<yyyymmdd>.xlsx` (spec §17): ASCII, sorted by date in a folder. */
export function vtExportFileName(section: VtExportSection, today: DayKey): string {
  return `${section}_${today.replace(/-/g, '')}.xlsx`
}
