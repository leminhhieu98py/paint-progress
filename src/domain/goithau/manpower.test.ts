import { describe, expect, it } from 'vitest'
import { DAILY_RP, RP_DIRECT_HOURS, RP_MANPOWER, RP_OVERTIME, RP_ROLES } from './__fixtures__/dailyRp'
import {
  draftOf, isDraftEmpty, manpowerDraftError, mergeSheetRows, missingDayCount, missingManpower, rowsOfDraft, sheetTotals,
  type ManpowerDraft,
} from './manpower'
import type { GtManpowerSheetData, GtShift } from './types'

const sheetData = (workDate: string, shift: GtShift): GtManpowerSheetData => ({
  sheet: { packageId: 'pk-rp', workDate, shift, note: '', updatedAt: 't', updatedByName: 'Thợ TPP' },
  rows: RP_MANPOWER.filter((r) => r.workDate === workDate && r.shift === shift)
    .map(({ roleId, itemId, headcount }) => ({ roleId, itemId, headcount })),
  overtime: RP_OVERTIME.filter((o) => o.workDate === workDate && o.shift === shift).map(({ itemId, hours }) => ({ itemId, hours })),
})

const empty: ManpowerDraft = { indirect: {}, direct: {}, overtime: {}, note: '' }

describe('draftOf / rowsOfDraft', () => {
  it('splits the rows into indirect, direct per leaf and OT, and back', () => {
    const d = draftOf(sheetData('2026-12-11', 'day'))
    expect(d).toEqual({
      indirect: { 'ro-fm': 1, 'ro-qc': 1, 'ro-sv': 1 },
      direct: { 'it-struct': { 'ro-pt': 10, 'ro-hp': 5 }, 'it-truss': { 'ro-pt': 2 } },
      overtime: { 'it-truss': 4 },
      note: '',
    })
    expect(rowsOfDraft(d, RP_ROLES)).toEqual({
      rows: [
        { roleId: 'ro-fm', itemId: null, headcount: 1 }, { roleId: 'ro-qc', itemId: null, headcount: 1 },
        { roleId: 'ro-sv', itemId: null, headcount: 1 },
        { roleId: 'ro-pt', itemId: 'it-struct', headcount: 10 }, { roleId: 'ro-hp', itemId: 'it-struct', headcount: 5 },
        { roleId: 'ro-pt', itemId: 'it-truss', headcount: 2 },
      ],
      overtime: [{ itemId: 'it-truss', hours: 4 }],
    })
  })

  it('drops zeros and blanks and reads an absent sheet as empty', () => {
    const d: ManpowerDraft = {
      indirect: { 'ro-fm': 0, 'ro-qc': null }, direct: { 'it-struct': { 'ro-pt': 0, 'ro-hp': 3 } },
      overtime: { 'it-struct': 0, 'it-truss': null }, note: 'x',
    }
    expect(rowsOfDraft(d, RP_ROLES)).toEqual({ rows: [{ roleId: 'ro-hp', itemId: 'it-struct', headcount: 3 }], overtime: [] })
    expect(draftOf({ sheet: null, rows: [], overtime: [] })).toEqual(empty)
  })
})

describe('manpowerDraftError (§2.5, server order)', () => {
  it('accepts a valid draft', () => {
    expect(manpowerDraftError(draftOf(sheetData('2026-12-11', 'day')), RP_ROLES)).toBeNull()
    expect(manpowerDraftError(empty, RP_ROLES)).toBeNull()
  })

  it('refuses the note, then a headcount, then a role in the wrong section, then OT', () => {
    expect(manpowerDraftError({ ...empty, note: 'x'.repeat(1001), indirect: { 'ro-fm': -1 } }, RP_ROLES))
      .toBe('Ghi chú tối đa 1000 ký tự')
    expect(manpowerDraftError({ ...empty, indirect: { 'ro-fm': -1 } }, RP_ROLES)).toBe('Số người của «Foreman» phải là số nguyên từ 0 đến 1000')
    expect(manpowerDraftError({ ...empty, direct: { 'it-struct': { 'ro-pt': 2.5 } } }, RP_ROLES))
      .toBe('Số người của «Painter» phải là số nguyên từ 0 đến 1000')
    expect(manpowerDraftError({ ...empty, direct: { 'it-struct': { 'ro-pt': 1001 } } }, RP_ROLES))
      .toBe('Số người của «Painter» phải là số nguyên từ 0 đến 1000')
    expect(manpowerDraftError({ ...empty, direct: { 'it-struct': { 'ro-fm': 1 } } }, RP_ROLES))
      .toBe('Vai trò «Foreman» là gián tiếp, không gắn hạng mục')
    expect(manpowerDraftError({ ...empty, indirect: { 'ro-pt': 1 } }, RP_ROLES)).toBe('Vai trò «Painter» là trực tiếp, chọn hạng mục')
    expect(manpowerDraftError({ ...empty, indirect: { 'ro-x': 1 } }, RP_ROLES)).toBe('Không tìm thấy vai trò')
    expect(manpowerDraftError({ ...empty, overtime: { 'it-struct': -1 } }, RP_ROLES)).toBe('Giờ tăng ca phải từ 0 đến 9999,99')
    expect(manpowerDraftError({ ...empty, overtime: { 'it-struct': 10000 } }, RP_ROLES)).toBe('Giờ tăng ca phải từ 0 đến 9999,99')
    expect(manpowerDraftError({ ...empty, overtime: { 'it-struct': 1.255 } }, RP_ROLES)).toBe('Giờ tăng ca phải từ 0 đến 9999,99')
    expect(manpowerDraftError({ ...empty, overtime: { 'it-struct': 9999.99 } }, RP_ROLES)).toBeNull()
    expect(manpowerDraftError({ ...empty, indirect: { 'ro-fm': 1000 }, note: 'x'.repeat(1000) }, RP_ROLES)).toBeNull()
  })
})

