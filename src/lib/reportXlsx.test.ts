import type { Worksheet } from 'exceljs'
import { describe, expect, it } from 'vitest'
import { buildReportWorkbook, reportFileName, sheetNameFor, type ReportInput } from './reportXlsx'
import type { DeckReportInput } from '../domain/report'
import { EMPTY_EFFORT, type Cell, type DeckLayout, type Work, type WorkModel } from '../domain/types'

const STAGES = [
  { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.4 },
  { id: 's2', seq: 2, name: 'Tháo giáo', color: '#722ed1', weight: 0.6 },
]
const TG_STAGES = [{ id: 't1', seq: 1, name: 'Tháo giáo lửng', color: '#8B5CF6', weight: 1 }]

const bay = (id: string, code: string, areaM2: number, stageId: string | null): Cell => ({
  id, code, x: 0, y: 0, w: 0, h: 0, areaM2, stageId, note: '',
})
const CD_META = { id: 'd1', code: 'CD', name: 'Cellar Deck', totalAreaM2: 1000 }
const work = (
  id: string, seq: number, name: string, kind: Work['kind'], weight: number, over: Partial<Work> = {},
): Work => ({ id, projectId: 'p1', seq, name, kind, weight, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²', ...over })

/** One work over one deck: 500 of 1000 m² at the last of two coats -> 50%. */
const SON: WorkModel = {
  work: work('w1', 1, 'Sơn', 'bays', 1),
  decks: [{ deck: { ...CD_META, cells: [bay('c1', 'R1C1', 500, 's2')] }, stages: STAGES, layoutStages: undefined, weight: 1 }],
}
const DECK: DeckReportInput = {
  deck: { ...CD_META, cells: [bay('c1', 'R1C1', 500, null)] },
  zones: [{
    id: 'z1', name: 'Khu A', stageId: 's2', color: null,
    startDate: '2026-09-01', finishDate: '2026-09-07', cellIds: ['c1'],
  }],
  events: [],
}
const BASE: ReportInput = { projectName: 'BB1', projectCode: 'BB1', works: [SON], decks: [DECK] }

/** Sơn W .6 and Tháo giáo W .4 over the same deck: .6·.5 + .4·.5 = 50,00% either way. */
const TG: WorkModel = {
  work: work('w2', 2, 'Tháo giáo', 'bays', 0.4),
  decks: [{ deck: { ...CD_META, cells: [bay('c1', 'R1C1', 500, 't1')] }, stages: TG_STAGES, layoutStages: undefined, weight: 1 }],
}
const TWO_WORKS: ReportInput = {
  ...BASE, works: [{ ...SON, work: { ...SON.work, weight: 0.6 } }, TG],
}

const EVENT = {
  id: 1, cellCode: 'R1C1', cellAreaM2: 500, workName: 'Sơn', toStageName: 'Blast + Coat 1',
  at: '2026-08-20T10:00:00+00:00', byId: 'u1', note: 'Bắt đầu',
  reportNote: null, reportHidden: false,
  deckName: 'Cellar Deck', effort: EMPTY_EFFORT, effortEditedAt: null, effortEditedByName: null,
}

/** Reads the produced file back through ExcelJS, so the assertions are about a
 *  real workbook rather than about the calls made to build one. */
async function readBack(blob: Blob) {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  return wb
}

/** 1-based number of the first row whose cell in `col` reads `text`; 0 when none. */
function rowWhere(sheet: Worksheet, col: number, text: string | RegExp): number {
  for (let r = 1; r <= sheet.rowCount; r += 1) {
    const v = sheet.getRow(r).getCell(col).value
    const s = v === null || v === undefined ? '' : String(v)
    if (typeof text === 'string' ? s === text : text.test(s)) return r
  }
  return 0
}

describe('buildReportWorkbook', () => {
  it('writes Overview, one sheet per deck, then Plan', async () => {
    const wb = await readBack(await buildReportWorkbook(BASE))
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Overview', 'CD', 'Plan', 'Năng suất'])
  })

  it('heads each work block the way the customer\'s own Dashboard does', async () => {
    // A title naming the work and its weight, then three rows: the coat weight
    // over each stage, the stage name spanning its pair, then m² / % Total Deck
    // under it. This file lands beside the workbook it replaces, in front of
    // people who have read that layout for months, and the weights row is the
    // only thing on the sheet that explains how % Progress was arrived at.
    const wb = await readBack(await buildReportWorkbook(BASE))
    const ov = wb.getWorksheet('Overview')!

    const title = rowWhere(ov, 1, /^Sơn · trọng số/)
    expect(title).toBe(1)
    expect(String(ov.getRow(title).getCell(1).value)).toMatch(/tính vào tổng/)

    const weights = (ov.getRow(title + 1).values as (number | undefined)[]).filter((v) => v !== undefined)
    expect(weights).toEqual([0.4, 0.6])

    const names = ov.getRow(title + 2).values as string[]
    expect(names.slice(1, 6)).toEqual(['Mã', 'Sàn', 'Tỉ trọng', 'Diện tích (m²)', 'Đơn vị'])
    expect(names).toContain('Blast + Coat 1')
    expect(names).toContain('Tháo giáo')
    expect(names).toContain('% Progress')
    expect(names).toContain('% Remain')

    // Only the stage columns: the four fixed ones are merged down, so they
    // report their own value on the unit row as well.
    const units = (ov.getRow(title + 3).values as string[]).slice(6, 10)
    expect(units).toEqual(['m²', '% Total Deck', 'm²', '% Total Deck'])
  })

  it('rules every cell and tints each block\'s header, like the sheet it replaces', async () => {
    const wb = await readBack(await buildReportWorkbook(BASE))
    const ov = wb.getWorksheet('Overview')!
    expect(ov.getRow(5).getCell(2).border).toBeDefined()
    expect(ov.getRow(3).getCell(2).fill).toBeDefined()
  })

  it('writes percentages as numbers with a percent format, not as text', async () => {
    // The client sorts and re-totals these columns. A pre-formatted string
    // sorts as text and sums to zero, and looks completely normal doing it.
    const wb = await readBack(await buildReportWorkbook(BASE))
    const ov = wb.getWorksheet('Overview')!
    const names = rowWhere(ov, 1, 'Mã')
    const progressCol = (ov.getRow(names).values as string[]).indexOf('% Progress')
    const cell = ov.getRow(names + 2).getCell(progressCol)
    // 500 of 1000 reached the last of two stages: .4*.5 + .6*.5 = .5
    expect(typeof cell.value).toBe('number')
    expect(cell.value as number).toBeCloseTo(0.5, 12)
    expect(cell.numFmt).toBe('0.00%')
  })

  it('closes each block with the work subtotal, and the sheet with TỔNG DỰ ÁN = P', async () => {
    const wb = await readBack(await buildReportWorkbook(TWO_WORKS))
    const ov = wb.getWorksheet('Overview')!

    const sonSub = rowWhere(ov, 2, 'Cộng · Sơn')
    const tgSub = rowWhere(ov, 2, 'Cộng · Tháo giáo')
    expect(sonSub).toBeGreaterThan(0)
    expect(tgSub).toBeGreaterThan(sonSub)
    // Tháo giáo's block has its own header, below Sơn's subtotal.
    expect(rowWhere(ov, 1, /^Tháo giáo · trọng số/)).toBeGreaterThan(sonSub)

    const total = rowWhere(ov, 2, 'TỔNG DỰ ÁN')
    expect(total).toBeGreaterThan(tgSub)
    // W .6 at 50% and W .4 at 50%.
    expect(ov.getRow(total).getCell(5).value as number).toBeCloseTo(0.5, 12)
    expect(ov.getRow(total).getCell(5).numFmt).toBe('0.00%')
  })

  it('leaves a stage a deck does not declare empty rather than zero', async () => {
    const other = {
      deck: { id: 'd2', code: 'MD', name: 'Main Deck', totalAreaM2: 1000, cells: [] },
      stages: [{ id: 'x1', seq: 1, name: 'Sơn chống trượt', color: '#eb2f96', weight: 1 }],
      layoutStages: undefined,
      weight: 0.5,
    }
    const wb = await readBack(await buildReportWorkbook({
      ...BASE,
      works: [{ ...SON, decks: [{ ...SON.decks[0], weight: 0.5 }, other] }],
      decks: [DECK, { deck: other.deck, zones: [], events: [] }],
    }))
    const ov = wb.getWorksheet('Overview')!
    const names = rowWhere(ov, 1, 'Mã')
    // The stage name spans two columns on the names row; its m² column is the first.
    const col = (ov.getRow(names).values as string[]).indexOf('Tháo giáo')
    const md = rowWhere(ov, 2, 'Main Deck')
    expect(ov.getRow(md).getCell(col).value).toBeNull()
  })

  it('lists the manual works with their weight and figure, greyed when they do not count', async () => {
    const wb = await readBack(await buildReportWorkbook({
      ...BASE,
      works: [
        { ...SON, work: { ...SON.work, weight: 0.7 } },
        { work: work('w3', 2, 'Chứng từ', 'manual', 0.3, { manualProgress: 0.5 }), decks: [] },
        { work: work('w4', 3, 'Marking', 'manual', 0, { counts: false, manualProgress: 1 }), decks: [] },
      ],
    }))
    const ov = wb.getWorksheet('Overview')!

    const paper = rowWhere(ov, 2, 'Chứng từ')
    expect(ov.getRow(paper).getCell(3).value).toBe(0.3)
    expect(ov.getRow(paper).getCell(4).value).toBe('Nhập tay')
    expect(ov.getRow(paper).getCell(5).value).toBe(0.5)

    const marking = rowWhere(ov, 2, 'Marking')
    expect(ov.getRow(marking).getCell(3).value).toBe('—')
    expect(ov.getRow(marking).getCell(4).value).toBe('Không tính vào tổng')
    expect(ov.getRow(marking).getCell(5).value).toBe(1)

    // .7·.5 + .3·.5; Marking is on the sheet and out of the total.
    const total = rowWhere(ov, 2, 'TỔNG DỰ ÁN')
    expect(ov.getRow(total).getCell(5).value as number).toBeCloseTo(0.5, 12)
  })

  it('lays the plan pictures under the table, each under a title naming deck, work and coat', async () => {
    // Feedback Rv2 item 10: Linh wants the layout in the sheet she prints.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const wb = await readBack(await buildReportWorkbook({
      ...BASE,
      planImages: [
        { deckName: 'Cellar Deck', workName: 'Sơn', lastStageName: 'Tháo giáo', png, aspect: 0.5 },
        { deckName: 'Cellar Deck', workName: 'Tháo giáo', lastStageName: 'Tháo giáo lửng', png, aspect: 0.5 },
      ],
    }))
    const plan = wb.getWorksheet('Plan')!
    expect(plan.getImages()).toHaveLength(2)
    const first = rowWhere(plan, 1, 'Cellar Deck · Sơn · bước cuối: Tháo giáo')
    const second = rowWhere(plan, 1, 'Cellar Deck · Tháo giáo · bước cuối: Tháo giáo lửng')
    expect(first).toBeGreaterThan(2)
    // The second title sits below the first picture: 900 x 0.5 = 450px, 23 rows.
    expect(second - first).toBeGreaterThanOrEqual(24)
    const anchors = plan.getImages().map((i) => i.range.tl.nativeRow).sort((a, b) => a - b)
    expect(anchors[0]).toBe(first)
  })

  it('writes no picture rows when no plan picture was supplied', async () => {
    const wb = await readBack(await buildReportWorkbook(BASE))
    expect(wb.getWorksheet('Plan')!.getImages()).toHaveLength(0)
  })

  it('mirrors the customer\'s Kế hoạch tháo GG columns, plus the work', async () => {
    const wb = await readBack(await buildReportWorkbook(BASE))
    const plan = wb.getWorksheet('Plan')!
    expect((plan.getRow(1).values as string[]).filter(Boolean)).toEqual([
      'Sàn', 'Khu vực', 'Công việc', 'Công đoạn', 'Đơn vị', 'Khối lượng',
      'Số ngày', 'Bắt đầu', 'Kết thúc', 'Ghi chú',
    ])

    const row = plan.getRow(2)
    expect(row.getCell(1).value).toBe('Cellar Deck')
    expect(row.getCell(2).value).toBe('Khu A')
    expect(row.getCell(3).value).toBe('Sơn')
    expect(row.getCell(4).value).toBe('Tháo giáo')
    expect(row.getCell(5).value).toBe('m²')
    expect(row.getCell(7).value).toBe(7)
  })

  it('writes the planned dates as dates, on the day they name', async () => {
    // Text before this: it read correctly and sorted as strings, so a client
    // sorting the plan by start date got alphabetical order. A Date is the fix,
    // and anchoring it at local noon is what keeps it on the right DAY -- from
    // midnight, the host's offset moves it either side.
    const wb = await readBack(await buildReportWorkbook(BASE))
    const row = wb.getWorksheet('Plan')!.getRow(2)

    const start = row.getCell(8).value as Date
    expect(start).toBeInstanceOf(Date)
    expect(`${start.getFullYear()}-${start.getMonth() + 1}-${start.getDate()}`).toBe('2026-9-1')
    const finish = row.getCell(9).value as Date
    expect(`${finish.getFullYear()}-${finish.getMonth() + 1}-${finish.getDate()}`).toBe('2026-9-7')
  })

  it('produces a workbook for a project with no works and no decks at all', async () => {
    const wb = await readBack(await buildReportWorkbook({
      projectName: 'BB1', projectCode: 'BB1', works: [], decks: [],
    }))
    // An export that throws on an empty project is an export the admin cannot
    // use to prove it is empty.
    const ov = wb.getWorksheet('Overview')!
    expect(rowWhere(ov, 2, 'TỔNG DỰ ÁN')).toBeGreaterThan(0)
  })
})

