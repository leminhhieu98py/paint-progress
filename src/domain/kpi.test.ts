import { describe, expect, it } from 'vitest'
import {
  actualByDay,
  dailyPlanRate,
  kpiSeries,
  layoutPlanScope,
  planDays,
  planWindowDays,
  plannedAreaM2,
  remainingAreaOn,
  type DeckPlanScope,
  type KpiScopeStage,
  type StagePlan,
} from './kpi'
import { groupStages } from './layoutStages'
import { computeDeckProgress } from './progress'
import { EMPTY_EFFORT, type Cell, type Deck, type DeckEvent, type DeckLayout, type Effort, type Stage } from './types'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const plan = (over: Partial<StagePlan> = {}): StagePlan => ({
  stageId: 'coat1',
  workName: 'Sơn',
  stageName: 'Công đoạn 1',
  startDate: '2026-09-01',
  endDate: '2026-09-12',
  plannedAreaM2: null,
  ...over,
})

/**
 * The four rows of `KPI.xlsx`, verbatim: the areas in column G, the dates in
 * C and D. Every plan figure this suite asserts is the workbook's own, so the
 * app and Linh's file can be laid side by side.
 */
const WORKBOOK: Array<{ plan: StagePlan; area: number; days: number; rate: number }> = [
  { plan: plan({ stageId: 'coat1', stageName: 'Công đoạn 1', startDate: '2026-09-01', endDate: '2026-09-12', plannedAreaM2: 3300 }), area: 3300, days: 12, rate: 275 },
  { plan: plan({ stageId: 'coat2', stageName: 'Công đoạn 2', startDate: '2026-09-09', endDate: '2026-09-16', plannedAreaM2: 8000 }), area: 8000, days: 8, rate: 1000 },
  { plan: plan({ stageId: 'coat3', stageName: 'Công đoạn 3', startDate: '2026-09-16', endDate: '2026-09-21', plannedAreaM2: 16000 }), area: 16000, days: 6, rate: 16000 / 6 },
  { plan: plan({ stageId: 'coat4', stageName: 'Công đoạn 4', startDate: '2026-09-05', endDate: '2026-09-24', plannedAreaM2: 18000 }), area: 18000, days: 20, rate: 900 },
]

const COATS: Stage[] = [
  { id: 'coat1', seq: 1, name: 'Lớp 1', color: '#fadb14', weight: 0.4 },
  { id: 'coat2', seq: 2, name: 'Lớp 2', color: '#bfbfbf', weight: 0.3 },
  { id: 'coat3', seq: 3, name: 'Lớp 3', color: '#52c41a', weight: 0.3 },
]

const cell = (code: string, stageId: string | null, areaM2 = 250): Cell => ({
  id: code, code, x: 0, y: 0, w: 0, h: 0, areaM2, stageId,
})

/** Four bays of 250 m² on a 1000 m² deck, at whatever coats the test names. */
const deckAt = (at: Array<string | null>): Deck => ({
  id: 'd1', code: 'AD', name: 'Sàn A', totalAreaM2: 1000,
  cells: at.map((stageId, i) => cell(`R1C${i + 1}`, stageId)),
})

let nextId = 1
const event = (over: Partial<Omit<DeckEvent, 'effort'>> & { effort?: Partial<Effort> } = {}): DeckEvent => ({
  id: nextId++,
  deckName: 'Sàn A',
  cellCode: 'R1C1',
  cellAreaM2: 250,
  workName: 'Sơn',
  toStageName: 'Lớp 1',
  at: '2026-09-01T03:00:00Z',
  byId: 'u1',
  note: '',
  reportNote: null,
  reportHidden: false,
  effortEditedAt: null,
  effortEditedByName: null,
  ...over,
  effort: { ...EMPTY_EFFORT, ...(over.effort ?? {}) },
})

/** An event on `cellCode` into `stage` on the Vietnam day `day`. */
const moved = (cellCode: string, stage: string | null, day: string, over: Partial<DeckEvent> = {}) =>
  event({ cellCode, toStageName: stage, at: `${day}T03:00:00Z`, ...over })

const scope = (deck: Deck, events: DeckEvent[], stages = COATS): DeckPlanScope => ({
  workName: 'Sơn', deck, stages, events,
})

// ---------------------------------------------------------------------------
// Step 1 — the window
// ---------------------------------------------------------------------------

describe('planDays', () => {
  it('counts both ends: end - start + 1, as =D-C+1 in KPI.xlsx', () => {
    // RV5-22. The workbook's own four rows, so Số ngày on screen and Số ngày
    // in Linh's file are the same number.
    for (const row of WORKBOOK) {
      expect(planDays(row.plan)).toBe(row.days)
    }
  })

  it('counts a same-day window as one day, never zero', () => {
    // A coat planned to start and finish on one day is a real thing to type,
    // and a zero here would divide the area by nothing.
    expect(planDays(plan({ startDate: '2026-09-09', endDate: '2026-09-09' }))).toBe(1)
  })

  it('counts across a month boundary', () => {
    // 30 September plus 1 October: two days, not the -29 a naive
    // day-of-month subtraction gives.
    expect(planDays(plan({ startDate: '2026-09-30', endDate: '2026-10-01' }))).toBe(2)
    expect(planDays(plan({ startDate: '2026-08-25', endDate: '2026-09-05' }))).toBe(12)
  })

  it('counts across a year boundary and over a leap day', () => {
    expect(planDays(plan({ startDate: '2026-12-30', endDate: '2027-01-02' }))).toBe(4)
    // 2028 is a leap year: 28 Feb, 29 Feb, 1 Mar.
    expect(planDays(plan({ startDate: '2028-02-28', endDate: '2028-03-01' }))).toBe(3)
  })

  it('counts Sundays and holidays like any other day', () => {
    // RV5-22, Linh Q6: "Chia đúng đều không quan tâm chủ nhật hay lễ." There
    // is no working-day calendar here on purpose.
    // 2026-09-06 is a Sunday, and 2026-09-02 is Quốc khánh.
    expect(planDays(plan({ startDate: '2026-09-05', endDate: '2026-09-07' }))).toBe(3)
    expect(planDays(plan({ startDate: '2026-09-01', endDate: '2026-09-03' }))).toBe(3)
  })

  it('never returns less than one day, even for an inverted window', () => {
    // The DB check constraint and the entry screen both refuse end < start, so
    // this is unreachable through the app -- but a rate is a divisor, and a
    // zero or negative one would put Infinity on a customer-facing chart.
    expect(planDays(plan({ startDate: '2026-09-12', endDate: '2026-09-01' }))).toBe(1)
  })
})

