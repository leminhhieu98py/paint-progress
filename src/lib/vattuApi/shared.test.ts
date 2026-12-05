import { describe, expect, it, vi } from 'vitest'
import {
  NO_PERMISSION, personFromRow, personJson, stampsOf, toError, toNullableNumber, vtImportResult,
} from './shared'

vi.mock('../supabase', () => ({ supabase: {} }))

describe('re-exported piping helpers', () => {
  it('42501 → NO_PERMISSION, P0001 passes through', () => {
    expect(toError({ code: '42501', message: 'permission denied for function vt_save_settings' }).message).toBe(NO_PERMISSION)
    expect(toError({ code: '42501', message: 'Chỉ admin được thực hiện thao tác này' }).message).toBe('Chỉ admin được thực hiện thao tác này')
    expect(toError({ code: 'P0001', message: 'Dòng 3: Không đủ tồn: còn 1.540' }).message).toBe('Dòng 3: Không đủ tồn: còn 1.540')
  })
})

describe('vtImportResult', () => {
  it('splits the log id from the summary', () => {
    expect(vtImportResult({ log_id: 'L1', added: 2, changed: 0 })).toEqual({ logId: 'L1', summary: { added: 2, changed: 0 } })
    expect(vtImportResult(null)).toEqual({ logId: '', summary: {} })
  })
})

describe('toNullableNumber', () => {
  it('keeps null, reads numeric strings', () => {
    expect(toNullableNumber(null)).toBeNull()
    expect(toNullableNumber(undefined)).toBeNull()
    expect(toNullableNumber('12.50')).toBe(12.5)
    expect(toNullableNumber(0)).toBe(0)
  })
})

describe('personJson / personFromRow (CR-4)', () => {
  it('sends the two ids, never the name', () => {
    expect(personJson({ employeeId: 'e1', profileId: null, name: 'An' })).toEqual({ employee_id: 'e1', profile_id: null })
    expect(personJson(null)).toBeNull()
  })

  it('reads the triple by prefix, null when all three are null', () => {
    expect(personFromRow({ issuer_employee_id: null, issuer_profile_id: 'u1', issuer_name: 'Bình' }, 'issuer'))
      .toEqual({ employeeId: null, profileId: 'u1', name: 'Bình' })
    expect(personFromRow({ issuer_employee_id: null, issuer_profile_id: null, issuer_name: 'Đã xoá' }, 'issuer'))
      .toEqual({ employeeId: null, profileId: null, name: 'Đã xoá' })
    expect(personFromRow({ issuer_employee_id: null, issuer_profile_id: null, issuer_name: null }, 'issuer')).toBeNull()
    expect(personFromRow({}, 'receiver')).toBeNull()
  })
})

describe('stampsOf', () => {
  it('maps the four stamp columns', () => {
    expect(stampsOf({ created_at: 'c', created_by_name: 'A', updated_at: 'u', updated_by_name: null })).toEqual({
      createdAt: 'c', createdByName: 'A', updatedAt: 'u', updatedByName: null,
    })
  })
})
