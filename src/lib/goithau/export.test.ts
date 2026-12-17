import { describe, expect, it } from 'vitest'
import {
  DAILY_RP, RP_DIRECT_HOURS, RP_ISSUES, RP_MANPOWER, RP_MANPOWER_DAYS, RP_MATERIALS, RP_OVERTIME, RP_PAINT_SYSTEMS,
  RP_PLANS, RP_RECEIPTS, RP_ROLES, RP_TODAY, RP_ZONE_EVENTS,
} from '../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData, GtReportExtra } from '../../domain/goithau/types'
import { buildGtWorkbook, gtExportFileName, gtReportFileName } from './export'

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

const EXTRA: GtReportExtra = {
  from: '2026-12-01',
  to: '2026-12-15',
  isAdmin: false,
  plans: RP_PLANS,
  roles: RP_ROLES,
  days: RP_MANPOWER_DAYS,
  manpower: RP_MANPOWER,
  overtime: RP_OVERTIME,
  hours: RP_DIRECT_HOURS,
  materials: RP_MATERIALS,
  systems: RP_PAINT_SYSTEMS,
  receipts: RP_RECEIPTS,
  issues: RP_ISSUES,
}

async function readFull(over: Partial<GtReportExtra> = {}, data: GtPackageData = DAILY_RP): Promise<Workbook> {
  const blob = await buildGtWorkbook(data, RP_TODAY, { ...EXTRA, ...over })
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  return wb
}

const close = (n: number) => expect.closeTo(n, 6)
/** Every row of a table sheet below its header band (row 2), as values. */
const bodyRows = (ws: Worksheet, width: number): unknown[][] =>
  Array.from({ length: ws.rowCount - 2 }, (_v, i) => rowValues(ws, 3 + i, width))
const headers = (ws: Worksheet): unknown[] => {
  const out: unknown[] = []
  ws.getRow(2).eachCell((c) => out.push(c.value))
  return out
}

describe('gtReportFileName', () => {
  it('is GoiThau_<code>_<from>_<to>.xlsx', () => {
    expect(gtReportFileName('BB1_CPPTS', '2026-12-01', '2026-12-15')).toBe('GoiThau_BB1_CPPTS_20261201_20261215.xlsx')
  })
})