describe('reportFileName', () => {
  it('names the file by project and date', () => {
    expect(reportFileName('BB1', '2026-08-26')).toBe('tien-do-BB1-2026-08-26.xlsx')
  })
})

describe('sheetNameFor', () => {
  it('strips the characters Excel forbids in a sheet name', () => {
    // A workbook Excel refuses to open is worse than a deck called A-B.
    expect(sheetNameFor('A/B:C*D?E[F]G', new Set())).toBe('A-B-C-D-E-F-G')
  })

  it('caps the name at 31 characters', () => {
    expect(sheetNameFor('X'.repeat(60), new Set())).toHaveLength(31)
  })

  it('suffixes a name already taken, rather than producing an invalid workbook', () => {
    const taken = new Set(['CD'])
    expect(sheetNameFor('CD', taken)).toBe('CD (2)')
    expect(sheetNameFor('CD', taken)).toBe('CD (3)')
  })

  it('never collides with Overview or Plan', () => {
    const taken = new Set(['Overview', 'Plan'])
    expect(sheetNameFor('Plan', taken)).toBe('Plan (2)')
  })

  it('falls back to a name when the code is empty or all-forbidden', () => {
    expect(sheetNameFor('  ', new Set())).toBe('Deck')
  })
})

describe('per-deck sheets', () => {
  const sheetOf = async (over: Partial<ReportInput> = {}) => {
    const wb = await readBack(await buildReportWorkbook({ ...BASE, ...over }))
    return wb.getWorksheet('CD')!
  }

  it('heads the sheet with the deck and its declared area', async () => {
    const sheet = await sheetOf()
    expect(sheet.getRow(1).getCell(1).value).toBe('Cellar Deck')
    expect(sheet.getRow(2).getCell(2).value).toBe(1000)
  })

  it('carries the spec block for the deck\'s one work, and its percentage', async () => {
    const sheet = await sheetOf()
    const title = rowWhere(sheet, 1, 'Công việc')
    expect(sheet.getRow(title).getCell(2).value).toBe('Sơn')
    // The next rows: stage header, m², % Total Deck, % Progress.
    expect(sheet.getRow(title + 1).values).toContain('Tháo giáo')
    expect(sheet.getRow(title + 2).getCell(1).value).toBe('m²')
    expect(sheet.getRow(title + 3).getCell(1).value).toBe('% Total Deck')
    expect(sheet.getRow(title + 4).getCell(1).value).toBe('% Progress')
    expect(sheet.getRow(title + 4).getCell(2).value as number).toBeCloseTo(0.5, 12)
    // One work: the deck figure IS the work's, so no tổng hợp line repeats it.
    expect(rowWhere(sheet, 1, /tổng hợp/)).toBe(0)
  })

  it('repeats the spec block per work the deck is in, then gives the deck tổng hợp', async () => {
    const sheet = await sheetOf(TWO_WORKS)
    const son = rowWhere(sheet, 2, 'Sơn')
    const tg = rowWhere(sheet, 2, 'Tháo giáo')
    expect(son).toBeGreaterThan(0)
    expect(tg).toBeGreaterThan(son)
    // Each block names the deck's weight in that work.
    expect(sheet.getRow(son).getCell(3).value).toBe('Trọng số sàn')
    expect(sheet.getRow(son).getCell(4).value).toBe(1)
    expect(sheet.getRow(tg + 1).values).toContain('Tháo giáo lửng')
    expect(sheet.getRow(tg + 4).getCell(2).value as number).toBeCloseTo(0.5, 12)

    const total = rowWhere(sheet, 1, '% Progress sàn · tổng hợp')
    expect(total).toBeGreaterThan(tg)
    expect(sheet.getRow(total).getCell(2).value as number).toBeCloseTo(0.5, 12)
  })

  it('gives a deck in uncounted works only their average, not 0 (R9B-PCT)', async () => {
    const sheet = await sheetOf({
      ...TWO_WORKS, works: TWO_WORKS.works.map((m) => ({ ...m, work: { ...m.work, counts: false } })),
    })
    const total = rowWhere(sheet, 1, '% Progress sàn · tổng hợp')
    expect(sheet.getRow(total).getCell(2).value as number).toBeCloseTo(0.5, 12)
  })

  it('lists every stage change with its bay, area, work, coat, time, author and note', async () => {
    // One row per update, not per bay (Feedback Rv1, item 8): "100 ô, full 4
    // lớp = 400 hàng". The note rides on the row of the change it explains.
    const sheet = await sheetOf({
      decks: [{
        ...DECK,
        events: [
          EVENT,
          { ...EVENT, id: 2, toStageName: 'Tháo giáo', at: '2026-08-21T10:00:00+00:00', note: '' },
        ],
        userNames: { u1: 'Nguyễn Văn A' },
      }],
    })
    const header = rowWhere(sheet, 1, 'Mã ô')
    expect((sheet.getRow(header).values as string[]).slice(1, 15)).toEqual([
      'Mã ô', 'Diện tích (m²)', 'Đơn vị', 'Công việc', 'Công đoạn', 'Cập nhật lúc', 'Bởi',
      'Nhóm trưởng', 'Thợ chính', 'Giờ công (Mhr)', 'Giờ hao phí (Mhr)', 'Lý do hao phí',
      'Lệnh sản xuất hao phí', 'Ghi chú',
    ])
    const first = sheet.getRow(header + 1)
    expect(first.getCell(1).value).toBe('R1C1')
    expect(first.getCell(2).value).toBe(500)
    expect(first.getCell(3).value).toBe('m²')
    expect(first.getCell(4).value).toBe('Sơn')
    expect(first.getCell(5).value).toBe('Blast + Coat 1')
    expect(first.getCell(6).value).toBeInstanceOf(Date)
    expect(first.getCell(7).value).toBe('Nguyễn Văn A')
    expect(first.getCell(14).value).toBe('Bắt đầu')
    const second = sheet.getRow(header + 2)
    expect(second.getCell(5).value).toBe('Tháo giáo')
    expect(String(second.getCell(14).value ?? '')).toBe('')
    expect(sheet.getRow(header + 3).getCell(1).value).toBeNull()
  })

  it('filters over the first eight columns and anchors the drawing clear of them', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const sheet = await sheetOf({
      decks: [{ ...DECK, events: [EVENT] }],
      images: { d1: { drawingPng: png, piePng: null } },
    })
    // ExcelJS reads the filter back as a range string.
    const filter = sheet.autoFilter as unknown
    if (typeof filter === 'string') expect(filter).toMatch(/^A\d+:H\d+$/)
    else expect((filter as { to: { column: number } }).to.column).toBe(8)
    // The history runs to Ghi chú (N): the picture starts at O (zero-based 14),
    // never over a row's data.
    const [drawing] = sheet.getImages()
    expect(drawing.range.tl.nativeCol).toBe(14)
  })

  it('puts the pie clear of the drawing, past the history too', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const sheet = await sheetOf({ images: { d1: { drawingPng: png, piePng: png } } })
    expect(sheet.getImages().map((i) => i.range.tl.nativeCol)).toEqual([14, 30])
  })

  it('keeps «Mã ô» at its 4.1.0 width on a deck of one drawing', async () => {
    const sheet = await sheetOf()
    expect(sheet.getColumn(1).width).toBe(12)
  })

  it('discloses a prorated area, and says nothing when it was measured', async () => {
    // Spec §9. Somebody pricing a variation has to know whether a bay's area was
    // measured off the drawing or divided out of a declared total.
    const prorated = await sheetOf({ decks: [{ ...DECK, areaSource: 'prorated' as const }] })
    expect(String(prorated.getRow(3).getCell(2).value)).toMatch(/chia theo tỉ lệ/)

    const measured = await sheetOf({ decks: [{ ...DECK, areaSource: 'guides' as const }] })
    expect(measured.getRow(3).getCell(1).value).toBeNull()
  })

  it('embeds the drawing and the pie when the caller supplies them', async () => {
    // A 1x1 transparent PNG -- enough to prove it reaches the workbook.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const sheet = await sheetOf({ images: { d1: { drawingPng: png, piePng: png } } })
    expect(sheet.getImages()).toHaveLength(2)
  })

  it('still writes the deck sheet when no image could be rendered', async () => {
    // A deck with no drawing, or one whose render failed, keeps its numbers.
    const sheet = await sheetOf({ images: { d1: { drawingPng: null, piePng: null } } })
    expect(sheet.getRow(1).getCell(1).value).toBe('Cellar Deck')
    expect(sheet.getImages()).toHaveLength(0)
  })

  it('says so on a deck no work covers, and still lists its changes', async () => {
    const sheet = await sheetOf({ works: [] })
    expect(rowWhere(sheet, 1, 'Sàn này chưa thuộc công việc nào')).toBeGreaterThan(0)
    expect(rowWhere(sheet, 1, 'Mã ô')).toBeGreaterThan(0)
  })
})

