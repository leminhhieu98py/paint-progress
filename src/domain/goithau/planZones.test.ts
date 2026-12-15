import { describe, expect, it } from 'vitest'
import { RP_ITEMS, RP_PLAN_ZONES, RP_STATES, RP_STEPS, RP_ZONES } from './__fixtures__/dailyRp'
import {
  liveMembers, planLinesOfZone, planOverlay, planZoneAsZone, planZoneDraftError, zonesBelowStep,
} from './planZones'
import type { GtPlanZone, GtZone } from './types'

const KHU_A = RP_PLAN_ZONES[0]
const zone = (id: string) => RP_ZONES.find((z) => z.id === id) as GtZone
const KHU_C: GtPlanZone = { ...KHU_A, id: 'pz-c', stepId: 'st-s1', name: 'Khu C', color: '#13c2c2', zoneIds: ['z-s3'] }
const KHU_T: GtPlanZone = { ...KHU_A, id: 'pz-t', itemId: 'it-truss', stepId: 'st-t2', name: 'Khu T', zoneIds: ['z-t1', 'z-t2'] }
const FLOOR: GtPlanZone = { ...KHU_A, id: 'pz-f', itemId: 'it-floor', stepId: 'st-f1', name: 'Sàn', zoneIds: ['z-f1'] }
const moved = RP_ZONES.map((z) => (z.id === 'z-s4' ? { ...z, itemId: 'it-truss' } : z))

describe('liveMembers / planZoneAsZone (CR3-13)', () => {
  it('keeps the members still on the plan zone’s item, in member order', () => {
    expect(liveMembers(KHU_A, RP_ZONES)).toEqual(['z-s2', 'z-s3', 'z-s4'])
    expect(liveMembers(KHU_A, moved)).toEqual(['z-s2', 'z-s3'])
    expect(liveMembers({ ...KHU_A, zoneIds: ['z-gone', 'z-s2'] }, RP_ZONES)).toEqual(['z-s2'])
  })

  it('is a main-module Zone whose cells are the zone ids', () => {
    expect(planZoneAsZone(KHU_A, moved)).toEqual({
      id: 'pz-a', name: 'Khu A', stageId: 'st-s3', startDate: '2026-12-12', finishDate: '2026-12-16', color: null,
      cellIds: ['z-s2', 'z-s3'],
    })
  })
})

describe('planLinesOfZone (R3-PZ)', () => {
  it('gives the CellStageModal lines of a zone, by step seq', () => {
    expect(planLinesOfZone(RP_PLAN_ZONES, zone('z-s3'), RP_STEPS)).toEqual([{ name: 'Khu A', stageName: 'Lớp 3', range: '12/12 – 16/12' }])
    expect(planLinesOfZone([KHU_A, KHU_C], zone('z-s3'), RP_STEPS).map((l) => l.name)).toEqual(['Khu C', 'Khu A'])
    expect(planLinesOfZone(RP_PLAN_ZONES, zone('z-s1'), RP_STEPS)).toEqual([])
    expect(planLinesOfZone(RP_PLAN_ZONES, { ...zone('z-s4'), itemId: 'it-truss' }, RP_STEPS)).toEqual([])
  })
})

describe('zonesBelowStep (GT-PLAN-5)', () => {
  it('sends only the members below the step: [S3, S4], 200 m², S2 skipped', () => {
    expect(zonesBelowStep(KHU_A, RP_ZONES, RP_STATES, RP_STEPS)).toEqual({ zoneIds: ['z-s3', 'z-s4'], areaM2: 200, skipped: 1 })
  })

  it('ignores stale members and skips everything at or past the step', () => {
    expect(zonesBelowStep(KHU_A, moved, RP_STATES, RP_STEPS)).toEqual({ zoneIds: ['z-s3'], areaM2: 100, skipped: 1 })
    expect(zonesBelowStep({ ...KHU_A, stepId: 'st-s1' }, RP_ZONES, RP_STATES, RP_STEPS)).toEqual({ zoneIds: ['z-s4'], areaM2: 100, skipped: 2 })
  })
})

