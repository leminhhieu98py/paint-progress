import { describe, expect, it } from 'vitest'
import {
  dailyEffort, deckEffortTotals, effortCoverage, effortDayKey, efficiencySeries, hoursSeries,
  leadEfficiency, recordsWorkOnACoat, stageEfficiency, stageOrder, wasteReasonLabel, wasteReasons,
  WASTE_REASONS, type StageOrder,
} from './effort'
import { EMPTY_EFFORT, type DeckEvent, type Effort, type WorkModel } from './types'

let nextId = 1
const event = (over: Partial<Omit<DeckEvent, 'effort'>> & { effort?: Partial<Effort> } = {}): DeckEvent => ({
  id: nextId++,
  deckName: 'Sàn A',
  cellCode: 'R1C1',
  cellAreaM2: 100,
  workName: 'Sơn',
  toStageName: 'Lớp 1',
  at: '2026-09-04T03:00:00Z',
  byId: 'u1',
  note: '',
  reportNote: null,
  reportHidden: false,
  effortEditedAt: null,
  effortEditedByName: null,
  ...over,
  effort: { ...EMPTY_EFFORT, ...(over.effort ?? {}) },
})

/**
 * Linh's workbook, Lớp 1: five days of (Mhr, m²). One event per day carrying
 * the whole day's hours over a bay of the day's area, so the daily ratio is
 * exactly the workbook's column I.
 */
const WORKBOOK_LOP1 = [
  ['2026-08-31', 277, 220], ['2026-09-01', 287, 225], ['2026-09-02', 291, 250],
  ['2026-09-03', 293, 255], ['2026-09-04', 296, 255],
] as const
const lop1Events = WORKBOOK_LOP1.map(([day, hours, area]) =>
  event({ at: `${day}T03:00:00Z`, cellAreaM2: area, effort: { workHours: hours } }))

describe('effortDayKey', () => {
  it('buckets by the Vietnam calendar day, not UTC', () => {
    // 16:30Z is 23:30 in Vietnam: still the 4th. 17:30Z is 00:30 on the 5th.
    expect(effortDayKey('2026-09-04T16:30:00Z')).toBe('2026-09-04')
    expect(effortDayKey('2026-09-04T17:30:00Z')).toBe('2026-09-05')
  })

  it('accepts the +00:00 offset form PostgREST returns', () => {
    expect(effortDayKey('2026-09-04T17:30:00+00:00')).toBe('2026-09-05')
  })
})

describe('recordsWorkOnACoat', () => {
  it('holds where a coat does and nowhere else (Feedback Rv5, Q10)', () => {
    // Linh's rule: "Có công đoạn mới có giờ công". A bay sent back to nothing
    // carries no coat, so hours typed on it are a mis-entry, not work.
    expect(recordsWorkOnACoat(event({ toStageName: 'Lớp 1' }))).toBe(true)
    expect(recordsWorkOnACoat(event({ toStageName: null }))).toBe(false)
    // Every consumer passes it straight to Array#filter, so it has to read as
    // one: no second parameter it could take an index for.
    const kept = [event({ toStageName: 'Lớp 1' }), event({ toStageName: null })].filter(recordsWorkOnACoat)
    expect(kept.map((ev) => ev.toStageName)).toEqual(['Lớp 1'])
  })
})