describe('effort on the report (Feedback Rv2, item 11)', () => {
  const EFFORT_EVENT = {
    ...EVENT,
    effort: { leadName: 'Tổ 1', painterName: 'Nam', workHours: 3.5, wasteHours: 0.5, wasteReason: 'Chờ vật tư', wasteOrder: 'LSX-1' },
  }

  it('prints the effort beside each update, hours as numbers and blanks for a legacy row', async () => {
    const wb = await readBack(await buildReportWorkbook({
      ...BASE,
      decks: [{ ...DECK, events: [EFFORT_EVENT, { ...EVENT, id: 2, at: '2026-08-21T10:00:00+00:00' }] }],
    }))
    const sheet = wb.getWorksheet('CD')!
    const header = rowWhere(sheet, 1, 'Mã ô')
    const first = sheet.getRow(header + 1)
    expect(first.getCell(8).value).toBe('Tổ 1')
    expect(first.getCell(9).value).toBe('Nam')
    expect(first.getCell(10).value).toBe(3.5)
    expect(first.getCell(10).numFmt).toBe('0.0#')
    expect(first.getCell(11).value).toBe(0.5)
    expect(first.getCell(12).value).toBe('Chờ vật tư')
    expect(first.getCell(13).value).toBe('LSX-1')
    const legacy = sheet.getRow(header + 2)
    expect(String(legacy.getCell(8).value ?? '')).toBe('')
    expect(legacy.getCell(10).value).toBeNull()
    expect(legacy.getCell(11).value).toBeNull()
  })

  it('adds a Năng suất sheet with one row per (deck, work, stage) and the workbook\'s definition', async () => {
    const wb = await readBack(await buildReportWorkbook({
      ...BASE,
      decks: [{ ...DECK, events: [EFFORT_EVENT] }],
    }))
    const sheet = wb.getWorksheet('Năng suất')!
    expect((sheet.getRow(1).values as string[]).slice(1, 14)).toEqual([
      'Sàn', 'Công việc', 'Công đoạn', 'Số ngày có số liệu', 'Tổng Mhr', 'Tổng m²', 'Đơn vị',
      'Hiệu suất TB (Mhr/m²)', 'Mhr TB/ngày', 'Giờ hao phí (Mhr)',
      'm² còn lại', 'Mhr còn cần', 'Số ngày cần',
    ])
    expect(String(sheet.getRow(2).getCell(1).value)).toMatch(/trung bình cộng của hiệu suất từng ngày/)
    // One noun, the column's own.
    expect(String(sheet.getRow(2).getCell(1).value)).toMatch(/các công đoạn, không phải tổng: các công đoạn thi công song song/)
    const row = sheet.getRow(3)
    expect(row.getCell(1).value).toBe('Cellar Deck')
    expect(row.getCell(2).value).toBe('Sơn')
    expect(row.getCell(3).value).toBe('Blast + Coat 1')
    expect(row.getCell(4).value).toBe(1)
    expect(row.getCell(5).value).toBe(3.5)
    expect(row.getCell(6).value).toBe(500)
    expect(row.getCell(7).value).toBe('m²')
    expect(row.getCell(8).value).toBeCloseTo(0.007, 6)
    expect(row.getCell(8).numFmt).toBe('0.000')
    expect(row.getCell(9).value).toBe(3.5)
    expect(row.getCell(10).value).toBe(0.5)
    // 1.000 m² deck with one 500 m² bay at Blast + Coat 1: 500 m² left, at
    // 0,007 Mhr/m² that is 3,5 Mhr, and at 3,5 Mhr a day, one day.
    expect(row.getCell(11).value).toBe(500)
    expect(row.getCell(12).value).toBeCloseTo(3.5, 6)
    expect(row.getCell(13).value).toBe(1)
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
  })

  it('keeps the Năng suất sheet, with only the header and the note, when nothing was recorded', async () => {
    const wb = await readBack(await buildReportWorkbook({ ...BASE, decks: [{ ...DECK, events: [] }] }))
    const sheet = wb.getWorksheet('Năng suất')!
    expect(sheet.rowCount).toBe(2)
  })

  it('writes no "Chưa bắt đầu" row on Năng suất (Feedback Rv5, Q10)', async () => {
    // Asserted on the workbook read back, not on the rows handed to it: the
    // customer is handed this file, and a figure in it must not differ from
    // the Năng suất screen (RV5-32).
    const wb = await readBack(await buildReportWorkbook({
      ...BASE,
      decks: [{ ...DECK, events: [
        EFFORT_EVENT,
        { ...EFFORT_EVENT, id: 2, toStageName: null, at: '2026-08-21T10:00:00+00:00' },
      ] }],
    }))
    const sheet = wb.getWorksheet('Năng suất')!
    // Column 3 is Công đoạn; rowWhere returns 0 when no row matches.
    expect(rowWhere(sheet, 3, 'Chưa bắt đầu')).toBe(0)
    expect(rowWhere(sheet, 3, 'Blast + Coat 1')).toBeGreaterThan(0)
  })
})

