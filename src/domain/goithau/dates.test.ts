import { describe, expect, it } from 'vitest'
import { addDays, canUndo, daysBetween, endFact, formatDay, gtToday, workDateError, workDateWindow } from './dates'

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

  it('refuses a day before the latest update, naming it', () => {
    expect(workDateError({ ...contractor, day: '2026-12-12', latest: '2026-12-13' })).toBe('Zone X1 đã có cập nhật ngày 13/12/2026')
    expect(workDateError({ ...admin, day: '2026-12-02', latest: '2026-12-13', latestLabel: 'Hạng mục Floor CD' }))
      .toBe('Hạng mục Floor CD đã có cập nhật ngày 13/12/2026')
    expect(workDateError({ ...contractor, day: '2026-12-13', latest: '2026-12-13' })).toBeNull()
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
