import { describe, expect, it } from 'vitest'
import { buildVtTableXlsx, vtDayCell, vtExportFileName, VT_DATE_FMT, VT_DEC_FMT, VT_INT_FMT } from './export'

interface Row { code: string; qty: number; price: number | null; day: string | null }

const ROWS: Row[] = [
  { code: '003.002.006.002', qty: 12.5, price: 620852, day: '2026-12-05' },
  { code: '010.002.043', qty: 3, price: null, day: null },
]

async function build() {
  const blob = await buildVtTableXlsx<Row>({
    sheetName: 'Danh mục',
    title: 'Danh mục vật tư',
    columns: [
      { header: 'Mã', value: (r) => r.code, width: 18 },
      { header: 'Tồn', value: (r) => r.qty },
      { header: 'Đơn giá', value: (r) => r.price },
      { header: 'Ngày', value: (r) => vtDayCell(r.day) },
    ],
    rows: ROWS,
  })
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  return wb.worksheets[0]
}

describe('buildVtTableXlsx', () => {
  it('writes a title, a tinted frozen header band and one row per item', async () => {
    const ws = await build()
    expect(ws.name).toBe('Danh mục')
    expect(ws.getCell('A1').value).toBe('Danh mục vật tư')
    expect(ws.getCell('A1').font?.bold).toBe(true)
    expect(ws.getRow(2).values).toEqual([undefined, 'Mã', 'Tồn', 'Đơn giá', 'Ngày'])
    expect(ws.getCell('B2').fill).toMatchObject({ type: 'pattern', fgColor: { argb: 'FFFAE2D5' } })
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 2 })
    expect(ws.getColumn(1).width).toBe(18)
    expect(ws.getCell('A3').value).toBe('003.002.006.002')
    expect(ws.getCell('B3').value).toBe(12.5)
    expect(ws.getCell('D3').value).toEqual(new Date('2026-12-05T00:00:00Z'))
    expect(ws.rowCount).toBe(4)
  })

  it('formats each number by its value (whole → #,##0, else #,##0.00), dates dd/mm/yyyy, a missing value blank', async () => {
    const ws = await build()
    expect(ws.getCell('B3').numFmt).toBe(VT_DEC_FMT)
    expect(ws.getCell('B4').numFmt).toBe(VT_INT_FMT)
    expect(ws.getCell('C3').numFmt).toBe(VT_INT_FMT)
    expect(ws.getCell('D3').numFmt).toBe(VT_DATE_FMT)
    expect(ws.getCell('A3').numFmt).toBeUndefined()
    expect(ws.getCell('C4').value).toBeNull()
    expect(ws.getCell('D4').value).toBeNull()
    expect([VT_INT_FMT, VT_DEC_FMT, VT_DATE_FMT]).toEqual(['#,##0', '#,##0.00', 'dd/mm/yyyy'])
  })
})

describe('vtExportFileName', () => {
  it('is <Section>_<yyyymmdd>.xlsx', () => {
    expect(vtExportFileName('DanhMuc', '2026-12-05')).toBe('DanhMuc_20261205.xlsx')
    expect(vtExportFileName('LichSuImport', '2027-01-31')).toBe('LichSuImport_20270131.xlsx')
  })
})
