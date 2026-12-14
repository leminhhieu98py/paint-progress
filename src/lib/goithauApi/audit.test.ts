import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { listAuditLog } from './audit'

const from = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from } }))

beforeEach(() => from.mockReset())

describe('listAuditLog (GT-AUD)', () => {
  it('reads the package’s log newest first, paged by (at, id) desc', async () => {
    const b = builder({ data: [{
      id: '42', package_id: 'p1', table_name: 'gt_items', row_id: 'i1', op: 'UPDATE', old_row: { name: 'A' }, new_row: { name: 'B' },
      actor_name: 'Admin', at: '2026-12-14T01:00:00Z',
    }] })
    from.mockReturnValue(b)
    expect(await listAuditLog('p1')).toEqual([{
      id: 42, packageId: 'p1', tableName: 'gt_items', rowId: 'i1', op: 'UPDATE', oldRow: { name: 'A' }, newRow: { name: 'B' },
      actorName: 'Admin', at: '2026-12-14T01:00:00Z',
    }])
    expect(from).toHaveBeenCalledWith('gt_audit_log')
    expect(b.eq).toHaveBeenCalledWith('package_id', 'p1')
    expect(b.order.mock.calls).toEqual([['at', { ascending: false }], ['id', { ascending: false }]])
    expect(b.range).toHaveBeenCalledWith(0, PIPING_PAGE - 1)
  })
})
