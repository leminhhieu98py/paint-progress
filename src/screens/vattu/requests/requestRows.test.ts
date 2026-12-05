import { describe, expect, it } from 'vitest'
import { delivery, line, material, progress, project, request, warehouse } from './requestFixtures'
import { NO_FILTERS, buildLineRows, filterCount, filterLineRows, groupByRequest } from './requestRows'

const TODAY = '2026-12-05'
const MATERIALS = [material('VT01', 'Cái'), material('SON02', 'Lít', 'VTTH_SON', { name: 'Sơn lót epoxy' })]
const PROJECTS = [project('BB1_CPPTS', 'BlockB1'), project('LDV', 'Lạc Đà Vàng')]
const WAREHOUSES = [warehouse('Kho A'), warehouse('Kho B')]
const masters = { materials: MATERIALS, projects: PROJECTS, warehouses: WAREHOUSES }

const R1 = request('r1', '2675-2026-YCDX-BB1', 'p:BB1_CPPTS', '2026-11-01', { approverName: 'Trần Duyệt' })
const R2 = request('r2', '0100-2026-YCDX-LDV', 'p:LDV', '2026-11-20')

const data = {
  requests: [R1, R2],
  lines: [
    line('l1', 'r1', 'm:VT01', 1, 10, { needBy: '2026-11-30' }),
    line('l2', 'r1', 'm:SON02', 2, 5, { needBy: '2026-12-10', ycxkNo: 'YCXK-77' }),
    line('l3', 'r2', 'm:VT01', 1, 4, { cancelled: true }),
  ],
  progress: [
    progress('l1', 6, { lastDeliveredOn: '2026-11-28', deliveryCount: 2, putAway: 2, places: 'Kho A / Kệ 1' }),
    progress('l2', 0),
  ],
  deliveries: [
    delivery('d1', 'l1', '2026-11-25', 4, { warehouseId: 'w:Kho B' }),
    delivery('d2', 'l1', '2026-11-28', 2, { warehouseId: 'w:Kho A' }),
    delivery('d3', 'l1', '2026-11-29', 9, { warehouseId: 'w:Kho A', cancelled: true }),
  ],
}

describe('buildLineRows (PDX-4)', () => {
  const rows = buildLineRows(data, masters, TODAY)

  it('lists every line newest request first, then by order in the request', () => {
    expect(rows.map((r) => r.key)).toEqual(['l3', 'l1', 'l2'])
  })

  it('derives status, remaining and lateness from the progress (C6, ALR-1)', () => {
    const l1 = rows.find((r) => r.key === 'l1')!
    expect(l1.status).toBe('Đã nhập kho một phần')
    expect(l1.delivered).toBe(6)
    expect(l1.remaining).toBe(4)
    expect(l1.lateDays).toBe(5)
    expect(l1.lastDeliveredOn).toBe('2026-11-28')
    const l2 = rows.find((r) => r.key === 'l2')!
    expect(l2.status).toBe('Đã đề xuất')
    expect(l2.lateDays).toBeNull()
    const l3 = rows.find((r) => r.key === 'l3')!
    expect(l3.status).toBe('Huỷ')
    expect(l3.remaining).toBe(0)
  })

  it('names the receiving warehouses of live deliveries (Vị trí lưu kho, C4) and the put-away places (Kho đã nhập)', () => {
    const l1 = rows.find((r) => r.key === 'l1')!
    expect(l1.receiveWarehouses).toBe('Kho A, Kho B')
    expect(l1.places).toBe('Kho A / Kệ 1')
    expect(l1.deliveries.map((d) => d.id)).toEqual(['d1', 'd2'])
    expect(rows.find((r) => r.key === 'l2')!.receiveWarehouses).toBeNull()
  })

  it('carries the request, its project and the material', () => {
    const l2 = rows.find((r) => r.key === 'l2')!
    expect(l2.request.approverName).toBe('Trần Duyệt')
    expect(l2.project?.code).toBe('BB1_CPPTS')
    expect(l2.material?.name).toBe('Sơn lót epoxy')
  })
})

describe('filterLineRows', () => {
  const rows = buildLineRows(data, masters, TODAY)
  const keys = (f: Partial<typeof NO_FILTERS>) => filterLineRows(rows, { ...NO_FILTERS, ...f }).map((r) => r.key)

  it('keeps every row with no filter', () => {
    expect(keys({})).toEqual(['l3', 'l1', 'l2'])
    expect(filterCount(NO_FILTERS)).toBe(0)
  })

  it('narrows by project, request, status and late lines', () => {
    expect(keys({ projectId: 'p:LDV' })).toEqual(['l3'])
    expect(keys({ requestId: 'r1' })).toEqual(['l1', 'l2'])
    expect(keys({ status: 'Đã đề xuất' })).toEqual(['l2'])
    expect(keys({ lateOnly: true })).toEqual(['l1'])
  })

  it('finds a code or a name typed without tones', () => {
    expect(keys({ search: 'son lot' })).toEqual(['l2'])
    expect(keys({ search: 'vt01' })).toEqual(['l3', 'l1'])
  })

  it('finds a phiếu number or a YCXK number (the Truy xuất links)', () => {
    expect(keys({ search: '0100-2026-YCDX-LDV' })).toEqual(['l3'])
    expect(keys({ search: 'ycxk-77' })).toEqual(['l2'])
  })

  it('narrows by the request date, both ends included', () => {
    expect(keys({ from: '2026-11-20' })).toEqual(['l3'])
    expect(keys({ to: '2026-11-01' })).toEqual(['l1', 'l2'])
  })

  it('counts the filters off their defaults', () => {
    expect(filterCount({ ...NO_FILTERS, projectId: 'p:LDV', lateOnly: true, search: 'x', from: '2026-01-01' })).toBe(4)
  })
})

describe('groupByRequest', () => {
  it('groups the rows by request in their order, counting the late lines', () => {
    const groups = groupByRequest(buildLineRows(data, masters, TODAY))
    expect(groups.map((g) => [g.key, g.rows.map((r) => r.key), g.lateCount])).toEqual([
      ['r:r2', ['l3'], 0],
      ['r:r1', ['l1', 'l2'], 1],
    ])
  })
})
