import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lastDeckKey, rememberedDeckId, rememberDeck } from './lastDeck'

const DECKS = [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }]

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('last deck per project (GS-02)', () => {
  it('keys the memory by project', () => {
    expect(lastDeckKey('p1')).toBe('pp:lastDeck:p1')
  })

  it('names no deck when nothing is remembered', () => {
    expect(rememberedDeckId('p1', DECKS)).toBeNull()
  })

  it('opens the deck last chosen in this project', () => {
    rememberDeck('p1', 'd2')
    expect(sessionStorage.getItem('pp:lastDeck:p1')).toBe('d2')
    expect(rememberedDeckId('p1', DECKS)).toBe('d2')
  })

  it('keeps each project\'s own deck', () => {
    rememberDeck('p1', 'd2')
    rememberDeck('p2', 'd3')
    expect(rememberedDeckId('p1', DECKS)).toBe('d2')
    expect(rememberedDeckId('p2', DECKS)).toBe('d3')
  })

  it('names none when the remembered one is no longer offered', () => {
    rememberDeck('p1', 'gone')
    expect(rememberedDeckId('p1', DECKS)).toBeNull()
  })

  it('opens nothing for a project with no deck', () => {
    rememberDeck('p1', 'd2')
    expect(rememberedDeckId('p1', [])).toBeNull()
  })

  it('names none when storage cannot be read', () => {
    rememberDeck('p1', 'd2')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    expect(rememberedDeckId('p1', DECKS)).toBeNull()
  })

  it('carries on when storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(() => rememberDeck('p1', 'd2')).not.toThrow()
  })
})
