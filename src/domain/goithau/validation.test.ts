import { describe, expect, it } from 'vitest'
import { RP_STEPS } from './__fixtures__/dailyRp'
import { DEFAULT_STEPS } from './defaults'
import { GT_MSG } from './messages'
import { itemFormError, normalizeText, pctsError, stepsError, textLength, wasteDraftError } from './validation'
import type { GtStep, StepDraft } from './types'

const draft = (over: Partial<StepDraft> = {}): StepDraft => ({ id: null, name: 'A', weight: 1, color: '#000000', ...over })
const persisted: GtStep[] = RP_STEPS.filter((s) => s.itemId === 'it-struct')
const asDrafts = (steps: GtStep[]): StepDraft[] => steps.map((s) => ({ id: s.id, name: s.name, weight: s.weight, color: s.color }))

describe('normalizeText / textLength (btrim(normalize(x, NFC)) and length())', () => {
  it('trims and composes as the server stores a text', () => {
    expect(normalizeText('  Ke\u0301 ')).toBe('Ké')
    expect(normalizeText('   ')).toBe('')
  })

  it('counts code points of the trimmed NFC text', () => {
    expect(textLength('  ' + 'e\u0301'.repeat(1000) + '  ')).toBe(1000)
    expect(textLength('\u{1F600}x')).toBe(2)
    expect(textLength('  ')).toBe(0)
  })
})

describe('stepsError (§2.3 step 9, server order and text)', () => {
  it('accepts the default steps', () => {
    expect(stepsError(DEFAULT_STEPS)).toBeNull()
  })

  it('refuses no step and more than 20', () => {
    expect(stepsError([])).toBe('Hạng mục cần ít nhất một bước')
    const many = Array.from({ length: 21 }, (_, i) => draft({ name: `B${i}`, color: `#0000${String(i).padStart(2, '0')}`, weight: 0 }))
    expect(stepsError(many)).toBe('Tối đa 20 bước cho một hạng mục')
  })

  it('checks each step in display order: name, length, duplicate, colour, colour duplicate, weight', () => {
    expect(stepsError([draft({ name: '   ' })])).toBe('Nhập tên bước')
    expect(stepsError([draft({ name: 'x'.repeat(101) })])).toBe('Tên bước tối đa 100 ký tự')
    expect(stepsError([draft({ name: 'Lớp 1', weight: 0.5 }), draft({ name: ' lớp 1 ', color: '#111111', weight: 0.5 })]))
      .toBe('Tên bước «lớp 1» bị trùng')
    expect(stepsError([draft({ name: 'Lớp 1', color: 'red' })])).toBe('Màu của bước «Lớp 1» không hợp lệ')
    expect(stepsError([draft({ name: 'Lớp 1', weight: 0.5, color: '#ABCDEF' }), draft({ name: 'Lớp 2', weight: 0.5, color: '#abcdef' })]))
      .toBe('Màu của bước «Lớp 2» trùng với bước «Lớp 1»')
    expect(stepsError([draft({ name: 'Lớp 1', weight: 1.5 })])).toBe('Tỉ trọng bước «Lớp 1» không hợp lệ')
    expect(stepsError([draft({ name: 'Lớp 1', weight: -0.1 })])).toBe('Tỉ trọng bước «Lớp 1» không hợp lệ')
    expect(stepsError([draft({ name: 'Lớp 1', weight: Number.NaN })])).toBe('Tỉ trọng bước «Lớp 1» không hợp lệ')
    // The first bad step wins, whatever its kind.
    expect(stepsError([draft({ name: 'A', color: 'x' }), draft({ name: '' })])).toBe('Màu của bước «A» không hợp lệ')
  })

  it('needs the weights to sum to 100% within 0,000001, saying the sum with a comma', () => {
    expect(stepsError([draft({ name: 'A', weight: 0.5 }), draft({ name: 'B', weight: 0.4, color: '#111111' })]))
      .toBe('Tổng tỉ trọng các bước phải bằng 100% (đang là 90,00%)')
    expect(stepsError([draft({ name: 'A', weight: 0.333333 }), draft({ name: 'B', weight: 0.666667, color: '#111111' })])).toBeNull()
    expect(stepsError([draft({ name: 'A', weight: 0 }), draft({ name: 'B', weight: 1, color: '#111111' })])).toBeNull()
  })

  it('with the persisted steps: unknown id, a deleted step with progress, the order of an item with progress', () => {
    const ctx = { persisted, lockedStepIds: new Set<string>(), hasProgress: false }
    expect(stepsError(asDrafts(persisted), ctx)).toBeNull()
    expect(stepsError([...asDrafts(persisted).slice(0, 4), { ...asDrafts(persisted)[4], id: 'st-x' }], ctx)).toBe('Không tìm thấy bước')

    const leftOut = asDrafts(persisted).filter((s) => s.id !== 'st-s3' && s.id !== 'st-s2')
    leftOut[0] = { ...leftOut[0], weight: 0.75 }
    const locked = { ...ctx, lockedStepIds: new Set(['st-s3', 'st-s2']) }
    expect(stepsError(leftOut, locked)).toBe('Bước «Lớp 2» đã có tiến độ, không xoá được')
    expect(stepsError(leftOut, ctx)).toBeNull()

    const progress = { ...ctx, hasProgress: true }
    const swapped = asDrafts(persisted)
    ;[swapped[0], swapped[1]] = [swapped[1], swapped[0]]
    expect(stepsError(swapped, progress)).toBe('Hạng mục đã có tiến độ: không đổi thứ tự bước, chỉ thêm bước mới ở cuối')
    expect(stepsError(swapped, ctx)).toBeNull()

    const newFirst = [draft({ name: 'Mới', weight: 0, color: '#123456' }), ...asDrafts(persisted)]
    expect(stepsError(newFirst, progress)).toBe('Hạng mục đã có tiến độ: không đổi thứ tự bước, chỉ thêm bước mới ở cuối')
    const newLast = [...asDrafts(persisted), draft({ name: 'Mới', weight: 0, color: '#123456' })]
    expect(stepsError(newLast, progress)).toBeNull()
  })
})

