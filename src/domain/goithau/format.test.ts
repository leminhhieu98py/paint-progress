import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS } from './defaults'
import {
  ACTIVE_LABEL, COMMON_TARGET_LABEL, CONTRACTOR_STATUS_LABEL, FORECAST_BASIS_LABEL, ITEM_MODE_LABEL, MATERIAL_GROUP_LABEL,
  PACKAGE_STATUS_LABEL, PAINT_STATUS_LABEL, RECEIPT_STATUS_LABEL, ROLE_KIND_LABEL, SHIFT_LABEL, THINNER_STATUS_LABEL,
  formatPctValue, formatPoints, round2, round6,
} from './format'
import { GT_MSG } from './messages'

describe('round2 / round6', () => {
  it('round to 2 and 6 decimals as numeric(…, 2) and numeric(…, 6) keep them', () => {
    expect(round2(0.1 + 0.2)).toBe(0.3)
    expect(round2(12.346)).toBe(12.35)
    expect(round6(0.1 + 0.7)).toBe(0.8)
    expect(round6(1 / 3)).toBe(0.333333)
  })
})

describe('labels and formatPctValue', () => {
  it('names statuses and modes', () => {
    expect(PACKAGE_STATUS_LABEL).toEqual({ active: 'Đang thi công', done: 'Hoàn thành' })
    expect(ITEM_MODE_LABEL).toEqual({ zones: 'Theo zone', percent: 'Theo %' })
    expect(CONTRACTOR_STATUS_LABEL(true)).toBe('Đang hợp tác')
    expect(CONTRACTOR_STATUS_LABEL(false)).toBe('Ngưng hợp tác')
  })

  it('prints a 0..100 value with 2 decimals and a comma', () => {
    expect(formatPctValue(60)).toBe('60,00%')
    expect(formatPctValue(12.346)).toBe('12,35%')
    expect(formatPctValue(0)).toBe('0,00%')
  })
})

describe('DEFAULT_STEPS', () => {
  it('are the five coats with weights summing to 1', () => {
    expect(DEFAULT_STEPS.map((s) => [s.name, s.weight, s.color, s.id])).toEqual([
      ['Lớp 1', 0.25, '#fadb14', null], ['Lớp 2', 0.15, '#bfbfbf', null], ['Lớp 3', 0.35, '#52c41a', null],
      ['Lớp 4', 0.15, '#1677ff', null], ['Final', 0.1, '#722ed1', null],
    ])
  })
})

