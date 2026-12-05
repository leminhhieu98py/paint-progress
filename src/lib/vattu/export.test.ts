import { describe, expect, it } from 'vitest'
import { buildVtTableXlsx, buildVtWorkbookXlsx, importErrorsSheet, vtDayCell, vtExportFileName, VT_DATE_FMT, VT_DEC_FMT, VT_INT_FMT } from './export'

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

describe('buildVtWorkbookXlsx', () => {
  it('writes one formatted sheet per table, in order, names cut to Excel rules and kept apart', async () => {
    const blob = await buildVtWorkbookXlsx([
      { sheetName: 'Danh mục', title: 'Danh mục vật tư', columns: [{ header: 'Mã', value: (r: Row) => r.code }], rows: ROWS },
      { sheetName: 'Tồn: kho/vị trí', title: 'Tồn kho', columns: [{ header: 'Tồn', value: (r: Row) => r.qty }], rows: ROWS },
      { sheetName: 'Danh mục', title: 'Trống', columns: [{ header: 'Mã', value: (r: Row) => r.code }], rows: [] },
    ])
    const { Workbook } = await import('exceljs')
    const wb = new Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Danh mục', 'Tồn  kho vị trí', 'Danh mục (2)'])
    const stock = wb.worksheets[1]
    expect(stock.getCell('A1').value).toBe('Tồn kho')
    expect(stock.getCell('A2').fill).toMatchObject({ type: 'pattern', fgColor: { argb: 'FFFAE2D5' } })
    expect(stock.views[0]).toMatchObject({ state: 'frozen', ySplit: 2 })
    expect(stock.getCell('A3').numFmt).toBe(VT_DEC_FMT)
    expect(wb.worksheets[2].rowCount).toBe(2)
  })
})

describe('vtExportFileName', () => {
  it('is <Section>_<yyyymmdd>.xlsx', () => {
    expect(vtExportFileName('DanhMuc', '2026-12-05')).toBe('DanhMuc_20261205.xlsx')
    expect(vtExportFileName('LichSuImport', '2027-01-31')).toBe('LichSuImport_20270131.xlsx')
  })
})

describe('importErrorsSheet', () => {
  it('lists each error with its Excel row printed plain, a file-level error with a blank row', async () => {
    const blob = await buildVtTableXlsx(importErrorsSheet('XDVTH.xlsx', [
      { row: 2094, message: 'Thiếu Số lượng cấp phát' },
      { row: null, message: 'Không tìm thấy sheet FACT_CapPhat' },
    ]))
    const { Workbook } = await import('exceljs')
    const wb = new Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    const ws = wb.worksheets[0]
    expect(ws.name).toBe('Lỗi import')
    expect(ws.getCell('A1').value).toBe('Lỗi import XDVTH.xlsx')
    expect(ws.getRow(2).values).toEqual([undefined, 'Dòng', 'Lỗi'])
    expect(ws.getCell('A3').value).toBe(2094)
    expect(ws.getCell('A3').numFmt).toBe('0')
    expect(ws.getCell('B3').value).toBe('Thiếu Số lượng cấp phát')
    expect(ws.getCell('A4').value).toBeNull()
    expect(vtExportFileName('LoiImport', '2026-12-05')).toBe('LoiImport_20261205.xlsx')
  })
})
