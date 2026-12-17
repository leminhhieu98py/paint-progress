import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gtMpLeavesKey, readHiddenLeaves, writeHiddenLeaves } from './leafChoice'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('leafChoice (R8-MP-2)', () => {
  it('keys the choice by user and package', () => {
    expect(gtMpLeavesKey('u1', 'pk-rp')).toBe('pp:gtMpLeaves:u1:pk-rp')
  })

  it('remembers the hidden leaves of a user and package, nothing hidden by default', () => {
    expect(readHiddenLeaves('u1', 'pk-rp')).toEqual([])
    writeHiddenLeaves('u1', 'pk-rp', ['it-struct', 'it-floor'])
    expect(localStorage.getItem('pp:gtMpLeaves:u1:pk-rp')).toBe('["it-struct","it-floor"]')
    expect(readHiddenLeaves('u1', 'pk-rp')).toEqual(['it-struct', 'it-floor'])
    expect(readHiddenLeaves('u2', 'pk-rp')).toEqual([])
    expect(readHiddenLeaves('u1', 'pk-other')).toEqual([])
  })

  it('forgets the key when nothing is hidden any more', () => {
    writeHiddenLeaves('u1', 'pk-rp', ['it-struct'])
    writeHiddenLeaves('u1', 'pk-rp', [])
    expect(localStorage.getItem('pp:gtMpLeaves:u1:pk-rp')).toBeNull()
  })

  it('reads nothing hidden from a damaged value', () => {
    localStorage.setItem('pp:gtMpLeaves:u1:pk-rp', '{oops')
    expect(readHiddenLeaves('u1', 'pk-rp')).toEqual([])
    localStorage.setItem('pp:gtMpLeaves:u1:pk-rp', '{"a":1}')
    expect(readHiddenLeaves('u1', 'pk-rp')).toEqual([])
    localStorage.setItem('pp:gtMpLeaves:u1:pk-rp', '["it-struct",3]')
    expect(readHiddenLeaves('u1', 'pk-rp')).toEqual(['it-struct'])
  })

  it('never throws when the storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('denied') })
    expect(readHiddenLeaves('u1', 'pk-rp')).toEqual([])
    expect(() => writeHiddenLeaves('u1', 'pk-rp', ['it-struct'])).not.toThrow()
    expect(() => writeHiddenLeaves('u1', 'pk-rp', [])).not.toThrow()
  })
})
