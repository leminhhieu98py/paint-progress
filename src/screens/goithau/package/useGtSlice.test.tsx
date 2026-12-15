import { act, renderHook, screen, waitFor } from '@testing-library/react'
import { App as AntApp } from 'antd'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { derivePackage, GtPackageContext, type GtPackageContextValue } from './usePackageData'
import { useGtSlice } from './useGtSlice'

/** A promise the test settles when it wants to. */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const current = { id: 'pk-1' }

function contextFor(id: string): GtPackageContextValue {
  const data = { ...DAILY_RP, pkg: { ...DAILY_RP.pkg, id } }
  return { data, urls: {}, ...derivePackage(data), reload: async () => {} }
}

const CTX = new Map(['pk-1', 'pk-2'].map((id) => [id, contextFor(id)]))

/** The package page around the hook; which package is open is `current.id`. */
function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AntApp>
      <GtPackageContext.Provider value={CTX.get(current.id) ?? null}>{children}</GtPackageContext.Provider>
    </AntApp>
  )
}

const load = vi.fn<(packageId: string) => Promise<string>>()

beforeEach(() => {
  current.id = 'pk-1'
  load.mockReset()
})

describe('useGtSlice (R3-LOAD)', () => {
  it('reads the open package\'s slice once, null until it arrives', async () => {
    const first = deferred<string>()
    load.mockReturnValueOnce(first.promise)
    const { result } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    expect(result.current.data).toBeNull()
    expect(result.current.error).toBeNull()
    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledWith('pk-1')
    await act(async () => first.resolve('slice 1'))
    expect(result.current.data).toBe('slice 1')
    expect(result.current.error).toBeNull()
  })

  it('reads nothing while disabled', () => {
    const { result } = renderHook(() => useGtSlice(load, false), { wrapper: Wrapper })
    expect(load).not.toHaveBeenCalled()
    expect(result.current.data).toBeNull()
    expect(result.current.error).toBeNull()
  })

  it('says why the first read failed', async () => {
    load.mockRejectedValueOnce(new Error('Mất kết nối'))
    const { result } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.error).toBe('Mất kết nối'))
    expect(result.current.data).toBeNull()
  })

  it('resets on a package switch and drops the old package\'s late answer', async () => {
    const old = deferred<string>()
    const next = deferred<string>()
    load.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    const { result, rerender } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    current.id = 'pk-2'
    rerender()
    expect(load).toHaveBeenLastCalledWith('pk-2')
    expect(result.current.data).toBeNull()
    await act(async () => old.resolve('slice of pk-1'))
    expect(result.current.data).toBeNull()
    await act(async () => next.resolve('slice of pk-2'))
    expect(result.current.data).toBe('slice of pk-2')
  })

  it('never shows another package\'s data, even for a frame', async () => {
    load.mockResolvedValueOnce('slice of pk-1')
    const { result, rerender } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.data).toBe('slice of pk-1'))
    load.mockReturnValueOnce(new Promise(() => {}))
    current.id = 'pk-2'
    rerender()
    expect(result.current.data).toBeNull()
  })

  it('keeps the data on screen during a reload, then swaps it in', async () => {
    load.mockResolvedValueOnce('v1')
    const { result } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.data).toBe('v1'))
    const again = deferred<string>()
    load.mockReturnValueOnce(again.promise)
    let done!: Promise<void>
    act(() => {
      done = result.current.reload()
    })
    expect(result.current.data).toBe('v1')
    await act(async () => {
      again.resolve('v2')
      await done
    })
    expect(result.current.data).toBe('v2')
  })

  it('drops a reload that a later reload overtook', async () => {
    load.mockResolvedValueOnce('v1')
    const { result } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.data).toBe('v1'))
    const slow = deferred<string>()
    const fast = deferred<string>()
    load.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise)
    let a!: Promise<void>
    let b!: Promise<void>
    act(() => {
      a = result.current.reload()
      b = result.current.reload()
    })
    await act(async () => {
      fast.resolve('fast')
      await b
    })
    expect(result.current.data).toBe('fast')
    await act(async () => {
      slow.resolve('slow')
      await a
    })
    expect(result.current.data).toBe('fast')
  })

  it('keeps the data and says so when a reload fails', async () => {
    load.mockResolvedValueOnce('v1')
    const { result } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.data).toBe('v1'))
    load.mockRejectedValueOnce(new Error('Không tải lại được'))
    await act(async () => {
      await result.current.reload()
    })
    expect(result.current.data).toBe('v1')
    expect(result.current.error).toBeNull()
    expect(await screen.findByText('Không tải lại được')).toBeInTheDocument()
  })

  it('leaves the spinner with the error when a reload fails before any read of the package landed', async () => {
    load.mockReturnValueOnce(new Promise(() => {}))
    const { result } = renderHook(() => useGtSlice(load), { wrapper: Wrapper })
    load.mockRejectedValueOnce(new Error('Mất kết nối'))
    await act(async () => {
      await result.current.reload()
    })
    expect(result.current.data).toBeNull()
    expect(result.current.error).toBe('Mất kết nối')
  })

  it('reads once per package with an inline loader, however often the tab renders', async () => {
    const fn = vi.fn(async (id: string, opt: string) => `${id}:${opt}`)
    const { result, rerender } = renderHook(() => useGtSlice((id) => fn(id, 'opt')), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.data).toBe('pk-1:opt'))
    rerender()
    rerender()
    await act(async () => {})
    expect(fn).toHaveBeenCalledTimes(1)
    current.id = 'pk-2'
    rerender()
    await waitFor(() => expect(result.current.data).toBe('pk-2:opt'))
    rerender()
    await act(async () => {})
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn).toHaveBeenLastCalledWith('pk-2', 'opt')
  })
})
