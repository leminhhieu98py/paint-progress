import { describe, expect, it } from 'vitest'
import { deliveryError, type DeliveryDraft } from './receiveForm'

const TODAY = '2026-12-05'
const ok: DeliveryDraft = { day: TODAY, qty: 4, warehouseId: 'w:A', note: '' }
const check = (d: Partial<DeliveryDraft>, o: { max?: number; integer?: boolean; historical?: boolean } = {}) =>
  deliveryError({ ...ok, ...d }, { today: TODAY, max: o.max ?? 4, integer: o.integer ?? false, historical: o.historical ?? false })

describe('deliveryError (RCV-1, B34, C4)', () => {
  it('accepts 0 < qty ≤ remaining, a day up to today and a warehouse', () => {
    expect(check({})).toBeNull()
    expect(check({ qty: 0.5 })).toBeNull()
  })

  it('needs a day that is not in the future', () => {
    expect(check({ day: null })).toBe('Cần chọn ngày giao')
    expect(check({ day: '2026-12-06' })).toBe('Ngày giao không được sau hôm nay')
  })

  it('needs a quantity above zero and within what remains', () => {
    expect(check({ qty: null })).toBe('Số lượng phải lớn hơn 0')
    expect(check({ qty: 0 })).toBe('Số lượng phải lớn hơn 0')
    expect(check({ qty: 4.5 })).toBe('Số lượng vượt số còn lại (4)')
  })

  it('needs a whole number for CCDC/MMTB', () => {
    expect(check({ qty: 1.5 }, { integer: true })).toBe('Vật tư CCDC/MMTB phải nhận số nguyên')
  })

  it('needs a receiving warehouse unless the delivery is historical', () => {
    expect(check({ warehouseId: null })).toBe('Cần chọn kho nhận')
    expect(check({ warehouseId: null }, { historical: true })).toBeNull()
  })
})
