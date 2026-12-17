import { describe, expect, it } from 'vitest'
import {
  RP_ISSUES, RP_MATERIALS, RP_PAINT_SYSTEMS, RP_STEPS, RP_STOCK, RP_WORKBOOK_AREAS,
} from './__fixtures__/dailyRp'
import { computedPlans, materialPlans } from './paint'
import {
  availableFor, formatGtQty, issueDraftError, issueStepOptions, ledgerTotals, materialTableRows, otherMaterials, receiptDraftError,
  stockSummary,
} from './stock'
import type { GtMaterial, GtStockRow } from './types'

const mat = (id: string) => RP_MATERIALS.find((m) => m.id === id) as GtMaterial
const stockOf = (id: string) => RP_STOCK.find((s) => s.materialId === id) as GtStockRow
const FIXTURE_AREAS = new Map([['it-struct', 500], ['it-truss', 100], ['it-floor', 4500]])
const planMap = (areas: Map<string, number>) =>
  materialPlans(RP_MATERIALS, computedPlans({ systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, leafArea: areas, packageNormPct: 10 }), false)

describe('formatGtQty (= gt_fmt_qty)', () => {
  it('groups with «.», up to 3 decimals after «,», trailing zeros dropped', () => {
    expect(formatGtQty(1234.5)).toBe('1.234,5')
    expect(formatGtQty(32)).toBe('32')
    expect(formatGtQty(0.1234)).toBe('0,123')
    expect(formatGtQty(1234567.891)).toBe('1.234.567,891')
  })
})

describe('stockSummary (GT-CALC-P7)', () => {
  it('with the workbook areas: Interzinc plan 408, received 60 → 14,71 %, còn 348, «Đang nhận»', () => {
    const rows = stockSummary(RP_MATERIALS, RP_STOCK, planMap(RP_WORKBOOK_AREAS))
    expect(rows.map((r) => r.materialId)).toEqual(RP_MATERIALS.map((m) => m.id))
    const interzinc = rows[0]
    expect(interzinc).toMatchObject({ materialId: 'm-01', plan: 408, received: 60, issued: 28, stock: 32, toSupply: 348, status: 'partial' })
    expect(interzinc.receivedPct).toBeCloseTo(0.1471, 4)
  })

  it('with the fixture areas: plan 59, received 60 → «Nhận vượt dự kiến», còn 0', () => {
    const rows = stockSummary(RP_MATERIALS, RP_STOCK, planMap(new Map([['it-struct', 500], ['it-truss', 100], ['it-floor', 4500]])))
    expect(rows[0]).toMatchObject({ plan: 59, received: 60, toSupply: 0, status: 'over' })
  })

  it('reads none, full and no plan', () => {
    const rows = stockSummary(RP_MATERIALS, RP_STOCK, planMap(RP_WORKBOOK_AREAS))
    expect(rows.find((r) => r.materialId === 'm-09')).toMatchObject({ plan: 60, received: 0, receivedPct: 0, toSupply: 60, status: 'none' })
    const plans = new Map([['m-01', { effective: 60 }]])
    expect(stockSummary([mat('m-01')], RP_STOCK, plans)[0]).toMatchObject({ status: 'full', toSupply: 0, receivedPct: 1 })
    expect(stockSummary([mat('m-01')], RP_STOCK, new Map([['m-01', { effective: null }]]))[0])
      .toMatchObject({ plan: null, receivedPct: null, toSupply: null, status: null, stock: 32 })
    expect(stockSummary([mat('m-01')], [], new Map([['m-01', { effective: 0 }]]))[0])
      .toMatchObject({ received: 0, issued: 0, stock: 0, receivedPct: null, status: 'none' })
  })
})

describe('otherMaterials (GT-STK-6 Vật tư khác)', () => {
  it('lists solvents, others and non-system paints, plan against issued for the package', () => {
    const computed = computedPlans({ systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, leafArea: FIXTURE_AREAS, packageNormPct: 10 })
    const rows = otherMaterials(RP_MATERIALS, RP_ISSUES, planMap(FIXTURE_AREAS), new Set(computed.keys()), '2026-12-15')
    expect(rows.map((r) => r.materialId)).toEqual(['m-09', 'm-10', 'm-11', 'm-12', 'm-13', 'm-17', 'm-18'])
    expect(rows.find((r) => r.materialId === 'm-13')).toEqual({ materialId: 'm-13', plan: 3000, issued: 50, remaining: 2950, pct: 50 / 3000 })
    expect(otherMaterials(RP_MATERIALS, RP_ISSUES, planMap(FIXTURE_AREAS), new Set(computed.keys()), '2026-12-09')
      .find((r) => r.materialId === 'm-13')?.issued).toBe(0)
    expect(otherMaterials([mat('m-13')], [], new Map([['m-13', { effective: null }]]), new Set(), '2026-12-15'))
      .toEqual([{ materialId: 'm-13', plan: null, issued: 0, remaining: null, pct: null }])
  })
})

