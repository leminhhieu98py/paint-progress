import { describe, expect, it } from 'vitest'
import { DAILY_RP } from '../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData } from '../../domain/goithau/types'
import { buildGtWorkbook, gtExportFileName } from './export'

type Workbook = InstanceType<typeof import('exceljs').Workbook>
type Worksheet = Workbook['worksheets'][number]

async function readBack(data: GtPackageData = DAILY_RP): Promise<Workbook> {
  const blob = await buildGtWorkbook(data, '2026-12-14')
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  return wb
}

/** The values of one row from column A, blanks as null (ExcelJS leaves a hole at index 0). */
const rowValues = (ws: Worksheet, n: number, width: number): unknown[] =>
  Array.from({ length: width }, (_v, i) => ws.getRow(n).getCell(i + 1).value ?? null)

const day = (d: string) => new Date(`${d}T00:00:00Z`)

describe('gtExportFileName', () => {
  it('is GoiThau_<code>_<yyyymmdd>.xlsx', () => {
    expect(gtExportFileName('BB1_CPPTS', '2026-12-14')).toBe('GoiThau_BB1_CPPTS_20261214.xlsx')
  })
})

describe('buildGtWorkbook (GT-XLS-1, contract §6.9)', () => {
  it('writes the four sheets in order', async () => {
    const wb = await readBack()
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(['Tổng quan', 'Theo bước', 'Zone', 'Lịch sử'])
  })

  it('Tổng quan: the package info rows, then the item tree with weight, progress and m² quy đổi', async () => {
    const ws = (await readBack()).getWorksheet('Tổng quan')!
    expect(ws.getCell('A1').value).toBe('Gói thầu DailyRP (BB1_CPPTS) — ngày 14/12/2026')
    expect(ws.getCell('A1').font?.bold).toBe(true)
    const info = Array.from({ length: 9 }, (_v, i) => rowValues(ws, i + 2, 2))
    expect(info).toEqual([
      ['Mã gói', 'BB1_CPPTS'],
      ['Tên gói', 'DailyRP'],
      ['Dự án', 'Dự án BB1 (BB1)'],
      ['Nhà thầu', 'TPP'],
      ['Bắt đầu', day('2026-12-01')],
      ['Kết thúc', day('2027-01-31')],
      ['Trạng thái', 'Đang thi công'],
      ['Tiến độ gói', expect.closeTo(0.530375, 9)],
      ['m² quy đổi', expect.closeTo(2732.5, 9)],
    ])
    expect(ws.getCell('B6').numFmt).toBe('dd/mm/yyyy')
    expect(ws.getCell('B9').numFmt).toBe('0.00%')
    expect(ws.getCell('B10').numFmt).toBe('#,##0.00')

    expect(rowValues(ws, 12, 8)).toEqual([
      'STT', 'Hạng mục', 'Cấp', 'Tỉ trọng (%)', 'Loại', 'Diện tích (m²)', 'Tiến độ (%)', 'm² quy đổi',
    ])
    expect(ws.getCell('A12').fill).toMatchObject({ type: 'pattern', fgColor: { argb: 'FFFAE2D5' } })
    const close = (n: number) => expect.closeTo(n, 9)
    expect(Array.from({ length: 5 }, (_v, i) => rowValues(ws, 13 + i, 8))).toEqual([
      ['1', 'DailyRP', 1, close(1), null, null, close(0.530375), close(2732.5)],
      ['1.1', 'Structure & Truss Row', 2, close(0.55), null, null, close(0.5225), close(302.5)],
      ['1.1.1', 'Structure', 3, close(0.9), 'Theo zone', close(500), close(0.55), close(275)],
      ['1.1.2', 'Truss Row', 3, close(0.1), 'Theo zone', close(100), close(0.275), close(27.5)],
      ['1.2', 'Floor CD', 2, close(0.45), 'Theo %', close(4500), close(0.54), close(2430)],
    ])
    expect(ws.getCell('D13').numFmt).toBe('0.00%')
    expect(ws.getCell('F15').numFmt).toBe('#,##0.00')
    expect(ws.getCell('G13').numFmt).toBe('0.00%')
    expect(ws.getCell('H13').numFmt).toBe('#,##0.00')
    expect(ws.getCell('B15').alignment?.indent).toBe(2)
    expect(ws.rowCount).toBe(17)
  })

  it('Tổng quan: a percent item without an area leaves Diện tích blank, its progress still counted', async () => {
    const items = DAILY_RP.items.map((i) => (i.id === 'it-floor' ? { ...i, areaM2: null } : i))
    const ws = (await readBack({ ...DAILY_RP, items })).getWorksheet('Tổng quan')!
    expect(ws.getCell('F17').value).toBeNull()
    expect(ws.getCell('G17').value).toBeCloseTo(0.54, 9)
  })

  it('Theo bước: one row per leaf and step, cumulative % and m²', async () => {
    const ws = (await readBack()).getWorksheet('Theo bước')!
    expect(ws.getCell('A1').value).toBe('Tiến độ theo bước · cộng dồn')
    expect(rowValues(ws, 2, 6)).toEqual([
      'STT', 'Hạng mục', 'Bước', 'Tỉ trọng bước (%)', 'Tiến độ (%)', 'Diện tích cộng dồn (m²)',
    ])
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 2 })
    const close = (n: number) => expect.closeTo(n, 9)
    expect(rowValues(ws, 3, 6)).toEqual(['1.1.1', 'Structure', 'Lớp 1', close(0.25), close(0.8), close(400)])
    expect(rowValues(ws, 7, 6)).toEqual(['1.1.1', 'Structure', 'Final', close(0.1), close(0.2), close(100)])
    expect(rowValues(ws, 9, 6)).toEqual(['1.1.2', 'Truss Row', 'Lớp 2', close(0.15), close(0.5), close(50)])
    expect(rowValues(ws, 13, 6)).toEqual(['1.2', 'Floor CD', 'Lớp 1', close(0.4), close(0.8), close(3600)])
    expect(rowValues(ws, 17, 6)).toEqual(['1.2', 'Floor CD', 'Final', close(0.05), close(0), close(0)])
    expect(ws.rowCount).toBe(17)
    expect(ws.getCell('D3').numFmt).toBe('0.00%')
    expect(ws.getCell('E3').numFmt).toBe('0.00%')
    expect(ws.getCell('F3').numFmt).toBe('#,##0.00')
  })

  it('Zone: every zone by drawing and code, its item, area, current step and work date', async () => {
    const ws = (await readBack()).getWorksheet('Zone')!
    expect(ws.getCell('A1').value).toBe('Zone')
    expect(rowValues(ws, 2, 6)).toEqual(['Bản vẽ', 'Zone', 'Hạng mục', 'Diện tích (m²)', 'Bước hiện tại', 'Ngày thi công'])
    const rows = Array.from({ length: 8 }, (_v, i) => rowValues(ws, 3 + i, 6))
    const D = 'Mặt bằng tầng 1'
    expect(rows).toEqual([
      [D, 'F1', '1.2 Floor CD', 4500, null, null],
      [D, 'S1', '1.1.1 Structure', 100, 'Final', day('2026-12-09')],
      [D, 'S2', '1.1.1 Structure', 200, 'Lớp 3', day('2026-12-11')],
      [D, 'S3', '1.1.1 Structure', 100, 'Lớp 1', day('2026-12-10')],
      [D, 'S4', '1.1.1 Structure', 100, 'Chưa bắt đầu', null],
      [D, 'T1', '1.1.2 Truss Row', 50, 'Lớp 2', day('2026-12-11')],
      [D, 'T2', '1.1.2 Truss Row', 50, 'Chưa bắt đầu', null],
      [D, 'U1', null, 30, null, null],
    ])
    expect(ws.getCell('D3').numFmt).toBe('#,##0.00')
    expect(ws.getCell('F4').numFmt).toBe('dd/mm/yyyy')
    expect(ws.rowCount).toBe(10)
  })

  it('Zone: codes sort as numbers within a drawing, drawings in their order', async () => {
    const second = { ...DAILY_RP.drawings[0], id: 'dr-0', seq: 0, name: 'Mặt bằng tầng 0' }
    const extra = [
      { ...DAILY_RP.zones[7], id: 'z-a10', drawingId: 'dr-0', code: 'A10' },
      { ...DAILY_RP.zones[7], id: 'z-a2', drawingId: 'dr-0', code: 'A2' },
    ]
    const ws = (await readBack({
      ...DAILY_RP, drawings: [...DAILY_RP.drawings, second], zones: [...DAILY_RP.zones, ...extra],
    })).getWorksheet('Zone')!
    expect([3, 4, 5].map((r) => [ws.getCell(r, 1).value, ws.getCell(r, 2).value])).toEqual([
      ['Mặt bằng tầng 0', 'A2'], ['Mặt bằng tầng 0', 'A10'], ['Mặt bằng tầng 1', 'F1'],
    ])
  })

  it('Lịch sử: the history columns, newest first, current areas, undone marked Có', async () => {
    const ws = (await readBack()).getWorksheet('Lịch sử')!
    expect(ws.getCell('A1').value).toBe('Lịch sử cập nhật')
    expect(rowValues(ws, 2, 8)).toEqual([
      'Ngày thi công', 'Zone / Hạng mục', 'Thay đổi', 'Diện tích (m²)', 'Người cập nhật', 'Thời điểm', 'Ghi chú',
      'Đã hoàn tác',
    ])
    expect(ws.rowCount).toBe(2 + 14)
    // The 11/12 percent batch (created 05:00Z, ids 7..4), then that day's zone updates (03:00Z, ids 7..5).
    expect(rowValues(ws, 3, 8)).toEqual([
      day('2026-12-11'), '1.2 Floor CD', 'Lớp 4: 0,00% → 20,00%', expect.closeTo(900, 9), 'Thợ TPP',
      new Date('2026-12-11T12:00:00Z'), null, null,
    ])
    expect(ws.getCell('C6').value).toBe('Lớp 1: 50,00% → 80,00%')
    expect(rowValues(ws, 7, 8)).toEqual([
      day('2026-12-11'), 'T2 · 1.1.2 Truss Row', 'Chưa bắt đầu → Lớp 1', 50, 'Thợ TPP',
      new Date('2026-12-11T10:00:00Z'), null, 'Có',
    ])
    expect(ws.getCell('B9').value).toBe('S2 · 1.1.1 Structure')
    expect(ws.getCell('C9').value).toBe('Lớp 1 → Lớp 3')
    expect(ws.getCell('G9').value).toBe('Xong lớp 3')
    expect(ws.getCell('A3').numFmt).toBe('dd/mm/yyyy')
    expect(ws.getCell('D3').numFmt).toBe('#,##0.00')
    expect(ws.getCell('F3').numFmt).toBe('dd/mm/yyyy hh:mm')
  })

  it('writes the header rows of an empty package', async () => {
    const empty: GtPackageData = {
      ...DAILY_RP, items: [], steps: [], drawings: [], zones: [], states: [], pcts: [], zoneEvents: [], pctEvents: [],
    }
    const wb = await readBack(empty)
    expect(wb.getWorksheet('Tổng quan')!.getCell('B9').value).toBe(0)
    expect(wb.getWorksheet('Tổng quan')!.rowCount).toBe(12)
    for (const name of ['Theo bước', 'Zone', 'Lịch sử']) expect(wb.getWorksheet(name)!.rowCount).toBe(2)
  })
})