describe('GT_MSG (single source of the server texts)', () => {
  it('formats the messages that carry a value', () => {
    expect(GT_MSG.contractorDuplicate('TPP')).toBe('Nhà thầu «TPP» đã có')
    expect(GT_MSG.window(3)).toBe('Chỉ được nhập trong 3 ngày gần nhất')
    expect(GT_MSG.window(0)).toBe('Chỉ được nhập tiến độ ngày hôm nay')
    expect(GT_MSG.eventNotFound).toBe('Không tìm thấy lần cập nhật')
    expect(GT_MSG.workDateBeforeStart('2026-12-01')).toBe('Ngày thi công không được trước ngày bắt đầu gói (01/12/2026)')
    expect(GT_MSG.latest('Zone X1', '2026-12-13')).toBe('Zone X1 đã có cập nhật ngày 13/12/2026')
    expect(GT_MSG.stepsSum(0.9)).toBe('Tổng tỉ trọng các bước phải bằng 100% (đang là 90,00%)')
    expect(GT_MSG.stepsSum(1.234567)).toBe('Tổng tỉ trọng các bước phải bằng 100% (đang là 123,46%)')
    expect(GT_MSG.stepColorDuplicate('Lớp 2', 'Lớp 1')).toBe('Màu của bước «Lớp 2» trùng với bước «Lớp 1»')
    expect(GT_MSG.pctOrder('Lớp 3', 'Lớp 2')).toBe('% Lớp 3 không được lớn hơn % Lớp 2')
    expect(GT_MSG.packageStartAfterProgress('2026-12-09'))
      .toBe('Gói đã có tiến độ từ ngày 09/12/2026, ngày bắt đầu không được sau ngày đó')
  })

  it('lists zone codes as the server does: the first 20, then «…»', () => {
    const codes = Array.from({ length: 22 }, (_, i) => `Z${i + 1}`)
    expect(GT_MSG.zonesLocked(['Z1', 'Z2'])).toBe('Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: Z1, Z2')
    expect(GT_MSG.zonesLocked(codes)).toMatch(/: Z1, .*, Z20, …$/)
    expect(GT_MSG.drawingHasProgress(['A'])).toBe('Bản vẽ có zone đã có tiến độ, không xoá được: A')
    expect(GT_MSG.cellCodesUnusable(['C1', 'c1'])).toBe('Mã ô không dùng được làm mã zone: C1, c1')
  })

  it('carries the AM-10 additions', () => {
    expect(GT_MSG.parentNotFound).toBe('Không tìm thấy hạng mục cha')
    expect(GT_MSG.badLeaf).toBe('Dữ liệu không hợp lệ (leaf)')
    expect(GT_MSG.badSteps).toBe('Dữ liệu không hợp lệ (steps)')
    expect(GT_MSG.badZoneId('Z1')).toBe('Zone Z1: Dữ liệu không hợp lệ (id)')
    expect(GT_MSG.deckNoDrawing).toBe('Sàn chưa có bản vẽ')
  })

  it('carries the 0056 texts', () => {
    expect(GT_MSG.badPcts).toBe('Dữ liệu không hợp lệ (pcts)')
    expect(GT_MSG.badStepId).toBe('Dữ liệu không hợp lệ (step_id)')
    expect(GT_MSG.stepNotFound).toBe('Không tìm thấy bước')
    expect(GT_MSG.zoneChanged).toBe('Zone đã thay đổi, tải lại rồi thử lại')
    expect(GT_MSG.itemChanged).toBe('Hạng mục đã thay đổi, tải lại rồi thử lại')
    expect(GT_MSG.progressCaller).toBe('Bạn không có quyền cập nhật tiến độ gói thầu này')
    expect(GT_MSG.packageDone).toBe('Gói đã hoàn thành, chỉ admin được cập nhật tiến độ')
    expect(GT_MSG.zoneUnassigned('Z1')).toBe('Zone Z1 chưa gán hạng mục')
    expect(GT_MSG.itemIsPercent('Floor CD')).toBe('Hạng mục «Floor CD» cập nhật theo %, không cập nhật theo zone')
    expect(GT_MSG.itemIsZones('Structure')).toBe('Hạng mục «Structure» cập nhật theo zone, không nhập % được')
    expect(GT_MSG.undoWindow(3)).toBe('Chỉ hoàn tác được cập nhật trong 3 ngày gần nhất')
    expect(GT_MSG.undoWindow(0)).toBe('Chỉ hoàn tác được cập nhật ngày hôm nay')
  })
})

describe('4.1.0 labels and formatPoints', () => {
  it('labels shifts, roles, materials, statuses and forecast bases', () => {
    expect(SHIFT_LABEL).toEqual({ day: 'Ca ngày', night: 'Ca đêm' })
    expect(ROLE_KIND_LABEL).toEqual({ direct: 'Trực tiếp', indirect: 'Gián tiếp' })
    expect([ACTIVE_LABEL(true), ACTIVE_LABEL(false)]).toEqual(['Đang dùng', 'Ngưng dùng'])
    expect(MATERIAL_GROUP_LABEL).toEqual({ paint: 'Sơn', thinner: 'Thinner', solvent: 'Dung môi', other: 'Khác' })
    expect(PAINT_STATUS_LABEL.beforeWork).toBe('Xuất trước khi có KL')
    expect(THINNER_STATUS_LABEL.over).toBe('Vượt định mức thinner')
    expect(RECEIPT_STATUS_LABEL).toEqual({ none: 'Chưa nhận', partial: 'Đang nhận', full: 'Đã nhận đủ', over: 'Nhận vượt dự kiến' })
    expect(FORECAST_BASIS_LABEL.none).toBe('Chưa đủ dữ liệu')
    expect(COMMON_TARGET_LABEL).toBe('Chung cả gói')
  })

  it('prints points with a sign and 2 decimals', () => {
    expect(formatPoints(26.9625)).toBe('+26,96 điểm')
    expect(formatPoints(-3)).toBe('−3,00 điểm')
    expect(formatPoints(0)).toBe('0,00 điểm')
    expect(formatPoints(-0.001)).toBe('0,00 điểm')
    expect(formatPoints(1234.5)).toBe('+1.234,50 điểm')
  })
})