describe('availableFor / issueDraftError (GT-STK-5)', () => {
  const ok = { itemId: 'it-struct', stepId: 'st-s1', material: mat('m-01'), qty: 10, available: 32, resolution: { kind: 'auto' as const, stepId: 'st-s1' }, note: '' }

  it('is the stock, plus the edited issue’s own qty on the same material', () => {
    expect(availableFor(stockOf('m-01'), null, 'm-01')).toBe(32)
    expect(availableFor(stockOf('m-01'), { materialId: 'm-01', qty: 28 }, 'm-01')).toBe(60)
    expect(availableFor(stockOf('m-01'), { materialId: 'm-05', qty: 28 }, 'm-01')).toBe(32)
    expect(availableFor(undefined, null, 'm-01')).toBe(0)
  })

  it('refuses an issue over the stock: «Xuất vượt tồn: còn 32 Lít», editing i-1 → còn 60', () => {
    expect(issueDraftError({ ...ok, qty: 33 })).toBe('Xuất vượt tồn: còn 32 Lít')
    expect(issueDraftError({ ...ok, qty: 32 })).toBeNull()
    const editing = availableFor(stockOf('m-01'), { materialId: 'm-01', qty: 28 }, 'm-01')
    expect(issueDraftError({ ...ok, qty: 61, available: editing })).toBe('Xuất vượt tồn: còn 60 Lít')
    expect(issueDraftError({ ...ok, qty: 2, available: 1.5 })).toBe('Xuất vượt tồn: còn 1,5 Lít')
  })

  it('checks material, quantity, note, then the step resolution', () => {
    expect(issueDraftError({ ...ok, material: null })).toBe('Chọn vật tư')
    expect(issueDraftError({ ...ok, qty: null })).toBe('Số lượng phải lớn hơn 0')
    expect(issueDraftError({ ...ok, qty: 0 })).toBe('Số lượng phải lớn hơn 0')
    expect(issueDraftError({ ...ok, qty: 1.2345 })).toBe('Số lượng tối đa 3 chữ số thập phân')
    expect(issueDraftError({ ...ok, qty: 1e11 })).toBe('Số lượng quá lớn')
    expect(issueDraftError({ ...ok, note: 'x'.repeat(1001) })).toBe('Ghi chú tối đa 1000 ký tự')
    expect(issueDraftError({ ...ok, itemId: null, resolution: { kind: 'needLeaf' } })).toBe('Sơn này thuộc hệ sơn, chọn hạng mục')
    expect(issueDraftError({ ...ok, itemId: 'it-floor', resolution: { kind: 'refused' } })).toBe('Sơn này không thuộc hệ sơn của hạng mục')
    const ask = { kind: 'ask' as const, stepIds: ['st-s2', 'st-s3'] }
    expect(issueDraftError({ ...ok, stepId: null, resolution: ask })).toBe('Chọn lớp sơn')
    expect(issueDraftError({ ...ok, stepId: 'st-s1', resolution: ask })).toBe('Lớp không dùng sơn này')
    expect(issueDraftError({ ...ok, stepId: 'st-s3', resolution: ask })).toBeNull()
    expect(issueDraftError({ ...ok, itemId: null, stepId: null, material: mat('m-13'), resolution: { kind: 'none' }, available: 150 })).toBeNull()
  })
})

describe('issueStepOptions (GT-STK-3)', () => {
  it('resolves the five kinds', () => {
    expect(issueStepOptions('it-struct', mat('m-01'), RP_PAINT_SYSTEMS, RP_STEPS)).toEqual({ kind: 'auto', stepId: 'st-s1' })
    expect(issueStepOptions('it-floor', mat('m-01'), RP_PAINT_SYSTEMS, RP_STEPS)).toEqual({ kind: 'refused' })
    expect(issueStepOptions(null, mat('m-01'), RP_PAINT_SYSTEMS, RP_STEPS)).toEqual({ kind: 'needLeaf' })
    expect(issueStepOptions(null, mat('m-09'), RP_PAINT_SYSTEMS, RP_STEPS)).toEqual({ kind: 'none' })
    expect(issueStepOptions('it-struct', mat('m-09'), RP_PAINT_SYSTEMS, RP_STEPS)).toEqual({ kind: 'none' })
    expect(issueStepOptions(null, mat('m-13'), RP_PAINT_SYSTEMS, RP_STEPS)).toEqual({ kind: 'none' })
    expect(issueStepOptions('it-floor', mat('m-14'), RP_PAINT_SYSTEMS, RP_STEPS)).toEqual({ kind: 'none' })
    const shared = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s2' ? { ...s, paintId: 'm-03' } : s))
    expect(issueStepOptions('it-struct', mat('m-03'), [...shared].reverse(), RP_STEPS)).toEqual({ kind: 'ask', stepIds: ['st-s2', 'st-s3'] })
  })
})

