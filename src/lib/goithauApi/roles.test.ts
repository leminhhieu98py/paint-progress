import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GT_MSG } from '../../domain/goithau/messages'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { deleteRole, listRoles, reorderRoles, saveRole } from './roles'
import { NO_PERMISSION, ROLE_COLUMNS } from './shared'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

const roleRow = { id: 'r1', package_id: 'p1', name: 'Painter', kind: 'direct', seq: 5, active: true, color: '#0a8175' }

describe('listRoles', () => {
  it('reads gt_roles of the package by (seq, id)', async () => {
    const b = builder({ data: [roleRow] })
    from.mockReturnValue(b)
    expect(await listRoles('p1')).toEqual([{ id: 'r1', packageId: 'p1', name: 'Painter', kind: 'direct', seq: 5, active: true, color: '#0a8175' }])
    expect(from).toHaveBeenCalledWith('gt_roles')
    expect(b.select).toHaveBeenCalledWith(ROLE_COLUMNS)
    expect(b.eq).toHaveBeenCalledWith('package_id', 'p1')
    expect(b.order.mock.calls.map((c) => c[0])).toEqual(['seq', 'id'])
  })

  it('pages past 1000 rows (readAll)', async () => {
    const first = builder({ data: Array.from({ length: PIPING_PAGE }, () => roleRow) })
    const second = builder({ data: [roleRow] })
    from.mockReturnValueOnce(first).mockReturnValueOnce(second)
    expect(await listRoles('p1')).toHaveLength(PIPING_PAGE + 1)
    expect(first.range).toHaveBeenCalledWith(0, PIPING_PAGE - 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('role RPCs', () => {
  const input = { id: null, packageId: 'p1', name: 'Painter', kind: 'direct' as const, active: true }

  it('saveRole sends the exact params and maps the name race', async () => {
    rpc.mockResolvedValue({ data: 'r9', error: null })
    expect(await saveRole(input)).toBe('r9')
    expect(rpc).toHaveBeenCalledWith('gt_save_role', {
      p_id: null, p_package: 'p1', p_name: 'Painter', p_kind: 'direct', p_active: true, p_color: null,
    })
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gt_roles_name_key"' } })
    await expect(saveRole(input)).rejects.toThrow('Vai trò này đã có')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Vai trò đã có số người, không đổi loại được' } })
    await expect(saveRole(input)).rejects.toThrow('Vai trò đã có số người, không đổi loại được')
  })

  it('reorderRoles and deleteRole send their params and pass the messages through', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await reorderRoles('p1', ['r2', 'r1'])
    await deleteRole('r1')
    expect(rpc.mock.calls).toEqual([
      ['gt_reorder_roles', { p_package: 'p1', p_ids: ['r2', 'r1'] }],
      ['gt_delete_role', { p_id: 'r1' }],
    ])
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Vai trò đã có số người, không xoá được; chuyển sang Ngưng dùng' } })
    await expect(deleteRole('r1')).rejects.toThrow('Vai trò đã có số người, không xoá được; chuyển sang Ngưng dùng')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_reorder_roles' } })
    await expect(reorderRoles('p1', [])).rejects.toThrow(NO_PERMISSION)
  })
})

describe('role colour (R8-MP-4)', () => {
  it('reads the colour column', () => {
    expect(ROLE_COLUMNS).toBe('id, package_id, name, kind, seq, active, color')
  })

  it('saveRole sends the colour, null when absent, and passes its refusal through', async () => {
    rpc.mockResolvedValue({ data: 'r1', error: null })
    await saveRole({ id: 'r1', packageId: 'p1', name: 'Painter', kind: 'direct', active: true, color: '#d22766' })
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_id: 'r1', p_color: '#d22766' })
    expect(GT_MSG.roleColorInvalid).toBe('Màu vai trò không hợp lệ')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: GT_MSG.roleColorInvalid } })
    await expect(saveRole({ id: null, packageId: 'p1', name: 'X', kind: 'direct', active: true, color: 'red' }))
      .rejects.toThrow(GT_MSG.roleColorInvalid)
  })
})
