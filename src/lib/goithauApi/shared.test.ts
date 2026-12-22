import { describe, expect, it, vi } from 'vitest'
import {
  NO_PERMISSION, chunk, directHoursFromRow, issueFromRow, itemFromRow, manpowerDayFromRow, materialFromRow,
  PACKAGE_COLUMNS, PCT_EVENT_COLUMNS, ZONE_EVENT_COLUMNS, packageFromRow, paintSystemFromRow, pctEventFromRow, planFromRow,
  ZONE_COLUMNS, receiptFromRow, roleFromRow, stampsOf, stockFromRow, textOrNull, toError, zoneEventFromRow, zoneFromRow,
} from './shared'

vi.mock('../supabase', () => ({ supabase: {} }))

describe('shared helpers', () => {
  it('re-exports the Piping error mapping: Vietnamese as is, English RLS → NO_PERMISSION', () => {
    expect(toError({ code: 'P0001', message: 'Nhập tên nhà thầu' }).message).toBe('Nhập tên nhà thầu')
    expect(toError({ code: '42501', message: 'Chỉ admin được cấu hình gói thầu' }).message).toBe('Chỉ admin được cấu hình gói thầu')
    expect(toError({ code: '42501', message: 'permission denied for table gt_items' }).message).toBe(NO_PERMISSION)
  })

  it('chunks ids by 100', () => {
    const ids = Array.from({ length: 205 }, (_, i) => `id${i}`)
    expect(chunk(ids).map((c) => c.length)).toEqual([100, 100, 5])
    expect(chunk([], 10)).toEqual([])
    expect(chunk(['a', 'b', 'c'], 2)).toEqual([['a', 'b'], ['c']])
  })

  it('maps stamps and nullable text', () => {
    expect(textOrNull(undefined)).toBeNull()
    expect(stampsOf({ created_at: 'c', created_by_name: null, updated_at: 'u', updated_by_name: 'An' }))
      .toEqual({ createdAt: 'c', createdByName: null, updatedAt: 'u', updatedByName: 'An' })
  })

  it('reads numeric columns sent as strings and bigint ids as numbers', () => {
    expect(itemFromRow({
      id: 'i', package_id: 'p', parent_id: null, seq: 1, name: 'A', weight: '0.550000', level: 2, mode: 'percent',
      drawing_id: null, area_m2: '4500.00',
    })).toEqual({ id: 'i', packageId: 'p', parentId: null, seq: 1, name: 'A', weight: 0.55, level: 2, mode: 'percent', drawingId: null, areaM2: 4500 })
    expect(itemFromRow({ id: 'g', package_id: 'p', parent_id: null, seq: 1, name: 'G', weight: 1, level: 1, mode: null, drawing_id: null, area_m2: null }))
      .toMatchObject({ mode: null, areaM2: null })
    expect(zoneFromRow({
      id: 'z', package_id: 'p', drawing_id: 'd', item_id: null, code: 'Z1', x: '0.1', y: '0.2', w: '0.3', h: '0.4', area_m2: '12.50', area_manual: false,
    })).toEqual({ id: 'z', packageId: 'p', drawingId: 'd', itemId: null, code: 'Z1', x: 0.1, y: 0.2, w: 0.3, h: 0.4, areaM2: 12.5, areaManual: false })
    const poly = [[0.1, 0.2], [0.4, 0.2], [0.1, 0.6]]
    expect(zoneFromRow({ id: 'z', code: 'Z1', poly }).poly).toEqual(poly)
    expect(zoneFromRow({ id: 'z', code: 'Z1', poly: null }).poly).toBeNull()
    expect(ZONE_COLUMNS.split(', ')).toContain('poly')
    expect(zoneEventFromRow({
      id: '17', package_id: 'p', zone_id: 'z', zone_code: 'Z1', item_id: 'i', batch_id: 'b', from_step_id: null, to_step_id: 's',
      from_step_name: null, to_step_name: 'Lớp 1', from_seq: 0, to_seq: 1, area_m2: '12.50', work_date: '2026-12-10', note: '',
      created_at: 't', created_by: 'u', created_by_name: 'An', undone_at: null, undone_by_name: null,
    })).toMatchObject({ id: 17, fromSeq: 0, toSeq: 1, areaM2: 12.5, createdById: 'u', undoneAt: null })
    expect(pctEventFromRow({
      id: 3, package_id: 'p', item_id: 'i', step_id: 's', batch_id: 'b', step_name: 'Lớp 1', step_seq: 1, from_pct: '10.00',
      to_pct: '60.50', area_m2: null, work_date: '2026-12-10', note: 'x', created_at: 't', created_by: null, created_by_name: null,
      undone_at: 'u', undone_by_name: 'An',
    })).toMatchObject({ id: 3, fromPct: 10, toPct: 60.5, areaM2: null, undoneByName: 'An' })
  })
})

