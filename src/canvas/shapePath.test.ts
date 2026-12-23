import { describe, expect, it } from 'vitest'
import { noteFlag, tracePoly } from './shapePath'
import type { Point } from '../domain/types'

const TRIANGLE: Point[] = [[0.1, 0.5], [0.5, 0.1], [0.5, 0.5]]

describe('tracePoly', () => {
  it('walks the corners in picture pixels and closes', () => {
    const calls: unknown[] = []
    tracePoly({
      moveTo: (x, y) => { calls.push(['M', x, y]) },
      lineTo: (x, y) => { calls.push(['L', x, y]) },
      closePath: () => { calls.push('Z') },
    }, TRIANGLE, 1000, 100)
    expect(calls).toEqual([['M', 100, 50], ['L', 500, 10], ['L', 500, 50], 'Z'])
  })
})

describe('noteFlag', () => {
  it('sits in the corner furthest to the top right, along its two sides', () => {
    const [x1, y1, x, y, x2, y2] = noteFlag(TRIANGLE, 100, 100, 10)
    expect([x, y]).toEqual([50, 10])
    // 10 px down the vertical side, 10 px along the slope.
    expect([x2, y2]).toEqual([50, 20])
    expect(Math.hypot(x1 - x, y1 - y)).toBeCloseTo(10, 9)
    expect((x - x1) / (y1 - y)).toBeCloseTo(1, 9)
  })

  it('never runs past the end of a short side', () => {
    const chip: Point[] = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.13], [0.1, 0.5]]
    expect(noteFlag(chip, 100, 100, 10).slice(4)).toEqual([50, expect.closeTo(13, 9)])
  })
})
