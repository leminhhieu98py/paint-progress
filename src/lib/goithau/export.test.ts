import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DAILY_RP, RP_DIRECT_HOURS, RP_ISSUES, RP_MANPOWER, RP_MANPOWER_DAYS, RP_MATERIALS, RP_OVERTIME, RP_PAINT_SYSTEMS,
  RP_PCT_EVENTS, RP_PLANS, RP_RECEIPTS, RP_ROLES, RP_TODAY, RP_ZONE_EVENTS,
} from '../../domain/goithau/__fixtures__/dailyRp'
import type { GtPackageData, GtReportExtra } from '../../domain/goithau/types'
import { buildGtWorkbook, gtReportFileName } from './export'

type Workbook = InstanceType<typeof import('exceljs').Workbook>
type Worksheet = Workbook['worksheets'][number]

/** The values of one row from column A, blanks as null (ExcelJS leaves a hole at index 0). */
const rowValues = (ws: Worksheet, n: number, width: number): unknown[] =>
  Array.from({ length: width }, (_v, i) => ws.getRow(n).getCell(i + 1).value ?? null)

const day = (d: string) => new Date(`${d}T00:00:00Z`)

/**
 * Waste on four live events and an undone one (R8-WASTE): S2 10/12 2,5 h by an
 * admin (no name), T1 11/12 1,25 h, Floor CD 09/12 0,5 h and 11/12 3 h; T2's
 * undone 4 h counts nowhere.
 */
const WASTE: GtPackageData = {
  ...DAILY_RP,
  zoneEvents: RP_ZONE_EVENTS.map((e) => (
    e.id === 2 ? { ...e, wasteHours: 2.5, wasteReason: 'Chờ vật tư', createdByName: null }
      : e.id === 6 ? { ...e, wasteHours: 1.25, wasteReason: 'Thời tiết' }
        : e.id === 7 ? { ...e, wasteHours: 4, wasteReason: 'Thời tiết' }
          : e)),
  pctEvents: RP_PCT_EVENTS.map((e) => (
    e.id === 1 ? { ...e, wasteHours: 0.5, wasteReason: 'Khác' }
      : e.id === 4 ? { ...e, wasteHours: 3, wasteReason: 'Thời tiết' }
        : e)),
}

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