describe('4.1.0 mappers (numeric columns as numbers, nullable as null)', () => {
  it('maps the three package settings', () => {
    expect(packageFromRow({ hours_per_shift: '7.50', warn_pct: '5.00', thinner_norm_pct: '12.50' }))
      .toMatchObject({ hoursPerShift: 7.5, warnPct: 5, thinnerNormPct: 12.5 })
  })

  it('maps plans, roles, manpower days and direct hours', () => {
    expect(planFromRow({
      id: 'pl', package_id: 'p', item_id: 'i', step_id: 's', start_date: '2026-12-09', end_date: '2026-12-13',
      planned_area_m2: null, updated_at: 'u', updated_by_name: null,
    })).toEqual({
      id: 'pl', packageId: 'p', itemId: 'i', stepId: 's', startDate: '2026-12-09', endDate: '2026-12-13', plannedAreaM2: null,
      updatedAt: 'u', updatedByName: null,
    })
    expect(planFromRow({ planned_area_m2: '500.00' }).plannedAreaM2).toBe(500)
    expect(roleFromRow({ id: 'r', package_id: 'p', name: 'Painter', kind: 'direct', seq: 5, active: true, color: '#d22766' }))
      .toEqual({ id: 'r', packageId: 'p', name: 'Painter', kind: 'direct', seq: 5, active: true, color: '#d22766' })
    expect(manpowerDayFromRow({
      package_id: 'p', work_date: '2026-12-10', shift: 'day', indirect_people: 3, indirect_hours: '24.00', direct_people: 15,
      direct_hours: '120.00', ot_hours: '30.00', note: null, updated_at: 'u', updated_by_name: 'An',
    })).toEqual({
      packageId: 'p', workDate: '2026-12-10', shift: 'day', indirectPeople: 3, indirectHours: 24, directPeople: 15,
      directHours: 120, otHours: 30, note: '', updatedAt: 'u', updatedByName: 'An',
    })
    expect(directHoursFromRow({ package_id: 'p', item_id: 'i', work_date: '2026-12-10', hours: '120.00', ot_hours: '30.00' }))
      .toEqual({ packageId: 'p', itemId: 'i', workDate: '2026-12-10', hours: 120, otHours: 30 })
  })

  it('maps materials, paint systems, stock, receipts and issues', () => {
    expect(materialFromRow({
      id: 'm', package_id: 'p', code: null, name: 'GTA220', unit: 'Lít', grp: 'thinner', thinner_id: null, plan_qty: '160.000',
      active: true, seq: 14,
    })).toEqual({ id: 'm', packageId: 'p', code: null, name: 'GTA220', unit: 'Lít', grp: 'thinner', thinnerId: null, planQty: 160, active: true, seq: 14 })
    expect(materialFromRow({ plan_qty: null }).planQty).toBeNull()
    expect(paintSystemFromRow({
      id: 'ps', package_id: 'p', item_id: 'i', step_id: 's', paint_id: 'm1', thinner_id: null, ndft_um: '85.00', vs_pct: '65.00',
      lf_pct: '50.00', coef_pct: '25.00', thinner_norm_pct: null,
    })).toEqual({
      id: 'ps', packageId: 'p', itemId: 'i', stepId: 's', paintId: 'm1', thinnerId: null, ndftUm: 85, vsPct: 65, lfPct: 50,
      coefPct: 25, thinnerNormPct: null,
    })
    expect(stockFromRow({ package_id: 'p', material_id: 'm', received: '60.000', issued: '28.000' }))
      .toEqual({ materialId: 'm', received: 60, issued: 28 })
    const stamps = { created_at: 'c', created_by_name: 'Thợ', updated_at: 'u', updated_by_name: null }
    expect(receiptFromRow({
      id: 'r', package_id: 'p', work_date: '2026-12-08', material_id: 'm', qty: '60.000', slip_no: null, note: null, ...stamps,
    })).toEqual({
      id: 'r', packageId: 'p', workDate: '2026-12-08', materialId: 'm', qty: 60, slipNo: null, note: '',
      createdAt: 'c', createdByName: 'Thợ', updatedAt: 'u', updatedByName: null, slipId: null,
    })
    expect(issueFromRow({
      id: 'x', package_id: 'p', work_date: '2026-12-09', item_id: null, step_id: null, material_id: 'm', qty: '13.5', note: 'n', ...stamps,
    })).toMatchObject({ id: 'x', itemId: null, stepId: null, qty: 13.5, note: 'n', createdByName: 'Thợ' })
  })
})

