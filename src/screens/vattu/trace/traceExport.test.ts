import { describe, expect, it } from 'vitest'
import type { VtSheet } from '../../../lib/vattu/export'
import { DA001, DATA, MASTERS, MM01, TODAY, VT001 } from './traceFixtures'
import { assetTrace, batchTrace, buildTraceIndex, materialTrace, projectTrace } from './traceModel'
import { traceSheets } from './traceExport'

const ix = buildTraceIndex(DATA, MASTERS, TODAY)
const day = (d: string | null) => d
const names = (sheets: VtSheet<unknown>[]) => sheets.map((s) => s.sheetName)
const headers = (s: VtSheet<unknown> | undefined) => s?.columns.map((c) => c.header)
const cells = (s: VtSheet<unknown> | undefined) => s?.rows.map((r) => s.columns.map((c) => c.value(r)))
const find = (sheets: VtSheet<unknown>[], name: string) => sheets.find((s) => s.sheetName === name)

describe('traceSheets (the Excel export of every trace, one sheet per block)', () => {
  it('code trace: Danh mục, Dự trù, Đề xuất, Giao hàng, Cấp phát, Hoàn trả, Tồn kho, Cảnh báo', () => {
    const sheets = traceSheets({ kind: 'material', t: materialTrace(ix, VT001.id) }, day)
    expect(names(sheets)).toEqual(['Danh mục', 'Dự trù', 'Đề xuất', 'Giao hàng', 'Cấp phát', 'Hoàn trả', 'Tồn kho', 'Cảnh báo'])
    expect(sheets[0].title).toBe('Truy xuất VT001 · Sơn lót epoxy')
    expect(cells(find(sheets, 'Danh mục'))?.[0]).toEqual(['VT001', 'Sơn lót epoxy', 'Thùng 20 L', 'Lít', 'VTTH Sơn', 'Có', 250, 125000, 'Đang sử dụng'])
    expect(cells(find(sheets, 'Dự trù'))).toEqual([['Dự án Một (DA001)', 500], ['Dự án Hai (DA002)', 300], ['Dự án Ba (DA003)', 200], ['Tổng', 1000]])
    const requests = find(sheets, 'Đề xuất')
    expect(headers(requests)).toEqual([
      'Số phiếu', 'Dự án', 'Ngày đề xuất', 'Ngày cần hàng', 'Số lượng', 'Đã giao', 'Trạng thái', 'Trễ (ngày)', 'Người duyệt', 'YCXK',
    ])
    expect(cells(requests)?.[1]).toEqual([
      '0100-2026-YCDX-DA001', 'Dự án Một (DA001)', '2026-10-01', '2026-10-20', 300, 300, 'Đã nhập kho', null, 'Trần Duyệt', 'YCXK-01',
    ])
    expect(cells(find(sheets, 'Giao hàng'))?.[0]).toEqual([
      '2026-11-25', '0101-2026-YCDX-DA002', 'Dự án Hai (DA002)', 50, 150, 5, 'Kho B', 'Kho B · LOT-A: 50',
    ])
    expect(cells(find(sheets, 'Cấp phát'))?.at(-1)).toEqual([
      '2026-11-02', 'Dự án Một (DA001)', 120, 'Nguyễn Đề Nghị', 'Thủ Kho', 'Phạm Nhận', 'Block B1', 'LOT-A', null, 'Kho A / Kệ 1',
      'Linh', '09:00 01/10/2026',
    ])
    expect(cells(find(sheets, 'Tồn kho'))).toEqual([
      ['Kho A / Kệ 1', 'LOT-A', '2027-09-01', 80], ['Kho A / Kệ 2', 'LOT-B', '2026-12-20', 70], ['Kho B', 'LOT-A', '2027-09-01', 30],
    ])
    expect(cells(find(sheets, 'Cảnh báo'))?.[0]).toEqual(['Quá hạn giao hàng', 'Đỏ', 'Dự án Hai (DA002)', 'VT001', null, null, 'trễ 15 ngày'])
  })

  it('code trace of an asset code adds its returns split and its assets', () => {
    const sheets = traceSheets({ kind: 'material', t: materialTrace(ix, MM01.id) }, day)
    expect(names(sheets)).toContain('Tài sản')
    expect(cells(find(sheets, 'Hoàn trả'))?.map((r) => [r[1], r[6], r[7]])).toEqual([
      ['MM-0004', 'Thanh lý – trả lại XTBTH', 'Thanh lý'], ['MM-0003', 'Hư hỏng – cần sửa chữa', 'Chờ sửa'], ['MM-0002', 'Tốt', 'Tốt'],
    ])
  })

  it('project trace: the VT-CALC table and the lists with their material', () => {
    const sheets = traceSheets({ kind: 'project', t: projectTrace(ix, DA001.id) }, day)
    expect(names(sheets)).toEqual(['Vật tư', 'Đề xuất', 'Giao hàng', 'Cấp phát', 'Hoàn trả', 'Cảnh báo'])
    expect(headers(sheets[0])).toEqual([
      'Mã', 'Tên', 'ĐVT', 'Dự trù', 'Đã đề xuất', '% đã đề xuất', 'Đã giao', 'Chưa giao', 'Đã cấp phát', 'Hoàn trả',
      '% đã sử dụng', 'Budget còn lại', 'Tồn kho (dự án)', 'Nhu cầu mua thêm',
    ])
    expect(cells(sheets[0])?.find((r) => r[0] === 'VT001')).toEqual(['VT001', 'Sơn lót epoxy', 'Lít', 500, 300, 0.6, 300, 0, 120, 0, 0.24, 200, 180, 200])
    expect(headers(find(sheets, 'Cấp phát'))?.slice(0, 4)).toEqual(['Ngày cấp', 'Mã', 'Tên', 'ĐVT'])
    expect(headers(find(sheets, 'Cấp phát'))?.slice(-2)).toEqual(['Người ghi', 'Ghi lúc'])
    expect(cells(find(sheets, 'Cấp phát'))?.[0].slice(-2)).toEqual(['Linh', '09:00 01/10/2026'])
  })

  it('batch trace: Nhật ký lô, its stock and issues; asset trace: Lịch sử', () => {
    const batch = traceSheets({ kind: 'batch', t: batchTrace(ix, 'b:A') }, day)
    expect(names(batch)).toEqual(['Nhật ký lô', 'Tồn kho', 'Cấp phát'])
    expect(cells(batch[0])?.at(-1)).toEqual(['2026-10-18', 'Nhập kho', 'Kho A / Kệ 1', 200, 'Dự án Một (DA001)', '0100-2026-YCDX-DA001', null])
    const asset = traceSheets({ kind: 'asset', t: assetTrace(ix, 'a:2') }, day)
    expect(names(asset)).toEqual(['Lịch sử'])
    expect(asset[0].title).toBe('Truy xuất tài sản MM-0002')
    expect(cells(asset[0])?.map((r) => r[1])).toEqual(['Hoàn trả', 'Cấp phát', 'Huỷ cấp phát', 'Cấp phát', 'Đăng ký'])
  })
})
