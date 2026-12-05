import { describe, expect, it } from 'vitest'
import TINY_PNG_URL from '../../domain/vattu/__fixtures__/tiny.png?inline'
import { readVtWorkbook, VT_MAX_IMPORT_BYTES, VtFileError } from './xlsx'

const TINY_PNG = Uint8Array.from(atob(TINY_PNG_URL.split(',')[1]), (c) => c.charCodeAt(0))

async function workbook(build: (wb: import('exceljs').Workbook) => void): Promise<Blob> {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  build(wb)
  return new Blob([await wb.xlsx.writeBuffer()])
}

describe('readVtWorkbook', () => {
  it('reads every sheet into rows of cell values (formula results, blanks as null)', async () => {
    const file = await workbook((wb) => {
      const s = wb.addWorksheet('DIM_Vattu')
      s.getCell('A1').value = 'Mã VTTB'
      s.getCell('B1').value = 'Tồn đầu'
      s.getCell('A2').value = '003.002'
      s.getCell('C2').value = { formula: '1+1', result: 2 }
      wb.addWorksheet('Trống')
    })
    const r = await readVtWorkbook(file)
    expect(r.sheets).toEqual([
      { name: 'DIM_Vattu', rows: [['Mã VTTB', 'Tồn đầu'], ['003.002', null, 2]] },
      { name: 'Trống', rows: [] },
    ])
    expect(r.images).toEqual([])
  })

  it('returns embedded images by their top-left anchor cell when asked', async () => {
    const file = await workbook((wb) => {
      const s = wb.addWorksheet('DIM_Vattu')
      s.getCell('A3').value = 'x'
      const id = wb.addImage({ buffer: TINY_PNG as unknown as import('exceljs').Buffer, extension: 'png' })
      s.addImage(id, { tl: { col: 7.2, row: 2.1 }, ext: { width: 20, height: 20 } })
    })
    expect((await readVtWorkbook(file)).images).toEqual([])
    const r = await readVtWorkbook(file, { images: true })
    expect(r.images).toEqual([{ sheetName: 'DIM_Vattu', row: 3, col: 8, extension: 'png', data: TINY_PNG }])
  })

  it('refuses a file over 30 MB before reading it', async () => {
    const err = await readVtWorkbook(new Blob([new Uint8Array(VT_MAX_IMPORT_BYTES + 1)])).catch((e: unknown) => e)
    expect(err).toEqual(new VtFileError('File lớn hơn 30 MB'))
  })

  it('refuses something that is not an .xlsx', async () => {
    const err = await readVtWorkbook(new Blob(['Mã VTTB,Tên\n'])).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VtFileError)
    expect((err as Error).message).toBe('Không đọc được file. Hãy chọn file Excel (.xlsx)')
  })
})
