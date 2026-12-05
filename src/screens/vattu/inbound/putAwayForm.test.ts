import { describe, expect, it } from 'vitest'
import { material } from '../../../domain/vattu/__fixtures__/context'
import type { Asset, Batch } from '../../../domain/vattu/types'
import {
  OTHER_IN_MAX_CODES, emptyStockIn, existingBatch, generateCodes, newPart, resizeCodes, stockInError, stockInPayload, type StockInDraft,
} from './putAwayForm'

const PAINT = material('SON01', 'Lít', 'VTTH_SON')
const BOLT = material('VT01', 'Cái', 'VTTH')
const DRILL = material('KHOAN', 'Cái', 'CCDC')
const BATCHES: Batch[] = [{ id: 'b1', materialId: 'm:SON01', batchNo: 'L-01', mfgDate: '2026-01-01', expiryDate: '2027-01-01' }]
const ASSETS = [{ mgmtCode: 'KH-001' }] as Asset[]

const draft = (extra: Partial<StockInDraft>): StockInDraft => ({ ...emptyStockIn('2026-12-05', 'w1'), ...extra })
const part = (qty: number | null, batchNo = '', expiryDate: string | null = null, mfgDate: string | null = null) =>
  ({ ...newPart(), qty, batchNo, expiryDate, mfgDate })
const ctx = { max: 10, batches: BATCHES, assets: ASSETS }

describe('generateCodes (STK-1 Mã quản lý helper)', () => {
  it('numbers N codes from the start, keeping the start\'s width', () => {
    expect(generateCodes('KH-', '008', 3)).toEqual(['KH-008', 'KH-009', 'KH-010'])
    expect(generateCodes('MK', '1', 2)).toEqual(['MK1', 'MK2'])
    expect(generateCodes('X', '98', 3)).toEqual(['X98', 'X99', 'X100'])
  })

  it('makes nothing without a number to start from', () => {
    expect(generateCodes('KH-', '', 3)).toEqual([])
    expect(generateCodes('KH-', 'a1', 3)).toEqual([])
    expect(generateCodes('KH-', '1', 0)).toEqual([])
  })

  it('keeps typed codes when the count changes', () => {
    expect(resizeCodes(['a', 'b'], 3)).toEqual(['a', 'b', ''])
    expect(resizeCodes(['a', 'b', 'c'], 1)).toEqual(['a'])
  })
})

describe('existingBatch (B16)', () => {
  it('finds a stored batch of the material by its number, case and spaces aside', () => {
    expect(existingBatch('m:SON01', ' l-01 ', BATCHES)?.id).toBe('b1')
    expect(existingBatch('m:VT01', 'L-01', BATCHES)).toBeUndefined()
    expect(existingBatch('m:SON01', '', BATCHES)).toBeUndefined()
  })
})

describe('stockInError', () => {
  it('needs a warehouse', () => {
    expect(stockInError(draft({ warehouseId: null, parts: [part(1)] }), BOLT, ctx)).toBe('Cần chọn kho')
  })

  it('needs a positive quantity in every part, within what waits', () => {
    expect(stockInError(draft({ parts: [part(null)] }), BOLT, ctx)).toBe('Thiếu số lượng')
    expect(stockInError(draft({ parts: [part(0)] }), BOLT, ctx)).toBe('Thiếu số lượng')
    expect(stockInError(draft({ parts: [part(10)] }), BOLT, ctx)).toBeNull()
    expect(stockInError(draft({ parts: [part(10.5)] }), BOLT, ctx)).toBe('Số lượng vượt số chờ nhập kho (10)')
    expect(stockInError(draft({ parts: [part(50)] }), BOLT, { ...ctx, max: null })).toBeNull()
  })

  it('needs Batch No and HSD for a batch-tracked material, NSX optional, split parts summed', () => {
    expect(stockInError(draft({ parts: [part(2, 'L-02')] }), PAINT, ctx)).toBe('Vật tư quản lý theo batch: cần Batch No và HSD')
    expect(stockInError(draft({ parts: [part(2, '', '2027-05-01')] }), PAINT, ctx)).toBe('Vật tư quản lý theo batch: cần Batch No và HSD')
    expect(stockInError(draft({ parts: [part(2, 'L-02', '2027-05-01', '2027-06-01')] }), PAINT, ctx)).toBe('NSX phải trước HSD')
    expect(stockInError(draft({ parts: [part(6, 'L-02', '2027-05-01'), part(4, 'L-01')] }), PAINT, ctx)).toBeNull()
    expect(stockInError(draft({ parts: [part(6, 'L-02', '2027-05-01'), part(5, 'L-01')] }), PAINT, ctx))
      .toBe('Số lượng vượt số chờ nhập kho (10)')
  })

  it('needs one new, distinct Mã quản lý per unit of CCDC/MMTB', () => {
    expect(stockInError(draft({ count: null }), DRILL, ctx)).toBe('Thiếu số lượng')
    expect(stockInError(draft({ count: 11, codes: resizeCodes([], 11) }), DRILL, ctx)).toBe('Số lượng vượt số chờ nhập kho (10)')
    expect(stockInError(draft({ count: 2, codes: ['KH-002', ' '] }), DRILL, ctx)).toBe('Thiếu mã quản lý')
    expect(stockInError(draft({ count: 2, codes: ['KH-002', 'kh-002'] }), DRILL, ctx)).toBe('Mã quản lý đã tồn tại: kh-002')
    expect(stockInError(draft({ count: 1, codes: ['kh-001'] }), DRILL, ctx)).toBe('Mã quản lý đã tồn tại: kh-001')
    expect(stockInError(draft({ count: 2, codes: ['KH-002', 'KH-003'] }), DRILL, ctx)).toBeNull()
  })

  it('caps one Nhập khác at 500 codes', () => {
    const codes = generateCodes('X', '1', 501)
    expect(stockInError(draft({ count: 501, codes }), DRILL, { ...ctx, max: null })).toBe('Tối đa 500 mã mỗi lần')
    expect(stockInError(draft({ count: 500, codes: codes.slice(0, 500) }), DRILL, { ...ctx, max: null })).toBeNull()
    expect(OTHER_IN_MAX_CODES).toBe(500)
  })
})

describe('stockInPayload', () => {
  it('sends quantity parts, a stored batch with its stored dates', () => {
    expect(stockInPayload(draft({ parts: [part(6, ' L-02 ', '2027-05-01'), part(4, 'l-01')] }), PAINT, BATCHES)).toEqual({
      parts: [
        { qty: 6, batch: { batchNo: 'L-02', mfgDate: null, expiryDate: '2027-05-01' } },
        { qty: 4, batch: { batchNo: 'L-01', mfgDate: '2026-01-01', expiryDate: '2027-01-01' } },
      ],
      assets: [],
    })
    expect(stockInPayload(draft({ parts: [part(3)] }), BOLT, BATCHES)).toEqual({ parts: [{ qty: 3, batch: null }], assets: [] })
  })

  it('sends one asset per trimmed code for CCDC/MMTB', () => {
    expect(stockInPayload(draft({ count: 2, codes: [' KH-002', 'KH-003 '] }), DRILL, BATCHES)).toEqual({
      parts: [],
      assets: [{ mgmtCode: 'KH-002' }, { mgmtCode: 'KH-003' }],
    })
  })
})
