import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_LAYOUTS, lastLayoutKey, openingLayout, rememberLayout } from './lastLayout'

const LAYOUTS = [{ id: 'L1' }, { id: 'L2' }, { id: 'L3' }]

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('last layout per deck (R8-SAN-9)', () => {
  it('keys the memory by deck', () => {
    expect(lastLayoutKey('d1')).toBe('pp:lastLayout:d1')
  })

  it('opens the first layout when nothing is remembered', () => {
    expect(openingLayout('d1', LAYOUTS)).toBe('L1')
  })

  it('opens the layout last chosen on this deck, «Tất cả» included', () => {
    rememberLayout('d1', 'L2')
    expect(sessionStorage.getItem('pp:lastLayout:d1')).toBe('L2')
    expect(openingLayout('d1', LAYOUTS)).toBe('L2')
    rememberLayout('d1', ALL_LAYOUTS)
    expect(openingLayout('d1', LAYOUTS)).toBe(ALL_LAYOUTS)
  })

  it('keeps each deck\'s own layout', () => {
    rememberLayout('d1', 'L2')
    rememberLayout('d2', 'L3')
    expect(openingLayout('d1', LAYOUTS)).toBe('L2')
    expect(openingLayout('d2', LAYOUTS)).toBe('L3')
  })

  it('falls back to the first layout when the remembered one is gone', () => {
    rememberLayout('d1', 'gone')
    expect(openingLayout('d1', LAYOUTS)).toBe('L1')
  })

  it('answers null for a deck with no layout', () => {
    expect(openingLayout('d1', [])).toBeNull()
  })

  it('still opens a layout when the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    expect(() => rememberLayout('d1', 'L2')).not.toThrow()
    expect(openingLayout('d1', LAYOUTS)).toBe('L1')
  })
})