describe('sheetTotals / isDraftEmpty', () => {
  it('counts people and hours per section (12/09: 3 / 24 h indirect, 15 + 5 = 20 / 160 h direct)', () => {
    const day = sheetTotals(draftOf(sheetData('2026-12-09', 'day')), RP_ROLES, 8)
    const night = sheetTotals(draftOf(sheetData('2026-12-09', 'night')), RP_ROLES, 8)
    expect(day).toMatchObject({ indirectPeople: 3, indirectHours: 24, directPeople: 15, directHours: 120, otHours: 0, totalHours: 144 })
    expect(night).toMatchObject({ indirectPeople: 0, indirectHours: 0, directPeople: 5, directHours: 40, otHours: 0, totalHours: 40 })
    expect(day.directPeople + night.directPeople).toBe(20)
    expect((day.byLeaf.get('it-struct')?.hours ?? 0) + (night.byLeaf.get('it-struct')?.hours ?? 0)).toBe(160)
  })

  it('adds OT to the leaf and the total', () => {
    const t = sheetTotals(draftOf(sheetData('2026-12-11', 'day')), RP_ROLES, 10)
    expect(t).toMatchObject({ indirectHours: 30, directPeople: 17, directHours: 170, otHours: 4, totalHours: 204 })
    expect(t.byLeaf.get('it-truss')).toEqual({ people: 2, hours: 20, otHours: 4 })
  })

  it('is empty without headcount, OT or note', () => {
    expect(isDraftEmpty(empty)).toBe(true)
    expect(isDraftEmpty({ ...empty, indirect: { 'ro-fm': 0 }, overtime: { 'it-struct': null }, note: '  ' })).toBe(true)
    expect(isDraftEmpty({ ...empty, note: 'x' })).toBe(false)
    expect(isDraftEmpty({ ...empty, overtime: { 'it-struct': 1 } })).toBe(false)
    expect(isDraftEmpty({ ...empty, direct: { 'it-struct': { 'ro-pt': 1 } } })).toBe(false)
  })
})

describe('missingManpower (GT-CALC-15)', () => {
  const order = ['it-struct', 'it-truss', 'it-floor']

  it('lists (day, leaf) with live progress and no direct hours, newest first', () => {
    const list = missingManpower(DAILY_RP, RP_DIRECT_HOURS, order, '2026-12-15')
    expect(list).toEqual([{ day: '2026-12-11', itemId: 'it-floor' }, { day: '2026-12-09', itemId: 'it-floor' }])
    expect(missingDayCount(list)).toBe(2)
  })

  it('counts OT-only days as entered, ignores days after today and orders leaves by the tree', () => {
    const hours = RP_DIRECT_HOURS.map((h) => (h.itemId === 'it-truss' ? { ...h, hours: 0 } : h))
    expect(missingManpower(DAILY_RP, hours, order, '2026-12-15')).toHaveLength(2)
    expect(missingManpower(DAILY_RP, [], order, '2026-12-10').map((m) => `${m.day} ${m.itemId}`)).toEqual([
      '2026-12-10 it-struct', '2026-12-09 it-struct', '2026-12-09 it-floor',
    ])
    expect(missingDayCount(missingManpower(DAILY_RP, [], order, '2026-12-15'))).toBe(3)
  })
})

describe('mergeSheetRows (R8-MP-2, CR5-24)', () => {
  const stored: ManpowerDraft = {
    indirect: { 'ro-fm': 1, 'ro-qc': 1 },
    direct: { 'it-struct': { 'ro-pt': 5 }, 'it-floor': { 'ro-bl': 4, 'ro-pt': 2 } },
    overtime: { 'it-struct': 2, 'it-floor': 3 },
    note: 'cũ',
  }
  const draft: ManpowerDraft = {
    indirect: { 'ro-fm': 2 },
    direct: { 'it-struct': { 'ro-pt': 6 }, 'it-floor': { 'ro-bl': 99 } },
    overtime: { 'it-struct': null, 'it-floor': 7 },
    note: 'mới',
  }

  it('keeps the stored figures of hidden leaves and takes the draft for visible leaves, indirect and note', () => {
    expect(mergeSheetRows(draft, stored, new Set(['it-struct']))).toEqual({
      indirect: { 'ro-fm': 2 },
      direct: { 'it-struct': { 'ro-pt': 6 }, 'it-floor': { 'ro-bl': 4, 'ro-pt': 2 } },
      overtime: { 'it-struct': null, 'it-floor': 3 },
      note: 'mới',
    })
  })

  it('is the draft when every leaf is visible, the stored leaves when none is', () => {
    expect(mergeSheetRows(draft, stored, new Set(['it-struct', 'it-floor']))).toEqual(draft)
    expect(mergeSheetRows(draft, stored, new Set())).toEqual({ ...stored, indirect: draft.indirect, note: 'mới' })
  })
})
