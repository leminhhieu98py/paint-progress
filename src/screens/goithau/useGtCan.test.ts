import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ENTRY_ROLES, GT_ACTIONS, gtCan, useGtCan, type GtAction } from './useGtCan'

const profile = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: profile.current }),
}))

const ACTIVE = { status: 'active' as const }
const DONE = { status: 'done' as const }

/**
 * contract-rel5 §5.1 (R8-ROLE-2 overrides GT-ROLE-4): who may do what. A
 * contractor and a GS write progress (and undo it), manpower and stock only
 * on an active package; everybody exports; the rest is the admin's.
 */
const WRITER: Record<GtAction, { active: boolean; done: boolean; none: boolean }> = {
  packageWrite: { active: false, done: false, none: false },
  contractors: { active: false, done: false, none: false },
  config: { active: false, done: false, none: false },
  progress: { active: true, done: false, none: false },
  undo: { active: true, done: false, none: false },
  export: { active: true, done: true, none: true },
  plan: { active: false, done: false, none: false },
  manpower: { active: true, done: false, none: false },
  stock: { active: true, done: false, none: false },
  materialsConfig: { active: false, done: false, none: false },
  seePlanSplit: { active: false, done: false, none: false },
  manpowerLog: { active: false, done: false, none: false },
}

beforeEach(() => {
  profile.current = null
})

describe('gtCan (contract-rel5 §5.1, CR-12)', () => {
  it('covers every action', () => {
    expect([...GT_ACTIONS].sort()).toEqual(Object.keys(WRITER).sort())
  })

  it('names the contractor and the GS as the entry roles', () => {
    expect(ENTRY_ROLES).toEqual(['contractor', 'gs'])
  })

  it('lets the admin do everything, on an active, a done or no package', () => {
    for (const action of GT_ACTIONS) {
      expect(gtCan('admin', action, ACTIVE)).toBe(true)
      expect(gtCan('admin', action, DONE)).toBe(true)
      expect(gtCan('admin', action)).toBe(true)
    }
  })

  it.each(ENTRY_ROLES.flatMap((r) => Object.entries(WRITER).map(([a, cell]) => [r, a, cell] as const)))(
    '%s, %s: as the matrix says',
    (role, action, cell) => {
      expect(gtCan(role, action as GtAction, ACTIVE)).toBe(cell.active)
      expect(gtCan(role, action as GtAction, DONE)).toBe(cell.done)
      expect(gtCan(role, action as GtAction)).toBe(cell.none)
    },
  )

  it.each(['viewer', 'storekeeper'] as const)('lets a %s export and nothing else', (role) => {
    for (const action of GT_ACTIONS) {
      expect(gtCan(role, action, ACTIVE)).toBe(action === 'export')
      expect(gtCan(role, action, DONE)).toBe(action === 'export')
    }
  })

  it('names the actions of 5.0.0: no configuration log, the manpower log new', () => {
    expect(GT_ACTIONS).toEqual([
      'packageWrite', 'contractors', 'config', 'progress', 'undo', 'export',
      'plan', 'manpower', 'stock', 'materialsConfig', 'seePlanSplit', 'manpowerLog',
    ])
  })

  it('keeps the manpower log and the plan split the admin\'s', () => {
    for (const role of ['contractor', 'gs', 'viewer', 'storekeeper'] as const) {
      expect(gtCan(role, 'manpowerLog', ACTIVE)).toBe(false)
      expect(gtCan(role, 'seePlanSplit', ACTIVE)).toBe(false)
    }
    expect(gtCan('admin', 'manpowerLog', DONE)).toBe(true)
  })
})

describe('useGtCan', () => {
  it('reads as a viewer until the profile is read: no write control yet', () => {
    const { result } = renderHook(() => useGtCan(ACTIVE))
    expect(result.current.role).toBe('viewer')
    expect(result.current.isAdmin).toBe(false)
    expect(result.current.can('progress')).toBe(false)
    expect(result.current.can('export')).toBe(true)
  })

  it('answers for the signed-in role and the package given', () => {
    profile.current = { role: 'contractor' }
    expect(renderHook(() => useGtCan(ACTIVE)).result.current.can('progress')).toBe(true)
    expect(renderHook(() => useGtCan(DONE)).result.current.can('progress')).toBe(false)
    expect(renderHook(() => useGtCan(ACTIVE)).result.current.can('manpower')).toBe(true)
    expect(renderHook(() => useGtCan(DONE)).result.current.can('stock')).toBe(false)
    expect(renderHook(() => useGtCan(ACTIVE)).result.current.can('seePlanSplit')).toBe(false)
    profile.current = { role: 'gs' }
    expect(renderHook(() => useGtCan(ACTIVE)).result.current.can('progress')).toBe(true)
    expect(renderHook(() => useGtCan(ACTIVE)).result.current.can('stock')).toBe(true)
    expect(renderHook(() => useGtCan(DONE)).result.current.can('manpower')).toBe(false)
    expect(renderHook(() => useGtCan(ACTIVE)).result.current.can('config')).toBe(false)
    profile.current = { role: 'admin' }
    const admin = renderHook(() => useGtCan()).result.current
    expect(admin.isAdmin).toBe(true)
    expect(admin.can('packageWrite')).toBe(true)
  })
})
