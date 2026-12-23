import { describe, expect, it } from 'vitest'
import {
  codesNotReaching, paintLensColors, scaffoldLensColors, zoneColorMap, zoneColorOf,
  zoneLensColors, zoneLensLayers, zoneLensLayersByLayout, zonesOnLayout,
  PLANNED_FILL_OPACITY, SCAFFOLD_PENDING_COLOR, ZONE_PALETTE,
} from './lens'
import { groupStages } from './layoutStages'
import type { Cell, DeckLayout, Stage } from './types'

const STAGES: Stage[] = [
  { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.25 },
  { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.15 },
  { id: 's3', seq: 3, name: 'Tháo giáo', color: '#722ed1', weight: 0.6 },
]

const cell = (code: string, stageId: string | null): Cell => ({
  id: `id-${code}`, code, x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 10, stageId,
})

describe('paintLensColors', () => {
  it('gives each cell the colour of the stage it has reached', () => {
    expect(paintLensColors([cell('R1C1', 's2'), cell('R1C2', 's1')], STAGES)).toEqual({
      R1C1: '#bfbfbf',
      R1C2: '#fadb14',
    })
  })

  it('leaves a cell that has not started out of the map', () => {
    // Absent, not "coloured grey": DrawingCanvas renders an unlisted cell
    // unfilled, so the drawing shows through. A grey fill would hide the plan
    // under every bay nobody has touched -- which is most of a new deck.
    expect(paintLensColors([cell('R1C1', null)], STAGES)).toEqual({})
  })

  it('leaves out a cell whose stage belongs to another deck', () => {
    // Reachable while a deck switch is in flight: the previous deck's cells are
    // still in state when the new deck's stages arrive. Colouring by a stage
    // that is not in this list would throw or paint an undefined colour.
    expect(paintLensColors([cell('R1C1', 'foreign')], STAGES)).toEqual({})
  })
})

describe('scaffoldLensColors', () => {
  it('colours a cell that has reached the last stage with that stage colour', () => {
    expect(scaffoldLensColors([cell('R1C1', 's3')], STAGES).R1C1).toBe('#722ed1')
  })

  it('colours every cell short of the last stage as still scaffolded', () => {
    // Including one at the second-to-last stage. Scaffolding is up or it is
    // down; a bay at Coat 2 is painted but the scaffold is still there, and the
    // whole point of this lens is that it answers a different question from the
    // paint one.
    const colors = scaffoldLensColors([cell('R1C1', 's2'), cell('R1C2', null)], STAGES)
    expect(colors.R1C1).toBe(SCAFFOLD_PENDING_COLOR)
    expect(colors.R1C2).toBe(SCAFFOLD_PENDING_COLOR)
  })

  it('marks every cell pending when the deck declares no stages', () => {
    // A deck whose stage list failed to load reads as "nothing removed", never
    // as "everything removed" -- the safe direction for a number somebody
    // schedules a crane against.
    expect(scaffoldLensColors([cell('R1C1', 's3')], [])).toEqual({
      R1C1: SCAFFOLD_PENDING_COLOR,
    })
  })

  it('uses a pending colour no paint stage can be mistaken for', () => {
    // Measured, not asserted by eye: the first build gave pending the same grey
    // the pie gives "Chưa bắt đầu" (#d9d9d9), which sits next to Coat 2's
    // #bfbfbf. Side by side on a real deck the two lenses were indistinguishable
    // at a glance, which costs the second canvas its entire reason to exist.
    // Every colour this project's default template ships, plus the pie's two
    // neutrals, must stay clear of it.
    const palette = [
      '#fadb14', '#bfbfbf', '#52c41a', '#1677ff', '#722ed1', // DEFAULT_STAGE_TEMPLATE
      '#d9d9d9', '#8c8c8c',                                   // not-started, unmapped
    ]
    expect(palette).not.toContain(SCAFFOLD_PENDING_COLOR)

    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    const pending = rgb(SCAFFOLD_PENDING_COLOR)
    for (const other of palette) {
      const d = rgb(other).reduce((sum, c, i) => sum + (c - pending[i]) ** 2, 0) ** 0.5
      expect(d).toBeGreaterThan(60)
    }
  })

  it('reads the last stage by seq, not by array position', () => {
    // listLayoutStages sorts, but a caller assembling stages by hand need not, and
    // "the last element" would then call the wrong stage scaffolding removal.
    const unsorted = [STAGES[2], STAGES[0], STAGES[1]]
    expect(scaffoldLensColors([cell('R1C1', 's3')], unsorted).R1C1).toBe('#722ed1')
  })
})