describe('the crew productivity block on Năng suất (Feedback Rv5, item 6)', () => {
  const lead = (
    id: number, cellCode: string, cellAreaM2: number, at: string,
    leadName: string, workHours: number | null, wasteHours: number | null,
  ) => ({
    ...EVENT, id, cellCode, cellAreaM2, at, effort: { ...EMPTY_EFFORT, leadName, workHours, wasteHours },
  })

  /**
   * Two named leads and one update whose lead was left blank, spread over TWO
   * decks: the block is the project's, so Tổ 2's row can only appear if the
   * builder reads every deck's events rather than the one sheet it is on.
   */
  const MD = { id: 'd2', code: 'MD', name: 'Main Deck', totalAreaM2: 1000, cells: [] }
  const CREW: ReportInput = {
    ...BASE,
    decks: [
      {
        ...DECK,
        events: [
          lead(1, 'R1C1', 500, '2026-08-20T10:00:00+00:00', 'Tổ 1', 3.5, 0.5),
          lead(2, 'R1C2', 300, '2026-08-21T10:00:00+00:00', 'Tổ 1', 2.5, null),
          lead(4, 'R1C4', 100, '2026-08-23T10:00:00+00:00', '', null, null),
        ],
      },
      { deck: MD, zones: [], events: [lead(3, 'R1C3', 200, '2026-08-22T10:00:00+00:00', 'Tổ 2', null, 1)] },
    ],
  }

  it('lists each lead under the stage table, project-wide, and leaves the blank name out', async () => {
    const wb = await readBack(await buildReportWorkbook(CREW))
    const sheet = wb.getWorksheet('Năng suất')!

    // Below the stage table: the header, the note and one row per (deck, stage).
    const title = rowWhere(sheet, 1, 'Năng suất theo nhóm trưởng')
    expect(title).toBeGreaterThan(3)
    expect(sheet.getRow(title).getCell(1).font?.bold).toBe(true)

    const header = title + 1
    expect((sheet.getRow(header).values as string[]).slice(1, 7)).toEqual([
      'Nhóm trưởng', 'Lần cập nhật', 'Tổng Mhr', 'Tổng m²', 'Mhr/m²', 'Giờ hao phí',
    ])

    // Tổ 1: two updates on Cellar Deck, 3,5 + 2,5 Mhr over 500 + 300 m².
    const first = sheet.getRow(header + 1)
    expect(first.getCell(1).value).toBe('Tổ 1')
    expect(first.getCell(2).value).toBe(2)
    expect(first.getCell(3).value).toBe(6)
    expect(first.getCell(3).numFmt).toBe('0.0#')
    expect(first.getCell(4).value).toBe(800)
    expect(first.getCell(4).numFmt).toBe('#,##0.00')
    expect(first.getCell(5).value as number).toBeCloseTo(0.0075, 9)
    expect(first.getCell(5).numFmt).toBe('0.000')
    expect(first.getCell(6).value).toBe(0.5)
    expect(first.getCell(6).numFmt).toBe('0.0#')

    // Tổ 2 was recorded on the other deck. No hours, so the ratio is EMPTY, not
    // a zero that reads as work done for free -- as the stage rows treat theirs.
    const second = sheet.getRow(header + 2)
    expect(second.getCell(1).value).toBe('Tổ 2')
    expect(second.getCell(2).value).toBe(1)
    expect(second.getCell(3).value).toBe(0)
    expect(second.getCell(4).value).toBe(0)
    expect(second.getCell(5).value).toBeNull()
    expect(second.getCell(6).value).toBe(1)

    // The blank-name lead is left out, for the reason it is left out on screen
    // (RV5-09): it is a placeholder, not a nhóm trưởng. Two rows, not three.
    expect(sheet.rowCount).toBe(header + 2)
  })

  it('leaves hours booked against no coat out of the block (Feedback Rv5, RV5-35)', async () => {
    // RV5-32 kept the `Chưa bắt đầu` bucket off the stage table above by
    // filtering on the STAGE dimension. This block has no stage dimension, so
    // the same hours came straight back in -- and a figure in the workbook the
    // customer is handed must not differ from the screen's.
    const removal = {
      ...lead(5, 'R1C5', 400, '2026-08-24T10:00:00+00:00', 'Tổ 1', 4, 2),
      toStageName: null,
    }
    const wb = await readBack(await buildReportWorkbook({
      ...CREW,
      decks: [
        { ...CREW.decks[0], events: [...CREW.decks[0].events, removal] },
        CREW.decks[1],
      ],
    }))
    const sheet = wb.getWorksheet('Năng suất')!
    const header = rowWhere(sheet, 1, 'Năng suất theo nhóm trưởng') + 1

    const first = sheet.getRow(header + 1)
    expect(first.getCell(1).value).toBe('Tổ 1')
    expect(first.getCell(2).value).toBe(2)                        // two updates, not three
    expect(first.getCell(3).value).toBe(6)                        // Tổng Mhr, not 10
    expect(first.getCell(4).value).toBe(800)                      // Tổng m², not 1200
    expect(first.getCell(5).value as number).toBeCloseTo(0.0075, 9)
    expect(first.getCell(6).value).toBe(0.5)                      // Giờ hao phí, not 2,5
    // Still the two named crews, and no `Chưa bắt đầu` row above them either.
    expect(sheet.rowCount).toBe(header + 2)
    expect(rowWhere(sheet, 3, 'Chưa bắt đầu')).toBe(0)
  })

  it('dresses its own header row and leaves the stage table above untouched', async () => {
    const wb = await readBack(await buildReportWorkbook(CREW))
    const sheet = wb.getWorksheet('Năng suất')!
    const title = rowWhere(sheet, 1, 'Năng suất theo nhóm trưởng')
    expect(title).toBeGreaterThan(3)
    const header = title + 1

    // dressSheet tints by row NUMBER, so a second header needs naming explicitly.
    const cell = sheet.getRow(header).getCell(1)
    expect(cell.fill).toBeDefined()
    expect(cell.font?.bold).toBe(true)
    expect(cell.alignment?.horizontal).toBe('center')

    // The stage table is what the sheet is for; the freeze still pins its header.
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect((sheet.getRow(1).values as string[]).slice(1, 14)).toEqual([
      'Sàn', 'Công việc', 'Công đoạn', 'Số ngày có số liệu', 'Tổng Mhr', 'Tổng m²', 'Đơn vị',
      'Hiệu suất TB (Mhr/m²)', 'Mhr TB/ngày', 'Giờ hao phí (Mhr)',
      'm² còn lại', 'Mhr còn cần', 'Số ngày cần',
    ])
    expect(String(sheet.getRow(2).getCell(1).value)).toMatch(/trung bình cộng của hiệu suất từng ngày/)
    const stage = sheet.getRow(3)
    expect(stage.getCell(1).value).toBe('Cellar Deck')
    expect(stage.getCell(3).value).toBe('Blast + Coat 1')
    expect(stage.getCell(4).value).toBe(2)
    expect(stage.getCell(5).value).toBe(6)
    expect(stage.getCell(6).value).toBe(800)
  })
})

