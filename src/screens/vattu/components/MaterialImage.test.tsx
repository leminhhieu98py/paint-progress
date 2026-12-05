import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endSession } from '../../../lib/sessionCache'
import { MaterialImage } from './MaterialImage'
import { useVtSignedUrls } from './useVtSignedUrls'

const signed = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattuApi', () => ({
  vattuSignedUrls: (paths: string[]) => signed(paths),
}))

const urlsFor = (paths: string[]) => new Map(paths.map((p) => [p, `https://s.test/${p}?token=t`]))

/** Lets the batched request go out and its answer land. */
const settle = () => act(async () => {})

beforeEach(() => {
  endSession()
  signed.mockReset()
  signed.mockImplementation(async (paths: string[]) => urlsFor(paths))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MaterialImage', () => {
  it('signs every image of one render in one request', async () => {
    render(
      <>
        <MaterialImage path="materials/a.jpg" size={24} alt="A" />
        <MaterialImage path="materials/b.jpg" size={24} alt="B" />
        <MaterialImage path="materials/a.jpg" size={64} alt="A lớn" />
        <MaterialImage path={null} size={24} alt="C" />
      </>,
    )
    await settle()
    expect(signed).toHaveBeenCalledOnce()
    expect([...signed.mock.calls[0][0]].sort()).toEqual(['materials/a.jpg', 'materials/b.jpg'])
    expect(screen.getByRole('img', { name: 'A' })).toHaveAttribute('src', 'https://s.test/materials/a.jpg?token=t')
    expect(screen.getByRole('img', { name: 'B' })).toHaveAttribute('width', '24')
  })

  it('draws a placeholder, named like the image, when the material has none', async () => {
    render(<MaterialImage path={null} size={24} alt="Sơn lót" />)
    await settle()
    const placeholder = screen.getByRole('img', { name: 'Sơn lót' })
    expect(placeholder.tagName).not.toBe('IMG')
    expect(placeholder).toHaveStyle({ width: '24px', height: '24px' })
    expect(signed).not.toHaveBeenCalled()
  })

  it('busts the browser cache with the version after a new upload', async () => {
    render(<MaterialImage path="materials/a.jpg" version="2026-12-05T01:00:00Z" size={24} alt="A" />)
    await settle()
    expect(screen.getByRole('img', { name: 'A' }))
      .toHaveAttribute('src', 'https://s.test/materials/a.jpg?token=t&v=2026-12-05T01%3A00%3A00Z')
  })

  it('keeps the placeholder when signing fails', async () => {
    signed.mockRejectedValue(new Error('Không tải được'))
    render(<MaterialImage path="materials/a.jpg" size={24} alt="A" />)
    await settle()
    expect(screen.getByRole('img', { name: 'A' }).tagName).not.toBe('IMG')
  })
})

describe('useVtSignedUrls', () => {
  it('reuses what the session signed, and signs again after 50 minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const first = renderHook(() => useVtSignedUrls(['materials/a.jpg', null]))
    await settle()
    expect(first.result.current.get('materials/a.jpg')).toBe('https://s.test/materials/a.jpg?token=t')
    renderHook(() => useVtSignedUrls(['materials/a.jpg']))
    await settle()
    expect(signed).toHaveBeenCalledOnce()

    act(() => vi.advanceTimersByTime(49 * 60 * 1000))
    await settle()
    expect(signed).toHaveBeenCalledOnce()
    act(() => vi.advanceTimersByTime(60 * 1000))
    await settle()
    expect(signed).toHaveBeenCalledTimes(2)
  })

  it('asks once for a path the storage cannot sign, and wakes no one with nothing new', async () => {
    signed.mockImplementation(async (paths: string[]) => urlsFor(paths.filter((p) => p !== 'materials/x.jpg')))
    const missing = renderHook(() => useVtSignedUrls(['materials/x.jpg']))
    await settle()
    renderHook(() => useVtSignedUrls(['materials/y.jpg']))
    await settle()
    await settle()
    expect(signed).toHaveBeenCalledTimes(2)
    expect(signed.mock.calls.map((c) => c[0])).toEqual([['materials/x.jpg'], ['materials/y.jpg']])
    expect(missing.result.current.size).toBe(0)
  })

  it('tries a path that failed again after 50 minutes, not before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    signed.mockRejectedValueOnce(new Error('mạng'))
    const first = renderHook(() => useVtSignedUrls(['materials/a.jpg']))
    await settle()
    first.unmount()
    renderHook(() => useVtSignedUrls(['materials/a.jpg']))
    await settle()
    expect(signed).toHaveBeenCalledOnce()
    vi.setSystemTime(Date.now() + 50 * 60 * 1000)
    renderHook(() => useVtSignedUrls(['materials/a.jpg']))
    await settle()
    expect(signed).toHaveBeenCalledTimes(2)
  })

  describe('the refresh timer', () => {
    const MIN = 60 * 1000
    /** Advances in small steps, letting React render between them, as a busy page would. */
    const advanceInSteps = async (ms: number, steps = 20) => {
      for (let i = 0; i < steps; i += 1) {
        act(() => vi.advanceTimersByTime(ms / steps))
        await settle()
      }
    }

    it('rests after a failed re-sign until the next 50 minutes, without re-rendering meanwhile', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      let renders = 0
      renderHook(() => {
        renders += 1
        return useVtSignedUrls(['materials/a.jpg'])
      })
      await settle()
      expect(signed).toHaveBeenCalledOnce()
      signed.mockRejectedValueOnce(new Error('mạng'))
      act(() => vi.advanceTimersByTime(50 * MIN))
      await settle()
      expect(signed).toHaveBeenCalledTimes(2)
      const before = renders
      await advanceInSteps(5000)
      expect(renders - before).toBeLessThanOrEqual(1)
      expect(signed).toHaveBeenCalledTimes(2)
      await advanceInSteps(50 * MIN)
      expect(signed).toHaveBeenCalledTimes(3)
    })

    it('does not spin while a re-sign is in flight', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      let renders = 0
      renderHook(() => {
        renders += 1
        return useVtSignedUrls(['materials/a.jpg'])
      })
      await settle()
      signed.mockReturnValueOnce(new Promise(() => {}))
      act(() => vi.advanceTimersByTime(50 * MIN))
      await settle()
      expect(signed).toHaveBeenCalledTimes(2)
      const before = renders
      await advanceInSteps(5000)
      expect(renders - before).toBeLessThanOrEqual(1)
      expect(signed).toHaveBeenCalledTimes(2)
    })
  })

  it('forgets every url when the session ends', async () => {
    const { result } = renderHook(() => useVtSignedUrls(['materials/a.jpg']))
    await settle()
    act(() => endSession())
    expect(result.current.size).toBe(0)
  })
})