describe('planOverlay (GT-PLAN-4)', () => {
  it('outlines the zones of the shown plan zones by code, with labels and a legend', () => {
    const o = planOverlay({ planZones: [KHU_A, KHU_T, FLOOR], zones: RP_ZONES, steps: RP_STEPS, items: RP_ITEMS, itemId: null, stepId: null })
    expect(o.outlineColors).toEqual({ S2: '#eb2f96', S3: '#eb2f96', S4: '#eb2f96', T1: '#13c2c2', T2: '#13c2c2' })
    expect(o.labels.map((l) => [l.id, l.name, l.range])).toEqual([['pz-a', 'Khu A', '12/12 – 16/12'], ['pz-t', 'Khu T', '12/12 – 16/12']])
    expect(o.labels[0].x).toBeCloseTo(0.1, 9)
    expect(o.labels[0].w).toBeCloseTo(0.3, 9)
    expect(o.legend).toEqual([
      { id: 'pz-a', color: '#eb2f96', text: 'Khu A · Lớp 3 · 12/12 – 16/12', itemId: 'it-struct' },
      { id: 'pz-t', color: '#13c2c2', text: 'Khu T · Lớp 2 · 12/12 – 16/12', itemId: 'it-truss' },
    ])
  })

  it('filters by item and step, and colours a shared zone by the highest step', () => {
    const both = planOverlay({ planZones: [KHU_C, KHU_A], zones: RP_ZONES, steps: RP_STEPS, items: RP_ITEMS, itemId: 'it-struct', stepId: null })
    expect(both.outlineColors.S3).toBe(both.legend.find((l) => l.id === 'pz-a')?.color)
    expect(both.outlineColors.S3).not.toBe('#13c2c2')
    const one = planOverlay({ planZones: [KHU_C, KHU_A], zones: RP_ZONES, steps: RP_STEPS, items: RP_ITEMS, itemId: null, stepId: 'st-s1' })
    expect(one.outlineColors).toEqual({ S3: '#13c2c2' })
    expect(planOverlay({ planZones: [KHU_A], zones: RP_ZONES, steps: RP_STEPS, items: RP_ITEMS, itemId: 'it-truss', stepId: null }).legend).toEqual([])
  })
})

describe('planZoneDraftError (§2.3 steps 5–8, client part)', () => {
  const ok = { name: 'Khu A', stepId: 'st-s3', startDate: '2026-12-12', endDate: '2026-12-16', color: null, zoneIds: ['z-s2'] }

  it('accepts a valid draft and refuses in the server’s order', () => {
    expect(planZoneDraftError(ok, RP_STEPS)).toBeNull()
    expect(planZoneDraftError({ ...ok, stepId: null }, RP_STEPS)).toBe('Chọn bước')
    expect(planZoneDraftError({ ...ok, stepId: 'st-gone' }, RP_STEPS)).toBe('Không tìm thấy bước')
    expect(planZoneDraftError({ ...ok, name: '  ' }, RP_STEPS)).toBe('Nhập tên zone kế hoạch')
    expect(planZoneDraftError({ ...ok, name: 'x'.repeat(101) }, RP_STEPS)).toBe('Tên zone kế hoạch tối đa 100 ký tự')
    expect(planZoneDraftError({ ...ok, startDate: null }, RP_STEPS)).toBe('Chọn ngày bắt đầu và ngày kết thúc')
    expect(planZoneDraftError({ ...ok, endDate: '2026-12-11' }, RP_STEPS)).toBe('Ngày kết thúc không được trước ngày bắt đầu')
    expect(planZoneDraftError({ ...ok, color: 'red' }, RP_STEPS)).toBe('Màu zone kế hoạch không hợp lệ')
    expect(planZoneDraftError({ ...ok, color: '#FADB14' }, RP_STEPS)).toBe('Màu zone kế hoạch trùng màu bước «Lớp 1»')
    expect(planZoneDraftError({ ...ok, color: '#13C2C2' }, RP_STEPS)).toBeNull()
    expect(planZoneDraftError({ ...ok, zoneIds: [] }, RP_STEPS)).toBe('Chọn ít nhất một zone')
    expect(planZoneDraftError({ ...ok, zoneIds: Array.from({ length: 2001 }, (_, i) => `z${i}`) }, RP_STEPS)).toBe('Tối đa 2000 zone một lần')
    expect(planZoneDraftError({ ...ok, zoneIds: ['z-s2', 'z-s2'] }, RP_STEPS)).toBeNull()
  })
})
