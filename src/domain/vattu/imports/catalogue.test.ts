import { describe, expect, it } from 'vitest'
import { DIM_VATTU } from '../__fixtures__/dimVattu'
import { makeContext, material } from '../__fixtures__/context'
import { diffCatalogue, parseCatalogue } from './catalogue'
import type { SheetImage, VtWorkbook } from './types'

function image(row: number, col: number, byte: number, sheetName = 'DIM_Vattu'): SheetImage {
  return { sheetName, row, col, extension: 'png', data: new Uint8Array([byte]) }
}

function wb(images: SheetImage[] = [], rows = DIM_VATTU.rows): VtWorkbook {
  return { sheets: [{ name: 'DIM_Vattu', rows }], images }
}

describe('parseCatalogue', () => {
  it('reads the DIM_Vattu fixture: 7 rows, every group, codes trimmed', () => {
    const r = parseCatalogue(wb(), makeContext())
    expect(r.errors).toEqual([])
    expect(r.sheetName).toBe('DIM_Vattu')
    expect(r.rowCount).toBe(7)
    expect(r.rows.map((x) => x.grp)).toEqual(['VTTH', 'VTTH_SON', 'HAT_MAI', 'CCDC', 'BHLD', 'VTTH_SON', 'VTTH_SON'])
    expect(r.rows[0]).toEqual({
      row: 2,
      code: '003.002.006.002',
      name: 'Dầu Diezel (DO) 0.05%S, TCVN 5689:2005/TCCS 03:2015/PLX, Việt Nam',
      grp: 'VTTH',
      unit: 'Lít',
      unitPrice: 620852,
      warnThreshold: 100,
      spec: null,
      active: null,
      batchTracked: null,
      image: null,
    })
    expect(r.rows[6].code).toBe('003.009.002.565')
  })

  it('warns that Tồn đầu belongs to Tồn kho and ignores it', () => {
    const r = parseCatalogue(wb(), makeContext())
    expect(r.warnings).toEqual([{ row: 7, message: 'Tồn đầu nhập ở mục Tồn kho' }])
  })

  it('matches images by anchor row in the image column, first wins, and counts rows with several', () => {
    const imgs = [image(3, 8, 1), image(3, 8, 2), image(5, 8, 3), image(5, 2, 4), image(1, 8, 5), image(4, 8, 6, 'Other')]
    const r = parseCatalogue(wb(imgs), makeContext())
    expect(r.rows.find((x) => x.row === 3)?.image?.data).toEqual(new Uint8Array([1]))
    expect(r.rows.find((x) => x.row === 5)?.image?.data).toEqual(new Uint8Array([3]))
    expect(r.rows.filter((x) => x.image !== null)).toHaveLength(2)
    expect(r.notes).toEqual(['1 dòng có nhiều ảnh'])
  })

  it('reads the optional C3 columns: Quy cách, Trạng thái, Quản lý theo Batch', () => {
    const rows = [
      ['Phân loại', 'Mã VTTB', 'Tên TTTB', 'Đơn vị', 'Quy cách', 'Trạng thái', 'Batch'],
      ['VTTH', 'A1', 'A', 'Cái', '10 cái/hộp', 'Ngừng sử dụng', 'Có'],
      ['VTTH', 'A2', 'B', 'Cái', null, 'Đang sử dụng', 'Không'],
      ['VTTH', 'A3', 'C', 'Cái', null, 'Tạm dừng', 'Có thể'],
    ]
    const r = parseCatalogue(wb([], rows), makeContext())
    expect(r.errors).toEqual([
      { row: 4, message: 'Trạng thái không hợp lệ: "Tạm dừng"' },
      { row: 4, message: 'Quản lý theo Batch không hợp lệ: "Có thể"' },
    ])
    const ok = parseCatalogue(wb([], rows.slice(0, 3)), makeContext())
    expect(ok.rows.map((x) => [x.spec, x.active, x.batchTracked])).toEqual([['10 cái/hộp', false, true], [null, true, false]])
  })

  it('rounds Đơn giá to 2 decimals and reads a negative one as no price, with a warning (R-NEGPRICE)', () => {
    const rows = [
      ['Phân loại', 'Mã VTTB', 'Tên TTTB', 'Đơn vị', 'Đơn giá'],
      ['VTTH', 'A1', 'A', 'Cái', 1203040.456],
      ['VTTH', 'A2', 'B', 'Cái', -225361],
    ]
    const r = parseCatalogue(wb([], rows), makeContext())
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.unitPrice)).toEqual([1203040.46, null])
    expect(r.warnings).toEqual([{ row: 3, message: 'Đơn giá âm, bỏ qua' }])
    expect(r.notes).toEqual(['1 dòng làm tròn 2 chữ số'])
    const stored = material('A2', 'Cái', 'VTTH', { name: 'B', unitPrice: 5000 })
    expect(diffCatalogue(r.rows, [stored]).unchanged.map((x) => x.code)).toEqual(['A2'])
  })

  it('refuses missing fields, a bad group and a repeated code, writing nothing', () => {
    const rows = [
      ['Phân loại', 'Mã VTTB', 'Tên TTTB', 'Đơn vị', 'Đơn giá'],
      ['VTTH', 'A1', 'A', 'Cái', 10],
      ['Sơn', 'A2', null, 'Cái', 1],
      ['VTTH', 'a1 ', 'A again', null],
    ]
    const r = parseCatalogue(wb([], rows), makeContext())
    expect(r.rows).toEqual([])
    expect(r.errors).toEqual([
      { row: 3, message: 'Phân loại không hợp lệ: "Sơn"' },
      { row: 3, message: 'Thiếu Tên TTTB' },
      { row: 4, message: 'Thiếu Đơn vị' },
      { row: 4, message: 'Mã a1 lặp ở dòng 2, 4' },
    ])
  })

  it('refuses changing group, unit or batch flag of a material in use (B25), but not of an unused one', () => {
    const used = material('003.002.006.002', 'Cái', 'VTTH', { inUse: true })
    const r = parseCatalogue(wb(), makeContext({ materials: [used] }))
    expect(r.errors).toEqual([
      { row: 2, message: 'Vật tư 003.002.006.002 đã có phát sinh nên không đổi được Nhóm, ĐVT hoặc Quản lý theo Batch' },
    ])
    const sameUnitOtherCase = material('003.002.006.002', 'lít ', 'VTTH', { inUse: true })
    expect(parseCatalogue(wb(), makeContext({ materials: [sameUnitOtherCase] })).errors).toEqual([])
    const unused = material('003.002.006.002', 'Cái', 'CCDC')
    expect(parseCatalogue(wb(), makeContext({ materials: [unused] })).errors).toEqual([])
  })

  it('reports the 20 000 row cap', () => {
    const rows = [DIM_VATTU.rows[0], ...Array.from({ length: 20_001 }, (_, i) => ['VTTH', `C${i}`, 'X', 'Cái'])]
    expect(parseCatalogue(wb([], rows), makeContext()).errors).toEqual([{ row: null, message: 'File vượt quá 20 000 dòng' }])
  })
})

describe('diffCatalogue', () => {
  it('splits rows into added, changed (field by field) and unchanged; blank optional cells keep the stored value', () => {
    const r = parseCatalogue(wb(), makeContext())
    const stored = [
      material('003.002.006.002', 'Lít', 'VTTH', { name: 'Dầu Diezel (DO) 0.05%S, TCVN 5689:2005/TCCS 03:2015/PLX, Việt Nam', unitPrice: 620852, warnThreshold: 100, spec: 'giữ' }),
      material('003.009.002.664', 'Lít', 'VTTH_SON', { name: "Hempel's Shopprimer E-15275, Việt Nam", unitPrice: 1, warnThreshold: 100 }),
    ]
    const d = diffCatalogue(r.rows, stored)
    expect(d.unchanged.map((x) => x.code)).toEqual(['003.002.006.002'])
    expect(d.changed).toEqual([
      { row: r.rows[1], material: stored[1], fields: [{ field: 'Đơn giá', from: 1, to: 1203040 }] },
    ])
    expect(d.added).toHaveLength(5)
  })
})
