import { describe, expect, it } from 'vitest'
import {
  ASSET_STATUS_LABEL, CONDITION_LABEL, GROUP_LABEL, IMPORT_KIND_LABEL, LINE_STATUS_TONE, MISSING, MOVEMENT_LABEL,
  PROJECT_STATUS_LABEL,
  PURCHASE_STATUS_LABEL, formatDay, formatLate, formatMoney, formatPct, formatQty,
} from './format'

describe('number formats (vi)', () => {
  it('formatQty: thousands dot, decimal comma, at most 2 decimals, - when missing', () => {
    expect(formatQty(1540)).toBe('1.540')
    expect(formatQty(12.5)).toBe('12,5')
    expect(formatQty(41.25333333333333)).toBe('41,25')
    expect(formatQty(0)).toBe('0')
    expect(formatQty(-0.001)).toBe('0')
    expect(formatQty(-3)).toBe('-3')
    expect(formatQty(null)).toBe(MISSING)
    expect(formatQty(Number.NaN)).toBe(MISSING)
  })

  it('formatMoney: no decimals', () => {
    expect(formatMoney(1234567.5)).toBe('1.234.568')
    expect(formatMoney(null)).toBe('-')
  })

  it('formatPct: one decimal', () => {
    expect(formatPct(0.485)).toBe('48,5%')
    expect(formatPct(1)).toBe('100,0%')
    expect(formatPct(null)).toBe('-')
  })
})

describe('formatDay / formatLate', () => {
  it('formats DD/MM/YYYY', () => {
    expect(formatDay('2026-04-24')).toBe('24/04/2026')
    expect(formatDay(null)).toBe('-')
  })

  it('formats days late', () => {
    expect(formatLate(3)).toBe('trễ 3 ngày')
  })
})

describe('labels', () => {
  it('names groups, statuses, conditions and movements in the spec copy', () => {
    expect(GROUP_LABEL).toEqual({
      VTTH: 'VTTH', CCDC: 'CCDC', MMTB: 'MMTB', BHLD: 'BHLĐ', VTTH_SON: 'VTTH Sơn', HAT_MAI: 'Hạt mài',
    })
    expect(PURCHASE_STATUS_LABEL).toEqual({ requested: 'Đã đề xuất', buying: 'Đang mua', shipping: 'Đang giao' })
    expect(ASSET_STATUS_LABEL).toEqual({
      in_stock: 'Trong kho', issued: 'Đang cấp', repair: 'Chờ sửa', disposed: 'Đã thanh lý',
    })
    expect(CONDITION_LABEL).toEqual({
      new: 'Mới', used: 'Đã sử dụng', good: 'Tốt', damaged: 'Hư hỏng – cần sửa chữa', disposed: 'Thanh lý – trả lại XTBTH',
    })
    expect(PROJECT_STATUS_LABEL).toEqual({ true: 'Đang hoạt động', false: 'Ngưng' })
    expect(MOVEMENT_LABEL).toEqual({
      opening: 'Tồn đầu', putaway: 'Nhập kho', other_in: 'Nhập khác', issue: 'Cấp phát', adjust: 'Kiểm kê',
      transfer_out: 'Chuyển đi', transfer_in: 'Chuyển đến',
    })
    expect(Object.keys(IMPORT_KIND_LABEL)).toHaveLength(8)
    expect(IMPORT_KIND_LABEL.opening_stock).toBe('Tồn đầu')
  })
})

describe('LINE_STATUS_TONE', () => {
  it('gives every request line status a tone', () => {
    expect(LINE_STATUS_TONE['Đã nhập kho']).toBe('ok')
    expect(LINE_STATUS_TONE['Giao thiếu (đóng)']).toBe('warn')
    expect(Object.keys(LINE_STATUS_TONE)).toHaveLength(9)
  })
})
