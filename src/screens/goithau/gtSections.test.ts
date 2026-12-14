import { describe, expect, it } from 'vitest'
import { APP_BASE_PATH } from '../../config'
import {
  GT_HREF, GT_SECTIONS, GT_TABS, gtBackLink, gtDefaultTab, gtPackageIdOf, gtPhoneTabs, gtSectionOf, gtSectionsFor, gtSinglePackage,
  gtTabOf,
} from './gtSections'

const GT = `${APP_BASE_PATH}/goi-thau`

describe('GT_HREF', () => {
  it('is the address of the Gói thầu shell', () => {
    expect(GT_HREF).toBe(GT)
  })
})

describe('gtSectionsFor (GT-NAV-2)', () => {
  it('gives the admin Gói thầu and Nhà thầu, in that order', () => {
    expect(gtSectionsFor('admin').map((s) => s.label)).toEqual(['Gói thầu', 'Nhà thầu'])
    expect(GT_SECTIONS.map((s) => s.path)).toEqual(['', 'nha-thau'])
  })

  it.each(['viewer', 'storekeeper', 'gs', 'contractor'] as const)('gives a %s the package list only', (role) => {
    expect(gtSectionsFor(role).map((s) => s.key)).toEqual(['packages'])
  })
})

describe('the package tabs (GT-NAV-2, GT-NAV-4)', () => {
  it('are Tổng quan · Tiến độ · Lịch sử · Cấu hình, each its own path', () => {
    expect(GT_TABS.map((t) => [t.label, t.path])).toEqual([
      ['Tổng quan', 'tong-quan'], ['Tiến độ', 'tien-do'], ['Lịch sử', 'lich-su'], ['Cấu hình', 'cau-hinh'],
    ])
  })

  it('opens Tiến độ for a contractor and Tổng quan for everyone else', () => {
    expect(gtDefaultTab('contractor')).toBe('tien-do')
    for (const role of ['admin', 'viewer', 'storekeeper', 'gs'] as const) expect(gtDefaultTab(role)).toBe('tong-quan')
  })

  it('puts four tabs in the phone bar without Thêm, and the first four and Thêm past four', () => {
    expect(gtPhoneTabs(GT_TABS)).toEqual([...GT_TABS])
    const five = [...GT_TABS, { ...GT_TABS[0], key: 'extra', path: 'them', label: 'Thêm mục' }]
    expect(gtPhoneTabs(five)).toEqual([...GT_TABS, 'more'])
  })
})

describe('reading the address', () => {
  it.each([
    [GT, 'packages'],
    [`${GT}/`, 'packages'],
    [`${GT}/nha-thau`, 'contractors'],
    [`${GT}/3f1c/tien-do`, 'packages'],
    [`${GT}/3f1c/cau-hinh/ban-ve/d1`, 'packages'],
  ])('puts %s in the %s section', (path, key) => {
    expect(gtSectionOf(path)?.key).toBe(key)
  })

  it('knows no section off the shell', () => {
    expect(gtSectionOf(`${APP_BASE_PATH}/vat-tu`)).toBeUndefined()
    expect(gtSectionOf(`${APP_BASE_PATH}/goi-thauX`)).toBeUndefined()
  })

  it.each([
    [`${GT}/p1/tong-quan`, 'overview'],
    [`${GT}/p1/tien-do`, 'progress'],
    [`${GT}/p1/lich-su/`, 'history'],
    [`${GT}/p1/cau-hinh`, 'config'],
    [`${GT}/p1/cau-hinh/ban-ve/d1`, 'config'],
  ])('reads the tab of %s as %s', (path, key) => {
    expect(gtTabOf(path)?.key).toBe(key)
  })

  it.each([GT, `${GT}/p1`, `${GT}/p1/khac`, `${GT}/nha-thau`, `${GT}/nha-thau/tien-do`])('reads no tab on %s', (path) => {
    expect(gtTabOf(path)).toBeUndefined()
  })

  it('reads the package of a package page, and none on the list or Nhà thầu', () => {
    expect(gtPackageIdOf(`${GT}/p1`)).toBe('p1')
    expect(gtPackageIdOf(`${GT}/p1/tien-do`)).toBe('p1')
    expect(gtPackageIdOf(GT)).toBeUndefined()
    expect(gtPackageIdOf(`${GT}/`)).toBeUndefined()
    expect(gtPackageIdOf(`${GT}/nha-thau`)).toBeUndefined()
  })
})

describe('gtBackLink (R-NAV)', () => {
  it('leads the admin to Quản trị', () => {
    expect(gtBackLink('admin')).toEqual({ label: 'Quản trị', to: `${APP_BASE_PATH}/admin/projects` })
  })

  it('leads a GS and a viewer to Dự án, their field home', () => {
    expect(gtBackLink('gs')).toEqual({ label: 'Dự án', to: APP_BASE_PATH || '/' })
    expect(gtBackLink('viewer')).toEqual({ label: 'Dự án', to: `${APP_BASE_PATH}/gs` })
  })

  it('leads the Thủ kho to Vật tư', () => {
    expect(gtBackLink('storekeeper')).toEqual({ label: 'Vật tư', to: `${APP_BASE_PATH}/vat-tu` })
  })

  it('gives a contractor none: Gói thầu is home', () => {
    expect(gtBackLink('contractor')).toBeNull()
  })
})

describe('gtSinglePackage (GT-NAV-3)', () => {
  it('is a contractor with one package, or whose count is not known yet', () => {
    expect(gtSinglePackage('contractor', 1)).toBe(true)
    expect(gtSinglePackage('contractor', null)).toBe(true)
    expect(gtSinglePackage('contractor', 2)).toBe(false)
    expect(gtSinglePackage('contractor', 0)).toBe(false)
  })

  it('is never anyone else', () => {
    for (const role of ['admin', 'viewer', 'storekeeper', 'gs'] as const) expect(gtSinglePackage(role, 1)).toBe(false)
  })
})
