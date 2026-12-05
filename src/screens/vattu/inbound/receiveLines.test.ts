import { describe, expect, it } from 'vitest'
import { buildLineRows } from '../requests/requestRows'
import { delivery, line, material, progress, project, request, warehouse } from '../requests/requestFixtures'
import { findOpenLines, recentDeliveries } from './receiveLines'

const MATERIALS = [material('VT01', 'Cái'), material('SON02', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy' })]
const masters = { materials: MATERIALS, projects: [project('LDV')], warehouses: [warehouse('Kho A')] }
const data = {
  requests: [request('r1', '0100-2026-YCDX-LDV', 'p:LDV', '2026-11-20')],
  lines: [
    line('l1', 'r1', 'm:VT01', 1, 10, { needBy: '2026-12-20' }),
    line('l2', 'r1', 'm:SON02', 2, 5, { needBy: '2026-12-01' }),
    line('l3', 'r1', 'm:VT01', 3, 4, { closed: true }),
    line('l4', 'r1', 'm:VT01', 4, 4, { cancelled: true }),
    line('l5', 'r1', 'm:SON02', 5, 2, { needBy: '2026-12-02' }),
  ],
  progress: [progress('l5', 2)],
  deliveries: [
    delivery('d1', 'l5', '2026-12-03', 2, { createdAt: '2026-12-03T02:00:00Z' }),
    delivery('d2', 'l1', '2026-12-04', 1, { createdAt: '2026-12-04T02:00:00Z', cancelled: true }),
    delivery('d3', 'l1', '2025-01-01', 1, { createdAt: '2026-12-04T03:00:00Z', historical: true }),
    delivery('d4', 'l2', '2026-12-04', 1, { createdAt: '2026-12-04T04:00:00Z' }),
  ],
}
const rows = buildLineRows(data, masters, '2026-12-05')

describe('findOpenLines (RCV-1)', () => {
  it('offers the lines still to deliver, the earliest need first', () => {
    expect(findOpenLines(rows, '').map((r) => r.key)).toEqual(['l2', 'l1'])
  })

  it('finds a line by its phiếu, code or name, typed without tones', () => {
    expect(findOpenLines(rows, '0100-2026').map((r) => r.key)).toEqual(['l2', 'l1'])
    expect(findOpenLines(rows, 'son lot').map((r) => r.key)).toEqual(['l2'])
    expect(findOpenLines(rows, 'vt01').map((r) => r.key)).toEqual(['l1'])
  })
})

describe('recentDeliveries', () => {
  it('lists the live, non-historical deliveries newest first, with their line', () => {
    expect(recentDeliveries(rows, data.deliveries).map((d) => [d.delivery.id, d.row.key])).toEqual([['d4', 'l2'], ['d1', 'l5']])
  })

  it('keeps the newest ones only', () => {
    expect(recentDeliveries(rows, data.deliveries, 1).map((d) => d.delivery.id)).toEqual(['d4'])
  })
})
