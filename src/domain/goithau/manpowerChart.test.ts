import { describe, expect, it } from 'vitest'
import { RP_PACKAGE, RP_ROLES } from './__fixtures__/dailyRp'
import { manpowerChartRange, manpowerChartSeries } from './manpowerChart'
import type { GtManpowerRoleDay, GtRoleKind, GtShift } from './types'

const row = (workDate: string, shift: GtShift, roleId: string, itemId: string | null, people: number): GtManpowerRoleDay =>
  ({ packageId: RP_PACKAGE.id, workDate, shift, roleId, itemId, people })

/** contract-rel5 §4.3: start 01/12, end 05/12, today 03/12. */
const ROWS = [
  row('2026-12-01', 'day', 'ro-pt', 'L1', 3),
  row('2026-12-01', 'night', 'ro-pt', 'L1', 2),
  row('2026-12-01', 'day', 'ro-fm', null, 1),
  row('2026-12-02', 'day', 'ro-bl', 'L2', 4),
]

const run = (over: Partial<{
  itemId: string | null; shift: GtShift | 'all'; kinds: GtRoleKind[]; roleIds: string[]; hidden: ReadonlySet<string>
}> = {}, rows = ROWS, roles = RP_ROLES) => manpowerChartSeries({
  rows, roles, from: '2026-12-01', to: '2026-12-05', today: '2026-12-03',
  itemId: null, shift: 'all', kinds: [], roleIds: [], hidden: new Set(), ...over,
})

describe('manpowerChartSeries (R8-MP-3)', () => {
  it('sums the people of both shifts per role and day: Cả gói, every role', () => {
    const { days, roles } = run()
    expect(roles.map((r) => r.id)).toEqual(['ro-fm', 'ro-qc', 'ro-sv', 'ro-bl', 'ro-pt', 'ro-hp'])
    expect(days.map((d) => d.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])
    expect(days[0]).toEqual({ day: '2026-12-01', total: 6, byRole: { 'ro-fm': 1, 'ro-qc': 0, 'ro-sv': 0, 'ro-bl': 0, 'ro-pt': 5, 'ro-hp': 0 } })
    expect(days[1]).toMatchObject({ total: 4, byRole: { 'ro-bl': 4, 'ro-pt': 0 } })
    expect(days[2]).toMatchObject({ total: 0, byRole: { 'ro-fm': 0, 'ro-pt': 0 } })
    expect(days[3]).toEqual({ day: '2026-12-04', total: null, byRole: { 'ro-fm': null, 'ro-qc': null, 'ro-sv': null, 'ro-bl': null, 'ro-pt': null, 'ro-hp': null } })
    expect(days[4].total).toBeNull()
  })

  it('shows one leaf’s direct roles and rows only', () => {
    const { days, roles } = run({ itemId: 'L1' })
    expect(roles.map((r) => r.id)).toEqual(['ro-bl', 'ro-pt', 'ro-hp'])
    expect(days[0]).toEqual({ day: '2026-12-01', total: 5, byRole: { 'ro-bl': 0, 'ro-pt': 5, 'ro-hp': 0 } })
    expect(days[1]).toMatchObject({ total: 0, byRole: { 'ro-bl': 0 } })
  })

  it('keeps one shift', () => {
    expect(run({ shift: 'night' }).days[0]).toMatchObject({ total: 2, byRole: { 'ro-pt': 2, 'ro-fm': 0 } })
    expect(run({ shift: 'day' }).days[0]).toMatchObject({ total: 4, byRole: { 'ro-pt': 3, 'ro-fm': 1 } })
  })

  it('filters by kind and by role, either matching', () => {
    expect(run({ kinds: ['indirect'] }).roles.map((r) => r.id)).toEqual(['ro-fm', 'ro-qc', 'ro-sv'])
    expect(run({ kinds: ['indirect'] }).days[0].total).toBe(1)
    expect(run({ roleIds: ['ro-pt'] }).roles.map((r) => r.id)).toEqual(['ro-pt'])
    const both = run({ kinds: ['indirect'], roleIds: ['ro-bl'] })
    expect(both.roles.map((r) => r.id)).toEqual(['ro-fm', 'ro-qc', 'ro-sv', 'ro-bl'])
    expect(both.days[1].total).toBe(4)
  })

  it('leaves hidden roles out of the total and draws them nowhere', () => {
    const { days, roles } = run({ hidden: new Set(['ro-pt']) })
    expect(roles.map((r) => r.id)).toContain('ro-pt')
    expect(days[0]).toMatchObject({ total: 1, byRole: { 'ro-pt': null, 'ro-fm': 1 } })
  })

  it('orders roles by seq and keeps an inactive role only when it has rows', () => {
    const roles = [
      { ...RP_ROLES[4], seq: 1 },
      { ...RP_ROLES[0], seq: 2, active: false },
      { ...RP_ROLES[1], seq: 3, active: false },
    ]
    expect(run({}, ROWS, roles).roles.map((r) => r.id)).toEqual(['ro-pt', 'ro-fm'])
  })
})

describe('manpowerChartRange (R8-MP-3)', () => {
  it('runs from the package start to its end, or to the last entered day when later', () => {
    const pkg = { ...RP_PACKAGE, startDate: '2026-12-01', endDate: '2026-12-05' }
    expect(manpowerChartRange(pkg, ROWS, '2026-12-03')).toEqual({ from: '2026-12-01', to: '2026-12-05' })
    expect(manpowerChartRange(pkg, [...ROWS, row('2026-12-09', 'day', 'ro-pt', 'L1', 1)], '2026-12-10'))
      .toEqual({ from: '2026-12-01', to: '2026-12-09' })
    expect(manpowerChartRange(pkg, [], '2026-12-03')).toEqual({ from: '2026-12-01', to: '2026-12-05' })
  })
})