describe('receiptDraftError', () => {
  const ok = { material: mat('m-01'), qty: 10, slipNo: 'PN-1', note: '' }

  it('checks material, quantity, slip number and note', () => {
    expect(receiptDraftError(ok)).toBeNull()
    expect(receiptDraftError({ ...ok, slipNo: null })).toBeNull()
    expect(receiptDraftError({ ...ok, material: null })).toBe('Chọn vật tư')
    expect(receiptDraftError({ ...ok, qty: -1 })).toBe('Số lượng phải lớn hơn 0')
    expect(receiptDraftError({ ...ok, qty: 0.0005 })).toBe('Số lượng tối đa 3 chữ số thập phân')
    expect(receiptDraftError({ ...ok, qty: 99999999999.999 })).toBeNull()
    expect(receiptDraftError({ ...ok, qty: 100000000000 })).toBe('Số lượng quá lớn')
    expect(receiptDraftError({ ...ok, slipNo: 'x'.repeat(51) })).toBe('Số phiếu tối đa 50 ký tự')
    expect(receiptDraftError({ ...ok, note: 'x'.repeat(1001) })).toBe('Ghi chú tối đa 1000 ký tự')
  })
})

describe('materialTableRows (R8-VT-2 Bảng vật tư)', () => {
  const computed = computedPlans({ systems: RP_PAINT_SYSTEMS, materials: RP_MATERIALS, leafArea: RP_WORKBOOK_AREAS, packageNormPct: 10 })

  it('lists every material of every group in seq order with its name, unit and group', () => {
    const rows = materialTableRows(RP_MATERIALS, RP_STOCK, materialPlans(RP_MATERIALS, computed, false))
    expect(rows.map((r) => r.materialId)).toEqual(RP_MATERIALS.map((m) => m.id))
    expect(rows[0]).toMatchObject({
      materialId: 'm-01', name: 'Interzinc 52E, Grey', unit: 'Lít', grp: 'paint', plan: 408, received: 60, receivedPct: 60 / 408,
      issued: 28, stock: 32, remaining: 348, status: 'partial',
    })
    expect(rows.find((r) => r.materialId === 'm-13')).toMatchObject({ grp: 'solvent', plan: 3000, received: 200, remaining: 2800 })
    expect(rows.find((r) => r.materialId === 'm-14')).toMatchObject({ grp: 'thinner', plan: 160, received: 20, remaining: 140 })
  })

  it('gives SL còn phải cấp = max(0, PMC dự kiến cấp − Đã nhận), null without a plan', () => {
    const plans = new Map([['m-01', { effective: 50 }], ['m-05', { effective: null }]])
    const rows = materialTableRows([mat('m-01'), mat('m-05')], RP_STOCK, plans)
    expect(rows[0]).toMatchObject({ plan: 50, received: 60, remaining: 0, status: 'over' })
    expect(rows[1]).toMatchObject({ plan: null, remaining: null, status: null })
  })

  it('carries the computed / override split to the admin only (AC-9)', () => {
    const typed = RP_MATERIALS.map((m) => (m.id === 'm-01' ? { ...m, planQty: 400 } : m))
    const admin = materialTableRows(typed, RP_STOCK, materialPlans(typed, computed, true))
    expect(admin[0]).toMatchObject({ plan: 400, computed: 408, override: 400 })
    const viewer = materialTableRows(typed, RP_STOCK, materialPlans(typed, computed, false))
    expect('computed' in viewer[0]).toBe(false)
    expect('override' in viewer[0]).toBe(false)
  })
})

describe('ledgerTotals (Sổ nhận / Sổ xuất totals)', () => {
  const rows = [
    { materialId: 'm-05', qty: 100 }, { materialId: 'm-01', qty: 28 }, { materialId: 'm-01', qty: 0.1 }, { materialId: 'm-01', qty: 0.2 },
  ]

  it('totals every material present, in material seq, without float noise', () => {
    expect(ledgerTotals(rows, RP_MATERIALS, [])).toEqual([
      { materialId: 'm-01', name: 'Interzinc 52E, Grey', unit: 'Lít', total: 28.3 },
      { materialId: 'm-05', name: 'Intergard 251, Grey', unit: 'Lít', total: 100 },
    ])
  })

  it('totals the selected materials only, 0 for one without a line', () => {
    expect(ledgerTotals(rows, RP_MATERIALS, ['m-13', 'm-05'])).toEqual([
      { materialId: 'm-05', name: 'Intergard 251, Grey', unit: 'Lít', total: 100 },
      { materialId: 'm-13', name: 'Acetone', unit: 'Lít', total: 0 },
    ])
  })
})
