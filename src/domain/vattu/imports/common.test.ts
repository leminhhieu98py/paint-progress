import { describe, expect, it } from 'vitest'
import { person } from '../__fixtures__/context'
import { findHeader, matchEmployeeCode, matchPerson, parseGroup, parseVtQty, parseYesNo, type VtColumn } from './common'

const COLUMNS: Record<string, VtColumn> = {
  code: { label: 'Mã VTTB', aliases: ['Mã vật tư', 'Mã'], required: true },
  name: { label: 'Tên TTTB', aliases: ['Tên VTTB'], required: true },
  note: { label: 'Ghi chú', aliases: [] },
}

describe('findHeader', () => {
  it('finds the header under a title, gives its 1-based row and -1 for an absent optional column', () => {
    const found = findHeader([{ name: 'S', rows: [['Danh mục'], [], ['Mã vật tư', 'Tên VTTB']] }], COLUMNS)
    expect(found).toEqual({ sheet: expect.anything(), headerRow: 3, index: { code: 0, name: 1, note: -1 } })
  })

  it('reads the preferred sheet first, then the others in order', () => {
    const a = { name: 'DIM_MMTB', rows: [['Mã VTTB', 'Tên TTTB']] }
    const b = { name: 'DIM_Vattu', rows: [['Tên TTTB', 'Mã VTTB']] }
    const found = findHeader([a, b], COLUMNS, 'DIM_Vattu')
    expect('sheet' in found && found.sheet.name).toBe('DIM_Vattu')
    const other = findHeader([a, b], COLUMNS)
    expect('sheet' in other && other.sheet.name).toBe('DIM_MMTB')
  })

  it('prefers a column headed by the label over one headed by an alias', () => {
    const found = findHeader([{ name: 'S', rows: [['Mã', 'Tên TTTB', 'Mã VTTB']] }], COLUMNS)
    expect('index' in found && found.index.code).toBe(2)
  })

  it('names the required labels when no row has them', () => {
    expect(findHeader([{ name: 'S', rows: [['Mã VTTB']] }], COLUMNS))
      .toEqual({ error: { row: null, message: 'Không tìm thấy dòng tiêu đề có các cột: Mã VTTB, Tên TTTB' } })
    expect(findHeader([], COLUMNS)).toEqual({ error: { row: null, message: 'File không có sheet nào' } })
  })
})

describe('parseVtQty', () => {
  it('reads "1,540" and "10.500" as thousands (PDX-2)', () => {
    expect(parseVtQty('1,540')).toEqual({ value: 1540, rounded: false })
    expect(parseVtQty('10,500')).toEqual({ value: 10500, rounded: false })
    expect(parseVtQty('10.500')).toEqual({ value: 10500, rounded: false })
    expect(parseVtQty('1,234,567')).toEqual({ value: 1234567, rounded: false })
  })

  it('needs a non-zero lead group and one separator for thousands: "0,500" and "0.500" are a half', () => {
    expect(parseVtQty('0,500')).toEqual({ value: 0.5, rounded: false })
    expect(parseVtQty('0.500')).toEqual({ value: 0.5, rounded: false })
    expect(parseVtQty('1.234,500')).toEqual({ value: 1234.5, rounded: false })
    expect(parseVtQty('1,234.5')).toEqual({ value: 1234.5, rounded: false })
  })

  it('reads anything else as parseNumberCell does, rounded to 2 decimals', () => {
    expect(parseVtQty('1,5')).toEqual({ value: 1.5, rounded: false })
    expect(parseVtQty(41.25333333333333)).toEqual({ value: 41.25, rounded: true })
    expect(parseVtQty(25)).toEqual({ value: 25, rounded: false })
    expect(parseVtQty(-0.001)).toEqual({ value: 0, rounded: true })
    expect(parseVtQty(null)).toBeNull()
    expect(parseVtQty('  ')).toBeNull()
    expect(parseVtQty('5 kg')).toEqual({ error: 'Không phải số: "5 kg"' })
  })
})

describe('parseGroup', () => {
  it('reads every spelling of Linh\'s sheet and the enum', () => {
    expect(['VTTH', 'CCDC', 'MMTB', 'BHLĐ', 'BHLD', 'VTTH Sơn', 'Hạt mài', 'vtth_son', 'HAT_MAI'].map(parseGroup))
      .toEqual(['VTTH', 'CCDC', 'MMTB', 'BHLD', 'BHLD', 'VTTH_SON', 'HAT_MAI', 'VTTH_SON', 'HAT_MAI'])
    // Decomposed Vietnamese, as Excel sometimes stores it.
    expect(parseGroup('Hạt mài'.normalize('NFD'))).toBe('HAT_MAI')
    expect(parseGroup('Sơn')).toBeNull()
    expect(parseGroup(null)).toBeNull()
  })
})

describe('parseYesNo', () => {
  it('reads Có/Không, Yes/No, x and booleans; blank and other text are null', () => {
    expect(['Có', 'có', 'Yes', 'x', 'X', true].map(parseYesNo)).toEqual([true, true, true, true, true, true])
    expect(['Không', 'khong', 'No', false].map(parseYesNo)).toEqual([false, false, false, false])
    expect([null, '', 'Maybe'].map(parseYesNo)).toEqual([null, null, null])
  })
})

describe('matchPerson', () => {
  const people = [
    person('employee', 'MC004541 - Phạm Ngọc Trường'),
    person('employee', 'Trần Thanh Sơn'),
    person('account', 'Nguyễn Nhật Tân'),
    person('account', 'Trần Thanh Sơn'),
  ]

  it('matches an employee by name, by the part after " - ", and both ways round', () => {
    expect(matchPerson('trần thanh sơn ', people)?.id).toBe('e:Trần Thanh Sơn')
    expect(matchPerson('Phạm Ngọc Trường', people)?.id).toBe('e:MC004541 - Phạm Ngọc Trường')
    expect(matchPerson('MC000001 - Trần Thanh Sơn', people)?.id).toBe('e:Trần Thanh Sơn')
  })

  it('falls back to an account, then to nobody', () => {
    expect(matchPerson('Nguyễn Nhật Tân', people)?.id).toBe('a:Nguyễn Nhật Tân')
    expect(matchPerson('Phạm Văn Phi', people)).toBeNull()
  })

  it('finds an employee by its "Mã nhân viên" prefix', () => {
    expect(matchEmployeeCode('mc004541', people)?.id).toBe('e:MC004541 - Phạm Ngọc Trường')
    expect(matchEmployeeCode('MC000267', people)).toBeNull()
  })
})
