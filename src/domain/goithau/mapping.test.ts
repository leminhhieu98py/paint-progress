import { describe, expect, it } from 'vitest'
import { RP_STATES, RP_STEPS, RP_ZONE_EVENTS, RP_ZONES } from './__fixtures__/dailyRp'
import { stepsToStages, zoneEventToNote, zoneToCell, zoneToMeshCell } from './mapping'

describe('stepsToStages', () => {
  it('maps a step to a Stage and sorts by seq', () => {
    const steps = RP_STEPS.filter((s) => s.itemId === 'it-truss').reverse()
    const stages = stepsToStages(steps)
    expect(stages.map((s) => s.seq)).toEqual([1, 2, 3, 4, 5])
    expect(stages[0]).toEqual({ id: 'st-t1', seq: 1, name: 'Lớp 1', color: '#fadb14', weight: 0.4 })
  })
})

describe('zoneToMeshCell / zoneToCell', () => {
  const s2 = RP_ZONES.find((z) => z.code === 'S2')!
  it('keeps only the mesh fields', () => {
    expect(zoneToMeshCell(s2)).toEqual({ code: 'S2', x: 0.1, y: 0, w: 0.1, h: 0.1, areaM2: 200 })
  })

  it('carries the corners of a zone drawn free', () => {
    const poly: [number, number][] = [[0.1, 0], [0.2, 0], [0.1, 0.1]]
    expect(zoneToMeshCell({ ...s2, poly }).poly).toEqual(poly)
    expect(zoneToCell({ ...s2, poly }).poly).toEqual(poly)
  })

  it('takes the stage and note from the state; none when there is no state', () => {
    const state = RP_STATES.find((s) => s.zoneId === 'z-s2')
    expect(zoneToCell(s2, state)).toEqual({
      id: 'z-s2', code: 'S2', x: 0.1, y: 0, w: 0.1, h: 0.1, areaM2: 200, stageId: 'st-s3', note: 'Xong lớp 3',
    })
    expect(zoneToCell(s2)).toMatchObject({ stageId: null, note: '' })
  })
})

describe('zoneEventToNote', () => {
  it('maps an event to a CellNote for CellStageModal.loadNotes', () => {
    const e = RP_ZONE_EVENTS.find((x) => x.id === 5)!
    expect(zoneEventToNote(e)).toEqual({
      id: 5, at: '2026-12-11T03:00:00Z', stageName: 'Lớp 3', note: 'Xong lớp 3', byName: 'Thợ TPP', byUsername: null,
      workName: null, byId: 'u-tpp', reportNote: null, reportHidden: false, reportEditedByName: null, reportEditedAt: null,
    })
  })
})
