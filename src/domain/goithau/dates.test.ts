import { describe, expect, it } from 'vitest'
import { DAILY_RP } from './__fixtures__/dailyRp'
import {
  addDays, canEditEntry, canUndo, daysBetween, endFact, entryDateError, formatDay, gtExportRange, gtToday, latestZoneUpdate,
  workDateError, workDateWindow,
} from './dates'

describe('gtToday / addDays / daysBetween / formatDay', () => {
  it('is the Vietnam (UTC+7) day', () => {
    expect(gtToday(new Date('2026-12-14T16:59:59Z'))).toBe('2026-12-14')
    expect(gtToday(new Date('2026-12-14T17:00:00Z'))).toBe('2026-12-15')
    expect(gtToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('moves and measures days across months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(daysBetween('2026-12-14', '2027-01-02')).toBe(19)
    expect(daysBetween('2026-12-14', '2026-12-10')).toBe(-4)
  })

  it('prints dd/mm/yyyy, "-" when missing', () => {
    expect(formatDay('2026-12-05')).toBe('05/12/2026')
    expect(formatDay(null)).toBe('-')
  })
})

const base = { today: '2026-12-14', startDate: '2026-12-01', editWindowDays: 3, latest: null as string | null }

describe('workDateWindow (GT-UPD-6)', () => {
  it('gives a contractor today − window … today, never before the start or the latest update', () => {
    expect(workDateWindow({ ...base, isAdmin: false })).toEqual({ min: '2026-12-11', max: '2026-12-14' })
    expect(workDateWindow({ ...base, isAdmin: false, startDate: '2026-12-13' })).toEqual({ min: '2026-12-13', max: '2026-12-14' })
    expect(workDateWindow({ ...base, isAdmin: false, latest: '2026-12-12' })).toEqual({ min: '2026-12-12', max: '2026-12-14' })
    expect(workDateWindow({ ...base, isAdmin: false, editWindowDays: 0 })).toEqual({ min: '2026-12-14', max: '2026-12-14' })
  })

  it('gives the admin the start … today, still not before the latest update', () => {
    expect(workDateWindow({ ...base, isAdmin: true })).toEqual({ min: '2026-12-01', max: '2026-12-14' })
    expect(workDateWindow({ ...base, isAdmin: true, latest: '2026-12-05' })).toEqual({ min: '2026-12-05', max: '2026-12-14' })
  })
})

describe('workDateError (§2.5, server order and text)', () => {
  const contractor = { ...base, isAdmin: false, latestLabel: 'Zone X1' }
  const admin = { ...contractor, isAdmin: true }

  it('needs a day, not in the future, not before the start', () => {
    expect(workDateError({ ...contractor, day: null })).toBe('Chọn ngày thi công')
    expect(workDateError({ ...admin, day: '2026-12-15' })).toBe('Ngày thi công không được sau hôm nay')
    expect(workDateError({ ...admin, day: '2026-11-30' })).toBe('Ngày thi công không được trước ngày bắt đầu gói (01/12/2026)')
    expect(workDateError({ ...contractor, day: '2026-11-30' })).toBe('Ngày thi công không được trước ngày bắt đầu gói (01/12/2026)')
  })

  it('holds a contractor to the window, not the admin', () => {
    expect(workDateError({ ...contractor, day: '2026-12-10' })).toBe('Chỉ được nhập trong 3 ngày gần nhất')
    expect(workDateError({ ...contractor, day: '2026-12-11' })).toBeNull()
    expect(workDateError({ ...admin, day: '2026-12-02' })).toBeNull()
  })

  it('says "today only" for a window of 0 days (AM-12)', () => {
    expect(workDateError({ ...contractor, editWindowDays: 0, day: '2026-12-13' })).toBe('Chỉ được nhập tiến độ ngày hôm nay')
    expect(workDateError({ ...contractor, editWindowDays: 0, day: '2026-12-14' })).toBeNull()
    expect(workDateError({ ...contractor, editWindowDays: 1, day: '2026-12-12' })).toBe('Chỉ được nhập trong 1 ngày gần nhất')
  })

  it('refuses a day before the latest update, naming it', () => {
    expect(workDateError({ ...contractor, day: '2026-12-12', latest: '2026-12-13' })).toBe('Zone X1 đã có cập nhật ngày 13/12/2026')
    expect(workDateError({ ...admin, day: '2026-12-02', latest: '2026-12-13', latestLabel: 'Hạng mục Floor CD' }))
      .toBe('Hạng mục Floor CD đã có cập nhật ngày 13/12/2026')
    expect(workDateError({ ...contractor, day: '2026-12-13', latest: '2026-12-13' })).toBeNull()
  })
})

describe('latestZoneUpdate (GT-UPD-6, AM-12)', () => {
  const zones = DAILY_RP.zones
  const pick = (...codes: string[]) => zones.filter((z) => codes.includes(z.code))

  it('is the latest live event date among the zones, labelled with the zone holding it', () => {
    // S1: 09/12; S2: 10/12 and 11/12; T2's only event (11/12) is undone.
    expect(latestZoneUpdate(pick('S1', 'S2'), DAILY_RP.states, DAILY_RP.zoneEvents, 'st-s1'))
      .toEqual({ latest: '2026-12-11', latestLabel: 'Zone S2' })
    expect(latestZoneUpdate(pick('S1', 'T2'), DAILY_RP.states, DAILY_RP.zoneEvents, 'st-s4'))
      .toEqual({ latest: '2026-12-09', latestLabel: 'Zone S1' })
    expect(latestZoneUpdate(pick('S4'), DAILY_RP.states, DAILY_RP.zoneEvents, 'st-s1')).toEqual({ latest: null, latestLabel: '' })
  })

  it('leaves out the zones already at the target step: they are skipped, not dated', () => {
    // S2 is at Lớp 3 already; only S1 (09/12) is written.
    expect(latestZoneUpdate(pick('S1', 'S2'), DAILY_RP.states, DAILY_RP.zoneEvents, 'st-s3'))
      .toEqual({ latest: '2026-12-09', latestLabel: 'Zone S1' })
    // S4 has no state row and T2's is null: both are at "not started" already.
    expect(latestZoneUpdate(pick('S4', 'T2'), DAILY_RP.states, DAILY_RP.zoneEvents, null)).toEqual({ latest: null, latestLabel: '' })
  })

  it('breaks a date tie by zone code', () => {
    const tie = DAILY_RP.zoneEvents.map((e) => (e.zoneId === 'z-s3' ? { ...e, workDate: '2026-12-11' } : e))
    expect(latestZoneUpdate(pick('S3', 'S2'), DAILY_RP.states, tie, 'st-s5'))
      .toEqual({ latest: '2026-12-11', latestLabel: 'Zone S2' })
  })
})

describe('canUndo (GT-UPD-7, CR-12)', () => {
  const ev = { today: '2026-12-14', editWindowDays: 3, workDate: '2026-12-12', isLatest: true, undone: false, pkgStatus: 'active' as const }

  it('lets the admin undo the latest live event at any date and on a done package', () => {
    expect(canUndo({ ...ev, isAdmin: true, workDate: '2026-01-01', pkgStatus: 'done' })).toBe(true)
    expect(canUndo({ ...ev, isAdmin: true, isLatest: false })).toBe(false)
    expect(canUndo({ ...ev, isAdmin: true, undone: true })).toBe(false)
  })

  it('lets a contractor undo only the latest live event inside the window on an active package', () => {
    expect(canUndo({ ...ev, isAdmin: false })).toBe(true)
    expect(canUndo({ ...ev, isAdmin: false, workDate: '2026-12-11' })).toBe(true)
    expect(canUndo({ ...ev, isAdmin: false, workDate: '2026-12-10' })).toBe(false)
    expect(canUndo({ ...ev, isAdmin: false, isLatest: false })).toBe(false)
    expect(canUndo({ ...ev, isAdmin: false, undone: true })).toBe(false)
    expect(canUndo({ ...ev, isAdmin: false, pkgStatus: 'done' })).toBe(false)
  })
})

describe('endFact', () => {
  it('says days left, today, or days over', () => {
    expect(endFact('2026-12-20', '2026-12-14')).toBe('còn 6 ngày')
    expect(endFact('2026-12-14', '2026-12-14')).toBe('hôm nay')
    expect(endFact('2026-12-10', '2026-12-14')).toBe('quá 4 ngày')
  })
})

describe('entryDateError (gt_assert_entry_date, same order and text)', () => {
  const contractor = { isAdmin: false, today: '2026-12-14', startDate: '2026-12-01', editWindowDays: 3 }

  it('refuses no day, a future day, a day before the start, then outside the window', () => {
    expect(entryDateError({ ...contractor, day: null })).toBe('Chọn ngày')
    expect(entryDateError({ ...contractor, day: '2026-12-15' })).toBe('Ngày không được sau hôm nay')
    expect(entryDateError({ ...contractor, day: '2026-11-30' })).toBe('Ngày không được trước ngày bắt đầu gói (01/12/2026)')
    expect(entryDateError({ ...contractor, day: '2026-12-10' })).toBe('Chỉ được nhập trong 3 ngày gần nhất')
    expect(entryDateError({ ...contractor, day: '2026-12-11' })).toBeNull()
    expect(entryDateError({ ...contractor, editWindowDays: 0, day: '2026-12-13' })).toBe('Chỉ được nhập số liệu ngày hôm nay')
    expect(entryDateError({ ...contractor, editWindowDays: 0, day: '2026-12-14' })).toBeNull()
  })

  it('lets the admin enter any day from the start', () => {
    expect(entryDateError({ ...contractor, isAdmin: true, day: '2026-12-01' })).toBeNull()
    expect(entryDateError({ ...contractor, isAdmin: true, day: '2026-11-30' })).toBe('Ngày không được trước ngày bắt đầu gói (01/12/2026)')
    expect(entryDateError({ ...contractor, isAdmin: true, day: '2026-12-15' })).toBe('Ngày không được sau hôm nay')
  })
})

describe('canEditEntry (CR3-23)', () => {
  const entry = { today: '2026-12-14', editWindowDays: 3, workDate: '2026-12-11', pkgStatus: 'active' as const }

  it('lets the admin edit any entry, a contractor only inside the window on an active package', () => {
    expect(canEditEntry({ ...entry, isAdmin: true, workDate: '2026-01-01', pkgStatus: 'done' })).toBe(true)
    expect(canEditEntry({ ...entry, isAdmin: false })).toBe(true)
    expect(canEditEntry({ ...entry, isAdmin: false, workDate: '2026-12-10' })).toBe(false)
    expect(canEditEntry({ ...entry, isAdmin: false, pkgStatus: 'done' })).toBe(false)
    expect(canEditEntry({ ...entry, isAdmin: false, editWindowDays: 0, workDate: '2026-12-14' })).toBe(true)
  })
})

describe('gtExportRange (R8 Excel, direct download)', () => {
  const input = { pkg: DAILY_RP.pkg, data: DAILY_RP, manpowerDays: [], receipts: [], issues: [], today: '2026-12-15' }

  it('runs from the package start to today when nothing is earlier', () => {
    expect(gtExportRange(input)).toEqual({ from: '2026-12-01', to: '2026-12-15' })
  })

  it('starts at the earliest event, manpower, receipt or issue day before the start', () => {
    const early = (workDate: string) => [{ workDate }]
    const zoneEvents = DAILY_RP.zoneEvents.map((e) => (e.id === 7 ? { ...e, workDate: '2026-11-25' } : e))
    expect(gtExportRange({ ...input, data: { ...DAILY_RP, zoneEvents } }).from).toBe('2026-11-25')
    const pctEvents = DAILY_RP.pctEvents.map((e) => (e.id === 1 ? { ...e, workDate: '2026-11-24' } : e))
    expect(gtExportRange({ ...input, data: { ...DAILY_RP, pctEvents } }).from).toBe('2026-11-24')
    expect(gtExportRange({ ...input, manpowerDays: early('2026-11-20') }).from).toBe('2026-11-20')
    expect(gtExportRange({ ...input, receipts: early('2026-11-19') }).from).toBe('2026-11-19')
    expect(gtExportRange({ ...input, issues: early('2026-11-18') })).toEqual({ from: '2026-11-18', to: '2026-12-15' })
  })

  it('a package starting after today: today alone, never a day in the future', () => {
    expect(gtExportRange({ ...input, today: '2026-11-28' })).toEqual({ from: '2026-11-28', to: '2026-11-28' })
    // Earlier data still opens the range.
    expect(gtExportRange({ ...input, today: '2026-11-28', receipts: [{ workDate: '2026-11-20' }] }))
      .toEqual({ from: '2026-11-20', to: '2026-11-28' })
  })
})