describe('zoneLensColors', () => {
  const cells = [
    { id: 'c1', code: 'R1C1' },
    { id: 'c2', code: 'R1C2' },
    { id: 'c3', code: 'R2C1' },
  ]
  const zone = (id: string, cellIds: string[]) => ({ id, cellIds })

  it('gives every bay of a zone that zone\'s colour', () => {
    expect(zoneLensColors([zone('a', ['c1', 'c2'])], cells)).toEqual({
      R1C1: ZONE_PALETTE[0], R1C2: ZONE_PALETTE[0],
    })
  })

  it('gives each zone a different colour', () => {
    const colors = zoneLensColors([zone('a', ['c1']), zone('b', ['c3'])], cells)
    expect(colors.R1C1).not.toBe(colors.R2C1)
  })

  it('colours by position, so a table row and its bays are the same zone', () => {
    // The zone table lists from the same array in the same order.
    const colors = zoneLensColors([zone('a', ['c1']), zone('b', ['c3'])], cells)
    expect(colors.R1C1).toBe(ZONE_PALETTE[0])
    expect(colors.R2C1).toBe(ZONE_PALETTE[1])
  })

  it('repeats the palette rather than running out', () => {
    // Eleven zones on one coat is not a plan anybody reads by colour alone, and
    // a generated eleventh colour would be worse than a repeated one.
    const many = Array.from({ length: 11 }, (_, i) => zone(`z${i}`, ['c1']))
    expect(() => zoneLensColors(many, cells)).not.toThrow()
    expect(zoneLensColors([many[10]], cells).R1C1).toBe(ZONE_PALETTE[0])
  })

  it('leaves a bay in no zone out of the map', () => {
    // "Not planned" is the common case on this lens; a fill would hide the
    // drawing under most of the deck.
    expect(zoneLensColors([zone('a', ['c1'])], cells).R2C1).toBeUndefined()
  })

  it('ignores a cell id that is not on this deck', () => {
    expect(zoneLensColors([zone('a', ['c1', 'nope'])], cells)).toEqual({
      R1C1: ZONE_PALETTE[0],
    })
  })

  it('gives every palette colour a distinct value', () => {
    // A duplicate would silently make two zones look like one.
    expect(new Set(ZONE_PALETTE).size).toBe(ZONE_PALETTE.length)
  })
})