describe('a single-deck export', () => {
  it('omits the Overview sheet, keeping the deck and its plan', async () => {
    // The tablet exports the deck tab that is open (Feedback Rv1, item 6). A
    // one-row Overview would print that deck at 100% weight and call it the
    // project total, which is a number nobody should be handed.
    const wb = await readBack(await buildReportWorkbook({ ...BASE, scope: 'deck' }))
    expect(wb.worksheets.map((w) => w.name)).toEqual(['CD', 'Plan', 'Năng suất'])
  })

  it('keeps the Overview when the scope is the project, or unstated', async () => {
    const wb = await readBack(await buildReportWorkbook({ ...BASE, scope: 'project' }))
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Overview', 'CD', 'Plan', 'Năng suất'])
  })
})

describe('the work\'s quantity and unit in the workbook (RV6-37)', () => {
  const TONNES = { quantityLabel: 'Khối lượng', unit: 'tấn' }
  /** Sơn measured in tonnes: the one work over the one deck. */
  const SON_T: WorkModel = { ...SON, work: { ...SON.work, ...TONNES } }
  const TWO_UNITS: ReportInput = {
    ...BASE,
    works: [{ ...SON, work: { ...SON.work, weight: 0.6 } }, { ...TG, work: { ...TG.work, ...TONNES } }],
    decks: [{ ...DECK, events: [EVENT, { ...EVENT, id: 2, workName: 'Tháo giáo', toStageName: 'Tháo giáo lửng' }] }],
  }

  it('heads each Overview block with its work\'s quantity, and gives every deck row a unit', async () => {
    const wb = await readBack(await buildReportWorkbook({ ...BASE, works: [SON_T] }))
    const ov = wb.getWorksheet('Overview')!
    const title = rowWhere(ov, 1, /^Sơn/)
    const names = ov.getRow(title + 2).values as string[]
    expect(names.slice(1, 6)).toEqual(['Mã', 'Sàn', 'Tỉ trọng', 'Khối lượng (tấn)', 'Đơn vị'])
    expect((ov.getRow(title + 3).values as string[]).slice(6, 10)).toEqual(['tấn', '% Total Deck', 'tấn', '% Total Deck'])
    expect(ov.getRow(title + 4).getCell(4).value).toBe(1000)
    expect(ov.getRow(title + 4).getCell(4).numFmt).toBe('#,##0.00')
    expect(ov.getRow(title + 4).getCell(5).value).toBe('tấn')
  })

  it('labels the deck sheet in the one work\'s quantity and stamps each change with its unit', async () => {
    const wb = await readBack(await buildReportWorkbook({ ...BASE, works: [SON_T], decks: [{ ...DECK, events: [EVENT] }] }))
    const sheet = wb.getWorksheet('CD')!
    expect(sheet.getRow(2).getCell(1).value).toBe('Khối lượng sàn (tấn)')
    expect(sheet.getRow(2).getCell(2).value).toBe(1000)
    const spec = rowWhere(sheet, 1, 'Công việc')
    expect(sheet.getRow(spec + 2).getCell(1).value).toBe('tấn')
    const header = rowWhere(sheet, 1, 'Mã ô')
    expect((sheet.getRow(header).values as string[]).slice(1, 4)).toEqual(['Mã ô', 'Khối lượng (tấn)', 'Đơn vị'])
    expect(sheet.getRow(header + 1).getCell(2).value).toBe(500)
    expect(sheet.getRow(header + 1).getCell(3).value).toBe('tấn')
  })

  it('reads Số lượng on a deck whose works disagree, each change in its own work\'s unit', async () => {
    const wb = await readBack(await buildReportWorkbook(TWO_UNITS))
    const sheet = wb.getWorksheet('CD')!
    expect(sheet.getRow(2).getCell(1).value).toBe('Số lượng sàn')
    const header = rowWhere(sheet, 1, 'Mã ô')
    expect(sheet.getRow(header).getCell(2).value).toBe('Số lượng')
    expect(sheet.getRow(header + 1).getCell(3).value).toBe('m²')
    expect(sheet.getRow(header + 2).getCell(3).value).toBe('tấn')
  })

  it('writes each Plan row\'s unit as its work\'s, no longer a constant m²', async () => {
    const wb = await readBack(await buildReportWorkbook({ ...BASE, works: [SON_T] }))
    expect(wb.getWorksheet('Plan')!.getRow(2).getCell(5).value).toBe('tấn')
  })

  it('heads Năng suất in the shared unit and stamps each stage row with its work\'s', async () => {
    const wb = await readBack(await buildReportWorkbook({
      ...BASE, works: [SON_T],
      decks: [{ ...DECK, events: [{ ...EVENT, effort: { ...EMPTY_EFFORT, leadName: 'Tổ 1', workHours: 3.5 } }] }],
    }))
    const sheet = wb.getWorksheet('Năng suất')!
    expect((sheet.getRow(1).values as string[]).slice(6, 9)).toEqual(['Tổng tấn', 'Đơn vị', 'Hiệu suất TB (Mhr/tấn)'])
    expect(sheet.getRow(1).getCell(11).value).toBe('tấn còn lại')
    expect(String(sheet.getRow(2).getCell(1).value)).toMatch(/tấn trong ngày/)
    expect(sheet.getRow(3).getCell(7).value).toBe('tấn')
    const header = rowWhere(sheet, 1, 'Năng suất theo nhóm trưởng') + 1
    expect((sheet.getRow(header).values as string[]).slice(4, 6)).toEqual(['Tổng tấn', 'Mhr/tấn'])
    expect(sheet.getRow(header + 1).getCell(4).value).toBe(500)
  })

  it('refuses the crew sums across units: blank cells and a note row (RV6-36)', async () => {
    const wb = await readBack(await buildReportWorkbook({
      ...TWO_UNITS,
      decks: [{ ...DECK, events: TWO_UNITS.decks[0].events.map((ev) => ({
        ...ev, effort: { ...EMPTY_EFFORT, leadName: 'Tổ 1', workHours: 2 },
      })) }],
    }))
    const sheet = wb.getWorksheet('Năng suất')!
    expect((sheet.getRow(1).values as string[]).slice(6, 9)).toEqual(['Tổng số lượng', 'Đơn vị', 'Hiệu suất TB (Mhr/đơn vị)'])
    expect(sheet.getRow(1).getCell(11).value).toBe('Số lượng còn lại')
    // The stage rows are each one work's, so they keep their figures and name their unit.
    expect(sheet.getRow(3).getCell(6).value).toBe(500)
    expect(sheet.getRow(3).getCell(7).value).toBe('m²')
    expect(sheet.getRow(4).getCell(7).value).toBe('tấn')
    const header = rowWhere(sheet, 1, 'Năng suất theo nhóm trưởng') + 1
    expect((sheet.getRow(header).values as string[]).slice(1, 7)).toEqual([
      'Nhóm trưởng', 'Lần cập nhật', 'Tổng Mhr', 'Tổng số lượng', 'Mhr/đơn vị', 'Giờ hao phí',
    ])
    const crew = sheet.getRow(header + 1)
    expect(crew.getCell(1).value).toBe('Tổ 1')
    expect(crew.getCell(3).value).toBe(4)
    expect(crew.getCell(4).value).toBeNull()
    expect(crew.getCell(5).value).toBeNull()
    expect(sheet.getRow(header + 2).getCell(1).value).toBe('Các sàn dùng đơn vị khác nhau, không cộng được')
  })
})

