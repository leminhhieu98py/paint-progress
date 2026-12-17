import { describe, expect, it } from 'vitest'
import { RP_MATERIALS, RP_PAINT_SYSTEMS, RP_STEPS, RP_STOCK } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtStockRow } from '../../../domain/goithau/types'
import { issueLineStep, issueSlipError, lineAvailable, receiptSlipError, slipErrorLine } from './slipDraft'

const line = (key: number, materialId: string | null, qty: number | null, stepId: string | null = null) =>
  ({ key, materialId, qty, stepId })
/** Lớp 2 and Lớp 3 of Structure both use Intergard 475HS Sliver Grey (m-02), 32 L of it in stock. */
const ASK_SYSTEMS = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s3' ? { ...s, paintId: 'm-02' } : s))
const ASK_STOCK: GtStockRow[] = RP_STOCK.map((r) => (r.materialId === 'm-02' ? { ...r, received: 32 } : r))
const issueInput = { materials: RP_MATERIALS, systems: RP_PAINT_SYSTEMS, steps: RP_STEPS, stock: RP_STOCK }

describe('receiptSlipError (R8-VT-4, as gt_save_receipt_slip checks)', () => {
  it('passes valid lines', () => {
    expect(receiptSlipError([line(1, 'm-01', 10), line(2, 'm-13', 5.5)], RP_MATERIALS)).toBeNull()
  })

  it('names the first faulty line: no material, a duplicate (CR5-15), a bad quantity', () => {
    expect(receiptSlipError([line(1, 'm-01', 10), line(2, null, 1)], RP_MATERIALS))
      .toEqual({ line: 2, message: 'Dòng 2: Chọn vật tư' })
    expect(receiptSlipError([line(1, 'm-01', 10), line(2, 'm-01', 1)], RP_MATERIALS))
      .toEqual({ line: 2, message: 'Dòng 2: Vật tư «Interzinc 52E, Grey» bị trùng với dòng 1' })
    expect(receiptSlipError([line(1, 'm-01', null)], RP_MATERIALS))
      .toEqual({ line: 1, message: 'Dòng 1: Số lượng phải lớn hơn 0' })
    expect(receiptSlipError([line(1, 'm-01', 1.2345)], RP_MATERIALS))
      .toEqual({ line: 1, message: 'Dòng 1: Số lượng tối đa 3 chữ số thập phân' })
  })

  it('refuses an inactive or unknown material before a duplicate, as the server does', () => {
    const materials = RP_MATERIALS.map((m) => (m.id === 'm-01' ? { ...m, active: false } : m))
    expect(receiptSlipError([line(1, 'm-13', 1), line(2, 'm-01', 1), line(3, 'm-01', 1)], materials))
      .toEqual({ line: 2, message: 'Dòng 2: Vật tư «Interzinc 52E, Grey» đã ngưng dùng' })
    expect(receiptSlipError([line(1, 'm-99', 1)], RP_MATERIALS)).toEqual({ line: 1, message: 'Dòng 1: Không tìm thấy vật tư' })
  })

  it('asks for a line when there is none', () => {
    expect(receiptSlipError([], RP_MATERIALS)).toEqual({ line: null, message: 'Thêm ít nhất một dòng vật tư' })
  })
})

describe('issueLineStep (GT-STK-3 per line)', () => {
  it('takes the one step, keeps a picked one among several, drops a stale pick', () => {
    expect(issueLineStep(line(1, 'm-01', 1), 'it-struct', issueInput)).toMatchObject({ stepId: 'st-s1', resolution: { kind: 'auto' } })
    const ask = { ...issueInput, systems: ASK_SYSTEMS }
    expect(issueLineStep(line(1, 'm-02', 1, 'st-s3'), 'it-struct', ask)).toMatchObject({ stepId: 'st-s3', resolution: { kind: 'ask' } })
    expect(issueLineStep(line(1, 'm-02', 1, 'st-f1'), 'it-struct', ask).stepId).toBeNull()
    expect(issueLineStep(line(1, 'm-13', 1), null, issueInput)).toEqual({ resolution: { kind: 'none' }, stepId: null })
    expect(issueLineStep(line(1, null, 1), null, issueInput)).toEqual({ resolution: { kind: 'none' }, stepId: null })
  })
})

