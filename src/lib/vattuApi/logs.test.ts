import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder, type MockBuilder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { listAuditLog, listImportLog } from './logs'

const from = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from } }))

beforeEach(() => from.mockReset())

/** The shared builder has no range filters; the audit read needs gte/lt. */
function withTimeFilters(b: MockBuilder) {
  const x = b as MockBuilder & { gte: ReturnType<typeof vi.fn>; lt: ReturnType<typeof vi.fn> }
  x.gte = vi.fn(() => x)
  x.lt = vi.fn(() => x)
  return x
}

describe('listImportLog', () => {
  it('reads the log newest first', async () => {
    const b = builder({
      data: [{ id: 'L1', kind: 'budget', file_name: 'FACT_Budget.xlsx', row_count: 5, summary: { added: 5 }, created_at: 'c', created_by_name: 'Linh' }],
    })
    from.mockReturnValue(b)
    expect(await listImportLog()).toEqual([{
      id: 'L1', kind: 'budget', fileName: 'FACT_Budget.xlsx', rowCount: 5, summary: { added: 5 }, createdAt: 'c', createdByName: 'Linh',
    }])
    expect(from).toHaveBeenCalledWith('vt_import_log')
    expect(b.order.mock.calls).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]])
  })

  it('reads a non-object summary as empty', async () => {
    from.mockReturnValue(builder({ data: [{ id: 'L1', kind: 'budget', file_name: null, row_count: '0', summary: null, created_at: 'c', created_by_name: null }] }))
    expect(await listImportLog()).toEqual([{ id: 'L1', kind: 'budget', fileName: '', rowCount: 0, summary: {}, createdAt: 'c', createdByName: null }])
  })
})

describe('listAuditLog', () => {
  const ROW = {
    id: 'A1', table_name: 'vt_materials', row_id: 'm1', op: 'UPDATE', old_row: { name: 'a' }, new_row: { name: 'b' },
    actor_id: 'u1', actor_name: 'Linh', at: '2026-12-05T01:00:00Z',
  }

  it('maps the rows, newest first, with no filter', async () => {
    const b = withTimeFilters(builder({ data: [ROW] }))
    from.mockReturnValue(b)
    expect(await listAuditLog({})).toEqual([{
      id: 'A1', tableName: 'vt_materials', rowId: 'm1', op: 'UPDATE', oldRow: { name: 'a' }, newRow: { name: 'b' },
      actorId: 'u1', actorName: 'Linh', at: '2026-12-05T01:00:00Z',
    }])
    expect(from).toHaveBeenCalledWith('vt_audit_log')
    expect(b.eq).not.toHaveBeenCalled()
    expect(b.gte).not.toHaveBeenCalled()
    expect(b.order.mock.calls).toEqual([['at', { ascending: false }], ['id', { ascending: true }]])
  })

  it('filters server-side; the days are Vietnam days', async () => {
    const b = withTimeFilters(builder({ data: [] }))
    from.mockReturnValue(b)
    await listAuditLog({ table: 'vt_issues', actorId: 'u1', from: '2026-12-01', to: '2026-12-05' })
    expect(b.eq.mock.calls).toEqual([['table_name', 'vt_issues'], ['actor_id', 'u1']])
    expect(b.gte).toHaveBeenCalledWith('at', '2026-12-01T00:00:00+07:00')
    expect(b.lt).toHaveBeenCalledWith('at', '2026-12-06T00:00:00+07:00')
  })

  it('readAll pages past 1000', async () => {
    const second = withTimeFilters(builder({ data: [ROW] }))
    from.mockReturnValueOnce(withTimeFilters(builder({ data: Array.from({ length: PIPING_PAGE }, () => ROW) }))).mockReturnValueOnce(second)
    expect(await listAuditLog({})).toHaveLength(PIPING_PAGE + 1)
    expect(second.range).toHaveBeenCalledWith(PIPING_PAGE, 2 * PIPING_PAGE - 1)
  })
})
