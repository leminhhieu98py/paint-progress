import { fireEvent, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMeshShortcuts, type MeshShortcutHandlers } from './useMeshShortcuts'

const handlers = (over: Partial<MeshShortcutHandlers> = {}) => ({
  onSave: vi.fn(),
  onClear: vi.fn(),
  onSelectAll: vi.fn(),
  onUndo: vi.fn(() => true),
  onRedo: vi.fn(() => true),
  onMerge: vi.fn(),
  onToggleDraw: vi.fn(),
  onToggleFreeDraw: vi.fn(),
  onDelete: vi.fn(),
  ...over,
})

/** `fireEvent` returns false when the handler called preventDefault. */
const press = (key: string, init: KeyboardEventInit = {}, target: Window | Element = window) =>
  fireEvent.keyDown(target, { key, ...init })

afterEach(() => {
  document.body.innerHTML = ''
})

describe('useMeshShortcuts', () => {
  it('takes no keys while it is off', () => {
    const h = handlers()
    renderHook(() => useMeshShortcuts(false, h))
    expect(press('Escape')).toBe(true)
    expect(press('s', { metaKey: true })).toBe(true)
    expect(h.onClear).not.toHaveBeenCalled()
    expect(h.onSave).not.toHaveBeenCalled()
  })

  it('maps every key to its handler and keeps the browser out of each one', () => {
    const h = handlers()
    renderHook(() => useMeshShortcuts(true, h))
    expect(press('Escape')).toBe(false)
    expect(h.onClear).toHaveBeenCalledTimes(1)
    expect(press('a', { ctrlKey: true })).toBe(false)
    expect(h.onSelectAll).toHaveBeenCalledTimes(1)
    expect(press('M')).toBe(false)
    expect(h.onMerge).toHaveBeenCalledTimes(1)
    expect(press('i')).toBe(false)
    expect(h.onToggleDraw).toHaveBeenCalledTimes(1)
    expect(press('p')).toBe(false)
    expect(h.onToggleFreeDraw).toHaveBeenCalledTimes(1)
    expect(press('Delete')).toBe(false)
    expect(press('Backspace')).toBe(false)
    expect(h.onDelete).toHaveBeenCalledTimes(2)
    expect(press('s', { metaKey: true })).toBe(false)
    expect(h.onSave).toHaveBeenCalledTimes(1)
  })

  it('leaves a key it does not take to the browser', () => {
    const h = handlers()
    renderHook(() => useMeshShortcuts(true, h))
    expect(press('q')).toBe(true)
    // M and I are bare keys: with a modifier they are the browser's.
    expect(press('m', { metaKey: true })).toBe(true)
    expect(press('i', { ctrlKey: true })).toBe(true)
    // Print stays the browser's.
    expect(press('p', { metaKey: true })).toBe(true)
    expect(h.onToggleFreeDraw).not.toHaveBeenCalled()
    expect(h.onMerge).not.toHaveBeenCalled()
    expect(h.onToggleDraw).not.toHaveBeenCalled()
  })

  it('undoes on Cmd+Z and redoes on Shift+Cmd+Z, clearing the selection only when a step was taken', () => {
    const h = handlers({ onRedo: vi.fn(() => false) })
    renderHook(() => useMeshShortcuts(true, h))
    expect(press('z', { metaKey: true })).toBe(false)
    expect(h.onUndo).toHaveBeenCalledTimes(1)
    expect(h.onClear).toHaveBeenCalledTimes(1)
    expect(press('Z', { metaKey: true, shiftKey: true })).toBe(false)
    expect(h.onRedo).toHaveBeenCalledTimes(1)
    expect(h.onClear).toHaveBeenCalledTimes(1)
  })

  it('does not start a second merge while one is in flight, and leaves that M alone', () => {
    const h = handlers({ busy: true })
    renderHook(() => useMeshShortcuts(true, h))
    expect(press('m')).toBe(true)
    expect(h.onMerge).not.toHaveBeenCalled()
  })

  it.each([
    ['INPUT', () => document.createElement('input')],
    ['TEXTAREA', () => document.createElement('textarea')],
    ['contentEditable', () => {
      const div = document.createElement('div')
      div.contentEditable = 'true'
      // jsdom does not derive isContentEditable from the attribute.
      Object.defineProperty(div, 'isContentEditable', { value: true })
      return div
    }],
  ] as const)('yields every key but save to a focused %s', (_name, make) => {
    const h = handlers()
    renderHook(() => useMeshShortcuts(true, h))
    const field = make()
    document.body.appendChild(field)
    for (const [key, init] of [
      ['Escape', {}], ['a', { metaKey: true }], ['z', { metaKey: true }], ['m', {}], ['i', {}], ['Backspace', {}],
    ] as const) {
      expect(press(key, init, field)).toBe(true)
    }
    expect(h.onClear).not.toHaveBeenCalled()
    expect(h.onSelectAll).not.toHaveBeenCalled()
    expect(h.onUndo).not.toHaveBeenCalled()
    expect(h.onMerge).not.toHaveBeenCalled()
    expect(h.onToggleDraw).not.toHaveBeenCalled()
    expect(h.onDelete).not.toHaveBeenCalled()
  })

  it('saves on Cmd/Ctrl+S even inside a field, and keeps the browser\'s save dialog shut', () => {
    const h = handlers()
    renderHook(() => useMeshShortcuts(true, h))
    const field = document.createElement('input')
    document.body.appendChild(field)
    expect(press('s', { ctrlKey: true }, field)).toBe(false)
    expect(h.onSave).toHaveBeenCalledTimes(1)
  })

  it('acts on the handlers of the latest render, not the first', () => {
    const first = handlers()
    const second = handlers()
    const { rerender } = renderHook(({ h }) => useMeshShortcuts(true, h), { initialProps: { h: first } })
    rerender({ h: second })
    press('Delete')
    expect(first.onDelete).not.toHaveBeenCalled()
    expect(second.onDelete).toHaveBeenCalledTimes(1)
  })

  it('lets go of the window when it is turned off', () => {
    const h = handlers()
    const { rerender } = renderHook(({ on }) => useMeshShortcuts(on, h), { initialProps: { on: true } })
    rerender({ on: false })
    expect(press('Escape')).toBe(true)
    expect(h.onClear).not.toHaveBeenCalled()
  })
})
