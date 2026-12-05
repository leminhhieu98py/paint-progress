import { describe, expect, it } from 'vitest'
import { addDays, daysBetween, isFutureDay, monthKey, monthKeys, vtToday } from './dates'

describe('vtToday', () => {
  it('is the Vietnam (UTC+7) calendar day: vtToday at 16:59Z/17:00Z', () => {
    expect(vtToday(new Date('2026-12-04T16:59:59Z'))).toBe('2026-12-04')
    expect(vtToday(new Date('2026-12-04T17:00:00Z'))).toBe('2026-12-05')
    expect(vtToday(new Date('2026-12-31T17:00:00Z'))).toBe('2027-01-01')
  })

  it('defaults to now', () => {
    expect(vtToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('addDays / daysBetween', () => {
  it('moves across months, leap days and years', () => {
    expect(addDays('2026-12-05', 50)).toBe('2027-01-24')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(daysBetween('2026-12-05', '2027-01-24')).toBe(50)
  })
})

describe('monthKey / monthKeys', () => {
  it('keys a day by its month', () => {
    expect(monthKey('2026-12-05')).toBe('2026-12')
  })

  it('lists every month in between, inclusive', () => {
    expect(monthKeys('2026-11-30', '2027-02-01')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
    expect(monthKeys('2026-12-01', '2026-12-31')).toEqual(['2026-12'])
    expect(monthKeys('2027-01-01', '2026-12-01')).toEqual([])
  })
})

describe('isFutureDay', () => {
  it('is strictly after today', () => {
    expect(isFutureDay('2026-12-06', '2026-12-05')).toBe(true)
    expect(isFutureDay('2026-12-05', '2026-12-05')).toBe(false)
    expect(isFutureDay('2026-11-30', '2026-12-05')).toBe(false)
  })
})