describe('codesNotReaching', () => {
  const stages: Stage[] = [
    { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.5 },
    { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.3 },
    { id: 's3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.2 },
  ]
  const cell = (code: string, stageId: string | null): Cell => ({
    id: code, code, x: 0, y: 0, w: 0.1, h: 0.1, areaM2: 10, stageId,
  })

  it('names the bays that have not got this far yet', () => {
    const cells = [cell('R1C1', null), cell('R1C2', 's1'), cell('R1C3', 's2'), cell('R1C4', 's3')]
    // Cumulative: a bay at Coat 3 has been through Coat 2, so it is not
    // pending for Coat 2. Only the two behind it are.
    expect(codesNotReaching(cells, stages, 's2')).toEqual(['R1C1', 'R1C2'])
  })

  it('counts a bay sitting exactly on the stage as done, not pending', () => {
    expect(codesNotReaching([cell('R1C1', 's2')], stages, 's2')).toEqual([])
  })

  it('treats a not-started bay as pending for the very first stage', () => {
    expect(codesNotReaching([cell('R1C1', null)], stages, 's1')).toEqual(['R1C1'])
  })

  it('returns nothing for a stage this deck does not declare', () => {
    // Reachable while a stage list is being edited: the filter still holds an
    // id the deck no longer has. Hatching every bay would read as a deck where
    // nothing has been done.
    expect(codesNotReaching([cell('R1C1', null)], stages, 'deleted')).toEqual([])
  })

  it('treats a bay pointing at a stage this deck does not declare as not started', () => {
    // The same window a stage deletion opens, seen from the cell side.
    expect(codesNotReaching([cell('R1C1', 'gone')], stages, 's1')).toEqual(['R1C1'])
  })
})

describe('zoneColorOf', () => {
  it('uses the colour the admin chose, whatever the palette says', () => {
    expect(zoneColorOf({ color: '#123456' }, 0, ['#eb2f96'])).toBe('#123456')
  })

  it('skips palette entries a stage on this deck already wears', () => {
    // Item 6: a zone drawn in Coat 2's colour reads as Coat 2. The first
    // palette entry is taken, so the second is handed out.
    expect(zoneColorOf({ color: null }, 0, ['#eb2f96'])).toBe('#13c2c2')
  })

  it('compares colours case-insensitively', () => {
    expect(zoneColorOf({ color: null }, 0, ['#EB2F96'])).toBe('#13c2c2')
    expect(zoneColorOf({ color: '#ABCDEF' }, 0, [])).toBe('#abcdef')
  })

  it('falls back to the palette entry at the index when everything is taken', () => {
    expect(zoneColorOf({ color: null }, 3, ZONE_PALETTE)).toBe(ZONE_PALETTE[3])
  })
})

describe('zoneColorMap', () => {
  it('never gives two unset zones on one coat the same colour', () => {
    const map = zoneColorMap([{ id: 'z1', color: null }, { id: 'z2', color: null }], [])
    expect(map.z1).toBe('#eb2f96')
    expect(map.z2).toBe('#13c2c2')
  })

  it('keeps an unset zone off a colour a chosen zone already holds', () => {
    const map = zoneColorMap([{ id: 'z1', color: '#13c2c2' }, { id: 'z2', color: null }], ['#eb2f96'])
    expect(map.z1).toBe('#13c2c2')
    expect(map.z2).toBe('#fa8c16')
  })
})

describe('zoneLensLayers', () => {
  const stages: Stage[] = [
    { id: 's1', seq: 1, name: 'Coat 1', color: '#fadb14', weight: 0.4 },
    { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.6 },
  ]
  const cells = [cell('A', 's2'), cell('B', 's2'), cell('C', 's1'), cell('D', null)]
  const zones = [{ id: 'z1', cellIds: ['id-A', 'id-C'] }]
  const colors = { z1: '#eb2f96' }

  it('fills a reached bay in its zone colour, solid', () => {
    const layers = zoneLensLayers(cells, stages, stages[1], zones, colors)
    expect(layers.colors.A).toBe('#eb2f96')
    expect(layers.opacities.A).toBeUndefined()
    expect(layers.outlines.A).toBeUndefined()
  })

  it('fills a reached bay outside every zone in the coat colour', () => {
    const layers = zoneLensLayers(cells, stages, stages[1], zones, colors)
    expect(layers.colors.B).toBe('#bfbfbf')
    expect(layers.outlines.B).toBeUndefined()
  })

  it('tints and outlines a planned bay that has not reached the coat', () => {
    // Item 5: this is the bay that used to vanish. Linh drew four zones on
    // Topcoat and saw a white deck because nothing had reached Topcoat yet.
    const layers = zoneLensLayers(cells, stages, stages[1], zones, colors)
    expect(layers.colors.C).toBe('#eb2f96')
    expect(layers.opacities.C).toBe(PLANNED_FILL_OPACITY)
    expect(layers.outlines.C).toBe('#eb2f96')
  })

  it('leaves an unplanned, unreached bay alone', () => {
    const layers = zoneLensLayers(cells, stages, stages[1], zones, colors)
    expect(layers.colors.D).toBeUndefined()
    expect(layers.opacities.D).toBeUndefined()
    expect(layers.outlines.D).toBeUndefined()
  })

  it('names the reached bays so the panel can sum their area', () => {
    const layers = zoneLensLayers(cells, stages, stages[1], zones, colors)
    expect(layers.reachedCodes).toEqual(['A', 'B'])
  })
})

describe('zone layers per layout (R8-SAN-8)', () => {
  const layout = (id: string, seq: number): DeckLayout => ({
    id, deckId: 'd1', seq, name: `Bản vẽ ${seq}`, imagePath: null, imageW: null, imageH: null,
    drawingName: null, drawingPage: null, totalQty: 100, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  })
  const L1 = layout('L1', 1)
  const L2 = layout('L2', 2)
  const stages = STAGES
  // R1C1 on both faces (codes are unique per layout only, R8-SAN-7).
  const top: Cell = { ...cell('R1C1', 's2'), id: 'top', layoutId: 'L1' }
  const bottom: Cell = { ...cell('R1C1', null), id: 'bottom', layoutId: 'L2' }
  const zones = [
    { id: 'zA', cellIds: ['top'], layoutId: 'L1' },
    { id: 'zB', cellIds: ['bottom'], layoutId: 'L2' },
  ]
  const colors = { zA: '#eb2f96', zB: '#13c2c2' }

  it('keeps the zones of one layout, or every zone when no layout is named', () => {
    expect(zonesOnLayout(zones, 'L2').map((z) => z.id)).toEqual(['zB'])
    expect(zonesOnLayout(zones, null).map((z) => z.id)).toEqual(['zA', 'zB'])
  })

  it('leaves out a zone that names no layout once a layout is named', () => {
    const legacy: { id: string; cellIds: string[]; layoutId?: string }[] = [{ id: 'z0', cellIds: [] }]
    expect(zonesOnLayout(legacy, 'L1')).toEqual([])
  })

  it('draws each layout from its own bays and zones, so a repeated code never borrows the other face', () => {
    const byLayout = zoneLensLayersByLayout([L1, L2], [top, bottom], { stages, layoutStages: undefined }, stages[1], zones, colors)
    // L1: R1C1 reached Coat 2, in zone A: solid zone A.
    expect(byLayout.L1.colors).toEqual({ R1C1: '#eb2f96' })
    expect(byLayout.L1.opacities).toEqual({})
    // L2: R1C1 not started, planned in zone B: faint zone B, dashed.
    expect(byLayout.L2.colors).toEqual({ R1C1: '#13c2c2' })
    expect(byLayout.L2.opacities).toEqual({ R1C1: PLANNED_FILL_OPACITY })
    expect(byLayout.L2.outlines).toEqual({ R1C1: '#13c2c2' })
  })

  it('gives a deck with one layout every bay and every zone, as zoneLensLayers does', () => {
    const legacyCell: Cell = { ...cell('R1C1', 's2'), id: 'top' }
    const byLayout = zoneLensLayersByLayout([L1], [legacyCell], { stages, layoutStages: undefined }, stages[1], [{ id: 'zA', cellIds: ['top'] }], colors)
    expect(byLayout.L1).toEqual(zoneLensLayers([legacyCell], stages, stages[1], [{ id: 'zA', cellIds: ['top'] }], colors))
  })
})

describe('zoneLensLayersByLayout with a step list per drawing (0065)', () => {
  const layout = (id: string, seq: number): DeckLayout => ({
    id, deckId: 'd1', seq, name: id, imagePath: null, imageW: null, imageH: null, drawingName: null,
    drawingPage: null, totalQty: 100, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  })
  const step = (id: string, seq: number, name: string, color: string): Stage => ({ id, seq, name, color, weight: 0.5 })
  // Neither list is a prefix of the other: A,B and A,C; grouped A1 B2 C3, while C is seq 2 on L2.
  const own1 = [step('a1', 1, 'A', '#111111'), step('b1', 2, 'B', '#222222')]
  const own2 = [step('a2', 1, 'A', '#333333'), step('c2', 2, 'C', '#444444')]
  const steps = {
    stages: groupStages([{ layoutId: 'L1', weight: 0.5, stages: own1 }, { layoutId: 'L2', weight: 0.5, stages: own2 }]),
    layoutStages: new Map([['L1', own1], ['L2', own2]]),
  }
  const layouts = [layout('L1', 1), layout('L2', 2)]
  const cells: Cell[] = [
    { ...cell('R1C1', 'b1'), id: 'p', layoutId: 'L1' }, { ...cell('R1C2', null), id: 'q', layoutId: 'L1' },
    { ...cell('R1C1', 'c2'), id: 'r', layoutId: 'L2' }, { ...cell('R1C2', 'a2'), id: 's', layoutId: 'L2' },
  ]
  const layers = (name: string) => zoneLensLayersByLayout(
    layouts, cells, steps, steps.stages.find((s) => s.name === name)!, [], {},
  )

  it('measures «reached» in each drawing\'s own list, in its own colour', () => {
    expect(layers('A').L1.colors).toEqual({ R1C1: '#111111' })
    expect(layers('A').L2.colors).toEqual({ R1C1: '#333333', R1C2: '#333333' })
    // Against the grouped seq 3 no bay of L2 would ever reach C.
    expect(layers('C').L2.reachedCodes).toEqual(['R1C1'])
  })

  it('draws nothing on a drawing that lacks the step', () => {
    const none = { colors: {}, opacities: {}, outlines: {}, reachedCodes: [] }
    expect(layers('C').L1).toEqual(none)
    expect(layers('B').L2).toEqual(none)
  })
})