describe('a deck of several drawings (R8-SAN-13)', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const layout = (id: string, seq: number, name: string, over: Partial<DeckLayout> = {}): DeckLayout => ({
    id, deckId: 'd5', seq, name, imagePath: `p1/d5/${id}.png`, imageW: 1000, imageH: 500,
    drawingName: null, drawingPage: null, totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, ...over,
  })
  const ONE_COAT = [{ id: 'k1', seq: 1, name: 'Sơn hoàn thiện', color: '#52c41a', weight: 1 }]
  const on = (c: Cell, layoutId: string): Cell => ({ ...c, layoutId })
  /** Linh: L1 1.000 (500 done, w 0,6), L2 1.000 (800 done, w 0,4) -> 62 %. */
  const HELI = {
    id: 'd5', code: 'HD', name: 'Helideck', totalAreaM2: 2000,
    layouts: [layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới', { qtyMode: 'manual' })],
    cells: [
      on(bay('a1', 'R1C1', 500, 'k1'), 'L1'), on(bay('a2', 'R1C2', 500, null), 'L1'),
      on(bay('b1', 'R1C1', 800, 'k1'), 'L2'), on(bay('b2', 'R1C2', 200, null), 'L2'),
    ],
  }
  const LINH: WorkModel = {
    work: work('w9', 1, 'Sơn', 'bays', 1),
    decks: [{ deck: HELI, stages: ONE_COAT, layoutStages: undefined, weight: 1, layoutWeights: new Map([['L1', 0.6], ['L2', 0.4]]) }],
  }
  const INPUT: ReportInput = {
    projectName: 'BB1', projectCode: 'BB1', works: [LINH],
    decks: [{
      deck: HELI, zones: [], areaSource: 'prorated',
      events: [{ ...EVENT, cellCode: 'R1C1', layoutId: 'L2', deckName: 'Helideck' }],
    }],
    images: {
      d5: {
        drawingPng: null, piePng: null,
        layouts: [
          { layoutId: 'L1', name: 'Mặt trên', drawingPng: PNG, piePng: PNG, drawingAspect: 0.5 },
          { layoutId: 'L2', name: 'Mặt dưới', drawingPng: PNG, piePng: PNG, drawingAspect: 0.5 },
        ],
      },
    },
  }
  const sheetOf = async () => (await readBack(await buildReportWorkbook(INPUT))).getWorksheet('HD')!

  it('shows the deck\'s weighted % on the Overview row and on the deck sheet', async () => {
    const wb = await readBack(await buildReportWorkbook(INPUT))
    const ov = wb.getWorksheet('Overview')!
    const row = rowWhere(ov, 2, 'Helideck')
    // Mã, Sàn, Tỉ trọng, quantity, Đơn vị, m², % Total Deck, % Progress.
    expect(ov.getRow(row).getCell(6).value).toBe(1300)
    expect(ov.getRow(row).getCell(8).value as number).toBeCloseTo(0.62, 12)
    const sheet = wb.getWorksheet('HD')!
    const progress = rowWhere(sheet, 1, '% Progress')
    expect(sheet.getRow(progress).getCell(2).value as number).toBeCloseTo(0.62, 12)
  })

  it('gives each layout a block titled with its name, its quantity, its weight and its own %', async () => {
    const sheet = await sheetOf()
    const top = rowWhere(sheet, 2, 'Mặt trên')
    const bottom = rowWhere(sheet, 2, 'Mặt dưới')
    expect(sheet.getRow(top).getCell(1).value).toBe('Bản vẽ')
    expect(bottom).toBeGreaterThan(top)
    expect(sheet.getRow(top + 1).getCell(2).value).toBe(1000)
    const weightRow = (from: number) => {
      for (let r = from; r <= sheet.rowCount; r += 1) if (sheet.getRow(r).getCell(3).value === 'Tỷ trọng bản vẽ') return r
      return 0
    }
    expect(sheet.getRow(weightRow(top)).getCell(4).value).toBe(0.6)
    expect(sheet.getRow(weightRow(top) + 4).getCell(2).value as number).toBeCloseTo(0.5, 12)
    expect(sheet.getRow(weightRow(bottom)).getCell(4).value).toBe(0.4)
    expect(sheet.getRow(weightRow(bottom) + 4).getCell(2).value as number).toBeCloseTo(0.8, 12)
  })

  it('captions «prorated» per layout block (area/even, not GS) and not on the deck', async () => {
    const sheet = await sheetOf()
    // Row 3 is the deck caption on a deck of one drawing; here it is not written.
    expect(sheet.getRow(3).getCell(1).value).toBeNull()
    const top = rowWhere(sheet, 2, 'Mặt trên')
    const bottom = rowWhere(sheet, 2, 'Mặt dưới')
    const notes = [] as number[]
    for (let r = 1; r <= sheet.rowCount; r += 1) if (sheet.getRow(r).getCell(1).value === 'Ghi chú') notes.push(r)
    expect(notes).toEqual([top + 2])
    expect(bottom).toBeGreaterThan(top + 2)
  })

  it('codes the history rows «<bản vẽ> · <mã ô>», in a column wide enough for them', async () => {
    const sheet = await sheetOf()
    const header = rowWhere(sheet, 1, 'Mã ô')
    expect(sheet.getRow(header + 1).getCell(1).value).toBe('Mặt dưới · R1C1')
    expect(sheet.getColumn(1).width).toBeGreaterThanOrEqual(22)
  })

  it('pictures each layout, drawing and pie, under a title naming it, clear of the history columns', async () => {
    const sheet = await sheetOf()
    const images = sheet.getImages()
    expect(images).toHaveLength(4)
    // Past Ghi chú (column N): the titles sit in column O, above each picture.
    for (const image of images) expect(image.range.tl.nativeCol).toBeGreaterThanOrEqual(14)
    const header = rowWhere(sheet, 1, 'Mã ô')
    const titles = [] as Array<[number, unknown]>
    for (let r = header; r <= sheet.rowCount; r += 1) {
      const v = sheet.getRow(r).getCell(15).value
      if (v !== null && v !== undefined) titles.push([r, v])
    }
    expect(titles.map(([, v]) => v)).toEqual(['Mặt trên', 'Mặt dưới'])
    const drawingRows = images.filter((i) => i.range.tl.nativeCol === 14).map((i) => i.range.tl.nativeRow)
    // Each picture starts on the row under its title (0-based anchor = 1-based title row).
    expect(drawingRows).toEqual(titles.map(([r]) => r))
    // The filter still ends at the history's last row, not at a title row.
    const filter = sheet.autoFilter as unknown
    const end = typeof filter === 'string' ? Number(/\d+$/.exec(filter)![0]) : (filter as { to: { row: number } }).to.row
    expect(end).toBe(header + 1)
  })
})

