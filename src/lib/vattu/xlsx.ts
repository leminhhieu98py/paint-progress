import type { CellValue, SheetRows } from '../../domain/piping/imports'
import type { SheetImage, VtWorkbook } from '../../domain/vattu/imports/types'
import { normalizeCell } from '../piping/xlsx'

/**
 * Reads an uploaded workbook for the Vật tư imports (spec §17, CAT-3), the
 * way `lib/piping/xlsx.ts` does for Piping, plus the images embedded in the
 * sheets (Linh's catalogue carries one photo per material). Columns, rows and
 * validation live in `domain/vattu/imports`; this file only opens the file.
 *
 * ExcelJS is imported dynamically (reportXlsx.ts): nothing downloads it until
 * somebody picks a file.
 */

export type { SheetImage, VtWorkbook }

/** CAT-3: Linh's workbook with its 77 photos is 24 MB. */
export const VT_MAX_IMPORT_BYTES = 30 * 1024 * 1024

/** A file that cannot be read at all; the message is for the user. */
export class VtFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VtFileError'
  }
}

const IMAGE_EXTENSIONS: Record<string, SheetImage['extension']> = { png: 'png', jpeg: 'jpeg', jpg: 'jpeg', gif: 'gif' }

/**
 * Every worksheet, in workbook order, as rows of cell values: `rows[i]` is
 * sheet row `i + 1` (an empty row is `[]`), `rows[i][j]` column `j + 1`. With
 * `images`, also every embedded png/jpeg/gif by its top-left anchor cell
 * (other formats, e.g. emf, are left out). Refuses a file over 30 MB before
 * opening it, and anything ExcelJS cannot open, with a message for the user.
 */
export async function readVtWorkbook(file: Blob, opts: { images?: boolean } = {}): Promise<VtWorkbook> {
  if (file.size > VT_MAX_IMPORT_BYTES) throw new VtFileError('File lớn hơn 30 MB')
  const data = await file.arrayBuffer()
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  try {
    await wb.xlsx.load(data)
  } catch {
    throw new VtFileError('Không đọc được file. Hãy chọn file Excel (.xlsx)')
  }
  const sheets: SheetRows[] = wb.worksheets.map((ws) => {
    const rows: CellValue[][] = []
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: CellValue[] = []
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cells[col - 1] = normalizeCell(cell.value)
      })
      for (let i = 0; i < cells.length; i += 1) if (cells[i] === undefined) cells[i] = null
      while (cells.length > 0 && cells[cells.length - 1] === null) cells.pop()
      rows[rowNumber - 1] = cells
    })
    for (let i = 0; i < rows.length; i += 1) if (rows[i] === undefined) rows[i] = []
    return { name: ws.name, rows }
  })
  const images: SheetImage[] = []
  if (opts.images) {
    for (const ws of wb.worksheets) {
      for (const img of ws.getImages()) {
        const media = wb.getImage(Number(img.imageId))
        const extension = IMAGE_EXTENSIONS[String(media?.extension ?? '').toLowerCase()]
        if (!media?.buffer || !extension) continue
        const tl = img.range.tl
        images.push({
          sheetName: ws.name,
          row: tl.nativeRow + 1,
          col: tl.nativeCol + 1,
          extension,
          data: new Uint8Array(media.buffer as unknown as ArrayBuffer),
        })
      }
    }
  }
  return { sheets, images }
}
