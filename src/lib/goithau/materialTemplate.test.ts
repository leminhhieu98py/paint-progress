import { describe, expect, it } from 'vitest'
import { GT_MATERIAL_COLUMNS } from '../../domain/goithau/imports/materials'
import { readVtWorkbook } from '../vattu/xlsx'
import { buildGtMaterialTemplate } from './materialTemplate'

describe('buildGtMaterialTemplate (GT-MAT-1)', () => {
  it('is one header row of the importer\'s six labels, in sheet «VatTu», named Mau_VatTu_GoiThau.xlsx', async () => {
    const { blob, fileName } = await buildGtMaterialTemplate()
    expect(fileName).toBe('Mau_VatTu_GoiThau.xlsx')
    const wb = await readVtWorkbook(blob)
    expect(wb.sheets).toEqual([{ name: 'VatTu', rows: [['Mã VT', 'Tên', 'ĐVT', 'Nhóm', 'Thinner dùng', 'Kế hoạch']] }])
    expect(wb.sheets[0].rows[0]).toEqual(Object.values(GT_MATERIAL_COLUMNS).map((c) => c.label))
  })

  it('freezes and tints the header like the Vật tư templates', async () => {
    const { Workbook } = await import('exceljs')
    const wb = new Workbook()
    await wb.xlsx.load(await (await buildGtMaterialTemplate()).blob.arrayBuffer())
    const ws = wb.worksheets[0]
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(ws.getCell('A1').fill).toMatchObject({ type: 'pattern', fgColor: { argb: 'FFFAE2D5' } })
    expect(ws.getCell('F1').font?.bold).toBe(true)
  })
})
