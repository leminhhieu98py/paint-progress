import { describe, expect, it } from 'vitest'
import { ASSET_COLUMNS } from '../../domain/vattu/imports/assets'
import { BUDGET_COLUMNS } from '../../domain/vattu/imports/budget'
import { CATALOGUE_COLUMNS } from '../../domain/vattu/imports/catalogue'
import type { VtColumn } from '../../domain/vattu/imports/common'
import { ISSUE_HISTORY_COLUMNS } from '../../domain/vattu/imports/issueHistory'
import { OPENING_COLUMNS } from '../../domain/vattu/imports/opening'
import { PROJECT_COLUMNS } from '../../domain/vattu/imports/projects'
import { REQUEST_HISTORY_COLUMNS } from '../../domain/vattu/imports/requestHistory'
import { buildVtTemplate, vtTemplateFileName, type VtTemplateKind } from './templates'
import { readVtWorkbook } from './xlsx'

const labels = (columns: Record<string, VtColumn>) => Object.values(columns).map((c) => c.label)

const CASES: Array<[VtTemplateKind, string, string, Record<string, VtColumn>]> = [
  ['catalogue', 'Mau_DanhMuc.xlsx', 'DIM_Vattu', CATALOGUE_COLUMNS],
  ['projects', 'Mau_DuAn.xlsx', 'DIM_DuAN', PROJECT_COLUMNS],
  ['budget', 'Mau_Budget.xlsx', 'FACT_Budget', BUDGET_COLUMNS],
  ['opening', 'Mau_TonDau.xlsx', 'Tồn đầu', OPENING_COLUMNS],
  ['request_history', 'Mau_LichSuDeXuat.xlsx', 'FACT_Request', REQUEST_HISTORY_COLUMNS],
  ['issue_history', 'Mau_LichSuCapPhat.xlsx', 'FACT_CapPhat', ISSUE_HISTORY_COLUMNS],
  ['assets', 'Mau_TaiSan.xlsx', 'DIM_MMTB', ASSET_COLUMNS],
]

describe('buildVtTemplate', () => {
  it.each(CASES)('%s: one header row of the importer\'s canonical labels, in its sheet', async (kind, _file, sheet, columns) => {
    const wb = await readVtWorkbook(await buildVtTemplate(kind))
    expect(wb.sheets).toEqual([{ name: sheet, rows: [labels(columns)] }])
  })

  it('freezes and tints the header, and formats date columns dd/mm/yyyy', async () => {
    const { Workbook } = await import('exceljs')
    const wb = new Workbook()
    await wb.xlsx.load(await (await buildVtTemplate('request_history')).arrayBuffer())
    const ws = wb.worksheets[0]
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(ws.getCell('A1').fill).toMatchObject({ type: 'pattern', fgColor: { argb: 'FFFAE2D5' } })
    expect(ws.getCell('A1').font?.bold).toBe(true)
    expect(ws.getColumn(3).numFmt).toBe('dd/mm/yyyy')
    expect(ws.getColumn(7).numFmt).toBeUndefined()
  })
})

describe('vtTemplateFileName', () => {
  it.each(CASES)('%s → %s', (kind, file) => {
    expect(vtTemplateFileName(kind)).toBe(file)
  })
})
