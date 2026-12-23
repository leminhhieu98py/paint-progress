import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cell } from '../../domain/types'
import { applyCellChanges, createCellBuffer, type CellChanges } from './cellBuffer'

const cell = (id: string, areaM2 = 1): Cell => ({
  id, code: id, x: 0, y: 0, w: 0.1, h: 0.1, areaM2, stageId: null, note: '',
})

const setup = (landed: () => Promise<boolean> = () => Promise.resolve(true)) => {
  const apply = vi.fn<(changes: CellChanges) => void>()
  const reread = vi.fn(landed)
  return { apply, reread, buffer: createCellBuffer({ apply, reread }) }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('createCellBuffer', () => {
  it('applies a handful of changes in one update, the last one of a bay winning', () => {
    const { apply, reread, buffer } = setup()
    buffer.push('a', cell('a', 1))
    buffer.push('b', cell('b', 2))
    buffer.push('a', cell('a', 3))
    buffer.push('b', null)
    expect(apply).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(apply).toHaveBeenCalledTimes(1)
    expect([...apply.mock.calls[0][0]]).toEqual([['a', cell('a', 3)], ['b', null]])
    vi.advanceTimersByTime(60_000)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(reread).not.toHaveBeenCalled()
  })

  it('re-reads the deck once, when the burst is over, instead of applying more than 50', async () => {
    const { apply, reread, buffer } = setup()
    for (let i = 0; i < 300; i += 1) {
      buffer.push(`c${i}`, cell(`c${i}`))
      vi.advanceTimersByTime(3)
    }
    await vi.advanceTimersByTimeAsync(5_000)
    expect(reread).toHaveBeenCalledTimes(1)
    // The first 50, applied as they came.
    expect(apply.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('applies separate edits as they come, however many over the day', () => {
    const { apply, reread, buffer } = setup()
    for (let i = 0; i < 80; i += 1) {
      buffer.push(`c${i}`, cell(`c${i}`))
      vi.advanceTimersByTime(1_000)
    }
    expect(apply).toHaveBeenCalledTimes(80)
    expect(reread).not.toHaveBeenCalled()
  })

  it('does not wait for ever on a burst that never pauses', async () => {
    const { reread, buffer } = setup()
    for (let i = 0; i < 5_000; i += 1) {
      buffer.push(`c${i}`, cell(`c${i}`))
      await vi.advanceTimersByTimeAsync(1)
    }
    expect(reread.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(reread.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('applies what arrived during the re-read after it, and never two re-reads at once', async () => {
    let land: (ok: boolean) => void = () => {}
    const { apply, reread, buffer } = setup(() => new Promise((r) => { land = r }))
    for (let i = 0; i < 60; i += 1) buffer.push(`c${i}`, cell(`c${i}`))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reread).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 60; i += 1) buffer.push(`late${i % 5}`, cell(`late${i % 5}`, i))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(reread).toHaveBeenCalledTimes(1)
    expect(apply).not.toHaveBeenCalled()
    land(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(apply).toHaveBeenCalledTimes(1)
    expect([...apply.mock.calls[0][0].keys()]).toEqual(['late0', 'late1', 'late2', 'late3', 'late4'])
  })

  it('loses nothing when the re-read fails: everything pending is applied in one update', async () => {
    const { apply, reread, buffer } = setup(() => Promise.resolve(false))
    for (let i = 0; i < 60; i += 1) buffer.push(`c${i}`, cell(`c${i}`))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reread).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply.mock.calls[0][0].size).toBe(60)
  })

  it('does nothing more once disposed, full or in the middle of a re-read', async () => {
    let land: (ok: boolean) => void = () => {}
    const full = setup()
    for (let i = 0; i < 300; i += 1) full.buffer.push(`c${i}`, cell(`c${i}`))
    full.buffer.dispose()
    full.buffer.push('x', cell('x'))
    const reading = setup(() => new Promise((r) => { land = r }))
    for (let i = 0; i < 300; i += 1) reading.buffer.push(`c${i}`, cell(`c${i}`))
    await vi.advanceTimersByTimeAsync(1_000)
    reading.buffer.dispose()
    land(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(full.apply).not.toHaveBeenCalled()
    expect(full.reread).not.toHaveBeenCalled()
    expect(reading.apply).not.toHaveBeenCalled()
  })
})

describe('applyCellChanges', () => {
  it('replaces, removes and appends in one pass, keeping the order', () => {
    const next = applyCellChanges(
      [cell('a'), cell('b'), cell('c')],
      new Map<string, Cell | null>([['b', null], ['c', cell('c', 9)], ['d', cell('d')], ['gone', null]]),
    )
    expect(next).toEqual([cell('a'), cell('c', 9), cell('d')])
  })
})
