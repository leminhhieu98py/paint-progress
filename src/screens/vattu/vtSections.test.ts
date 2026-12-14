import { describe, expect, it } from 'vitest'
import { APP_BASE_PATH } from '../../config'
import { VT_SECTIONS, vtPhoneTabs, vtSectionOf, vtSectionsFor } from './vtSections'

const labels = (sections: ReadonlyArray<{ label: string }>) => sections.map((s) => s.label)
const tabLabels = (tabs: ReturnType<typeof vtPhoneTabs>) => tabs.map((t) => (t === 'more' ? 'Thêm' : t.label))

describe('VT_SECTIONS (VT-NAV-2)', () => {
  it('lists the twelve sections in the spec order with their route suffixes', () => {
    expect(VT_SECTIONS.map((s) => [s.path, s.label])).toEqual([
      ['', 'Tổng quan'],
      ['truy-xuat', 'Truy xuất'],
      ['ton-kho', 'Tồn kho'],
      ['cap-phat', 'Cấp phát'],
      ['hoan-tra', 'Tài sản & Hoàn trả'],
      ['nhap-kho', 'Nhận hàng & Nhập kho'],
      ['de-xuat', 'Đề xuất mua'],
      ['budget', 'Budget'],
      ['du-an', 'Dự án'],
      ['danh-muc', 'Danh mục'],
      ['phan-tich', 'Phân tích'],
      ['cau-hinh', 'Cấu hình'],
    ])
  })

  it('has one key and one icon per section', () => {
    expect(new Set(VT_SECTIONS.map((s) => s.key)).size).toBe(VT_SECTIONS.length)
    for (const s of VT_SECTIONS) expect(s.icon).toBeTruthy()
  })
})

describe('vtSectionsFor', () => {
  it('gives the admin every section, Cấu hình last', () => {
    expect(labels(vtSectionsFor('admin'))).toEqual(labels(VT_SECTIONS))
  })

  it.each(['storekeeper', 'gs', 'viewer', 'contractor'] as const)('gives a %s every section but Cấu hình', (role) => {
    const shown = labels(vtSectionsFor(role))
    expect(shown).not.toContain('Cấu hình')
    expect(shown).toEqual(labels(VT_SECTIONS).filter((l) => l !== 'Cấu hình'))
  })
})

describe('vtPhoneTabs (VT-NAV-3)', () => {
  it.each(['admin', 'storekeeper'] as const)('gives a writer (%s) Cấp phát, Nhập kho, Tồn kho, Truy xuất, Thêm', (role) => {
    const tabs = vtPhoneTabs(role)
    expect(tabLabels(tabs)).toEqual(['Cấp phát', 'Nhập kho', 'Tồn kho', 'Truy xuất', 'Thêm'])
    // "Nhập kho" is the short label of the Nhận hàng & Nhập kho section, same route.
    expect(tabs[1]).toMatchObject({ path: 'nhap-kho' })
  })

  it.each(['gs', 'viewer', 'contractor'] as const)('gives a reader (%s) Tổng quan, Tồn kho, Truy xuất, Thêm', (role) => {
    expect(tabLabels(vtPhoneTabs(role))).toEqual(['Tổng quan', 'Tồn kho', 'Truy xuất', 'Thêm'])
  })
})

describe('vtSectionOf', () => {
  it.each([
    [`${APP_BASE_PATH}/vat-tu`, 'Tổng quan'],
    [`${APP_BASE_PATH}/vat-tu/`, 'Tổng quan'],
    [`${APP_BASE_PATH}/vat-tu/ton-kho`, 'Tồn kho'],
    [`${APP_BASE_PATH}/vat-tu/ton-kho/chuyen`, 'Tồn kho'],
    [`${APP_BASE_PATH}/vat-tu/cap-phat/abc/sua`, 'Cấp phát'],
    [`${APP_BASE_PATH}/vat-tu/nhap-kho/nhan-hang`, 'Nhận hàng & Nhập kho'],
    [`${APP_BASE_PATH}/vat-tu/cau-hinh`, 'Cấu hình'],
  ])('reads %s as %s', (path, label) => {
    expect(vtSectionOf(path)?.label).toBe(label)
  })

  it.each([
    `${APP_BASE_PATH}/vat-tu/khong-co`,
    `${APP_BASE_PATH}/admin/ton-kho`,
    `${APP_BASE_PATH}/vat-tu-cu`,
  ])('reads %s as no section', (path) => {
    expect(vtSectionOf(path)).toBeUndefined()
  })
})
