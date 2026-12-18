import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APP_BASE_PATH } from '../../config'
import {
  FIELD_SECTIONS, GOITHAU_LINK, VATTU_LINK, fieldSectionOf, useFieldDrawWidth, useFieldNarrowPhone,
} from './fieldSections'

const original = window.matchMedia
afterEach(() => {
  window.matchMedia = original
})

/** A matchMedia whose one list can be flipped, with the listener API given. */
function fakeMedia(api: 'modern' | 'legacy', matches = false) {
  const listeners = new Set<() => void>()
  const list = {
    matches,
    media: '',
    addEventListener: api === 'modern' ? vi.fn((_: string, l: () => void) => listeners.add(l)) : undefined,
    removeEventListener: api === 'modern' ? vi.fn((_: string, l: () => void) => listeners.delete(l)) : undefined,
    addListener: vi.fn((l: () => void) => listeners.add(l)),
    removeListener: vi.fn((l: () => void) => listeners.delete(l)),
  }
  window.matchMedia = (() => list) as unknown as typeof window.matchMedia
  const flip = (next: boolean) => {
    list.matches = next
    for (const l of listeners) l()
  }
  return { list, flip }
}

describe('useFieldNarrowPhone (MOB-02, RR-M4)', () => {
  it('asks for a screen under 360 px', () => {
    const queries: string[] = []
    window.matchMedia = ((q: string) => {
      queries.push(q)
      return { matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }
    }) as unknown as typeof window.matchMedia
    renderHook(() => useFieldNarrowPhone())
    expect(new Set(queries)).toEqual(new Set(['(max-width: 359.98px)']))
  })

  it('subscribes once, not on every render', () => {
    const { list } = fakeMedia('modern')
    const { rerender } = renderHook(() => useFieldNarrowPhone())
    rerender()
    rerender()
    expect(list.addEventListener).toHaveBeenCalledTimes(1)
    expect(list.removeEventListener).not.toHaveBeenCalled()
  })

  it('follows the query as it changes', () => {
    const { flip } = fakeMedia('modern', false)
    const { result } = renderHook(() => useFieldNarrowPhone())
    expect(result.current).toBe(false)
    act(() => flip(true))
    expect(result.current).toBe(true)
  })

  it('falls back to addListener where a browser has no addEventListener on a media list', () => {
    const { list, flip } = fakeMedia('legacy', false)
    const { result, unmount } = renderHook(() => useFieldNarrowPhone())
    expect(list.addListener).toHaveBeenCalledTimes(1)
    act(() => flip(true))
    expect(result.current).toBe(true)
    unmount()
    expect(list.removeListener).toHaveBeenCalledTimes(1)
  })
})

describe('useFieldDrawWidth (R8-SAN-5: GS cell drawing at 1024 px and wider)', () => {
  it('asks for a screen of at least 1024 px', () => {
    const queries: string[] = []
    window.matchMedia = ((q: string) => {
      queries.push(q)
      return { matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }
    }) as unknown as typeof window.matchMedia
    renderHook(() => useFieldDrawWidth())
    expect(new Set(queries)).toEqual(new Set(['(min-width: 1024px)']))
  })

  it('follows the query as it changes', () => {
    const { flip } = fakeMedia('modern', true)
    const { result } = renderHook(() => useFieldDrawWidth())
    expect(result.current).toBe(true)
    act(() => flip(false))
    expect(result.current).toBe(false)
  })
})

describe('VATTU_LINK (VT-NAV-4)', () => {
  it('points at /vat-tu, outside the project sections, so no project page reads it as its own', () => {
    expect(VATTU_LINK).toEqual({ label: 'Vật tư', to: '/vat-tu' })
    expect(FIELD_SECTIONS.map((s) => s.label)).not.toContain('Vật tư')
    expect(fieldSectionOf(`${APP_BASE_PATH}/vat-tu`)).toBeUndefined()
  })
})

describe('GOITHAU_LINK (R-NAV)', () => {
  it('points at /goi-thau, outside the project sections, so no project page reads it as its own', () => {
    expect(GOITHAU_LINK).toEqual({ label: 'Gói thầu', to: '/goi-thau' })
    expect(FIELD_SECTIONS.map((s) => s.label)).not.toContain('Gói thầu')
    expect(fieldSectionOf(`${APP_BASE_PATH}/goi-thau`)).toBeUndefined()
  })
})
