import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { endSession } from '../../lib/sessionCache'
import { useVtMasters } from './vtMasters'

const api = vi.hoisted(() => ({
  getSettings: vi.fn(),
  listMaterials: vi.fn(),
  listVtProjects: vi.fn(),
  listWarehouses: vi.fn(),
  listLocations: vi.fn(),
  listUsageLocations: vi.fn(),
  listPeople: vi.fn(),
}))
vi.mock('../../lib/vattuApi', () => api)

const SETTINGS = {
  defaultLeadDays: 50, batchWarnDays: 30, shortageWarnDays: 30, ycxkWarnDays: 30,
  digestEnabled: false, openingDate: null, historyNote: null,
}
const WAREHOUSE = { id: 'w1', name: 'KXDVTH', active: true, sort: 1 }

function answer() {
  api.getSettings.mockResolvedValue(SETTINGS)
  api.listMaterials.mockResolvedValue([])
  api.listVtProjects.mockResolvedValue([])
  api.listWarehouses.mockResolvedValue([WAREHOUSE])
  api.listLocations.mockResolvedValue([])
  api.listUsageLocations.mockResolvedValue([])
  api.listPeople.mockResolvedValue([])
}

beforeEach(() => {
  endSession()
  for (const fn of Object.values(api)) fn.mockReset()
  answer()
})

describe('useVtMasters', () => {
  it('reads the master lists once per session, shared by every screen', async () => {
    const a = renderHook(() => useVtMasters())
    const b = renderHook(() => useVtMasters())
    expect(a.result.current.loading).toBe(true)
    await waitFor(() => expect(a.result.current.data).not.toBeNull())
    expect(a.result.current.data).toEqual({
      settings: SETTINGS, materials: [], projects: [], warehouses: [WAREHOUSE], locations: [], usageLocations: [], people: [],
    })
    expect(b.result.current.data).toBe(a.result.current.data)
    expect(a.result.current.loading).toBe(false)
    for (const fn of Object.values(api)) expect(fn).toHaveBeenCalledOnce()

    // The next screen of the session reads nothing.
    const c = renderHook(() => useVtMasters())
    expect(c.result.current.data).toBe(a.result.current.data)
    for (const fn of Object.values(api)) expect(fn).toHaveBeenCalledOnce()
  })

  it('reads again on reload, after a write that changed a list', async () => {
    const { result } = renderHook(() => useVtMasters())
    await waitFor(() => expect(result.current.data).not.toBeNull())
    api.listWarehouses.mockResolvedValue([WAREHOUSE, { id: 'w2', name: 'Kho 2', active: true, sort: 2 }])
    await act(() => result.current.reload())
    expect(result.current.data?.warehouses.map((w) => w.name)).toEqual(['KXDVTH', 'Kho 2'])
    expect(api.listWarehouses).toHaveBeenCalledTimes(2)
  })

  it('forgets the lists when the session ends', async () => {
    const first = renderHook(() => useVtMasters())
    await waitFor(() => expect(first.result.current.data).not.toBeNull())
    act(() => endSession())
    expect(first.result.current.data).toBeNull()
    first.unmount()
    const next = renderHook(() => useVtMasters())
    await waitFor(() => expect(next.result.current.data).not.toBeNull())
    expect(api.getSettings).toHaveBeenCalledTimes(2)
  })

  it('drops a read still in flight when the session ends', async () => {
    let resolve!: (v: unknown) => void
    api.getSettings.mockReturnValue(new Promise((r) => { resolve = r }))
    const { result } = renderHook(() => useVtMasters())
    act(() => endSession())
    await act(async () => resolve(SETTINGS))
    expect(result.current.data).toBeNull()
  })

  it('reports a failed read and tries again on the next mount', async () => {
    api.listPeople.mockRejectedValueOnce(new Error('Bạn không có quyền thực hiện thao tác này'))
    const first = renderHook(() => useVtMasters())
    await waitFor(() => expect(first.result.current.error?.message).toBe('Bạn không có quyền thực hiện thao tác này'))
    expect(first.result.current.loading).toBe(false)
    expect(first.result.current.data).toBeNull()
    first.unmount()
    const next = renderHook(() => useVtMasters())
    await waitFor(() => expect(next.result.current.data).not.toBeNull())
    expect(next.result.current.error).toBeNull()
  })
})
