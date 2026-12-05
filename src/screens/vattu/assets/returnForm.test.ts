import { describe, expect, it } from 'vitest'
import { issued } from './assetFixtures'
import {
  EMPTY_RETURN, commonHolder, commonProject, repairFileError, repairFileExt, returnError, returnInput, type ReturnDraft,
} from './returnForm'

const TODAY = '2026-12-05'
const READY: ReturnDraft = {
  ...EMPTY_RETURN,
  day: TODAY,
  condition: 'good',
  place: { warehouseId: 'w:Kho A', locationId: null },
}

describe('returnError (RET-1)', () => {
  it('needs assets, a day up to today, a condition and, unless Thanh lý, a warehouse', () => {
    expect(returnError(READY, { today: TODAY, count: 0 })).toBe('Cần chọn tài sản')
    expect(returnError({ ...READY, day: null }, { today: TODAY, count: 1 })).toBe('Cần chọn ngày trả')
    expect(returnError({ ...READY, day: '2026-12-06' }, { today: TODAY, count: 1 })).toBe('Ngày trả không được sau hôm nay')
    expect(returnError({ ...READY, condition: null }, { today: TODAY, count: 1 })).toBe('Cần chọn tình trạng')
    expect(returnError({ ...READY, place: { warehouseId: null, locationId: null } }, { today: TODAY, count: 1 })).toBe('Cần chọn kho nhận')
    expect(returnError({ ...READY, condition: 'disposed', place: { warehouseId: null, locationId: null } }, { today: TODAY, count: 1 })).toBeNull()
    expect(returnError(READY, { today: TODAY, count: 2 })).toBeNull()
  })

  it('needs a damage note and a repair slip number for Hư hỏng', () => {
    const damaged = { ...READY, condition: 'damaged' as const }
    const message = 'Hư hỏng: cần ghi chú hư hỏng và số phiếu sửa chữa'
    expect(returnError({ ...damaged, damageNote: 'Gãy', repairSlipNo: ' ' }, { today: TODAY, count: 1 })).toBe(message)
    expect(returnError({ ...damaged, damageNote: '', repairSlipNo: 'SC-1' }, { today: TODAY, count: 1 })).toBe(message)
    expect(returnError({ ...damaged, damageNote: 'Gãy', repairSlipNo: 'SC-1' }, { today: TODAY, count: 1 })).toBeNull()
  })
})

describe('the repair file', () => {
  it('takes a PDF or an image up to 10 MB', () => {
    expect(repairFileError({ type: 'application/pdf', size: 10 * 1024 * 1024 })).toBeNull()
    expect(repairFileError({ type: 'image/webp', size: 1 })).toBeNull()
    expect(repairFileError({ type: 'application/msword', size: 1 })).toBe('File phải là PDF hoặc ảnh JPG, PNG, WEBP')
    expect(repairFileError({ type: 'image/png', size: 10 * 1024 * 1024 + 1 })).toBe('File vượt quá 10 MB')
  })

  it('is stored under the extension of its type', () => {
    expect(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].map(repairFileExt)).toEqual(['pdf', 'jpg', 'png', 'webp'])
  })
})

describe('returnInput', () => {
  it('sends trimmed texts, the place only when it is not Thanh lý, and null for each asset’s own project', () => {
    const d: ReturnDraft = {
      ...READY,
      condition: 'damaged',
      damageNote: ' Gãy chổi than ',
      repairSlipNo: ' SC-9 ',
      returner: { employeeId: 'e:An', profileId: null, name: 'An' },
      place: { warehouseId: 'w:Kho A', locationId: 'l:Kệ 1' },
    }
    expect(returnInput(d, ['a1', 'a2'])).toEqual({
      assetIds: ['a1', 'a2'], returnedOn: TODAY, projectId: null, returner: d.returner, receiver: null, condition: 'damaged',
      warehouseId: 'w:Kho A', locationId: 'l:Kệ 1', damageNote: 'Gãy chổi than', repairSlipNo: 'SC-9',
    })
    expect(returnInput({ ...d, condition: 'disposed', projectId: 'p:LDV' }, ['a1'])).toMatchObject({
      projectId: 'p:LDV', warehouseId: null, locationId: null, damageNote: null, repairSlipNo: null,
    })
  })
})

describe('defaults from the picked assets', () => {
  it('takes the holder and the project they share, none when they differ', () => {
    const a = issued('A', 'An', 'p:LDV')
    const b = issued('B', 'An', 'p:LDV')
    const c = issued('C', 'Bình', 'p:BB1')
    expect(commonHolder([a, b])).toEqual(a.holder)
    expect(commonProject([a, b])).toBe('p:LDV')
    expect(commonHolder([a, c])).toBeNull()
    expect(commonProject([a, c])).toBeNull()
    expect(commonHolder([])).toBeNull()
  })
})
