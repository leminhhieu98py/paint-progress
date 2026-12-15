import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GT_ACTIONS, gtCan, useGtCan, type GtAction } from './useGtCan'

const profile = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: profile.current }),
}))

const ACTIVE = { status: 'active' as const }
const DONE = { status: 'done' as const }

/**
 * GT-ROLE-4, CR-12 and contract-p23 §5.2: who may do what. A contractor
 * writes progress (and undoes it), manpower and stock only on an active
 * package; everybody exports; the rest is the admin's.
 */
const CONTRACTOR: Record<GtAction, { active: boolean; done: boolean; none: boolean }> = {
  packageWrite: { active: false, done: false, none: false },
  contractors: { active: false, done: false, none: false },
  config: { active: false, done: false, none: false },
  progress: { active: true, done: false, none: false },
  undo: { active: true, done: false, none: false },
  export: { active: true, done: true, none: true },
  auditLog: { active: false, done: false, none: false },
  plan: { active: false, done: false, none: false },
  manpower: { active: true, done: false, none: false },
  stock: { active: true, done: false, none: false },
  materialsConfig: { active: false, done: false, none: false },
  seePlanSplit: { active: false, done: false, none: false },
}

beforeEach(() => {
  profile.current = null
})

describe('gtCan (GT-ROLE-4, CR-12)', () => {
  it('covers every action', () => {
    expect([...GT_ACTIONS].sort()).toEqual(Object.keys(CONTRACTOR).sort())
  })

  it('lets the admin do everything, on an active, a done or no package', () => {
    for (const action of GT_ACTIONS) {
      expect(gtCan('admin', action, ACTIVE)).toBe(true)
      expect(gtCan('admin', action, DONE)).toBe(true)
      expect(gtCan('admin', action)).toBe(true)
    }
  })

  it.each(Object.entries(CONTRACTOR))('%s: a contractor as the matrix says', (action, cell) => {
    expect(gtCan('contractor', action as GtAction, ACTIVE)).toBe(cell.active)
    expect(gtCan('contractor', action as GtAction, DONE)).toBe(cell.done)
    expect(gtCan('contractor', action as GtAction)).toBe(cell.none)
  })

  it.each(['gs', 'viewer', 'storekeeper'] as const)('lets a %s export and nothing else', (role) => {
    for (const action of GT_ACTIONS) {
      expect(gtCan(role, action, ACTIVE)).toBe(action === 'export')
      expect(gtCan(role, action, DONE)).toBe(action === 'export')
    }
  })

  it('names the P1 seven and the five of 4.1.0', () => {
    expect(GT_ACTIONS).toEqual([
      'packageWrite', 'contractors', 'config', 'progress', 'undo', 'export', 'auditLog',
      'plan', 'manpower', 'stock', 'materialsConfig', 'seePlanSplit',
    ])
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
    profile.current = { role: 'admin' }
    const admin = renderHook(() => useGtCan()).result.current
    expect(admin.isAdmin).toBe(true)
    expect(admin.can('packageWrite')).toBe(true)
  })
})
