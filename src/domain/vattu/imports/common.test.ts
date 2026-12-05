import { describe, expect, it } from 'vitest'
import { person } from '../__fixtures__/context'
import {
  findEmployeeCode, findHeader, findPerson, groupIssues, matchEmployeeCode, matchPerson, parseGroup, parseVtQty, parseYesNo, refuseFuture,
  type ImportIssue, type VtColumn,
} from './common'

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

describe('findPerson (R-PERSONCODE)', () => {
  it('does not take an employee kept under a different "<code> - " for a name that carries a code', () => {
    const people = [person('employee', 'MC111 - Phạm Ngọc Trường')]
    expect(findPerson('MC222 - Phạm Ngọc Trường', people)).toBeNull()
    expect(findPerson('Phạm Ngọc Trường', people, 'MC222')).toBeNull()
    expect(findPerson('MC111 - Phạm Ngọc Trường', people)).toEqual({ person: people[0] })
    expect(findPerson('Phạm Ngọc Trường', people, 'mc111')).toEqual({ person: people[0] })
    expect(findPerson('Phạm Ngọc Trường', people)).toEqual({ person: people[0] })
  })

  it('still takes an employee kept without a code for a name that carries one', () => {
    const people = [person('employee', 'Phạm Ngọc Trường')]
    expect(findPerson('MC222 - Phạm Ngọc Trường', people)).toEqual({ person: people[0] })
    expect(findPerson('Phạm Ngọc Trường', people, 'MC222')).toEqual({ person: people[0] })
  })

  it('reports a name that matches more than one person, unless exactly one matches in full', () => {
    const two = [person('employee', 'MC1 - Trần Văn A'), person('employee', 'MC2 - Trần Văn A')]
    expect(findPerson('Trần Văn A', two)).toEqual({ ambiguous: true })
    const exact = [person('employee', 'Trần Văn A'), person('employee', 'MC2 - Trần Văn A')]
    expect(findPerson('trần văn a', exact)).toEqual({ person: exact[0] })
    const twins = [person('employee', 'Trần Văn A'), { ...person('employee', 'Trần Văn A'), id: 'e:2' }]
    expect(findPerson('Trần Văn A', twins)).toEqual({ ambiguous: true })
  })

  it('looks at accounts only when no employee matches', () => {
    const people = [person('account', 'Lê B'), { ...person('account', 'Lê B'), id: 'a:2' }, person('employee', 'Lê B')]
    expect(findPerson('Lê B', people)).toEqual({ person: people[2] })
    expect(findPerson('Lê B', people.slice(0, 2))).toEqual({ ambiguous: true })
  })

  it('decides employee or account by the name first, then drops another code: no fallback to the account', () => {
    const people = [person('employee', 'MC1 - Nguyễn A'), person('account', 'Nguyễn A')]
    expect(findPerson('MC2 - Nguyễn A', people)).toBeNull()
    expect(findPerson('Nguyễn A', people, 'MC2')).toBeNull()
    expect(findPerson('Nguyễn A', [people[1]], 'MC2')).toEqual({ person: people[1] })
  })
})

describe('findEmployeeCode', () => {
  it('reports a "Mã nhân viên" that more than one employee carries', () => {
    const people = [person('employee', 'MC1 - A'), person('employee', 'mc1 - B'), person('employee', 'MC2 - C')]
    expect(findEmployeeCode('MC1', people)).toEqual({ ambiguous: true })
    expect(findEmployeeCode('MC2', people)).toEqual({ person: people[2] })
    expect(findEmployeeCode('MC3', people)).toBeNull()
  })

  it('with no name, takes the employee whose whole name is the code', () => {
    const people = [person('employee', 'MC7'), person('employee', 'MC8 - D')]
    expect(findEmployeeCode('mc7', people, null)).toEqual({ person: people[0] })
    expect(findEmployeeCode('MC7', people, 'Tên')).toBeNull()
  })
})

describe('refuseFuture', () => {
  it('refuses a day after today with the server\'s words, and lets today and blanks through', () => {
    const errors: ImportIssue[] = []
    expect(refuseFuture('2026-12-06', 'Ngày nhận', '2026-12-05', 4, errors)).toBe(false)
    expect(refuseFuture('2026-12-05', 'Ngày nhận', '2026-12-05', 5, errors)).toBe(true)
    expect(refuseFuture(null, 'Ngày nhận', '2026-12-05', 6, errors)).toBe(true)
    expect(errors).toEqual([{ row: 4, message: 'Ngày nhận: Không nhập được ngày trong tương lai (06/12/2026)' }])
  })
})

describe('groupIssues', () => {
  it('folds one message over consecutive rows into a range, rows printed plain', () => {
    const issues: ImportIssue[] = [326, 327, 328, 1374].map((row) => ({ row, message: 'Đơn giá âm, bỏ qua' }))
    expect(groupIssues(issues)).toEqual(['Dòng 326–328, 1374: Đơn giá âm, bỏ qua'])
  })

  it('keeps messages in the order they first appear and file-level issues as they are', () => {
    const issues: ImportIssue[] = [
      { row: 9, message: 'Mã A chưa có trong danh mục' },
      { row: null, message: '93 dòng làm tròn 2 chữ số' },
      { row: 8, message: 'đơn vị Cái khác danh mục (Viên)' },
      { row: 7, message: 'Mã A chưa có trong danh mục' },
      { row: 9, message: 'Mã A chưa có trong danh mục' },
    ]
    expect(groupIssues(issues)).toEqual([
      'Dòng 7, 9: Mã A chưa có trong danh mục',
      '93 dòng làm tròn 2 chữ số',
      'Dòng 8: đơn vị Cái khác danh mục (Viên)',
    ])
  })

  it('keeps a message raised with and without a row apart, and says a repeated file-level issue once', () => {
    const issues: ImportIssue[] = [
      { row: null, message: 'Thiếu cột Đơn giá' },
      { row: 4, message: 'Thiếu cột Đơn giá' },
      { row: null, message: 'Thiếu cột Đơn giá' },
    ]
    expect(groupIssues(issues)).toEqual(['Thiếu cột Đơn giá', 'Dòng 4: Thiếu cột Đơn giá'])
  })

  it('returns nothing for no issues', () => {
    expect(groupIssues([])).toEqual([])
  })
})