async function readFull(
  over: Partial<GtReportExtra> = {},
  data: GtPackageData = DAILY_RP,
  urls: Record<string, string> = {},
): Promise<Workbook> {
  const blob = await buildGtWorkbook(data, RP_TODAY, { ...EXTRA, ...over }, urls)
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

/** jsdom has no canvas and never loads an image: both stubbed, every image loads and paints. */
function stubCanvas() {
  vi.stubGlobal('Image', class {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    crossOrigin: string | null = null
    set src(_url: string) { queueMicrotask(() => this.onload?.()) }
  })
  const noop = () => {}
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    fillRect: noop, strokeRect: noop, drawImage: noop, createPattern: () => null, beginPath: noop, moveTo: noop,
    lineTo: noop, stroke: noop,
  })) as unknown as HTMLCanvasElement['getContext'])
  // The start of a JPEG: ExcelJS stores the bytes as they are.
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==')
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('buildGtWorkbook with a range (GT-XLS-2, contract-p23 §5.10, CR3-18, R8-XLS)', () => {
  it('writes the thirteen sheets in order, «Năng suất theo ngày» and «Lịch sử» dropped, «Hao phí» added (R8-XLS-3)', async () => {
    const wb = await readFull()
    expect(wb.worksheets.map((ws) => ws.name)).toEqual([
      'Tổng quan', 'Tiến độ lũy kế', 'Kế hoạch', 'KPI', 'KPI theo bước', 'Nhân lực', 'Năng suất', 'Hao phí',
      'Vật tư theo ngày', 'Tổng hợp vật tư', 'Kiểm soát sơn', 'Thinner', 'Zone',
    ])
  })

  it('Tổng quan: «Đến ngày», then the package figures as of the range end (P1 figures at the last events)', async () => {
    const ws = (await readFull()).getWorksheet('Tổng quan')!
    expect(ws.getCell('A1').value).toBe('Gói thầu DailyRP (BB1_CPPTS) — ngày 15/12/2026')
    expect(ws.getCell('A1').font?.bold).toBe(true)
    expect(Array.from({ length: 10 }, (_v, i) => rowValues(ws, i + 2, 2))).toEqual([
      ['Mã gói', 'BB1_CPPTS'],
      ['Tên gói', 'DailyRP'],
      ['Dự án', 'Dự án BB1 (BB1)'],
      ['Nhà thầu', 'TPP'],
      ['Bắt đầu', day('2026-12-01')],
      ['Kết thúc', day('2027-01-31')],
      ['Trạng thái', 'Đang thi công'],
      ['Đến ngày', day('2026-12-15')],
      ['Tiến độ gói', close(0.530375)],
      ['m² tương ứng', close(2732.5)],
    ])
    expect(ws.getCell('B9').numFmt).toBe('dd/mm/yyyy')
    expect(ws.getCell('B10').numFmt).toBe('0.00%')
    expect(ws.getCell('B11').numFmt).toBe('#,##0.00')
  })

  it('Tổng quan: the tree with Cấp and Diện tích, the screen\'s figures, Năng suất blank without hours (R8-OV-1, R8-XLS-2)', async () => {
    const ws = (await readFull()).getWorksheet('Tổng quan')!
    expect(rowValues(ws, 13, 9)).toEqual([
      'STT', 'Hạng mục', 'Cấp', 'Tỉ trọng (%)', 'Diện tích (m²)', 'Tiến độ (%)', 'm² tương ứng', 'Năng suất (giờ/m²)', null,
    ])
    expect(ws.getCell('A13').fill).toMatchObject({ type: 'pattern', fgColor: { argb: 'FFFAE2D5' } })
    // Diện tích: a percent item's own area, a zones item's Σ of its zones, a group blank.
    expect(Array.from({ length: 5 }, (_v, i) => rowValues(ws, 14 + i, 8))).toEqual([
      ['1', 'DailyRP', 1, close(1), null, close(0.530375), close(2732.5), close(570 / 302.5)],
      ['1.1', 'Structure & Truss Row', 2, close(0.55), null, close(0.5225), close(302.5), close(570 / 302.5)],
      ['1.1.1', 'Structure', 3, close(0.9), close(500), close(0.55), close(275), close(2)],
      ['1.1.2', 'Truss Row', 3, close(0.1), close(100), close(0.275), close(27.5), close(20 / 27.5)],
      ['1.2', 'Floor CD', 2, close(0.45), close(4500), close(0.54), close(2430), null],
    ])
    expect(ws.getCell('D14').numFmt).toBe('0.00%')
    expect(ws.getCell('E16').numFmt).toBe('#,##0.00')
    expect(ws.getCell('F14').numFmt).toBe('0.00%')
    expect(ws.getCell('G14').numFmt).toBe('#,##0.00')
    expect(ws.getCell('H14').numFmt).toBe('0.000')
    expect(ws.getCell('B16').alignment?.indent).toBe(2)
  })

  it('Tổng quan: replayed to a range end before the last events (to 10/12)', async () => {
    const ws = (await readFull({ to: '2026-12-10' })).getWorksheet('Tổng quan')!
    expect(rowValues(ws, 9, 2)).toEqual(['Đến ngày', day('2026-12-10')])
    expect(rowValues(ws, 10, 2)).toEqual(['Tiến độ gói', close(0.29475)])
    expect(rowValues(ws, 11, 2)).toEqual(['m² tương ứng', close(1390)])
    expect(Array.from({ length: 5 }, (_v, i) => rowValues(ws, 14 + i, 8))).toEqual([
      ['1', 'DailyRP', 1, close(1), null, close(0.29475), close(1390), close(390 / 175)],
      ['1.1', 'Structure & Truss Row', 2, close(0.55), null, close(0.315), close(175), close(390 / 175)],
      ['1.1.1', 'Structure', 3, close(0.9), close(500), close(0.35), close(175), close(390 / 175)],
      ['1.1.2', 'Truss Row', 3, close(0.1), close(100), close(0), close(0), null],
      ['1.2', 'Floor CD', 2, close(0.45), close(4500), close(0.27), close(1215), null],
    ])
  })

  it('Tổng quan: a percent item without an area leaves Diện tích blank, its progress still counted', async () => {
    const items = DAILY_RP.items.map((i) => (i.id === 'it-floor' ? { ...i, areaM2: null } : i))
    const ws = (await readFull({}, { ...DAILY_RP, items })).getWorksheet('Tổng quan')!
    expect(ws.getCell('E18').value).toBeNull()
    expect(ws.getCell('F18').value).toBeCloseTo(0.54, 9)
  })

  it('Tổng quan: under the tree, each zones-mode drawing titled and painted, as a picture (R8-XLS-2)', async () => {
    stubCanvas()
    const wb = await readFull({}, DAILY_RP, { 'dr-1': 'https://storage.test/dr-1.png' })
    const ws = wb.getWorksheet('Tổng quan')!
    expect(ws.getCell('A20').value).toBe('Mặt bằng tầng 1 — 1.1.1 Structure, 1.1.2 Truss Row')
    expect(ws.getCell('A20').font?.bold).toBe(true)
    expect(ws.getCell('A21').value).toBeNull()
    const images = ws.getImages()
    expect(images).toHaveLength(1)
    // From row 21 (zero-based 20), column A, 900 px wide at the drawing's 2 : 1.
    expect(images[0].range.tl).toMatchObject({ nativeRow: 20, nativeCol: 0 })
    expect(wb.model.media).toHaveLength(1)
    expect(wb.model.media[0]).toMatchObject({ type: 'image', extension: 'jpeg' })
  })

  it('Tổng quan: a drawing that cannot be painted gets «Không tải được bản vẽ» instead of a picture', async () => {
    const ws = (await readFull()).getWorksheet('Tổng quan')!
    expect(ws.getCell('A20').value).toBe('Mặt bằng tầng 1 — 1.1.1 Structure, 1.1.2 Truss Row')
    expect(ws.getCell('A21').value).toBe('Không tải được bản vẽ')
    expect(ws.getImages()).toHaveLength(0)
    expect(ws.rowCount).toBe(21)
  })

  it('Tổng quan: a percent item\'s drawing gets no picture', async () => {
    const data: GtPackageData = {
      ...DAILY_RP,
      items: DAILY_RP.items.filter((i) => i.id !== 'it-struct' && i.id !== 'it-truss' && i.id !== 'it-11'),
      zones: DAILY_RP.zones.filter((z) => z.itemId === 'it-floor'),
    }
    const ws = (await readFull({}, data)).getWorksheet('Tổng quan')!
    expect(ws.rowCount).toBe(13 + 2)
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
      'Ngày', 'Kế hoạch gói (%)', 'Thực hiện gói (%)', '1 DailyRP kế hoạch (%)', '1 DailyRP thực hiện (%)',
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
      'Ngày', 'Hạng mục', 'Bước', 'Kế hoạch (m²)', 'Thực hiện (m²)', 'Kế hoạch lũy kế (m²)', 'Thực hiện lũy kế (m²)',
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

  it('Năng suất: hours, m² tương ứng over all leaves and giờ/m² over leaves with hours (AM3-1, AM3-16), Cả gói last', async () => {
    const ws = (await readFull()).getWorksheet('Năng suất')!
    expect(headers(ws)).toEqual(['STT', 'Hạng mục', 'Giờ công trực tiếp', 'm² tương ứng', 'Giờ/m²', 'Giờ hao phí'])
    expect(bodyRows(ws, 6)).toEqual([
      ['1', 'DailyRP', 570, close(2732.5), close(570 / 302.5), 0],
      ['1.1', 'Structure & Truss Row', 570, close(302.5), close(570 / 302.5), 0],
      ['1.1.1', 'Structure', 550, close(275), close(2), 0],
      ['1.1.2', 'Truss Row', 20, close(27.5), close(20 / 27.5), 0],
      ['1.2', 'Floor CD', 0, close(2430), null, 0],
      [null, 'Cả gói', 570, close(2732.5), close(570 / 302.5), 0],
    ])
    expect(ws.getCell('C3').numFmt).toBe('#,##0.00')
    expect(ws.getCell('E3').numFmt).toBe('0.000')
    const early = (await readFull({ to: '2026-12-10' })).getWorksheet('Năng suất')!
    expect(rowValues(early, 8, 6)).toEqual([null, 'Cả gói', 390, close(1390), close(390 / 175), 0])
  })

  it('Năng suất: «Giờ hao phí» per leaf, a group and Cả gói the sum of their leaves, giờ/m² unchanged (R8-WASTE-3)', async () => {
    const ws = (await readFull({}, WASTE)).getWorksheet('Năng suất')!
    expect(bodyRows(ws, 6)).toEqual([
      ['1', 'DailyRP', 570, close(2732.5), close(570 / 302.5), close(7.25)],
      ['1.1', 'Structure & Truss Row', 570, close(302.5), close(570 / 302.5), close(3.75)],
      ['1.1.1', 'Structure', 550, close(275), close(2), close(2.5)],
      ['1.1.2', 'Truss Row', 20, close(27.5), close(20 / 27.5), close(1.25)],
      ['1.2', 'Floor CD', 0, close(2430), null, close(3.5)],
      [null, 'Cả gói', 570, close(2732.5), close(570 / 302.5), close(7.25)],
    ])
    expect(ws.getCell('F3').numFmt).toBe('#,##0.00')
    // To 10/12: S2's 2,5 h and Floor CD's 0,5 h only.
    const early = (await readFull({ to: '2026-12-10' }, WASTE)).getWorksheet('Năng suất')!
    expect(bodyRows(early, 6).map((r) => r[5])).toEqual([close(3), close(2.5), close(2.5), 0, close(0.5), close(3)])
  })

  it('Năng suất: a group and Cả gói sum their leaves\' waste unrounded, rounded once to cents in the cell', async () => {
    // 0,1 + 0,2 + 0,4 is 0,7000000000000001 in floating point: the cells read 0,3 and 0,7 exactly.
    const data: GtPackageData = {
      ...DAILY_RP,
      zoneEvents: RP_ZONE_EVENTS.map((e) => (
        e.id === 2 ? { ...e, wasteHours: 0.1, wasteReason: 'Khác' } : e.id === 6 ? { ...e, wasteHours: 0.2, wasteReason: 'Khác' } : e)),
      pctEvents: RP_PCT_EVENTS.map((e) => (e.id === 1 ? { ...e, wasteHours: 0.4, wasteReason: 'Khác' } : e)),
    }
    const ws = (await readFull({}, data)).getWorksheet('Năng suất')!
    expect(bodyRows(ws, 6).map((r) => r[5])).toEqual([0.7, 0.3, 0.1, 0.2, 0.4, 0.7])
  })

  it('Hao phí: each live event with waste by day, its item, zone or %, hours, reason and «-» for a hidden name (R8-XLS-3)', async () => {
    const ws = (await readFull({}, WASTE)).getWorksheet('Hao phí')!
    expect(ws.getCell('A1').value).toBe('Hao phí từ 01/12/2026 đến 15/12/2026')
    expect(headers(ws)).toEqual(['Ngày', 'Hạng mục', 'Zone / %', 'Giờ hao phí', 'Lý do', 'Người cập nhật'])
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 2 })
    expect(bodyRows(ws, 6)).toEqual([
      [day('2026-12-09'), '1.2 Floor CD', 'Lớp 1 50,00%', 0.5, 'Khác', 'Thợ TPP'],
      [day('2026-12-10'), '1.1.1 Structure', 'S2', 2.5, 'Chờ vật tư', '-'],
      [day('2026-12-11'), '1.1.2 Truss Row', 'T1', 1.25, 'Thời tiết', 'Thợ TPP'],
      [day('2026-12-11'), '1.2 Floor CD', 'Lớp 1 80,00%', 3, 'Thời tiết', 'Thợ TPP'],
    ])
    expect(ws.getCell('A3').numFmt).toBe('dd/mm/yyyy')
    expect(ws.getCell('D3').numFmt).toBe('#,##0.00')
  })

  it('Hao phí: only the events whose work date is in the range', async () => {
    const ws = (await readFull({ from: '2026-12-10', to: '2026-12-10' }, WASTE)).getWorksheet('Hao phí')!
    expect(bodyRows(ws, 6)).toEqual([[day('2026-12-10'), '1.1.1 Structure', 'S2', 2.5, 'Chờ vật tư', '-']])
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
      'Tên vật tư', 'ĐVT', 'Nhóm vật tư', 'PMC dự kiến cấp', 'Đã nhận', '% đã nhận', 'Đã xuất', 'Tồn kho', 'SL còn phải cấp',
      'Trạng thái',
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
      'Tên vật tư', 'ĐVT', 'Nhóm vật tư', 'Tính theo định mức', 'PMC chốt', 'PMC dự kiến cấp', 'Đã nhận', '% đã nhận',
      'Đã xuất', 'Tồn kho', 'SL còn phải cấp', 'Trạng thái',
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

  it('Kiểm soát sơn: per leaf step with a system at the range end, KL thi công after Sơn, a total row per leaf (R8-VT-3)', async () => {
    const ws = (await readFull()).getWorksheet('Kiểm soát sơn')!
    expect(headers(ws)).toEqual([
      'Hạng mục', 'Bước', 'Sơn', 'KL thi công (m²)', 'KL hoàn thành (m²)', 'Lượng cần (L)', 'Lý thuyết theo KL (L)',
      'Đã xuất (L)', 'LF lý thuyết', 'LF thực tế', 'Chênh lượng (L)', 'Đánh giá',
    ])
    expect(ws.rowCount).toBe(2 + 15)
    // Lớp 1 at 25 %: 400 m² done is 100 m² built.
    expect(rowValues(ws, 3, 12)).toEqual([
      '1.1.1 Structure', 'Lớp 1', 'Interzinc 52E, Grey', close(100), close(400), close(10625 / 325), close(8500 / 325), 28,
      close(0.5), close(1 - 8500 / 650 / 28), close(28 - 8500 / 325), 'Vượt định mức',
    ])
    expect([4, 5, 6].map((r) => [ws.getCell(r, 4).value, ws.getCell(r, 5).value])).toEqual([
      [close(75), close(300)], [close(300), close(300)], [close(100), close(100)],
    ])
    expect(ws.getCell('A7').value).toBe('Cộng 1.1.1 Structure')
    expect(ws.getCell('A7').font?.bold).toBe(true)
    // The Cộng row: KL cells blank, LF lý thuyết = 1 − Σ net / Σ theoretical over the four steps.
    expect([ws.getCell('B7').value, ws.getCell('D7').value, ws.getCell('E7').value, ws.getCell('H7').value])
      .toEqual([null, null, null, 28])
    const net = 8500 / 650 + 11.25 + 45 + 6000 / 570
    const theoretical = 8500 / 325 + 11.25 / 0.55 + 45 / 0.55 + 6000 / 570 / 0.45
    expect(ws.getCell('I7').value).toBeCloseTo(1 - net / theoretical, 9)
    expect(ws.getCell('I7').numFmt).toBe('0.00%')
    expect(ws.getCell('D3').numFmt).toBe('#,##0.00')
    expect(ws.getCell('E3').numFmt).toBe('#,##0.00')
    expect(ws.getCell('F3').numFmt).toBe('#,##0.0##')
    expect(ws.getCell('I3').numFmt).toBe('0.00%')
    const early = (await readFull({ to: '2026-12-08' })).getWorksheet('Kiểm soát sơn')!
    expect(rowValues(early, 3, 12).slice(3, 8)).toEqual([0, 0, close(10625 / 325), 0, 0])
    expect(early.getCell('L3').value).toBe('Chưa có phiếu xuất')
    // Nothing done yet: no theoretical figure, so no LF lý thuyết on the Cộng row.
    expect(early.getCell('I7').value).toBeNull()
  })

  it('Kiểm soát sơn: a negative actual LF when less was issued than the area needs (R8-VT-3)', async () => {
    // Net 400 × 0,25 × 85 / 650 = 13,0769 L against 10 L issued: 1 − 1,30769 = −30,77 %.
    const issues = RP_ISSUES.map((i) => (i.id === 'i-1' ? { ...i, qty: 10 } : i))
    const ws = (await readFull({ issues })).getWorksheet('Kiểm soát sơn')!
    expect(rowValues(ws, 3, 12).slice(7, 12)).toEqual([10, close(0.5), close(1 - 850 / 650), close(10 - 8500 / 325), 'Dưới định mức'])
    expect(ws.getCell('A7').value).toBe('Cộng 1.1.1 Structure')
    expect(ws.getCell('J7').value).toBeCloseTo(1 - 850 / 650, 9)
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

  it('writes the header rows of an empty package', async () => {
    const empty: GtPackageData = {
      ...DAILY_RP, items: [], steps: [], drawings: [], zones: [], states: [], pcts: [], zoneEvents: [], pctEvents: [],
    }
    const wb = await readFull({
      plans: [], roles: [], days: [], manpower: [], overtime: [], hours: [], materials: [], systems: [], receipts: [],
      issues: [],
    }, empty)
    expect(wb.worksheets).toHaveLength(13)
    for (const name of ['Tiến độ lũy kế', 'Kế hoạch', 'KPI theo bước', 'Nhân lực', 'Hao phí', 'Vật tư theo ngày',
      'Tổng hợp vật tư', 'Kiểm soát sơn', 'Thinner', 'Zone']) {
      expect(wb.getWorksheet(name)!.rowCount, name).toBe(2)
    }
    // The info rows and the tree's header band, no drawing.
    expect(wb.getWorksheet('Tổng quan')!.rowCount).toBe(13)
    expect(wb.getWorksheet('Năng suất')!.rowCount).toBe(3)
    expect(wb.getWorksheet('KPI')!.rowCount).toBe(2 + 15)
  })
})