describe('a 5.0.0 deck of one drawing', () => {
  // The shape the loaders give every deck since 0063: one layout, the cells naming it.
  const ONE: DeckLayout = {
    id: 'L0', deckId: 'd1', seq: 1, name: 'Bản vẽ 1', imagePath: 'p1/d1/L0.png', imageW: 1000, imageH: 500,
    drawingName: null, drawingPage: null, totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  }
  const withLayout = <T extends { deck: { cells: Cell[] } }>(x: T) =>
    ({ ...x, deck: { ...x.deck, layouts: [ONE], cells: x.deck.cells.map((c) => ({ ...c, layoutId: 'L0' })) } })
  const SON_1: WorkModel = { ...SON, decks: SON.decks.map(withLayout) }
  const INPUT: ReportInput = {
    ...BASE, works: [SON_1],
    decks: [{ ...withLayout(DECK), areaSource: 'prorated', events: [{ ...EVENT, layoutId: 'L0' }] }],
  }

  it('writes the 4.1.0 deck sheet: the deck caption, bare codes, no layout block, the same %', async () => {
    const sheet = (await readBack(await buildReportWorkbook(INPUT))).getWorksheet('CD')!
    expect(String(sheet.getRow(3).getCell(2).value)).toMatch(/chia theo tỉ lệ/)
    expect(rowWhere(sheet, 1, 'Bản vẽ')).toBe(0)
    const header = rowWhere(sheet, 1, 'Mã ô')
    expect(sheet.getRow(header + 1).getCell(1).value).toBe('R1C1')
    expect(sheet.getRow(rowWhere(sheet, 1, '% Progress')).getCell(2).value as number).toBeCloseTo(0.5, 12)
    expect(sheet.getColumn(1).width).toBe(12)
  })
})
