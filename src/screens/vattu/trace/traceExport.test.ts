import { describe, expect, it } from 'vitest'
import { DA001, DATA, MASTERS, MM01, TODAY, VT001 } from './traceFixtures'
import { buildTraceIndex, materialTrace, projectTrace } from './traceModel'
import { traceLedger } from './traceExport'

const ix = buildTraceIndex(DATA, MASTERS, TODAY)

describe('traceLedger (the Excel export of a trace)', () => {
  it('puts every phiếu line, delivery, issue and return of the trace on one dated list, newest first', () => {
    const rows = traceLedger(materialTrace(ix, VT001.id))
    expect(rows.map((r) => [r.day, r.kind, r.qty, r.ref])).toEqual([
      ['2026-11-25', 'Giao hàng', 50, '0101-2026-YCDX-DA002'],
      ['2026-11-15', 'Cấp phát', 20, 'LOT-A'],
      ['2026-11-10', 'Cấp phát', 30, 'LOT-B'],
      ['2026-11-02', 'Cấp phát', 120, 'LOT-A'],
      ['2026-11-01', 'Đề xuất', 200, '0101-2026-YCDX-DA002'],
      ['2026-10-25', 'Giao hàng', 100, '0100-2026-YCDX-DA001'],
      ['2026-10-18', 'Giao hàng', 200, '0100-2026-YCDX-DA001'],
      ['2026-10-01', 'Đề xuất', 300, '0100-2026-YCDX-DA001'],
    ])
    const issue = rows.find((r) => r.day === '2026-11-02')
    expect(issue).toMatchObject({
      project: 'Dự án Một (DA001)', code: 'VT001', unit: 'Lít', place: 'Kho A / Kệ 1',
      people: 'Đề nghị: Nguyễn Đề Nghị; Cấp: Thủ Kho; Nhận: Phạm Nhận', detail: 'Block B1',
    })
    expect(rows.find((r) => r.day === '2026-11-25')?.detail).toBe('Thiếu 150 · trễ 5 ngày')
  })

  it('names the asset and the condition of a return', () => {
    const rows = traceLedger(projectTrace(ix, DA001.id)).filter((r) => r.kind === 'Hoàn trả')
    expect(rows.map((r) => [r.ref, r.code, r.detail, r.people])).toEqual([
      ['MM-0004', MM01.code, 'Thanh lý – trả lại XTBTH', 'Trả: Phạm Nhận; Nhận: Thủ Kho'],
      ['MM-0003', MM01.code, 'Hư hỏng – cần sửa chữa', 'Trả: Phạm Nhận; Nhận: Thủ Kho'],
      ['MM-0002', MM01.code, 'Tốt', 'Trả: Phạm Nhận; Nhận: Thủ Kho'],
    ])
  })
})
