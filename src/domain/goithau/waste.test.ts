import { describe, expect, it } from 'vitest'
import { DAILY_RP } from './__fixtures__/dailyRp'
import { buildItemTree } from './tree'
import type { GtPackageData } from './types'
import { wasteByLeaf, wasteRows, wasteTotals } from './waste'

const nodes = buildItemTree(DAILY_RP.items)
const ZONE_WASTE: Record<number, [number, string]> = { 2: [1.5, 'Chờ vật tư'], 5: [0.5, 'Mưa'], 7: [2, 'Mưa'] }
const PCT_WASTE: Record<number, [number, string]> = { 1: [0.25, 'Chờ mặt bằng'], 4: [3, 'Mưa'] }

/** Zone events 2 and 5 of Structure, 7 (undone) of Truss; percent batches b-p1 and b-p2 of Floor carry it on their first event. */
const DATA: GtPackageData = {
  ...DAILY_RP,
  zoneEvents: DAILY_RP.zoneEvents.map((e) => (ZONE_WASTE[e.id] ? { ...e, wasteHours: ZONE_WASTE[e.id][0], wasteReason: ZONE_WASTE[e.id][1] } : e)),
  pctEvents: DAILY_RP.pctEvents.map((e) => (PCT_WASTE[e.id] ? { ...e, wasteHours: PCT_WASTE[e.id][0], wasteReason: PCT_WASTE[e.id][1] } : e)),
}

describe('wasteTotals (R8-WASTE-3)', () => {
  it('sums the live events’ waste of the day and up to the day, undone ones left out', () => {
    expect(wasteTotals(DATA, '2026-12-11')).toEqual({ dayHours: 3.5, totalHours: 5.25 })
    expect(wasteTotals(DATA, '2026-12-10')).toEqual({ dayHours: 1.5, totalHours: 1.75 })
    expect(wasteTotals(DATA, '2026-12-08')).toEqual({ dayHours: 0, totalHours: 0 })
  })

  it('keeps the chosen items only', () => {
    expect(wasteTotals(DATA, '2026-12-11', new Set(['it-struct']))).toEqual({ dayHours: 0.5, totalHours: 2 })
  })

  it('reads events without waste as 0 and adds without float noise', () => {
    expect(wasteTotals(DAILY_RP, '2026-12-11')).toEqual({ dayHours: 0, totalHours: 0 })
    const data = {
      ...DAILY_RP,
      zoneEvents: DAILY_RP.zoneEvents.map((e) => (e.id <= 2 ? { ...e, workDate: '2026-12-10', wasteHours: e.id === 1 ? 0.1 : 0.2, wasteReason: 'Mưa' } : e)),
    }
    expect(wasteTotals(data, '2026-12-10').dayHours).toBe(0.3)
  })
})

describe('wasteByLeaf (R8-WASTE-3)', () => {
  it('gives each leaf’s live waste up to the day', () => {
    expect(Object.fromEntries(wasteByLeaf(DATA, '2026-12-10'))).toEqual({ 'it-struct': 1.5, 'it-floor': 0.25 })
    expect(Object.fromEntries(wasteByLeaf(DATA, '2026-12-11'))).toEqual({ 'it-struct': 2, 'it-floor': 3.25 })
  })
})

describe('wasteRows (Hao phí sheet)', () => {
  it('lists live events with waste by day then time: zone code or step and %, reason, who', () => {
    expect(wasteRows(DATA, nodes)).toEqual([
      { day: '2026-12-09', itemLabel: '1.2 Floor CD', target: 'Lớp 1 50,00%', hours: 0.25, reason: 'Chờ mặt bằng', who: 'Thợ TPP' },
      { day: '2026-12-10', itemLabel: '1.1.1 Structure', target: 'S2', hours: 1.5, reason: 'Chờ vật tư', who: 'Thợ TPP' },
      { day: '2026-12-11', itemLabel: '1.1.1 Structure', target: 'S2', hours: 0.5, reason: 'Mưa', who: 'Thợ TPP' },
      { day: '2026-12-11', itemLabel: '1.2 Floor CD', target: 'Lớp 1 80,00%', hours: 3, reason: 'Mưa', who: 'Thợ TPP' },
    ])
  })

  it('shows «-» for a hidden (admin) name and a missing item', () => {
    const data = { ...DATA, zoneEvents: DATA.zoneEvents.map((e) => (e.id === 2 ? { ...e, createdByName: null } : e)) }
    const rows = wasteRows(data, buildItemTree(DAILY_RP.items.filter((i) => i.id !== 'it-floor')))
    expect(rows[1]).toMatchObject({ who: '-' })
    expect(rows[0]).toMatchObject({ itemLabel: '-' })
  })
})