describe('buildGtWorkbook with a range (GT-XLS-2, contract-p23 §5.10, CR3-18)', () => {
  it('writes the fourteen sheets in order', async () => {
    const wb = await readFull()
    expect(wb.worksheets.map((ws) => ws.name)).toEqual([
      'Tổng quan', 'Tiến độ lũy kế', 'Kế hoạch', 'KPI', 'KPI theo bước', 'Nhân lực', 'Năng suất',
      'Năng suất theo ngày', 'Vật tư theo ngày', 'Tổng hợp vật tư', 'Kiểm soát sơn', 'Thinner', 'Zone', 'Lịch sử',
    ])
  })

  it('Tổng quan: «Đến ngày», then the package figures as of the range end (P1 figures at the last events)', async () => {
    const ws = (await readFull()).getWorksheet('Tổng quan')!
    expect(ws.getCell('A1').value).toBe('Gói thầu DailyRP (BB1_CPPTS) — ngày 15/12/2026')
    expect(rowValues(ws, 9, 2)).toEqual(['Đến ngày', day('2026-12-15')])
    expect(ws.getCell('B9').numFmt).toBe('dd/mm/yyyy')
    expect(rowValues(ws, 10, 2)).toEqual(['Tiến độ gói', close(0.530375)])
    expect(rowValues(ws, 11, 2)).toEqual(['m² quy đổi', close(2732.5)])
    expect(rowValues(ws, 13, 8)).toEqual([
      'STT', 'Hạng mục', 'Cấp', 'Tỉ trọng (%)', 'Loại', 'Diện tích (m²)', 'Tiến độ (%)', 'm² quy đổi',
    ])
    expect(rowValues(ws, 16, 8)).toEqual(['1.1.1', 'Structure', 3, close(0.9), 'Theo zone', close(500), close(0.55), close(275)])
  })

  it('Tổng quan: replayed to a range end before the last events (to 10/12)', async () => {
    const ws = (await readFull({ to: '2026-12-10' })).getWorksheet('Tổng quan')!
    expect(rowValues(ws, 9, 2)).toEqual(['Đến ngày', day('2026-12-10')])
    expect(rowValues(ws, 10, 2)).toEqual(['Tiến độ gói', close(0.29475)])
    expect(rowValues(ws, 11, 2)).toEqual(['m² quy đổi', close(1390)])
    expect(Array.from({ length: 5 }, (_v, i) => rowValues(ws, 14 + i, 8))).toEqual([
      ['1', 'DailyRP', 1, close(1), null, null, close(0.29475), close(1390)],
      ['1.1', 'Structure & Truss Row', 2, close(0.55), null, null, close(0.315), close(175)],
      ['1.1.1', 'Structure', 3, close(0.9), 'Theo zone', close(500), close(0.35), close(175)],
      ['1.1.2', 'Truss Row', 3, close(0.1), 'Theo zone', close(100), close(0), close(0)],
      ['1.2', 'Floor CD', 2, close(0.45), 'Theo %', close(4500), close(0.27), close(1215)],
    ])
  })

  it('Tiến độ lũy kế: leaf × step % and m² as of the range end', async () => {
    const full = (await readFull()).getWorksheet('Tiến độ lũy kế')!
    expect(headers(full)).toEqual(['STT', 'Hạng mục', 'Bước', 'Tỉ trọng bước (%)', 'Tiến độ (%)', 'Diện tích cộng dồn (m²)'])
    expect(full.rowCount).toBe(17)
    expect(rowValues(full, 3, 6)).toEqual(['1.1.1', 'Structure', 'Lớp 1', close(0.25), close(0.8), close(400)])
    expect(rowValues(full, 13, 6)).toEqual(['1.2', 'Floor CD', 'Lớp 1', close(0.4), close(0.8), close(3600)])
    const early = (await readFull({ to: '2026-12-10' })).getWorksheet('Tiến độ lũy kế')!
    expect(early.getCell('A1').value).toBe('Tiến độ lũy kế đến ngày 10/12/2026')
    expect(rowValues(early, 3, 6)).toEqual(['1.1.1', 'Structure', 'Lớp 1', close(0.25), close(0.8), close(400)])
    expect(rowValues(early, 4, 6)).toEqual(['1.1.1', 'Structure', 'Lớp 2', close(0.15), close(0.2), close(100)])
    expect(rowValues(early, 8, 6)).toEqual(['1.1.2', 'Truss Row', 'Lớp 1', close(0.4), close(0), close(0)])
    expect(rowValues(early, 13, 6)).toEqual(['1.2', 'Floor CD', 'Lớp 1', close(0.4), close(0.5), close(2250)])
    expect(early.getCell('E3').numFmt).toBe('0.00%')
    expect(early.getCell('F3').numFmt).toBe('#,##0.00')
  })

  it('Kế hoạch: each plan by leaf and step, a plan without an area at its computed area marked Tự tính', async () => {
    const ws = (await readFull()).getWorksheet('Kế hoạch')!
    expect(headers(ws)).toEqual([
      'STT', 'Hạng mục', 'Bước', 'Bắt đầu', 'Kết thúc', 'Số ngày', 'Diện tích kế hoạch (m²)', 'Tự tính',
    ])
    expect(bodyRows(ws, 8)).toEqual([
      ['1.1.1', 'Structure', 'Lớp 1', day('2026-12-09'), day('2026-12-13'), 5, 500, null],
      ['1.1.2', 'Truss Row', 'Lớp 1', day('2026-12-11'), day('2026-12-20'), 10, close(100), 'Có'],
      ['1.2', 'Floor CD', 'Lớp 1', day('2026-12-09'), day('2026-12-18'), 10, 4500, null],
    ])
    expect(ws.getCell('D3').numFmt).toBe('dd/mm/yyyy')
    expect(ws.getCell('G3').numFmt).toBe('#,##0.00')
  })

  it('KPI: one row per day of the range, package and level-1 weighted plan and actual %', async () => {
    const ws = (await readFull()).getWorksheet('KPI')!
    expect(headers(ws)).toEqual([
      'Ngày', 'Kế hoạch gói (%)', 'Thực tế gói (%)', '1 DailyRP kế hoạch (%)', '1 DailyRP thực tế (%)',
    ])
    expect(ws.rowCount).toBe(2 + 15)
    expect(rowValues(ws, 3, 5)).toEqual([day('2026-12-01'), close(0), close(0), close(0), close(0)])
    // 10/12: plan 0,0855 (Structure 200 of 500 m² Lớp 1, Floor 900 of 4 500); actual 0,29475.
    expect(rowValues(ws, 12, 5)).toEqual([day('2026-12-10'), close(0.0855), close(0.29475), close(0.0855), close(0.29475)])
    // 15/12: the KPI tab's facts, 26,08 % against 53,04 %.
    expect(rowValues(ws, 17, 5)).toEqual([day('2026-12-15'), close(0.26075), close(0.530375), close(0.26075), close(0.530375)])
    expect(ws.getCell('B12').numFmt).toBe('0.00%')
  })

  it('KPI theo bước: per planned leaf × step and day of the range inside its series, with cumulative m²', async () => {
    const ws = (await readFull()).getWorksheet('KPI theo bước')!
    expect(headers(ws)).toEqual([
      'Ngày', 'Hạng mục', 'Bước', 'Kế hoạch (m²)', 'Thực tế (m²)', 'Kế hoạch lũy kế (m²)', 'Thực tế lũy kế (m²)',
    ])
    const rows = bodyRows(ws, 7)
    expect(rows).toHaveLength(17)
    expect(rows.slice(0, 5)).toEqual([
      [day('2026-12-09'), '1.1.1 Structure', 'Lớp 1', close(100), close(100), close(100), close(100)],
      [day('2026-12-09'), '1.2 Floor CD', 'Lớp 1', close(450), close(2250), close(450), close(2250)],
      [day('2026-12-10'), '1.1.1 Structure', 'Lớp 1', close(100), close(300), close(200), close(400)],
      [day('2026-12-10'), '1.2 Floor CD', 'Lớp 1', close(450), close(0), close(900), close(2250)],
      [day('2026-12-11'), '1.1.1 Structure', 'Lớp 1', close(100), close(0), close(300), close(400)],
    ])
    expect(rows[5]).toEqual([day('2026-12-11'), '1.1.2 Truss Row', 'Lớp 1', close(10), close(50), close(10), close(50)])
    expect(rows[16]).toEqual([day('2026-12-15'), '1.2 Floor CD', 'Lớp 1', close(450), close(0), close(3150), close(3600)])
    expect(ws.getCell('D3').numFmt).toBe('#,##0.00')
  })

  it('KPI theo bước: cumulative from the package start, work before the plan start included (CR3-18)', async () => {
    // S4 (100 m²) reached Lớp 1 on 05/12, before the Structure Lớp 1 plan (09/12–13/12, 500 m²).
    const s4 = { ...RP_ZONE_EVENTS[0], id: 8, zoneId: 'z-s4', zoneCode: 'S4', fromStepId: null, fromStepName: null,
      fromSeq: 0, toStepId: 'st-s1', toStepName: 'Lớp 1', toSeq: 1, workDate: '2026-12-05', note: '',
      createdAt: '2026-12-05T03:00:00Z', batchId: 'b-z8' }
    const data: GtPackageData = { ...DAILY_RP, zoneEvents: [...DAILY_RP.zoneEvents, s4] }
    const wb = await readFull({ to: '2026-12-12' }, data)
    const progress = wb.getWorksheet('Tiến độ lũy kế')!
    expect(rowValues(progress, 3, 6)).toEqual(['1.1.1', 'Structure', 'Lớp 1', close(0.25), close(1), close(500)])
    const rows = bodyRows(wb.getWorksheet('KPI theo bước')!, 7)
    const structure = (d: string) => rows.find((r) => (r[0] as Date).getTime() === day(d).getTime() && r[1] === '1.1.1 Structure')
    // Plan: Aᵢ(08/12) = 100 m², then 100 m² a day, as the «KPI» sheet's curve.
    expect(structure('2026-12-09')).toEqual([day('2026-12-09'), '1.1.1 Structure', 'Lớp 1', close(100), close(100), close(200), close(200)])
    expect(structure('2026-12-12')![6]).toBeCloseTo(progress.getCell('F3').value as number, 6)
    expect(structure('2026-12-12')).toEqual([day('2026-12-12'), '1.1.1 Structure', 'Lớp 1', close(100), close(0), close(500), close(500)])
  })

  it('Nhân lực: per day and shift, indirect, each leaf, OT, totals and cumulative hours from the package start', async () => {
    const ws = (await readFull()).getWorksheet('Nhân lực')!
    expect(headers(ws)).toEqual([
      'Ngày', 'Ca', 'Gián tiếp (người)', 'Giờ gián tiếp',
      '1.1.1 Structure (người)', '1.1.1 Structure (giờ, gồm tăng ca)',
      '1.1.2 Truss Row (người)', '1.1.2 Truss Row (giờ, gồm tăng ca)',
      '1.2 Floor CD (người)', '1.2 Floor CD (giờ, gồm tăng ca)',
      'Tăng ca (giờ)', 'Tổng giờ', 'Giờ trực tiếp lũy kế', 'Tổng giờ lũy kế', 'Ghi chú',
    ])
    const rows = bodyRows(ws, 15)
    expect(rows.map((r) => [r[0], r[1]])).toEqual([
      [day('2026-12-08'), 'Ca ngày'], [day('2026-12-09'), 'Ca ngày'], [day('2026-12-09'), 'Ca đêm'],
      [day('2026-12-10'), 'Ca ngày'], [day('2026-12-11'), 'Ca ngày'], [day('2026-12-11'), 'Ca đêm'],
    ])
    expect(rows[3]).toEqual([
      day('2026-12-10'), 'Ca ngày', 3, 24, 15, 150, 0, 0, 0, 0, 30, 174, 390, 462, 'Tăng ca phun lớp 1',
    ])
    expect(rows[4]).toEqual([day('2026-12-11'), 'Ca ngày', 3, 24, 15, 120, 2, 20, 0, 0, 4, 164, 530, 626, null])
    expect(ws.getCell('D3').numFmt).toBe('#,##0.00')
  })

  it('Nhân lực: a range after the first days keeps counting from the package start', async () => {
    const ws = (await readFull({
      from: '2026-12-11',
      manpower: RP_MANPOWER.filter((m) => m.workDate >= '2026-12-11'),
      overtime: RP_OVERTIME.filter((o) => o.workDate >= '2026-12-11'),
    })).getWorksheet('Nhân lực')!
    expect(ws.rowCount).toBe(2 + 2)
    expect(rowValues(ws, 3, 15).slice(11, 14)).toEqual([164, 530, 626])
    expect(rowValues(ws, 4, 15).slice(11, 14)).toEqual([40, 570, 666])
  })

  it('Năng suất: hours, m² quy đổi over all leaves and giờ/m² over leaves with hours (AM3-1, AM3-16), Cả gói last', async () => {
    const ws = (await readFull()).getWorksheet('Năng suất')!
    expect(headers(ws)).toEqual(['STT', 'Hạng mục', 'Giờ công trực tiếp', 'm² quy đổi', 'Giờ/m²'])
    expect(bodyRows(ws, 5)).toEqual([
      ['1', 'DailyRP', 570, close(2732.5), close(570 / 302.5)],
      ['1.1', 'Structure & Truss Row', 570, close(302.5), close(570 / 302.5)],
      ['1.1.1', 'Structure', 550, close(275), close(2)],
      ['1.1.2', 'Truss Row', 20, close(27.5), close(20 / 27.5)],
      ['1.2', 'Floor CD', 0, close(2430), null],
      [null, 'Cả gói', 570, close(2732.5), close(570 / 302.5)],
    ])
    expect(ws.getCell('C3').numFmt).toBe('#,##0.00')
    expect(ws.getCell('E3').numFmt).toBe('0.000')
    const early = (await readFull({ to: '2026-12-10' })).getWorksheet('Năng suất')!
    expect(rowValues(early, 8, 5)).toEqual([null, 'Cả gói', 390, close(1390), close(390 / 175)])
  })

  it('Năng suất theo ngày: leaf rows of days with hours or m², cumulative hours, m² and giờ/m²', async () => {
    const ws = (await readFull()).getWorksheet('Năng suất theo ngày')!
    expect(headers(ws)).toEqual([
      'Ngày', 'Hạng mục', 'Giờ công', 'm² quy đổi trong ngày', 'Giờ lũy kế', 'm² quy đổi lũy kế', 'Giờ/m² lũy kế',
    ])
    expect(bodyRows(ws, 7)).toEqual([
      [day('2026-12-08'), '1.1.1 Structure', 80, 0, 80, 0, null],
      [day('2026-12-09'), '1.1.1 Structure', 160, close(100), 240, close(100), close(2.4)],
      [day('2026-12-09'), '1.2 Floor CD', 0, close(1215), 0, close(1215), null],
      [day('2026-12-10'), '1.1.1 Structure', 150, close(75), 390, close(175), close(390 / 175)],
      [day('2026-12-11'), '1.1.1 Structure', 160, close(100), 550, close(275), close(2)],
      [day('2026-12-11'), '1.1.2 Truss Row', 20, close(27.5), 20, close(27.5), close(20 / 27.5)],
      [day('2026-12-11'), '1.2 Floor CD', 0, close(1215), 0, close(2430), null],
    ])
  })

  it('Vật tư theo ngày: per day and material with a movement, received and issued with cumulative figures', async () => {
    const ws = (await readFull()).getWorksheet('Vật tư theo ngày')!
    expect(headers(ws)).toEqual(['Ngày', 'Vật tư', 'ĐVT', 'Nhận', 'Xuất', 'Nhận lũy kế', 'Xuất lũy kế'])
    expect(bodyRows(ws, 7)).toEqual([
      [day('2026-12-08'), 'Interzinc 52E, Grey', 'Lít', 60, 0, 60, 0],
      [day('2026-12-08'), 'Intergard 251, Grey', 'Lít', 120, 0, 120, 0],
      [day('2026-12-08'), 'Acetone', 'Lít', 200, 0, 200, 0],
      [day('2026-12-08'), 'GTA220', 'Lít', 20, 0, 20, 0],
      [day('2026-12-09'), 'Interzinc 52E, Grey', 'Lít', 0, 28, 60, 28],
      [day('2026-12-09'), 'Intergard 251, Grey', 'Lít', 0, 100, 120, 100],
      [day('2026-12-09'), 'GTA220', 'Lít', 0, 13, 20, 13],
      [day('2026-12-10'), 'Acetone', 'Lít', 0, 50, 200, 50],
    ])
    expect(ws.getCell('D3').numFmt).toBe('#,##0.0##')
    const late = (await readFull({ from: '2026-12-10' })).getWorksheet('Vật tư theo ngày')!
    expect(bodyRows(late, 7)).toEqual([[day('2026-12-10'), 'Acetone', 'Lít', 0, 50, 200, 50]])
  })

  it('Tổng hợp vật tư: the effective plan only for a non-admin (AC-9)', async () => {
    const ws = (await readFull()).getWorksheet('Tổng hợp vật tư')!
    expect(headers(ws)).toEqual([
      'Vật tư', 'ĐVT', 'Nhóm', 'PMC dự kiến cấp', 'Đã nhận', '% nhận', 'Đã xuất', 'Tồn kho', 'Còn phải cấp', 'Trạng thái',
    ])
    expect(ws.rowCount).toBe(2 + 18)
    // Interzinc 52E: ⌈32,69 + 26,15⌉ = 59 L computed from the current areas.
    expect(rowValues(ws, 3, 10)).toEqual([
      'Interzinc 52E, Grey', 'Lít', 'Sơn', 59, 60, close(60 / 59), 28, 32, 0, 'Nhận vượt dự kiến',
    ])
    expect(rowValues(ws, 15, 10)).toEqual(['Acetone', 'Lít', 'Dung môi', 3000, 200, close(200 / 3000), 50, 150, 2800, 'Đang nhận'])
    // GTA220: ⌈10 % × (32,69 + 26,15 + 1 071,43) + 10 % × (60 + 60)⌉ = 126 L; GTA007 ⌈503,78⌉ = 504 L.
    expect(rowValues(ws, 16, 10)).toEqual(['GTA220', 'Lít', 'Thinner', 126, 20, close(20 / 126), 13, 7, 106, 'Đang nhận'])
    expect(rowValues(ws, 17, 10)).toEqual(['GTA007', 'Lít', 'Thinner', 504, 0, 0, 0, 0, 504, 'Chưa nhận'])
    expect(ws.getCell('F3').numFmt).toBe('0.00%')
    expect(ws.getCell('D3').numFmt).toBe('#,##0.0##')
  })

  it('Tổng hợp vật tư: the admin also gets Tính theo định mức and PMC chốt', async () => {
    const materials = RP_MATERIALS.map((m) => (m.id === 'm-01' ? { ...m, planQty: 70 } : m))
    const ws = (await readFull({ isAdmin: true, materials })).getWorksheet('Tổng hợp vật tư')!
    expect(headers(ws)).toEqual([
      'Vật tư', 'ĐVT', 'Nhóm', 'Tính theo định mức', 'PMC chốt', 'PMC dự kiến cấp', 'Đã nhận', '% nhận', 'Đã xuất',
      'Tồn kho', 'Còn phải cấp', 'Trạng thái',
    ])
    expect(rowValues(ws, 3, 12)).toEqual([
      'Interzinc 52E, Grey', 'Lít', 'Sơn', 59, 70, 70, 60, close(60 / 70), 28, 32, 10, 'Đang nhận',
    ])
    expect(rowValues(ws, 15, 12).slice(0, 6)).toEqual(['Acetone', 'Lít', 'Dung môi', null, null, 3000])
  })

  it('Tổng hợp vật tư: movements after the range end are left out', async () => {
    const ws = (await readFull({ to: '2026-12-08' })).getWorksheet('Tổng hợp vật tư')!
    expect(rowValues(ws, 3, 10).slice(4, 9)).toEqual([60, close(60 / 59), 0, 60, 0])
  })

  it('Kiểm soát sơn: per leaf step with a system at the range end, a total row per leaf', async () => {
    const ws = (await readFull()).getWorksheet('Kiểm soát sơn')!
    expect(headers(ws)).toEqual([
      'Hạng mục', 'Bước', 'Sơn', 'KL hoàn thành (m²)', 'Lượng cần (L)', 'Lý thuyết theo KL (L)', 'Đã xuất (L)',
      'LF lý thuyết', 'LF thực tế', 'Chênh lượng (L)', 'Đánh giá',
    ])
    expect(ws.rowCount).toBe(2 + 15)
    expect(rowValues(ws, 3, 11)).toEqual([
      '1.1.1 Structure', 'Lớp 1', 'Interzinc 52E, Grey', close(400), close(10625 / 325), close(8500 / 325), 28,
      close(0.5), close(1 - 8500 / 650 / 28), close(28 - 8500 / 325), 'Vượt định mức',
    ])
    expect(ws.getCell('A7').value).toBe('Cộng 1.1.1 Structure')
    expect(ws.getCell('A7').font?.bold).toBe(true)
    expect([ws.getCell('B7').value, ws.getCell('D7').value, ws.getCell('G7').value]).toEqual([null, null, 28])
    expect(ws.getCell('D3').numFmt).toBe('#,##0.00')
    expect(ws.getCell('E3').numFmt).toBe('#,##0.0##')
    expect(ws.getCell('H3').numFmt).toBe('0.00%')
    const early = (await readFull({ to: '2026-12-08' })).getWorksheet('Kiểm soát sơn')!
    expect(rowValues(early, 3, 11).slice(3, 7)).toEqual([0, close(10625 / 325), 0, 0])
    expect(early.getCell('K3').value).toBe('Chưa có phiếu xuất')
  })

  it('Kiểm soát sơn: a negative actual LF when less was issued than the area needs (R8-VT-3)', async () => {
    // Net 400 × 0,25 × 85 / 650 = 13,0769 L against 10 L issued: 1 − 1,30769 = −30,77 %.
    const issues = RP_ISSUES.map((i) => (i.id === 'i-1' ? { ...i, qty: 10 } : i))
    const ws = (await readFull({ issues })).getWorksheet('Kiểm soát sơn')!
    expect(rowValues(ws, 3, 11).slice(6, 11)).toEqual([10, close(0.5), close(1 - 850 / 650), close(10 - 8500 / 325), 'Dưới định mức'])
    expect(ws.getCell('A7').value).toBe('Cộng 1.1.1 Structure')
    expect(ws.getCell('I7').value).toBeCloseTo(1 - 850 / 650, 9)
  })

  it('Thinner: per leaf and thinner, then Cả gói, ratio against the norm in points', async () => {
    const ws = (await readFull()).getWorksheet('Thinner')!
    expect(headers(ws)).toEqual([
      'Hạng mục', 'Thinner', 'Sơn đã xuất (L)', 'Thinner đã xuất (L)', 'Thinner / sơn thực tế (%)', 'Định mức (%)',
      'Chênh (điểm %)', 'Đánh giá',
    ])
    expect(bodyRows(ws, 8)).toEqual([
      ['1.1.1 Structure', 'GTA220', 28, 0, 0, close(0.1), close(-10), 'Dưới định mức thinner'],
      ['1.2 Floor CD', 'GTA220', 100, 13, close(0.13), close(0.1), close(3), 'Trong định mức'],
      ['Cả gói', 'GTA220', 128, 13, close(13 / 128), close(0.1), close(1300 / 128 - 10), 'Trong định mức'],
    ])
    expect(ws.getCell('E3').numFmt).toBe('0.00%')
  })

  it('Zone: step and work date as of the range end', async () => {
    const ws = (await readFull({ to: '2026-12-10' })).getWorksheet('Zone')!
    expect(headers(ws)).toEqual(['Bản vẽ', 'Zone', 'Hạng mục', 'Diện tích (m²)', 'Bước hiện tại', 'Ngày thi công'])
    const D = 'Mặt bằng tầng 1'
    expect(bodyRows(ws, 6)).toEqual([
      [D, 'F1', '1.2 Floor CD', 4500, null, null],
      [D, 'S1', '1.1.1 Structure', 100, 'Final', day('2026-12-09')],
      [D, 'S2', '1.1.1 Structure', 200, 'Lớp 1', day('2026-12-10')],
      [D, 'S3', '1.1.1 Structure', 100, 'Lớp 1', day('2026-12-10')],
      [D, 'S4', '1.1.1 Structure', 100, 'Chưa bắt đầu', null],
      [D, 'T1', '1.1.2 Truss Row', 50, 'Chưa bắt đầu', null],
      [D, 'T2', '1.1.2 Truss Row', 50, 'Chưa bắt đầu', null],
      [D, 'U1', null, 30, null, null],
    ])
    const full = (await readFull()).getWorksheet('Zone')!
    expect(rowValues(full, 5, 6)).toEqual([D, 'S2', '1.1.1 Structure', 200, 'Lớp 3', day('2026-12-11')])
  })

  it('Lịch sử: only the events whose work date is in the range', async () => {
    const ws = (await readFull({ to: '2026-12-10' })).getWorksheet('Lịch sử')!
    expect(headers(ws)).toEqual([
      'Ngày thi công', 'Zone / Hạng mục', 'Thay đổi', 'Diện tích (m²)', 'Người cập nhật', 'Thời điểm', 'Ghi chú',
      'Đã hoàn tác',
    ])
    expect(ws.rowCount).toBe(2 + 7)
    expect(ws.getCell('A3').value).toEqual(day('2026-12-10'))
    expect(ws.getCell(`A${ws.rowCount}`).value).toEqual(day('2026-12-09'))
    expect((await readFull({ from: '2026-12-11' })).getWorksheet('Lịch sử')!.rowCount).toBe(2 + 7)
  })

  it('writes the header rows of an empty package', async () => {
    const empty: GtPackageData = {
      ...DAILY_RP, items: [], steps: [], drawings: [], zones: [], states: [], pcts: [], zoneEvents: [], pctEvents: [],
    }
    const wb = await readFull({
      plans: [], roles: [], days: [], manpower: [], overtime: [], hours: [], materials: [], systems: [], receipts: [],
      issues: [],
    }, empty)
    expect(wb.worksheets).toHaveLength(14)
    for (const name of ['Tiến độ lũy kế', 'Kế hoạch', 'KPI theo bước', 'Nhân lực', 'Năng suất theo ngày',
      'Vật tư theo ngày', 'Tổng hợp vật tư', 'Kiểm soát sơn', 'Thinner', 'Zone', 'Lịch sử']) {
      expect(wb.getWorksheet(name)!.rowCount, name).toBe(2)
    }
    expect(wb.getWorksheet('Năng suất')!.rowCount).toBe(3)
    expect(wb.getWorksheet('KPI')!.rowCount).toBe(2 + 15)
  })
})