describe('pctsError (GT-UPD-5, R-PCT)', () => {
  const steps = RP_STEPS.filter((s) => s.itemId === 'it-floor')
  const all = (values: (number | null)[]) => Object.fromEntries(steps.map((s, i) => [s.id, values[i]]))

  it('accepts a non-increasing set', () => {
    expect(pctsError(steps, all([80, 60, 40, 20, 0]))).toBeNull()
    expect(pctsError(steps, all([100, 100, 100, 100, 100]))).toBeNull()
  })

  it('names a missing step, then a value off 0..100 or with more than 2 decimals', () => {
    expect(pctsError(steps, all([80, null, 40, 20, 0]))).toBe('Thiếu % của bước «Lớp 2»')
    expect(pctsError(steps, { 'st-f1': 80 })).toBe('Thiếu % của bước «Lớp 2»')
    expect(pctsError(steps, all([101, 60, 40, 20, 0]))).toBe('% của bước «Lớp 1» phải từ 0 đến 100')
    expect(pctsError(steps, all([80, -1, 40, 20, 0]))).toBe('% của bước «Lớp 2» phải từ 0 đến 100')
    expect(pctsError(steps, all([80, 60.123, 40, 20, 0]))).toBe('% của bước «Lớp 2» phải từ 0 đến 100')
    expect(pctsError(steps, all([80, 60.12, 40, 20, 0]))).toBeNull()
  })

  it('names a missing step before any out-of-range value, as gt_set_item_pcts does', () => {
    expect(pctsError(steps, all([101, 60, null, 20, 0]))).toBe('Thiếu % của bước «Lớp 3»')
    expect(pctsError(steps, all([101, 60, 70, 20, 0]))).toBe('% của bước «Lớp 1» phải từ 0 đến 100')
  })

  it('refuses a step above the one before it', () => {
    expect(pctsError(steps, all([80, 60, 70, 20, 0]))).toBe('% Lớp 3 không được lớn hơn % Lớp 2')
    expect(pctsError([...steps].reverse(), all([0, 10, 0, 0, 0]))).toBe('% Lớp 2 không được lớn hơn % Lớp 1')
  })
})

describe('itemFormError', () => {
  it('needs a name (≤ 200) and a weight in (0, 100]', () => {
    expect(itemFormError({ name: ' ', weightPct: 50 })).toBe('Nhập tên hạng mục')
    expect(itemFormError({ name: 'x'.repeat(201), weightPct: 50 })).toBe('Tên hạng mục tối đa 200 ký tự')
    expect(itemFormError({ name: 'A', weightPct: null })).toBe('Tỉ trọng phải lớn hơn 0% và không quá 100%')
    expect(itemFormError({ name: 'A', weightPct: 0 })).toBe('Tỉ trọng phải lớn hơn 0% và không quá 100%')
    expect(itemFormError({ name: 'A', weightPct: 100.01 })).toBe('Tỉ trọng phải lớn hơn 0% và không quá 100%')
    expect(itemFormError({ name: 'A', weightPct: 100 })).toBeNull()
    expect(itemFormError({ name: 'A', weightPct: 0.01 })).toBeNull()
  })
})

describe('wasteDraftError (R8-WASTE-1, contract-rel5 §3.2)', () => {
  it('asks for the hours, 0 meaning none', () => {
    expect(GT_MSG.wasteHours).toBe('Nhập giờ hao phí (0 nếu không hao phí)')
    expect(wasteDraftError(null, '')).toBe(GT_MSG.wasteHours)
    expect(wasteDraftError(0, '')).toBeNull()
  })

  it('refuses hours out of 0..9999,99 or with more than two decimals, as the server does', () => {
    expect(GT_MSG.wasteHoursRange).toBe('Giờ hao phí phải từ 0 đến 9999,99')
    for (const h of [-0.5, 10000, 1.234, Number.NaN]) expect(wasteDraftError(h, 'Mưa')).toBe(GT_MSG.wasteHoursRange)
    expect(wasteDraftError(9999.99, 'Mưa')).toBeNull()
    expect(wasteDraftError(10000, '')).toBe(GT_MSG.wasteHoursRange)
  })

  it('needs a reason when the hours are above 0', () => {
    expect(GT_MSG.wasteReason).toBe('Chọn lý do hao phí')
    expect(wasteDraftError(1.5, '')).toBe(GT_MSG.wasteReason)
    expect(wasteDraftError(1.5, '   ')).toBe(GT_MSG.wasteReason)
    expect(wasteDraftError(1.5, 'Mưa')).toBeNull()
  })
})
