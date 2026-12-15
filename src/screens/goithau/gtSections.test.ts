import { describe, expect, it } from 'vitest'
import { APP_BASE_PATH } from '../../config'
import {
  GT_HREF, GT_PHONE_KEYS, GT_SECTIONS, GT_TABS, gtBackLink, gtDefaultTab, gtMoreTabs, gtPackageIdOf, gtPhoneTabs, gtSectionOf,
  gtSectionsFor, gtSinglePackage, gtTabOf, type GtTab,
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

describe('the package tabs (GT-NAV-2, GT-NAV-4, GT-NAV-5)', () => {
  it('are the nine tabs of 4.1.0 in order, each its own path', () => {
    expect(GT_TABS.map((t) => [t.key, t.label, t.path])).toEqual([
      ['overview', 'Tổng quan', 'tong-quan'],
      ['progress', 'Tiến độ', 'tien-do'],
      ['plan', 'Kế hoạch', 'ke-hoach'],
      ['kpi', 'KPI', 'kpi'],
      ['manpower', 'Nhân lực', 'nhan-luc'],
      ['productivity', 'Năng suất', 'nang-suat'],
      ['stock', 'Vật tư', 'vat-tu'],
      ['history', 'Lịch sử', 'lich-su'],
      ['config', 'Cấu hình', 'cau-hinh'],
    ])
  })

  it('opens Tiến độ for a contractor and Tổng quan for everyone else', () => {
    expect(gtDefaultTab('contractor')).toBe('tien-do')
    for (const role of ['admin', 'viewer', 'storekeeper', 'gs'] as const) expect(gtDefaultTab(role)).toBe('tong-quan')
  })
})

describe('the phone bar (GT-NAV-5, R3-PHONE)', () => {
  const keys = (tabs: Array<GtTab | 'more'>) => tabs.map((t) => (t === 'more' ? 'more' : t.key))

  it('names four tabs for the contractor and four for everyone else', () => {
    expect(GT_PHONE_KEYS).toEqual({
      contractor: ['progress', 'manpower', 'stock', 'overview'],
      other: ['overview', 'progress', 'kpi', 'stock'],
    })
  })

  it('gives a contractor Tiến độ, Nhân lực, Vật tư, Tổng quan and Thêm', () => {
    expect(keys(gtPhoneTabs('contractor'))).toEqual(['progress', 'manpower', 'stock', 'overview', 'more'])
  })

  it.each(['admin', 'gs', 'viewer', 'storekeeper'] as const)('gives a %s Tổng quan, Tiến độ, KPI, Vật tư and Thêm', (role) => {
    expect(keys(gtPhoneTabs(role))).toEqual(['overview', 'progress', 'kpi', 'stock', 'more'])
  })

  it('puts the other five tabs behind Thêm, in tab order', () => {
    expect(gtMoreTabs('contractor').map((t) => t.key)).toEqual(['plan', 'kpi', 'productivity', 'history', 'config'])
    for (const role of ['admin', 'gs', 'viewer', 'storekeeper'] as const) {
      expect(gtMoreTabs(role).map((t) => t.key)).toEqual(['plan', 'manpower', 'productivity', 'history', 'config'])
    }
  })

  it('hands out the GT_TABS entries themselves', () => {
    const bar = gtPhoneTabs('admin').filter((t): t is GtTab => t !== 'more')
    for (const t of [...bar, ...gtMoreTabs('admin')]) expect(GT_TABS).toContain(t)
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
    [`${GT}/p1/ke-hoach`, 'plan'],
    [`${GT}/p1/kpi`, 'kpi'],
    [`${GT}/p1/nhan-luc`, 'manpower'],
    [`${GT}/p1/nang-suat`, 'productivity'],
    [`${GT}/p1/vat-tu`, 'stock'],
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
