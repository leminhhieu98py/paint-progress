import { describe, expect, it } from 'vitest'
import { PHASE_LABEL, phaseOf, splitManagers } from './phase'

const TODAY = '2026-12-05'

describe('phaseOf (C1, as vt_projects() computes it)', () => {
  it('has no phase without a start date', () => {
    expect(phaseOf(null, '2027-01-01', TODAY)).toBeNull()
    expect(phaseOf(null, null, TODAY)).toBeNull()
  })

  it('is upcoming before the start, ongoing from the start day', () => {
    expect(phaseOf('2026-12-06', null, TODAY)).toBe('upcoming')
    expect(phaseOf(TODAY, '2027-01-01', TODAY)).toBe('ongoing')
  })

  it('is ongoing on the end day and without an end, done after it', () => {
    expect(phaseOf('2026-01-01', TODAY, TODAY)).toBe('ongoing')
    expect(phaseOf('2026-01-01', null, TODAY)).toBe('ongoing')
    expect(phaseOf('2026-01-01', '2026-12-04', TODAY)).toBe('done')
  })

  it('labels the three phases', () => {
    expect(PHASE_LABEL).toEqual({ upcoming: 'Sắp thi công', ongoing: 'Đang thi công', done: 'Đã thi công' })
  })
})

describe('splitManagers (B40)', () => {
  it('splits on / , ; trimmed, without blanks or repeats', () => {
    expect(splitManagers('NguyễnĐìnhPhương/HoàngAnhĐức')).toEqual(['NguyễnĐìnhPhương', 'HoàngAnhĐức'])
    expect(splitManagers(' An , Bình;An / ;')).toEqual(['An', 'Bình'])
    expect(splitManagers(null)).toEqual([])
    expect(splitManagers('  ')).toEqual([])
  })
})