describe('planWindowDays', () => {
  it('lists every calendar day of the window, inclusive and in order', () => {
    expect(planWindowDays(plan({ startDate: '2026-09-29', endDate: '2026-10-02' }))).toEqual([
      '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02',
    ])
  })

  it('lists exactly Số ngày days', () => {
    for (const row of WORKBOOK) {
      expect(planWindowDays(row.plan)).toHaveLength(row.days)
    }
  })
})

// ---------------------------------------------------------------------------
// Step 2 — the flat daily rate
// ---------------------------------------------------------------------------

describe('plannedAreaM2', () => {
  it('uses the admin override when there is one', () => {
    expect(plannedAreaM2(plan({ plannedAreaM2: 3300 }), 999)).toBe(3300)
  })

  it('falls back to the computed figure when the override is null', () => {
    // RV5-23, Linh Q5: "Diện tích sàn còn lại từ ngày bắt đầu hệ thống tự tính.
    // Tuy nhiên admin có quyền chỉnh sửa khi cần thiết."
    expect(plannedAreaM2(plan({ plannedAreaM2: null }), 1234.5)).toBe(1234.5)
  })

  it('treats a typed zero as an override, not as absent', () => {
    // 0 and null are different answers: 0 says "this coat plans no area", null
    // says "work it out for me". Reading 0 as absent would silently replace the
    // admin's deliberate zero with a computed number.
    expect(plannedAreaM2(plan({ plannedAreaM2: 0 }), 5000)).toBe(0)
  })
})

describe('dailyPlanRate', () => {
  it('spreads the area flat: =$G$n/$E$n', () => {
    // RV5-24 and the workbook's four rows.
    for (const row of WORKBOOK) {
      expect(dailyPlanRate(row.plan, 0)).toBeCloseTo(row.rate, 10)
    }
    // Named explicitly so a regression reads as a number, not as a loop.
    expect(dailyPlanRate(WORKBOOK[0].plan, 0)).toBe(275)
    expect(dailyPlanRate(WORKBOOK[1].plan, 0)).toBe(1000)
    expect(dailyPlanRate(WORKBOOK[3].plan, 0)).toBe(900)
  })

  it('divides the computed area when the admin typed no override', () => {
    expect(dailyPlanRate(plan({ startDate: '2026-09-01', endDate: '2026-09-10', plannedAreaM2: null }), 500)).toBe(50)
  })
})

// ---------------------------------------------------------------------------
// Step 3 — remaining area on a date
// ---------------------------------------------------------------------------

