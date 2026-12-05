import { ASSET_COLUMNS } from '../../domain/vattu/imports/assets'
import { BUDGET_COLUMNS } from '../../domain/vattu/imports/budget'
import { CATALOGUE_COLUMNS } from '../../domain/vattu/imports/catalogue'
import type { VtColumn } from '../../domain/vattu/imports/common'
import { ISSUE_HISTORY_COLUMNS } from '../../domain/vattu/imports/issueHistory'
import { OPENING_COLUMNS } from '../../domain/vattu/imports/opening'
import { PROJECT_COLUMNS } from '../../domain/vattu/imports/projects'
import { REQUEST_HISTORY_COLUMNS } from '../../domain/vattu/imports/requestHistory'

/**
 * The "Tải file mẫu" workbooks of the Vật tư imports (spec §17, C3): one
 * header row per import, built in the browser the way `lib/piping/templates.ts`
 * builds Piping's. The headers are the column labels of the parser that reads
 * them back -- Linh's own sheet headers -- so a template cannot drift from its
 * importer, and the sheet carries the name of Linh's sheet so a template
 * filled in and a copy of her workbook read the same.
 *
 * Header only, no example row (an example left in would be imported). Date
 * columns are formatted dd/mm/yyyy. ExcelJS is imported dynamically.
 */

export type VtTemplateKind = 'catalogue' | 'projects' | 'budget' | 'opening' | 'request_history' | 'issue_history' | 'assets'

/** The header tint and rule of the app's other exports (employeesXlsx, reportXlsx). */
const HEADER_FILL = 'FFFAE2D5'
const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
const DATE_FORMAT = 'dd/mm/yyyy'
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

interface TemplateSpec {
  sheetName: string
  fileName: string
  columns: Record<string, VtColumn>
  /** Keys of the date columns. */
  dates: string[]
}

const SPECS: Record<VtTemplateKind, TemplateSpec> = {
  catalogue: { sheetName: 'DIM_Vattu', fileName: 'Mau_DanhMuc.xlsx', columns: CATALOGUE_COLUMNS, dates: [] },
  projects: { sheetName: 'DIM_DuAN', fileName: 'Mau_DuAn.xlsx', columns: PROJECT_COLUMNS, dates: ['startDate', 'endDate'] },
  budget: { sheetName: 'FACT_Budget', fileName: 'Mau_Budget.xlsx', columns: BUDGET_COLUMNS, dates: [] },
  opening: { sheetName: 'Tồn đầu', fileName: 'Mau_TonDau.xlsx', columns: OPENING_COLUMNS, dates: ['mfgDate', 'expiryDate'] },
  request_history: {
    sheetName: 'FACT_Request',
    fileName: 'Mau_LichSuDeXuat.xlsx',
    columns: REQUEST_HISTORY_COLUMNS,
    dates: ['requestDate', 'needBy', 'deliveredOn'],
  },
  issue_history: { sheetName: 'FACT_CapPhat', fileName: 'Mau_LichSuCapPhat.xlsx', columns: ISSUE_HISTORY_COLUMNS, dates: ['issuedOn'] },
  assets: { sheetName: 'DIM_MMTB', fileName: 'Mau_TaiSan.xlsx', columns: ASSET_COLUMNS, dates: ['receivedOn', 'returnedOn'] },
}

/** The template of one import: its labels in the parser's order, header frozen and tinted. */
export async function buildVtTemplate(kind: VtTemplateKind): Promise<Blob> {
  const spec = SPECS[kind]
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  wb.creator = 'paint-progress'
  const sheet = wb.addWorksheet(spec.sheetName)
  sheet.columns = Object.entries(spec.columns).map(([key, c]) => ({
    header: c.label,
    width: Math.max(12, Math.min(40, c.label.length + 4)),
    ...(spec.dates.includes(key) ? { style: { numFmt: DATE_FORMAT } } : {}),
  }))
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell) => {
    cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
    cell.font = { bold: true }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    // The column style would format the header cell as a date too.
    cell.numFmt = 'General'
  })
  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], { type: XLSX_TYPE })
}

/** The template's file name: ASCII, so every phone and mail client keeps it intact. */
export function vtTemplateFileName(kind: VtTemplateKind): string {
  return SPECS[kind].fileName
}
