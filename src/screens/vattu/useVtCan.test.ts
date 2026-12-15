import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VT_ACTIONS, useVtCan, vtCan, type VtAction } from './useVtCan'

const profile = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: profile.current }),
}))

/**
 * VT-ROLE-3, amended by §21 C11 (R-IMPORT): who may do what. `true` = the
 * role sees the control; every other cell renders no control at all.
 */
const MATRIX: Record<VtAction, { admin: boolean; storekeeper: boolean }> = {
  catalogue: { admin: true, storekeeper: false },
  projects: { admin: true, storekeeper: false },
  budget: { admin: true, storekeeper: false },
  request: { admin: true, storekeeper: true },
  receive: { admin: true, storekeeper: true },
  issue: { admin: true, storekeeper: true },
  issueEdit: { admin: true, storekeeper: false },
  issueExpired: { admin: true, storekeeper: true },
  return: { admin: true, storekeeper: true },
  asset: { admin: true, storekeeper: true },
  // C11: the Thủ kho imports the asset register (new assets) too.
  assetImport: { admin: true, storekeeper: true },
  opening: { admin: true, storekeeper: false },
  adjust: { admin: true, storekeeper: false },
  transfer: { admin: true, storekeeper: true },
  config: { admin: true, storekeeper: false },
  logs: { admin: true, storekeeper: false },
}

beforeEach(() => {
  profile.current = null
})

describe('vtCan (VT-ROLE-3)', () => {
  it('covers every action', () => {
    expect([...VT_ACTIONS].sort()).toEqual(Object.keys(MATRIX).sort())
  })

  it.each(Object.entries(MATRIX))('%s: admin and Thủ kho as the matrix says', (action, cell) => {
    expect(vtCan('admin', action as VtAction)).toBe(cell.admin)
    expect(vtCan('storekeeper', action as VtAction)).toBe(cell.storekeeper)
  })

  it.each(['gs', 'viewer', 'contractor'] as const)('lets a %s do nothing at all', (role) => {
    for (const action of VT_ACTIONS) expect(vtCan(role, action)).toBe(false)
  })
})

describe('useVtCan', () => {
  it.each([
    ['admin', { isAdmin: true, isWriter: true, readOnly: false }],
    ['storekeeper', { isAdmin: false, isWriter: true, readOnly: false }],
    ['gs', { isAdmin: false, isWriter: false, readOnly: true }],
    ['viewer', { isAdmin: false, isWriter: false, readOnly: true }],
    // The route refuses a Nhà thầu (GT-ROLE-5); were one ever here, it would write nothing.
    ['contractor', { isAdmin: false, isWriter: false, readOnly: true }],
  ] as const)('reads the signed-in %s', (role, flags) => {
    profile.current = { id: 'u', username: 'u', fullName: 'U', role, active: true }
    const { result } = renderHook(() => useVtCan())
    expect(result.current).toMatchObject({ role, ...flags })
    expect(result.current.can('issue')).toBe(flags.isWriter)
    expect(result.current.can('config')).toBe(flags.isAdmin)
  })

  it('is read-only before the profile is read', () => {
    const { result } = renderHook(() => useVtCan())
    expect(result.current).toMatchObject({ isAdmin: false, isWriter: false, readOnly: true })
    for (const action of VT_ACTIONS) expect(result.current.can(action)).toBe(false)
  })
})