describe('5.0.0 mappers (contract-rel5 §3.3, §4.1): new fields always set', () => {
  it('maps the package KPI colours, null when unset or absent', () => {
    expect(PACKAGE_COLUMNS.endsWith(', kpi_plan_color, kpi_actual_color')).toBe(true)
    expect(packageFromRow({ kpi_plan_color: '#111111', kpi_actual_color: null }))
      .toMatchObject({ kpiPlanColor: '#111111', kpiActualColor: null })
    expect(packageFromRow({})).toMatchObject({ kpiPlanColor: null, kpiActualColor: null })
  })

  it('gives a role without a stored colour the palette colour of its seq', () => {
    expect(roleFromRow({ id: 'r', seq: 1, color: null }).color).toBe('#0a8175')
    expect(roleFromRow({ id: 'r', seq: 10 }).color).toBe('#88690b')
  })

  it('maps the waste of zone and percent events, 0 / null when absent', () => {
    expect(ZONE_EVENT_COLUMNS.endsWith(', waste_hours, waste_reason')).toBe(true)
    expect(PCT_EVENT_COLUMNS.endsWith(', waste_hours, waste_reason')).toBe(true)
    expect(zoneEventFromRow({ id: 1, waste_hours: '1.50', waste_reason: 'Mưa' })).toMatchObject({ wasteHours: 1.5, wasteReason: 'Mưa' })
    expect(zoneEventFromRow({ id: 1 })).toMatchObject({ wasteHours: 0, wasteReason: null })
    expect(pctEventFromRow({ id: 2, waste_hours: '0.33', waste_reason: 'Mưa' })).toMatchObject({ wasteHours: 0.33, wasteReason: 'Mưa' })
    expect(pctEventFromRow({ id: 2, waste_hours: null, waste_reason: null })).toMatchObject({ wasteHours: 0, wasteReason: null })
  })

  it('maps the slip ids of receipts and issues, and the slip number of issues', () => {
    expect(receiptFromRow({ id: 'r', slip_id: 's1' })).toMatchObject({ slipId: 's1' })
    expect(receiptFromRow({ id: 'r' })).toMatchObject({ slipId: null })
    expect(issueFromRow({ id: 'x', slip_id: 's2', slip_no: 'PX-1' })).toMatchObject({ slipId: 's2', slipNo: 'PX-1' })
    expect(issueFromRow({ id: 'x' })).toMatchObject({ slipId: null, slipNo: null })
  })
})