describe('remainingAreaOn', () => {
  const TODAY = '2026-09-09'

  it('reads the present from cell_states for a start date today or later', () => {
    // The same source every other percentage in the app divides by, so the KPI
    // screen cannot put a second, disagreeing "where the deck stands" on
    // screen. Asserted against computeDeckProgress itself rather than against
    // a hand-typed number, which is the whole point of the rule.
    const deck = deckAt(['coat3', 'coat2', 'coat1', null])
    const s = scope(deck, [])
    const progress = computeDeckProgress(deck, COATS)

    for (const sp of progress.stages) {
      expect(remainingAreaOn(s, sp.stage.seq, '2026-09-20', TODAY))
        .toBe(deck.totalAreaM2 - sp.cumulativeAreaM2)
    }
    // Spelled out: 750 m² is at coat 1 or past it, so 250 is left for coat 1.
    expect(remainingAreaOn(s, 1, '2026-09-20', TODAY)).toBe(250)
    expect(remainingAreaOn(s, 2, '2026-09-20', TODAY)).toBe(500)
    expect(remainingAreaOn(s, 3, '2026-09-20', TODAY)).toBe(750)
  })

  it('reads the present for a start date that is today itself', () => {
    const deck = deckAt(['coat1', null, null, null])
    expect(remainingAreaOn(scope(deck, []), 1, TODAY, TODAY)).toBe(750)
  })

  it('returns the whole deck for a past date before any event', () => {
    const deck = deckAt(['coat3', 'coat3', 'coat3', 'coat3'])
    const events = [moved('R1C1', 'Lớp 1', '2026-09-05')]
    expect(remainingAreaOn(scope(deck, events), 1, '2026-09-01', TODAY)).toBe(1000)
  })

  it('sees only the events at or before a past date', () => {
    const deck = deckAt(['coat2', 'coat1', null, null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02'),
      moved('R1C2', 'Lớp 1', '2026-09-06'),
    ]
    // On 09-04 only the first bay has moved: 250 done, 750 left.
    expect(remainingAreaOn(scope(deck, events), 1, '2026-09-04', TODAY)).toBe(750)
    // On 09-06 both have: the boundary day is included.
    expect(remainingAreaOn(scope(deck, events), 1, '2026-09-06', TODAY)).toBe(500)
  })

  it('counts a bay moved forward and then back at the lower coat', () => {
    const deck = deckAt(['coat1', null, null, null])
    const events = [
      moved('R1C1', 'Lớp 3', '2026-09-02'),
      moved('R1C1', 'Lớp 1', '2026-09-03'),
    ]
    const s = scope(deck, events)
    // As of 09-02 the bay was at coat 3, so nothing is left for coat 3 but
    // itself; as of 09-03 it is back at coat 1 and coats 2 and 3 are open again.
    expect(remainingAreaOn(s, 3, '2026-09-02', TODAY)).toBe(750)
    expect(remainingAreaOn(s, 3, '2026-09-03', TODAY)).toBe(1000)
    expect(remainingAreaOn(s, 1, '2026-09-03', TODAY)).toBe(750)
  })

  it('counts a bay returned to nothing as not started', () => {
    const deck = deckAt([null, null, null, null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02'),
      moved('R1C1', null, '2026-09-03'),
    ]
    const s = scope(deck, events)
    expect(remainingAreaOn(s, 1, '2026-09-02', TODAY)).toBe(750)
    expect(remainingAreaOn(s, 1, '2026-09-03', TODAY)).toBe(1000)
  })

  it('gives the same answer down both paths for one fixture', () => {
    // The test whose whole job is to catch the two sources drifting apart. The
    // events below are a COMPLETE history of the cell states beside them, so
    // reading the present and replaying the past must agree; `todayKey` is the
    // only thing that changes, and it is what picks the path.
    const deck = deckAt(['coat2', 'coat3', 'coat1', null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02'),
      moved('R1C1', 'Lớp 2', '2026-09-04'),
      moved('R1C2', 'Lớp 3', '2026-09-05'),
      moved('R1C3', 'Lớp 2', '2026-09-06'),
      moved('R1C3', 'Lớp 1', '2026-09-07'),
    ]
    const s = scope(deck, events)
    for (const seq of [1, 2, 3]) {
      const present = remainingAreaOn(s, seq, TODAY, TODAY)          // cell_states
      const replayed = remainingAreaOn(s, seq, TODAY, '2026-09-10')  // cell_events
      expect(replayed).toBe(present)
    }
    // And the figures themselves, so an agreeing pair of wrong answers fails.
    expect(remainingAreaOn(s, 1, TODAY, TODAY)).toBe(250)
    expect(remainingAreaOn(s, 2, TODAY, TODAY)).toBe(500)
    expect(remainingAreaOn(s, 3, TODAY, TODAY)).toBe(750)
  })

  it('ignores the events of another work on the same deck', () => {
    // Two works may carry identically-named coats on one deck (RV5-18). A
    // Tháo giáo event must not advance a Sơn plan.
    const deck = deckAt([null, null, null, null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02', { workName: 'Tháo giáo' }),
      moved('R1C2', 'Lớp 1', '2026-09-02'),
    ]
    expect(remainingAreaOn(scope(deck, events), 1, '2026-09-03', TODAY)).toBe(750)
  })

  it('treats an event naming a coat this work no longer has as not started', () => {
    // The documented limitation: events carry stage NAMES, so a coat renamed
    // after the fact cannot be matched. `stageSeqOf` answers 0 for a stage
    // that no longer exists, and so does this.
    const deck = deckAt([null, null, null, null])
    const events = [moved('R1C1', 'Lớp 1 (tên cũ)', '2026-09-02')]
    expect(remainingAreaOn(scope(deck, events), 1, '2026-09-03', TODAY)).toBe(1000)
  })

  it('takes the last event of a day when a bay moved twice on it', () => {
    const deck = deckAt([null, null, null, null])
    const events = [
      event({ id: 101, cellCode: 'R1C1', toStageName: 'Lớp 3', at: '2026-09-02T03:00:00Z' }),
      event({ id: 102, cellCode: 'R1C1', toStageName: 'Lớp 1', at: '2026-09-02T09:00:00Z' }),
    ]
    // The correction landed later the same day, so as of that day the bay is
    // at coat 1 and coat 3 is untouched.
    expect(remainingAreaOn(scope(deck, events), 3, '2026-09-02', TODAY)).toBe(1000)
    expect(remainingAreaOn(scope(deck, events), 1, '2026-09-02', TODAY)).toBe(750)
  })

  it('reads a Vietnam calendar day, not a UTC one', () => {
    // 18:00Z is 01:00 the next morning in Vietnam, so this event belongs to
    // 09-03 and is NOT yet visible on 09-02 (RV5-20's day key).
    const deck = deckAt([null, null, null, null])
    const events = [event({ cellCode: 'R1C1', toStageName: 'Lớp 1', at: '2026-09-02T18:00:00Z' })]
    const s = scope(deck, events)
    expect(remainingAreaOn(s, 1, '2026-09-02', TODAY)).toBe(1000)
    expect(remainingAreaOn(s, 1, '2026-09-03', TODAY)).toBe(750)
  })

  it('is not thrown off by events arriving out of order', () => {
    // listDeckEvents returns oldest first today; nothing in the type says so,
    // and a replay that trusted the array order would read the wrong coat.
    const deck = deckAt([null, null, null, null])
    const inOrder = [moved('R1C1', 'Lớp 1', '2026-09-02'), moved('R1C1', 'Lớp 3', '2026-09-04')]
    const s1 = scope(deck, inOrder)
    const s2 = scope(deck, [...inOrder].reverse())
    expect(remainingAreaOn(s2, 3, '2026-09-05', '2026-09-09'))
      .toBe(remainingAreaOn(s1, 3, '2026-09-05', '2026-09-09'))
    expect(remainingAreaOn(s2, 3, '2026-09-05', '2026-09-09')).toBe(750)
  })
})

// ---------------------------------------------------------------------------
// Step 4 — actual m² per day
// ---------------------------------------------------------------------------

describe('actualByDay', () => {
  const rows = (s: DeckPlanScope) =>
    actualByDay(s).map((r) => ({ stageName: r.stageName, day: r.day, areaM2: r.areaM2 }))

  it('counts one update on the day it was recorded', () => {
    const deck = deckAt(['coat1', null, null, null])
    expect(rows(scope(deck, [moved('R1C1', 'Lớp 1', '2026-09-02')]))).toEqual([
      { stageName: 'Lớp 1', day: '2026-09-02', areaM2: 250 },
    ])
  })

  it('moves the area to the later of two updates into the same coat', () => {
    // RV5-25, Linh Q7: "Tính theo m2 ghi nhận. Tuy nhiên nếu sửa lại thì ghi
    // nhận theo lần cập nhật sau." The earlier day contributes nothing at all
    // -- it is not halved, and it is not left behind.
    const deck = deckAt(['coat1', null, null, null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02'),
      moved('R1C1', 'Lớp 1', '2026-09-05'),
    ]
    expect(rows(scope(deck, events))).toEqual([
      { stageName: 'Lớp 1', day: '2026-09-05', areaM2: 250 },
    ])
  })

  it('counts a bay moved through three coats once per coat, on its own day', () => {
    const deck = deckAt(['coat3', null, null, null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02'),
      moved('R1C1', 'Lớp 2', '2026-09-03'),
      moved('R1C1', 'Lớp 3', '2026-09-04'),
    ]
    expect(rows(scope(deck, events))).toEqual([
      { stageName: 'Lớp 1', day: '2026-09-02', areaM2: 250 },
      { stageName: 'Lớp 2', day: '2026-09-03', areaM2: 250 },
      { stageName: 'Lớp 3', day: '2026-09-04', areaM2: 250 },
    ])
  })

  it('drops a bay rolled back below a coat from that coat entirely', () => {
    // The bay is at coat 1 now, so coats 2 and 3 are not done and their area
    // is not on the chart -- on any day, including the one it was recorded on.
    const deck = deckAt(['coat1', null, null, null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02'),
      moved('R1C1', 'Lớp 3', '2026-09-03'),
      moved('R1C1', 'Lớp 1', '2026-09-06'),
    ]
    expect(rows(scope(deck, events))).toEqual([
      { stageName: 'Lớp 1', day: '2026-09-06', areaM2: 250 },
    ])
  })

  it('counts a bay that jumped straight to coat 3 for coats 1 and 2 as well', () => {
    // Without this the Actual S-curve for the early coats reads below the deck
    // percentage the same screen shows: progress is cumulative here, so a bay
    // at coat 3 has completed coats 1 and 2 whether or not anyone ticked them.
    const deck = deckAt(['coat3', null, null, null])
    expect(rows(scope(deck, [moved('R1C1', 'Lớp 3', '2026-09-04')]))).toEqual([
      { stageName: 'Lớp 1', day: '2026-09-04', areaM2: 250 },
      { stageName: 'Lớp 2', day: '2026-09-04', areaM2: 250 },
      { stageName: 'Lớp 3', day: '2026-09-04', areaM2: 250 },
    ])
  })

  it('books an implicitly-reached coat on the earliest day the bay passed it', () => {
    // The bay was already at or past coat 2 from 09-03; the later jump to
    // coat 3 did not re-do coat 2, so coat 2's area belongs to 09-03.
    const deck = deckAt(['coat3', null, null, null])
    const events = [
      moved('R1C1', 'Lớp 2', '2026-09-03'),
      moved('R1C1', 'Lớp 3', '2026-09-07'),
    ]
    expect(rows(scope(deck, events))).toEqual([
      { stageName: 'Lớp 1', day: '2026-09-03', areaM2: 250 },
      { stageName: 'Lớp 2', day: '2026-09-03', areaM2: 250 },
      { stageName: 'Lớp 3', day: '2026-09-07', areaM2: 250 },
    ])
  })

  it('counts an event with no coat nowhere', () => {
    const deck = deckAt([null, null, null, null])
    expect(rows(scope(deck, [moved('R1C1', null, '2026-09-04')]))).toEqual([])
  })

  it('ignores a bay whose cell is gone', () => {
    // Events outlive their cell (cell_events keeps a name snapshot). A deleted
    // bay's area is no longer part of the deck, so it is not done either.
    const deck = deckAt([null, null, null, null])
    expect(rows(scope(deck, [moved('R9C9', 'Lớp 1', '2026-09-04')]))).toEqual([])
  })

  it('ignores the events of another work', () => {
    const deck = deckAt(['coat1', null, null, null])
    const events = [moved('R1C1', 'Lớp 1', '2026-09-02', { workName: 'Tháo giáo' })]
    expect(rows(scope(deck, events))).toEqual([])
  })

  it('sums the bays that share a coat and a day, and sorts by day then seq', () => {
    const deck = deckAt(['coat1', 'coat2', null, null])
    const events = [
      moved('R1C2', 'Lớp 2', '2026-09-03'),
      moved('R1C1', 'Lớp 1', '2026-09-03'),
    ]
    expect(rows(scope(deck, events))).toEqual([
      // Both bays reached coat 1 on 09-03: 500 m².
      { stageName: 'Lớp 1', day: '2026-09-03', areaM2: 500 },
      { stageName: 'Lớp 2', day: '2026-09-03', areaM2: 250 },
    ])
  })

  it('uses the bay area the deck carries now, not the one on the event', () => {
    // A re-meshed deck changes a bay's m². The current figure is the one every
    // other percentage on the screen divides by, and using it is what makes the
    // invariant in the next test hold.
    const deck = deckAt(['coat1', null, null, null])
    const events = [moved('R1C1', 'Lớp 1', '2026-09-02', { cellAreaM2: 999 })]
    expect(rows(scope(deck, events))).toEqual([
      { stageName: 'Lớp 1', day: '2026-09-02', areaM2: 250 },
    ])
  })

  it("totals each coat to exactly that coat's cumulative area", () => {
    // The invariant that ties Actual to the rest of the product: summed over
    // every day, a coat's actual m² is the cumulative area computeDeckProgress
    // reports for it. If these two ever disagree, the KPI screen and the deck
    // percentage beside it are telling the customer different things.
    const deck = deckAt(['coat3', 'coat2', 'coat1', null])
    const events = [
      moved('R1C1', 'Lớp 1', '2026-09-02'),
      moved('R1C1', 'Lớp 3', '2026-09-05'),
      moved('R1C2', 'Lớp 2', '2026-09-03'),
      moved('R1C3', 'Lớp 1', '2026-09-06'),
    ]
    const actual = actualByDay(scope(deck, events))
    const progress = computeDeckProgress(deck, COATS)
    for (const sp of progress.stages) {
      const total = actual
        .filter((r) => r.stageId === sp.stage.id)
        .reduce((sum, r) => sum + r.areaM2, 0)
      expect(total).toBeCloseTo(sp.cumulativeAreaM2, 10)
    }
    // 750 at coat 1, 500 at coat 2, 250 at coat 3.
    expect(progress.stages.map((sp) => sp.cumulativeAreaM2)).toEqual([750, 500, 250])
  })

  it('carries the coat id so a plan row can be matched exactly', () => {
    // stage_plans is keyed on stage_id; matching by name would fuse two works'
    // identically-named coats.
    const deck = deckAt(['coat2', null, null, null])
    expect(actualByDay(scope(deck, [moved('R1C1', 'Lớp 2', '2026-09-02')])).map((r) => r.stageId))
      .toEqual(['coat1', 'coat2'])
  })
})

// ---------------------------------------------------------------------------
// Step 5 — the assembled series
// ---------------------------------------------------------------------------

/** The workbook's four coats with no actual, as `kpiSeries` takes them. */
const workbookScope = (): KpiScopeStage[] =>
  WORKBOOK.map((row) => ({ plan: row.plan, computedAreaM2: 0, actual: [] }))

/**
 * Well after every date the fixtures above use (the latest is 2026-09-30), so
 * passing it as `todayKey` leaves every existing assertion in this describe
 * block unaffected -- RV6-09's cutoff is exercised in its own block below.
 */
const TODAY = '2026-12-31'

describe('kpiSeries', () => {
  const dayOf = (series: ReturnType<typeof kpiSeries>, day: string) =>
    series.find((d) => d.day === day)!

  it("reproduces the workbook's summed plan per day", () => {
    // Row 6 of KPI.xlsx, `Total KPI (m2/day)`, column by column.
    const series = kpiSeries(workbookScope(), TODAY)
    const expected: Array<[string[], number]> = [
      [['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04'], 275],
      [['2026-09-05', '2026-09-06', '2026-09-07', '2026-09-08'], 1175],
      [['2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12'], 2175],
      [['2026-09-13', '2026-09-14', '2026-09-15'], 1900],
      [['2026-09-16'], 900 + 1000 + 16000 / 6],
      [['2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20', '2026-09-21'], 900 + 16000 / 6],
      [['2026-09-22', '2026-09-23', '2026-09-24'], 900],
    ]
    for (const [days, planM2] of expected) {
      for (const day of days) {
        expect(dayOf(series, day).planM2).toBeCloseTo(planM2, 10)
      }
    }
    // 4566.666… and 3566.666… as the workbook prints them, spelled out.
    expect(dayOf(series, '2026-09-16').planM2).toBeCloseTo(4566.666666666666, 9)
    expect(dayOf(series, '2026-09-17').planM2).toBeCloseTo(3566.6666666666665, 9)
  })

  it('spans the whole range the windows cover, in order', () => {
    // The workbook's four windows happen to be contiguous end to end, so its
    // own columns run 01/09 to 24/09 with nothing missing (RV5-37).
    const series = kpiSeries(workbookScope(), TODAY)
    expect(series).toHaveLength(24)
    expect(series[0].day).toBe('2026-09-01')
    expect(series[23].day).toBe('2026-09-24')
    expect([...series].sort((a, b) => a.day.localeCompare(b.day)).map((d) => d.day))
      .toEqual(series.map((d) => d.day))
  })

  it('totals the planned area to $G$6 and reaches a full share on the last day', () => {
    const series = kpiSeries(workbookScope(), TODAY)
    expect(series.reduce((sum, d) => sum + d.planM2, 0)).toBeCloseTo(45300, 6)
    // The workbook's own last cumulative share is 1.0000000000000002; neither
    // it nor this is exactly 1, because 16000/6 does not divide evenly.
    expect(series[23].planCumShare).toBeCloseTo(1, 12)
  })

  it('divides both curves by the same denominator, the scope total', () => {
    // RV5-26: `$G$6` for plan and for actual alike. Row 8 of the workbook is
    // the daily share and row 9 its running total.
    const series = kpiSeries(workbookScope(), TODAY)
    expect(dayOf(series, '2026-09-01').planCumShare).toBeCloseTo(275 / 45300, 12)
    expect(dayOf(series, '2026-09-02').planCumShare).toBeCloseTo(550 / 45300, 12)
    expect(dayOf(series, '2026-09-04').planCumShare).toBeCloseTo(1100 / 45300, 12)
    expect(dayOf(series, '2026-09-08').planCumShare).toBeCloseTo(5800 / 45300, 12)
  })

  it('runs the actual curve against the planned total, not against itself', () => {
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-01', endDate: '2026-09-04', plannedAreaM2: 400 }),
      computedAreaM2: 0,
      actual: [
        { stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-01', areaM2: 100 },
        { stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-03', areaM2: 60 },
      ],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.map((d) => d.actualM2)).toEqual([100, 0, 60, 0])
    expect(series.map((d) => d.planM2)).toEqual([100, 100, 100, 100])
    expect(series.map((d) => d.actualCumShare)).toEqual([0.25, 0.25, 0.4, 0.4])
    expect(series.map((d) => d.planCumShare)).toEqual([0.25, 0.5, 0.75, 1])
  })

  it('counts a day that carries actual after the window has ended', () => {
    // Overrun is work done and the chart has to show it: there is no upper
    // bound (RV5-36). Area recorded BEFORE the window is the opposite case --
    // it is already netted out of the planned area, and it is asserted below.
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-02', endDate: '2026-09-03', plannedAreaM2: 200 }),
      computedAreaM2: 0,
      actual: [
        { stageId: 'coat1', stageName: 'Lớp 1', day: '2026-08-31', areaM2: 50 },
        { stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-05', areaM2: 30 },
      ],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.some((d) => d.day === '2026-08-31')).toBe(false)
    expect(dayOf(series, '2026-09-05').actualM2).toBe(30)
    expect(dayOf(series, '2026-09-05').planM2).toBe(0)
    expect(series[series.length - 1].actualCumShare).toBeCloseTo(30 / 200, 12)
  })

  it('lets the actual share pass 1 rather than clamping it', () => {
    // The workbook does not clamp, and a clamped curve hides being ahead --
    // which is the one piece of good news this chart can carry.
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-01', endDate: '2026-09-02', plannedAreaM2: 100 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-01', areaM2: 150 }],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series[0].actualCumShare).toBe(1.5)
    expect(series[1].actualCumShare).toBe(1.5)
  })

  it('returns an empty series for an empty scope rather than dividing by zero', () => {
    expect(kpiSeries([], TODAY)).toEqual([])
  })

  it('reports zero shares rather than NaN when the scope plans no area at all', () => {
    // Four coats all overridden to 0 m² is a legal state (0 is an override,
    // not an absence), and 0/0 on a chart axis renders as nothing at all.
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-01', endDate: '2026-09-02', plannedAreaM2: 0 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-01', areaM2: 40 }],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.map((d) => d.planM2)).toEqual([0, 0])
    expect(series.map((d) => d.actualM2)).toEqual([40, 0])
    expect(series.every((d) => Number.isFinite(d.planCumShare))).toBe(true)
    expect(series.map((d) => d.planCumShare)).toEqual([0, 0])
    expect(series.map((d) => d.actualCumShare)).toEqual([0, 0])
  })

  it('sums the plan of two coats that share a day', () => {
    const entries: KpiScopeStage[] = [
      { plan: plan({ stageId: 'a', startDate: '2026-09-01', endDate: '2026-09-02', plannedAreaM2: 200 }), computedAreaM2: 0, actual: [] },
      { plan: plan({ stageId: 'b', startDate: '2026-09-02', endDate: '2026-09-02', plannedAreaM2: 50 }), computedAreaM2: 0, actual: [] },
    ]
    expect(kpiSeries(entries, TODAY).map((d) => [d.day, d.planM2])).toEqual([
      ['2026-09-01', 100],
      ['2026-09-02', 150],
    ])
  })

  it('uses the computed area for a coat the admin left blank', () => {
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-01', endDate: '2026-09-02', plannedAreaM2: null }),
      computedAreaM2: 600,
      actual: [],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.map((d) => d.planM2)).toEqual([300, 300])
    expect(series[1].planCumShare).toBe(1)
  })

  // -------------------------------------------------------------------------
  // RV5-36 — Actual belongs to the plan window
  // -------------------------------------------------------------------------

  it('leaves area recorded before the start date out of every day and every total', () => {
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-10', endDate: '2026-09-12', plannedAreaM2: 300 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-09', areaM2: 500 }],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.some((d) => d.day === '2026-09-09')).toBe(false)
    expect(series.map((d) => d.actualM2)).toEqual([0, 0, 0])
    expect(series.map((d) => d.actualCumShare)).toEqual([0, 0, 0])
  })

  it('counts area recorded ON the start date', () => {
    // The boundary is inclusive: `start_date` is the first day of the window,
    // and the planned area is what remains AT the beginning of it.
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-10', endDate: '2026-09-12', plannedAreaM2: 300 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-10', areaM2: 150 }],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.map((d) => d.actualM2)).toEqual([150, 0, 0])
    expect(series.map((d) => d.actualCumShare)).toEqual([0.5, 0.5, 0.5])
  })

  it('counts area recorded after the end date, with no upper bound at all', () => {
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-10', endDate: '2026-09-11', plannedAreaM2: 200 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-30', areaM2: 600 }],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(dayOf(series, '2026-09-30').actualM2).toBe(600)
    expect(series[series.length - 1].actualCumShare).toBe(3)
  })

  it('reports a zero actual share when every bay was recorded before the window', () => {
    // Not 327%. RV5-23 defines the planned area as what REMAINS on the start
    // date, so earlier work is already netted out of the denominator; counting
    // it in the numerator too compares two different things.
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-10', endDate: '2026-09-14', plannedAreaM2: 1000 }),
      computedAreaM2: 0,
      actual: [
        { stageId: 'coat1', stageName: 'Lớp 1', day: '2026-08-26', areaM2: 2300 },
        { stageId: 'coat1', stageName: 'Lớp 1', day: '2026-08-28', areaM2: 1600 },
      ],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.every((d) => d.actualM2 === 0)).toBe(true)
    expect(series.every((d) => d.actualCumShare === 0)).toBe(true)
  })

  it('clamps each coat against its OWN start date, not the scope\'s earliest', () => {
    // Two coats, two windows. A single date across the scope would let the
    // later coat count work done while only the earlier one had started.
    const entries: KpiScopeStage[] = [
      {
        plan: plan({ stageId: 'a', startDate: '2026-09-01', endDate: '2026-09-02', plannedAreaM2: 100 }),
        computedAreaM2: 0,
        actual: [{ stageId: 'a', stageName: 'Lớp 1', day: '2026-09-01', areaM2: 40 }],
      },
      {
        plan: plan({ stageId: 'b', startDate: '2026-09-05', endDate: '2026-09-06', plannedAreaM2: 100 }),
        computedAreaM2: 0,
        actual: [{ stageId: 'b', stageName: 'Lớp 2', day: '2026-09-01', areaM2: 70 }],
      },
    ]
    const series = kpiSeries(entries, TODAY)
    expect(dayOf(series, '2026-09-01').actualM2).toBe(40)
    expect(series.reduce((sum, d) => sum + (d.actualM2 ?? 0), 0)).toBe(40)
  })

  it('does not read 327% for the dev case: Main Deck · Blast + Coat 1, 10/09-20/09', () => {
    // The chart the owner saw: planned area 1.230,11 m² (5.258,00 − 4.027,89,
    // correctly the coat's remaining area), and the whole 4.027,89 m² recorded
    // in August drawn as Actual bars on 26/08 and 28/08 -- a right axis to
    // 340% and a cumulative line pegged at the top from 28/08.
    const dev = (day: string): KpiScopeStage[] => [{
      plan: plan({
        stageId: 'coat1', stageName: 'Blast + Coat 1',
        startDate: '2026-09-10', endDate: '2026-09-20', plannedAreaM2: 1230.11,
      }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Blast + Coat 1', day, areaM2: 4027.89 }],
    }]

    const august = kpiSeries(dev('2026-08-28'), TODAY)
    expect(august.every((d) => d.actualM2 === 0)).toBe(true)
    expect(august[august.length - 1].actualCumShare).toBe(0)

    // The same two figures, the work recorded inside the window: 327% is a
    // real answer here, and only here.
    const inWindow = kpiSeries(dev('2026-09-12'), TODAY)
    expect(dayOf(inWindow, '2026-09-12').actualM2).toBe(4027.89)
    expect(inWindow[inWindow.length - 1].actualCumShare).toBeCloseTo(4027.89 / 1230.11, 12)
  })

  // -------------------------------------------------------------------------
  // RV5-37 — a contiguous day axis
  // -------------------------------------------------------------------------

  it('fills in the days between two windows that do not meet', () => {
    // On dev the axis ran 26/08, 28/08, 29/08, 30/08 and then jumped straight
    // to 10/09, because it was the union of the days something happened on.
    const entries: KpiScopeStage[] = [
      { plan: plan({ stageId: 'a', startDate: '2026-09-01', endDate: '2026-09-02', plannedAreaM2: 200 }), computedAreaM2: 0, actual: [] },
      { plan: plan({ stageId: 'b', startDate: '2026-09-12', endDate: '2026-09-13', plannedAreaM2: 200 }), computedAreaM2: 0, actual: [] },
    ]
    const series = kpiSeries(entries, TODAY)
    expect(series).toHaveLength(13)
    expect(series[0].day).toBe('2026-09-01')
    expect(series[12].day).toBe('2026-09-13')

    // The nine-day hole is there, plotting zero, and the S-curve stays flat
    // across it rather than drawing a straight line over the gap.
    const hole = [
      '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06', '2026-09-07',
      '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11',
    ]
    for (const day of hole) {
      expect(dayOf(series, day).planM2).toBe(0)
      expect(dayOf(series, day).actualM2).toBe(0)
      expect(dayOf(series, day).planCumShare).toBe(0.5)
    }
  })

  it('extends the range to the last day carrying actual', () => {
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-10', endDate: '2026-09-11', plannedAreaM2: 100 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-15', areaM2: 30 }],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.map((d) => d.day)).toEqual([
      '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13', '2026-09-14', '2026-09-15',
    ])
    expect(dayOf(series, '2026-09-13').actualM2).toBe(0)
    expect(series[5].actualM2).toBe(30)
  })

  it('starts at the earliest start date in scope, whatever order the coats arrive in', () => {
    const entries: KpiScopeStage[] = [
      { plan: plan({ stageId: 'a', startDate: '2026-09-08', endDate: '2026-09-09', plannedAreaM2: 100 }), computedAreaM2: 0, actual: [] },
      { plan: plan({ stageId: 'b', startDate: '2026-09-04', endDate: '2026-09-05', plannedAreaM2: 100 }), computedAreaM2: 0, actual: [] },
    ]
    const series = kpiSeries(entries, TODAY)
    expect(series[0].day).toBe('2026-09-04')
    expect(series[series.length - 1].day).toBe('2026-09-09')
  })

  it('keeps Sundays on the axis, the way the plan counts them', () => {
    // Linh, Q6: "Chia đúng đều không quan tâm chủ nhật hay lễ". 06/09/2026 is
    // a Sunday, and it carries its share of the flat rate like any other day.
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-04', endDate: '2026-09-08', plannedAreaM2: 500 }),
      computedAreaM2: 0,
      actual: [],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(new Date('2026-09-06T12:00:00Z').getUTCDay()).toBe(0)
    expect(series.map((d) => d.day)).toContain('2026-09-06')
    expect(dayOf(series, '2026-09-06').planM2).toBe(100)
  })

  it('leaves a coat with no plan row out of both series', () => {
    // RV5-37's last paragraph: no start date means nothing to measure against.
    // `KpiScopeStage` requires a plan, so such a coat has no entry at all --
    // KpiScreen drops it when it assembles the scope, and this pins the
    // consequence: it is on neither series and it does not widen the axis.
    const entries: KpiScopeStage[] = [{
      plan: plan({ stageId: 'a', startDate: '2026-09-10', endDate: '2026-09-11', plannedAreaM2: 100 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'a', stageName: 'Lớp 1', day: '2026-09-10', areaM2: 100 }],
    }]
    const series = kpiSeries(entries, TODAY)
    expect(series.map((d) => d.day)).toEqual(['2026-09-10', '2026-09-11'])
    expect(series.reduce((sum, d) => sum + (d.actualM2 ?? 0), 0)).toBe(100)
  })

  // -------------------------------------------------------------------------
  // RV6-09 — cumulative actual stops today
  // -------------------------------------------------------------------------

  it('nulls actualM2 and actualCumShare for every day after todayKey', () => {
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-01', endDate: '2026-09-05', plannedAreaM2: 500 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-01', areaM2: 100 }],
    }]
    const series = kpiSeries(entries, '2026-09-02')
    // Up to and including today: numbers, the RV5-36 clamp untouched.
    expect(dayOf(series, '2026-09-01').actualM2).toBe(100)
    expect(dayOf(series, '2026-09-01').actualCumShare).toBe(0.2)
    expect(dayOf(series, '2026-09-02').actualM2).toBe(0)
    expect(dayOf(series, '2026-09-02').actualCumShare).toBe(0.2)
    // After today: null, not zero -- a real "we don't know yet", not "nothing
    // happened".
    expect(dayOf(series, '2026-09-03').actualM2).toBeNull()
    expect(dayOf(series, '2026-09-03').actualCumShare).toBeNull()
    expect(dayOf(series, '2026-09-04').actualM2).toBeNull()
    expect(dayOf(series, '2026-09-05').actualM2).toBeNull()
    // Plan is unaffected: it legitimately extends into the future.
    expect(series.map((d) => d.planM2)).toEqual([100, 100, 100, 100, 100])
  })

  it('keeps a day exactly at todayKey numeric when it carries a recorded actual', () => {
    const entries: KpiScopeStage[] = [{
      plan: plan({ startDate: '2026-09-01', endDate: '2026-09-03', plannedAreaM2: 300 }),
      computedAreaM2: 0,
      actual: [{ stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-02', areaM2: 60 }],
    }]
    const series = kpiSeries(entries, '2026-09-02')
    expect(dayOf(series, '2026-09-02').actualM2).toBe(60)
    expect(dayOf(series, '2026-09-02').actualCumShare).toBe(0.2)
    expect(dayOf(series, '2026-09-03').actualM2).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 5.0.0 — a deck of several drawings: the plan is per (coat, layout) (R8-SAN-8)
// ---------------------------------------------------------------------------

describe('layoutPlanScope', () => {
  const layout = (id: string, seq: number, totalQty: number): DeckLayout => ({
    id, deckId: 'd1', seq, name: id === 'L1' ? 'Mặt trên' : 'Mặt dưới',
    imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
    totalQty, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  })
  // R1C1 exists on both faces (codes are unique per layout only, R8-SAN-7).
  const TWO: Deck = {
    id: 'd1', code: 'AD', name: 'Sàn A', totalAreaM2: 1600,
    layouts: [layout('L1', 1, 1000), layout('L2', 2, 600)],
    cells: [
      { ...cell('R1C1', 'coat2', 500), id: 'a1', layoutId: 'L1' },
      { ...cell('R1C2', null, 500), id: 'a2', layoutId: 'L1' },
      { ...cell('R1C1', 'coat1', 300), id: 'b1', layoutId: 'L2' },
      { ...cell('R1C2', null, 300), id: 'b2', layoutId: 'L2' },
    ],
  }
  const EVENTS = [
    moved('R1C1', 'Lớp 1', '2026-09-02', { layoutId: 'L1' }),
    moved('R1C1', 'Lớp 2', '2026-09-05', { layoutId: 'L1' }),
    moved('R1C1', 'Lớp 1', '2026-09-03', { layoutId: 'L2' }),
  ]
  const whole = scope(TWO, EVENTS)

  it('is the layout as a deck: its bays, its denominator D_L, the events of its bays', () => {
    const l2 = layoutPlanScope(whole, 'L2', COATS)
    expect(l2.deck.cells.map((c) => c.id)).toEqual(['b1', 'b2'])
    expect(l2.deck.totalAreaM2).toBe(600)
    expect(l2.events.map((e) => e.layoutId)).toEqual(['L2'])
    expect(l2.workName).toBe('Sơn')
    expect(l2.stages).toBe(COATS)
  })

  it('computes the remaining area per layout from that layout\'s history only', () => {
    // The L1 bay R1C1 moved on 02/09; the L2 bay of the same code only on 03/09.
    expect(remainingAreaOn(layoutPlanScope(whole, 'L2', COATS), 1, '2026-09-02', '2026-09-10')).toBe(600)
    expect(remainingAreaOn(layoutPlanScope(whole, 'L1', COATS), 1, '2026-09-02', '2026-09-10')).toBe(500)
    // Today: the present states, over D_L.
    expect(remainingAreaOn(layoutPlanScope(whole, 'L2', COATS), 1, '2026-09-10', '2026-09-10')).toBe(300)
  })

  it('books the actual m² of each layout to its own bays', () => {
    expect(actualByDay(layoutPlanScope(whole, 'L2', COATS))).toEqual([
      { stageId: 'coat1', stageName: 'Lớp 1', day: '2026-09-03', areaM2: 300 },
    ])
    expect(actualByDay(layoutPlanScope(whole, 'L1', COATS)).map((r) => [r.stageId, r.day, r.areaM2])).toEqual([
      ['coat1', '2026-09-02', 500], ['coat2', '2026-09-05', 500],
    ])
  })

  it('keeps an event read without its layout when its code is on the layout', () => {
    const legacy = scope(TWO, [moved('R1C2', 'Lớp 1', '2026-09-04')])
    expect(layoutPlanScope(legacy, 'L1', COATS).events).toHaveLength(1)
  })

  it('is the deck unchanged for a deck of one drawing', () => {
    const one: Deck = { ...deckAt(['coat1', null, null, null]), layouts: [layout('L1', 1, 1000)] }
    const s1 = scope(one, [moved('R1C1', 'Lớp 1', '2026-09-02')])
    expect(layoutPlanScope(s1, 'L1', COATS)).toEqual(s1)
  })
})

describe('layoutPlanScope with a step list per drawing (0065)', () => {
  const own = (id: string, seq: number, name: string): Stage => ({ id, seq, name, color: '#111111', weight: 0.5 })
  // A,B and A,C: neither a prefix of the other; the grouped C is seq 3, drawing 2's is seq 2.
  const L1 = [own('a1', 1, 'A'), own('b1', 2, 'B')]
  const L2 = [own('a2', 1, 'A'), own('c2', 2, 'C')]
  const lay = (id: string, seq: number): DeckLayout => ({
    id, deckId: 'd1', seq, name: id, imagePath: null, imageW: null, imageH: null, drawingName: null,
    drawingPage: null, totalQty: 500, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  })
  const deck: Deck = {
    id: 'd1', code: 'AD', name: 'Sàn A', totalAreaM2: 1000, layouts: [lay('L1', 1), lay('L2', 2)],
    cells: [
      { ...cell('R1C1', 'b1'), id: 'p', layoutId: 'L1' }, { ...cell('R1C2', null), id: 'q', layoutId: 'L1' },
      { ...cell('R1C1', 'c2'), id: 'r', layoutId: 'L2' }, { ...cell('R1C2', 'a2'), id: 's', layoutId: 'L2' },
    ],
  }
  const whole: DeckPlanScope = {
    workName: 'Sơn', deck,
    stages: groupStages([{ layoutId: 'L1', weight: 0.5, stages: L1 }, { layoutId: 'L2', weight: 0.5, stages: L2 }]),
    events: [
      event({ cellCode: 'R1C1', layoutId: 'L2', toStageName: 'C', at: '2026-09-03T03:00:00Z' }),
      event({ cellCode: 'R1C2', layoutId: 'L2', toStageName: 'A', at: '2026-09-04T03:00:00Z' }),
    ],
  }

  it('plans each drawing in its own steps', () => {
    expect(layoutPlanScope(whole, 'L2', L2).stages).toBe(L2)
    // C at its own seq 2: R1C1 is through it, 250 of 500 left.
    expect(remainingAreaOn(layoutPlanScope(whole, 'L2', L2), L2[1].seq, '2026-09-10', '2026-09-10')).toBe(250)
    expect(remainingAreaOn(layoutPlanScope(whole, 'L2', L2), L2[1].seq, '2026-09-05', '2026-09-10')).toBe(250)
  })

  it('books actuals under the drawing\'s own ids', () => {
    expect(actualByDay(layoutPlanScope(whole, 'L2', L2)).map((r) => [r.stageId, r.day, r.areaM2])).toEqual([
      ['a2', '2026-09-03', 250], ['c2', '2026-09-03', 250], ['a2', '2026-09-04', 250],
    ])
  })
})

describe('step names as they were typed before 0065', () => {
  it.each([['a trailing space', 'Lớp 2 '], ['NFD', 'Lớp 2'.normalize('NFD')]])('replays an event past %s', (_n, name) => {
    const s = (stages: Stage[], toStageName: string): DeckPlanScope => ({
      workName: 'Sơn', deck: deckAt(['coat2', null, null, null]), stages,
      events: [event({ toStageName, at: '2026-09-02T03:00:00Z' })],
    })
    const typed = COATS.map((c) => (c.id === 'coat2' ? { ...c, name } : c))
    for (const sc of [s(COATS, name), s(typed, 'Lớp 2')]) {
      expect(remainingAreaOn(sc, 2, '2026-09-03', '2026-09-10')).toBe(750)
      expect(actualByDay(sc).map((r) => [r.stageId, r.areaM2])).toEqual([['coat1', 250], ['coat2', 250]])
    }
  })

  it('takes the last update of a step whichever way its name was typed', () => {
    // Two spellings of one step are one step: the correction wins, not the first pass.
    const sc: DeckPlanScope = {
      workName: 'Sơn', deck: deckAt(['coat1', null, null, null]), stages: COATS,
      events: [
        event({ toStageName: 'Lớp 1', at: '2026-09-02T03:00:00Z' }),
        event({ toStageName: 'Lớp 1 ', at: '2026-09-05T03:00:00Z' }),
      ],
    }
    expect(actualByDay(sc).map((r) => r.day)).toEqual(['2026-09-05'])
  })
})