describe('dailyEffort', () => {
  it('sums hours and the area they covered per (work, stage, day), and divides', () => {
    const rows = dailyEffort([
      event({ cellCode: 'R1C1', cellAreaM2: 100, effort: { workHours: 3 } }),
      event({ cellCode: 'R1C2', cellAreaM2: 50, effort: { workHours: 1.5 } }),
    ])
    expect(rows).toEqual([{
      workName: 'Sơn', stageName: 'Lớp 1', day: '2026-09-04',
      hours: 4.5, areaM2: 150, mhrPerM2: 0.03, wasteHours: 0, updates: 2,
    }])
  })

  it('counts an event without hours as an update and for waste, but not in the ratio', () => {
    const rows = dailyEffort([
      event({ cellAreaM2: 100, effort: { workHours: 2 } }),
      event({ cellCode: 'R1C2', cellAreaM2: 400, effort: { workHours: null, wasteHours: 1 } }),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ hours: 2, areaM2: 100, mhrPerM2: 0.02, wasteHours: 1, updates: 2 })
  })

  it('leaves the ratio null on a day with updates but no hours at all', () => {
    const rows = dailyEffort([event({ effort: { workHours: null } })])
    expect(rows[0]).toMatchObject({ hours: 0, areaM2: 0, mhrPerM2: null, updates: 1 })
  })

  it('splits days at Vietnam midnight and sorts by day', () => {
    const rows = dailyEffort([
      event({ at: '2026-09-04T17:30:00Z', effort: { workHours: 1 } }),
      event({ at: '2026-09-04T16:30:00Z', effort: { workHours: 2 } }),
    ])
    expect(rows.map((r) => [r.day, r.hours])).toEqual([['2026-09-04', 2], ['2026-09-05', 1]])
  })

  it('names a move back to not-started and a missing work', () => {
    const rows = dailyEffort([event({ toStageName: null, workName: null, effort: { workHours: 1 } })])
    expect(rows[0]).toMatchObject({ workName: '', stageName: 'Chưa bắt đầu' })
  })
})

describe('stageEfficiency', () => {
  const ORDER: StageOrder = new Map([['Sơn', ['Lớp 1', 'Lớp 2']]])

  it('reproduces the workbook: mean of daily ratios and mean daily hours, not total over total', () => {
    const [row] = stageEfficiency(dailyEffort(lop1Events), ORDER)
    expect(row.days).toBe(5)
    expect(row.totalHours).toBe(1444)
    expect(row.totalAreaM2).toBe(1205)
    // AVERAGEA(I4:I8) in the workbook.
    expect(row.avgMhrPerM2).toBeCloseTo(1.2016900772430186, 12)
    // AVERAGE(G4:G8).
    expect(row.avgHoursPerDay).toBeCloseTo(288.8, 12)
    // The figure it must NOT be.
    expect(row.avgMhrPerM2).not.toBeCloseTo(1444 / 1205, 3)
  })

  it('orders by work seq then stage seq, unknown stage names last', () => {
    const daily = dailyEffort([
      event({ toStageName: 'Lớp 2', effort: { workHours: 1 } }),
      event({ toStageName: 'Lớp cũ', effort: { workHours: 1 } }),
      event({ toStageName: 'Lớp 1', effort: { workHours: 1 } }),
      event({ workName: 'Tháo giáo', toStageName: 'Tháo', effort: { workHours: 1 } }),
    ])
    const order: StageOrder = new Map([['Sơn', ['Lớp 1', 'Lớp 2']], ['Tháo giáo', ['Tháo']]])
    expect(stageEfficiency(daily, order).map((r) => `${r.workName}/${r.stageName}`))
      .toEqual(['Sơn/Lớp 1', 'Sơn/Lớp 2', 'Sơn/Lớp cũ', 'Tháo giáo/Tháo'])
  })

  it('keeps a stage that only has waste, with null ratios and zero days', () => {
    const [row] = stageEfficiency(dailyEffort([event({ effort: { wasteHours: 2, wasteReason: 'Mưa' } })]), ORDER)
    expect(row).toMatchObject({ days: 0, totalHours: 0, avgMhrPerM2: null, avgHoursPerDay: null, wasteHours: 2 })
  })
})

