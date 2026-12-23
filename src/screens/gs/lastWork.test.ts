import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lastDeckKey } from './lastDeck'
import {
  NO_WORK, decksOfWork, defaultWorkId, lastWorkKey, openWork, openingOf, rememberOpen, rememberWork, settleOpen,
  type WorkOfDecks,
} from './lastWork'

const work = (id: string, over: Partial<WorkOfDecks> = {}): WorkOfDecks => ({
  id, kind: 'bays', counts: true, weight: 0.5, deckIds: [], ...over,
})
const DECKS = [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }, { id: 'd4' }]
const WORKS = [
  work('m', { kind: 'manual' }),
  work('u', { counts: false, deckIds: ['d2', 'd3'] }),
  work('a', { deckIds: ['d1', 'd2'] }),
  work('b', { deckIds: ['d2', 'd3'] }),
  work('e'),
]

beforeEach(() => { sessionStorage.clear() })
afterEach(() => { vi.restoreAllMocks() })

describe('defaultWorkId', () => {
  it('is the first bays work that counts and weighs, else the first bays work, else the first', () => {
    expect(defaultWorkId(WORKS)).toBe('a')
    expect(defaultWorkId([work('m', { kind: 'manual' }), work('z', { weight: 0 }), work('u', { counts: false })])).toBe('z')
    expect(defaultWorkId([work('m', { kind: 'manual' }), work('n', { kind: 'manual' })])).toBe('m')
    expect(defaultWorkId([])).toBeNull()
  })
})

describe('decksOfWork', () => {
  it('lists a work\'s decks, or those in no work, in deck order', () => {
    expect(decksOfWork('b', WORKS, DECKS).map((d) => d.id)).toEqual(['d2', 'd3'])
    expect(decksOfWork(NO_WORK, WORKS, DECKS).map((d) => d.id)).toEqual(['d4'])
    expect(decksOfWork('m', WORKS, DECKS)).toEqual([])
    expect(decksOfWork(null, WORKS, DECKS)).toEqual([])
  })
})

describe('openingOf', () => {
  it('opens the default work on its first deck in a fresh tab', () => {
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: 'a', deckId: 'd1' })
  })

  it('opens the work and the deck last chosen in this project, and no other project\'s', () => {
    rememberOpen('p1', { workId: 'b', deckId: 'd3' })
    expect(sessionStorage.getItem(lastWorkKey('p1'))).toBe('b')
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: 'b', deckId: 'd3' })
    expect(openingOf('p2', WORKS, DECKS)).toEqual({ workId: 'a', deckId: 'd1' })
  })

  it('opens a last work without a deck, whatever deck was open before', () => {
    rememberOpen('p1', { workId: 'a', deckId: 'd2' })
    rememberOpen('p1', { workId: 'm', deckId: null })
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: 'm', deckId: null })
  })

  it('falls back to the default when the last work is gone or no longer readable', () => {
    rememberWork('p1', 'gone')
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: 'a', deckId: 'd1' })
    rememberWork('p1', NO_WORK)
    expect(openingOf('p1', WORKS, DECKS.slice(0, 3))).toEqual({ workId: 'a', deckId: 'd1' })
  })

  it('follows the last deck to a work it is in, never hiding it', () => {
    sessionStorage.setItem(lastDeckKey('p1'), 'd3')
    // No work chosen yet, and one chosen that does not have the deck.
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: 'b', deckId: 'd3' })
    rememberWork('p1', 'a')
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: 'b', deckId: 'd3' })
    sessionStorage.setItem(lastDeckKey('p1'), 'd4')
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: NO_WORK, deckId: 'd4' })
  })

  it('opens the decks of no work when there is no work, and nothing in an empty project', () => {
    expect(openingOf('p1', [], DECKS)).toEqual({ workId: NO_WORK, deckId: 'd1' })
    expect(openingOf('p1', [], [])).toEqual({ workId: null, deckId: null })
  })

  it('opens the default when the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    expect(() => rememberOpen('p1', { workId: 'b', deckId: 'd3' })).not.toThrow()
    expect(openingOf('p1', WORKS, DECKS)).toEqual({ workId: 'a', deckId: 'd1' })
  })
})

describe('openWork', () => {
  it('keeps the open deck when the work has it, else the last one there, else the first', () => {
    expect(openWork('p1', 'b', WORKS, DECKS, 'd3').deckId).toBe('d3')
    expect(openWork('p1', 'b', WORKS, DECKS, 'd1').deckId).toBe('d2')
    rememberOpen('p1', { workId: 'b', deckId: 'd3' })
    rememberOpen('p1', { workId: 'a', deckId: 'd1' })
    expect(openWork('p1', 'b', WORKS, DECKS, 'd1').deckId).toBe('d3')
    expect(openWork('p1', 'e', WORKS, DECKS, 'd1')).toEqual({ workId: 'e', deckId: null })
  })
})

describe('settleOpen', () => {
  it('moves nothing, and gives the same object, while the deck is still in the work', () => {
    const open = { workId: 'a', deckId: 'd1' }
    expect(settleOpen(open, 'p1', WORKS, DECKS)).toBe(open)
    const empty = { workId: 'm', deckId: null }
    expect(settleOpen(empty, 'p1', WORKS, DECKS)).toBe(empty)
  })

  it('keeps the deck and moves the work when the admin took the deck out of it', () => {
    expect(settleOpen({ workId: 'a', deckId: 'd3' }, 'p1', WORKS, DECKS)).toEqual({ workId: 'b', deckId: 'd3' })
    expect(settleOpen({ workId: 'a', deckId: 'd4' }, 'p1', WORKS, DECKS)).toEqual({ workId: NO_WORK, deckId: 'd4' })
  })

  it('opens another deck of the work when the deck is gone, and starts afresh when the work is too', () => {
    expect(settleOpen({ workId: 'b', deckId: 'gone' }, 'p1', WORKS, DECKS)).toEqual({ workId: 'b', deckId: 'd2' })
    expect(settleOpen({ workId: 'gone', deckId: 'gone' }, 'p1', WORKS, DECKS)).toEqual({ workId: 'a', deckId: 'd1' })
    expect(settleOpen({ workId: null, deckId: null }, 'p1', WORKS, DECKS)).toEqual({ workId: 'a', deckId: 'd1' })
  })

  it('opens the first deck a work without any has been given', () => {
    const given = WORKS.map((w) => (w.id === 'e' ? { ...w, deckIds: ['d2'] } : w))
    expect(settleOpen({ workId: 'e', deckId: null }, 'p1', given, DECKS)).toEqual({ workId: 'e', deckId: 'd2' })
  })
})