describe('issueSlipError (R8-VT-4, as gt_save_issue_slip checks)', () => {
  it('passes valid lines', () => {
    expect(issueSlipError({ ...issueInput, itemId: 'it-struct', lines: [line(1, 'm-01', 10), line(2, 'm-13', 5)] })).toBeNull()
  })

  it('names a system paint without a leaf, outside the leaf\'s systems, or without its step', () => {
    expect(issueSlipError({ ...issueInput, itemId: null, lines: [line(1, 'm-13', 1), line(2, 'm-01', 1)] }))
      .toEqual({ line: 2, message: 'Dòng 2: Sơn này thuộc hệ sơn, chọn hạng mục' })
    expect(issueSlipError({ ...issueInput, itemId: 'it-floor', lines: [line(1, 'm-01', 1)] }))
      .toEqual({ line: 1, message: 'Dòng 1: Sơn này không thuộc hệ sơn của hạng mục' })
    expect(issueSlipError({ ...issueInput, systems: ASK_SYSTEMS, itemId: 'it-struct', lines: [line(1, 'm-02', 1)] }))
      .toEqual({ line: 1, message: 'Dòng 1: Chọn lớp sơn' })
  })

  it('refuses the same material on the same step twice, not on two steps (CR5-15)', () => {
    expect(issueSlipError({ ...issueInput, itemId: null, lines: [line(1, 'm-13', 1), line(2, 'm-13', 2)] }))
      .toEqual({ line: 2, message: 'Dòng 2: Vật tư «Acetone» bị trùng với dòng 1' })
    const ask = { ...issueInput, systems: ASK_SYSTEMS, stock: ASK_STOCK, itemId: 'it-struct' }
    expect(issueSlipError({ ...ask, lines: [line(1, 'm-02', 1, 'st-s2'), line(2, 'm-02', 1, 'st-s3')] })).toBeNull()
  })

  it('refuses an inactive material before a duplicate', () => {
    const materials = RP_MATERIALS.map((m) => (m.id === 'm-13' ? { ...m, active: false } : m))
    expect(issueSlipError({ ...issueInput, materials, itemId: null, lines: [line(1, 'm-13', 1), line(2, 'm-13', 1)] }))
      .toEqual({ line: 1, message: 'Dòng 1: Vật tư «Acetone» đã ngưng dùng' })
  })

  it('checks every line\'s own fields before any stock, as the server\'s two passes do', () => {
    expect(issueSlipError({ ...issueInput, itemId: null, lines: [line(1, 'm-13', 151), line(2, null, 1)] }))
      .toEqual({ line: 2, message: 'Dòng 2: Chọn vật tư' })
    expect(issueSlipError({ ...issueInput, itemId: null, lines: [line(1, 'm-13', 151), line(2, 'm-14', 0)] }))
      .toEqual({ line: 2, message: 'Dòng 2: Số lượng phải lớn hơn 0' })
  })

  it('counts the earlier lines of the slip against the stock (GT-STK-5)', () => {
    const ask = { ...issueInput, systems: ASK_SYSTEMS, stock: ASK_STOCK, itemId: 'it-struct' }
    expect(issueSlipError({ ...ask, lines: [line(1, 'm-02', 20, 'st-s2'), line(2, 'm-02', 20, 'st-s3')] }))
      .toEqual({ line: 2, message: 'Dòng 2: Xuất vượt tồn: còn 12 Lít' })
    expect(issueSlipError({ ...issueInput, itemId: null, lines: [line(1, 'm-13', 151)] }))
      .toEqual({ line: 1, message: 'Dòng 1: Xuất vượt tồn: còn 150 Lít' })
  })
})

describe('lineAvailable (a line\'s «Tồn» hint)', () => {
  it('is the stock less the earlier lines of the same material; null without a material', () => {
    const lines = [line(1, 'm-01', 10), line(2, 'm-13', 5), line(3, 'm-01', 4), line(4, null, null)]
    expect(lineAvailable(lines, 0, RP_STOCK)).toBe(32)
    expect(lineAvailable(lines, 2, RP_STOCK)).toBe(22)
    expect(lineAvailable([line(1, 'm-01', 40), line(2, 'm-01', 1)], 1, RP_STOCK)).toBe(0)
    expect(lineAvailable(lines, 3, RP_STOCK)).toBeNull()
  })
})

describe('slipErrorLine', () => {
  it('reads the line a «Dòng n: …» message names', () => {
    expect(slipErrorLine('Dòng 3: Vật tư «Acetone» đã ngưng dùng')).toBe(3)
    expect(slipErrorLine('Gói đã hoàn thành, chỉ admin được nhập số liệu')).toBeNull()
  })
})
