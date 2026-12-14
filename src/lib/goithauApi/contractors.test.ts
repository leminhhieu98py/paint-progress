import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import {
  createContractorAccount, deleteContractor, linkAccount, listContractorAccounts, listContractors, saveContractor,
  setAccountPackages, unlinkAccount,
} from './contractors'
import { NO_PERMISSION } from './shared'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
const createGsUser = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))
vi.mock('../adminApi', () => ({ createGsUser }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
  createGsUser.mockReset()
})

const contractorRow = {
  id: 'c1', name: 'TPP', note: null, active: true, created_at: 'c', created_by_name: 'Admin', updated_at: 'u', updated_by_name: null,
}

describe('listContractors', () => {
  it('reads gt_contractors by (name, id) in camelCase', async () => {
    const b = builder({ data: [contractorRow] })
    from.mockReturnValue(b)
    expect(await listContractors()).toEqual([
      { id: 'c1', name: 'TPP', note: null, active: true, createdAt: 'c', createdByName: 'Admin', updatedAt: 'u', updatedByName: null },
    ])
    expect(from).toHaveBeenCalledWith('gt_contractors')
    expect(b.order.mock.calls).toEqual([['name', { ascending: true }], ['id', { ascending: true }]])
    expect(b.range).toHaveBeenCalledWith(0, PIPING_PAGE - 1)
  })

  it('pages past 1000 rows', async () => {
    const second = builder({ data: [contractorRow] })
    from.mockReturnValueOnce(builder({ data: Array.from({ length: PIPING_PAGE }, () => contractorRow) })).mockReturnValueOnce(second)
    expect(await listContractors()).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})

describe('contractor RPCs', () => {
  it('saveContractor sends gt_save_contractor params and returns the id', async () => {
    rpc.mockResolvedValue({ data: 'c9', error: null })
    expect(await saveContractor({ id: null, name: 'TPP', note: 'ghi chú', active: true })).toBe('c9')
    expect(rpc).toHaveBeenCalledWith('gt_save_contractor', { p_id: null, p_name: 'TPP', p_note: 'ghi chú', p_active: true })
  })

  it('passes a P0001 message through, maps English RLS and a unique race', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Nhà thầu «TPP» đã có' } })
    await expect(saveContractor({ id: null, name: 'TPP', note: null, active: true })).rejects.toThrow('Nhà thầu «TPP» đã có')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_save_contractor' } })
    await expect(saveContractor({ id: null, name: 'TPP', note: null, active: true })).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gt_contractors_name_key"' } })
    await expect(saveContractor({ id: null, name: 'TPP', note: null, active: true })).rejects.toThrow('Nhà thầu này đã có')
  })

  it('delete, link, unlink and set packages send their params', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await deleteContractor('c1')
    await linkAccount('u1', 'c1')
    await unlinkAccount('u1')
    await setAccountPackages('u1', ['p1', 'p2'])
    expect(rpc.mock.calls).toEqual([
      ['gt_delete_contractor', { p_id: 'c1' }],
      ['gt_link_account', { p_user: 'u1', p_contractor: 'c1' }],
      ['gt_unlink_account', { p_user: 'u1' }],
      ['gt_set_account_packages', { p_user: 'u1', p_packages: ['p1', 'p2'] }],
    ])
  })
})

describe('listContractorAccounts', () => {
  it('joins contractor profiles with their link and packages', async () => {
    const profiles = builder({ data: [
      { id: 'u1', username: 'tpp1', full_name: 'Thợ TPP', active: true, hidden: false },
      { id: 'u2', username: 'tpp2', full_name: 'Thợ Hai', active: false, hidden: null },
    ] })
    const links = builder({ data: [{ user_id: 'u1', contractor_id: 'c1' }] })
    const packages = builder({ data: [{ package_id: 'p1', user_id: 'u1' }, { package_id: 'p2', user_id: 'u1' }] })
    const tables: Record<string, unknown> = { profiles, gt_contractor_accounts: links, gt_package_accounts: packages }
    from.mockImplementation((t: string) => tables[t])
    expect(await listContractorAccounts()).toEqual([
      { userId: 'u1', username: 'tpp1', fullName: 'Thợ TPP', active: true, hidden: false, contractorId: 'c1', packageIds: ['p1', 'p2'] },
      { userId: 'u2', username: 'tpp2', fullName: 'Thợ Hai', active: false, hidden: false, contractorId: null, packageIds: [] },
    ])
    expect(profiles.eq).toHaveBeenCalledWith('role', 'contractor')
    expect(profiles.order.mock.calls).toEqual([['username', { ascending: true }], ['id', { ascending: true }]])
    expect(packages.order.mock.calls).toEqual([['package_id', { ascending: true }], ['user_id', { ascending: true }]])
  })
})

describe('createContractorAccount', () => {
  const input = { username: 'tpp1', fullName: 'Thợ TPP', password: 'x', contractorId: 'c1' }

  it('creates a contractor account then links it', async () => {
    createGsUser.mockResolvedValue('u1')
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await createContractorAccount(input)).toEqual({ userId: 'u1', linked: true })
    expect(createGsUser).toHaveBeenCalledWith({ username: 'tpp1', fullName: 'Thợ TPP', password: 'x', role: 'contractor' })
    expect(rpc).toHaveBeenCalledWith('gt_link_account', { p_user: 'u1', p_contractor: 'c1' })
  })

  it('reports a failed link as linked false instead of throwing', async () => {
    createGsUser.mockResolvedValue('u1')
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Không tìm thấy nhà thầu' } })
    expect(await createContractorAccount(input)).toEqual({ userId: 'u1', linked: false })
  })

  it('throws when the account itself is refused, linking nothing', async () => {
    createGsUser.mockRejectedValue(new Error('Tên đăng nhập này đã có người dùng'))
    await expect(createContractorAccount(input)).rejects.toThrow('Tên đăng nhập này đã có người dùng')
    expect(rpc).not.toHaveBeenCalled()
  })
})
