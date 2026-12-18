import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listPackageDrawingsForCopy } from './drawings'

/** One recorded query: table, columns, filters and orders, answered from `rows` by range. */
interface Query { table: string; columns: string; filters: unknown[][]; orders: string[] }
const queries: Query[] = []
const tables: Record<string, Record<string, unknown>[]> = {}

function builder(table: string, columns: string) {
  const q: Query = { table, columns, filters: [], orders: [] }
  queries.push(q)
  const chain = {
    eq: (c: string, v: unknown) => { q.filters.push(['eq', c, v]); return chain },
    not: (c: string, op: string, v: unknown) => { q.filters.push(['not', c, op, v]); return chain },
    order: (c: string) => { q.orders.push(c); return chain },
    range: async (a: number, b: number) => ({ data: (tables[table] ?? []).slice(a, b + 1), error: null }),
  }
  return chain
}
const from = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from } }))

const drawingRow = (id: string, seq: number, imagePath: string | null) => ({
  id, package_id: 'g1', seq, name: `Bản vẽ ${seq}`, image_path: imagePath, image_w: 1600, image_h: 900,
  source_deck_id: null, drawing_name: `${id}.pdf`, drawing_page: null,
})

beforeEach(() => {
  queries.length = 0
  from.mockReset()
  from.mockImplementation((table: string) => ({ select: (columns: string) => builder(table, columns) }))
  tables.gt_drawings = [drawingRow('a', 1, 'g1/a.png'), drawingRow('b', 2, 'g1/b.png')]
  tables.gt_zones = [
    { id: 'z1', drawing_id: 'a', area_m2: '120.5' },
    { id: 'z2', drawing_id: 'a', area_m2: 79.5 },
  ]
})

describe('listPackageDrawingsForCopy', () => {
  it('reads only the package\'s drawings with an image and their zone areas, paged by a total order', async () => {
    await listPackageDrawingsForCopy('g1')
    const drawings = queries.find((q) => q.table === 'gt_drawings')
    // An image the server can size: path, width and height all set.
    expect(drawings?.filters).toEqual([
      ['eq', 'package_id', 'g1'], ['not', 'image_path', 'is', null],
      ['not', 'image_w', 'is', null], ['not', 'image_h', 'is', null],
    ])
    expect(drawings?.orders).toEqual(['seq', 'id'])
    const zones = queries.find((q) => q.table === 'gt_zones')
    expect(zones?.columns).toBe('id, drawing_id, area_m2')
    expect(zones?.filters).toEqual([['eq', 'package_id', 'g1']])
    expect(zones?.orders).toEqual(['drawing_id', 'id'])
  })

  it('keeps only the drawings that have zones, with their count and Σ area', async () => {
    const rows = await listPackageDrawingsForCopy('g1')
    expect(rows.map((r) => [r.id, r.name, r.imagePath, r.zones, r.zoneAreaM2])).toEqual([
      ['a', 'Bản vẽ 1', 'g1/a.png', 2, 200],
    ])
    expect(rows[0].drawingName).toBe('a.pdf')
  })
})
