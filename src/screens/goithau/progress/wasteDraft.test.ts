import { describe, expect, it } from 'vitest'
import { EMPTY_WASTE, wasteError, wastePayload } from './wasteDraft'

describe('wasteDraft (R8-WASTE-1)', () => {
  it('refuses the empty draft and takes 0 with no reason', () => {
    expect(wasteError(EMPTY_WASTE)).toBe('Nhập giờ hao phí (0 nếu không hao phí)')
    expect(wasteError({ hours: 0, reason: '' })).toBeNull()
    expect(wastePayload({ hours: 0, reason: '' })).toEqual({ wasteHours: 0, wasteReason: null })
  })

  it('needs a reason above 0 and sends it', () => {
    expect(wasteError({ hours: 1.5, reason: '' })).toBe('Chọn lý do hao phí')
    expect(wasteError({ hours: 1.5, reason: '8.1 Thời tiết' })).toBeNull()
    expect(wastePayload({ hours: 1.5, reason: '8.1 Thời tiết' })).toEqual({ wasteHours: 1.5, wasteReason: '8.1 Thời tiết' })
  })

  it('drops a reason left from hours set back to 0', () => {
    expect(wasteError({ hours: 0, reason: '8.1 Thời tiết' })).toBeNull()
    expect(wastePayload({ hours: 0, reason: '8.1 Thời tiết' })).toEqual({ wasteHours: 0, wasteReason: null })
  })

  it('refuses hours outside 0..9999,99', () => {
    expect(wasteError({ hours: 10000, reason: 'x' })).toBe('Giờ hao phí phải từ 0 đến 9999,99')
  })
})
