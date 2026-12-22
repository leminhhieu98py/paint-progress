import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cell, Stage } from '../domain/types'
import { renderDeckDrawing, renderPlanDrawing } from './deckSnapshot'

/*
  jsdom has no canvas and never loads an image: both are stubbed. The context
  records what was filled or stroked, so the pictures' shapes are asserted
  without a real canvas; `path` is the outline traced since the last beginPath.
*/
let ops: { op: string; style: unknown; at: unknown; width?: number }[]

class FakeImage {
  onload: (() => void) | null = null
  set src(_url: string) {
    queueMicrotask(() => this.onload?.())
  }
}

beforeEach(() => {
  ops = []
  vi.stubGlobal('Image', FakeImage)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
    let path: number[][] = []
    const ctx = {
      fillStyle: '' as unknown,
      strokeStyle: '' as unknown,
      globalAlpha: 1,
      lineWidth: 1,
      fillRect: (...at: number[]) => ops.push({ op: 'fillRect', style: ctx.fillStyle, at }),
      strokeRect: (...at: number[]) => ops.push({ op: 'strokeRect', style: ctx.strokeStyle, at }),
      beginPath: () => { path = [] },
      moveTo: (...p: number[]) => path.push(p),
      lineTo: (...p: number[]) => path.push(p),
      closePath: () => {},
      fill: () => ops.push({ op: 'fill', style: ctx.fillStyle, at: path }),
      stroke: () => ops.push({ op: 'stroke', style: ctx.strokeStyle, at: path, width: ctx.lineWidth }),
      clip: () => ops.push({ op: 'clip', style: null, at: path }),
      save: () => {},
      restore: () => ops.push({ op: 'restore', style: null, at: null }),
      drawImage: () => {},
      fillText: () => {},
      measureText: () => ({ width: 10 }),
    }
    return ctx
  } as unknown as HTMLCanvasElement['getContext'])
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,UE5H')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const STAGES: Stage[] = [{ id: 's1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 1 }]
const CELLS: Cell[] = [
  { id: 'c1', code: 'R1C1', x: 0.5, y: 0.5, w: 0.5, h: 0.5, areaM2: 1, stageId: 's1' },
  { id: 'c2', code: 'X1', x: 0, y: 0, w: 0.5, h: 0.5, areaM2: 1, stageId: 's1', poly: [[0, 0], [0.5, 0], [0, 0.5]] },
]
/** X1 in the 1400 × 700 picture. */
const OUTLINE = [[0, 0], [700, 0], [0, 350]]

describe('pictures of bays drawn free (R9B-SHAPE)', () => {
  it('the deck\'s drawing fills the shape, a rectangle as before', async () => {
    expect(await renderDeckDrawing('u', 2000, 1000, CELLS, STAGES)).toBe('UE5H')
    expect(ops.slice(1)).toEqual([
      { op: 'fillRect', style: '#1677ff', at: [700, 350, 700, 350] },
      { op: 'fill', style: '#1677ff', at: OUTLINE },
    ])
  })

  it('the plan picture fills, tints and frames the shape, the frame inside it', async () => {
    const zone = { id: 'z1', name: 'Zone 1', stageId: 's1', startDate: null, finishDate: null, color: null, cellIds: ['c1', 'c2'] }
    await renderPlanDrawing('u', 2000, 1000, CELLS, STAGES, STAGES[0], [zone], { z1: '#aa0000' })
    const shaped = ops.filter((o) => ['fill', 'stroke', 'clip'].includes(o.op))
    expect(shaped).toEqual([
      { op: 'fill', style: '#1677ff', at: OUTLINE },
      { op: 'fill', style: '#aa0000', at: OUTLINE },
      // Twice the width of a rectangle's frame, its outer half cut off.
      { op: 'clip', style: null, at: OUTLINE },
      { op: 'stroke', style: '#aa0000', at: OUTLINE, width: 6 },
    ])
    expect(ops.filter((o) => o.op === 'strokeRect')[0]).toEqual({ op: 'strokeRect', style: '#aa0000', at: [701.5, 351.5, 697, 347] })
  })
})