describe('stageOrder', () => {
  it('lists each work\'s stage names by seq, once, works by seq', () => {
    const stage = (id: string, seq: number, name: string) => ({ id, seq, name, color: '#000', weight: 0.5 })
    const models: WorkModel[] = [
      {
        work: { id: 'w2', projectId: 'p', seq: 2, name: 'Tháo giáo', kind: 'bays', weight: 0.5, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²' },
        decks: [{ deck: { id: 'd', code: 'D', name: 'D', totalAreaM2: 1, cells: [] }, weight: 1, layoutStages: undefined, stages: [stage('t', 1, 'Tháo')] }],
      },
      {
        work: { id: 'w1', projectId: 'p', seq: 1, name: 'Sơn', kind: 'bays', weight: 0.5, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²' },
        decks: [
          { deck: { id: 'd', code: 'D', name: 'D', totalAreaM2: 1, cells: [] }, weight: 0.5, layoutStages: undefined, stages: [stage('s2', 2, 'Lớp 2'), stage('s1', 1, 'Lớp 1')] },
          { deck: { id: 'e', code: 'E', name: 'E', totalAreaM2: 1, cells: [] }, weight: 0.5, layoutStages: undefined, stages: [stage('s3', 1, 'Lớp 1'), stage('s4', 2, 'Lớp 3')] },
        ],
      },
    ]
    const order = stageOrder(models)
    expect([...order.keys()]).toEqual(['Sơn', 'Tháo giáo'])
    expect(order.get('Sơn')).toEqual(['Lớp 1', 'Lớp 2', 'Lớp 3'])
  })
})

describe('leadEfficiency', () => {
  it('groups by trimmed lead name, total over total, blank name kept as its own row', () => {
    const rows = leadEfficiency([
      event({ cellAreaM2: 100, effort: { leadName: 'Tổ 1 ', workHours: 10, wasteHours: 1 } }),
      event({ cellAreaM2: 100, effort: { leadName: 'Tổ 1', workHours: 5 } }),
      event({ cellAreaM2: 100, effort: { leadName: '', workHours: 2 } }),
      event({ cellAreaM2: 100, effort: { leadName: 'Tổ 2', workHours: null } }),
    ])
    expect(rows).toEqual([
      { leadName: 'Tổ 1', updates: 2, totalHours: 15, totalAreaM2: 200, mhrPerM2: 0.075, wasteHours: 1 },
      { leadName: '', updates: 1, totalHours: 2, totalAreaM2: 100, mhrPerM2: 0.02, wasteHours: 0 },
      { leadName: 'Tổ 2', updates: 1, totalHours: 0, totalAreaM2: 0, mhrPerM2: null, wasteHours: 0 },
    ])
  })
})

describe('wasteReasons', () => {
  it('sums lost hours per trimmed reason, most hours first, ignoring events without waste', () => {
    const rows = wasteReasons([
      event({ effort: { wasteHours: 1, wasteReason: 'Mưa ' } }),
      event({ effort: { wasteHours: 2.5, wasteReason: 'Chờ vật tư' } }),
      event({ effort: { wasteHours: 0.5, wasteReason: 'Mưa' } }),
      event({ effort: { wasteHours: 0, wasteReason: 'Nhầm' } }),
      event({ effort: { wasteHours: 1 } }),
    ])
    expect(rows).toEqual([
      { reason: 'Chờ vật tư', hours: 2.5, count: 1 },
      { reason: 'Mưa', hours: 1.5, count: 2 },
      { reason: '', hours: 1, count: 1 },
    ])
  })
})

describe('effortCoverage', () => {
  it('counts the events that carry hours against all of them', () => {
    expect(effortCoverage([
      event({ effort: { workHours: 1 } }), event({ effort: { workHours: 0 } }), event(),
    ])).toEqual({ withHours: 2, total: 3 })
  })
})

describe('series', () => {
  const daily = dailyEffort([
    event({ at: '2026-09-01T03:00:00Z', toStageName: 'Lớp 1', cellAreaM2: 100, effort: { workHours: 120, wasteHours: 3 } }),
    event({ at: '2026-09-01T03:00:00Z', toStageName: 'Lớp 2', cellAreaM2: 100, effort: { workHours: 110 } }),
    event({ at: '2026-09-02T03:00:00Z', toStageName: 'Lớp 1', cellAreaM2: 200, effort: { workHours: 220 } }),
    event({ at: '2026-09-03T03:00:00Z', toStageName: 'Lớp 1', effort: { wasteHours: 4, wasteReason: 'Mưa' } }),
  ])

  it('efficiencySeries: one point per day with a column per stage, skipping days without a ratio', () => {
    expect(efficiencySeries(daily)).toEqual([
      { day: '2026-09-01', 'Lớp 1': 1.2, 'Lớp 2': 1.1 },
      { day: '2026-09-02', 'Lớp 1': 1.1 },
    ])
  })

  it('hoursSeries: hours and lost hours per day, including a day that only lost hours', () => {
    expect(hoursSeries(daily)).toEqual([
      { day: '2026-09-01', hours: 230, wasteHours: 3 },
      { day: '2026-09-02', hours: 220, wasteHours: 0 },
      { day: '2026-09-03', hours: 0, wasteHours: 4 },
    ])
  })
})

describe('deckEffortTotals', () => {
  it('splits today from the whole history, in hours worked and hours lost', () => {
    const totals = deckEffortTotals([
      event({ at: '2026-09-05T02:00:00Z', effort: { workHours: 4, wasteHours: 1 } }),
      // 17:30Z is 00:30 the next day in Vietnam: tomorrow, not today.
      event({ at: '2026-09-05T17:30:00Z', effort: { workHours: 2 } }),
      event({ at: '2026-09-01T02:00:00Z', effort: { workHours: 10, wasteHours: 3 } }),
      event({ at: '2026-09-05T09:00:00Z', workName: 'Tháo giáo', effort: { workHours: 1.5 } }),
      // No hours recorded: contributes nothing to either total.
      event({ at: '2026-09-05T09:00:00Z' }),
    ], '2026-09-05')

    // Deck-wide: the Tháo giáo update counts too.
    expect(totals).toEqual({
      todayHours: 5.5, totalHours: 17.5, todayWasteHours: 1, totalWasteHours: 4,
    })
  })

  it('is all zeros for a deck nobody has recorded hours on', () => {
    expect(deckEffortTotals([event()], '2026-09-05')).toEqual({
      todayHours: 0, totalHours: 0, todayWasteHours: 0, totalWasteHours: 0,
    })
  })
})

describe('WASTE_REASONS', () => {
  it('is Linh\'s list, in her order, with her numbering', () => {
    // Feedback Rv4: "giữ nguyên số thứ tự và nội dung". The ends and the count
    // are asserted so a reordering or a dropped line fails here rather than
    // showing up as a reason nobody can pick.
    expect(WASTE_REASONS).toHaveLength(26)
    expect(WASTE_REASONS[0]).toEqual({ code: '1.1', text: 'Vận chuyển/Di chuyển' })
    expect(WASTE_REASONS[1]).toEqual({ code: '2.1', text: 'Vật tư về trễ, về không đồng bộ' })
    expect(WASTE_REASONS[WASTE_REASONS.length - 1]).toEqual({ code: '8.5', text: 'Cúp điện' })
    expect(WASTE_REASONS.map((r) => r.code)).toEqual([
      '1.1', '2.1', '2.2', '2.3', '2.4', '2.5',
      '3.1', '3.2', '3.3', '3.4', '3.5', '3.6',
      '4.1', '4.2', '4.3',
      '5.1', '5.2', '5.3', '5.4',
      '6.1', '7.1',
      '8.1', '8.2', '8.3', '8.4', '8.5',
    ])
  })

  it('gives every code exactly once', () => {
    expect(new Set(WASTE_REASONS.map((r) => r.code)).size).toBe(WASTE_REASONS.length)
  })

  it('records the code with the words, so the history keeps both', () => {
    expect(wasteReasonLabel(WASTE_REASONS[1])).toBe('2.1 Vật tư về trễ, về không đồng bộ')
  })
})

describe('step names as they were typed before 0065', () => {
  it.each([['a trailing space', 'Lớp 1 '], ['NFD', 'Lớp 1'.normalize('NFD')]])('is one step past %s', (_n, name) => {
    const daily = dailyEffort([event({ effort: { workHours: 10 } }), event({ toStageName: name, effort: { workHours: 30 } })])
    expect(daily).toMatchObject([{ stageName: 'Lớp 1', hours: 40, areaM2: 200 }])
  })

  it('ranks a step by its name however the list spells it', () => {
    const stage = (id: string, seq: number, name: string) => ({ id, seq, name, color: '#000', weight: 0.5 })
    const model: WorkModel = {
      work: { id: 'w1', projectId: 'p', seq: 1, name: 'Sơn', kind: 'bays', weight: 1, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²' },
      decks: [
        { deck: { id: 'd', code: 'D', name: 'D', totalAreaM2: 1, cells: [] }, weight: 0.5, layoutStages: undefined, stages: [stage('s1', 1, 'Phủ '), stage('s2', 2, 'Lót')] },
        { deck: { id: 'e', code: 'E', name: 'E', totalAreaM2: 1, cells: [] }, weight: 0.5, layoutStages: undefined, stages: [stage('s3', 1, 'Phủ'.normalize('NFD'))] },
      ],
    }
    expect(stageOrder([model]).get('Sơn')).toEqual(['Phủ', 'Lót'])
  })
})
