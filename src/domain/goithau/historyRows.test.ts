import { describe, expect, it } from 'vitest'
import { DAILY_RP } from './__fixtures__/dailyRp'
import { historyRows } from './historyRows'
import { buildItemTree } from './tree'

const nodes = buildItemTree(DAILY_RP.items)

describe('historyRows (GT-UPD-8)', () => {
  it('lists zone and percent updates together, newest first (ties: higher id first)', () => {
    const rows = historyRows(DAILY_RP, nodes)
    expect(rows).toHaveLength(14)
    expect(rows.map((r) => r.key)).toEqual([
      'p7', 'p6', 'p5', 'p4', 'z7', 'z6', 'z5', 'z4', 'z3', 'z2', 'p3', 'p2', 'p1', 'z1',
    ])
  })

  it('words a zone row with its current code and area, and keeps its event', () => {
    const zones = DAILY_RP.zones.map((z) => (z.id === 'z-s2' ? { ...z, code: 'S2b', areaM2: 210 } : z))
    const row = historyRows({ ...DAILY_RP, zones }, nodes).find((r) => r.key === 'z5')!
    expect(row).toMatchObject({
      id: 5, workDate: '2026-12-11', itemId: 'it-struct', drawingIds: ['dr-1'],
      target: 'S2b · 1.1.1 Structure', change: 'Lớp 1 → Lớp 3', areaM2: 210,
      who: 'Thợ TPP', whoKey: 'u-tpp', note: 'Xong lớp 3', undone: false,
    })
    expect(row.source.kind).toBe('zone')
    expect(row.source.event.id).toBe(5)
  })

  it('names a step that was not started, and marks an undone update', () => {
    const row = historyRows(DAILY_RP, nodes).find((r) => r.key === 'z7')!
    expect(row.change).toBe('Chưa bắt đầu → Lớp 1')
    expect(row.undone).toBe(true)
  })

  it('words a percent row: the step\'s % change and its signed m² on the current item area', () => {
    const items = DAILY_RP.items.map((i) => (i.id === 'it-floor' ? { ...i, areaM2: 5000, drawingId: 'dr-9' } : i))
    const row = historyRows(DAILY_RP, buildItemTree(items)).find((r) => r.key === 'p4')!
    expect(row).toMatchObject({
      target: '1.2 Floor CD', change: 'Lớp 1: 50,00% → 80,00%', areaM2: 1500, drawingIds: ['dr-9', 'dr-1'],
    })
    expect(row.source.kind).toBe('pct')
  })

  it('falls back to the event snapshot for a zone or item no longer there, and keys an unnamed author by name', () => {
    const data = {
      ...DAILY_RP,
      zones: DAILY_RP.zones.filter((z) => z.id !== 'z-s1'),
      zoneEvents: DAILY_RP.zoneEvents.map((e) => (e.id === 1 ? { ...e, createdById: null } : e)),
    }
    const row = historyRows(data, buildItemTree(DAILY_RP.items.filter((i) => i.id !== 'it-floor')))
    const z1 = row.find((r) => r.key === 'z1')!
    expect(z1).toMatchObject({ target: 'S1 · 1.1.1 Structure', areaM2: 100, drawingIds: [], whoKey: 'name:Thợ TPP' })
    const p1 = row.find((r) => r.key === 'p1')!
    expect(p1).toMatchObject({ target: '-', areaM2: 2250 })
  })
})

describe('historyRows names (R8-NAME)', () => {
  it('shows «-» for a hidden (admin) name and groups every such row under one people key', () => {
    const data = {
      ...DAILY_RP,
      zoneEvents: DAILY_RP.zoneEvents.map((e) => (e.id === 2 ? { ...e, createdById: 'u-admin', createdByName: null } : e)),
      pctEvents: DAILY_RP.pctEvents.map((e) => (e.id === 1 ? { ...e, createdById: 'u-admin2', createdByName: null } : e)),
    }
    const rows = historyRows(data, nodes)
    expect(rows.find((r) => r.key === 'z2')).toMatchObject({ who: '-', whoKey: 'name:-' })
    expect(rows.find((r) => r.key === 'p1')).toMatchObject({ who: '-', whoKey: 'name:-' })
    expect(rows.find((r) => r.key === 'z3')).toMatchObject({ who: 'Thợ TPP', whoKey: 'u-tpp' })
  })
})
